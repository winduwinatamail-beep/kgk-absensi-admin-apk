import React, { useMemo, useState } from 'react';
import { CalendarDays, Download, FileSpreadsheet, Pencil, Search, X } from 'lucide-react';
import { updateAttendanceByAdmin } from '../services/firestoreService';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  LeaveRequest,
  PayrollRecord,
} from '../types/attendance';
import {
  computeCorrectedAttendancePayload,
  computeDepartmentSummaries,
  computeEmployeeSummaries,
  formatCutoffTimeString,
  formatDecimalHours,
  formatDurationHoursMinutes,
  formatIndonesianDate,
  formatRupiah,
  getEffectiveLateMinutes,
  getHolidayTypeLabel,
  getLocalDateString,
  getRoleLabel,
} from '../utils/attendanceCalculations';
import { exportAuditExcelWorkbook } from '../utils/excelExport';
import { buildGoogleMapsUrl, getOfflineSyncDelayMinutes } from '../utils/geoTagging';

type ReportScope = 'all' | 'department' | 'employee';

interface ReportsViewProps {
  settings: CompanySettings;
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  payrollRecords: PayrollRecord[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  isAdmin?: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  settings,
  employees,
  attendanceRecords,
  payrollRecords,
  leaveRequests = [],
  holidays = [],
  isAdmin = false,
  onToast,
}) => {
  const todayStr = getLocalDateString();
  const defaultStart = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return getLocalDateString(d);
  }, []);

  const [reportScope, setReportScope] = useState<ReportScope>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');
  const [reportTab, setReportTab] = useState<'schedule' | 'lateness' | 'department'>('schedule');
  const [startDate, setStartDate] = useState<string>(defaultStart);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [onlyLate, setOnlyLate] = useState<boolean>(false);

  const [editingAtt, setEditingAtt] = useState<AttendanceRecord | null>(null);
  const [editClockIn, setEditClockIn] = useState<string>('');
  const [editClockOut, setEditClockOut] = useState<string>('');
  const [editRemark, setEditRemark] = useState<string>('');
  const [editWaiveLate, setEditWaiveLate] = useState<boolean>(false);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  const editPreview = useMemo(() => {
    if (!editingAtt) return null;
    return computeCorrectedAttendancePayload({
      record: editingAtt,
      clockInInput: editClockIn,
      clockOutInput: editClockOut,
      hrRemark: editRemark,
      waiveLateDeduction: editWaiveLate,
      settings,
    });
  }, [editClockIn, editClockOut, editRemark, editWaiveLate, editingAtt, settings]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAtt) return;
    const computed = computeCorrectedAttendancePayload({
      record: editingAtt,
      clockInInput: editClockIn,
      clockOutInput: editClockOut,
      hrRemark: editRemark,
      waiveLateDeduction: editWaiveLate,
      settings,
    });
    if (!computed.ok) {
      onToast(computed.error, 'error');
      return;
    }
    setSavingEdit(true);
    try {
      await updateAttendanceByAdmin(editingAtt.id, computed.data);
      setEditingAtt(null);
      onToast(
        `Absensi ${editingAtt.employeeName} (${editingAtt.date}) diperbarui ke Jam Masuk ${computed.data.clockInTime}.`,
        'success'
      );
    } catch {
      onToast('Gagal menyimpan koreksi absensi.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const [effectiveStart, effectiveEnd] =
    startDate <= endDate ? [startDate, endDate] : [endDate, startDate];

  const employeeLookup = useMemo(() => {
    const byId = new Map<string, Employee>();
    const byUid = new Map<string, Employee>();
    for (const emp of employees) {
      byId.set(emp.id, emp);
      if (emp.linkedUid) {
        byUid.set(emp.linkedUid, emp);
      }
    }
    return { byId, byUid };
  }, [employees]);

  // Daftar unik departemen & karyawan aktif
  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const emp of employees) {
      if (emp.department) set.add(emp.department);
    }
    for (const rec of attendanceRecords) {
      if (rec.department) set.add(rec.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [attendanceRecords, employees]);

  const activeDepartment = useMemo(() => {
    if (selectedDepartment && departments.includes(selectedDepartment)) {
      return selectedDepartment;
    }
    return departments[0] || '';
  }, [departments, selectedDepartment]);

  const activeEmployeeId = useMemo(() => {
    if (selectedEmployeeId && employees.some((e) => e.id === selectedEmployeeId)) {
      return selectedEmployeeId;
    }
    return employees[0]?.id || '';
  }, [employees, selectedEmployeeId]);

  const activeEmployee = useMemo(
    () => employees.find((e) => e.id === activeEmployeeId) || null,
    [activeEmployeeId, employees]
  );

  // Ringkasan semua karyawan pada rentang tanggal terpilih (sebelum filter cakupan)
  const allEmployeeSummaries = useMemo(
    () =>
      computeEmployeeSummaries(
        employees,
        attendanceRecords,
        settings,
        effectiveStart,
        effectiveEnd,
        leaveRequests,
        holidays
      ),
    [attendanceRecords, effectiveEnd, effectiveStart, employees, holidays, leaveRequests, settings]
  );

  const periodHolidays = useMemo(
    () => holidays.filter((h) => h.date >= effectiveStart && h.date <= effectiveEnd),
    [effectiveEnd, effectiveStart, holidays]
  );

  // Filter summary sesuai cakupan (Seluruh Karyawan / Per Departemen / Per Karyawan) & searchTerm
  const scopedEmployeeSummaries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allEmployeeSummaries.filter((item) => {
      if (reportScope === 'department' && activeDepartment) {
        if (item.employee.department !== activeDepartment) return false;
      }
      if (reportScope === 'employee' && activeEmployeeId) {
        if (item.employee.id !== activeEmployeeId) return false;
      }
      if (
        q &&
        !item.employee.name.toLowerCase().includes(q) &&
        !item.employee.department.toLowerCase().includes(q) &&
        !item.employee.employeeCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [activeDepartment, activeEmployeeId, allEmployeeSummaries, reportScope, searchTerm]);

  // Peta cepat total telat per karyawan pada periode terpilih untuk kolom "Total Telat (Periode)" di tabel In/Out
  const totalLateMaps = useMemo(() => {
    const byId = new Map<string, number>();
    const byUid = new Map<string, number>();
    for (const item of allEmployeeSummaries) {
      byId.set(item.employee.id, item.totalLateMinutes);
      if (item.employee.linkedUid) {
        byUid.set(item.employee.linkedUid, item.totalLateMinutes);
      }
    }
    return { byId, byUid };
  }, [allEmployeeSummaries]);

  // Log In/Out terfilter oleh tanggal + cakupan + pencarian (tanpa filter onlyLate, dipakai untuk ekspor Excel lengkap)
  const scopedScheduleLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return attendanceRecords
      .filter((rec) => {
        if (rec.date < effectiveStart || rec.date > effectiveEnd) return false;
        const matchedEmp =
          employeeLookup.byId.get(rec.employeeId) ||
          (rec.employeeUid ? employeeLookup.byUid.get(rec.employeeUid) : undefined);

        if (reportScope === 'department' && activeDepartment) {
          const deptMatches =
            rec.department === activeDepartment ||
            matchedEmp?.department === activeDepartment;
          if (!deptMatches) return false;
        }
        if (reportScope === 'employee' && activeEmployee) {
          const empMatches =
            rec.employeeId === activeEmployee.id ||
            (Boolean(activeEmployee.linkedUid) &&
              rec.employeeUid === activeEmployee.linkedUid);
          if (!empMatches) return false;
        }
        if (q) {
          const name = (matchedEmp?.name || rec.employeeName || '').toLowerCase();
          const dept = (matchedEmp?.department || rec.department || '').toLowerCase();
          const code = (matchedEmp?.employeeCode || '').toLowerCase();
          if (
            !name.includes(q) &&
            !dept.includes(q) &&
            !code.includes(q) &&
            !rec.employeeName.toLowerCase().includes(q) &&
            !rec.department.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) =>
        a.date === b.date
          ? b.clockInTimestampMs - a.clockInTimestampMs
          : b.date.localeCompare(a.date)
      );
  }, [
    activeDepartment,
    activeEmployee,
    attendanceRecords,
    effectiveEnd,
    effectiveStart,
    employeeLookup,
    reportScope,
    searchTerm,
  ]);

  const displayedScheduleLogs = useMemo(() => {
    if (!onlyLate) return scopedScheduleLogs;
    return scopedScheduleLogs.filter((rec) => getEffectiveLateMinutes(rec, settings) > 0);
  }, [onlyLate, scopedScheduleLogs, settings]);

  const departmentSummaries = useMemo(
    () => computeDepartmentSummaries(scopedEmployeeSummaries),
    [scopedEmployeeSummaries]
  );

  const applyPreset = (type: '7d' | '30d' | 'month' | 'cutoff' | 'all') => {
    const now = new Date();
    if (type === '7d') {
      const s = new Date(now);
      s.setDate(now.getDate() - 7);
      setStartDate(getLocalDateString(s));
      setEndDate(getLocalDateString(now));
    } else if (type === '30d') {
      const s = new Date(now);
      s.setDate(now.getDate() - 30);
      setStartDate(getLocalDateString(s));
      setEndDate(getLocalDateString(now));
    } else if (type === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(getLocalDateString(s));
      setEndDate(getLocalDateString(now));
    } else if (type === 'cutoff') {
      const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 26);
      const currCutoff = new Date(now.getFullYear(), now.getMonth(), 25);
      setStartDate(getLocalDateString(prevMonth));
      setEndDate(getLocalDateString(currCutoff));
    } else {
      if (attendanceRecords.length > 0) {
        const sortedDates = attendanceRecords.map((r) => r.date).sort();
        setStartDate(sortedDates[0]);
        setEndDate(
          sortedDates[sortedDates.length - 1] > todayStr
            ? sortedDates[sortedDates.length - 1]
            : todayStr
        );
      } else {
        const s = new Date(now);
        s.setDate(now.getDate() - 90);
        setStartDate(getLocalDateString(s));
        setEndDate(todayStr);
      }
    }
  };

  const currentScopeDisplay = useMemo(() => {
    if (reportScope === 'department') {
      return `Departemen ${activeDepartment || '-'}`;
    }
    if (reportScope === 'employee' && activeEmployee) {
      return `${activeEmployee.employeeCode} · ${activeEmployee.name}`;
    }
    return `Seluruh Karyawan (${scopedEmployeeSummaries.length} orang)`;
  }, [activeDepartment, activeEmployee, reportScope, scopedEmployeeSummaries.length]);

  const handleExportScopedExcel = () => {
    if (scopedEmployeeSummaries.length === 0 && scopedScheduleLogs.length === 0) {
      onToast(
        'Data kosong: tidak ada karyawan maupun log absensi yang cocok dengan filter & periode tanggal saat ini.',
        'error'
      );
      return;
    }

    const scopeSlug =
      reportScope === 'department'
        ? `Dept_${activeDepartment}`
        : reportScope === 'employee' && activeEmployee
          ? `${activeEmployee.employeeCode}_${activeEmployee.name}`
          : 'Seluruh_Karyawan';

    exportAuditExcelWorkbook({
      startDate: effectiveStart,
      endDate: effectiveEnd,
      settings,
      summaries: scopedEmployeeSummaries,
      attendanceLogs: scopedScheduleLogs,
      payrollRecords,
      leaveRequests,
      holidays,
      scopeLabel: scopeSlug,
    });

    if (scopedScheduleLogs.length === 0) {
      onToast(
        `Excel (${currentScopeDisplay}) diunduh, tetapi 0 log absensi ditemukan pada ${effectiveStart} s/d ${effectiveEnd}. Coba klik "Semua Data" atau ubah periode.`,
        'error'
      );
      return;
    }

    onToast(
      `File Excel (${currentScopeDisplay} · ${scopedScheduleLogs.length} log) periode ${effectiveStart} s/d ${effectiveEnd} diunduh.`,
      'success'
    );
  };

  const handleExportSingleDepartmentExcel = (deptName: string) => {
    const deptSummaries = allEmployeeSummaries.filter(
      (item) => item.employee.department === deptName
    );
    const deptIds = new Set(deptSummaries.map((s) => s.employee.id));
    const deptUids = new Set(
      deptSummaries
        .map((s) => s.employee.linkedUid)
        .filter((uid): uid is string => Boolean(uid))
    );
    const deptLogs = attendanceRecords.filter(
      (rec) =>
        rec.date >= effectiveStart &&
        rec.date <= effectiveEnd &&
        (rec.department === deptName ||
          deptIds.has(rec.employeeId) ||
          (Boolean(rec.employeeUid) && deptUids.has(rec.employeeUid)))
    );
    exportAuditExcelWorkbook({
      startDate: effectiveStart,
      endDate: effectiveEnd,
      settings,
      summaries: deptSummaries,
      attendanceLogs: deptLogs,
      payrollRecords,
      leaveRequests,
      holidays,
      scopeLabel: `Dept_${deptName}`,
    });
    onToast(
      `File Excel Departemen ${deptName} (${deptLogs.length} log · ${effectiveStart} s/d ${effectiveEnd}) diunduh.`,
      deptLogs.length > 0 ? 'success' : 'error'
    );
  };

  const handleExportSingleEmployeeExcel = (emp: Employee) => {
    const empSummaries = allEmployeeSummaries.filter(
      (item) => item.employee.id === emp.id
    );
    const empLogs = attendanceRecords.filter(
      (rec) =>
        rec.date >= effectiveStart &&
        rec.date <= effectiveEnd &&
        (rec.employeeId === emp.id ||
          (Boolean(emp.linkedUid) && rec.employeeUid === emp.linkedUid))
    );
    exportAuditExcelWorkbook({
      startDate: effectiveStart,
      endDate: effectiveEnd,
      settings,
      summaries: empSummaries,
      attendanceLogs: empLogs,
      payrollRecords,
      leaveRequests,
      holidays,
      scopeLabel: `${emp.employeeCode}_${emp.name}`,
    });
    onToast(
      `File Excel ${emp.name} (${empLogs.length} log · ${effectiveStart} s/d ${effectiveEnd}) diunduh.`,
      empLogs.length > 0 ? 'success' : 'error'
    );
  };

  const scopeMetrics = useMemo(() => {
    const totalPresent = scopedEmployeeSummaries.reduce((sum, s) => sum + s.presentDays, 0);
    const totalLateCount = scopedEmployeeSummaries.reduce((sum, s) => sum + s.lateDays, 0);
    const totalLateMins = scopedEmployeeSummaries.reduce(
      (sum, s) => sum + s.totalLateMinutes,
      0
    );
    const totalDeduction = scopedEmployeeSummaries.reduce(
      (sum, s) => sum + s.estimatedDeduction,
      0
    );
    const totalAbsentNoNotice = scopedEmployeeSummaries.reduce(
      (sum, s) => sum + s.absentWithoutNoticeDays,
      0
    );
    return {
      totalPresent,
      totalLateCount,
      totalLateMins,
      totalDeduction,
      totalAbsentNoNotice,
    };
  }, [scopedEmployeeSummaries]);

  const activeEmployeeSummary = useMemo(() => {
    if (reportScope !== 'employee' || !activeEmployeeId) return null;
    return (
      allEmployeeSummaries.find((s) => s.employee.id === activeEmployeeId) || null
    );
  }, [activeEmployeeId, allEmployeeSummaries, reportScope]);

  return (
    <div className="space-y-6">
      {/* Toolbar Periode, Cakupan HRD & Ekspor Excel */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Tarik Laporan HRD: In/Out &amp; Akumulasi Terlambat
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Jam Masuk {settings.workStartTime} · Toleransi {settings.lateToleranceMinutes} menit · Unduh Excel seluruh tim, per departemen, atau per karyawan
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportScopedExcel}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 rounded-lg hover:from-emerald-500 hover:to-cyan-500 transition-all whitespace-nowrap shrink-0 shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Tarik Excel ({scopedScheduleLogs.length} log)
          </button>
        </div>

        {/* Pilihan Cakupan Tarikan: Seluruh Karyawan / Per Departemen / Per Karyawan */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="grid grid-cols-3 sm:inline-flex w-full lg:w-auto gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setReportScope('all')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportScope === 'all'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                <span className="sm:hidden">Semua</span>
                <span className="hidden sm:inline">Seluruh Karyawan</span>
              </button>
              <button
                type="button"
                onClick={() => setReportScope('department')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportScope === 'department'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                <span className="sm:hidden">Per Dept</span>
                <span className="hidden sm:inline">Per Departemen</span>
              </button>
              <button
                type="button"
                onClick={() => setReportScope('employee')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportScope === 'employee'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                Per Karyawan
              </button>
            </div>

            {reportScope === 'department' && (
              <div className="flex items-center gap-2 flex-1 lg:max-w-sm">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  Pilih Departemen:
                </label>
                <select
                  value={activeDepartment}
                  onChange={(e) => setSelectedDepartment(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-600"
                >
                  {departments.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {reportScope === 'employee' && (
              <div className="flex items-center gap-2 flex-1 lg:max-w-md">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  Pilih Karyawan:
                </label>
                <select
                  value={activeEmployeeId}
                  onChange={(e) => setSelectedEmployeeId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-600"
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employeeCode} · {emp.name} ({emp.department})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Filter Tanggal Dari - Sampai */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-600">Periode:</span>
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
              onClick={() => applyPreset('7d')}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() => applyPreset('30d')}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              30 Hari
            </button>
            <button
              type="button"
              onClick={() => applyPreset('month')}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              Bulan Ini
            </button>
            <button
              type="button"
              onClick={() => applyPreset('cutoff')}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              Cut-Off 26–25
            </button>
            <button
              type="button"
              onClick={() => applyPreset('all')}
              className="px-2.5 py-1.5 text-xs font-medium bg-cyan-50 text-cyan-900 border border-cyan-200 rounded-lg hover:bg-cyan-100 whitespace-nowrap"
            >
              Semua Data ({attendanceRecords.length})
            </button>
          </div>

          {/* Pencarian & Switcher Tab Tampilan Tabel */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="relative w-full md:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari nama, kode, atau departemen..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-cyan-600"
              />
            </div>

            <div className="grid grid-cols-3 sm:inline-flex w-full md:w-auto gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => setReportTab('schedule')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportTab === 'schedule'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                <span className="sm:hidden">In/Out</span>
                <span className="hidden sm:inline">Jadwal In/Out &amp; Telat</span>
              </button>
              <button
                type="button"
                onClick={() => setReportTab('lateness')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportTab === 'lateness'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                <span className="sm:hidden">Karyawan</span>
                <span className="hidden sm:inline">Rekap Per Karyawan</span>
              </button>
              <button
                type="button"
                onClick={() => setReportTab('department')}
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap text-center ${
                  reportTab === 'department'
                    ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                    : 'bg-gradient-to-r from-white to-slate-50 text-slate-700 hover:from-cyan-50 hover:to-indigo-50'
                }`}
              >
                <span className="sm:hidden">Departemen</span>
                <span className="hidden sm:inline">Rekap Per Departemen</span>
              </button>
            </div>
          </div>

          {/* Ringkasan Cakupan Aktif */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-white via-slate-50 to-cyan-50/50 border border-slate-200 min-w-0">
              <p className="text-[11px] text-slate-500 truncate">Total Kehadiran ({currentScopeDisplay})</p>
              <p className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 truncate">
                {scopeMetrics.totalPresent} hr
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-white via-slate-50 to-rose-50/40 border border-slate-200 min-w-0">
              <p className="text-[11px] text-slate-500 truncate">Frekuensi Terlambat</p>
              <p
                className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1 truncate ${
                  scopeMetrics.totalLateCount > 0 ? 'text-red-600' : 'text-emerald-600'
                }`}
              >
                {scopeMetrics.totalLateCount}x
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-white via-slate-50 to-indigo-50/40 border border-slate-200 min-w-0">
              <p className="text-[11px] text-slate-500 truncate">Akumulasi Total Telat</p>
              <p
                className={`text-base sm:text-xl font-bold font-mono tabular-nums mt-1 break-words ${
                  scopeMetrics.totalLateMins > 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {formatDurationHoursMinutes(scopeMetrics.totalLateMins)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-white via-slate-50 to-amber-50/40 border border-slate-200 min-w-0">
              <p className="text-[11px] text-slate-500 truncate">Total Potongan Telat</p>
              <p className="text-base sm:text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 truncate">
                {formatRupiah(scopeMetrics.totalDeduction)}
              </p>
            </div>
          </div>

          {activeEmployeeSummary && (
            <div className="p-4 rounded-xl bg-gradient-to-br from-slate-900 via-slate-800 to-cyan-950 text-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-cyan-300 font-mono">
                    {activeEmployeeSummary.employee.employeeCode} · {activeEmployeeSummary.employee.department} · {getRoleLabel(activeEmployeeSummary.employee.roleType, activeEmployeeSummary.employee.bypassGeofence)}
                  </p>
                  <h3 className="text-base font-bold truncate">
                    Ringkasan Cuti, Izin &amp; Ketidakhadiran: {activeEmployeeSummary.employee.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleExportSingleEmployeeExcel(activeEmployeeSummary.employee)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 bg-cyan-300 hover:bg-cyan-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel Karyawan
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-lg bg-white/10 border border-white/15">
                  <p className="text-[11px] text-cyan-200">Sisa Cuti Tahunan</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                    {activeEmployeeSummary.leaveRemainingDays} / {activeEmployeeSummary.leaveQuota} hr
                  </p>
                  <p className="text-[10px] text-slate-300 mt-0.5">
                    Terpakai tahun ini: {activeEmployeeSummary.leaveUsedDays} hr
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-white/10 border border-white/15">
                  <p className="text-[11px] text-cyan-200">Izin / Sakit / Cuti</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                    {activeEmployeeSummary.excusedAbsenceCount}x ({activeEmployeeSummary.excusedAbsenceDays} hr)
                  </p>
                  <p className="text-[10px] text-slate-300 mt-0.5">
                    {activeEmployeeSummary.permissionDays} Izin · {activeEmployeeSummary.sickDays} Sakit · {activeEmployeeSummary.approvedLeaveDays} Cuti
                  </p>
                </div>

                <div
                  className={`p-3 rounded-lg border ${
                    activeEmployeeSummary.absentWithoutNoticeDays > 0
                      ? 'bg-rose-500/25 border-rose-300/40'
                      : 'bg-emerald-500/20 border-emerald-300/35'
                  }`}
                >
                  <p className="text-[11px] text-white/90">Tidak Absen Tanpa Ket.</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                    {activeEmployeeSummary.absentWithoutNoticeDays} hr
                  </p>
                  <p className="text-[10px] text-white/80 mt-0.5">
                    {activeEmployeeSummary.absentWithoutNoticeDays > 0
                      ? 'Hari kerja tanpa absen/izin'
                      : 'Nihil (disiplin hadir)'}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-white/10 border border-white/15">
                  <p className="text-[11px] text-cyan-200">Hadir &amp; Keterlambatan</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                    {activeEmployeeSummary.presentDays} hr · {activeEmployeeSummary.lateDays}x telat
                  </p>
                  <p className="text-[10px] text-slate-300 mt-0.5">
                    Total telat: {formatDurationHoursMinutes(activeEmployeeSummary.chargeableLateMinutes)}
                  </p>
                </div>
              </div>

              {activeEmployeeSummary.absentWithoutNoticeDates.length > 0 && (
                <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-300/30 text-[11px] text-rose-100 leading-relaxed">
                  <strong className="text-white">
                    Tanggal Tidak Absen Tanpa Keterangan ({effectiveStart} s/d {effectiveEnd}):
                  </strong>{' '}
                  {activeEmployeeSummary.absentWithoutNoticeDates
                    .slice(0, 12)
                    .map((d) => formatIndonesianDate(d))
                    .join(', ')}
                  {activeEmployeeSummary.absentWithoutNoticeDates.length > 12
                    ? `, +${activeEmployeeSummary.absentWithoutNoticeDates.length - 12} tanggal lainnya`
                    : ''}
                  <span className="block text-[10px] text-rose-200/85 mt-0.5">
                    Perhitungan hari kerja Senin–Jumat, di luar Libur Nasional, Cuti Bersama, dan pengajuan Izin/Sakit/Cuti yang disetujui.
                  </span>
                </div>
              )}
              {activeEmployeeSummary.absentWithoutNoticeDates.length === 0 && (
                <p className="text-[10px] text-slate-300">
                  Catatan: Perhitungan tidak absen tanpa keterangan menggunakan hari kerja Senin–Jumat (di luar Libur Nasional, Cuti Bersama, dan Izin/Sakit/Cuti disetujui).
                </p>
              )}
            </div>
          )}

          {periodHolidays.length > 0 && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 flex items-start gap-2.5">
              <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Libur Nasional / Cuti Bersama pada periode {effectiveStart} s/d {effectiveEnd} (Tidak Memotong Jatah Cuti 12 Hari):
                </p>
                <p className="text-emerald-800 mt-0.5">
                  {periodHolidays
                    .map((h) => `${h.date} · ${getHolidayTypeLabel(h.holidayType)}: ${h.title}`)
                    .join(' | ')}
                </p>
              </div>
            </div>
          )}

          {attendanceRecords.length > 0 && scopedScheduleLogs.length === 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <span>
                Terdapat <strong>{attendanceRecords.length}</strong> log absensi di database, namun tidak ada yang cocok dengan periode/filter aktif saat ini.
              </span>
              <button
                type="button"
                onClick={() => {
                  setReportScope('all');
                  setSearchTerm('');
                  setOnlyLate(false);
                  applyPreset('all');
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold hover:bg-amber-800 transition-colors whitespace-nowrap"
              >
                Tampilkan Semua Data ({attendanceRecords.length})
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Konten Tab 1: Jadwal Kehadiran In/Out beserta Total Telat Periode */}
      {reportTab === 'schedule' && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Jadwal Kehadiran In/Out &amp; Total Telat · {currentScopeDisplay}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Menampilkan <span className="font-mono font-semibold">{displayedScheduleLogs.length}</span> log periode <span className="font-mono">{startDate}</span> s/d <span className="font-mono">{endDate}</span>. Jam terlambat ditandai warna <span className="text-red-600 font-semibold">merah</span>.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyLate}
                onChange={(e) => setOnlyLate(e.target.checked)}
                className="rounded border-slate-300 text-red-600 focus:ring-red-600"
              />
              Tampilkan yang terlambat saja
            </label>
          </div>

          <div className="p-4 sm:p-5">
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-max min-w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                    <th className="py-3 px-4 text-left whitespace-nowrap">Tanggal</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Karyawan</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Departemen</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Akses</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jam In</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jam Out</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Telat Hari Ini</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total Telat (Periode)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jarak</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Firewall GPS</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Keterangan HRD</th>
                    {isAdmin && (
                      <th className="py-3 px-4 text-right whitespace-nowrap">Koreksi</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {displayedScheduleLogs.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 12 : 11} className="py-10 text-center text-xs text-slate-500">
                        Tidak ada data kehadiran pada cakupan dan rentang tanggal yang dipilih.
                      </td>
                    </tr>
                  ) : (
                    displayedScheduleLogs.map((rec, idx) => {
                      const effLateMinutes = getEffectiveLateMinutes(rec, settings);
                      const isLate = effLateMinutes > 0;
                      const empPeriodLate =
                        totalLateMaps.byId.get(rec.employeeId) ??
                        (rec.employeeUid ? totalLateMaps.byUid.get(rec.employeeUid) : undefined) ??
                        0;
                      return (
                        <tr
                          key={rec.id}
                          className={
                            isLate
                              ? 'bg-red-50/70 hover:bg-red-100/70'
                              : idx % 2 === 1
                                ? 'bg-slate-50/60 hover:bg-slate-100/60'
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
                          <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                            {rec.employeeName}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-600 whitespace-nowrap">
                            {rec.department}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-700">
                            <div className="space-y-0.5 max-w-[260px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {rec.isFieldBypass ? (
                                  <span className="text-sky-700 font-medium whitespace-nowrap">
                                    Lapangan (Bebas Geofence)
                                  </span>
                                ) : (
                                  <span className="whitespace-nowrap">Kantor</span>
                                )}
                                {rec.syncStatus === 'offline_synced' && (() => {
                                  const delayMins = getOfflineSyncDelayMinutes(
                                    rec.clientRecordedAtMs,
                                    rec.syncedAtMs
                                  );
                                  return (
                                    <span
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
                            {rec.clockOutTime || '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap text-xs">
                            {isLate ? (
                              <span className="inline-flex flex-col items-end">
                                <span
                                  className={
                                    rec.waiveLateDeduction
                                      ? 'line-through text-slate-400'
                                      : 'text-red-600 font-semibold'
                                  }
                                >
                                  +{formatDurationHoursMinutes(effLateMinutes)}
                                </span>
                                {rec.waiveLateDeduction && (
                                  <span className="text-[10px] text-emerald-700 font-semibold">
                                    Dibebaskan HRD
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Tepat Waktu</span>
                            )}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap text-xs ${
                              empPeriodLate > 0 ? 'text-red-600 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {formatDurationHoursMinutes(empPeriodLate)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {rec.clockInDistanceMeters.toLocaleString('id-ID')} m
                          </td>
                          <td className="py-3 px-4 text-left text-xs whitespace-nowrap">
                            {rec.firewallStatus === 'flagged' ? (
                              <span
                                title={rec.firewallSummary || ''}
                                className="text-amber-700 font-semibold"
                              >
                                Peringatan (Skor {rec.firewallRiskScore ?? 0})
                              </span>
                            ) : (
                              <span
                                title={rec.firewallSummary || ''}
                                className="text-emerald-700 font-medium"
                              >
                                Terverifikasi
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-cyan-900 whitespace-nowrap">
                            {rec.hrRemark || '-'}
                          </td>
                          {isAdmin && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAtt(rec);
                                  setEditClockIn(rec.clockInTime.slice(0, 8));
                                  setEditClockOut(rec.clockOutTime ? rec.clockOutTime.slice(0, 8) : '');
                                  setEditRemark(rec.hrRemark || '');
                                  setEditWaiveLate(Boolean(rec.waiveLateDeduction));
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded hover:bg-cyan-100"
                              >
                                <Pencil className="w-3 h-3" />
                                Koreksi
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
            <p className="mt-2 text-[11px] text-slate-500 md:hidden">
              Geser tabel ke samping untuk melihat seluruh kolom.
            </p>
          </div>
        </div>
      )}

      {/* Konten Tab 2: Rekap Total Jam Terlambat Per Karyawan + Tombol Tarik Excel Per Karyawan */}
      {reportTab === 'lateness' && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Rekap Akumulasi Jam Terlambat per Karyawan
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Periode <span className="font-mono font-semibold">{startDate}</span> s/d <span className="font-mono font-semibold">{endDate}</span> · Klik <strong>Excel</strong> pada baris untuk unduh per karyawan
              </p>
            </div>
            <p className="text-xs font-mono tabular-nums text-red-600 font-semibold whitespace-nowrap">
              Total Keterlambatan: {formatDurationHoursMinutes(scopeMetrics.totalLateMins)}
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-max min-w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                    <th className="py-3 px-4 text-left whitespace-nowrap">Kode</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Nama Karyawan</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Departemen</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Akses</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Hadir</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Izin / Sakit / Cuti</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Tanpa Ket.</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Sisa Cuti</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Frekuensi Telat</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total Telat Dihitung</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Desimal (Jam)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Potongan Gaji</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Keterangan HRD</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Tarik File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {scopedEmployeeSummaries.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-10 text-center text-xs text-slate-500">
                        Tidak ada karyawan pada cakupan yang dipilih.
                      </td>
                    </tr>
                  ) : (
                    scopedEmployeeSummaries.map((item, idx) => {
                      const hasLate = item.chargeableLateMinutes > 0;
                      return (
                        <tr
                          key={item.employee.id}
                          className={
                            hasLate
                              ? 'bg-red-50/45 hover:bg-red-50/80'
                              : idx % 2 === 1
                                ? 'bg-slate-50/60 hover:bg-slate-100/60'
                                : 'bg-white hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-4 text-left font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                            {item.employee.employeeCode}
                          </td>
                          <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                            {item.employee.name}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-600 whitespace-nowrap">
                            {item.employee.department}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-700 whitespace-nowrap">
                            {getRoleLabel(item.employee.roleType, item.employee.bypassGeofence)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {item.presentDays} hr
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                            <span>{item.sickDays}S / {item.approvedLeaveDays}C / {item.permissionDays}I</span>
                            {item.excusedAbsenceCount > 0 && (
                              <span className="block text-[10px] text-slate-500">
                                {item.excusedAbsenceCount}x pengajuan
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap ${
                              item.absentWithoutNoticeDays > 0
                                ? 'text-rose-700 font-semibold'
                                : 'text-emerald-700'
                            }`}
                            title={
                              item.absentWithoutNoticeDates.length > 0
                                ? `Tanggal: ${item.absentWithoutNoticeDates.join(', ')}`
                                : 'Tidak ada hari kerja tanpa keterangan'
                            }
                          >
                            {item.absentWithoutNoticeDays} hr
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-cyan-800 whitespace-nowrap">
                            {item.leaveRemainingDays} / {item.leaveQuota} hr
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              hasLate ? 'text-red-600 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {item.lateDays}x
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              hasLate ? 'text-red-600 font-semibold' : 'text-emerald-700'
                            }`}
                          >
                            {formatDurationHoursMinutes(item.chargeableLateMinutes)}
                            {item.waivedLateMinutes > 0 && (
                              <span className="block text-[10px] text-emerald-700">
                                Bebas HRD: {formatDurationHoursMinutes(item.waivedLateMinutes)}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDecimalHours(item.chargeableLateMinutes)} jam
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                            {formatRupiah(item.estimatedDeduction)}
                          </td>
                          <td className="py-3 px-4 text-left text-xs text-slate-700 max-w-xs truncate" title={item.remarksSummary || ''}>
                            {item.remarksSummary || '-'}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleExportSingleEmployeeExcel(item.employee)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 hover:from-emerald-100 hover:to-teal-100 rounded-md transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              Excel
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-slate-500 md:hidden">
              Geser tabel ke samping untuk melihat seluruh kolom.
            </p>
          </div>
        </div>
      )}

      {/* Konten Tab 3: Rekap Per Departemen + Tombol Tarik Excel Per Departemen */}
      {reportTab === 'department' && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Rekap Akumulasi Terlambat per Departemen
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Periode <span className="font-mono font-semibold">{startDate}</span> s/d <span className="font-mono font-semibold">{endDate}</span> · Klik <strong>Excel</strong> pada baris untuk tarik laporan 1 departemen
              </p>
            </div>
            <p className="text-xs font-mono tabular-nums text-slate-700 font-semibold whitespace-nowrap">
              {departmentSummaries.length} Departemen
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-max min-w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                    <th className="py-3 px-4 text-left whitespace-nowrap">Departemen</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah Karyawan</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total Hadir</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Frekuensi Telat</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total Jam Terlambat</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Desimal (Jam)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total Potongan</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Tarik File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {departmentSummaries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-xs text-slate-500">
                        Tidak ada data departemen pada cakupan yang dipilih.
                      </td>
                    </tr>
                  ) : (
                    departmentSummaries.map((dept, idx) => {
                      const hasLate = dept.totalLateMinutes > 0;
                      return (
                        <tr
                          key={dept.department}
                          className={
                            hasLate
                              ? 'bg-red-50/45 hover:bg-red-50/80'
                              : idx % 2 === 1
                                ? 'bg-slate-50/60 hover:bg-slate-100/60'
                                : 'bg-white hover:bg-slate-50'
                          }
                        >
                          <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                            {dept.department}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {dept.employeeCount} orang
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {dept.presentDays} hr
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              hasLate ? 'text-red-600 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {dept.lateDays}x
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                              hasLate ? 'text-red-600 font-semibold' : 'text-emerald-700'
                            }`}
                          >
                            {formatDurationHoursMinutes(dept.totalLateMinutes)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDecimalHours(dept.totalLateMinutes)} jam
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                            {formatRupiah(dept.estimatedDeduction)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleExportSingleDepartmentExcel(dept.department)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 hover:from-emerald-100 hover:to-teal-100 rounded-md transition-colors"
                            >
                              <Download className="w-3 h-3" />
                              Excel
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-slate-500 md:hidden">
              Geser tabel ke samping untuk melihat seluruh kolom.
            </p>
          </div>
        </div>
      )}

      {editingAtt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleSaveEdit(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  Koreksi Absensi &amp; Keterangan HRD · {editingAtt.date}
                </p>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {editingAtt.employeeName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingAtt(null)}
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
                  value={editClockIn}
                  onChange={(e) => setEditClockIn(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
                {/^(\d{1,2}:\d{2}):(\d{2})$/.test(editClockIn.trim()) &&
                  !editClockIn.trim().endsWith(':00') && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditClockIn((prev) =>
                          prev.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1:00')
                        )
                      }
                      className="mt-1 text-[11px] font-medium text-cyan-700 hover:underline"
                    >
                      Nol-kan detik ({editClockIn.trim().replace(/^(\d{1,2}:\d{2}):\d{2}$/, '$1:00')})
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
                  value={editClockOut}
                  onChange={(e) => setEditClockOut(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditClockIn(`${settings.workStartTime}:00`);
                    if (!editRemark.trim()) {
                      setEditRemark('Koreksi jam masuk oleh Admin/HRD');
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
                      setEditClockIn(
                        formatCutoffTimeString(settings.workStartTime, settings.lateToleranceMinutes)
                      );
                      if (!editRemark.trim()) {
                        setEditRemark('Koreksi jam masuk oleh Admin/HRD');
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                  >
                    Set {formatCutoffTimeString(settings.workStartTime, settings.lateToleranceMinutes)} (Batas Toleransi)
                  </button>
                )}
              </div>
              {editPreview?.ok ? (
                <span
                  className={`font-semibold ${
                    editPreview.data.lateMinutes > 0
                      ? 'text-red-600'
                      : 'text-emerald-700'
                  }`}
                >
                  {editPreview.data.lateMinutes > 0
                    ? `Telat ${formatDurationHoursMinutes(editPreview.data.lateMinutes)}`
                    : 'Tepat Waktu (0 mnt)'}
                </span>
              ) : (
                <span className="text-red-600 font-medium">{editPreview?.error}</span>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Keterangan HRD (Tampil di Dashboard, Laporan &amp; Excel)
              </label>
              <input
                type="text"
                maxLength={300}
                value={editRemark}
                onChange={(e) => setEditRemark(e.target.value)}
                placeholder="Misal: Koreksi absen masuk / Izin telat"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>

            {editPreview?.ok && editPreview.data.lateMinutes > 0 && (
              <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editWaiveLate}
                  onChange={(e) => setEditWaiveLate(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600"
                />
                <span>
                  Bebaskan potongan keterlambatan hari ini (
                  {formatDurationHoursMinutes(editPreview.data.lateMinutes)}) di Payroll &amp; Laporan
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingAtt(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEdit || !editPreview?.ok}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Koreksi'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
