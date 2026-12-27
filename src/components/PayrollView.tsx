import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Pencil,
  Receipt,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  deletePayrollRecord,
  savePayrollBatch,
  saveSinglePayrollRecord,
  updatePayrollStatus,
} from '../services/firestoreService';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  LeaveRequest,
  PaymentStatus,
  PayrollRecord,
} from '../types/attendance';
import {
  computeEmployeeSummaries,
  formatDurationHoursMinutes,
  formatRupiah,
  getLocalDateString,
  getRoleLabel,
} from '../utils/attendanceCalculations';
import { exportAuditExcelWorkbook } from '../utils/excelExport';

interface PayrollViewProps {
  currentUid: string;
  settings: CompanySettings;
  employees: Employee[];
  attendanceRecords: AttendanceRecord[];
  payrollRecords: PayrollRecord[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

interface EditPayrollState {
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  roleType: Employee['roleType'];
  presentDays: number;
  lateDays: number;
  totalLateMinutes: number;
  totalOvertimeMinutes: number;
  baseSalary: number;
  allowance: number;
  overtimePay: number;
  lateDeduction: number;
  paymentStatus: PaymentStatus;
}

interface DeleteConfirmState {
  payrollId?: string;
  employeeId: string;
  employeeName: string;
}

export const PayrollView: React.FC<PayrollViewProps> = ({
  currentUid,
  settings,
  employees,
  attendanceRecords,
  payrollRecords,
  leaveRequests = [],
  holidays = [],
  onToast,
}) => {
  const todayStr = getLocalDateString();
  const defaultStart = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    return getLocalDateString(d);
  }, []);

  const [startDate, setStartDate] = useState<string>(defaultStart);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [saving, setSaving] = useState(false);
  const [editingRow, setEditingRow] = useState<EditPayrollState | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteConfirmState | null>(null);
  const [deletingRow, setDeletingRow] = useState(false);
  const [hiddenUnsavedIds, setHiddenUnsavedIds] = useState<Record<string, boolean>>({});
  const [selectedSlip, setSelectedSlip] = useState<{
    name: string;
    code: string;
    department: string;
    roleLabel: string;
    presentDays: number;
    lateDays: number;
    totalLateMinutes: number;
    waivedLateMinutes: number;
    sickDays: number;
    approvedLeaveDays: number;
    leaveRemainingDays: number;
    leaveQuota: number;
    totalOvertimeMinutes: number;
    baseSalary: number;
    allowance: number;
    overtimePay: number;
    lateDeduction: number;
    netSalary: number;
    period: string;
    remarksSummary: string;
  } | null>(null);

  const [effectiveStart, effectiveEnd] =
    startDate <= endDate ? [startDate, endDate] : [endDate, startDate];

  const liveSummaries = useMemo(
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

  const inRangeLogsCount = useMemo(
    () =>
      attendanceRecords.filter(
        (rec) => rec.date >= effectiveStart && rec.date <= effectiveEnd
      ).length,
    [attendanceRecords, effectiveEnd, effectiveStart]
  );

  // Peta record payroll yang sudah tersimpan di Firestore untuk periode effectiveStart - effectiveEnd
  const savedPayrollMaps = useMemo(() => {
    const byId: Record<string, PayrollRecord> = {};
    const byUid: Record<string, PayrollRecord> = {};
    for (const rec of payrollRecords) {
      if (rec.periodStart === effectiveStart && rec.periodEnd === effectiveEnd) {
        byId[rec.employeeId] = rec;
        if (rec.employeeUid) {
          byUid[rec.employeeUid] = rec;
        }
      }
    }
    return { byId, byUid };
  }, [effectiveEnd, effectiveStart, payrollRecords]);

  // Baris efektif gabungan antara data tersimpan (jika ada/diedit) dan perhitungan otomatis
  const effectiveRows = useMemo(() => {
    return liveSummaries
      .filter((s) => {
        const saved =
          savedPayrollMaps.byId[s.employee.id] ||
          (s.employee.linkedUid ? savedPayrollMaps.byUid[s.employee.linkedUid] : undefined);
        if (!saved && hiddenUnsavedIds[`${effectiveStart}_${effectiveEnd}_${s.employee.id}`]) {
          return false;
        }
        return true;
      })
      .map((s) => {
        const saved =
          savedPayrollMaps.byId[s.employee.id] ||
          (s.employee.linkedUid ? savedPayrollMaps.byUid[s.employee.linkedUid] : undefined);
        const baseSalary = saved ? saved.baseSalary : s.employee.baseSalary;
        const allowance = saved ? saved.allowance : s.employee.allowance;
        const overtimePay = saved ? saved.overtimePay : s.estimatedOvertimePay;
        const lateDeduction = saved ? saved.lateDeduction : s.estimatedDeduction;
        const netSalary = saved
          ? saved.netSalary
          : Math.max(0, baseSalary + allowance + overtimePay - lateDeduction);

        return {
          summary: s,
          saved,
          baseSalary,
          allowance,
          overtimePay,
          lateDeduction,
          netSalary,
        };
      });
  }, [effectiveEnd, effectiveStart, hiddenUnsavedIds, liveSummaries, savedPayrollMaps]);

  const totals = useMemo(() => {
    return effectiveRows.reduce(
      (acc, row) => {
        acc.gross += row.baseSalary + row.allowance + row.overtimePay;
        acc.deduction += row.lateDeduction;
        acc.net += row.netSalary;
        return acc;
      },
      { gross: 0, deduction: 0, net: 0 }
    );
  }, [effectiveRows]);

  const handleSaveBatch = async () => {
    if (effectiveRows.length === 0) {
      onToast('Belum ada data karyawan aktif untuk diproses.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = effectiveRows.map((row) => ({
        periodStart: startDate,
        periodEnd: endDate,
        periodLabel: `${startDate} s/d ${endDate}`,
        employeeId: row.summary.employee.id,
        employeeUid: row.summary.employee.linkedUid || currentUid,
        employeeName: row.summary.employee.name,
        department: row.summary.employee.department,
        roleType: row.summary.employee.roleType,
        presentDays: row.summary.presentDays,
        lateDays: row.summary.lateDays,
        totalLateMinutes: row.summary.chargeableLateMinutes,
        totalOvertimeMinutes: row.summary.totalOvertimeMinutes,
        baseSalary: row.baseSalary,
        allowance: row.allowance,
        lateDeduction: row.lateDeduction,
        overtimePay: row.overtimePay,
        netSalary: row.netSalary,
        paymentStatus: (row.saved?.paymentStatus || 'draft') as PaymentStatus,
        generatedBy: currentUid,
      }));
      await savePayrollBatch(payload);
      onToast(`Rekap penggajian periode ${startDate} s/d ${endDate} tersimpan.`, 'success');
    } catch {
      onToast('Gagal menyimpan rekap penggajian.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;

    const netSalary = Math.max(
      0,
      Number(editingRow.baseSalary) +
        Number(editingRow.allowance) +
        Number(editingRow.overtimePay) -
        Number(editingRow.lateDeduction)
    );

    setSavingEdit(true);
    try {
      await saveSinglePayrollRecord({
        periodStart: startDate,
        periodEnd: endDate,
        periodLabel: `${startDate} s/d ${endDate}`,
        employeeId: editingRow.employeeId,
        employeeUid: editingRow.employeeUid,
        employeeName: editingRow.employeeName,
        department: editingRow.department,
        roleType: editingRow.roleType,
        presentDays: editingRow.presentDays,
        lateDays: editingRow.lateDays,
        totalLateMinutes: editingRow.totalLateMinutes,
        totalOvertimeMinutes: editingRow.totalOvertimeMinutes,
        baseSalary: Number(editingRow.baseSalary) || 0,
        allowance: Number(editingRow.allowance) || 0,
        overtimePay: Number(editingRow.overtimePay) || 0,
        lateDeduction: Number(editingRow.lateDeduction) || 0,
        netSalary,
        paymentStatus: editingRow.paymentStatus,
        generatedBy: currentUid,
      });
      setEditingRow(null);
      onToast(`Data penggajian ${editingRow.employeeName} diperbarui.`, 'success');
    } catch {
      onToast('Gagal memperbarui data penggajian.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingRow(true);
    try {
      if (deleteTarget.payrollId) {
        await deletePayrollRecord(deleteTarget.payrollId);
      } else {
        setHiddenUnsavedIds((prev) => ({
          ...prev,
          [`${startDate}_${endDate}_${deleteTarget.employeeId}`]: true,
        }));
      }
      onToast(
        `Data penggajian ${deleteTarget.employeeName} periode ${startDate} s/d ${endDate} dihapus.`,
        'success'
      );
      setDeleteTarget(null);
    } catch {
      onToast('Gagal menghapus data penggajian.', 'error');
    } finally {
      setDeletingRow(false);
    }
  };

  const handleStatusChange = async (payrollId: string, nextStatus: PaymentStatus) => {
    try {
      await updatePayrollStatus(payrollId, nextStatus);
      onToast('Status pembayaran slip gaji diperbarui.', 'success');
    } catch {
      onToast('Gagal memperbarui status pembayaran.', 'error');
    }
  };

  const editPreviewNet = editingRow
    ? Math.max(
        0,
        (Number(editingRow.baseSalary) || 0) +
          (Number(editingRow.allowance) || 0) +
          (Number(editingRow.overtimePay) || 0) -
          (Number(editingRow.lateDeduction) || 0)
      )
    : 0;

  return (
    <div className="space-y-6">
      {/* Header Penggajian */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Penggajian Otomatis Terintegrasi Absensi
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Potongan terlambat otomatis:{' '}
              <span className="font-mono tabular-nums">
                {formatRupiah(settings.lateDeductionPerMinute)}
              </span>
              /menit · Tarif lembur:{' '}
              <span className="font-mono tabular-nums">
                {formatRupiah(settings.overtimeRatePerHour)}
              </span>
              /jam
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (liveSummaries.length === 0 && inRangeLogsCount === 0) {
                  onToast(
                    'Belum ada data karyawan aktif maupun log absensi pada periode ini untuk diekspor.',
                    'error'
                  );
                  return;
                }
                exportAuditExcelWorkbook({
                  startDate: effectiveStart,
                  endDate: effectiveEnd,
                  settings,
                  summaries: liveSummaries,
                  attendanceLogs: attendanceRecords,
                  payrollRecords,
                  leaveRequests,
                  holidays,
                });
                if (inRangeLogsCount === 0) {
                  onToast(
                    `Excel penggajian diunduh (${liveSummaries.length} karyawan, namun 0 log absensi ditemukan pada ${effectiveStart} s/d ${effectiveEnd}).`,
                    'error'
                  );
                  return;
                }
                onToast(
                  `Laporan penggajian & audit Excel (${liveSummaries.length} karyawan · ${inRangeLogsCount} log) diunduh.`,
                  'success'
                );
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              Ekspor Excel ({inRangeLogsCount} log)
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveBatch()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-lg hover:from-slate-800 hover:to-cyan-800 disabled:opacity-50 transition-all whitespace-nowrap shrink-0 shadow-sm"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Periode Payroll'}
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Periode Hitung:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setHiddenUnsavedIds({});
              }}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
            />
            <span className="text-xs text-slate-400">s/d</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setHiddenUnsavedIds({});
              }}
              className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs">
            <div>
              <span className="text-slate-500">Total Gaji Kotor: </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {formatRupiah(totals.gross)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Total Potongan Telat: </span>
              <span className="font-mono tabular-nums font-semibold text-red-600">
                -{formatRupiah(totals.deduction)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Total Gaji Bersih: </span>
              <span className="font-mono tabular-nums font-bold text-emerald-700">
                {formatRupiah(totals.net)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Tabel Kalkulasi Penggajian */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Rincian Perhitungan Gaji Karyawan
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Periode {startDate} s/d {endDate} · Gunakan menu <strong>Edit</strong> atau <strong>Hapus</strong> di kolom Aksi
            </p>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-max min-w-full text-left border-collapse">
              <thead>
                <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                  <th className="py-3 px-4 text-left whitespace-nowrap">Karyawan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Departemen</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Hadir</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Gaji Pokok + Tunj.</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Lembur</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Telat</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Potongan Telat</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Gaji Bersih</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {effectiveRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-xs text-slate-500">
                      Belum ada data karyawan aktif pada periode penggajian ini.
                    </td>
                  </tr>
                ) : (
                  effectiveRows.map((row, idx) => {
                    const s = row.summary;
                    const saved = row.saved;
                    const hasLate = s.totalLateMinutes > 0;
                    return (
                      <tr
                        key={s.employee.id}
                        className={
                          idx % 2 === 1
                            ? 'bg-slate-50/60 hover:bg-slate-100/60'
                            : 'bg-white hover:bg-slate-50'
                        }
                      >
                        <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                          {s.employee.name}
                        </td>
                        <td className="py-3 px-4 text-left text-xs text-slate-600 whitespace-nowrap">
                          {s.employee.department}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                          {s.presentDays} hr
                          {(s.sickDays > 0 || s.approvedLeaveDays > 0) && (
                            <span className="block text-[10px] text-emerald-700">
                              {s.sickDays > 0 ? `${s.sickDays} Sakit` : ''}
                              {s.sickDays > 0 && s.approvedLeaveDays > 0 ? ' · ' : ''}
                              {s.approvedLeaveDays > 0 ? `${s.approvedLeaveDays} Cuti` : ''}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatRupiah(row.baseSalary + row.allowance)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                          +{formatRupiah(row.overtimePay)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap ${
                            hasLate ? 'text-red-600 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          {formatDurationHoursMinutes(s.chargeableLateMinutes)}
                          {s.waivedLateMinutes > 0 && (
                            <span className="block text-[10px] text-emerald-700">
                              Bebas HRD: {formatDurationHoursMinutes(s.waivedLateMinutes)}
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                            row.lateDeduction > 0 ? 'text-red-600 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          -{formatRupiah(row.lateDeduction)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {formatRupiah(row.netSalary)}
                        </td>
                        <td className="py-3 px-4 text-left text-xs whitespace-nowrap">
                          {saved ? (
                            <select
                              value={saved.paymentStatus}
                              onChange={(e) =>
                                void handleStatusChange(
                                  saved.id,
                                  e.target.value as PaymentStatus
                                )
                              }
                              className="px-2 py-1 text-xs font-medium border border-slate-200 rounded bg-white text-slate-800"
                            >
                              <option value="draft">Draft</option>
                              <option value="approved">Disetujui</option>
                              <option value="paid">Dibayar</option>
                            </select>
                          ) : (
                            <span className="text-slate-400">Belum Disimpan</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedSlip({
                                  name: s.employee.name,
                                  code: s.employee.employeeCode,
                                  department: s.employee.department,
                                  roleLabel: getRoleLabel(
                                    s.employee.roleType,
                                    s.employee.bypassGeofence
                                  ),
                                  presentDays: s.presentDays,
                                  lateDays: s.lateDays,
                                  totalLateMinutes: s.chargeableLateMinutes,
                                  waivedLateMinutes: s.waivedLateMinutes,
                                  sickDays: s.sickDays,
                                  approvedLeaveDays: s.approvedLeaveDays,
                                  leaveRemainingDays: s.leaveRemainingDays,
                                  leaveQuota: s.leaveQuota,
                                  totalOvertimeMinutes: s.totalOvertimeMinutes,
                                  baseSalary: row.baseSalary,
                                  allowance: row.allowance,
                                  overtimePay: row.overtimePay,
                                  lateDeduction: row.lateDeduction,
                                  netSalary: row.netSalary,
                                  period: `${startDate} s/d ${endDate}`,
                                  remarksSummary: s.remarksSummary,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                              title="Lihat Slip Gaji"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              Slip
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingRow({
                                  employeeId: s.employee.id,
                                  employeeUid: s.employee.linkedUid || currentUid,
                                  employeeName: s.employee.name,
                                  department: s.employee.department,
                                  roleType: s.employee.roleType,
                                  presentDays: s.presentDays,
                                  lateDays: s.lateDays,
                                  totalLateMinutes: s.totalLateMinutes,
                                  totalOvertimeMinutes: s.totalOvertimeMinutes,
                                  baseSalary: row.baseSalary,
                                  allowance: row.allowance,
                                  overtimePay: row.overtimePay,
                                  lateDeduction: row.lateDeduction,
                                  paymentStatus: saved?.paymentStatus || 'draft',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 hover:bg-cyan-100 rounded-md transition-colors"
                              title="Edit Nominal Gaji"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  payrollId: saved?.id,
                                  employeeId: s.employee.id,
                                  employeeName: s.employee.name,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md transition-colors"
                              title="Hapus Data Penggajian"
                            >
                              <Trash2 className="w-3 h-3" />
                              Hapus
                            </button>
                          </div>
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

      {/* Modal Edit Data Penggajian */}
      {editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSaveEdit(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  Edit Penggajian · {startDate} s/d {endDate}
                </p>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {editingRow.employeeName}
                </h3>
                <p className="text-xs text-slate-500">{editingRow.department}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Gaji Pokok (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={editingRow.baseSalary}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      baseSalary: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tunjangan Tetap (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={editingRow.allowance}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      allowance: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tambahan Lembur (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={editingRow.overtimePay}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      overtimePay: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Potongan Telat (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={editingRow.lateDeduction}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      lateDeduction: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Status Pembayaran
                </label>
                <select
                  value={editingRow.paymentStatus}
                  onChange={(e) =>
                    setEditingRow({
                      ...editingRow,
                      paymentStatus: e.target.value as PaymentStatus,
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="draft">Draft</option>
                  <option value="approved">Disetujui</option>
                  <option value="paid">Dibayar</option>
                </select>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                Gaji Bersih Baru:
              </span>
              <span className="text-base font-bold font-mono tabular-nums text-emerald-700">
                {formatRupiah(editPreviewNet)}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-lg hover:from-slate-800 hover:to-cyan-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Validasi Konfirmasi Hapus Data Penggajian */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Yakin Data Mau Dihapus?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Data penggajian <strong>{deleteTarget.employeeName}</strong> untuk periode{' '}
                  <span className="font-mono">{startDate}</span> s/d{' '}
                  <span className="font-mono">{endDate}</span> akan dihapus.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingRow ? 'Menghapus...' : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Rincian Slip Gaji */}
      {selectedSlip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  Slip Gaji · {selectedSlip.period}
                </p>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">
                  {selectedSlip.name}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedSlip.code} · {selectedSlip.department} · {selectedSlip.roleLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSlip(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="border-t border-b border-slate-100 py-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Gaji Pokok</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatRupiah(selectedSlip.baseSalary)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Tunjangan Tetap</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatRupiah(selectedSlip.allowance)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Lembur ({formatDurationHoursMinutes(selectedSlip.totalOvertimeMinutes)})
                </span>
                <span className="font-mono tabular-nums text-emerald-700">
                  +{formatRupiah(selectedSlip.overtimePay)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-red-600">
                  Potongan Telat ({selectedSlip.lateDays}x ·{' '}
                  {formatDurationHoursMinutes(selectedSlip.totalLateMinutes)})
                </span>
                <span className="font-mono tabular-nums text-red-600 font-semibold">
                  -{formatRupiah(selectedSlip.lateDeduction)}
                </span>
              </div>
              {selectedSlip.waivedLateMinutes > 0 && (
                <div className="flex justify-between text-xs text-emerald-700">
                  <span>Telat Dibebaskan HRD (Tanpa Potongan)</span>
                  <span className="font-mono tabular-nums">
                    {formatDurationHoursMinutes(selectedSlip.waivedLateMinutes)}
                  </span>
                </div>
              )}
              {(selectedSlip.sickDays > 0 || selectedSlip.approvedLeaveDays > 0) && (
                <div className="flex justify-between text-xs text-emerald-700">
                  <span>Sakit / Cuti Disetujui (Tanpa Potong Gaji)</span>
                  <span className="font-mono tabular-nums">
                    {selectedSlip.sickDays} Sakit · {selectedSlip.approvedLeaveDays} Cuti
                  </span>
                </div>
              )}
              <div className="flex justify-between text-xs text-slate-600">
                <span>Sisa Jatah Cuti Tahunan</span>
                <span className="font-mono tabular-nums font-semibold text-cyan-800">
                  {selectedSlip.leaveRemainingDays} / {selectedSlip.leaveQuota} hr
                </span>
              </div>
              {selectedSlip.remarksSummary && (
                <p className="text-[11px] text-slate-600 pt-1">
                  Catatan HRD: {selectedSlip.remarksSummary}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-sm font-semibold text-slate-900">
                Take-Home Pay (Bersih)
              </span>
              <span className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {formatRupiah(selectedSlip.netSalary)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedSlip(null)}
              className="w-full py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 inline-flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              Tutup Slip Gaji
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
