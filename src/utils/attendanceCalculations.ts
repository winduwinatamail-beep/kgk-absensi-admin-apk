import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  HolidayType,
  LeaveRequest,
  LeaveType,
} from '../types/attendance';

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalTimeString(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const clean = (hhmm || '').trim().replace(/\./g, ':');
  const [hStr, mStr] = clean.split(':');
  const h = Number(hStr) || 0;
  const m = Number(mStr) || 0;
  return h * 60 + m;
}

export function formatCutoffTimeString(
  workStartTime: string,
  lateToleranceMinutes: number
): string {
  const totalMins = Math.min(
    23 * 60 + 59,
    Math.max(0, parseTimeToMinutes(workStartTime) + Math.max(0, Number(lateToleranceMinutes) || 0))
  );
  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${hh}:${mm}:00`;
}

/**
 * Terlambat dihitung SETELAH melewati jam toleransi.
 * Contoh: Jam Masuk 09:00, Toleransi 5 menit -> Batas aman s/d 09:05:00.
 * Masuk 09:00:00 s/d 09:05:00 -> 0 menit (Tepat Waktu).
 * Masuk 09:05:01+ -> terlambat setelah batas toleransi.
 */
export function calculateLateMinutesAfterTolerance(
  clockInDate: Date,
  workStartTime: string,
  lateToleranceMinutes: number
): number {
  const startMins = parseTimeToMinutes(workStartTime);
  const cutoffMins = startMins + Math.max(0, Number(lateToleranceMinutes) || 0);
  const actualMins = clockInDate.getHours() * 60 + clockInDate.getMinutes();
  const actualSeconds = clockInDate.getSeconds();

  if (actualMins < cutoffMins) return 0;
  if (actualMins === cutoffMins && actualSeconds === 0) return 0;
  if (actualMins === cutoffMins && actualSeconds > 0) return 1;
  return actualMins - cutoffMins;
}

/**
 * Menghitung menit keterlambatan efektif dari jam masuk tercatat terhadap aturan
 * Jam Masuk + Toleransi yang sedang aktif, sehingga data lama/hasil edit tetap sinkron.
 */
export function getEffectiveLateMinutes(
  rec: Pick<AttendanceRecord, 'date' | 'clockInTime' | 'lateMinutes'>,
  settings: Pick<CompanySettings, 'workStartTime' | 'lateToleranceMinutes'>
): number {
  const parsed = parseLocalDateAndTime(rec.date, rec.clockInTime);
  if (!parsed) {
    return Math.max(0, Number(rec.lateMinutes) || 0);
  }
  return calculateLateMinutesAfterTolerance(
    parsed.date,
    settings.workStartTime,
    settings.lateToleranceMinutes
  );
}

export function calculateClockOutMetrics(
  clockInTimestampMs: number,
  clockOutDate: Date,
  workEndTime: string
): {
  earlyLeaveMinutes: number;
  workDurationMinutes: number;
  overtimeMinutes: number;
} {
  const clockInDate = new Date(clockInTimestampMs);
  const clockInDateStr = getLocalDateString(clockInDate);
  const clockOutDateStr = getLocalDateString(clockOutDate);

  const workEndMins = parseTimeToMinutes(workEndTime);
  const actualOutMins = clockOutDate.getHours() * 60 + clockOutDate.getMinutes();

  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;

  if (clockOutDateStr <= clockInDateStr) {
    earlyLeaveMinutes = actualOutMins < workEndMins ? workEndMins - actualOutMins : 0;
    overtimeMinutes = actualOutMins > workEndMins ? actualOutMins - workEndMins : 0;
  } else {
    // Shift lintas tengah malam (mis. masuk semalam, pulang dini hari / keesokan harinya)
    const endOfClockInDay = new Date(
      clockInDate.getFullYear(),
      clockInDate.getMonth(),
      clockInDate.getDate(),
      Math.floor(workEndMins / 60),
      workEndMins % 60,
      0,
      0
    );
    const diffAfterWorkEnd = Math.round(
      (clockOutDate.getTime() - endOfClockInDay.getTime()) / 60000
    );
    overtimeMinutes = Math.max(0, diffAfterWorkEnd);
    earlyLeaveMinutes = 0;
  }

  const rawDuration = Math.round(
    (clockOutDate.getTime() - clockInTimestampMs) / 60000
  );

  return {
    earlyLeaveMinutes: Math.min(1440, Math.max(0, earlyLeaveMinutes)),
    workDurationMinutes: Math.min(1440, Math.max(0, rawDuration)),
    overtimeMinutes: Math.min(1440, Math.max(0, overtimeMinutes)),
  };
}

export function formatDurationHoursMinutes(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0 menit';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} menit`;
  if (mins === 0) return `${hours} jam`;
  return `${hours} jam ${mins} mnt`;
}

export function formatDecimalHours(totalMinutes: number): string {
  return (totalMinutes / 60).toFixed(2);
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function formatIndonesianDate(dateStr: string): string {
  if (!dateStr) return '-';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

export function getRoleLabel(roleType: string, bypassGeofence?: boolean): string {
  if (roleType === 'admin') return 'Admin / HRD';
  if (roleType === 'management') return 'Manajemen';
  if (roleType === 'general_manager') {
    return bypassGeofence ? 'General Manager (Lapangan)' : 'General Manager';
  }
  if (roleType === 'field' || bypassGeofence) return 'Karyawan Lapangan';
  return 'Karyawan Kantor';
}

export function getLeaveTypeLabel(leaveType: LeaveType): string {
  switch (leaveType) {
    case 'sick':
      return 'Sakit';
    case 'leave':
      return 'Cuti Tahunan';
    case 'permission':
      return 'Izin';
    case 'present_note':
      return 'Masuk dgn Keterangan HRD';
    default:
      return leaveType;
  }
}

export function getHolidayTypeLabel(holidayType: HolidayType): string {
  return holidayType === 'collective_leave' ? 'Cuti Bersama' : 'Libur Nasional';
}

/**
 * Menghitung jumlah hari cuti/izin efektif antara startDate..endDate
 * pada hari kerja Senin–Jumat saja (mengecualikan Sabtu, Minggu, Libur Nasional & Cuti Bersama).
 */
export function calculateEffectiveLeaveDays(
  startDate: string,
  endDate: string,
  holidays: CompanyHoliday[]
): {
  totalCalendarDays: number;
  weekendDaysSkipped: number;
  holidayDaysSkipped: number;
  skippedHolidays: CompanyHoliday[];
  effectiveDays: number;
} {
  if (!startDate) {
    return {
      totalCalendarDays: 0,
      weekendDaysSkipped: 0,
      holidayDaysSkipped: 0,
      skippedHolidays: [],
      effectiveDays: 0,
    };
  }
  const safeEnd = endDate && endDate >= startDate ? endDate : startDate;
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = safeEnd.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) {
    return {
      totalCalendarDays: 1,
      weekendDaysSkipped: 0,
      holidayDaysSkipped: 0,
      skippedHolidays: [],
      effectiveDays: 1,
    };
  }

  const holidayMap = new Map<string, CompanyHoliday>();
  for (const h of holidays) {
    holidayMap.set(h.date, h);
  }

  const cursor = new Date(sy, sm - 1, sd);
  const last = new Date(ey, em - 1, ed);
  let totalCalendarDays = 0;
  let weekendDaysSkipped = 0;
  let holidayDaysSkipped = 0;
  const skippedHolidays: CompanyHoliday[] = [];

  while (cursor <= last && totalCalendarDays < 366) {
    totalCalendarDays += 1;
    const dow = cursor.getDay();
    const isWeekend = dow === 0 || dow === 6;
    if (isWeekend) {
      weekendDaysSkipped += 1;
    } else {
      const dateKey = getLocalDateString(cursor);
      const match = holidayMap.get(dateKey);
      if (match) {
        holidayDaysSkipped += 1;
        skippedHolidays.push(match);
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return {
    totalCalendarDays,
    weekendDaysSkipped,
    holidayDaysSkipped,
    skippedHolidays,
    effectiveDays: Math.max(0, totalCalendarDays - weekendDaysSkipped - holidayDaysSkipped),
  };
}

export function doesRequestCoverDate(req: LeaveRequest, dateStr: string): boolean {
  return req.startDate <= dateStr && req.endDate >= dateStr;
}

export function matchesEmployeeLeave(emp: Employee, req: LeaveRequest): boolean {
  return (
    req.employeeId === emp.id ||
    (Boolean(emp.linkedUid) && req.employeeUid === emp.linkedUid)
  );
}

export interface LeaveBalanceInfo {
  quota: number;
  usedDays: number;
  remainingDays: number;
  sickDays: number;
  permissionDays: number;
}

export function computeEmployeeLeaveBalance(
  employee: Employee,
  leaveRequests: LeaveRequest[],
  holidays: CompanyHoliday[],
  yearPrefix: string = String(new Date().getFullYear())
): LeaveBalanceInfo {
  const quota = Math.max(0, Math.round(Number(employee.annualLeaveQuota ?? 12)));
  const empApproved = leaveRequests.filter(
    (req) =>
      req.status === 'approved' &&
      matchesEmployeeLeave(employee, req) &&
      (req.startDate.startsWith(yearPrefix) || req.endDate.startsWith(yearPrefix))
  );

  let usedDays = 0;
  let sickDays = 0;
  let permissionDays = 0;

  for (const req of empApproved) {
    const calc = calculateEffectiveLeaveDays(req.startDate, req.endDate, holidays);
    const effDays = calc.effectiveDays;
    if (req.deductLeaveQuota) {
      usedDays += effDays;
    }
    if (req.leaveType === 'sick') {
      sickDays += effDays;
    } else if (req.leaveType === 'permission') {
      permissionDays += effDays;
    }
  }

  return {
    quota,
    usedDays,
    remainingDays: Math.max(0, quota - usedDays),
    sickDays,
    permissionDays,
  };
}

export interface EmployeeLatenessSummary {
  employee: Employee;
  presentDays: number;
  lateDays: number;
  totalLateMinutes: number;
  waivedLateMinutes: number;
  chargeableLateMinutes: number;
  totalOvertimeMinutes: number;
  totalWorkMinutes: number;
  estimatedDeduction: number;
  estimatedOvertimePay: number;
  netSalary: number;
  sickDays: number;
  approvedLeaveDays: number;
  permissionDays: number;
  excusedAbsenceDays: number;
  excusedAbsenceCount: number;
  absentWithoutNoticeDays: number;
  absentWithoutNoticeDates: string[];
  leaveQuota: number;
  leaveUsedDays: number;
  leaveRemainingDays: number;
  remarksSummary: string;
}

export function computeEmployeeSummaries(
  employees: Employee[],
  attendance: AttendanceRecord[],
  settings: CompanySettings,
  startDate: string,
  endDate: string,
  leaveRequests: LeaveRequest[] = [],
  holidays: CompanyHoliday[] = []
): EmployeeLatenessSummary[] {
  const [fromDate, toDate] =
    startDate <= endDate ? [startDate, endDate] : [endDate, startDate];

  const filtered = attendance.filter(
    (rec) => rec.date >= fromDate && rec.date <= toDate
  );

  const yearPrefix = toDate.slice(0, 4) || String(new Date().getFullYear());
  const todayStr = getLocalDateString();
  const absentEvalEnd = toDate < todayStr ? toDate : todayStr;
  const holidayDateSet = new Set(holidays.map((h) => h.date));

  return employees
    .filter((emp) => emp.status === 'active')
    .map((emp) => {
      const empLogs = filtered.filter(
        (rec) =>
          rec.employeeId === emp.id ||
          (Boolean(emp.linkedUid) && rec.employeeUid === emp.linkedUid)
      );

      const empLeavesInPeriod = leaveRequests.filter(
        (req) =>
          req.status === 'approved' &&
          matchesEmployeeLeave(emp, req) &&
          req.endDate >= fromDate &&
          req.startDate <= toDate
      );

      const presentDays = empLogs.length;
      const lateDays = empLogs.filter(
        (rec) => getEffectiveLateMinutes(rec, settings) > 0
      ).length;
      const totalLateMinutes = empLogs.reduce(
        (acc, rec) => acc + getEffectiveLateMinutes(rec, settings),
        0
      );

      // Hitung menit telat yang dibebaskan potongannya oleh HRD (via hrRemark pada log atau pengajuan disetujui)
      const waivedLateMinutes = empLogs.reduce((acc, rec) => {
        const effLate = getEffectiveLateMinutes(rec, settings);
        if (!effLate) return acc;
        const waivedByAttendance = Boolean(rec.waiveLateDeduction);
        const waivedByLeave = empLeavesInPeriod.some(
          (req) => req.waiveLateDeduction && doesRequestCoverDate(req, rec.date)
        );
        return acc + (waivedByAttendance || waivedByLeave ? effLate : 0);
      }, 0);

      const chargeableLateMinutes = Math.max(0, totalLateMinutes - waivedLateMinutes);

      const totalOvertimeMinutes = empLogs.reduce(
        (acc, rec) => acc + (rec.overtimeMinutes || 0),
        0
      );
      const totalWorkMinutes = empLogs.reduce(
        (acc, rec) => acc + (rec.workDurationMinutes || 0),
        0
      );
      const estimatedDeduction = Math.round(
        chargeableLateMinutes * (settings.lateDeductionPerMinute || 0)
      );
      const estimatedOvertimePay = Math.round(
        (totalOvertimeMinutes / 60) * (settings.overtimeRatePerHour || 0)
      );
      const netSalary = Math.max(
        0,
        emp.baseSalary + emp.allowance + estimatedOvertimePay - estimatedDeduction
      );

      // Hitung rekap Sakit / Cuti / Izin pada rentang tanggal yang dipilih
      let sickDays = 0;
      let approvedLeaveDays = 0;
      let permissionDays = 0;
      let excusedAbsenceCount = 0;
      const remarkNotes: string[] = [];

      for (const req of empLeavesInPeriod) {
        const overlapStart = req.startDate < fromDate ? fromDate : req.startDate;
        const overlapEnd = req.endDate > toDate ? toDate : req.endDate;
        const eff = calculateEffectiveLeaveDays(overlapStart, overlapEnd, holidays).effectiveDays;
        if (req.leaveType === 'sick') {
          sickDays += eff;
          excusedAbsenceCount += 1;
          remarkNotes.push(
            `Sakit (${eff} hr${req.hasDoctorNote ? ', Surat Dokter' : ''}: ${req.reason})`
          );
        } else if (req.leaveType === 'leave') {
          approvedLeaveDays += eff;
          excusedAbsenceCount += 1;
          remarkNotes.push(`Cuti (${eff} hr${req.deductLeaveQuota ? ', potong jatah' : ''})`);
        } else if (req.leaveType === 'permission') {
          permissionDays += eff;
          excusedAbsenceCount += 1;
          remarkNotes.push(`Izin (${eff} hr: ${req.reason})`);
        } else if (req.leaveType === 'present_note') {
          remarkNotes.push(`Ket. Masuk: ${req.hrNote || req.reason}`);
        }
      }

      const excusedAbsenceDays = sickDays + approvedLeaveDays + permissionDays;

      // Hitung hari kerja tanpa keterangan (Senin-Jumat, di luar libur nasional, cuti bersama, & izin/sakit/cuti disetujui)
      const presentDateSet = new Set(empLogs.map((rec) => rec.date));
      const absentWithoutNoticeDates: string[] = [];
      if (fromDate <= absentEvalEnd) {
        const [sy, sm, sd] = fromDate.split('-').map(Number);
        const [ey, em, ed] = absentEvalEnd.split('-').map(Number);
        if (sy && sm && sd && ey && em && ed) {
          const cursor = new Date(sy, sm - 1, sd);
          const last = new Date(ey, em - 1, ed);
          let guard = 0;
          while (cursor <= last && guard < 366) {
            guard += 1;
            const dow = cursor.getDay();
            if (dow !== 0 && dow !== 6) {
              const dateKey = getLocalDateString(cursor);
              const isHoliday = holidayDateSet.has(dateKey);
              const isPresent = presentDateSet.has(dateKey);
              const hasExcusedLeave = empLeavesInPeriod.some(
                (req) =>
                  (req.leaveType === 'sick' ||
                    req.leaveType === 'leave' ||
                    req.leaveType === 'permission') &&
                  doesRequestCoverDate(req, dateKey)
              );
              if (!isHoliday && !isPresent && !hasExcusedLeave) {
                absentWithoutNoticeDates.push(dateKey);
              }
            }
            cursor.setDate(cursor.getDate() + 1);
          }
        }
      }

      for (const rec of empLogs) {
        if (rec.hrRemark) {
          remarkNotes.push(
            `${rec.date}: ${rec.hrRemark}${rec.waiveLateDeduction ? ' (Tanpa Potong)' : ''}`
          );
        }
      }

      const annualBalance = computeEmployeeLeaveBalance(emp, leaveRequests, holidays, yearPrefix);

      return {
        employee: emp,
        presentDays,
        lateDays,
        totalLateMinutes,
        waivedLateMinutes,
        chargeableLateMinutes,
        totalOvertimeMinutes,
        totalWorkMinutes,
        estimatedDeduction,
        estimatedOvertimePay,
        netSalary,
        sickDays,
        approvedLeaveDays,
        permissionDays,
        excusedAbsenceDays,
        excusedAbsenceCount,
        absentWithoutNoticeDays: absentWithoutNoticeDates.length,
        absentWithoutNoticeDates,
        leaveQuota: annualBalance.quota,
        leaveUsedDays: annualBalance.usedDays,
        leaveRemainingDays: annualBalance.remainingDays,
        remarksSummary: remarkNotes.join(' | '),
      };
    });
}

export interface DepartmentLatenessSummary {
  department: string;
  employeeCount: number;
  presentDays: number;
  lateDays: number;
  totalLateMinutes: number;
  totalOvertimeMinutes: number;
  estimatedDeduction: number;
}

export function computeDepartmentSummaries(
  employeeSummaries: EmployeeLatenessSummary[]
): DepartmentLatenessSummary[] {
  const map = new Map<string, DepartmentLatenessSummary>();

  for (const s of employeeSummaries) {
    const dept = s.employee.department || 'Umum';
    const existing = map.get(dept);
    if (existing) {
      existing.employeeCount += 1;
      existing.presentDays += s.presentDays;
      existing.lateDays += s.lateDays;
      existing.totalLateMinutes += s.totalLateMinutes;
      existing.totalOvertimeMinutes += s.totalOvertimeMinutes;
      existing.estimatedDeduction += s.estimatedDeduction;
    } else {
      map.set(dept, {
        department: dept,
        employeeCount: 1,
        presentDays: s.presentDays,
        lateDays: s.lateDays,
        totalLateMinutes: s.totalLateMinutes,
        totalOvertimeMinutes: s.totalOvertimeMinutes,
        estimatedDeduction: s.estimatedDeduction,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.department.localeCompare(b.department, 'id')
  );
}

export function parseLocalDateAndTime(
  dateStr: string,
  timeInput: string
): { timeStr: string; date: Date } | null {
  const dateParts = (dateStr || '').trim().split('-').map(Number);
  if (dateParts.length !== 3 || dateParts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const [y, m, d] = dateParts;
  const clean = (timeInput || '').trim().replace(/\./g, ':');
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = match[3] !== undefined ? Number(match[3]) : 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
    return null;
  }
  const pad = (v: number) => String(v).padStart(2, '0');
  const date = new Date(y, m - 1, d, hh, mm, ss, 0);
  if (Number.isNaN(date.getTime())) return null;
  return {
    timeStr: `${pad(hh)}:${pad(mm)}:${pad(ss)}`,
    date,
  };
}

export function computeCorrectedAttendancePayload(params: {
  record: AttendanceRecord;
  clockInInput: string;
  clockOutInput: string;
  hrRemark: string;
  waiveLateDeduction: boolean;
  settings: CompanySettings;
}):
  | {
      ok: true;
      data: {
        clockInTime: string;
        clockInTimestampMs: number;
        clockOutTime: string;
        clockOutTimestampMs: number;
        lateMinutes: number;
        earlyLeaveMinutes: number;
        workDurationMinutes: number;
        overtimeMinutes: number;
        status: AttendanceRecord['status'];
        hrRemark: string;
        waiveLateDeduction: boolean;
      };
    }
  | { ok: false; error: string } {
  const { record, clockInInput, clockOutInput, hrRemark, waiveLateDeduction, settings } = params;
  const parsedIn = parseLocalDateAndTime(record.date, clockInInput);
  if (!parsedIn) {
    return { ok: false, error: 'Format Jam Masuk tidak valid (gunakan format JJ:MM).' };
  }

  const lateMinutes = calculateLateMinutesAfterTolerance(
    parsedIn.date,
    settings.workStartTime,
    settings.lateToleranceMinutes
  );

  const status: AttendanceRecord['status'] = record.isFieldBypass
    ? lateMinutes > 0
      ? 'late'
      : 'field_duty'
    : lateMinutes > 0
      ? 'late'
      : 'on_time';

  const trimmedOut = clockOutInput.trim();
  let clockOutTime = '';
  let clockOutTimestampMs = 0;
  let earlyLeaveMinutes = 0;
  let workDurationMinutes = 0;
  let overtimeMinutes = 0;

  if (trimmedOut) {
    const parsedOut = parseLocalDateAndTime(record.date, trimmedOut);
    if (!parsedOut) {
      return { ok: false, error: 'Format Jam Pulang tidak valid (gunakan format JJ:MM).' };
    }
    if (parsedOut.date.getTime() < parsedIn.date.getTime()) {
      return { ok: false, error: 'Jam Pulang tidak boleh lebih awal dari Jam Masuk.' };
    }
    clockOutTime = parsedOut.timeStr;
    clockOutTimestampMs = parsedOut.date.getTime();
    const outMetrics = calculateClockOutMetrics(
      parsedIn.date.getTime(),
      parsedOut.date,
      settings.workEndTime
    );
    earlyLeaveMinutes = outMetrics.earlyLeaveMinutes;
    workDurationMinutes = outMetrics.workDurationMinutes;
    overtimeMinutes = outMetrics.overtimeMinutes;
  }

  return {
    ok: true,
    data: {
      clockInTime: parsedIn.timeStr,
      clockInTimestampMs: parsedIn.date.getTime(),
      clockOutTime,
      clockOutTimestampMs,
      lateMinutes,
      earlyLeaveMinutes,
      workDurationMinutes,
      overtimeMinutes,
      status,
      hrRemark: (hrRemark || '').trim().slice(0, 300),
      waiveLateDeduction: lateMinutes > 0 ? Boolean(waiveLateDeduction) : false,
    },
  };
}
