import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileImage,
  FilePlus2,
  LogIn,
  LogOut,
  MapPin,
  Monitor,
  Navigation,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { useShiftNotifications } from '../hooks/useShiftNotifications';
import {
  createClockInRecord,
  createLeaveRequest,
  deleteLeaveRequest,
  diagnoseAttendancePermission,
  diagnoseClockOutPermission,
  logSecurityAlert,
  updateClockOutRecord,
} from '../services/firestoreService';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  GeoCoordinates,
  LeaveRequest,
  LeaveType,
} from '../types/attendance';
import {
  calculateClockOutMetrics,
  calculateEffectiveLeaveDays,
  calculateLateMinutesAfterTolerance,
  computeEmployeeLeaveBalance,
  doesRequestCoverDate,
  formatDurationHoursMinutes,
  formatIndonesianDate,
  getEffectiveLateMinutes,
  getHolidayTypeLabel,
  getLeaveTypeLabel,
  getLocalDateString,
  getLocalTimeString,
  haversineDistanceMeters,
} from '../utils/attendanceCalculations';
import {
  evaluateGpsFirewall,
  fetchServerTimeOffsetMs,
  GpsSample,
  probeFreshGps,
  probeNativeAndroidGps,
  toGeoCoordinates,
} from '../utils/gpsFirewall';
import { compressDoctorNoteImage } from '../utils/imageCompression';
import {
  buildGoogleMapsUrl,
  formatCoordsFallback,
  resolveAddressFromCoords,
} from '../utils/geoTagging';
import {
  buildLocalPreviewRecords,
  enqueueOfflineClockIn,
  enqueueOfflineClockOut,
  isLikelyNetworkError,
  isPermissionDeniedError,
  OfflineAttendanceQueueItem,
  readOfflineQueue,
  saveCachedCompanySettings,
  syncOfflineAttendanceQueue,
} from '../utils/offlineAttendanceQueue';
import { EmployeeAttendanceMap } from './GoogleMapsGeofence';

interface EmployeeViewProps {
  employee: Employee;
  currentUid: string;
  settings: CompanySettings;
  attendanceRecords: AttendanceRecord[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const EmployeeView: React.FC<EmployeeViewProps> = ({
  employee,
  currentUid,
  settings,
  attendanceRecords,
  leaveRequests = [],
  holidays = [],
  onToast,
}) => {
  const [serverOffsetMs, setServerOffsetMs] = useState<number | null>(null);
  const [todayStr, setTodayStr] = useState<string>(() => getLocalDateString());
  const [coords, setCoords] = useState<GeoCoordinates | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsErrorKind, setGpsErrorKind] = useState<
    'os_or_app_blocked' | 'browser_denied' | 'iframe_policy' | 'timeout_or_unavailable' | 'unsupported' | null
  >(null);
  const [geoPermState, setGeoPermState] = useState<'granted' | 'prompt' | 'denied' | 'unknown'>('unknown');
  const [gpsLoading, setGpsLoading] = useState<boolean>(true);
  const [fieldNote, setFieldNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [clockError, setClockError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [offlineQueue, setOfflineQueue] = useState<OfflineAttendanceQueueItem[]>(() =>
    readOfflineQueue(currentUid)
  );
  const [syncingQueue, setSyncingQueue] = useState<boolean>(false);
  const [liveGeoAddress, setLiveGeoAddress] = useState<string>('');
  const [resolvingAddress, setResolvingAddress] = useState<boolean>(false);
  const lastGeocodedKeyRef = useRef<string>('');
  const gpsHistoryRef = useRef<GpsSample[]>([]);
  const watchIdRef = useRef<number | null>(null);
  const gpsErrorRef = useRef<string | null>(null);
  const coordsRef = useRef<GeoCoordinates | null>(null);
  const fieldNoteInputRef = useRef<HTMLInputElement | null>(null);

  const pushGpsSample = (next: GeoCoordinates) => {
    const sample: GpsSample = {
      ...next,
      timestampMs: next.timestampMs || Date.now(),
    };
    const nextList = [...gpsHistoryRef.current, sample].slice(-20);
    gpsHistoryRef.current = nextList;
    setCoords(next);
  };

  // Filter rentang tanggal untuk akumulasi keterlambatan pribadi
  const defaultStart = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    return getLocalDateString(d);
  }, []);
  const [startDate, setStartDate] = useState<string>(defaultStart);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [onlyLateDays, setOnlyLateDays] = useState<boolean>(false);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);

  // State Pengajuan Sakit / Cuti / Izin / Keterangan Masuk HRD
  const [leavePanelOpen, setLeavePanelOpen] = useState<boolean>(false);
  const [leaveType, setLeaveType] = useState<LeaveType>('sick');
  const [leaveStartDate, setLeaveStartDate] = useState<string>(todayStr);
  const [leaveEndDate, setLeaveEndDate] = useState<string>(todayStr);
  const [leaveReason, setLeaveReason] = useState<string>('');
  const [doctorNoteImage, setDoctorNoteImage] = useState<string>('');
  const [compressingImg, setCompressingImg] = useState<boolean>(false);
  const [submittingLeave, setSubmittingLeave] = useState<boolean>(false);
  const [previewNoteUrl, setPreviewNoteUrl] = useState<string | null>(null);
  const doctorInputRef = useRef<HTMLInputElement | null>(null);

  // Simpan pengaturan geofence terbaru ke cache agar absen offline tetap dapat memvalidasi radius kantor
  useEffect(() => {
    saveCachedCompanySettings(settings);
  }, [settings]);

  const runOfflineSync = React.useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const pending = readOfflineQueue(currentUid);
    if (pending.length === 0) {
      setOfflineQueue([]);
      return;
    }
    setSyncingQueue(true);
    try {
      const result = await syncOfflineAttendanceQueue(currentUid, {
        uploadClockIn: async (docId, payload) => {
          await createClockInRecord(payload, docId);
        },
        uploadClockOut: async (docId, payload) => {
          await updateClockOutRecord(docId, payload);
        },
      });
      setOfflineQueue(readOfflineQueue(currentUid));
      if (result.synced > 0) {
        onToast(
          `${result.synced} data absensi offline berhasil disinkronkan ke database online.`,
          'success'
        );
      } else if (result.failed > 0) {
        onToast(
          `Sinkronisasi tertunda: ${result.failed} data masih perlu dicek.`,
          'error'
        );
      }
    } finally {
      setSyncingQueue(false);
    }
  }, [currentUid, onToast]);

  // Pantau status jaringan & perubahan antrean offline
  useEffect(() => {
    const refreshQueue = () => setOfflineQueue(readOfflineQueue(currentUid));
    const handleOnline = () => {
      setIsOnline(true);
      void runOfflineSync();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('gkk-offline-queue-changed', refreshQueue);

    refreshQueue();
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void runOfflineSync();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('gkk-offline-queue-changed', refreshQueue);
    };
  }, [currentUid, runOfflineSync]);

  // Absensi, hari libur & izin hari ini (termasuk data offline yang belum tersinkron)
  const localOfflineIds = useMemo(
    () => new Set(offlineQueue.map((item) => item.docId)),
    [offlineQueue]
  );

  const myRecords = useMemo(() => {
    const serverIds = new Set(attendanceRecords.map((r) => r.id));
    const offlinePreviews = buildLocalPreviewRecords(offlineQueue);
    const merged: AttendanceRecord[] = attendanceRecords
      .filter((rec) => rec.employeeId === employee.id || rec.employeeUid === currentUid)
      .map((rec) => {
        const pendingOut = offlineQueue.find(
          (q) => q.kind === 'clock_out' && q.docId === rec.id
        );
        if (pendingOut && pendingOut.kind === 'clock_out' && !rec.clockOutTime) {
          return {
            ...rec,
            clockOutTime: pendingOut.payload.clockOutTime,
            clockOutTimestampMs: pendingOut.payload.clockOutTimestampMs,
            clockOutLat: pendingOut.payload.clockOutLat,
            clockOutLng: pendingOut.payload.clockOutLng,
            clockOutDistanceMeters: pendingOut.payload.clockOutDistanceMeters,
            clockOutAddress: pendingOut.payload.clockOutAddress,
            earlyLeaveMinutes: pendingOut.payload.earlyLeaveMinutes,
            workDurationMinutes: pendingOut.payload.workDurationMinutes,
            overtimeMinutes: pendingOut.payload.overtimeMinutes,
            syncStatus: 'offline_synced',
          };
        }
        return rec;
      });

    for (const localRec of offlinePreviews) {
      if (!serverIds.has(localRec.id)) {
        merged.push(localRec);
      }
    }

    return merged.sort((a, b) =>
      a.date === b.date
        ? b.clockInTimestampMs - a.clockInTimestampMs
        : b.date.localeCompare(a.date)
    );
  }, [attendanceRecords, currentUid, employee.id, offlineQueue]);

  const todayOpenRecord = useMemo(() => {
    return myRecords.find((rec) => rec.date === todayStr && !rec.clockOutTime) || null;
  }, [myRecords, todayStr]);

  const previousOpenRecord = useMemo(() => {
    return myRecords.find((rec) => rec.date < todayStr && !rec.clockOutTime) || null;
  }, [myRecords, todayStr]);

  const todayCompletedRecord = useMemo(() => {
    return myRecords.find((rec) => rec.date === todayStr && !!rec.clockOutTime) || null;
  }, [myRecords, todayStr]);

  const myLeaveRequests = useMemo(() => {
    return leaveRequests
      .filter(
        (req) => req.employeeId === employee.id || req.employeeUid === currentUid
      )
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [currentUid, employee.id, leaveRequests]);

  const todayHoliday = useMemo(
    () => holidays.find((h) => h.date === todayStr) || null,
    [holidays, todayStr]
  );

  const todayApprovedLeave = useMemo(
    () =>
      myLeaveRequests.find(
        (req) => req.status === 'approved' && doesRequestCoverDate(req, todayStr)
      ) || null,
    [myLeaveRequests, todayStr]
  );

  const hasClockedInToday = Boolean(todayOpenRecord || todayCompletedRecord);
  const hasClockedOutToday = Boolean(todayCompletedRecord);
  const isExcusedFromAttendanceToday = Boolean(
    todayHoliday ||
      (todayApprovedLeave &&
        (todayApprovedLeave.leaveType === 'sick' ||
          todayApprovedLeave.leaveType === 'leave' ||
          todayApprovedLeave.leaveType === 'permission'))
  );
  const reminderSkipReason = todayHoliday
    ? `${getHolidayTypeLabel(todayHoliday.holidayType)}: ${todayHoliday.title}`
    : todayApprovedLeave &&
        (todayApprovedLeave.leaveType === 'sick' ||
          todayApprovedLeave.leaveType === 'leave' ||
          todayApprovedLeave.leaveType === 'permission')
      ? `${getLeaveTypeLabel(todayApprovedLeave.leaveType)} (Disetujui HRD)`
      : '';

  const {
    isSupported: notifSupported,
    permission: notifPermission,
    userOptIn,
    upcomingShiftBanner,
    repeatIntervalMinutes,
    toggleUserOptIn,
    sendTestNotification,
  } = useShiftNotifications(settings, {
    hasClockedInToday,
    hasClockedOutToday,
    skipRemindersToday: isExcusedFromAttendanceToday,
    skipReason: reminderSkipReason,
    repeatIntervalMinutes: 5,
  });

  const isFieldEmployee = employee.roleType === 'field' || employee.bypassGeofence;

  // Resolusi alamat geo-tagging otomatis untuk staf tugas luar (dibatasi perubahan > ~20m)
  useEffect(() => {
    if (!isFieldEmployee || !coords) return;
    const gridKey = `${coords.lat.toFixed(4)}_${coords.lng.toFixed(4)}`;
    if (gridKey === lastGeocodedKeyRef.current) return;
    lastGeocodedKeyRef.current = gridKey;

    let cancelled = false;
    setResolvingAddress(true);
    void resolveAddressFromCoords(coords.lat, coords.lng).then((addr) => {
      if (!cancelled) {
        setLiveGeoAddress(addr);
        setResolvingAddress(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [coords, isFieldEmployee]);
  const isAndroidDevice =
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
  const isIOSDevice =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent);
  const activeOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const copyOriginUrl = async () => {
    if (!activeOrigin || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeOrigin);
      onToast('Alamat situs berhasil disalin. Buka di Chrome untuk ubah izin Lokasi.', 'success');
    } catch {
      onToast('Gagal menyalin alamat situs.', 'error');
    }
  };

  useEffect(() => {
    gpsErrorRef.current = gpsError;
  }, [gpsError]);

  useEffect(() => {
    coordsRef.current = coords;
  }, [coords]);

  const stopGpsWatch = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  const inspectGeoPermission = async (): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> => {
    if (!navigator.permissions?.query) return 'unknown';
    try {
      const status = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      setGeoPermState(status.state);
      return status.state;
    } catch {
      return 'unknown';
    }
  };

  const handlePermissionDeniedError = async (err: GeolocationPositionError) => {
    const perm = await inspectGeoPermission();
    const rawMsg = (err.message || '').toLowerCase();
    const isIframePolicy =
      rawMsg.includes('permissions policy') ||
      rawMsg.includes('feature policy') ||
      (typeof window !== 'undefined' && window.self !== window.top && rawMsg.includes('denied'));

    if (isIframePolicy) {
      setGpsErrorKind('iframe_policy');
      setGpsError(
        'Akses GPS diblokir oleh frame preview/embed browser. Buka aplikasi langsung di tab browser baru atau lewat aplikasi yang sudah terinstall.'
      );
      return;
    }

    if (perm === 'granted') {
      setGpsErrorKind('os_or_app_blocked');
      setGpsError(
        'Izin Chrome sudah "Diizinkan", tetapi sistem operasi (Windows/macOS/Android) atau aplikasi PWA Desktop memblokir akses Lokasi.'
      );
      return;
    }

    setGpsErrorKind('browser_denied');
    setGpsError(
      'Izin lokasi GPS ditolak pada alamat aplikasi ini. Aktifkan izin lokasi di bilah judul aplikasi / browser lalu coba lagi.'
    );
  };

  const startGpsWatch = () => {
    if (!navigator.geolocation || watchIdRef.current !== null) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        pushGpsSample(toGeoCoordinates(pos));
        setGpsError(null);
        setGpsErrorKind(null);
        setGpsLoading(false);
      },
      (err) => {
        if (err.code === 1) {
          stopGpsWatch();
          void handlePermissionDeniedError(err);
        }
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
  };

  const refreshGps = () => {
    if (!navigator.geolocation) {
      setGpsErrorKind('unsupported');
      setGpsError('Browser tidak mendukung GPS.');
      setGpsLoading(false);
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    setGpsErrorKind(null);
    void inspectGeoPermission();

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        pushGpsSample(toGeoCoordinates(pos));
        setGpsError(null);
        setGpsErrorKind(null);
        setGpsLoading(false);
        startGpsWatch();
      },
      (err) => {
        if (err.code === 1) {
          void handlePermissionDeniedError(err).finally(() => {
            setGpsLoading(false);
          });
          return;
        }
        // Fallback akurasi standar (Wi-Fi/BTS) bila GPS high-accuracy timeout di dalam gedung atau PC Desktop tanpa chip GPS
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            pushGpsSample(toGeoCoordinates(pos));
            setGpsError(null);
            setGpsErrorKind(null);
            setGpsLoading(false);
            startGpsWatch();
          },
          (fallbackErr) => {
            if (fallbackErr.code === 1) {
              void handlePermissionDeniedError(fallbackErr).finally(() => {
                setGpsLoading(false);
              });
              return;
            }
            setGpsErrorKind('timeout_or_unavailable');
            setGpsError(
              'Gagal mendeteksi lokasi GPS/Wi-Fi. Pastikan Layanan Lokasi aktif lalu tekan Perbarui GPS.'
            );
            setGpsLoading(false);
          },
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 30000 }
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    void fetchServerTimeOffsetMs().then((offset) => {
      if (offset !== null) setServerOffsetMs(offset);
    });
    refreshGps();

    let permStatus: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (permStatus) {
        setGeoPermState(permStatus.state);
        if (permStatus.state === 'granted') {
          refreshGps();
        }
      }
    };

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((status) => {
          permStatus = status;
          setGeoPermState(status.state);
          status.addEventListener('change', handlePermChange);
        })
        .catch(() => {});
    }

    // Auto-retry saat user kembali ke jendela aplikasi setelah mengubah Setelan Windows/Mac/Chrome/HP
    const handleResumeRecovery = () => {
      if (document.visibilityState === 'hidden') return;
      if (gpsErrorRef.current || !coordsRef.current) {
        refreshGps();
      }
    };

    window.addEventListener('focus', handleResumeRecovery);
    document.addEventListener('visibilitychange', handleResumeRecovery);

    return () => {
      stopGpsWatch();
      window.removeEventListener('focus', handleResumeRecovery);
      document.removeEventListener('visibilitychange', handleResumeRecovery);
      if (permStatus) {
        permStatus.removeEventListener('change', handlePermChange);
      }
    };
  }, []);

  // Sinkronkan tanggal aktif otomatis tepat pukul 00:00 hari berikutnya (dan saat aplikasi dibuka kembali)
  useEffect(() => {
    let midnightTimer: number | null = null;

    const syncDate = () => {
      const now =
        serverOffsetMs !== null ? new Date(Date.now() + serverOffsetMs) : new Date();
      const nextDateStr = getLocalDateString(now);
      setTodayStr((prev) => {
        if (prev !== nextDateStr) {
          setEndDate((prevEnd) => (prevEnd === prev ? nextDateStr : prevEnd));
          setClockError(null);
          return nextDateStr;
        }
        return prev;
      });
    };

    const scheduleMidnightReset = () => {
      const now =
        serverOffsetMs !== null ? new Date(Date.now() + serverOffsetMs) : new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        150
      );
      const msUntilMidnight = Math.max(1000, nextMidnight.getTime() - now.getTime());
      // Batasi timeout maksimal agar aman di semua browser (mis. 6 jam lalu jadwalkan ulang)
      const waitMs = Math.min(msUntilMidnight, 6 * 60 * 60 * 1000);
      midnightTimer = window.setTimeout(() => {
        syncDate();
        scheduleMidnightReset();
      }, waitMs);
    };

    syncDate();
    scheduleMidnightReset();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'hidden') {
        syncDate();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      if (midnightTimer !== null) {
        window.clearTimeout(midnightTimer);
      }
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [serverOffsetMs]);

  const distanceMeters = useMemo(() => {
    if (!coords) return null;
    return haversineDistanceMeters(
      coords.lat,
      coords.lng,
      settings.officeLat,
      settings.officeLng
    );
  }, [coords, settings.officeLat, settings.officeLng]);

  const insideGeofence =
    distanceMeters !== null && distanceMeters <= settings.geofenceRadiusMeters;

  useEffect(() => {
    if (isFieldEmployee || insideGeofence) {
      setClockError(null);
    }
  }, [isFieldEmployee, insideGeofence]);

  const activeOpenRecord = todayOpenRecord;

  const liveFirewall = useMemo(() => {
    if (!coords || distanceMeters === null) return null;
    return evaluateGpsFirewall({
      coords,
      history: gpsHistoryRef.current,
      todayOpenRecord: activeOpenRecord,
      distanceMeters,
      settings,
      serverOffsetMs,
      isTrustedEvent: true,
    });
  }, [activeOpenRecord, coords, distanceMeters, serverOffsetMs, settings]);

  // Filter rentang tanggal untuk pencocokan data keterlambatan pribadi dengan HRD
  const filteredHistory = useMemo(() => {
    return myRecords.filter((rec) => {
      const inRange = rec.date >= startDate && rec.date <= endDate;
      if (!inRange) return false;
      if (onlyLateDays) return getEffectiveLateMinutes(rec, settings) > 0;
      return true;
    });
  }, [endDate, myRecords, onlyLateDays, settings, startDate]);

  const leaveBalance = useMemo(
    () => computeEmployeeLeaveBalance(employee, myLeaveRequests, holidays),
    [employee, holidays, myLeaveRequests]
  );

  const leaveDaysCalc = useMemo(
    () => calculateEffectiveLeaveDays(leaveStartDate, leaveEndDate, holidays),
    [holidays, leaveEndDate, leaveStartDate]
  );

  const personalSummary = useMemo(() => {
    const inRange = myRecords.filter(
      (rec) => rec.date >= startDate && rec.date <= endDate
    );
    const presentDays = inRange.length;
    const lateDays = inRange.filter((r) => getEffectiveLateMinutes(r, settings) > 0).length;
    const totalLateMinutes = inRange.reduce(
      (sum, r) => sum + getEffectiveLateMinutes(r, settings),
      0
    );
    const waivedLateMinutes = inRange.reduce((sum, rec) => {
      const effLate = getEffectiveLateMinutes(rec, settings);
      if (!effLate) return sum;
      const waivedByLeave = myLeaveRequests.some(
        (req) =>
          req.status === 'approved' &&
          req.waiveLateDeduction &&
          doesRequestCoverDate(req, rec.date)
      );
      return sum + (rec.waiveLateDeduction || waivedByLeave ? effLate : 0);
    }, 0);
    const chargeableLateMinutes = Math.max(0, totalLateMinutes - waivedLateMinutes);
    const estimatedDeduction =
      chargeableLateMinutes * (settings.lateDeductionPerMinute || 0);
    return {
      presentDays,
      lateDays,
      totalLateMinutes,
      waivedLateMinutes,
      chargeableLateMinutes,
      estimatedDeduction,
    };
  }, [endDate, myLeaveRequests, myRecords, settings, startDate]);

  const handleDoctorNoteFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressingImg(true);
    try {
      const compressed = await compressDoctorNoteImage(file);
      setDoctorNoteImage(compressed);
      onToast('Foto surat dokter berhasil dilampirkan.', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Gagal memproses foto surat dokter.',
        'error'
      );
    } finally {
      setCompressingImg(false);
      if (doctorInputRef.current) {
        doctorInputRef.current.value = '';
      }
    }
  };

  const handleSubmitLeaveRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveStartDate) {
      onToast('Pilih tanggal mulai terlebih dahulu.', 'error');
      return;
    }
    const safeEnd = leaveEndDate >= leaveStartDate ? leaveEndDate : leaveStartDate;
    const trimmedReason = leaveReason.trim();

    // Aturan wajib: Jika Sakit tanpa upload surat dokter, keterangan sakit wajib diisi
    if (leaveType === 'sick' && !doctorNoteImage && !trimmedReason) {
      onToast(
        'Jika belum mengunggah surat keterangan dokter, Anda wajib menuliskan keterangan sakitnya.',
        'error'
      );
      return;
    }

    if (leaveType !== 'sick' && !trimmedReason) {
      onToast('Tuliskan alasan/keterangan pengajuan Anda.', 'error');
      return;
    }

    setSubmittingLeave(true);
    try {
      await createLeaveRequest({
        employeeId: employee.id,
        employeeUid: currentUid,
        employeeName: employee.name,
        department: employee.department,
        leaveType,
        startDate: leaveStartDate,
        endDate: safeEnd,
        effectiveDays: leaveDaysCalc.effectiveDays,
        reason: trimmedReason,
        doctorNoteImage,
        createdByUid: currentUid,
      });
      setLeaveReason('');
      setDoctorNoteImage('');
      setLeaveStartDate(todayStr);
      setLeaveEndDate(todayStr);
      onToast(
        `Pengajuan ${getLeaveTypeLabel(leaveType)} berhasil dikirim ke HRD untuk disetujui.`,
        'success'
      );
    } catch {
      onToast(
        'Gagal mengirim pengajuan ke HRD. Pastikan akun Anda aktif di daftar Tim.',
        'error'
      );
    } finally {
      setSubmittingLeave(false);
    }
  };

  const runFirewallAndFreshGps = async (
    actionType: 'clock_in' | 'clock_out',
    isTrustedEvent: boolean
  ) => {
    let activeCoords = coords;
    let nativeIsMock = false;
    try {
      const nativeFresh = await probeNativeAndroidGps();
      if (nativeFresh) {
        if (nativeFresh.source === 'simulated') {
          nativeIsMock = true;
          activeCoords = nativeFresh;
        } else {
          pushGpsSample(nativeFresh);
          activeCoords = nativeFresh;
        }
      } else {
        const fresh = await probeFreshGps();
        const maxAcc = settings.firewallMaxAccuracyMeters || 200;
        const freshIsMuchWorse = Boolean(
          activeCoords &&
            Date.now() - (activeCoords.timestampMs || 0) <= 60000 &&
            activeCoords.accuracy > 0 &&
            activeCoords.accuracy <= maxAcc &&
            (fresh.accuracy > maxAcc || fresh.accuracy > activeCoords.accuracy * 2.5)
        );

        if (!freshIsMuchWorse) {
          pushGpsSample(fresh);
          activeCoords = fresh;
        }
      }
    } catch {
      // Gunakan koordinat terakhir bila probe segar timeout sesaat, tetap dievaluasi firewall
    }

    if (!activeCoords) {
      throw new Error(
        'Koordinat GPS belum terdeteksi. Pastikan izin lokasi aktif lalu tekan Perbarui GPS.'
      );
    }

    const latestOffset = (await fetchServerTimeOffsetMs()) ?? serverOffsetMs;
    if (latestOffset !== null) {
      setServerOffsetMs(latestOffset);
    }

    const freshDistance = haversineDistanceMeters(
      activeCoords.lat,
      activeCoords.lng,
      settings.officeLat,
      settings.officeLng
    );
    const freshInside = freshDistance <= settings.geofenceRadiusMeters;

    const fw = evaluateGpsFirewall({
      coords: activeCoords,
      history: gpsHistoryRef.current,
      todayOpenRecord: activeOpenRecord,
      distanceMeters: freshDistance,
      settings,
      serverOffsetMs: latestOffset,
      isTrustedEvent,
      nativeIsMock,
    });

    if (!fw.allowed) {
      await logSecurityAlert({
        employeeId: employee.id,
        employeeUid: currentUid,
        employeeName: employee.name,
        department: employee.department,
        actionType,
        severity: 'blocked',
        riskScore: fw.riskScore,
        reasonCodes: fw.reasonCodes.join(','),
        reasonSummary: fw.summary,
        lat: activeCoords.lat,
        lng: activeCoords.lng,
        accuracyMeters: activeCoords.accuracy,
        distanceMeters: freshDistance,
        deviceSignature: fw.deviceSignature,
        clientTimestampMs: Date.now(),
        serverOffsetMs: fw.serverOffsetMs,
        resolved: false,
      });
      throw new Error(`Diblokir Firewall Anti-Fake GPS: ${fw.reasons.join(' ')}`);
    }

    if (fw.severity === 'warning') {
      await logSecurityAlert({
        employeeId: employee.id,
        employeeUid: currentUid,
        employeeName: employee.name,
        department: employee.department,
        actionType,
        severity: 'warning',
        riskScore: fw.riskScore,
        reasonCodes: fw.reasonCodes.join(','),
        reasonSummary: fw.summary,
        lat: activeCoords.lat,
        lng: activeCoords.lng,
        accuracyMeters: activeCoords.accuracy,
        distanceMeters: freshDistance,
        deviceSignature: fw.deviceSignature,
        clientTimestampMs: Date.now(),
        serverOffsetMs: fw.serverOffsetMs,
        resolved: false,
      });
    }

    return {
      coords: activeCoords,
      distanceMeters: freshDistance,
      insideGeofence: freshInside,
      fw,
    };
  };

  const formatAttendanceSaveError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : '';
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as { error?: string; path?: string };
      if (parsed?.error && /insufficient permissions/i.test(parsed.error)) {
        return 'Penyimpanan absensi ditolak server (izin akses tidak memenuhi syarat). Pastikan email Anda berstatus Aktif di menu Tim, jam HP sinkron otomatis, dan posisi GPS valid lalu coba lagi.';
      }
      if (parsed?.error) return parsed.error;
    } catch {
      // Bukan JSON FirestoreErrorInfo
    }
    return raw;
  };

  const handleClockIn = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (isFieldEmployee && !fieldNote.trim()) {
      const msg =
        'Tujuan / lokasi tugas lapangan wajib diisi (contoh: Kantor Imigrasi, Bandara, atau lokasi lainnya).';
      setClockError(msg);
      onToast(msg, 'error');
      fieldNoteInputRef.current?.focus();
      return;
    }

    if (!coords || distanceMeters === null) {
      const msg =
        'Koordinat GPS belum terdeteksi. Pastikan izin lokasi aktif lalu tekan Perbarui GPS.';
      setClockError(msg);
      onToast(msg, 'error');
      return;
    }

    setClockError(null);
    setSubmitting(true);
    let verified: Awaited<ReturnType<typeof runFirewallAndFreshGps>> | null = null;
    let attemptMeta: {
      roleType: string;
      date: string;
      clockInTime: string;
      timestampMs: number;
      lateMinutes: number;
    } | null = null;

    try {
      verified = await runFirewallAndFreshGps(
        'clock_in',
        e.nativeEvent.isTrusted !== false
      );

      if (!isFieldEmployee && !verified.insideGeofence) {
        const msg = `Anda absen tidak pada koordinat yang ditentukan. Posisi Anda berjarak ${verified.distanceMeters.toLocaleString('id-ID')} m dari titik kantor (batas radius ${settings.geofenceRadiusMeters} m).`;
        setClockError(msg);
        onToast(msg, 'error');
        return;
      }

      const now = new Date(verified.fw.serverNowMs);
      const lateMinutes = calculateLateMinutesAfterTolerance(
        now,
        settings.workStartTime,
        settings.lateToleranceMinutes
      );
      const roleType = isFieldEmployee ? 'field' : employee.roleType;
      const dateStr = getLocalDateString(now);
      const timeStr = getLocalTimeString(now);
      const clientRecordedAtMs = Date.now();
      const deterministicDocId = `att_${dateStr}_${employee.id}_${now.getTime()}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 128);
      attemptMeta = {
        roleType,
        date: dateStr,
        clockInTime: timeStr,
        timestampMs: now.getTime(),
        lateMinutes,
      };

      const clockInAddress =
        isOnline
          ? await resolveAddressFromCoords(verified.coords.lat, verified.coords.lng)
          : formatCoordsFallback(verified.coords.lat, verified.coords.lng);

      const basePayload: Omit<AttendanceRecord, 'id' | 'createdAt' | 'updatedAt'> = {
        employeeId: employee.id,
        employeeUid: currentUid,
        employeeName: employee.name,
        department: employee.department,
        roleType,
        date: dateStr,
        clockInTime: timeStr,
        clockInTimestampMs: now.getTime(),
        clockOutTime: '',
        clockOutTimestampMs: 0,
        clockInLat: verified.coords.lat,
        clockInLng: verified.coords.lng,
        clockInAccuracyMeters: verified.coords.accuracy,
        clockInDistanceMeters: verified.distanceMeters,
        insideGeofence: verified.insideGeofence,
        isFieldBypass: isFieldEmployee,
        fieldNote: fieldNote.trim(),
        clockOutLat: 0,
        clockOutLng: 0,
        clockOutDistanceMeters: 0,
        lateMinutes,
        earlyLeaveMinutes: 0,
        workDurationMinutes: 0,
        overtimeMinutes: 0,
        status: isFieldEmployee
          ? lateMinutes > 0
            ? 'late'
            : 'field_duty'
          : lateMinutes > 0
            ? 'late'
            : 'on_time',
        firewallStatus: verified.fw.severity === 'warning' ? 'flagged' : 'verified',
        firewallRiskScore: verified.fw.riskScore,
        firewallSummary: verified.fw.summary,
        deviceSignature: verified.fw.deviceSignature,
        clockInAddress: clockInAddress.slice(0, 300),
        clockOutAddress: '',
        syncStatus: isOnline ? 'online' : 'offline_synced',
        clientRecordedAtMs,
        syncedAtMs: Date.now(),
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        enqueueOfflineClockIn({
          docId: deterministicDocId,
          employeeUid: currentUid,
          payload: basePayload,
        });
        setOfflineQueue(readOfflineQueue(currentUid));
        setFieldNote('');
        onToast(
          'Sinyal tidak ada — Clock-In tersimpan di mode Offline & otomatis tersinkron saat sinyal kembali.',
          'success'
        );
        return;
      }

      try {
        await createClockInRecord(basePayload, deterministicDocId);
      } catch (saveErr) {
        if (isLikelyNetworkError(saveErr)) {
          enqueueOfflineClockIn({
            docId: deterministicDocId,
            employeeUid: currentUid,
            payload: basePayload,
          });
          setOfflineQueue(readOfflineQueue(currentUid));
          setFieldNote('');
          onToast(
            'Koneksi terputus — Clock-In tersimpan Offline & akan otomatis dikirim saat sinyal bagus.',
            'success'
          );
          return;
        }
        throw saveErr;
      }

      setFieldNote('');
      onToast(
        lateMinutes > 0
          ? `Clock-In tercatat. Terlambat ${lateMinutes} menit (setelah batas toleransi).`
          : 'Clock-In berhasil tercatat tepat waktu & terverifikasi Geo-Tag.',
        'success'
      );
    } catch (err) {
      let msg = formatAttendanceSaveError(
        err,
        'Gagal menyimpan Clock-In. Coba lagi.'
      );
      const rawErr = err instanceof Error ? err.message : '';
      if (isPermissionDeniedError(rawErr) && verified && attemptMeta) {
        void logSecurityAlert({
          employeeId: employee.id,
          employeeUid: currentUid,
          employeeName: employee.name,
          department: employee.department,
          actionType: 'unauthorized_access',
          severity: 'blocked',
          riskScore: 85,
          reasonCodes: 'FIRESTORE_PERMISSION_DENIED_CLOCK_IN',
          reasonSummary: 'Percobaan simpan Clock-In ditolak oleh aturan keamanan database.',
          lat: verified.coords.lat,
          lng: verified.coords.lng,
          accuracyMeters: verified.coords.accuracy,
          distanceMeters: verified.distanceMeters,
          deviceSignature: verified.fw.deviceSignature,
          clientTimestampMs: Date.now(),
          serverOffsetMs: verified.fw.serverOffsetMs,
          resolved: false,
        });
        const diag = await diagnoseAttendancePermission({
          employeeId: employee.id,
          employeeUid: currentUid,
          accuracyMeters: verified.coords.accuracy,
          distanceMeters: verified.distanceMeters,
          lat: verified.coords.lat,
          lng: verified.coords.lng,
          timestampMs: attemptMeta.timestampMs,
          isFieldBypass: isFieldEmployee,
          insideGeofence: verified.insideGeofence,
          roleType: attemptMeta.roleType,
          date: attemptMeta.date,
          clockInTime: attemptMeta.clockInTime,
          lateMinutes: attemptMeta.lateMinutes,
          nameLen: employee.name.length,
          deptLen: employee.department.length,
        });
        msg = `${msg} [Diagnostik: ${diag}]`;
      }
      setClockError(msg);
      onToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClockOut = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!activeOpenRecord) return;
    if (!coords || distanceMeters === null) {
      const msg =
        'Koordinat GPS belum terdeteksi. Pastikan izin lokasi aktif lalu tekan Perbarui GPS.';
      setClockError(msg);
      onToast(msg, 'error');
      return;
    }

    setClockError(null);
    setSubmitting(true);
    let verified: Awaited<ReturnType<typeof runFirewallAndFreshGps>> | null = null;
    let outMeta: {
      clockOutTimestampMs: number;
      workDurationMinutes: number;
      earlyLeaveMinutes: number;
      overtimeMinutes: number;
    } | null = null;

    try {
      verified = await runFirewallAndFreshGps(
        'clock_out',
        e.nativeEvent.isTrusted !== false
      );

      if (!isFieldEmployee && !verified.insideGeofence) {
        const msg = `Anda absen tidak pada koordinat yang ditentukan. Clock-Out wajib di dalam radius ${settings.geofenceRadiusMeters} m (posisi saat ini ${verified.distanceMeters.toLocaleString('id-ID')} m dari kantor).`;
        setClockError(msg);
        onToast(msg, 'error');
        return;
      }

      const safeNowMs = Math.max(
        verified.fw.serverNowMs,
        activeOpenRecord.clockInTimestampMs
      );
      const now = new Date(safeNowMs);
      const clientRecordedAtMs = Date.now();
      const metrics = calculateClockOutMetrics(
        activeOpenRecord.clockInTimestampMs,
        now,
        settings.workEndTime
      );
      outMeta = {
        clockOutTimestampMs: now.getTime(),
        workDurationMinutes: metrics.workDurationMinutes,
        earlyLeaveMinutes: metrics.earlyLeaveMinutes,
        overtimeMinutes: metrics.overtimeMinutes,
      };

      const clockOutAddress =
        isOnline
          ? await resolveAddressFromCoords(verified.coords.lat, verified.coords.lng)
          : formatCoordsFallback(verified.coords.lat, verified.coords.lng);

      const clockOutPayload = {
        clockOutTime: getLocalTimeString(now),
        clockOutTimestampMs: now.getTime(),
        clockOutLat: verified.coords.lat,
        clockOutLng: verified.coords.lng,
        clockOutDistanceMeters: verified.distanceMeters,
        clockOutAddress: clockOutAddress.slice(0, 300),
        earlyLeaveMinutes: metrics.earlyLeaveMinutes,
        workDurationMinutes: metrics.workDurationMinutes,
        overtimeMinutes: metrics.overtimeMinutes,
        firewallStatus: (verified.fw.severity === 'warning' ? 'flagged' : 'verified') as
          | 'verified'
          | 'flagged',
        firewallRiskScore: verified.fw.riskScore,
        firewallSummary: verified.fw.summary,
        deviceSignature: verified.fw.deviceSignature,
        clientRecordedAtMs,
      };

      const hasPendingClockIn = offlineQueue.some(
        (item) => item.kind === 'clock_in' && item.docId === activeOpenRecord.id
      );

      if (
        hasPendingClockIn ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        enqueueOfflineClockOut({
          docId: activeOpenRecord.id,
          employeeUid: currentUid,
          payload: clockOutPayload,
        });
        setOfflineQueue(readOfflineQueue(currentUid));
        onToast(
          'Clock-Out tersimpan Offline & akan otomatis tersinkron ke database saat sinyal kembali.',
          'success'
        );
        return;
      }

      try {
        await updateClockOutRecord(activeOpenRecord.id, {
          ...clockOutPayload,
          syncStatus: 'online',
          syncedAtMs: Date.now(),
        });
      } catch (saveErr) {
        if (isLikelyNetworkError(saveErr)) {
          enqueueOfflineClockOut({
            docId: activeOpenRecord.id,
            employeeUid: currentUid,
            payload: clockOutPayload,
          });
          setOfflineQueue(readOfflineQueue(currentUid));
          onToast(
            'Sinyal terputus — Clock-Out tersimpan Offline & otomatis dikirim saat online kembali.',
            'success'
          );
          return;
        }
        throw saveErr;
      }

      onToast('Clock-Out berhasil disimpan & terverifikasi Geo-Tag.', 'success');
    } catch (err) {
      let msg = formatAttendanceSaveError(err, 'Gagal menyimpan Clock-Out.');
      const rawErr = err instanceof Error ? err.message : '';
      if (isPermissionDeniedError(rawErr) && verified && outMeta) {
        void logSecurityAlert({
          employeeId: employee.id,
          employeeUid: currentUid,
          employeeName: employee.name,
          department: employee.department,
          actionType: 'unauthorized_access',
          severity: 'blocked',
          riskScore: 85,
          reasonCodes: 'FIRESTORE_PERMISSION_DENIED_CLOCK_OUT',
          reasonSummary: 'Percobaan simpan Clock-Out ditolak oleh aturan keamanan database.',
          lat: verified.coords.lat,
          lng: verified.coords.lng,
          accuracyMeters: verified.coords.accuracy,
          distanceMeters: verified.distanceMeters,
          deviceSignature: verified.fw.deviceSignature,
          clientTimestampMs: Date.now(),
          serverOffsetMs: verified.fw.serverOffsetMs,
          resolved: false,
        });
        const diag = await diagnoseClockOutPermission({
          attendanceId: activeOpenRecord.id,
          lat: verified.coords.lat,
          lng: verified.coords.lng,
          distanceMeters: verified.distanceMeters,
          clockOutTimestampMs: outMeta.clockOutTimestampMs,
          workDurationMinutes: outMeta.workDurationMinutes,
          earlyLeaveMinutes: outMeta.earlyLeaveMinutes,
          overtimeMinutes: outMeta.overtimeMinutes,
          isFieldBypass: Boolean(activeOpenRecord.isFieldBypass || isFieldEmployee),
        });
        msg = `${msg} [Diagnostik: ${diag}]`;
      }
      setClockError(msg);
      onToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const applyPreset = (days: number | 'month') => {
    const end = new Date();
    const start = new Date();
    if (days === 'month') {
      start.setDate(1);
    } else {
      start.setDate(end.getDate() - days);
    }
    setStartDate(getLocalDateString(start));
    setEndDate(getLocalDateString(end));
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      {/* Banner Mode Offline & Antrean Sinkronisasi Otomatis */}
      {(!isOnline || offlineQueue.length > 0) && (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            !isOnline
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-cyan-50 border-cyan-300 text-cyan-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <WifiOff
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                !isOnline ? 'text-amber-600' : 'text-cyan-700'
              }`}
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {!isOnline
                  ? 'Mode Offline Aktif — Tetap Bisa Absen Tanpa Sinyal'
                  : `${offlineQueue.length} Data Absensi Offline Menunggu Sinkronisasi`}
              </p>
              <p className="text-xs opacity-90 mt-0.5 leading-relaxed">
                {!isOnline
                  ? 'Data Clock-In/Out & koordinat GPS Anda disimpan aman di perangkat ini dan akan otomatis dikirim ke database online begitu sinyal bagus kembali.'
                  : 'Koneksi internet sudah aktif. Sistem akan mengunggah dan melengkapi alamat geo-tag secara otomatis.'}
              </p>
              {offlineQueue.some((q) => q.lastError) && (
                <p className="text-[11px] text-red-700 font-medium mt-1">
                  Catatan terakhir: {offlineQueue.find((q) => q.lastError)?.lastError}
                </p>
              )}
            </div>
          </div>
          {isOnline && offlineQueue.length > 0 && (
            <button
              type="button"
              disabled={syncingQueue}
              onClick={() => void runOfflineSync()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-cyan-800 hover:bg-cyan-700 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
              {syncingQueue ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
            </button>
          )}
        </div>
      )}

      {/* Banner Hari Libur Nasional / Cuti Bersama */}
      {todayHoliday && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-cyan-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-950">
                {getHolidayTypeLabel(todayHoliday.holidayType)}: {todayHoliday.title}
              </p>
              <p className="text-xs text-emerald-800">
                Sesuai ketentuan pemerintah, hari libur nasional &amp; cuti bersama tidak memotong jatah cuti tahunan 12 hari.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-semibold text-emerald-900 whitespace-nowrap shrink-0">
            {formatIndonesianDate(todayHoliday.date)}
          </span>
        </div>
      )}

      {/* Banner Status Sakit / Cuti / Keterangan Disetujui Hari Ini */}
      {todayApprovedLeave && (
        <div className="bg-gradient-to-r from-sky-50 via-indigo-50/70 to-cyan-50 border border-sky-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-sky-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-sky-950">
                Keterangan Hari Ini Disetujui HRD: {getLeaveTypeLabel(todayApprovedLeave.leaveType)}
              </p>
              <p className="text-xs text-sky-900">
                {todayApprovedLeave.reason}
                {todayApprovedLeave.hrNote ? ` · Catatan HRD: ${todayApprovedLeave.hrNote}` : ''}
                {!todayApprovedLeave.deductSalary ? ' · Tidak potong gaji' : ''}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Banner Pengingat Shift jika mendekati Jam Masuk / Jam Pulang */}
      {upcomingShiftBanner && (
        <div className="bg-gradient-to-r from-amber-50 to-orange-50/70 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BellRing className="w-5 h-5 text-amber-600 shrink-0" />
            <p className="text-sm font-medium text-amber-950">{upcomingShiftBanner}</p>
          </div>
          <span className="text-xs font-mono tabular-nums text-amber-800 whitespace-nowrap shrink-0">
            Shift {settings.workStartTime} – {settings.workEndTime}
          </span>
        </div>
      )}

      {/* Bagian 1: Peta Absensi GPS & Tombol In / Out */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-xl overflow-hidden flex flex-col justify-between">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">
                Peta Lokasi Absensi GPS
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 truncate">
                {settings.officeName} · Radius geofence{' '}
                <span className="font-mono tabular-nums">
                  {settings.geofenceRadiusMeters} m
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={refreshGps}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[36px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-600 ${gpsLoading ? 'animate-spin' : ''}`} />
              Perbarui GPS
            </button>
          </div>

          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between space-y-4">
            <EmployeeAttendanceMap
              officeLat={settings.officeLat}
              officeLng={settings.officeLng}
              officeName={settings.officeName}
              radiusMeters={settings.geofenceRadiusMeters}
              employeeCoords={coords}
              isFieldEmployee={isFieldEmployee}
              insideGeofence={insideGeofence}
            />
          </div>
        </div>

        {/* Panel Kontrol Clock-In / Clock-Out */}
        <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-xl overflow-hidden flex flex-col justify-between">
          <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white px-5 py-4">
            <p className="text-xs text-cyan-300 font-mono">
              {employee.employeeCode} · {employee.department}
            </p>
            <h2 className="text-lg font-semibold mt-0.5 truncate">
              {employee.name}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              {employee.position} ·{' '}
              <span className={isFieldEmployee ? 'font-semibold text-cyan-300' : 'text-emerald-300 font-medium'}>
                {employee.roleType === 'admin'
                  ? isFieldEmployee
                    ? 'Admin / HRD (Bebas Geofence)'
                    : 'Admin / HRD (Wajib Geofence)'
                  : employee.roleType === 'management'
                    ? isFieldEmployee
                      ? 'Manajemen (Bebas Geofence)'
                      : 'Manajemen (Wajib Geofence)'
                    : isFieldEmployee
                      ? 'Karyawan Lapangan (Bebas Geofence)'
                      : employee.roleType === 'general_manager'
                        ? 'General Manager (Wajib Geofence)'
                        : 'Karyawan Kantor (Wajib Geofence)'}
              </span>
            </p>
          </div>

          <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              {/* Info Jadwal Shift Hari Ini */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-lg bg-gradient-to-br from-slate-50 to-cyan-50/40 border border-slate-200 min-w-0">
                  <p className="text-[11px] text-slate-500 truncate">Jam Masuk</p>
                  <p className="text-sm sm:text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {settings.workStartTime}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-gradient-to-br from-slate-50 to-indigo-50/40 border border-slate-200 min-w-0">
                  <p className="text-[11px] text-slate-500 truncate">Toleransi</p>
                  <p className="text-sm sm:text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {settings.lateToleranceMinutes} mnt
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-gradient-to-br from-slate-50 to-cyan-50/40 border border-slate-200 min-w-0">
                  <p className="text-[11px] text-slate-500 truncate">Jam Pulang</p>
                  <p className="text-sm sm:text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {settings.workEndTime}
                  </p>
                </div>
              </div>

              {/* Status Deteksi GPS & Geofence */}
              <div className="space-y-2">
                {gpsError && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2.5 text-xs text-red-800">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0">
                        <p className="font-semibold text-red-900">
                          {gpsErrorKind === 'os_or_app_blocked'
                            ? 'Lokasi Diblokir Sistem Perangkat (Windows / Mac / HP)'
                            : gpsErrorKind === 'iframe_policy'
                              ? 'Akses GPS Terbatas di Frame Preview'
                              : 'Izin Lokasi GPS Ditolak / Tidak Terdeteksi'}
                        </p>
                        <p className="leading-relaxed">{gpsError}</p>
                        <p className="font-mono text-[11px] text-red-700/90 break-all">
                          Origin aktif: {typeof window !== 'undefined' ? window.location.origin : '-'} · Status izin Chrome:{' '}
                          <span className="font-semibold uppercase">{geoPermState}</span>
                        </p>
                      </div>
                    </div>

                    {(gpsErrorKind === 'os_or_app_blocked' || gpsErrorKind === 'browser_denied') && (
                      <div className="p-2.5 rounded-lg bg-white/85 border border-red-200/80 space-y-2.5 text-[11px] text-slate-700 leading-relaxed">
                        {isAndroidDevice ? (
                          <>
                            <div className="flex items-start gap-2">
                              <Smartphone className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-semibold text-slate-900">
                                  {geoPermState === 'denied'
                                    ? 'Cara Membuka Blokir Lokasi di HP Android (Status Chrome: DENIED):'
                                    : 'Cara Mengaktifkan Lokasi di HP Android:'}
                                </p>
                                <ol className="list-decimal pl-4 space-y-1 mt-1">
                                  <li>
                                    <strong>Setelan Situs Chrome (Wajib jika status DENIED):</strong> Buka aplikasi <strong>Google Chrome</strong> → ketuk <strong>⋮ (pojok kanan atas) → Setelan → Setelan situs → Lokasi</strong> → cari alamat <span className="font-mono break-all">{activeOrigin.replace(/^https?:\/\//, '')}</span> di daftar <strong>Diblokir</strong> → ubah ke <strong>Izinkan</strong>.
                                  </li>
                                  <li>
                                    <strong>Izin Aplikasi Gemilang KK:</strong> Di layar utama HP, tekan &amp; tahan ikon <strong>Gemilang KK</strong> → <strong>Info aplikasi → Izin → Lokasi</strong> → pilih <strong>Izinkan saat aplikasi digunakan</strong>.
                                  </li>
                                  <li>
                                    <strong>GPS &amp; Chrome HP:</strong> Pastikan GPS/Lokasi HP menyala, dan di <em>Setelan HP → Aplikasi → Chrome → Izin → Lokasi</em> pilih <strong>Izinkan saat aplikasi digunakan</strong>, lalu tekan tombol di bawah.
                                  </li>
                                </ol>
                              </div>
                            </div>
                          </>
                        ) : isIOSDevice ? (
                          <>
                            <div className="flex items-start gap-2">
                              <Smartphone className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-semibold text-slate-900">
                                  Cara Mengaktifkan Lokasi di iPhone / iPad (Safari):
                                </p>
                                <ol className="list-decimal pl-4 space-y-1 mt-1">
                                  <li>
                                    <strong>Pengaturan Layanan Lokasi iOS:</strong> Buka <strong>Pengaturan (Settings) → Privasi &amp; Keamanan → Layanan Lokasi</strong> (aktifkan) → pilih <strong>Situs Web Safari</strong> → pilih <strong>Saat Menggunakan App</strong> dan aktifkan <strong>Lokasi Tepat (Precise Location)</strong>.
                                  </li>
                                  <li>
                                    <strong>Pengaturan Situs di Safari:</strong> Di bilah alamat Safari, ketuk ikon <strong>aA / pengaturan situs</strong> di kiri URL → <strong>Pengaturan Situs Web → Lokasi</strong> → pilih <strong>Izinkan</strong> (atau lewat <em>Pengaturan → Safari → Lokasi</em>).
                                  </li>
                                  <li>
                                    <strong>Jika dibuka dari ikon Home Screen (PWA):</strong> Pastikan izin lokasi Safari sudah <strong>Izinkan</strong> terlebih dahulu, lalu tekan tombol di bawah atau muat ulang aplikasi.
                                  </li>
                                </ol>
                              </div>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-start gap-2">
                              <Monitor className="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-semibold text-slate-900">Solusi Aplikasi Terinstall di Desktop (PC / Laptop):</p>
                                <ol className="list-decimal pl-4 space-y-0.5 mt-0.5">
                                  <li>
                                    <strong>Windows:</strong> Buka <em>Settings → Privacy &amp; security → Location</em>, aktifkan{' '}
                                    <strong>Location services</strong> dan <strong>Let desktop apps access your location</strong> (agar Chrome/PWA diizinkan).
                                  </li>
                                  <li>
                                    <strong>macOS:</strong> Buka <em>System Settings → Privacy &amp; Security → Location Services</em> dan centang <strong>Google Chrome</strong>.
                                  </li>
                                  <li>
                                    <strong>Jendela Aplikasi Desktop (PWA):</strong> Klik ikon pengaturan situs (ikon garis/kunci di kanan/kiri bilah judul atas aplikasi) → pastikan <strong>Lokasi = Izinkan</strong>, lalu tutup &amp; buka ulang aplikasi. (Link Dev &amp; Link Terinstall memiliki izin terpisah).
                                  </li>
                                </ol>
                              </div>
                            </div>
                            <div className="flex items-start gap-2 pt-1 border-t border-red-100">
                              <Smartphone className="w-3.5 h-3.5 text-slate-600 shrink-0 mt-0.5" />
                              <div>
                                <p className="font-semibold text-slate-900">Jika di HP Android:</p>
                                <p>
                                  Buka <strong>Chrome → ⋮ → Setelan → Setelan situs → Lokasi</strong> untuk mengizinkan situs ini, dan pastikan GPS HP &amp; izin Lokasi Chrome aktif.
                                </p>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={refreshGps}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 transition-colors"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
                        Coba Deteksi GPS Ulang
                      </button>
                      {activeOrigin && (
                        <button
                          type="button"
                          onClick={() => void copyOriginUrl()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-medium hover:bg-red-100 transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Salin Alamat Situs
                        </button>
                      )}
                      {typeof window !== 'undefined' && window.self !== window.top && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-medium hover:bg-red-100 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Buka Langsung di Tab Baru
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {coords && distanceMeters !== null && (
                  <div
                    className={`p-3.5 rounded-lg border text-xs space-y-1.5 ${
                      isFieldEmployee
                        ? 'bg-gradient-to-br from-sky-50 to-cyan-50/60 border-sky-200 text-sky-900'
                        : insideGeofence
                          ? 'bg-gradient-to-br from-emerald-50 to-teal-50/60 border-emerald-200 text-emerald-900'
                          : 'bg-gradient-to-br from-red-50 to-rose-50/60 border-red-200 text-red-900'
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5">
                        {isFieldEmployee ? (
                          <Navigation className="w-4 h-4 text-sky-600 shrink-0" />
                        ) : insideGeofence ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                        )}
                        <span>
                          {isFieldEmployee
                            ? 'Akses Lapangan Aktif — Dapat Absen di Mana Saja'
                            : insideGeofence
                              ? 'Di Dalam Area Geofence Kantor'
                              : 'Di Luar Area Geofence Kantor'}
                        </span>
                      </span>
                    </div>
                    <p className="font-mono tabular-nums opacity-90">
                      Jarak ke kantor: {distanceMeters.toLocaleString('id-ID')} m · Akurasi ±
                      {coords.accuracy} m
                    </p>
                    <p className="font-mono tabular-nums opacity-75">
                      Koordinat: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                    </p>
                    {!isFieldEmployee && !insideGeofence && (
                      <p className="font-medium text-red-700 pt-0.5">
                        Anda tidak berada pada koordinat kantor yang ditentukan (batas {settings.geofenceRadiusMeters} m).
                      </p>
                    )}
                  </div>
                )}

                {/* Indikator Status Firewall Anti-Fake GPS */}
                {settings.firewallEnabled !== false && liveFirewall && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                      !liveFirewall.allowed
                        ? 'bg-red-50 border-red-300 text-red-900'
                        : liveFirewall.severity === 'warning'
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {!liveFirewall.allowed ? (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    ) : liveFirewall.severity === 'warning' ? (
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold">
                        {!liveFirewall.allowed
                          ? 'Firewall GPS Memblokir Lokasi Ini'
                          : liveFirewall.severity === 'warning'
                            ? 'Firewall GPS: Perhatian Sinyal Lokasi'
                            : 'Firewall Anti-Fake GPS Aktif & Terverifikasi'}
                      </p>
                      <p className="leading-relaxed opacity-90">{liveFirewall.summary}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Catatan Tugas Lapangan (Wajib untuk Karyawan Lapangan) */}
              {isFieldEmployee && !activeOpenRecord && !todayCompletedRecord && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="field-note-input"
                      className="block text-xs font-semibold text-slate-800"
                    >
                      Tujuan / Lokasi Tugas Lapangan <span className="text-red-600">*</span>
                    </label>
                    <span className="text-[10px] font-medium text-red-600">
                      Wajib diisi
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {['Kantor Imigrasi', 'Bandara', 'Kunjungan Klien', 'Lainnya'].map(
                      (preset) => {
                        const isOther = preset === 'Lainnya';
                        const isSelected = isOther
                          ? Boolean(fieldNote.trim()) &&
                            !['Kantor Imigrasi', 'Bandara', 'Kunjungan Klien'].includes(
                              fieldNote.trim()
                            )
                          : fieldNote.trim() === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              if (isOther) {
                                if (
                                  ['Kantor Imigrasi', 'Bandara', 'Kunjungan Klien'].includes(
                                    fieldNote.trim()
                                  )
                                ) {
                                  setFieldNote('');
                                }
                              } else {
                                setFieldNote(preset);
                              }
                              setClockError(null);
                              fieldNoteInputRef.current?.focus();
                            }}
                            className={`px-2 py-1.5 text-[11px] font-medium rounded-lg border transition-colors text-center truncate ${
                              isSelected
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-cyan-50 hover:border-cyan-300 hover:text-cyan-900'
                            }`}
                          >
                            {preset}
                          </button>
                        );
                      }
                    )}
                  </div>
                  <input
                    id="field-note-input"
                    ref={fieldNoteInputRef}
                    type="text"
                    required
                    value={fieldNote}
                    onChange={(e) => {
                      setFieldNote(e.target.value);
                      if (clockError && e.target.value.trim()) {
                        setClockError(null);
                      }
                    }}
                    maxLength={250}
                    placeholder="Contoh: Kantor Imigrasi, Bandara, atau nama klien"
                    className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 ${
                      clockError && !fieldNote.trim()
                        ? 'border-red-400 bg-red-50/40 focus:ring-red-500'
                        : 'border-slate-200 focus:ring-cyan-600'
                    }`}
                  />
                  <p className="text-[11px] text-slate-500">
                    Bisa pilih cepat di atas atau lengkapi detail tujuan tugas (mis. Kantor Imigrasi Jakarta Selatan / Bandara Soetta T3).
                  </p>
                  {coords && (
                    <div className="p-2.5 rounded-lg bg-sky-50/80 border border-sky-200 text-[11px] text-sky-950 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          Geo-Tagging Otomatis Aktif
                        </span>
                        {buildGoogleMapsUrl(coords.lat, coords.lng) && (
                          <a
                            href={buildGoogleMapsUrl(coords.lat, coords.lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-sky-700 font-semibold hover:underline whitespace-nowrap"
                          >
                            Buka Peta
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <p className="font-mono text-sky-900">
                        {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)} (±{coords.accuracy} m)
                      </p>
                      <p className="text-slate-700 leading-snug">
                        {resolvingAddress
                          ? 'Mendeteksi alamat lokasi...'
                          : liveGeoAddress || formatCoordsFallback(coords.lat, coords.lng)}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Tombol Aksi Utama Clock-In / Clock-Out */}
            <div className="space-y-3 pt-2">
              {clockError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-50 border border-red-300 flex items-start gap-2.5 text-xs text-red-800 shadow-sm overflow-hidden"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <p className="font-semibold text-red-900">Absensi Ditolak</p>
                    <p className="leading-relaxed break-words">{clockError}</p>
                  </div>
                </div>
              )}

              {todayCompletedRecord ? (
                <div className="p-4 rounded-xl bg-gradient-to-r from-slate-50 to-cyan-50/50 border border-slate-200 text-center space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Absensi Hari Ini Selesai
                  </p>
                  <p className="text-xs font-mono tabular-nums text-slate-600">
                    In{' '}
                    <span
                      className={
                        getEffectiveLateMinutes(todayCompletedRecord, settings) > 0
                          ? 'text-red-600 font-semibold'
                          : 'text-emerald-700 font-semibold'
                      }
                    >
                      {todayCompletedRecord.clockInTime}
                    </span>{' '}
                    · Out {todayCompletedRecord.clockOutTime} · Kerja{' '}
                    {formatDurationHoursMinutes(todayCompletedRecord.workDurationMinutes)}
                  </p>
                </div>
              ) : activeOpenRecord ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">Sudah Clock-In pukul:</span>
                    <span
                      className={`font-mono tabular-nums font-semibold whitespace-nowrap ${
                        getEffectiveLateMinutes(activeOpenRecord, settings) > 0
                          ? 'text-red-600'
                          : 'text-emerald-700'
                      }`}
                    >
                      {activeOpenRecord.clockInTime}
                      {getEffectiveLateMinutes(activeOpenRecord, settings) > 0
                        ? ` (Telat ${getEffectiveLateMinutes(activeOpenRecord, settings)} mnt)`
                        : ' (Tepat Waktu)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={(e) => void handleClockOut(e)}
                    className={`w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white rounded-xl disabled:opacity-45 disabled:cursor-not-allowed transition-all shadow-sm ${
                      !isFieldEmployee && coords && !insideGeofence
                        ? 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500'
                        : 'bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 hover:from-slate-800 hover:to-cyan-800'
                    }`}
                  >
                    <LogOut className="w-4 h-4" />
                    {submitting ? 'Memverifikasi & Menyimpan...' : 'Clock-Out (Pulang)'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {previousOpenRecord && (
                    <div className="p-3 rounded-lg bg-amber-50/80 border border-amber-200 text-xs text-amber-950 space-y-0.5">
                      <p className="font-semibold">
                        Catatan Sebelumnya Belum Clock-Out ({formatIndonesianDate(previousOpenRecord.date)})
                      </p>
                      <p className="text-[11px] text-amber-900 leading-relaxed">
                        Absen masuk pukul{' '}
                        <span className="font-mono font-semibold">{previousOpenRecord.clockInTime}</span>{' '}
                        belum memiliki jam pulang. Anda tetap dapat langsung Clock-In hari ini; hubungi Admin/HRD jika perlu koreksi jam pulang kemarin.
                      </p>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={(e) => void handleClockIn(e)}
                    className={`w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white rounded-xl disabled:opacity-45 disabled:cursor-not-allowed transition-all shadow-sm ${
                      !isFieldEmployee && coords && !insideGeofence
                        ? 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500'
                        : 'bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500'
                    }`}
                  >
                    <LogIn className="w-4 h-4" />
                    {submitting
                      ? 'Memverifikasi Firewall GPS...'
                      : isFieldEmployee
                        ? 'Clock-In Tugas Lapangan'
                        : 'Clock-In (Masuk Kantor)'}
                  </button>
                </div>
              )}

              {/* Pengingat Shift Harian (Push Notification Berulang) */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2 text-xs text-slate-600 min-w-0 flex-1">
                  <Bell className="w-4 h-4 text-cyan-600 shrink-0 mt-0.5" />
                  <span className="leading-snug">
                    {isExcusedFromAttendanceToday
                      ? `Pengingat dijeda hari ini (${reminderSkipReason})`
                      : `Pengingat In/Out: ${settings.reminderMinutesBefore} mnt sebelum & ulang tiap ${repeatIntervalMinutes} mnt bila belum absen`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {notifSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleUserOptIn(!userOptIn)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        userOptIn && notifPermission === 'granted'
                          ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white border-transparent'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {userOptIn && notifPermission === 'granted'
                        ? 'Aktif'
                        : 'Aktifkan Push'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void sendTestNotification().then((ok) => {
                        if (!ok) {
                          onToast(
                            'Izinkan notifikasi browser agar pengingat shift dapat muncul.',
                            'error'
                          );
                        } else {
                          onToast('Notifikasi pengingat shift uji coba dikirim.', 'success');
                        }
                      });
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 underline whitespace-nowrap"
                  >
                    Uji
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Bagian 1.5: Pengajuan Sakit (Surat Dokter), Cuti 12 Hari, Izin & Keterangan Khusus HRD */}
      <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setLeavePanelOpen((prev) => !prev)}
          aria-expanded={leavePanelOpen}
          className="w-full px-5 py-3.5 bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 hover:from-slate-200/70 hover:to-cyan-100/70 transition-colors flex flex-wrap items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-cyan-700 shrink-0" />
              <span>Pengajuan Sakit, Cuti Tahunan &amp; Keterangan HRD</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Sisa Cuti Tahunan:{' '}
              <strong className="font-mono text-slate-900">
                {leaveBalance.remainingDays} / {leaveBalance.quota} hari
              </strong>{' '}
              · {myLeaveRequests.length} riwayat pengajuan
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-sm">
            {leavePanelOpen ? (
              <>
                Tutup Form
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Ajukan Sakit / Cuti / Izin
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </span>
        </button>

        {leavePanelOpen && (
          <div className="p-4 sm:p-5 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={(e) => void handleSubmitLeaveRequest(e)}
              className="lg:col-span-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Jenis Pengajuan / Keterangan
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'sick', label: 'Sakit' },
                      { id: 'leave', label: 'Cuti Tahunan' },
                      { id: 'permission', label: 'Izin' },
                      { id: 'present_note', label: 'Ket. Masuk' },
                    ] as Array<{ id: LeaveType; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLeaveType(opt.id)}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-all text-center ${
                        leaveType === opt.id
                          ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white border-transparent shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Dari Tanggal
                  </label>
                  <input
                    type="date"
                    required
                    value={leaveStartDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLeaveStartDate(val);
                      if (leaveEndDate < val) setLeaveEndDate(val);
                    }}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sampai Tanggal
                  </label>
                  <input
                    type="date"
                    required
                    min={leaveStartDate}
                    value={leaveEndDate}
                    onChange={(e) => setLeaveEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                  />
                </div>
              </div>

              {/* Preview Hari Efektif & Libur Nasional / Cuti Bersama */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">Durasi Efektif Hari Kerja (Sen–Jum):</span>
                  <span className="font-mono font-semibold text-slate-900 text-right">
                    {leaveDaysCalc.effectiveDays} hari
                    {(leaveDaysCalc.weekendDaysSkipped > 0 || leaveDaysCalc.holidayDaysSkipped > 0) && (
                      <span className="block text-[10px] font-normal text-slate-500">
                        {[
                          leaveDaysCalc.weekendDaysSkipped > 0
                            ? `${leaveDaysCalc.weekendDaysSkipped} hr Sabtu/Minggu`
                            : '',
                          leaveDaysCalc.holidayDaysSkipped > 0
                            ? `${leaveDaysCalc.holidayDaysSkipped} hr libur`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}{' '}
                        dilewati
                      </span>
                    )}
                  </span>
                </div>
                {leaveDaysCalc.skippedHolidays.length > 0 && (
                  <p className="text-emerald-700 font-medium">
                    Hari tidak memotong cuti:{' '}
                    {leaveDaysCalc.skippedHolidays
                      .map((h) => `${h.date} (${getHolidayTypeLabel(h.holidayType)}: ${h.title})`)
                      .join(', ')}
                  </p>
                )}
                <p className="text-[11px] text-slate-500">
                  {leaveType === 'sick'
                    ? 'Hari kerja Senin–Jumat saja. Sakit yang disetujui HRD tidak memotong gaji & tidak memotong jatah cuti 12 hari.'
                    : leaveType === 'leave'
                      ? 'Hari kerja Senin–Jumat saja. Sabtu, Minggu, Libur Nasional & Cuti Bersama tidak memotong jatah cuti tahunan.'
                      : leaveType === 'present_note'
                        ? 'Keterangan khusus saat Anda masuk kerja agar HRD dapat membebaskan potongan keterlambatan.'
                        : 'Hari kerja Senin–Jumat saja. Pengajuan izin akan ditinjau oleh HRD untuk status potongan jatah cuti / gaji.'}
                </p>
              </div>

              {/* Upload Surat Keterangan Dokter */}
              {(leaveType === 'sick' || leaveType === 'permission') && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Upload Foto Surat Keterangan Dokter{' '}
                    <span className="text-slate-500 font-normal">
                      ({leaveType === 'sick' ? 'Opsional jika ada; bila tidak ada wajib tulis sakitnya di bawah' : 'Opsional'})
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={doctorInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleDoctorNoteFileChange(e)}
                      className="hidden"
                      id="doctor-note-upload"
                    />
                    <label
                      htmlFor="doctor-note-upload"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-cyan-700" />
                      {compressingImg
                        ? 'Mengompres Gambar...'
                        : doctorNoteImage
                          ? 'Ganti Foto Surat Dokter'
                          : 'Pilih / Foto Surat Dokter'}
                    </label>
                    {doctorNoteImage && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewNoteUrl(doctorNoteImage)}
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded-lg hover:bg-cyan-100"
                        >
                          <FileImage className="w-3.5 h-3.5" />
                          Lihat Lampiran
                        </button>
                        <button
                          type="button"
                          onClick={() => setDoctorNoteImage('')}
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
                        >
                          <X className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {leaveType === 'sick'
                    ? doctorNoteImage
                      ? 'Keterangan Sakit / Diagnosa (Opsional karena surat dokter terlampir)'
                      : 'Keterangan Sakitnya Apa (Wajib diisi jika tidak ada surat dokter)'
                    : leaveType === 'present_note'
                      ? 'Keterangan Masuk Kerja untuk HRD (Wajib)'
                      : 'Alasan / Keterangan Pengajuan (Wajib)'}
                </label>
                <textarea
                  rows={3}
                  required={leaveType !== 'sick' || !doctorNoteImage}
                  maxLength={500}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder={
                    leaveType === 'sick'
                      ? 'Contoh: Demam tinggi & flu berat, istirahat di rumah'
                      : leaveType === 'present_note'
                        ? 'Contoh: Terlambat karena ban bocor / kunjungan dinas pagi bersama klien'
                        : 'Tuliskan keperluan atau alasan pengajuan Anda'
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-600"
                />
              </div>

              <button
                type="submit"
                disabled={submittingLeave || compressingImg}
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-xl hover:from-slate-800 hover:to-cyan-800 disabled:opacity-50 transition-all shadow-sm"
              >
                {submittingLeave ? 'Mengirim Pengajuan ke HRD...' : 'Kirim Pengajuan ke HRD'}
              </button>
            </form>

            {/* Daftar Riwayat Pengajuan Pribadi */}
            <div className="lg:col-span-6 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">
                  Riwayat Pengajuan &amp; Keputusan HRD
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  Terpakai: {leaveBalance.usedDays} hr · Sisa: {leaveBalance.remainingDays} hr
                </span>
              </div>

              <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                {myLeaveRequests.length === 0 ? (
                  <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                    Belum ada pengajuan sakit, cuti, izin, atau keterangan khusus.
                  </div>
                ) : (
                  myLeaveRequests.map((req) => (
                    <div
                      key={req.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-900">
                          {getLeaveTypeLabel(req.leaveType)} ·{' '}
                          <span className="font-mono text-slate-600">
                            {req.startDate === req.endDate
                              ? req.startDate
                              : `${req.startDate} s/d ${req.endDate}`}
                          </span>{' '}
                          <span className="font-normal text-slate-500">
                            ({req.effectiveDays} hr)
                          </span>
                        </div>
                        <span
                          className={`font-semibold ${
                            req.status === 'approved'
                              ? 'text-emerald-700'
                              : req.status === 'rejected'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {req.status === 'approved'
                            ? 'Disetujui HRD'
                            : req.status === 'rejected'
                              ? 'Ditolak'
                              : 'Menunggu HRD'}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{req.reason}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          {req.status === 'approved' && (
                            <>
                              <span className="font-medium text-emerald-700">
                                {req.deductSalary ? 'Potong Gaji' : 'Tidak Potong Gaji'}
                              </span>
                              <span>·</span>
                              <span className="font-medium">
                                {req.deductLeaveQuota
                                  ? `Potong Jatah Cuti (${req.effectiveDays} hr)`
                                  : 'Tidak Potong Jatah Cuti'}
                              </span>
                              {req.waiveLateDeduction && (
                                <>
                                  <span>·</span>
                                  <span className="text-cyan-800 font-medium">
                                    Potongan Telat Dibebaskan
                                  </span>
                                </>
                              )}
                            </>
                          )}
                          {req.hrNote && (
                            <span className="text-slate-700">Catatan HRD: {req.hrNote}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {req.doctorNoteImage && (
                            <button
                              type="button"
                              onClick={() => setPreviewNoteUrl(req.doctorNoteImage)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-cyan-800 bg-white border border-cyan-200 rounded hover:bg-cyan-50"
                            >
                              <FileImage className="w-3 h-3" />
                              Surat Dokter
                            </button>
                          )}
                          {req.status === 'pending' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deleteLeaveRequest(req.id);
                                  onToast('Pengajuan dibatalkan.', 'success');
                                } catch {
                                  onToast('Gagal membatalkan pengajuan.', 'error');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              Batal
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Bagian 2: Ringkasan Singkat & Dropdown Daftar Absen Per Hari */}
      <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        {/* Ringkasan Angka Singkat Selalu Terlihat */}
        <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-cyan-50/40 to-indigo-50/30">
          <div className="p-3 rounded-xl bg-white border border-slate-200 min-w-0">
            <p className="text-[11px] text-slate-500 truncate">Hadir</p>
            <p className="text-base sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5 truncate">
              {personalSummary.presentDays} hr
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200 min-w-0">
            <p className="text-[11px] text-slate-500 truncate">Terlambat</p>
            <p
              className={`text-base sm:text-xl font-bold font-mono tabular-nums mt-0.5 truncate ${
                personalSummary.lateDays > 0 ? 'text-red-600' : 'text-emerald-600'
              }`}
            >
              {personalSummary.lateDays} kali
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200 min-w-0">
            <p className="text-[11px] text-slate-500 truncate">Total Telat Dihitung</p>
            <p
              className={`text-sm sm:text-xl font-bold font-mono tabular-nums mt-0.5 truncate ${
                personalSummary.chargeableLateMinutes > 0 ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {formatDurationHoursMinutes(personalSummary.chargeableLateMinutes)}
            </p>
            {personalSummary.waivedLateMinutes > 0 && (
              <p className="text-[10px] text-emerald-700 truncate">
                Dibebaskan HRD: {formatDurationHoursMinutes(personalSummary.waivedLateMinutes)}
              </p>
            )}
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200 min-w-0">
            <p className="text-[11px] text-slate-500 truncate">Sisa Cuti Tahunan</p>
            <p className="text-base sm:text-xl font-bold font-mono tabular-nums text-cyan-800 mt-0.5 truncate">
              {leaveBalance.remainingDays} / {leaveBalance.quota} hr
            </p>
          </div>
        </div>

        {/* Tombol Dropdown Lipat Daftar Absen Per Hari */}
        <button
          type="button"
          onClick={() => setHistoryOpen((prev) => !prev)}
          aria-expanded={historyOpen}
          className="w-full px-5 py-3.5 bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 hover:from-slate-200/70 hover:to-cyan-100/70 transition-colors flex items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              Daftar Absensi &amp; Hari Terlambat Saya
            </h2>
            <p className="text-xs text-slate-600 mt-0.5 truncate">
              Periode {startDate} s/d {endDate} ·{' '}
              {historyOpen ? 'Ketuk untuk menutup daftar' : 'Ketuk untuk buka rincian per hari'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 shadow-sm">
            {historyOpen ? (
              <>
                Tutup
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Lihat Daftar ({filteredHistory.length})
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </span>
        </button>

        {/* Isi Tabel Rincian (Hanya Terbuka saat Dropdown Diklik) */}
        {historyOpen && (
          <div className="p-4 sm:p-5 space-y-4 border-t border-slate-200">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
                  aria-label="Dari tanggal"
                />
                <span className="text-xs text-slate-400">s/d</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
                  aria-label="Sampai tanggal"
                />
                <button
                  type="button"
                  onClick={() => applyPreset(7)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  7 Hari
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('month')}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  Bulan Ini
                </button>
              </div>

              <div className="grid grid-cols-2 sm:inline-flex w-full lg:w-auto gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
                <button
                  type="button"
                  onClick={() => setOnlyLateDays(false)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                    !onlyLateDays
                      ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                      : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                  }`}
                >
                  Semua Hari
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyLateDays(true)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                    onlyLateDays
                      ? 'bg-gradient-to-r from-red-600 via-rose-600 to-orange-600 text-white shadow-sm'
                      : 'bg-gradient-to-r from-white to-rose-50/40 text-red-700 hover:from-rose-50 hover:to-red-50'
                  }`}
                >
                  Terlambat ({personalSummary.lateDays})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-max min-w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                    <th className="py-3 px-4 text-left whitespace-nowrap">Hari &amp; Tanggal</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jam In</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jam Out</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Lokasi &amp; Catatan</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jarak</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Status Keterlambatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500 text-xs">
                        <Clock className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                        Belum ada catatan absensi pada rentang tanggal ini.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((rec, idx) => {
                      const effLate = getEffectiveLateMinutes(rec, settings);
                      const isLate = effLate > 0;
                      return (
                        <tr
                          key={rec.id}
                          className={
                            isLate
                              ? 'bg-red-50/70 hover:bg-red-100/60'
                              : idx % 2 === 1
                                ? 'bg-slate-50/70 hover:bg-slate-100/70'
                                : 'bg-white hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-4 text-left whitespace-nowrap">
                            <span className="font-medium text-slate-900">
                              {formatIndonesianDate(rec.date)}
                            </span>
                            <span className="text-slate-400"> · </span>
                            <span className="text-xs font-mono tabular-nums text-slate-500">
                              {rec.date}
                            </span>
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              isLate ? 'text-red-600 font-semibold' : 'text-slate-900'
                            }`}
                          >
                            {rec.clockInTime}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {rec.clockOutTime || 'Belum Out'}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-700">
                            <div className="space-y-0.5 max-w-[260px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={rec.isFieldBypass ? 'text-sky-700 font-medium' : ''}>
                                  {rec.isFieldBypass ? 'Tugas Lapangan' : 'Area Kantor'}
                                </span>
                                {localOfflineIds.has(rec.id) ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                                    Menunggu Sinyal
                                  </span>
                                ) : rec.syncStatus === 'offline_synced' ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800 text-[10px] font-semibold">
                                    Sync Offline
                                  </span>
                                ) : null}
                              </div>
                              {rec.fieldNote && (
                                <span className="block text-slate-600 truncate" title={rec.fieldNote}>
                                  Tujuan: {rec.fieldNote}
                                </span>
                              )}
                              {rec.clockInAddress && (
                                <span
                                  className="block text-[11px] text-slate-500 truncate"
                                  title={rec.clockInAddress}
                                >
                                  {rec.clockInAddress}
                                </span>
                              )}
                              {buildGoogleMapsUrl(rec.clockInLat, rec.clockInLng) && (
                                <a
                                  href={buildGoogleMapsUrl(rec.clockInLat, rec.clockInLng)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-700 hover:underline"
                                >
                                  <MapPin className="w-3 h-3" />
                                  {rec.clockInLat.toFixed(5)}, {rec.clockInLng.toFixed(5)}
                                </a>
                              )}
                              {rec.hrRemark && (
                                <span className="block text-[11px] font-medium text-cyan-800">
                                  Ket. HRD: {rec.hrRemark}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {rec.clockInDistanceMeters.toLocaleString('id-ID')} m
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap font-mono tabular-nums text-xs">
                            {isLate ? (
                              <span className="inline-flex flex-col items-end">
                                <span
                                  className={
                                    rec.waiveLateDeduction
                                      ? 'line-through text-slate-400'
                                      : 'text-red-600 font-semibold'
                                  }
                                >
                                  Terlambat {formatDurationHoursMinutes(effLate)}
                                </span>
                                {rec.waiveLateDeduction && (
                                  <span className="text-[10px] font-semibold text-emerald-700">
                                    Dibebaskan HRD
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Tepat Waktu</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500 md:hidden">
              Geser tabel ke samping untuk melihat seluruh kolom.
            </p>
          </div>
        )}
      </section>

      {/* Modal Preview Foto Surat Dokter */}
      {previewNoteUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Lampiran Surat Keterangan Dokter
              </h3>
              <button
                type="button"
                onClick={() => setPreviewNoteUrl(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center p-2">
              <img
                src={previewNoteUrl}
                alt="Surat Keterangan Dokter"
                className="max-w-full h-auto rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
