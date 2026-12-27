import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  Banknote,
  BellRing,
  CheckCircle2,
  ClipboardList,
  LogOut,
  QrCode,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import {
  AdminEmployeesView,
  AdminSettingsView,
} from './components/AdminSettingsView';
import { AppLoadingScreen } from './components/AppLoadingScreen';
import { EmployeeView } from './components/EmployeeView';
import { ManagementDashboard } from './components/ManagementDashboard';
import { PayrollView } from './components/PayrollView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ReportsView } from './components/ReportsView';
import { ShareAppModal } from './components/ShareAppModal';
import { usePendingLeaveAlert } from './hooks/usePendingLeaveAlert';
import { useSecurityAlertAlarm } from './hooks/useSecurityAlertAlarm';
import { auth, googleProvider } from './lib/firebase';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  DEFAULT_SETTINGS,
  ensureUserAndInitialData,
  resolveSecurityAlert,
  subscribeAttendance,
  subscribeCompanyHolidays,
  subscribeCompanySettings,
  subscribeEmployees,
  subscribeLeaveRequests,
  subscribePayroll,
  subscribeSecurityAlerts,
} from './services/firestoreService';
import {
  AdminTab,
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  LeaveRequest,
  PayrollRecord,
  SecurityAlert,
  UserProfile,
} from './types/attendance';

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [linkedEmployee, setLinkedEmployee] = useState<Employee | null>(null);
  const [accessDeniedReason, setAccessDeniedReason] = useState<
    null | { type: 'unregistered' | 'inactive'; email: string }
  >(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_SETTINGS);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [payrollRecords, setPayrollRecords] = useState<PayrollRecord[]>([]);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlert[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [companyHolidays, setCompanyHolidays] = useState<CompanyHoliday[]>([]);

  const [activeAdminTab, setActiveAdminTab] = useState<AdminTab>('management');
  const [showShareModal, setShowShareModal] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [isAppUpdating, setIsAppUpdating] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const handleSplashFinished = useCallback(() => {
    setSplashDone(true);
  }, []);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  };

  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    const updateHandler = () => setIsAppUpdating(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    window.addEventListener('gkk-app-updating', updateHandler);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handler);
      window.removeEventListener('gkk-app-updating', updateHandler);
    };
  }, []);

  useEffect(() => {
    getRedirectResult(auth).catch((err) => {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal menyelesaikan login Google.'
      );
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAccessDeniedReason(null);
      if (!nextUser) {
        setProfile(null);
        setLinkedEmployee(null);
        setEmployees([]);
        setAttendanceRecords([]);
        setPayrollRecords([]);
        setSecurityAlerts([]);
        setLeaveRequests([]);
        setCompanyHolidays([]);
        setAuthReady(true);
        return;
      }

      try {
        const res = await ensureUserAndInitialData(nextUser);
        if (res.status === 'unregistered' || res.status === 'inactive') {
          setProfile(null);
          setLinkedEmployee(null);
          setAccessDeniedReason({ type: res.status, email: res.email });
        } else {
          setProfile(res.profile);
          setLinkedEmployee(res.linkedEmployee);
        }
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Gagal memuat profil pengguna.'
        );
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  const isActualAdmin =
    profile?.role === 'admin' ||
    (user?.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const isActualManagement = isActualAdmin || profile?.role === 'management';

  useEffect(() => {
    if (!authReady || !user || !profile) return;

    const unsubSettings = subscribeCompanySettings(setSettings);
    const unsubEmployees = subscribeEmployees(setEmployees, {
      uid: user.uid,
      email: user.email || '',
      isManagementOrAdmin: isActualManagement,
    });
    const unsubAttendance = subscribeAttendance(
      setAttendanceRecords,
      isActualManagement ? undefined : user.uid,
      user.uid
    );
    const unsubPayroll = subscribePayroll(
      setPayrollRecords,
      isActualManagement ? undefined : user.uid,
      user.uid
    );
    const unsubAlerts = subscribeSecurityAlerts(
      setSecurityAlerts,
      isActualManagement ? undefined : user.uid,
      user.uid
    );
    const unsubLeaves = subscribeLeaveRequests(
      setLeaveRequests,
      isActualManagement ? undefined : user.uid,
      user.uid
    );
    const unsubHolidays = subscribeCompanyHolidays(setCompanyHolidays);

    return () => {
      unsubSettings();
      unsubEmployees();
      unsubAttendance();
      unsubPayroll();
      unsubAlerts();
      unsubLeaves();
      unsubHolidays();
    };
  }, [authReady, isActualManagement, profile, user]);

  // Daftar pengajuan izin/sakit/cuti yang menunggu persetujuan HRD
  const pendingLeaveRequests = useMemo(
    () => leaveRequests.filter((req) => req.status === 'pending'),
    [leaveRequests]
  );

  const pendingEmployeeNames = useMemo(
    () => Array.from(new Set(pendingLeaveRequests.map((req) => req.employeeName))),
    [pendingLeaveRequests]
  );

  const pendingEmployeesPreview = useMemo(() => {
    if (pendingEmployeeNames.length === 0) return '';
    if (pendingEmployeeNames.length <= 3) return pendingEmployeeNames.join(', ');
    return `${pendingEmployeeNames.slice(0, 3).join(', ')} (+${pendingEmployeeNames.length - 3} lainnya)`;
  }, [pendingEmployeeNames]);

  const { autoplayBlocked: leaveAlertBlocked, isPlaying: leaveAlertPlaying, playAlert3Times } =
    usePendingLeaveAlert({
      enabled: Boolean(authReady && splashDone && user && profile && isActualManagement),
      pendingCount: pendingLeaveRequests.length,
    });

  const handleJumpToPendingApprovals = useCallback(() => {
    setActiveAdminTab('management');
    window.setTimeout(() => {
      const target = document.getElementById('pending-leave-approval-section');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }, []);

  // Alarm keamanan khusus Admin (Fake GPS, teleportasi, manipulasi jam, akses ilegal DB)
  const criticalSecurityAlerts = useMemo(
    () =>
      securityAlerts.filter(
        (alert) =>
          !alert.resolved &&
          (alert.severity === 'blocked' ||
            alert.riskScore >= 60 ||
            alert.actionType === 'unauthorized_access' ||
            alert.actionType === 'integrity_alert')
      ),
    [securityAlerts]
  );

  const latestCriticalAlert = criticalSecurityAlerts[0] || null;

  const {
    autoplayBlocked: secAlarmBlocked,
    isSounding: secAlarmSounding,
    muted: secAlarmMuted,
    setMuted: setSecAlarmMuted,
    playSecurityAlarm,
  } = useSecurityAlertAlarm({
    enabled: Boolean(authReady && splashDone && user && profile && isActualAdmin),
    criticalCount: criticalSecurityAlerts.length,
    latestAlertId: latestCriticalAlert?.id || '',
  });

  const handleJumpToSecurityFirewall = useCallback(() => {
    setActiveAdminTab('management');
    window.setTimeout(() => {
      const target = document.getElementById('security-firewall-section');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }, []);

  // Jembatan opsional ke aplikasi Android Kotlin Admin (tidak berpengaruh di browser biasa)
  useEffect(() => {
    if (!authReady || !user || !profile || !isActualAdmin) return;
    const win = window as typeof window & {
      KGKAdminBridge?: {
        setSessionToken?: (token: string) => void;
        triggerSecurityAlarm?: (count: number, summary: string) => void;
      };
    };
    const bridge = win.KGKAdminBridge;
    if (!bridge?.setSessionToken) return;

    let cancelled = false;
    const syncToken = async () => {
      try {
        const token = await user.getIdToken();
        if (!cancelled && token) {
          bridge.setSessionToken?.(token);
        }
      } catch {
        // Abaikan saat offline
      }
    };
    void syncToken();
    const refreshId = window.setInterval(() => void syncToken(), 45 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(refreshId);
    };
  }, [authReady, isActualAdmin, profile, user]);

  useEffect(() => {
    if (!isActualAdmin || criticalSecurityAlerts.length === 0 || !latestCriticalAlert) return;
    const win = window as typeof window & {
      KGKAdminBridge?: {
        triggerSecurityAlarm?: (count: number, summary: string) => void;
      };
    };
    win.KGKAdminBridge?.triggerSecurityAlarm?.(
      criticalSecurityAlerts.length,
      `${latestCriticalAlert.employeeName}: ${latestCriticalAlert.reasonSummary}`
    );
  }, [criticalSecurityAlerts.length, isActualAdmin, latestCriticalAlert]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const isTopWindow =
        typeof window !== 'undefined' && window.self === window.top;
      if (
        isTopWindow &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/web-storage-unsupported')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(
            redirectErr instanceof Error
              ? redirectErr.message
              : 'Gagal masuk dengan Google.'
          );
          return;
        }
      }
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan Google.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  // Profil Employee terdaftar di koleksi /employees (prioritaskan snapshot live agar perubahan Admin langsung berlaku)
  const matchedRegisteredEmployee = useMemo<Employee | null>(() => {
    if (!user) return null;
    const emailLower = (user.email || '').toLowerCase();
    const liveMatch = employees.find(
      (e) => e.linkedUid === user.uid || e.email.toLowerCase() === emailLower
    );
    return liveMatch || linkedEmployee;
  }, [employees, linkedEmployee, user]);

  const hasActiveRegisteredEmployee = Boolean(
    matchedRegisteredEmployee && matchedRegisteredEmployee.status === 'active'
  );

  // Tentukan profil Employee aktif saat user membuka portal absensi pribadi
  const activeEmployeeForView = useMemo<Employee | null>(() => {
    if (!user || !profile) return null;
    if (matchedRegisteredEmployee) return matchedRegisteredEmployee;

    return {
      id: profile.employeeId || `emp_${user.uid.slice(0, 12)}`,
      employeeCode: profile.role === 'admin' ? 'GKK-ADMIN' : 'GKK-USER',
      name: profile.displayName,
      email: profile.email,
      department: profile.department || (profile.role === 'admin' ? 'HR & Operasional' : 'Umum'),
      position:
        profile.role === 'admin'
          ? 'Admin / HRD'
          : profile.role === 'management'
            ? 'Manajemen'
            : profile.role === 'field'
              ? 'Karyawan Lapangan'
              : profile.role === 'general_manager'
                ? 'General Manager'
                : 'Karyawan Kantor',
      roleType: profile.role,
      bypassGeofence: profile.bypassGeofence || profile.role === 'field',
      baseSalary: 0,
      allowance: 0,
      linkedUid: user.uid,
      status: 'active',
    };
  }, [matchedRegisteredEmployee, profile, user]);

  // Layar Loading Awal 0% s/d 100% (Branding Gemilang Karya Konsultan)
  if (!authReady || !splashDone) {
    return (
      <AppLoadingScreen
        ready={authReady}
        onFinished={handleSplashFinished}
      />
    );
  }

  // Layar Penolakan jika email Google belum didaftarkan Admin di menu Tim atau berstatus nonaktif
  if (user && accessDeniedReason) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col justify-between">
        <header className="bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-950 text-white border-b border-cyan-500/20 px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <span className="text-xs sm:text-base lg:text-lg font-bold tracking-tight min-w-0 flex items-center gap-2">
            <img
              src="/pwa-192x192.png"
              alt="Logo Aplikasi Absensi Gemilang Karya Konsultan"
              className="w-6 h-6 rounded-md bg-white shrink-0"
            />
            <span className="truncate">Aplikasi Absensi Gemilang Karya Konsultan</span>
          </span>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/15 rounded-lg hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-cyan-300" />
            Ganti Akun
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-4 text-center shadow-sm">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 mx-auto flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-semibold text-slate-900">
              {accessDeniedReason.type === 'inactive'
                ? 'Akun Karyawan Nonaktif'
                : 'Email Belum Terdaftar di Perusahaan'}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {accessDeniedReason.type === 'inactive' ? (
                <>
                  Akun dengan email <strong className="font-mono text-slate-900">{accessDeniedReason.email}</strong> berstatus nonaktif. Hubungi Admin / HRD untuk mengaktifkan kembali akses Anda.
                </>
              ) : (
                <>
                  Email <strong className="font-mono text-slate-900">{accessDeniedReason.email}</strong> belum didaftarkan oleh Admin / HRD di daftar Tim. Silakan hubungi Admin untuk mendaftarkan email Google Anda atau login dengan akun Google yang sudah terdaftar.
                </>
              )}
            </p>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-xl hover:from-slate-800 hover:to-cyan-800 transition-all"
            >
              Keluar &amp; Gunakan Akun Lain
            </button>
          </div>
        </main>

        <OfflineIndicator />
      </div>
    );
  }

  // Layar Login Google Sign-In
  if (!user || !profile) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col justify-between">
        <header className="bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-950 text-white border-b border-cyan-500/20 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 sm:gap-8">
          <span className="text-xs sm:text-base lg:text-lg font-bold tracking-tight min-w-0 flex items-center gap-2">
            <img
              src="/pwa-192x192.png"
              alt="Logo Aplikasi Absensi Gemilang Karya Konsultan"
              className="w-6 h-6 rounded-md bg-white shrink-0"
            />
            <span className="truncate">Aplikasi Absensi Gemilang Karya Konsultan</span>
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
              <p className="text-xs font-semibold text-cyan-700">
                Sistem Kehadiran GPS &amp; Penggajian Otomatis
              </p>
              <h1
                className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Absensi Geofencing Akurat, Pemantauan Real-Time, &amp; Payroll Otomatis.
              </h1>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Tampilan otomatis menyesuaikan akun Anda: portal absensi GPS khusus untuk Karyawan Kantor &amp; Lapangan, serta dashboard monitoring, laporan Excel, dan penggajian untuk Manajemen &amp; HRD.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs text-slate-700">
                <div className="p-4 bg-gradient-to-br from-white via-slate-50 to-cyan-50/50 border border-slate-200 rounded-xl">
                  <p className="font-semibold text-slate-900">
                    Karyawan Kantor &amp; Lapangan
                  </p>
                  <p className="mt-1 text-slate-600">
                    Peta Google Maps, tombol In/Out, ringkasan terlambat, &amp; bebas geofence untuk tim lapangan.
                  </p>
                </div>
                <div className="p-4 bg-gradient-to-br from-white via-slate-50 to-indigo-50/50 border border-slate-200 rounded-xl">
                  <p className="font-semibold text-slate-900">
                    HRD &amp; Manajemen Real-Time
                  </p>
                  <p className="mt-1 text-slate-600">
                    Monitoring langsung, report jam terlambat per tanggal, penggajian otomatis, &amp; ekspor Excel.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-center space-y-5 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Masuk ke Workspace Perusahaan
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Masuk menggunakan email Google yang telah didaftarkan oleh Admin / HRD perusahaan.
                </p>
              </div>

              {authError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {authError}
                </div>
              )}

              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleSignIn()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-xl hover:from-slate-800 hover:to-cyan-800 disabled:opacity-50 transition-all shadow-sm"
              >
                <ShieldCheck className="w-4 h-4 text-cyan-300" />
                {signingIn ? 'Menghubungkan Akun...' : 'Masuk dengan Google'}
              </button>

              <p className="text-xs text-slate-500 leading-relaxed">
                Pastikan izin lokasi GPS diaktifkan pada browser agar jarak ke titik kantor dapat terdeteksi otomatis.
              </p>
            </div>
          </div>
        </main>

        <footer className="px-6 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 text-center">
          © Copyright Karya Gemilang Konsultan. Created By Windu Winata
        </footer>
      </div>
    );
  }

  const isShowingEmployeeView = !isActualManagement;
  const effectiveRoleView = isShowingEmployeeView
    ? 'employee'
    : isActualAdmin
      ? 'admin'
      : 'management';

  const adminNavItems: Array<{
    id: AdminTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }> = [
    { id: 'management', label: 'Dashboard Manajemen', mobileLabel: 'Pantau', icon: Activity },
    { id: 'my_attendance', label: 'Absen Saya', mobileLabel: 'Absen', icon: UserCheck },
    { id: 'reports', label: 'Laporan In/Out & Telat', mobileLabel: 'Laporan', icon: ClipboardList },
    { id: 'payroll', label: 'Penggajian Otomatis', mobileLabel: 'Payroll', icon: Banknote, adminOnly: true },
    { id: 'employees', label: 'Karyawan & Lapangan', mobileLabel: 'Tim', icon: Users, adminOnly: true },
    { id: 'settings', label: 'Shift & Titik Geofence', mobileLabel: 'Geofence', icon: Settings, adminOnly: true },
  ];

  const visibleNavItems = adminNavItems.filter(
    (item) => !item.adminOnly || effectiveRoleView === 'admin'
  );

  const mobileNavGridClass =
    visibleNavItems.length === 6
      ? 'grid-cols-6'
      : visibleNavItems.length === 5
        ? 'grid-cols-5'
        : visibleNavItems.length === 3
          ? 'grid-cols-3'
          : 'grid-cols-2';

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      language="id"
      region="ID"
    >
      <div className="min-h-screen bg-slate-100 flex flex-col">
        {isAppUpdating && (
          <div className="bg-cyan-700 text-white px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 sticky top-0 z-50 shadow-sm">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Memperbarui aplikasi ke versi terbaru secara otomatis...</span>
          </div>
        )}
        {/* Banner Kuota Google Maps (Case A Demo Key) */}
        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Kuota Google Maps Platform tercapai. Jika Anda pemilik aplikasi, kunjungi{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                situs developer Google Maps
              </a>{' '}
              untuk memperbarui kuota akun Anda.
            </span>
          </div>
        )}

        {/* Top Bar Contract (3 Zona Bersih — Tech Dark Gradient Header) */}
        <header className="bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-950 text-white border-b border-cyan-500/20 px-4 sm:px-6 h-14 flex items-center justify-between gap-3 sm:gap-6 sticky top-0 z-30">
          <span className="text-xs sm:text-base lg:text-lg font-bold tracking-tight min-w-0 flex items-center gap-2">
            <img
              src="/pwa-192x192.png"
              alt="Logo Aplikasi Absensi Gemilang Karya Konsultan"
              className="w-6 h-6 rounded-md bg-white shrink-0"
            />
            <span className="truncate">Aplikasi Absensi Gemilang Karya Konsultan</span>
          </span>

          <div className="hidden md:flex items-center gap-3 text-xs text-slate-300 truncate">
            <span className="truncate">{profile.displayName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-cyan-300 whitespace-nowrap">
              {effectiveRoleView === 'admin'
                ? 'Panel Admin / HRD'
                : effectiveRoleView === 'management'
                  ? 'Dashboard Manajemen'
                  : activeEmployeeForView?.bypassGeofence
                    ? 'Portal Karyawan Lapangan'
                    : activeEmployeeForView?.roleType === 'general_manager'
                      ? 'Portal General Manager'
                      : 'Portal Karyawan Kantor'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {effectiveRoleView === 'admin' && (
              <button
                type="button"
                onClick={() => setShowShareModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-cyan-200 bg-cyan-500/15 border border-cyan-400/30 rounded-lg hover:bg-cyan-500/25 transition-colors whitespace-nowrap shrink-0"
                title="Bagikan Link & Barcode QR Aplikasi ke HP Karyawan"
              >
                <QrCode className="w-3.5 h-3.5 text-cyan-300" />
                <span className="hidden sm:inline">Link &amp; QR</span>
              </button>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/15 rounded-lg hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 text-cyan-300" />
              Keluar
            </button>
          </div>
        </header>

        {/* Konten Utama: Terpisah Penuh antara Tampilan Karyawan vs Admin/Manajemen */}
        {isShowingEmployeeView && activeEmployeeForView ? (
          <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-5">
            <EmployeeView
              employee={activeEmployeeForView}
              currentUid={user.uid}
              settings={settings}
              attendanceRecords={attendanceRecords}
              leaveRequests={leaveRequests}
              holidays={companyHolidays}
              onToast={showToast}
            />
          </main>
        ) : (
          <div className="flex-1 flex flex-col md:flex-row max-w-[1440px] w-full mx-auto">
            {/* Sidebar Desktop Admin / Manajemen */}
            <aside className="hidden md:flex md:w-64 shrink-0 flex-col border-r border-slate-200 bg-white/95 p-4 space-y-1.5">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeAdminTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveAdminTab(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-xl transition-all text-left ${
                      active
                        ? 'bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-300' : ''}`} />
                    <span className="truncate flex-1">{item.label}</span>
                    {item.id === 'management' && pendingLeaveRequests.length > 0 && (
                      <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-bold text-white animate-blink-red-dot shrink-0">
                        {pendingLeaveRequests.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </aside>

            {/* Navigasi Mobile Bottom Bar untuk Admin / Manajemen */}
            <nav
              className={`md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid h-16 ${mobileNavGridClass}`}
            >
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeAdminTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveAdminTab(item.id)}
                    className={`relative flex flex-col items-center justify-center gap-1 px-1 min-w-0 transition-all ${
                      active
                        ? 'bg-gradient-to-b from-cyan-500/15 via-blue-500/10 to-transparent text-cyan-800 font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {active && (
                      <span className="absolute top-0 left-2 right-2 h-0.5 rounded-full bg-gradient-to-r from-cyan-500 to-indigo-600" />
                    )}
                    <div className="relative">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-700' : ''}`} />
                      {item.id === 'management' && pendingLeaveRequests.length > 0 && (
                        <span className="absolute -top-1.5 -right-2 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold text-white animate-blink-red-dot">
                          {pendingLeaveRequests.length}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] leading-tight truncate max-w-full">
                      {item.mobileLabel}
                    </span>
                  </button>
                );
              })}
            </nav>

            <main className="flex-1 p-4 sm:p-6 pb-8 min-w-0 space-y-6">
              {/* Alarm Keamanan Merah Berkedip Khusus Admin (Fake GPS / Manipulasi / Akses Ilegal) */}
              {isActualAdmin && criticalSecurityAlerts.length > 0 && latestCriticalAlert && (
                <div
                  role="alert"
                  className="animate-blink-red text-white border-2 border-white/80 rounded-2xl px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/40 flex items-center justify-center shrink-0">
                      <ShieldAlert className={`w-5 h-5 text-white ${secAlarmSounding ? 'animate-bounce' : 'animate-pulse'}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-extrabold leading-snug tracking-tight">
                        ALARM KEAMANAN: {criticalSecurityAlerts.length} Percobaan Fake GPS / Akses Ilegal Terdeteksi!
                      </p>
                      <p className="text-xs text-red-50 mt-0.5 leading-relaxed">
                        Terbaru: <strong>{latestCriticalAlert.employeeName}</strong> (
                        {latestCriticalAlert.actionType === 'unauthorized_access'
                          ? 'Akses Ilegal Database'
                          : latestCriticalAlert.actionType === 'integrity_alert'
                            ? 'Manipulasi Integritas'
                            : latestCriticalAlert.actionType === 'clock_out'
                              ? 'Clock-Out Diblokir'
                              : 'Clock-In Diblokir'}
                        ) — {latestCriticalAlert.reasonSummary}
                      </p>
                      {secAlarmBlocked && !secAlarmMuted && (
                        <p className="text-[11px] text-amber-200 font-medium mt-1">
                          Browser menahan suara otomatis — ketuk layar atau tombol Bunyikan untuk mendengar alarm keamanan.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0 sm:self-center">
                    <button
                      type="button"
                      onClick={() => void playSecurityAlarm()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-white/15 border border-white/35 rounded-xl hover:bg-white/25 transition-colors whitespace-nowrap"
                    >
                      <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      Bunyikan
                    </button>
                    <button
                      type="button"
                      onClick={() => setSecAlarmMuted((m) => !m)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-white/15 border border-white/35 rounded-xl hover:bg-white/25 transition-colors whitespace-nowrap"
                      title={secAlarmMuted ? 'Aktifkan suara alarm' : 'Bisukan suara alarm'}
                    >
                      <VolumeX className="w-3.5 h-3.5 shrink-0" />
                      {secAlarmMuted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await resolveSecurityAlert(latestCriticalAlert.id);
                          showToast('Peringatan keamanan terbaru ditandai selesai.', 'success');
                        } catch {
                          showToast('Gagal menyelesaikan peringatan.', 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700/90 border border-emerald-300/60 rounded-xl hover:bg-emerald-600 transition-colors whitespace-nowrap"
                    >
                      Tandai Aman
                    </button>
                    <button
                      type="button"
                      onClick={handleJumpToSecurityFirewall}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-red-700 bg-white rounded-xl hover:bg-red-50 shadow-sm transition-colors whitespace-nowrap"
                    >
                      Lihat Log
                    </button>
                  </div>
                </div>
              )}

              {/* Peringatan Merah Berkedip + Suara 3x untuk HRD jika ada karyawan izin menunggu di-approve */}
              {pendingLeaveRequests.length > 0 && (
                <div
                  role="alert"
                  className="animate-blink-red text-white border-2 rounded-2xl px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center shrink-0">
                      <BellRing className={`w-5 h-5 text-white ${leaveAlertPlaying ? 'animate-bounce' : ''}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-bold leading-snug">
                        PERHATIAN: Ada {pendingEmployeeNames.length} karyawan izin/sakit/cuti menunggu di-approve!
                      </p>
                      <p className="text-xs text-red-50 mt-0.5 leading-relaxed">
                        Total <strong>{pendingLeaveRequests.length} pengajuan</strong> menunggu keputusan HRD:{' '}
                        <span className="font-semibold underline decoration-white/60 underline-offset-2">
                          {pendingEmployeesPreview}
                        </span>
                      </p>
                      {leaveAlertBlocked && (
                        <p className="text-[11px] text-amber-200 font-medium mt-1">
                          Browser menahan suara otomatis — ketuk layar atau tombol Bunyikan 3x untuk mendengar nada peringatan.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 sm:self-center">
                    <button
                      type="button"
                      onClick={() => void playAlert3Times()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-white/15 border border-white/35 rounded-xl hover:bg-white/25 transition-colors whitespace-nowrap"
                      title="Putar ulang suara peringatan 3 kali"
                    >
                      <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      {leaveAlertPlaying ? 'Berbunyi...' : 'Bunyikan 3x'}
                    </button>
                    <button
                      type="button"
                      onClick={handleJumpToPendingApprovals}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-red-700 bg-white rounded-xl hover:bg-red-50 shadow-sm transition-colors whitespace-nowrap"
                    >
                      Lihat &amp; Approve
                    </button>
                  </div>
                </div>
              )}

              {activeAdminTab === 'management' && (
                <ManagementDashboard
                  currentUid={user.uid}
                  reviewerName={profile.displayName}
                  settings={settings}
                  employees={employees}
                  attendanceRecords={attendanceRecords}
                  securityAlerts={securityAlerts}
                  leaveRequests={leaveRequests}
                  holidays={companyHolidays}
                  isAdmin={isActualAdmin}
                  onToast={showToast}
                />
              )}

              {activeAdminTab === 'my_attendance' && activeEmployeeForView && (
                <div className="space-y-4">
                  {!hasActiveRegisteredEmployee && !isActualAdmin ? (
                    <div className="max-w-xl mx-auto bg-white border border-amber-200 rounded-2xl p-6 space-y-3 text-center shadow-sm">
                      <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-600 mx-auto flex items-center justify-center">
                        <AlertCircle className="w-5 h-5" />
                      </div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Profil Karyawan Belum Aktif di Menu Tim
                      </h2>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        Untuk melakukan absensi pribadi, email{' '}
                        <strong className="font-mono text-slate-900">{user.email}</strong>{' '}
                        harus didaftarkan dan berstatus <strong>Aktif</strong> oleh Admin / HRD pada menu{' '}
                        <strong>Karyawan &amp; Lapangan (Tim)</strong>.
                      </p>
                    </div>
                  ) : (
                    <>
                      {!hasActiveRegisteredEmployee && isActualAdmin && (
                        <div className="max-w-6xl mx-auto bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            <p className="leading-relaxed">
                              {matchedRegisteredEmployee
                                ? `Status profil Anda (${user.email}) di menu Tim saat ini Nonaktif. Anda tetap dapat absen sebagai Admin, tetapi aktifkan di menu Tim agar absensi masuk ke rekap Payroll.`
                                : `Email Admin (${user.email}) belum terdaftar di menu Tim (Karyawan & Lapangan). Anda tetap dapat absen sekarang, namun daftarkan email Anda di menu Tim bila ingin absensi ikut dihitung di Payroll & Laporan Karyawan.`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveAdminTab('employees')}
                            className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-medium hover:bg-amber-800 transition-colors whitespace-nowrap shrink-0"
                          >
                            Buka Menu Tim
                          </button>
                        </div>
                      )}
                      <EmployeeView
                        employee={activeEmployeeForView}
                        currentUid={user.uid}
                        settings={settings}
                        attendanceRecords={attendanceRecords}
                        leaveRequests={leaveRequests}
                        holidays={companyHolidays}
                        onToast={showToast}
                      />
                    </>
                  )}
                </div>
              )}

              {activeAdminTab === 'reports' && (
                <ReportsView
                  settings={settings}
                  employees={employees}
                  attendanceRecords={attendanceRecords}
                  payrollRecords={payrollRecords}
                  leaveRequests={leaveRequests}
                  holidays={companyHolidays}
                  isAdmin={isActualAdmin}
                  onToast={showToast}
                />
              )}

              {activeAdminTab === 'payroll' && effectiveRoleView === 'admin' && (
                <PayrollView
                  currentUid={user.uid}
                  settings={settings}
                  employees={employees}
                  attendanceRecords={attendanceRecords}
                  payrollRecords={payrollRecords}
                  leaveRequests={leaveRequests}
                  holidays={companyHolidays}
                  onToast={showToast}
                />
              )}

              {activeAdminTab === 'employees' && effectiveRoleView === 'admin' && (
                <AdminEmployeesView
                  employees={employees}
                  leaveRequests={leaveRequests}
                  holidays={companyHolidays}
                  officeName={settings.officeName}
                  onToast={showToast}
                />
              )}

              {activeAdminTab === 'settings' && effectiveRoleView === 'admin' && (
                <AdminSettingsView
                  currentUid={user.uid}
                  settings={settings}
                  holidays={companyHolidays}
                  isAdmin={isActualAdmin}
                  dataCounts={{
                    employees: employees.length,
                    attendance: attendanceRecords.length,
                    payroll: payrollRecords.length,
                    alerts: securityAlerts.length,
                    leaves: leaveRequests.length,
                    holidays: companyHolidays.length,
                  }}
                  onToast={showToast}
                />
              )}
            </main>
          </div>
        )}

        <footer
          className={`px-6 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 text-center ${
            !isShowingEmployeeView ? 'pb-20 md:pb-4' : ''
          }`}
        >
          © Copyright Karya Gemilang Konsultan. Created By Windu Winata
        </footer>

        {/* Toast Notifikasi */}
        {toast && (
          <div className="fixed bottom-20 md:bottom-5 left-4 right-4 md:left-auto md:right-5 z-50 md:max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-2.5 text-xs font-medium">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        )}

        <ShareAppModal
          open={showShareModal}
          onClose={() => setShowShareModal(false)}
          officeName={settings.officeName}
          onToast={showToast}
        />

        <OfflineIndicator />
      </div>
    </APIProvider>
  );
}
