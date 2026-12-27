import * as XLSX from 'xlsx';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  LeaveRequest,
  PayrollRecord,
} from '../types/attendance';
import {
  computeDepartmentSummaries,
  EmployeeLatenessSummary,
  formatDecimalHours,
  formatDurationHoursMinutes,
  getEffectiveLateMinutes,
  getHolidayTypeLabel,
  getLeaveTypeLabel,
  getRoleLabel,
} from './attendanceCalculations';

export function exportAuditExcelWorkbook(params: {
  startDate: string;
  endDate: string;
  settings: CompanySettings;
  summaries: EmployeeLatenessSummary[];
  attendanceLogs: AttendanceRecord[];
  payrollRecords?: PayrollRecord[];
  leaveRequests?: LeaveRequest[];
  holidays?: CompanyHoliday[];
  scopeLabel?: string;
}): void {
  const {
    startDate,
    endDate,
    settings,
    summaries,
    attendanceLogs,
    payrollRecords,
    leaveRequests = [],
    holidays = [],
    scopeLabel = 'Seluruh_Karyawan',
  } = params;
  const wb = XLSX.utils.book_new();

  const [effectiveStart, effectiveEnd] =
    startDate <= endDate ? [startDate, endDate] : [endDate, startDate];

  // Peta cepat kode karyawan & akumulasi total telat per karyawan pada periode terpilih
  const summaryByEmployeeId = new Map<string, EmployeeLatenessSummary>();
  const summaryByUid = new Map<string, EmployeeLatenessSummary>();
  for (const s of summaries) {
    summaryByEmployeeId.set(s.employee.id, s);
    if (s.employee.linkedUid) {
      summaryByUid.set(s.employee.linkedUid, s);
    }
  }

  const holidayByDate = new Map<string, CompanyHoliday>();
  for (const h of holidays) {
    holidayByDate.set(h.date, h);
  }

  // Hitung pula fallback akumulasi telat dari log jika ada log karyawan non-aktif/belum di summaries
  const totalLateByEmpFromLogs = new Map<string, number>();
  const filteredLogs = attendanceLogs
    .filter((rec) => rec.date >= effectiveStart && rec.date <= effectiveEnd)
    .sort((a, b) =>
      a.date === b.date
        ? b.clockInTimestampMs - a.clockInTimestampMs
        : b.date.localeCompare(a.date)
    );

  for (const rec of filteredLogs) {
    const key = rec.employeeUid || rec.employeeId;
    const effLate = getEffectiveLateMinutes(rec, settings);
    totalLateByEmpFromLogs.set(
      key,
      (totalLateByEmpFromLogs.get(key) || 0) + effLate
    );
  }

  // Sheet 1: Log Jadwal Kehadiran In / Out + Total Telat Periode Karyawan + Keterangan HRD
  const logRows = filteredLogs.map((rec, idx) => {
    const empSummary =
      summaryByEmployeeId.get(rec.employeeId) ||
      (rec.employeeUid ? summaryByUid.get(rec.employeeUid) : undefined);
    const fallbackKey = rec.employeeUid || rec.employeeId;
    const empTotalLateMinutes =
      empSummary?.totalLateMinutes ?? (totalLateByEmpFromLogs.get(fallbackKey) || 0);
    const dayHoliday = holidayByDate.get(rec.date);
    const effLate = getEffectiveLateMinutes(rec, settings);

    return {
      No: idx + 1,
      Tanggal: rec.date,
      'Hari Libur / Cuti Bersama': dayHoliday
        ? `${getHolidayTypeLabel(dayHoliday.holidayType)}: ${dayHoliday.title}`
        : '-',
      'Kode Karyawan': empSummary?.employee.employeeCode || '-',
      'Nama Karyawan': empSummary?.employee.name || rec.employeeName,
      Departemen: empSummary?.employee.department || rec.department,
      'Tipe Akses': getRoleLabel(rec.roleType, rec.isFieldBypass),
      'Jam Jadwal Masuk': settings.workStartTime,
      'Batas Toleransi (Menit)': settings.lateToleranceMinutes,
      'Jam In': rec.clockInTime,
      'Jam Out': rec.clockOutTime || '-',
      'Status Terlambat':
        effLate > 0
          ? rec.waiveLateDeduction
            ? 'TERLAMBAT (DIBEBASKAN HRD)'
            : 'TERLAMBAT'
          : 'TEPAT WAKTU',
      'Telat Hari Ini (Menit)': effLate,
      'Bebas Potongan HRD': rec.waiveLateDeduction ? 'Ya' : 'Tidak',
      'Total Telat Periode (Menit)': empTotalLateMinutes,
      'Total Telat Periode (Format)': formatDurationHoursMinutes(empTotalLateMinutes),
      'Pulang Cepat (Menit)': rec.earlyLeaveMinutes,
      'Durasi Kerja (Menit)': rec.workDurationMinutes,
      'Lembur (Menit)': rec.overtimeMinutes,
      'Jarak dari Kantor (m)': rec.clockInDistanceMeters,
      'Dalam Geofence': rec.insideGeofence ? 'Ya' : 'Tidak',
      'Bypass Lapangan': rec.isFieldBypass ? 'Ya (Bebas Geofence)' : 'Tidak',
      'Koordinat In': `${rec.clockInLat.toFixed(6)}, ${rec.clockInLng.toFixed(6)}`,
      'Alamat Geo-Tag In': rec.clockInAddress || '-',
      'Koordinat Out':
        rec.clockOutLat || rec.clockOutLng
          ? `${rec.clockOutLat.toFixed(6)}, ${rec.clockOutLng.toFixed(6)}`
          : '-',
      'Alamat Geo-Tag Out': rec.clockOutAddress || '-',
      'Status Sinkronisasi':
        rec.syncStatus === 'offline_synced' ? 'Sync dari Mode Offline' : 'Real-Time Online',
      'Akurasi GPS (m)': rec.clockInAccuracyMeters,
      'Status Firewall GPS': rec.firewallStatus === 'flagged' ? 'PERINGATAN' : 'TERVERIFIKASI',
      'Skor Risiko Firewall': rec.firewallRiskScore ?? 0,
      'Catatan Tugas Lapangan': rec.fieldNote || '-',
      'Keterangan HRD': rec.hrRemark || '-',
    };
  });

  const wsLogs = XLSX.utils.json_to_sheet(
    logRows.length > 0
      ? logRows
      : [{ Keterangan: `Tidak ada log kehadiran pada periode ${effectiveStart} s/d ${effectiveEnd}` }]
  );
  wsLogs['!cols'] =
    logRows.length > 0
      ? [
          { wch: 5 },
          { wch: 13 },
          { wch: 28 },
          { wch: 14 },
          { wch: 24 },
          { wch: 20 },
          { wch: 20 },
          { wch: 16 },
          { wch: 20 },
          { wch: 12 },
          { wch: 12 },
          { wch: 24 },
          { wch: 20 },
          { wch: 18 },
          { wch: 24 },
          { wch: 24 },
          { wch: 18 },
          { wch: 18 },
          { wch: 15 },
          { wch: 20 },
          { wch: 15 },
          { wch: 20 },
          { wch: 24 },
          { wch: 38 },
          { wch: 24 },
          { wch: 38 },
          { wch: 22 },
          { wch: 15 },
          { wch: 18 },
          { wch: 18 },
          { wch: 28 },
          { wch: 30 },
        ]
      : [{ wch: 70 }];
  XLSX.utils.book_append_sheet(wb, wsLogs, 'Jadwal In-Out & Telat');

  // Sheet 2: Ringkasan Total Jam Terlambat, Sakit, Cuti & Sisa Cuti per Karyawan
  const summaryRows = summaries.map((item, idx) => ({
    No: idx + 1,
    'Kode Karyawan': item.employee.employeeCode,
    'Nama Karyawan': item.employee.name,
    Departemen: item.employee.department,
    Posisi: item.employee.position,
    'Akses Absensi': getRoleLabel(item.employee.roleType, item.employee.bypassGeofence),
    'Periode Laporan': `${effectiveStart} s/d ${effectiveEnd}`,
    'Hari Hadir': item.presentDays,
    'Hari Sakit (Disetujui)': item.sickDays,
    'Hari Cuti (Disetujui)': item.approvedLeaveDays,
    'Hari Izin (Disetujui)': item.permissionDays,
    'Total Izin/Sakit/Cuti (Kali)': item.excusedAbsenceCount,
    'Total Tidak Masuk dgn Ket. (Hr)': item.excusedAbsenceDays,
    'Tidak Absen Tanpa Ket. (Hr)': item.absentWithoutNoticeDays,
    'Tanggal Tanpa Keterangan':
      item.absentWithoutNoticeDates.length > 0
        ? item.absentWithoutNoticeDates.join(', ')
        : '-',
    'Jatah Cuti Tahunan (Hr)': item.leaveQuota,
    'Cuti Terpakai Tahun Ini (Hr)': item.leaveUsedDays,
    'Sisa Cuti Tahunan (Hr)': item.leaveRemainingDays,
    'Frekuensi Terlambat': item.lateDays,
    'Total Menit Terlambat': item.totalLateMinutes,
    'Menit Telat Dibebaskan HRD': item.waivedLateMinutes,
    'Menit Telat Dihitung Potongan': item.chargeableLateMinutes,
    'Total Jam Terlambat (Format)': formatDurationHoursMinutes(item.chargeableLateMinutes),
    'Total Jam Terlambat (Desimal)': Number(formatDecimalHours(item.chargeableLateMinutes)),
    'Total Lembur (Menit)': item.totalOvertimeMinutes,
    'Potongan Keterlambatan (Rp)': item.estimatedDeduction,
    'Keterangan HRD / Izin': item.remarksSummary || '-',
  }));

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ Keterangan: `Tidak ada data pada periode ${effectiveStart} s/d ${effectiveEnd}` }]
  );
  wsSummary['!cols'] =
    summaryRows.length > 0
      ? [
          { wch: 5 },
          { wch: 15 },
          { wch: 24 },
          { wch: 20 },
          { wch: 20 },
          { wch: 20 },
          { wch: 24 },
          { wch: 12 },
          { wch: 18 },
          { wch: 18 },
          { wch: 18 },
          { wch: 22 },
          { wch: 24 },
          { wch: 24 },
          { wch: 30 },
          { wch: 20 },
          { wch: 22 },
          { wch: 20 },
          { wch: 18 },
          { wch: 20 },
          { wch: 22 },
          { wch: 24 },
          { wch: 24 },
          { wch: 24 },
          { wch: 18 },
          { wch: 24 },
          { wch: 36 },
        ]
      : [{ wch: 70 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap Per Karyawan');

  // Sheet 3: Rekap Total Terlambat Per Departemen
  const deptSummaries = computeDepartmentSummaries(summaries);
  const deptRows = deptSummaries.map((d, idx) => ({
    No: idx + 1,
    Departemen: d.department,
    'Periode Laporan': `${effectiveStart} s/d ${effectiveEnd}`,
    'Jumlah Karyawan': d.employeeCount,
    'Total Hari Hadir': d.presentDays,
    'Frekuensi Terlambat': d.lateDays,
    'Total Menit Terlambat': d.totalLateMinutes,
    'Total Jam Terlambat (Format)': formatDurationHoursMinutes(d.totalLateMinutes),
    'Total Jam Terlambat (Desimal)': Number(formatDecimalHours(d.totalLateMinutes)),
    'Total Lembur (Menit)': d.totalOvertimeMinutes,
    'Total Potongan Terlambat (Rp)': d.estimatedDeduction,
  }));

  const wsDept = XLSX.utils.json_to_sheet(
    deptRows.length > 0
      ? deptRows
      : [{ Keterangan: `Tidak ada data departemen pada periode ${effectiveStart} s/d ${effectiveEnd}` }]
  );
  wsDept['!cols'] =
    deptRows.length > 0
      ? [
          { wch: 5 },
          { wch: 24 },
          { wch: 24 },
          { wch: 16 },
          { wch: 16 },
          { wch: 18 },
          { wch: 20 },
          { wch: 26 },
          { wch: 24 },
          { wch: 18 },
          { wch: 26 },
        ]
      : [{ wch: 70 }];
  XLSX.utils.book_append_sheet(wb, wsDept, 'Rekap Per Departemen');

  // Sheet 4: Rekap Penggajian Otomatis (mengikuti cakupan karyawan yang dipilih)
  const allowedIds = new Set(summaries.map((s) => s.employee.id));
  const allowedUids = new Set(
    summaries.map((s) => s.employee.linkedUid).filter((uid): uid is string => Boolean(uid))
  );
  const payrollSource =
    payrollRecords && payrollRecords.length > 0 && summaries.length > 0
      ? payrollRecords.filter(
          (p) =>
            p.periodStart === effectiveStart &&
            p.periodEnd === effectiveEnd &&
            (allowedIds.has(p.employeeId) ||
              (Boolean(p.employeeUid) && allowedUids.has(p.employeeUid)))
        )
      : [];

  const payrollRows =
    payrollSource.length > 0
      ? payrollSource.map((p, idx) => ({
          No: idx + 1,
          Periode: `${p.periodStart} s/d ${p.periodEnd}`,
          'Nama Karyawan': p.employeeName,
          Departemen: p.department,
          'Hari Hadir': p.presentDays,
          'Total Menit Terlambat': p.totalLateMinutes,
          'Gaji Pokok (Rp)': p.baseSalary,
          'Tunjangan (Rp)': p.allowance,
          'Tambahan Lembur (Rp)': p.overtimePay,
          'Potongan Terlambat (Rp)': p.lateDeduction,
          'Gaji Bersih (Rp)': p.netSalary,
          'Status Pembayaran': p.paymentStatus.toUpperCase(),
        }))
      : summaries.map((item, idx) => ({
          No: idx + 1,
          Periode: `${effectiveStart} s/d ${effectiveEnd}`,
          'Nama Karyawan': item.employee.name,
          Departemen: item.employee.department,
          'Hari Hadir': item.presentDays,
          'Total Menit Terlambat': item.chargeableLateMinutes,
          'Gaji Pokok (Rp)': item.employee.baseSalary,
          'Tunjangan (Rp)': item.employee.allowance,
          'Tambahan Lembur (Rp)': item.estimatedOvertimePay,
          'Potongan Terlambat (Rp)': item.estimatedDeduction,
          'Gaji Bersih (Rp)': item.netSalary,
          'Status Pembayaran': 'ESTIMASI REAL-TIME',
        }));

  const wsPayroll = XLSX.utils.json_to_sheet(
    payrollRows.length > 0
      ? payrollRows
      : [{ Keterangan: 'Belum ada data penggajian' }]
  );
  wsPayroll['!cols'] =
    payrollRows.length > 0
      ? [
          { wch: 5 },
          { wch: 24 },
          { wch: 24 },
          { wch: 20 },
          { wch: 12 },
          { wch: 20 },
          { wch: 18 },
          { wch: 18 },
          { wch: 20 },
          { wch: 22 },
          { wch: 18 },
          { wch: 20 },
        ]
      : [{ wch: 70 }];
  XLSX.utils.book_append_sheet(wb, wsPayroll, 'Penggajian Otomatis');

  // Sheet 5: Izin, Sakit, Cuti, Keterangan HRD & Kalender Libur Nasional / Cuti Bersama
  const filteredLeaves = leaveRequests.filter((req) => {
    const overlaps = req.endDate >= effectiveStart && req.startDate <= effectiveEnd;
    if (!overlaps) return false;
    if (summaries.length === 0) return true;
    return (
      allowedIds.has(req.employeeId) ||
      (Boolean(req.employeeUid) && allowedUids.has(req.employeeUid))
    );
  });

  const filteredHolidays = holidays.filter(
    (h) => h.date >= effectiveStart && h.date <= effectiveEnd
  );

  const leaveAndHolidayRows: Array<Record<string, string | number>> = [
    ...filteredLeaves.map((req, idx) => ({
      No: idx + 1,
      Kategori: getLeaveTypeLabel(req.leaveType),
      'Nama / Judul': req.employeeName,
      Departemen: req.department,
      'Dari Tanggal': req.startDate,
      'Sampai Tanggal': req.endDate,
      'Hari Efektif': req.effectiveDays,
      'Status HRD':
        req.status === 'approved'
          ? 'Disetujui'
          : req.status === 'rejected'
            ? 'Ditolak'
            : 'Menunggu HRD',
      'Potong Jatah Cuti': req.deductLeaveQuota ? 'Ya' : 'Tidak',
      'Potong Gaji': req.deductSalary ? 'Ya' : 'Tidak',
      'Surat Dokter': req.hasDoctorNote ? 'Terlampir' : 'Tidak Ada',
      Keterangan: req.reason,
      'Catatan HRD': req.hrNote || '-',
    })),
    ...filteredHolidays.map((h, idx) => ({
      No: filteredLeaves.length + idx + 1,
      Kategori: getHolidayTypeLabel(h.holidayType),
      'Nama / Judul': h.title,
      Departemen: 'Seluruh Perusahaan',
      'Dari Tanggal': h.date,
      'Sampai Tanggal': h.date,
      'Hari Efektif': 0,
      'Status HRD': 'Berlaku Nasional/Perusahaan',
      'Potong Jatah Cuti': 'Tidak (Aturan Pemerintah)',
      'Potong Gaji': 'Tidak',
      'Surat Dokter': '-',
      Keterangan: `${getHolidayTypeLabel(h.holidayType)}: ${h.title}`,
      'Catatan HRD': 'Libur Nasional & Cuti Bersama tidak memotong jatah cuti 12 hari',
    })),
  ];

  const wsLeaveHoliday = XLSX.utils.json_to_sheet(
    leaveAndHolidayRows.length > 0
      ? leaveAndHolidayRows
      : [
          {
            Keterangan: `Belum ada catatan sakit/cuti/izin maupun libur nasional pada periode ${effectiveStart} s/d ${effectiveEnd}`,
          },
        ]
  );
  wsLeaveHoliday['!cols'] =
    leaveAndHolidayRows.length > 0
      ? [
          { wch: 5 },
          { wch: 24 },
          { wch: 24 },
          { wch: 20 },
          { wch: 13 },
          { wch: 13 },
          { wch: 13 },
          { wch: 18 },
          { wch: 22 },
          { wch: 13 },
          { wch: 14 },
          { wch: 32 },
          { wch: 34 },
        ]
      : [{ wch: 75 }];
  XLSX.utils.book_append_sheet(wb, wsLeaveHoliday, 'Izin Sakit Cuti & Libur');

  const safeScope = scopeLabel.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
  XLSX.writeFile(wb, `Audit_Absensi_${safeScope}_${effectiveStart}_sd_${effectiveEnd}.xlsx`, {
    bookSST: true,
    compression: true,
  });
}

