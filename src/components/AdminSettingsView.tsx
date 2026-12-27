import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bell, CalendarDays, Plus, QrCode, RotateCcw, Save, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react';
import { useShiftNotifications } from '../hooks/useShiftNotifications';
import {
  deleteCompanyHoliday,
  removeEmployee,
  resetAllCompanyData,
  resetOperationalDataKeepEmployees,
  saveCompanyHoliday,
  saveCompanySettings,
  saveEmployee,
} from '../services/firestoreService';
import { CompanyHoliday, CompanySettings, Employee, HolidayType, LeaveRequest, UserRole } from '../types/attendance';
import {
  computeEmployeeLeaveBalance,
  formatIndonesianDate,
  formatRupiah,
  getHolidayTypeLabel,
  getLocalDateString,
  getRoleLabel,
} from '../utils/attendanceCalculations';
import { OfficeLocationPickerMap } from './GoogleMapsGeofence';
import { ShareAppModal } from './ShareAppModal';

interface AdminEmployeesViewProps {
  employees: Employee[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  officeName?: string;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const AdminEmployeesView: React.FC<AdminEmployeesViewProps> = ({
  employees,
  leaveRequests = [],
  holidays = [],
  officeName,
  onToast,
}) => {
  const [showShareModal, setShowShareModal] = useState(false);
  const [editing, setEditing] = useState<Partial<Employee> & { isNew?: boolean } | null>(
    null
  );
  const [saving, setSaving] = useState(false);

  const openNew = () => {
    const maxSeq = employees.reduce((max, emp) => {
      const m = emp.employeeCode.match(/^GKK-(\d+)$/i);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const nextSeq = Math.max(employees.length, maxSeq) + 1;
    setEditing({
      isNew: true,
      id: `emp_${Date.now()}`,
      employeeCode: `GKK-${String(nextSeq).padStart(3, '0')}`,
      name: '',
      email: '',
      department: 'Operasional',
      position: 'Staff',
      roleType: 'office',
      bypassGeofence: false,
      baseSalary: 6000000,
      allowance: 1000000,
      annualLeaveQuota: 12,
      linkedUid: '',
      status: 'active',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name?.trim() || !editing.email?.trim()) {
      onToast('Nama dan email karyawan wajib diisi.', 'error');
      return;
    }

    setSaving(true);
    try {
      await saveEmployee({
        id: editing.id || `emp_${Date.now()}`,
        isNew: editing.isNew,
        employeeCode: editing.employeeCode || 'GKK-000',
        name: editing.name.trim(),
        email: editing.email.trim().toLowerCase(),
        department: editing.department || 'Umum',
        position: editing.position || 'Staff',
        roleType: (editing.roleType || 'office') as UserRole,
        bypassGeofence:
          editing.roleType === 'field' ? true : Boolean(editing.bypassGeofence),
        baseSalary: Number(editing.baseSalary) || 0,
        allowance: Number(editing.allowance) || 0,
        annualLeaveQuota: Math.min(365, Math.max(0, Math.round(Number(editing.annualLeaveQuota ?? 12)))),
        linkedUid: editing.linkedUid || '',
        status: editing.status === 'inactive' ? 'inactive' : 'active',
      });
      setEditing(null);
      onToast('Data karyawan, jatah cuti & hak akses geofence tersimpan.', 'success');
    } catch {
      onToast('Gagal menyimpan data karyawan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const [deleteTargetEmp, setDeleteTargetEmp] = useState<Employee | null>(null);
  const [deletingEmp, setDeletingEmp] = useState(false);

  const handleConfirmDeleteEmployee = async () => {
    if (!deleteTargetEmp) return;
    setDeletingEmp(true);
    try {
      await removeEmployee(deleteTargetEmp.id);
      onToast(`Data ${deleteTargetEmp.name} dihapus.`, 'success');
      setDeleteTargetEmp(null);
    } catch {
      onToast('Gagal menghapus karyawan.', 'error');
    } finally {
      setDeletingEmp(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Manajemen Karyawan, Role &amp; Akses Lapangan
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Karyawan posisi <strong>Karyawan Lapangan</strong> atau bebas geofence aktif dapat absen dari titik GPS mana pun.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-cyan-900 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-lg transition-all whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4 text-cyan-700" />
              Link &amp; QR
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-lg hover:from-slate-800 hover:to-cyan-800 transition-all whitespace-nowrap shrink-0 shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Tambah Karyawan
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-max min-w-full text-left border-collapse">
              <thead>
                <tr className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white text-xs font-semibold">
                  <th className="py-3 px-4 text-left whitespace-nowrap">Kode</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Nama Karyawan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Departemen &amp; Jabatan</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Email Google</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Role &amp; Geofence</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Gaji Pokok</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Tunjangan</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Sisa Cuti</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {employees.map((emp, idx) => {
                  const isField = emp.roleType === 'field' || emp.bypassGeofence;
                  const leaveBal = computeEmployeeLeaveBalance(emp, leaveRequests, holidays);
                  return (
                    <tr
                      key={emp.id}
                      className={idx % 2 === 1 ? 'bg-slate-50/70 hover:bg-slate-100/70' : 'bg-white hover:bg-slate-50'}
                    >
                      <td className="py-3 px-4 text-left font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {emp.employeeCode}
                      </td>
                      <td className="py-3 px-4 text-left font-medium text-slate-900 whitespace-nowrap">
                        {emp.name}
                      </td>
                      <td className="py-3 px-4 text-left text-xs text-slate-600 whitespace-nowrap">
                        {emp.department} · {emp.position}
                      </td>
                      <td className="py-3 px-4 text-left text-xs font-mono text-slate-700 whitespace-nowrap">
                        {emp.email}
                      </td>
                      <td className="py-3 px-4 text-left text-xs whitespace-nowrap">
                        <span
                          className={
                            isField
                              ? 'font-semibold text-sky-700'
                              : 'font-medium text-slate-800'
                          }
                        >
                          {getRoleLabel(emp.roleType, emp.bypassGeofence)}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className="text-slate-600">
                          {isField ? 'Bebas Geofence' : 'Wajib Radius Kantor'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatRupiah(emp.baseSalary)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatRupiah(emp.allowance)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-cyan-800 font-semibold whitespace-nowrap">
                        {leaveBal.remainingDays} / {leaveBal.quota} hr
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setEditing({ ...emp, isNew: false })}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTargetEmp(emp)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded align-middle"
                          aria-label={`Hapus ${emp.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {employees.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-xs text-slate-500">
                      Belum ada data karyawan. Klik <strong>Tambah Karyawan</strong> untuk mendaftarkan karyawan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-slate-500 md:hidden">
            Geser tabel ke samping untuk melihat seluruh kolom.
          </p>
        </div>
      </div>

      {/* Modal Konfirmasi Hapus Karyawan */}
      {deleteTargetEmp && (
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
                  Karyawan <strong>{deleteTargetEmp.name}</strong> ({deleteTargetEmp.email}) akan dihapus dari daftar tim dan tidak lagi bisa masuk aplikasi.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingEmp}
                onClick={() => setDeleteTargetEmp(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingEmp}
                onClick={() => void handleConfirmDeleteEmployee()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingEmp ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah / Edit Karyawan */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {editing.isNew ? 'Tambah Karyawan Baru' : `Ubah Data: ${editing.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kode Karyawan
                </label>
                <input
                  type="text"
                  required
                  value={editing.employeeCode || ''}
                  onChange={(e) =>
                    setEditing({ ...editing, employeeCode: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={editing.name || ''}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Akun Google (untuk Login Otomatis sesuai Role)
                </label>
                <input
                  type="email"
                  required
                  value={editing.email || ''}
                  onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Departemen
                </label>
                <input
                  type="text"
                  required
                  value={editing.department || ''}
                  onChange={(e) =>
                    setEditing({ ...editing, department: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jabatan / Posisi
                </label>
                <input
                  type="text"
                  required
                  value={editing.position || ''}
                  onChange={(e) => setEditing({ ...editing, position: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Role Aplikasi
                </label>
                <select
                  value={editing.roleType || 'office'}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setEditing({
                      ...editing,
                      roleType: nextRole,
                      bypassGeofence: nextRole === 'field',
                    });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="office">Karyawan Kantor (Wajib Geofence)</option>
                  <option value="general_manager">General Manager (Wajib Geofence)</option>
                  <option value="field">Karyawan Lapangan (Bebas Geofence)</option>
                  <option value="management">Manajemen (Dashboard Real-Time)</option>
                  <option value="admin">Admin / HRD (Akses Penuh)</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      editing.roleType === 'field' || Boolean(editing.bypassGeofence)
                    }
                    onChange={(e) =>
                      setEditing({ ...editing, bypassGeofence: e.target.checked })
                    }
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-600"
                  />
                  <span>Izinkan Absen Bebas Geofence (Lapangan)</span>
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Gaji Pokok (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  value={editing.baseSalary ?? 0}
                  onChange={(e) =>
                    setEditing({ ...editing, baseSalary: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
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
                  value={editing.allowance ?? 0}
                  onChange={(e) =>
                    setEditing({ ...editing, allowance: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jatah Cuti Tahunan (Hari / Tahun — Default 12 Hari)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={editing.annualLeaveQuota ?? 12}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      annualLeaveQuota: Math.min(365, Math.max(0, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <UserCheck className="w-4 h-4" />
                {saving ? 'Menyimpan...' : 'Simpan Karyawan'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ShareAppModal
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        officeName={officeName}
        onToast={onToast}
      />
    </div>
  );
};

interface AdminSettingsViewProps {
  currentUid: string;
  settings: CompanySettings;
  holidays?: CompanyHoliday[];
  isAdmin?: boolean;
  dataCounts?: {
    employees: number;
    attendance: number;
    payroll: number;
    alerts?: number;
    leaves?: number;
    holidays?: number;
  };
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  currentUid,
  settings,
  holidays = [],
  isAdmin = false,
  dataCounts = { employees: 0, attendance: 0, payroll: 0, alerts: 0, leaves: 0, holidays: 0 },
  onToast,
}) => {
  const [form, setForm] = useState<Omit<CompanySettings, 'updatedBy' | 'updatedAt'>>({
    officeName: settings.officeName,
    officeAddress: settings.officeAddress,
    officeLat: settings.officeLat,
    officeLng: settings.officeLng,
    geofenceRadiusMeters: settings.geofenceRadiusMeters,
    workStartTime: settings.workStartTime,
    workEndTime: settings.workEndTime,
    lateToleranceMinutes: settings.lateToleranceMinutes,
    lateDeductionPerMinute: settings.lateDeductionPerMinute,
    overtimeRatePerHour: settings.overtimeRatePerHour,
    reminderMinutesBefore: settings.reminderMinutesBefore,
    pushReminderEnabled: settings.pushReminderEnabled,
    firewallEnabled: settings.firewallEnabled ?? true,
    firewallMaxAccuracyMeters: settings.firewallMaxAccuracyMeters ?? 200,
    firewallBlockMockSignals: settings.firewallBlockMockSignals ?? true,
    firewallBlockTeleport: settings.firewallBlockTeleport ?? true,
    firewallBlockTimeTamper: settings.firewallBlockTimeTamper ?? true,
  });
  const [saving, setSaving] = useState(false);
  const [resetMode, setResetMode] = useState<null | 'keep_employees' | 'all'>(null);
  const [resetAck, setResetAck] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);

  // State Kalender Libur Nasional & Cuti Bersama
  const [holidayDate, setHolidayDate] = useState<string>(getLocalDateString());
  const [holidayTitle, setHolidayTitle] = useState<string>('');
  const [holidayType, setHolidayType] = useState<HolidayType>('national_holiday');
  const [savingHoliday, setSavingHoliday] = useState<boolean>(false);

  const { sendTestNotification } = useShiftNotifications(settings);

  useEffect(() => {
    setForm({
      officeName: settings.officeName,
      officeAddress: settings.officeAddress,
      officeLat: settings.officeLat,
      officeLng: settings.officeLng,
      geofenceRadiusMeters: settings.geofenceRadiusMeters,
      workStartTime: settings.workStartTime,
      workEndTime: settings.workEndTime,
      lateToleranceMinutes: settings.lateToleranceMinutes,
      lateDeductionPerMinute: settings.lateDeductionPerMinute,
      overtimeRatePerHour: settings.overtimeRatePerHour,
      reminderMinutesBefore: settings.reminderMinutesBefore,
      pushReminderEnabled: settings.pushReminderEnabled,
      firewallEnabled: settings.firewallEnabled ?? true,
      firewallMaxAccuracyMeters: settings.firewallMaxAccuracyMeters ?? 200,
      firewallBlockMockSignals: settings.firewallBlockMockSignals ?? true,
      firewallBlockTeleport: settings.firewallBlockTeleport ?? true,
      firewallBlockTimeTamper: settings.firewallBlockTimeTamper ?? true,
    });
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveCompanySettings(form, currentUid);
      onToast(
        'Pengaturan jam kerja, geofence Google Maps, dan Firewall Anti-Fake GPS tersimpan.',
        'success'
      );
    } catch {
      onToast('Gagal menyimpan pengaturan perusahaan.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
      {/* Bagian 1: Penentuan 1 Titik Kantor & Radius Geofence di Google Maps */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Titik Lokasi Kantor &amp; Geofence (Google Maps)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Tentukan 1 titik koordinat kantor pusat dan radius geofence. Karyawan kantor hanya bisa absen di dalam lingkaran hijau.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-slate-900 via-indigo-950 to-cyan-900 rounded-lg hover:from-slate-800 hover:to-cyan-800 disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Kantor
              </label>
              <input
                type="text"
                required
                value={form.officeName}
                onChange={(e) => setForm({ ...form, officeName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alamat Kantor
              </label>
              <input
                type="text"
                value={form.officeAddress}
                onChange={(e) => setForm({ ...form, officeAddress: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <OfficeLocationPickerMap
            lat={form.officeLat}
            lng={form.officeLng}
            radiusMeters={form.geofenceRadiusMeters}
            officeName={form.officeName}
            onSelectLocation={(lat, lng, address) =>
              setForm((prev) => ({
                ...prev,
                officeLat: lat,
                officeLng: lng,
                officeAddress: address ?? prev.officeAddress,
              }))
            }
            onChangeRadius={(nextRadius) =>
              setForm((prev) => ({
                ...prev,
                geofenceRadiusMeters: nextRadius,
              }))
            }
          />

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-xs font-medium text-slate-700">
                  Radius Geofence (m)
                </label>
                <span className="text-xs font-mono font-semibold text-emerald-700">
                  {form.geofenceRadiusMeters} m
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={30}
                  max={3000}
                  step={10}
                  value={Math.min(3000, form.geofenceRadiusMeters)}
                  onChange={(e) =>
                    setForm({ ...form, geofenceRadiusMeters: Number(e.target.value) })
                  }
                  className="flex-1 accent-emerald-600"
                />
                <input
                  type="number"
                  min={20}
                  max={5000}
                  step={10}
                  value={form.geofenceRadiusMeters}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      geofenceRadiusMeters: Math.min(5000, Math.max(20, Number(e.target.value) || 20)),
                    })
                  }
                  className="w-20 px-2 py-1 text-xs font-mono border border-slate-200 rounded-lg bg-white text-right"
                  aria-label="Nilai radius meter"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Latitude Terpilih
              </label>
              <input
                type="number"
                step="0.000001"
                value={form.officeLat}
                onChange={(e) =>
                  setForm({ ...form, officeLat: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Longitude Terpilih
              </label>
              <input
                type="number"
                step="0.000001"
                value={form.officeLng}
                onChange={(e) =>
                  setForm({ ...form, officeLng: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bagian 2: Jam Masuk, Jam Pulang, Toleransi Terlambat, Payroll & Push Reminder */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900">
              Jam Kerja &amp; Toleransi Keterlambatan
            </h3>
          </div>
          <div className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Masuk
                </label>
                <input
                  type="time"
                  required
                  value={form.workStartTime}
                  onChange={(e) =>
                    setForm({ ...form, workStartTime: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Pulang
                </label>
                <input
                  type="time"
                  required
                  value={form.workEndTime}
                  onChange={(e) => setForm({ ...form, workEndTime: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Toleransi Telat (Menit)
                </label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.lateToleranceMinutes}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      lateToleranceMinutes: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Aturan aktif: Keterlambatan dihitung dari selisih menit <strong>setelah melewati batas toleransi</strong> (Jam Masuk + {form.lateToleranceMinutes} menit).
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Potongan Terlambat (Rp / Menit)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={form.lateDeductionPerMinute}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      lateDeductionPerMinute: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tarif Lembur (Rp / Jam)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={form.overtimeRatePerHour}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      overtimeRatePerHour: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="bg-gradient-to-r from-slate-100 via-cyan-50/70 to-indigo-50/50 border-b border-slate-200 px-5 py-3.5 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Notifikasi Push Pengingat Shift Harian
            </h3>
            <button
              type="button"
              onClick={() => {
                void sendTestNotification().then((ok) => {
                  onToast(
                    ok
                      ? 'Notifikasi pengingat shift uji coba dikirim.'
                      : 'Aktifkan izin notifikasi browser terlebih dahulu.',
                    ok ? 'success' : 'error'
                  );
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <Bell className="w-3.5 h-3.5" />
              Uji Push
            </button>
          </div>

          <div className="p-4 sm:p-5 space-y-3">
            <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.pushReminderEnabled}
                onChange={(e) =>
                  setForm({ ...form, pushReminderEnabled: e.target.checked })
                }
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>Aktifkan pengingat otomatis sebelum jam masuk &amp; jam pulang</span>
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Kirim Pengingat Berapa Menit Sebelum Shift Dimulai/Berakhir
              </label>
              <select
                value={form.reminderMinutesBefore}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderMinutesBefore: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value={5}>5 menit sebelumnya</option>
                <option value={10}>10 menit sebelumnya</option>
                <option value={15}>15 menit sebelumnya</option>
                <option value={30}>30 menit sebelumnya</option>
                <option value={60}>60 menit sebelumnya</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Bagian 3: Firewall Anti-Fake GPS & Integritas Absensi */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-950 text-white px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold">
                Firewall Anti-Fake GPS &amp; Anti-Kecurangan
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Blokir otomatis aplikasi Fake GPS, ekstensi pemalsu lokasi, teleportasi koordinat, manipulasi jam HP, dan validasi server Firestore.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold bg-white/10 border border-white/15 px-3 py-1.5 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={form.firewallEnabled}
              onChange={(e) =>
                setForm({ ...form, firewallEnabled: e.target.checked })
              }
              className="rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
            />
            <span>{form.firewallEnabled ? 'Firewall Aktif' : 'Firewall Nonaktif'}</span>
          </label>
        </div>

        <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              Batas Akurasi GPS Maksimal (Meter)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={20}
                max={1000}
                step={10}
                disabled={!form.firewallEnabled}
                value={form.firewallMaxAccuracyMeters}
                onChange={(e) =>
                  setForm({
                    ...form,
                    firewallMaxAccuracyMeters: Math.min(
                      1000,
                      Math.max(20, Number(e.target.value) || 200)
                    ),
                  })
                }
                className="w-28 px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg disabled:opacity-50"
              />
              <span className="text-xs text-slate-600">
                meter (GPS terlalu lemah/VPN &gt; batas ini akan ditolak; akurasi palsu ≤1 m juga ditolak)
              </span>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-2.5 text-xs text-slate-800">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!form.firewallEnabled}
                checked={form.firewallBlockMockSignals}
                onChange={(e) =>
                  setForm({ ...form, firewallBlockMockSignals: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>
                <strong>Blokir Sinyal Fake GPS &amp; Modifikasi Browser:</strong> Tolak akurasi palsu ≤ 1 m, sensor mock konstan, ekstensi pemalsu lokasi, browser otomasi/bot, dan klik skrip otomatis.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!form.firewallEnabled}
                checked={form.firewallBlockTeleport}
                onChange={(e) =>
                  setForm({ ...form, firewallBlockTeleport: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>
                <strong>Blokir Teleportasi GPS (&gt; 120 km/jam):</strong> Cegah trik menyalakan Fake GPS untuk melompat mendadak dari rumah ke titik kantor.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!form.firewallEnabled}
                checked={form.firewallBlockTimeTamper}
                onChange={(e) =>
                  setForm({ ...form, firewallBlockTimeTamper: e.target.checked })
                }
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span>
                <strong>Blokir Manipulasi Jam Perangkat:</strong> Wajibkan sinkronisasi waktu dengan server (selisih &gt; 3 menit otomatis ditolak oleh aplikasi &amp; aturan server Firestore).
              </span>
            </label>
          </div>
        </div>
      </div>
    </form>

    {/* Kalender Libur Nasional & Cuti Bersama (Tidak Memotong Jatah Cuti 12 Hari) */}
    <div className="mt-6 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
      <div className="bg-gradient-to-r from-slate-100 via-emerald-50/70 to-cyan-50/50 border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0" />
            Kalender Libur Nasional &amp; Cuti Bersama
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Aturan Pemerintah: baik <strong>Libur Nasional</strong> maupun <strong>Cuti Bersama</strong> <u>tidak boleh memotong jatah cuti tahunan 12 hari</u> karyawan.
          </p>
        </div>
        <span className="text-xs font-mono font-semibold text-emerald-800 whitespace-nowrap">
          {holidays.length} tanggal terdaftar
        </span>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!holidayDate || !holidayTitle.trim()) {
              onToast('Tanggal dan nama hari libur wajib diisi.', 'error');
              return;
            }
            setSavingHoliday(true);
            try {
              await saveCompanyHoliday({
                date: holidayDate,
                title: holidayTitle.trim(),
                holidayType,
                createdBy: currentUid,
              });
              setHolidayTitle('');
              onToast('Tanggal libur nasional / cuti bersama berhasil ditambahkan.', 'success');
            } catch {
              onToast('Gagal menyimpan hari libur.', 'error');
            } finally {
              setSavingHoliday(false);
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
        >
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Tanggal
            </label>
            <input
              type="date"
              required
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Kategori
            </label>
            <select
              value={holidayType}
              onChange={(e) => setHolidayType(e.target.value as HolidayType)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="national_holiday">Libur Nasional</option>
              <option value="collective_leave">Cuti Bersama</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Keterangan / Nama Hari Libur
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={holidayTitle}
              onChange={(e) => setHolidayTitle(e.target.value)}
              placeholder="Misal: Hari Raya Natal / Cuti Bersama Idul Fitri"
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={savingHoliday}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {savingHoliday ? 'Simpan...' : 'Tambah'}
            </button>
          </div>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-max min-w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 text-slate-700 text-xs font-semibold border-b border-slate-200">
                <th className="py-2.5 px-4 text-left whitespace-nowrap">Tanggal</th>
                <th className="py-2.5 px-4 text-left whitespace-nowrap">Kategori</th>
                <th className="py-2.5 px-4 text-left whitespace-nowrap">Nama Hari Libur</th>
                <th className="py-2.5 px-4 text-left whitespace-nowrap">Aturan Jatah Cuti 12 Hari</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Hapus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {holidays.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    Belum ada tanggal Libur Nasional / Cuti Bersama yang ditambahkan.
                  </td>
                </tr>
              ) : (
                holidays.map((h) => (
                  <tr key={h.id} className="bg-white hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap text-slate-900">
                      {formatIndonesianDate(h.date)} ({h.date})
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-emerald-800">
                      {getHolidayTypeLabel(h.holidayType)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800">{h.title}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap text-emerald-700 font-medium">
                      Tidak Memotong Jatah Cuti
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await deleteCompanyHoliday(h.id);
                            onToast('Tanggal libur dihapus.', 'success');
                          } catch {
                            onToast('Gagal menghapus tanggal libur.', 'error');
                          }
                        }}
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Hapus ${h.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    {/* Zona Reset Data Khusus Admin (Tidak Pernah Muncul untuk Karyawan / Manajemen) */}
    {isAdmin && (
      <div className="mt-6 bg-white border border-amber-200 rounded-xl overflow-hidden">
        <div className="bg-gradient-to-r from-amber-50 via-rose-50/50 to-white border-b border-amber-200 px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              Reset Data Uji Coba &amp; Aplikasi (Khusus Admin)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Pilih <strong>Reset Absensi &amp; Payroll</strong> untuk menghapus semua riwayat absen, izin/cuti &amp; payroll uji coba sambil tetap mempertahankan <strong>database karyawan</strong>, kalender libur, dan pengaturan Geofence.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setResetAck(false);
                setResetConfirmText('');
                setResetMode('keep_employees');
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap shadow-sm"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Absensi &amp; Payroll (Karyawan Aman)
            </button>
            <button
              type="button"
              onClick={() => {
                setResetAck(false);
                setResetConfirmText('');
                setResetMode('all');
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset Total (+ Karyawan)
            </button>
          </div>
        </div>
        <div className="p-4 sm:p-5 flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span>
            Database karyawan:{' '}
            <strong className="font-mono text-emerald-700">{dataCounts.employees} (Aman jika pilih Reset Absensi)</strong>
          </span>
          <span>·</span>
          <span>
            Log absensi:{' '}
            <strong className="font-mono text-slate-900">{dataCounts.attendance}</strong>
          </span>
          <span>·</span>
          <span>
            Izin / Sakit / Cuti:{' '}
            <strong className="font-mono text-slate-900">{dataCounts.leaves ?? 0}</strong>
          </span>
          <span>·</span>
          <span>
            Catatan payroll:{' '}
            <strong className="font-mono text-slate-900">{dataCounts.payroll}</strong>
          </span>
          <span>·</span>
          <span>
            Log Firewall:{' '}
            <strong className="font-mono text-slate-900">{dataCounts.alerts ?? 0}</strong>
          </span>
        </div>
      </div>
    )}

    {/* Modal Validasi Konfirmasi Reset Data */}
    {isAdmin && resetMode && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
        <div
          className={`w-full max-w-md bg-white border rounded-xl p-6 space-y-4 shadow-xl ${
            resetMode === 'keep_employees' ? 'border-amber-200' : 'border-red-200'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-lg shrink-0 ${
                  resetMode === 'keep_employees'
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-red-50 text-red-600'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {resetMode === 'keep_employees'
                    ? 'Yakin Hapus Data Absensi & Payroll?'
                    : 'Yakin Semua Data Termasuk Karyawan Mau Dihapus?'}
                </h3>
                {resetMode === 'keep_employees' ? (
                  <div className="text-xs text-slate-600 mt-1 leading-relaxed space-y-1.5">
                    <p>
                      Tindakan ini akan menghapus permanen{' '}
                      <strong>{dataCounts.attendance} log absensi</strong> dan{' '}
                      <strong>{dataCounts.payroll} catatan payroll</strong>.
                    </p>
                    <p className="text-emerald-700 font-semibold">
                      ✓ {dataCounts.employees} database karyawan &amp; pengaturan Geofence TIDAK akan dihapus.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Tindakan ini akan menghapus permanen{' '}
                    <strong>{dataCounts.employees} karyawan</strong>,{' '}
                    <strong>{dataCounts.attendance} log absensi</strong>, dan{' '}
                    <strong>{dataCounts.payroll} catatan payroll</strong>. Data yang sudah dihapus tidak dapat dikembalikan.
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={resetting}
              onClick={() => setResetMode(null)}
              className="p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <label
            className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs cursor-pointer ${
              resetMode === 'keep_employees'
                ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                : 'bg-red-50/60 border-red-200 text-red-900'
            }`}
          >
            <input
              type="checkbox"
              checked={resetAck}
              onChange={(e) => setResetAck(e.target.checked)}
              className="mt-0.5 rounded border-red-300 text-red-600 focus:ring-red-600"
            />
            <span>
              {resetMode === 'keep_employees'
                ? 'Saya yakin menghapus seluruh data absensi & payroll uji coba (database karyawan tetap disimpan).'
                : 'Saya yakin dan memahami seluruh data karyawan, absensi, dan penggajian akan dihapus permanen.'}
            </span>
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Ketik <span className="font-mono font-bold text-red-600">HAPUS</span> untuk melanjutkan:
            </label>
            <input
              type="text"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="Ketik HAPUS"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={resetting}
              onClick={() => setResetMode(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={resetting || !resetAck || resetConfirmText.trim().toUpperCase() !== 'HAPUS'}
              onClick={async () => {
                setResetting(true);
                try {
                  if (resetMode === 'keep_employees') {
                    const res = await resetOperationalDataKeepEmployees();
                    setResetMode(null);
                    onToast(
                      `Reset selesai: ${res.attendanceDeleted} log absensi dan ${res.payrollDeleted} data payroll dihapus. Database karyawan tetap aman.`,
                      'success'
                    );
                  } else {
                    const res = await resetAllCompanyData();
                    setResetMode(null);
                    onToast(
                      `Reset total selesai: ${res.employeesDeleted} karyawan, ${res.attendanceDeleted} log absensi, dan ${res.payrollDeleted} data payroll dihapus.`,
                      'success'
                    );
                  }
                } catch {
                  onToast('Gagal mereset data perusahaan.', 'error');
                } finally {
                  setResetting(false);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-45 disabled:cursor-not-allowed ${
                resetMode === 'keep_employees'
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-red-600 hover:bg-red-700'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {resetting
                ? 'Menghapus Data...'
                : resetMode === 'keep_employees'
                  ? 'Ya, Hapus Absensi & Payroll'
                  : 'Ya, Hapus Semua Data'}
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};
