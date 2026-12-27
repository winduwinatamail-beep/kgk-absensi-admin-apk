import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileImage,
  MapPin,
  MessageSquarePlus,
  Navigation,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  createLeaveRequest,
  deleteLeaveRequest,
  deleteSecurityAlert,
  resolveSecurityAlert,
  reviewLeaveRequest,
  updateAttendanceByAdmin,
} from '../services/firestoreService';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  LeaveRequest,
  LeaveType,
  SecurityAlert,
} from '../types/attendance';
import {
  calculateEffectiveLeaveDays,
  computeCorrectedAttendancePayload,
  computeEmployeeLeaveBalance,
  doesRequestCoverDate,
  formatCutoffTimeString,
  formatDurationHoursMinutes,
  formatIndonesianDate,
  getEffectiveLateMinutes,
  getHolidayTypeLabel,
  getLeaveTypeLabel,
  getLocalDateString,
  getRoleLabel,
  matchesEmployeeLeave,
} from '../utils/attendanceCalculations';
import { buildGoogleMapsUrl, getOfflineSyncDelayMinutes } from '../utils/geoTagging';
import { ManagementLiveMap } from './GoogleMapsGeofence';

interface ManagementDashboardProps {
  currentUid?: string;
  reviewerName?: string;
  settings: CompanySettings;
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  securityAlerts?: SecurityAlert[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  isAdmin?: boolean;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
}

export const ManagementDashboard: React.FC<ManagementDashboardProps> = ({
  currentUid = '',
  reviewerName = 'Admin / HRD',
  settings,
  employees,
  attendanceRecords,
  securityAlerts = [],
  leaveRequests = [],
  holidays = [],
  isAdmin = false,
  onToast,
}) => {
  const todayStr = getLocalDateString();
  const [selectedDept, setSelectedDept] = useState<string>('ALL');

  // Preview lampiran surat dokter
  const [previewNoteUrl, setPreviewNoteUrl] = useState<string | null>(null);

  // Modal tinjau pengajuan karyawan
  const [reviewingReq, setReviewingReq] = useState<LeaveRequest | null>(null);
  const [reviewDeductQuota, setReviewDeductQuota] = useState<boolean>(false);
  const [reviewWaiveLate, setReviewWaiveLate] = useState<boolean>(true);
  const [reviewDeductSalary, setReviewDeductSalary] = useState<boolean>(false);
  const [reviewHrNote, setReviewHrNote] = useState<string>('');
  const [savingReview, setSavingReview] = useState<boolean>(false);

  // Modal HRD input keterangan / sakit / cuti langsung untuk karyawan
  const [hrEntryOpen, setHrEntryOpen] = useState<boolean>(false);
  const [hrTargetEmployeeId, setHrTargetEmployeeId] = useState<string>('');
  const [hrLeaveType, setHrLeaveType] = useState<LeaveType>('sick');
  const [hrStartDate, setHrStartDate] = useState<string>(todayStr);
  const [hrEndDate, setHrEndDate] = useState<string>(todayStr);
  const [hrReason, setHrReason] = useState<string>('');
  const [hrDeductQuota, setHrDeductQuota] = useState<boolean>(false);
  const [hrWaiveLate, setHrWaiveLate] = useState<boolean>(true);
  const [hrDeductSalary, setHrDeductSalary] = useState<boolean>(false);
  const [savingHrEntry, setSavingHrEntry] = useState<boolean>(false);

  // Modal edit jam masuk/pulang & keterangan HRD pada absen yang sudah masuk
  const [remarkTargetAtt, setRemarkTargetAtt] = useState<AttendanceRecord | null>(null);
  const [attClockInInput, setAttClockInInput] = useState<string>('');
  const [attClockOutInput, setAttClockOutInput] = useState<string>('');
  const [attRemarkText, setAttRemarkText] = useState<string>('');
  const [attWaiveLate, setAttWaiveLate] = useState<boolean>(true);
  const [savingAttRemark, setSavingAttRemark] = useState<boolean>(false);

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees]
  );

  const departments = useMemo(() => {
    const set = new Set(activeEmployees.map((e) => e.department));
    return ['ALL', ...Array.from(set)];
  }, [activeEmployees]);

  const todayHoliday = useMemo(
    () => holidays.find((h) => h.date === todayStr) || null,
    [holidays, todayStr]
  );

  const todayRecords = useMemo(() => {
    return attendanceRecords.filter((rec) => {
      if (rec.date !== todayStr) return false;
      if (selectedDept !== 'ALL' && rec.department !== selectedDept) return false;
      return true;
    });
  }, [attendanceRecords, selectedDept, todayStr]);

  const scopedEmployees = useMemo(() => {
    if (selectedDept === 'ALL') return activeEmployees;
    return activeEmployees.filter((e) => e.department === selectedDept);
  }, [activeEmployees, selectedDept]);

  const presentEmployeeIds = new Set(todayRecords.map((r) => r.employeeId));
  const lateTodayCount = todayRecords.filter(
    (r) => getEffectiveLateMinutes(r, settings) > 0
  ).length;
  const onTimeTodayCount = todayRecords.filter(
    (r) => getEffectiveLateMinutes(r, settings) === 0
  ).length;
  const fieldTodayCount = todayRecords.filter((r) => r.isFieldBypass).length;
  const notYetCount = scopedEmployees.filter(
    (e) => !presentEmployeeIds.has(e.id)
  ).length;

  const missingEmployees = scopedEmployees.filter(
    (e) => !presentEmployeeIds.has(e.id)
  );

  const scopedLeaveRequests = useMemo(() => {
    return leaveRequests
      .filter((req) => selectedDept === 'ALL' || req.department === selectedDept)
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return b.startDate.localeCompare(a.startDate);
      });
  }, [leaveRequests, selectedDept]);

  const pendingLeaveCount = useMemo(
    () => scopedLeaveRequests.filter((req) => req.status === 'pending').length,
    [scopedLeaveRequests]
  );

  const getEmployeeTodayLeave = (emp: Employee) => {
    const matches = leaveRequests.filter(
      (req) => matchesEmployeeLeave(emp, req) && doesRequestCoverDate(req, todayStr)
    );
    return (
      matches.find((r) => r.status === 'approved') ||
      matches.find((r) => r.status === 'pending') ||
      null
    );
  };

  // Deteksi beberapa akun karyawan berbeda yang absen dari 1 perangkat yang sama hari ini ("Titip Absen")
  const sharedDeviceGroups = useMemo(() => {
    const map = new Map<string, AttendanceRecord[]>();
    for (const rec of todayRecords) {
      if (!rec.deviceSignature) continue;
      const list = map.get(rec.deviceSignature) || [];
      list.push(rec);
      map.set(rec.deviceSignature, list);
    }
    const suspicious: Array<{ signature: string; names: string[] }> = [];
    for (const [sig, recs] of map.entries()) {
      const uniqueNames = Array.from(new Set(recs.map((r) => r.employeeName)));
      if (uniqueNames.length > 1) {
        suspicious.push({ signature: sig, names: uniqueNames });
      }
    }
    return suspicious;
  }, [todayRecords]);

  const activeAlerts = useMemo(
    () => securityAlerts.filter((a) => !a.resolved),
    [securityAlerts]
  );

  const blockedAlertsCount = useMemo(
    () => activeAlerts.filter((a) => a.severity === 'blocked').length,
    [activeAlerts]
  );

  const openReviewModal = (req: LeaveRequest) => {
    setReviewingReq(req);
    setReviewDeductQuota(req.leaveType === 'leave');
    setReviewWaiveLate(true);
    setReviewDeductSalary(false);
    setReviewHrNote(req.hrNote || '');
  };

  const handleSubmitReview = async (status: 'approved' | 'rejected') => {
    if (!reviewingReq || !currentUid) return;
    setSavingReview(true);
    try {
      await reviewLeaveRequest(reviewingReq.id, {
        status,
        deductLeaveQuota: status === 'approved' ? reviewDeductQuota : false,
        waiveLateDeduction: status === 'approved' ? reviewWaiveLate : false,
        deductSalary: status === 'approved' ? reviewDeductSalary : false,
        hrNote: reviewHrNote,
        reviewedBy: currentUid,
        reviewedByName: reviewerName,
      });
      setReviewingReq(null);
      onToast?.(
        status === 'approved'
          ? `Pengajuan ${reviewingReq.employeeName} disetujui.`
          : `Pengajuan ${reviewingReq.employeeName} ditolak.`,
        'success'
      );
    } catch {
      onToast?.('Gagal menyimpan keputusan HRD.', 'error');
    } finally {
      setSavingReview(false);
    }
  };

  const openHrQuickEntry = (emp?: Employee, defaultType: LeaveType = 'sick') => {
    const target = emp || activeEmployees[0];
    setHrTargetEmployeeId(target?.id || '');
    setHrLeaveType(defaultType);
    setHrStartDate(todayStr);
    setHrEndDate(todayStr);
    setHrReason('');
    setHrDeductQuota(defaultType === 'leave');
    setHrWaiveLate(true);
    setHrDeductSalary(false);
    setHrEntryOpen(true);
  };

  const hrEffectiveDaysCalc = useMemo(
    () => calculateEffectiveLeaveDays(hrStartDate, hrEndDate, holidays),
    [holidays, hrEndDate, hrStartDate]
  );

  const handleSaveHrQuickEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUid) return;
    const emp = activeEmployees.find((item) => item.id === hrTargetEmployeeId);
    if (!emp) {
      onToast?.('Pilih karyawan terlebih dahulu.', 'error');
      return;
    }
    if (!hrReason.trim()) {
      onToast?.('Keterangan wajib diisi.', 'error');
      return;
    }
    setSavingHrEntry(true);
    try {
      await createLeaveRequest({
        employeeId: emp.id,
        employeeUid: emp.linkedUid || '',
        employeeName: emp.name,
        department: emp.department,
        leaveType: hrLeaveType,
        startDate: hrStartDate,
        endDate: hrEndDate >= hrStartDate ? hrEndDate : hrStartDate,
        effectiveDays: hrEffectiveDaysCalc.effectiveDays,
        reason: hrReason.trim(),
        doctorNoteImage: '',
        createdByUid: currentUid,
        autoApproveByHr: true,
        deductLeaveQuota: hrDeductQuota,
        waiveLateDeduction: hrWaiveLate,
        deductSalary: hrDeductSalary,
        hrNote: hrReason.trim(),
        reviewerName,
      });
      setHrEntryOpen(false);
      onToast?.(`Keterangan ${getLeaveTypeLabel(hrLeaveType)} untuk ${emp.name} tersimpan.`, 'success');
    } catch {
      onToast?.('Gagal menyimpan keterangan HRD.', 'error');
    } finally {
      setSavingHrEntry(false);
    }
  };

  const correctedAttPreview = useMemo(() => {
    if (!remarkTargetAtt) return null;
    return computeCorrectedAttendancePayload({
      record: remarkTargetAtt,
      clockInInput: attClockInInput,
      clockOutInput: attClockOutInput,
      hrRemark: attRemarkText,
      waiveLateDeduction: attWaiveLate,
      settings,
    });
  }, [attClockInInput, attClockOutInput, attRemarkText, attWaiveLate, remarkTargetAtt, settings]);

  const handleSaveAttendanceRemark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remarkTargetAtt) return;
    const computed = computeCorrectedAttendancePayload({
      record: remarkTargetAtt,
      clockInInput: attClockInInput,
      clockOutInput: attClockOutInput,
      hrRemark: attRemarkText,
      waiveLateDeduction: attWaiveLate,
      settings,
    });
    if (!computed.ok) {
      onToast?.(computed.error, 'error');
      return;
    }
    setSavingAttRemark(true);
    try {
      await updateAttendanceByAdmin(remarkTargetAtt.id, computed.data);
      setRemarkTargetAtt(null);
      onToast?.(
        `Absensi ${remarkTargetAtt.employeeName} diperbarui (Jam Masuk ${computed.data.clockInTime}).`,
        'success'
      );
    } catch {
      onToast?.('Gagal menyimpan koreksi absensi.', 'error');
    } finally {
      setSavingAttRemark(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Banner Hari Libur Nasional / Cuti Bersama */}
      {todayHoliday && (
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-cyan-50 border border-emerald-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-950">
                {getHolidayTypeLabel(todayHoliday.holidayType)}: {todayHoliday.title}
              </p>
              <p className="text-xs text-emerald-800">
                Sesuai ketentuan pemerintah, hari libur nasional &amp; cuti bersama tidak memotong jatah cuti tahunan 12 hari karyawan.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-semibold text-emerald-900 whitespace-nowrap shrink-0">
            {formatIndonesianDate(todayHoliday.date)}
          </span>
        </div>
      )}

      {/* Header Filter Departemen */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Dashboard Pemantauan Kehadiran Real-Time
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Tanggal <span className="font-mono">{todayStr}</span> · Jam Kerja{' '}
              <span className="font-mono">{settings.workStartTime} – {settings.workEndTime}</span> (Toleransi {settings.lateToleranceMinutes} menit)
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
              Departemen:
            </label>
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-cyan-600"
            >
              {departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept === 'ALL' ? 'Semua Departemen' : dept}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="p-4 sm:p-5 grid grid-cols-2 md:grid-cols-5 gap-3 sm:gap-4">
          <div className="bg-gradient-to-br from-white via-slate-50 to-cyan-50/50 border border-slate-200 rounded-xl p-3.5 sm:p-4 min-w-0">
            <p className="text-xs text-slate-500 truncate">Total Karyawan</p>
            <p className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {scopedEmployees.length}
            </p>
          </div>
          <div className="bg-gradient-to-br from-white via-slate-50 to-emerald-50/50 border border-slate-200 rounded-xl p-3.5 sm:p-4 min-w-0">
            <p className="text-xs text-slate-500 truncate">Hadir Tepat Waktu</p>
            <p className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 mt-1">
              {onTimeTodayCount}
            </p>
          </div>
          <div className="bg-gradient-to-br from-white via-slate-50 to-rose-50/50 border border-slate-200 rounded-xl p-3.5 sm:p-4 min-w-0">
            <p className="text-xs text-slate-500 truncate">Terlambat Hari Ini</p>
            <p className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-red-600 mt-1">
              {lateTodayCount}
            </p>
          </div>
          <div className="bg-gradient-to-br from-white via-slate-50 to-sky-50/50 border border-slate-200 rounded-xl p-3.5 sm:p-4 min-w-0">
            <p className="text-xs text-slate-500 truncate">Karyawan Lapangan</p>
            <p className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-sky-600 mt-1">
              {fieldTodayCount}
            </p>
          </div>
          <div className="bg-gradient-to-br from-white via-slate-50 to-amber-50/50 border border-slate-200 rounded-xl p-3.5 sm:p-4 col-span-2 md:col-span-1 min-w-0">
            <p className="text-xs text-slate-500 truncate">Belum Absen / Izin</p>
            <p className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-amber-600 mt-1">
              {notYetCount}
            </p>
          </div>
        </div>
      </div>

      {/* Peta Real-Time + Daftar Belum Absen */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Peta Sebaran Titik Absensi Hari Ini
            </h3>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span className="flex items-center gap-1 whitespace-nowrap">
                <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                Tepat Waktu
              </span>
              <span className="flex items-center gap-1 whitespace-nowrap">
                <Clock className="w-3.5 h-3.5 text-red-600" />
                Terlambat
              </span>
              <span className="flex items-center gap-1 whitespace-nowrap">
                <Navigation className="w-3.5 h-3.5 text-sky-600" />
                Lapangan
              </span>
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <ManagementLiveMap
              officeLat={settings.officeLat}
              officeLng={settings.officeLng}
              officeName={settings.officeName}
              radiusMeters={settings.geofenceRadiusMeters}
              todayRecords={todayRecords}
              settings={settings}
            />
          </div>
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200/90 rounded-xl overflow-hidden flex flex-col">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Belum Melakukan Clock-In
            </h3>
            <span className="text-xs font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
              {missingEmployees.length} orang
            </span>
          </div>

          <div className="p-4 sm:p-5 flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[380px]">
            {missingEmployees.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                <Users className="w-6 h-6 mx-auto mb-2 text-emerald-600" />
                Seluruh karyawan pada filter ini sudah melakukan absensi hari ini.
              </div>
            ) : (
              missingEmployees.map((emp) => {
                const todayLeave = getEmployeeTodayLeave(emp);
                return (
                  <div key={emp.id} className="py-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {emp.name}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {emp.department} · {getRoleLabel(emp.roleType, emp.bypassGeofence)}
                      </p>
                      {todayLeave && (
                        <p className="text-[11px] text-cyan-800 truncate mt-0.5">
                          {getLeaveTypeLabel(todayLeave.leaveType)}: {todayLeave.reason}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {todayLeave ? (
                        <span
                          className={`text-[11px] font-semibold whitespace-nowrap ${
                            todayLeave.status === 'approved'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {todayLeave.status === 'approved'
                            ? `${getLeaveTypeLabel(todayLeave.leaveType)} (Disetujui)`
                            : 'Menunggu HRD'}
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                          Belum In
                        </span>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openHrQuickEntry(emp, 'sick')}
                          className="px-2 py-0.5 text-[11px] font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100 whitespace-nowrap"
                        >
                          Beri Ket.
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Kotak Persetujuan Sakit, Cuti, Izin & Keterangan Khusus HRD */}
      <div
        id="pending-leave-approval-section"
        className={`scroll-mt-20 bg-white rounded-xl overflow-hidden ${
          pendingLeaveCount > 0
            ? 'border-2 border-red-500 ring-2 ring-red-400/35 shadow-md'
            : 'border border-slate-200/90'
        }`}
      >
        <div
          className={`border-b px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
            pendingLeaveCount > 0
              ? 'bg-gradient-to-r from-red-50 via-rose-50 to-red-50 border-red-200'
              : 'bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-slate-200'
          }`}
        >
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileCheck2
                className={`w-4 h-4 shrink-0 ${
                  pendingLeaveCount > 0 ? 'text-red-600 animate-pulse' : 'text-cyan-700'
                }`}
              />
              <span>Persetujuan Sakit, Cuti 12 Hari, Izin &amp; Keterangan Masuk HRD</span>
            </h3>
            <p className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-1.5">
              <span>Menunggu persetujuan:</span>
              {pendingLeaveCount > 0 ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold text-white animate-blink-red-dot">
                  {pendingLeaveCount} pengajuan menunggu di-approve
                </span>
              ) : (
                <strong className="text-emerald-700">0 pengajuan</strong>
              )}
              <span>· Sakit &amp; Cuti disetujui tidak memotong gaji</span>
            </p>
          </div>
          {isAdmin && activeEmployees.length > 0 && (
            <button
              type="button"
              onClick={() => openHrQuickEntry(undefined, 'present_note')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-lg hover:from-slate-800 hover:to-cyan-800 transition-all whitespace-nowrap shrink-0 shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              Input Keterangan HRD
            </button>
          )}
        </div>

        <div className="p-4 sm:p-5">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-max min-w-full text-left border-collapse">
              <thead>
                <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                  <th className="py-3 px-4 text-left whitespace-nowrap">Karyawan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Jenis</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Tanggal &amp; Durasi</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Keterangan &amp; Surat Dokter</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Sisa Cuti</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Status &amp; Dampak</th>
                  {isAdmin && (
                    <th className="py-3 px-4 text-right whitespace-nowrap">Aksi HRD</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {scopedLeaveRequests.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAdmin ? 7 : 6}
                      className="py-8 text-center text-slate-500"
                    >
                      Belum ada pengajuan sakit, cuti, izin, atau keterangan masuk dari karyawan.
                    </td>
                  </tr>
                ) : (
                  scopedLeaveRequests.slice(0, 40).map((req) => {
                    const emp = employees.find(
                      (e) => e.id === req.employeeId || (empUidMatches(e, req.employeeUid))
                    );
                    const bal = emp
                      ? computeEmployeeLeaveBalance(emp, leaveRequests, holidays)
                      : null;
                    return (
                      <tr
                        key={req.id}
                        className={
                          req.status === 'pending'
                            ? 'bg-red-50/90 hover:bg-red-100/80 border-l-4 border-l-red-600'
                            : 'bg-white hover:bg-slate-50'
                        }
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{req.employeeName}</span>
                          <span className="block text-[11px] text-slate-500">{req.department}</span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold text-slate-800">
                          {getLeaveTypeLabel(req.leaveType)}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                          {req.startDate === req.endDate
                            ? req.startDate
                            : `${req.startDate} s/d ${req.endDate}`}
                          <span className="block text-[11px] font-sans text-slate-500">
                            {req.effectiveDays} hari efektif
                          </span>
                        </td>
                        <td className="py-3 px-4 max-w-xs">
                          <p className="text-slate-800 leading-relaxed">{req.reason}</p>
                          {req.doctorNoteImage ? (
                            <button
                              type="button"
                              onClick={() => setPreviewNoteUrl(req.doctorNoteImage)}
                              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-cyan-800 hover:underline"
                            >
                              <FileImage className="w-3.5 h-3.5" />
                              Lihat Foto Surat Dokter
                            </button>
                          ) : (
                            req.leaveType === 'sick' && (
                              <span className="block text-[10px] text-slate-500 mt-0.5">
                                Tanpa surat dokter (keterangan sakit tertulis)
                              </span>
                            )
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                          {bal ? `${bal.remainingDays} / ${bal.quota} hr` : '-'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              req.status === 'approved'
                                ? 'text-emerald-700'
                                : req.status === 'rejected'
                                  ? 'text-red-600'
                                  : 'text-red-700 animate-pulse'
                            }`}
                          >
                            {req.status === 'approved'
                              ? 'Disetujui'
                              : req.status === 'rejected'
                                ? 'Ditolak'
                                : 'Menunggu HRD'}
                          </span>
                          {req.status === 'approved' && (
                            <span className="block text-[11px] text-slate-600">
                              {req.deductSalary ? 'Potong Gaji' : 'Tanpa Potong Gaji'} ·{' '}
                              {req.deductLeaveQuota ? 'Potong Jatah Cuti' : 'Tidak Potong Cuti'}
                            </span>
                          )}
                          {req.hrNote && (
                            <span className="block text-[11px] text-slate-500">
                              Ket: {req.hrNote}
                            </span>
                          )}
                        </td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openReviewModal(req)}
                              className={`px-2.5 py-1 text-[11px] font-semibold text-white rounded ${
                                req.status === 'pending'
                                  ? 'bg-red-600 hover:bg-red-700 shadow-sm'
                                  : 'bg-slate-900 hover:bg-slate-800'
                              }`}
                            >
                              {req.status === 'pending' ? 'Tinjau / Setujui' : 'Ubah Keputusan'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deleteLeaveRequest(req.id);
                                  onToast?.('Data pengajuan dihapus.', 'success');
                                } catch {
                                  onToast?.('Gagal menghapus pengajuan.', 'error');
                                }
                              }}
                              className="p-1 text-slate-400 hover:text-red-600 rounded align-middle"
                              aria-label="Hapus pengajuan"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Live Feed Kehadiran Hari Ini */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Aliran Kehadiran Langsung (Real-Time)
          </h3>
        </div>
        <div className="p-4 sm:p-5">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-max min-w-full text-left border-collapse">
              <thead>
                <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                  <th className="py-3 px-4 text-left whitespace-nowrap">Nama Karyawan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Departemen</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Tipe Akses</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Jam In</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Jam Out</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Jarak Kantor</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Firewall GPS</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Status Keterlambatan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Keterangan HRD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {todayRecords.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                      Belum ada karyawan yang melakukan Clock-In hari ini.
                    </td>
                  </tr>
                ) : (
                  todayRecords.map((rec, idx) => {
                    const effLateMinutes = getEffectiveLateMinutes(rec, settings);
                    const isLate = effLateMinutes > 0;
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
                        <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                          {rec.employeeName}
                        </td>
                        <td className="py-3 px-4 text-left text-xs text-slate-600 whitespace-nowrap">
                          {rec.department}
                        </td>
                        <td className="py-3 px-4 text-left text-xs">
                          <div className="space-y-0.5 max-w-[260px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {rec.isFieldBypass ? (
                                <span className="font-medium text-sky-700 whitespace-nowrap">
                                  Lapangan (Bebas Geofence)
                                </span>
                              ) : (
                                <span className="text-slate-700 whitespace-nowrap">Kantor</span>
                              )}
                              {rec.syncStatus === 'offline_synced' && (() => {
                                const delayMins = getOfflineSyncDelayMinutes(
                                  rec.clientRecordedAtMs,
                                  rec.syncedAtMs
                                );
                                return (
                                  <span
                                    title={
                                      delayMins > 15
                                        ? `Tersinkron ${delayMins} menit setelah jam absen HP — harap cek`
                                        : 'Disinkronkan dari mode offline'
                                    }
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      delayMins > 15
                                        ? 'bg-amber-100 text-amber-900'
                                        : 'bg-cyan-100 text-cyan-800'
                                    }`}
                                  >
                                    Offline Sync{delayMins > 15 ? ` (${delayMins}m)` : ''}
                                  </span>
                                );
                              })()}
                            </div>
                            {rec.fieldNote && (
                              <span
                                className="block text-[11px] text-slate-600 truncate"
                                title={rec.fieldNote}
                              >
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
                          </div>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                            isLate ? 'text-red-600 font-semibold' : 'text-slate-900'
                          }`}
                        >
                          {rec.clockInTime}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {rec.clockOutTime || 'Aktif'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                          {rec.clockInDistanceMeters.toLocaleString('id-ID')} m
                        </td>
                        <td className="py-3 px-4 text-left text-xs whitespace-nowrap">
                          {rec.firewallStatus === 'flagged' ? (
                            <span
                              title={rec.firewallSummary || ''}
                              className="inline-flex items-center gap-1 text-amber-700 font-semibold"
                            >
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              Peringatan
                            </span>
                          ) : (
                            <span
                              title={rec.firewallSummary || ''}
                              className="inline-flex items-center gap-1 text-emerald-700 font-medium"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              Terverifikasi
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          {isLate ? (
                            <span className="inline-flex flex-col items-end">
                              <span
                                className={
                                  rec.waiveLateDeduction
                                    ? 'line-through text-slate-400'
                                    : 'text-red-600 font-semibold'
                                }
                              >
                                Terlambat {formatDurationHoursMinutes(effLateMinutes)}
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
                        <td className="py-3 px-4 text-left text-xs whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {rec.hrRemark ? (
                              <span className="text-cyan-900 font-medium">{rec.hrRemark}</span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRemarkTargetAtt(rec);
                                  setAttClockInInput(rec.clockInTime.slice(0, 8));
                                  setAttClockOutInput(rec.clockOutTime ? rec.clockOutTime.slice(0, 8) : '');
                                  setAttRemarkText(rec.hrRemark || '');
                                  setAttWaiveLate(Boolean(rec.waiveLateDeduction));
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100"
                              >
                                <MessageSquarePlus className="w-3 h-3" />
                                Koreksi
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Panel Firewall Anti-Fake GPS & Log Keamanan */}
      <div
        id="security-firewall-section"
        className={`scroll-mt-20 bg-white rounded-xl overflow-hidden ${
          blockedAlertsCount > 0
            ? 'border-2 border-red-500 ring-2 ring-red-400/35 shadow-md'
            : 'border border-slate-200/90'
        }`}
      >
        <div
          className={`text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
            blockedAlertsCount > 0
              ? 'animate-blink-red'
              : 'bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {blockedAlertsCount > 0 || sharedDeviceGroups.length > 0 ? (
              <ShieldAlert className="w-5 h-5 text-white shrink-0 animate-pulse" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            )}
            <div>
              <h3 className="text-sm font-semibold">
                Firewall Anti-Fake GPS &amp; Log Deteksi Kecurangan
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                {settings.firewallEnabled !== false
                  ? `Status: Aktif (batas akurasi ±${settings.firewallMaxAccuracyMeters || 200} m) · ${activeAlerts.length} peringatan aktif`
                  : 'Status: Firewall Nonaktif'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15">
              Diblokir Aktif: <strong className="text-rose-300">{blockedAlertsCount}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-md bg-white/10 border border-white/15">
              Multi-Akun 1 HP:{' '}
              <strong className={sharedDeviceGroups.length > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                {sharedDeviceGroups.length}
              </strong>
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {sharedDeviceGroups.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                Terdeteksi Indikasi Titip Absen (1 Perangkat Dipakai Lebih dari 1 Akun Hari Ini)
              </p>
              {sharedDeviceGroups.map((g) => (
                <p key={g.signature} className="font-mono">
                  Perangkat {g.signature}: {g.names.join(', ')}
                </p>
              ))}
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-max min-w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 text-xs font-semibold border-b border-slate-200">
                  <th className="py-2.5 px-4 text-left whitespace-nowrap">Waktu</th>
                  <th className="py-2.5 px-4 text-left whitespace-nowrap">Karyawan</th>
                  <th className="py-2.5 px-4 text-left whitespace-nowrap">Aksi &amp; Keparahan</th>
                  <th className="py-2.5 px-4 text-left whitespace-nowrap">Temuan Firewall</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Akurasi / Jarak</th>
                  {isAdmin && (
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Tindakan</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {securityAlerts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAdmin ? 6 : 5}
                      className="py-8 text-center text-slate-500"
                    >
                      <ShieldCheck className="w-6 h-6 mx-auto mb-1.5 text-emerald-600" />
                      Belum ada percobaan Fake GPS, manipulasi jam, atau kecurangan terdeteksi.
                    </td>
                  </tr>
                ) : (
                  securityAlerts.slice(0, 30).map((alert) => (
                    <tr
                      key={alert.id}
                        className={
                          alert.resolved
                            ? 'bg-slate-50/50 text-slate-500'
                            : alert.severity === 'blocked'
                              ? 'bg-red-50 hover:bg-red-100/80 border-l-4 border-l-red-600'
                              : 'bg-amber-50/50 hover:bg-amber-50'
                        }
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                          {new Date(alert.clientTimestampMs || Date.now()).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{alert.employeeName}</span>
                          <span className="text-slate-400"> · </span>
                          <span>{alert.department}</span>
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              alert.severity === 'blocked'
                                ? !alert.resolved
                                  ? 'text-red-700 animate-pulse'
                                  : 'text-rose-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {alert.severity === 'blocked' ? 'DIBLOKIR' : 'PERINGATAN'}
                          </span>
                          <span className="text-slate-400"> · </span>
                          <span>
                            {alert.actionType === 'clock_in'
                              ? 'Clock-In'
                              : alert.actionType === 'clock_out'
                                ? 'Clock-Out'
                                : alert.actionType === 'unauthorized_access'
                                  ? 'Akses Ilegal DB'
                                  : alert.actionType === 'integrity_alert'
                                    ? 'Manipulasi Integritas'
                                    : 'Cek Keamanan'}{' '}
                            (Skor {alert.riskScore})
                          </span>
                        </td>
                      <td className="py-2.5 px-4 max-w-md">
                        <p className="text-slate-800 leading-relaxed">{alert.reasonSummary}</p>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        ±{alert.accuracyMeters} m · {alert.distanceMeters.toLocaleString('id-ID')} m
                      </td>
                      {isAdmin && (
                        <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                          {!alert.resolved ? (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await resolveSecurityAlert(alert.id);
                                  onToast?.('Peringatan firewall ditandai selesai.', 'success');
                                } catch {
                                  onToast?.('Gagal memperbarui status alert.', 'error');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Selesai
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-medium">Selesai</span>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await deleteSecurityAlert(alert.id);
                                onToast?.('Log firewall dihapus.', 'success');
                              } catch {
                                onToast?.('Gagal menghapus log firewall.', 'error');
                              }
                            }}
                            className="p-1 text-slate-400 hover:text-red-600 rounded align-middle"
                            aria-label="Hapus log firewall"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal Tinjau & Setujui / Tolak Pengajuan Karyawan */}
      {reviewingReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  Persetujuan HRD · {getLeaveTypeLabel(reviewingReq.leaveType)}
                </p>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {reviewingReq.employeeName} ({reviewingReq.department})
                </h3>
                <p className="text-xs font-mono text-slate-600">
                  {reviewingReq.startDate === reviewingReq.endDate
                    ? reviewingReq.startDate
                    : `${reviewingReq.startDate} s/d ${reviewingReq.endDate}`}{' '}
                  ({reviewingReq.effectiveDays} hari efektif)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewingReq(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-2">
              <p className="font-semibold text-slate-700">Keterangan Karyawan:</p>
              <p className="text-slate-900 leading-relaxed">{reviewingReq.reason}</p>
              {reviewingReq.doctorNoteImage && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setPreviewNoteUrl(reviewingReq.doctorNoteImage)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-cyan-800 bg-white border border-cyan-200 rounded-lg hover:bg-cyan-50"
                  >
                    <FileImage className="w-3.5 h-3.5" />
                    Buka Foto Surat Keterangan Dokter
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs text-slate-800">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewDeductQuota}
                  onChange={(e) => setReviewDeductQuota(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-cyan-700 focus:ring-cyan-700"
                />
                <span>
                  <strong>Potong Jatah Cuti Tahunan ({reviewingReq.effectiveDays} hr)</strong>
                  <span className="block text-[11px] text-slate-500">
                    Aktifkan untuk Cuti / Izin tanpa keterangan khusus yang memotong jatah 12 hari. Libur Nasional &amp; Cuti Bersama sudah otomatis dikecualikan.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewWaiveLate}
                  onChange={(e) => setReviewWaiveLate(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span>
                  <strong>Bebaskan Potongan Terlambat</strong> (jika karyawan tetap absen masuk dengan keterangan khusus)
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewDeductSalary}
                  onChange={(e) => setReviewDeductSalary(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                />
                <span>
                  <strong>Potong Gaji</strong> (Biarkan tidak dicentang untuk Sakit &amp; Cuti disetujui)
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Catatan HRD (Ditampilkan di Laporan &amp; Portal Karyawan)
              </label>
              <input
                type="text"
                maxLength={300}
                value={reviewHrNote}
                onChange={(e) => setReviewHrNote(e.target.value)}
                placeholder="Misal: Disetujui tanpa potong gaji / Surat dokter diterima"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingReview}
                onClick={() => void handleSubmitReview('rejected')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                Tolak
              </button>
              <button
                type="button"
                disabled={savingReview}
                onClick={() => void handleSubmitReview('approved')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-emerald-600 to-teal-600 rounded-lg hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {savingReview ? 'Menyimpan...' : 'Setujui Pengajuan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Input Keterangan / Sakit / Cuti Langsung oleh HRD */}
      {hrEntryOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleSaveHrQuickEntry(e)}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Input Keterangan Karyawan oleh HRD
              </h3>
              <button
                type="button"
                onClick={() => setHrEntryOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Pilih Karyawan
                </label>
                <select
                  value={hrTargetEmployeeId}
                  onChange={(e) => setHrTargetEmployeeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  {activeEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employeeCode} · {emp.name} ({emp.department})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jenis Keterangan
                </label>
                <select
                  value={hrLeaveType}
                  onChange={(e) => {
                    const nextType = e.target.value as LeaveType;
                    setHrLeaveType(nextType);
                    setHrDeductQuota(nextType === 'leave');
                    setHrWaiveLate(true);
                    setHrDeductSalary(false);
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="sick">Sakit (Tanpa Potong Gaji &amp; Cuti)</option>
                  <option value="leave">Cuti Tahunan (Potong Jatah Cuti 12 Hari)</option>
                  <option value="permission">Izin Khusus</option>
                  <option value="present_note">Masuk Kerja dengan Keterangan HRD</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Dari Tanggal
                </label>
                <input
                  type="date"
                  required
                  value={hrStartDate}
                  onChange={(e) => {
                    setHrStartDate(e.target.value);
                    if (hrEndDate < e.target.value) setHrEndDate(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  required
                  min={hrStartDate}
                  value={hrEndDate}
                  onChange={(e) => setHrEndDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
              Durasi efektif (Sen–Jum): <strong>{hrEffectiveDaysCalc.effectiveDays} hari</strong>{' '}
              {(hrEffectiveDaysCalc.weekendDaysSkipped > 0 ||
                hrEffectiveDaysCalc.holidayDaysSkipped > 0) &&
                `(${[
                  hrEffectiveDaysCalc.weekendDaysSkipped > 0
                    ? `${hrEffectiveDaysCalc.weekendDaysSkipped} hr Sabtu/Minggu`
                    : '',
                  hrEffectiveDaysCalc.holidayDaysSkipped > 0
                    ? `${hrEffectiveDaysCalc.holidayDaysSkipped} hr Libur Nasional/Cuti Bersama`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')} dilewati otomatis)`}
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Keterangan HRD (Tampil di Laporan &amp; Excel)
              </label>
              <textarea
                rows={3}
                required
                maxLength={500}
                value={hrReason}
                onChange={(e) => setHrReason(e.target.value)}
                placeholder="Misal: Sakit demam dengan surat dokter / Masuk siang karena dinas luar"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>

            <div className="space-y-2 text-xs text-slate-800">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hrDeductQuota}
                  onChange={(e) => setHrDeductQuota(e.target.checked)}
                  className="rounded border-slate-300 text-cyan-700"
                />
                <span>Potong jatah cuti tahunan ({hrEffectiveDaysCalc.effectiveDays} hr)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hrWaiveLate}
                  onChange={(e) => setHrWaiveLate(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>Bebaskan potongan keterlambatan jika absen masuk</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hrDeductSalary}
                  onChange={(e) => setHrDeductSalary(e.target.checked)}
                  className="rounded border-slate-300 text-red-600"
                />
                <span>Potong gaji</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setHrEntryOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingHrEntry}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                {savingHrEntry ? 'Menyimpan...' : 'Simpan Keterangan HRD'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Koreksi Jam Masuk/Pulang & Keterangan HRD oleh Admin */}
      {remarkTargetAtt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleSaveAttendanceRemark(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  Koreksi Absensi &amp; Keterangan HRD · {remarkTargetAtt.date}
                </p>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {remarkTargetAtt.employeeName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRemarkTargetAtt(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                Jadwal Masuk <strong className="font-mono text-slate-900">{settings.workStartTime}</strong> · Toleransi{' '}
                <strong className="font-mono text-slate-900">{settings.lateToleranceMinutes} mnt</strong> (Tepat waktu s/d{' '}
                <strong className="font-mono text-emerald-700">
                  {formatCutoffTimeString(settings.workStartTime, settings.lateToleranceMinutes)}
                </strong>
                )
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Masuk
                </label>
                <input
                  type="time"
                  step="1"
                  required
                  value={attClockInInput}
                  onChange={(e) => setAttClockInInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
                {/^(\d{1,2}:\d{2}):(\d{2})$/.test(attClockInInput.trim()) &&
                  !attClockInInput.trim().endsWith(':00') && (
                    <button
                      type="button"
                      onClick={() =>
                        setAttClockInInput((prev) =>
                          prev.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1:00')
                        )
                      }
                      className="mt-1 text-[11px] font-medium text-cyan-700 hover:underline"
                    >
                      Nol-kan detik ({attClockInInput.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1:00')})
                    </button>
                  )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Pulang (Opsional)
                </label>
                <input
                  type="time"
                  step="1"
                  value={attClockOutInput}
                  onChange={(e) => setAttClockOutInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAttClockInInput(`${settings.workStartTime}:00`);
                    if (!attRemarkText.trim()) {
                      setAttRemarkText('Koreksi jam masuk oleh Admin/HRD');
                    }
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100"
                >
                  Set {settings.workStartTime}:00
                </button>
                {settings.lateToleranceMinutes > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttClockInInput(
                        formatCutoffTimeString(settings.workStartTime, settings.lateToleranceMinutes)
                      );
                      if (!attRemarkText.trim()) {
                        setAttRemarkText('Koreksi jam masuk oleh Admin/HRD');
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                  >
                    Set {formatCutoffTimeString(settings.workStartTime, settings.lateToleranceMinutes)} (Batas Toleransi)
                  </button>
                )}
              </div>
              {correctedAttPreview?.ok ? (
                <span
                  className={`font-semibold ${
                    correctedAttPreview.data.lateMinutes > 0
                      ? 'text-red-600'
                      : 'text-emerald-700'
                  }`}
                >
                  {correctedAttPreview.data.lateMinutes > 0
                    ? `Telat ${formatDurationHoursMinutes(correctedAttPreview.data.lateMinutes)}`
                    : 'Tepat Waktu (0 mnt)'}
                </span>
              ) : (
                <span className="text-red-600 font-medium">
                  {correctedAttPreview?.error}
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Keterangan HRD (Tampil di Dashboard, Laporan &amp; Excel)
              </label>
              <input
                type="text"
                maxLength={300}
                value={attRemarkText}
                onChange={(e) => setAttRemarkText(e.target.value)}
                placeholder="Misal: Koreksi absen masuk / Izin telat"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>

            {correctedAttPreview?.ok && correctedAttPreview.data.lateMinutes > 0 && (
              <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={attWaiveLate}
                  onChange={(e) => setAttWaiveLate(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span>
                  Bebaskan potongan keterlambatan hari ini (
                  {formatDurationHoursMinutes(correctedAttPreview.data.lateMinutes)}) di Payroll &amp; Laporan
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRemarkTargetAtt(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingAttRemark || !correctedAttPreview?.ok}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                {savingAttRemark ? 'Menyimpan...' : 'Simpan Koreksi'}
              </button>
            </div>
          </form>
        </div>
      )}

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

function empUidMatches(emp: Employee, uid: string): boolean {
  return Boolean(emp.linkedUid && uid && emp.linkedUid === uid);
}

