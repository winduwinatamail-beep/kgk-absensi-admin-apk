export type UserRole = 'admin' | 'management' | 'office' | 'field' | 'general_manager';

export type ViewPerspective = 'admin' | 'management' | 'preview_office' | 'preview_field';

export type AdminTab = 'management' | 'my_attendance' | 'reports' | 'payroll' | 'employees' | 'settings';

export type FirewallStatus = 'verified' | 'flagged';

export interface CompanySettings {
  officeName: string;
  officeAddress: string;
  officeLat: number;
  officeLng: number;
  geofenceRadiusMeters: number;
  workStartTime: string; // HH:MM
  workEndTime: string; // HH:MM
  lateToleranceMinutes: number;
  lateDeductionPerMinute: number;
  overtimeRatePerHour: number;
  reminderMinutesBefore: number;
  pushReminderEnabled: boolean;
  firewallEnabled: boolean;
  firewallMaxAccuracyMeters: number;
  firewallBlockMockSignals: boolean;
  firewallBlockTeleport: boolean;
  firewallBlockTimeTamper: boolean;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  bypassGeofence: boolean;
  employeeId: string;
  department: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Employee {
  id: string;
  employeeCode: string;
  name: string;
  email: string;
  department: string;
  position: string;
  roleType: UserRole;
  bypassGeofence: boolean;
  baseSalary: number;
  allowance: number;
  annualLeaveQuota?: number;
  linkedUid: string;
  status: 'active' | 'inactive';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LeaveType = 'sick' | 'leave' | 'permission' | 'present_note';
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  leaveType: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  effectiveDays: number;
  reason: string;
  doctorNoteImage: string;
  hasDoctorNote: boolean;
  status: LeaveRequestStatus;
  deductLeaveQuota: boolean;
  waiveLateDeduction: boolean;
  deductSalary: boolean;
  hrNote: string;
  reviewedBy: string;
  reviewedByName: string;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type HolidayType = 'national_holiday' | 'collective_leave';

export interface CompanyHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  holidayType: HolidayType;
  deductLeaveQuota: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  roleType: UserRole;
  date: string; // YYYY-MM-DD
  clockInTime: string; // HH:MM:SS
  clockInTimestampMs: number;
  clockOutTime: string; // HH:MM:SS or ''
  clockOutTimestampMs: number;
  clockInLat: number;
  clockInLng: number;
  clockInAccuracyMeters: number;
  clockInDistanceMeters: number;
  insideGeofence: boolean;
  isFieldBypass: boolean;
  fieldNote: string;
  clockOutLat: number;
  clockOutLng: number;
  clockOutDistanceMeters: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workDurationMinutes: number;
  overtimeMinutes: number;
  status: 'on_time' | 'late' | 'field_duty';
  hrRemark?: string;
  waiveLateDeduction?: boolean;
  firewallStatus?: FirewallStatus;
  firewallRiskScore?: number;
  firewallSummary?: string;
  deviceSignature?: string;
  clockInAddress?: string;
  clockOutAddress?: string;
  syncStatus?: 'online' | 'offline_synced';
  clientRecordedAtMs?: number;
  syncedAtMs?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SecurityAlert {
  id: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  actionType: 'clock_in' | 'clock_out' | 'precheck' | 'unauthorized_access' | 'integrity_alert';
  severity: 'blocked' | 'warning';
  riskScore: number;
  reasonCodes: string;
  reasonSummary: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  distanceMeters: number;
  deviceSignature: string;
  clientTimestampMs: number;
  serverOffsetMs: number;
  resolved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PaymentStatus = 'draft' | 'approved' | 'paid';

export interface PayrollRecord {
  id: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  roleType: UserRole;
  presentDays: number;
  lateDays: number;
  totalLateMinutes: number;
  totalOvertimeMinutes: number;
  baseSalary: number;
  allowance: number;
  lateDeduction: number;
  overtimePay: number;
  netSalary: number;
  paymentStatus: PaymentStatus;
  generatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GeoCoordinates {
  lat: number;
  lng: number;
  accuracy: number;
  altitude?: number | null;
  altitudeAccuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  timestampMs?: number;
  source: 'gps' | 'simulated';
}
