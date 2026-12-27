import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AttendanceRecord,
  CompanyHoliday,
  CompanySettings,
  Employee,
  HolidayType,
  LeaveRequest,
  LeaveRequestStatus,
  LeaveType,
  PaymentStatus,
  PayrollRecord,
  SecurityAlert,
  UserProfile,
} from '../types/attendance';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'winduwinatamail@gmail.com';

export const DEFAULT_SETTINGS: CompanySettings = {
  officeName: 'Kantor Pusat Jakarta',
  officeAddress: 'Jl. Jenderal Sudirman Kav. 52-53, Jakarta Selatan',
  officeLat: -6.2249,
  officeLng: 106.8096,
  geofenceRadiusMeters: 150,
  workStartTime: '08:00',
  workEndTime: '17:00',
  lateToleranceMinutes: 10,
  lateDeductionPerMinute: 2000,
  overtimeRatePerHour: 35000,
  reminderMinutesBefore: 15,
  pushReminderEnabled: true,
  firewallEnabled: true,
  firewallMaxAccuracyMeters: 200,
  firewallBlockMockSignals: true,
  firewallBlockTeleport: true,
  firewallBlockTimeTamper: true,
  updatedBy: 'system',
};

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export type UserInitResult =
  | {
      status: 'ok';
      profile: UserProfile;
      linkedEmployee: Employee | null;
    }
  | {
      status: 'unregistered';
      email: string;
    }
  | {
      status: 'inactive';
      email: string;
    };

export async function ensureUserAndInitialData(user: User): Promise<UserInitResult> {
  const userRef = doc(db, 'users', user.uid);
  const normalizedEmail = (user.email || '').toLowerCase();
  const isBootstrappedAdmin =
    normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  let profile: UserProfile | null = null;
  try {
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      profile = userSnap.data() as UserProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  // Cari apakah email atau UID user sudah terdaftar di koleksi employees oleh Admin
  let matchedEmployee: Employee | null = null;
  if (normalizedEmail) {
    try {
      const empQuery = query(
        collection(db, 'employees'),
        where('email', '==', normalizedEmail)
      );
      const empSnaps = await getDocs(empQuery);
      if (!empSnaps.empty) {
        const docSnap = empSnaps.docs[0];
        matchedEmployee = { id: docSnap.id, ...(docSnap.data() as Omit<Employee, 'id'>) };
      }
    } catch {
      // Abaikan jika query email belum tersedia
    }
  }
  if (!matchedEmployee) {
    try {
      const uidQuery = query(
        collection(db, 'employees'),
        where('linkedUid', '==', user.uid)
      );
      const uidSnaps = await getDocs(uidQuery);
      if (!uidSnaps.empty) {
        const docSnap = uidSnaps.docs[0];
        matchedEmployee = { id: docSnap.id, ...(docSnap.data() as Omit<Employee, 'id'>) };
      }
    } catch {
      // Abaikan jika query UID belum tersedia
    }
  }

  // Tolak akses jika email belum didaftarkan Admin di menu Tim atau berstatus nonaktif
  if (!isBootstrappedAdmin && matchedEmployee && matchedEmployee.status === 'inactive') {
    return {
      status: 'inactive',
      email: normalizedEmail,
    };
  }

  const isAlreadyPrivileged =
    isBootstrappedAdmin ||
    profile?.role === 'admin' ||
    profile?.role === 'management';

  if (!isAlreadyPrivileged && !matchedEmployee) {
    return {
      status: 'unregistered',
      email: normalizedEmail || user.uid,
    };
  }

  const resolvedRole = isBootstrappedAdmin
    ? 'admin'
    : matchedEmployee?.roleType || profile?.role || 'office';
  const resolvedBypass =
    resolvedRole === 'field' ||
    Boolean(matchedEmployee ? matchedEmployee.bypassGeofence : profile?.bypassGeofence);
  const resolvedEmployeeId = matchedEmployee?.id || profile?.employeeId || '';
  const resolvedDepartment =
    matchedEmployee?.department ||
    profile?.department ||
    (isBootstrappedAdmin ? 'HR & Operasional' : 'Umum');
  const resolvedDisplayName = (
    user.displayName ||
    profile?.displayName ||
    user.email?.split('@')[0] ||
    'Pengguna'
  ).slice(0, 120);

  if (!profile) {
    const newProfile: UserProfile = {
      uid: user.uid,
      email: (normalizedEmail || 'user@company.local').slice(0, 200),
      displayName: resolvedDisplayName,
      role: resolvedRole,
      bypassGeofence: resolvedBypass,
      employeeId: resolvedEmployeeId,
      department: resolvedDepartment,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(userRef, newProfile);
      profile = newProfile;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
    }
  } else {
    const needsSync =
      (Boolean(matchedEmployee && matchedEmployee.status === 'active') || isBootstrappedAdmin) &&
      (profile.role !== resolvedRole ||
        Boolean(profile.bypassGeofence) !== resolvedBypass ||
        (profile.employeeId || '') !== resolvedEmployeeId ||
        (profile.department || '') !== resolvedDepartment);

    if (needsSync) {
      try {
        await updateDoc(userRef, {
          role: resolvedRole,
          bypassGeofence: resolvedBypass,
          employeeId: resolvedEmployeeId,
          department: resolvedDepartment,
          displayName: resolvedDisplayName,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Tetap lanjutkan dengan role tersinkron di memori jika update sementara terhalang
      }
    }

    profile = {
      ...profile,
      role: resolvedRole,
      bypassGeofence: resolvedBypass,
      employeeId: resolvedEmployeeId,
      department: resolvedDepartment,
    };
  }

  if (!profile) {
    return { status: 'unregistered', email: normalizedEmail };
  }

  // Pastikan settings/company tersedia & bersihkan sisa data percobaan bawaan (tanpa auto-seed karyawan contoh lagi)
  if (isBootstrappedAdmin || profile.role === 'admin') {
    await ensureCompanySettingsOnly(user);
    await clearLegacySeededSamplesIfPresent();
  }

  return { status: 'ok', profile, linkedEmployee: matchedEmployee };
}

async function ensureCompanySettingsOnly(user: User): Promise<void> {
  const settingsRef = doc(db, 'settings', 'company');
  try {
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists()) {
      await setDoc(settingsRef, {
        ...DEFAULT_SETTINGS,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = settingsSnap.data() as Partial<CompanySettings>;
      if (existing.firewallEnabled === undefined) {
        await setDoc(settingsRef, {
          ...DEFAULT_SETTINGS,
          ...existing,
          firewallEnabled: true,
          firewallMaxAccuracyMeters: existing.firewallMaxAccuracyMeters ?? 200,
          firewallBlockMockSignals: existing.firewallBlockMockSignals ?? true,
          firewallBlockTeleport: existing.firewallBlockTeleport ?? true,
          firewallBlockTimeTamper: existing.firewallBlockTimeTamper ?? true,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/company');
  }
}

const LEGACY_SEED_EMPLOYEE_IDS = [
  'emp_admin_01',
  'emp_office_02',
  'emp_office_03',
  'emp_field_04',
  'emp_mgmt_05',
];

/**
 * Menghapus dokumen contoh percobaan bawaan versi awal (ID khusus seed)
 * tanpa menyentuh data karyawan/absensi nyata yang diinput pengguna.
 */
async function clearLegacySeededSamplesIfPresent(): Promise<void> {
  try {
    const batch = writeBatch(db);
    let deleteCount = 0;

    for (const empId of LEGACY_SEED_EMPLOYEE_IDS) {
      const empRef = doc(db, 'employees', empId);
      const snap = await getDoc(empRef);
      if (snap.exists()) {
        batch.delete(empRef);
        deleteCount += 1;
      }
    }

    const attSnap = await getDocs(collection(db, 'attendance'));
    for (const d of attSnap.docs) {
      // Log seed memiliki ID berakhiran ID karyawan contoh (tanpa suffix timestamp)
      const isSeedLog = LEGACY_SEED_EMPLOYEE_IDS.some((empId) =>
        d.id.endsWith(`_${empId}`)
      );
      if (isSeedLog) {
        batch.delete(d.ref);
        deleteCount += 1;
      }
    }

    if (deleteCount > 0) {
      await batch.commit();
    }
  } catch {
    // Abaikan jika sudah bersih
  }
}


export function subscribeCompanySettings(
  onUpdate: (settings: CompanySettings) => void
): () => void {
  const ref = doc(db, 'settings', 'company');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onUpdate({
          ...DEFAULT_SETTINGS,
          ...(snap.data() as Partial<CompanySettings>),
        });
      } else {
        onUpdate(DEFAULT_SETTINGS);
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, 'settings/company')
  );
}

export function subscribeEmployees(
  onUpdate: (employees: Employee[]) => void,
  filterForUser?: { uid: string; email: string; isManagementOrAdmin: boolean }
): () => void {
  const colRef = collection(db, 'employees');
  const q = filterForUser && !filterForUser.isManagementOrAdmin
    ? query(colRef, where('email', '==', filterForUser.email.toLowerCase()))
    : query(colRef, orderBy('employeeCode', 'asc'));

  let fallbackUnsub: (() => void) | null = null;
  const mainUnsub = onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Employee, 'id'>),
      }));
      onUpdate(list);
    },
    (error) => {
      if (filterForUser?.isManagementOrAdmin && filterForUser.email) {
        const selfQ = query(
          colRef,
          where('email', '==', filterForUser.email.toLowerCase())
        );
        fallbackUnsub = onSnapshot(
          selfQ,
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Employee, 'id'>),
            }));
            onUpdate(list);
          },
          (err2) => handleFirestoreError(err2, OperationType.LIST, 'employees')
        );
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'employees');
    }
  );

  return () => {
    mainUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export function subscribeAttendance(
  onUpdate: (records: AttendanceRecord[]) => void,
  filterForUid?: string,
  fallbackSelfUid?: string
): () => void {
  const colRef = collection(db, 'attendance');
  const q = filterForUid
    ? query(colRef, where('employeeUid', '==', filterForUid))
    : query(colRef, orderBy('clockInTimestampMs', 'desc'));

  let fallbackUnsub: (() => void) | null = null;
  const mainUnsub = onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceRecord, 'id'>),
        }))
        .sort((a, b) => b.clockInTimestampMs - a.clockInTimestampMs);
      onUpdate(list);
    },
    (error) => {
      if (!filterForUid && fallbackSelfUid) {
        const selfQ = query(colRef, where('employeeUid', '==', fallbackSelfUid));
        fallbackUnsub = onSnapshot(
          selfQ,
          (snap) => {
            const list = snap.docs
              .map((d) => ({
                id: d.id,
                ...(d.data() as Omit<AttendanceRecord, 'id'>),
              }))
              .sort((a, b) => b.clockInTimestampMs - a.clockInTimestampMs);
            onUpdate(list);
          },
          (err2) => handleFirestoreError(err2, OperationType.LIST, 'attendance')
        );
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'attendance');
    }
  );

  return () => {
    mainUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export function subscribePayroll(
  onUpdate: (records: PayrollRecord[]) => void,
  filterForUid?: string,
  fallbackSelfUid?: string
): () => void {
  const colRef = collection(db, 'payroll');
  const q = filterForUid
    ? query(colRef, where('employeeUid', '==', filterForUid))
    : query(colRef, orderBy('periodEnd', 'desc'));

  let fallbackUnsub: (() => void) | null = null;
  const mainUnsub = onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PayrollRecord, 'id'>),
      }));
      onUpdate(list);
    },
    (error) => {
      if (!filterForUid && fallbackSelfUid) {
        const selfQ = query(colRef, where('employeeUid', '==', fallbackSelfUid));
        fallbackUnsub = onSnapshot(
          selfQ,
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<PayrollRecord, 'id'>),
            }));
            onUpdate(list);
          },
          (err2) => handleFirestoreError(err2, OperationType.LIST, 'payroll')
        );
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'payroll');
    }
  );

  return () => {
    mainUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function saveCompanySettings(
  settings: Omit<CompanySettings, 'updatedBy' | 'updatedAt'>,
  uid: string
): Promise<void> {
  const payload = {
    officeName: settings.officeName.trim().slice(0, 120) || 'Kantor Utama',
    officeAddress: settings.officeAddress.trim().slice(0, 300),
    officeLat: Number(settings.officeLat),
    officeLng: Number(settings.officeLng),
    geofenceRadiusMeters: Math.min(5000, Math.max(20, Number(settings.geofenceRadiusMeters) || 150)),
    workStartTime: settings.workStartTime,
    workEndTime: settings.workEndTime,
    lateToleranceMinutes: Math.min(180, Math.max(0, Number(settings.lateToleranceMinutes) || 0)),
    lateDeductionPerMinute: Math.max(0, Number(settings.lateDeductionPerMinute) || 0),
    overtimeRatePerHour: Math.max(0, Number(settings.overtimeRatePerHour) || 0),
    reminderMinutesBefore: Math.min(120, Math.max(0, Number(settings.reminderMinutesBefore) || 15)),
    pushReminderEnabled: Boolean(settings.pushReminderEnabled),
    firewallEnabled: Boolean(settings.firewallEnabled),
    firewallMaxAccuracyMeters: Math.min(
      1000,
      Math.max(20, Number(settings.firewallMaxAccuracyMeters) || 200)
    ),
    firewallBlockMockSignals: Boolean(settings.firewallBlockMockSignals),
    firewallBlockTeleport: Boolean(settings.firewallBlockTeleport),
    firewallBlockTimeTamper: Boolean(settings.firewallBlockTimeTamper),
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'settings', 'company'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/company');
  }
}

export async function saveEmployee(
  employee: Omit<Employee, 'createdAt' | 'updatedAt'> & { isNew?: boolean }
): Promise<void> {
  const safeId = sanitizeId(employee.id || `emp_${Date.now()}`);
  const ref = doc(db, 'employees', safeId);
  const bypass = employee.roleType === 'field' ? true : Boolean(employee.bypassGeofence);

  const basePayload = {
    employeeCode: employee.employeeCode.trim().slice(0, 32),
    name: employee.name.trim().slice(0, 120),
    email: employee.email.trim().toLowerCase().slice(0, 200),
    department: employee.department.trim().slice(0, 100),
    position: employee.position.trim().slice(0, 100),
    roleType: employee.roleType,
    bypassGeofence: bypass,
    baseSalary: Math.max(0, Number(employee.baseSalary) || 0),
    allowance: Math.max(0, Number(employee.allowance) || 0),
    annualLeaveQuota: Math.min(365, Math.max(0, Math.round(Number(employee.annualLeaveQuota ?? 12)))),
    linkedUid: (employee.linkedUid || '').slice(0, 128),
    status: employee.status,
    updatedAt: serverTimestamp(),
  };

  try {
    if (employee.isNew) {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }

    // Sinkronkan juga ke dokumen /users/{uid} (cari lewat linkedUid atau email bila belum tertaut)
    let targetUid = basePayload.linkedUid;
    if (!targetUid && basePayload.email) {
      try {
        const userByEmail = await getDocs(
          query(collection(db, 'users'), where('email', '==', basePayload.email))
        );
        if (!userByEmail.empty) {
          targetUid = userByEmail.docs[0].id;
          await updateDoc(ref, {
            linkedUid: targetUid,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Abaikan jika query user belum tersedia
      }
    }

    if (targetUid) {
      const userRef = doc(db, 'users', targetUid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        await updateDoc(userRef, {
          role: basePayload.roleType,
          bypassGeofence: basePayload.bypassGeofence,
          employeeId: safeId,
          department: basePayload.department,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `employees/${safeId}`);
  }
}

export async function removeEmployee(employeeId: string): Promise<void> {
  const safeId = sanitizeId(employeeId);
  try {
    await deleteDoc(doc(db, 'employees', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `employees/${safeId}`);
  }
}

export async function createClockInRecord(
  record: Omit<AttendanceRecord, 'id' | 'createdAt' | 'updatedAt'>,
  explicitDocId?: string
): Promise<string> {
  const docId = sanitizeId(
    explicitDocId || `att_${record.date}_${record.employeeId}_${Date.now()}`
  );
  const payload = {
    ...record,
    fieldNote: (record.fieldNote || '').slice(0, 300),
    firewallStatus: record.firewallStatus || 'verified',
    firewallRiskScore: Math.min(100, Math.max(0, Number(record.firewallRiskScore) || 0)),
    firewallSummary: (record.firewallSummary || '').slice(0, 500),
    deviceSignature: (record.deviceSignature || '').slice(0, 128),
    clockInAddress: (record.clockInAddress || '').slice(0, 300),
    clockOutAddress: (record.clockOutAddress || '').slice(0, 300),
    syncStatus: record.syncStatus === 'offline_synced' ? 'offline_synced' : 'online',
    clientRecordedAtMs: Math.max(0, Number(record.clientRecordedAtMs) || record.clockInTimestampMs),
    syncedAtMs: Math.max(0, Number(record.syncedAtMs) || Date.now()),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'attendance', docId), payload);
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `attendance/${docId}`);
  }
}

export async function diagnoseAttendancePermission(params: {
  employeeId: string;
  employeeUid: string;
  accuracyMeters: number;
  distanceMeters: number;
  lat: number;
  lng: number;
  timestampMs: number;
  isFieldBypass: boolean;
  insideGeofence: boolean;
  roleType: string;
  date: string;
  clockInTime: string;
  lateMinutes: number;
  nameLen: number;
  deptLen: number;
  riskScore?: number;
}): Promise<string> {
  const issues: string[] = [];
  const u = auth.currentUser;
  if (!u) {
    issues.push('auth=null');
    return issues.join(' | ');
  }
  if (!u.emailVerified) {
    issues.push('emailVerified=false');
  }
  if (params.employeeUid !== u.uid) {
    issues.push(`uidMismatch(${params.employeeUid}!=${u.uid})`);
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(params.employeeId)) {
    issues.push(`badEmpId(${params.employeeId})`);
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(u.uid)) {
    issues.push(`badUid(${u.uid})`);
  }
  if (!['admin', 'management', 'office', 'field', 'general_manager'].includes(params.roleType)) {
    issues.push(`badRole(${params.roleType})`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
    issues.push(`badDate(${params.date})`);
  }
  if (params.clockInTime.length < 4 || params.clockInTime.length > 16) {
    issues.push(`badTime(${params.clockInTime})`);
  }
  if (!Number.isFinite(params.lat) || params.lat < -90 || params.lat > 90 || !Number.isFinite(params.lng) || params.lng < -180 || params.lng > 180) {
    issues.push(`badCoord(${params.lat},${params.lng})`);
  }
  if (params.nameLen < 1 || params.nameLen > 120 || params.deptLen > 100) {
    issues.push(`badLen(n=${params.nameLen},d=${params.deptLen})`);
  }
  if (params.lateMinutes < 0 || params.lateMinutes > 1440) {
    issues.push(`badLate(${params.lateMinutes})`);
  }

  try {
    const userSnap = await getDoc(doc(db, 'users', u.uid));
    if (!userSnap.exists()) {
      issues.push('userDocMissing');
    } else {
      const ud = userSnap.data() as Record<string, unknown>;
      if (typeof ud.role !== 'string') {
        issues.push(`userRoleInvalid(${typeof ud.role})`);
      }
    }
  } catch (e) {
    issues.push(`userReadErr(${e instanceof Error ? e.message : 'err'})`);
  }

  try {
    const empSnap = await getDoc(doc(db, 'employees', params.employeeId));
    if (!empSnap.exists()) {
      issues.push(`empNotFound(${params.employeeId})`);
    } else {
      const emp = empSnap.data() as Partial<Employee>;
      if (emp.status !== 'active') {
        issues.push(`empStatus=${String(emp.status)}`);
      }
      const empEmail = String(emp.email || '').toLowerCase();
      const authEmail = String(u.email || '').toLowerCase();
      if (emp.linkedUid !== u.uid && empEmail !== authEmail) {
        issues.push(`empOwnerMismatch(empEmail=${empEmail},auth=${authEmail},linkedUid=${String(emp.linkedUid || '')})`);
      }
      if (params.isFieldBypass && !emp.bypassGeofence && emp.roleType !== 'field') {
        issues.push(`bypassDenied(role=${String(emp.roleType)})`);
      }
    }
  } catch (e) {
    issues.push(`empReadErr(${e instanceof Error ? e.message : 'err'})`);
  }

  try {
    const cfgSnap = await getDoc(doc(db, 'settings', 'company'));
    if (cfgSnap.exists()) {
      const rawCfg = cfgSnap.data() as Record<string, unknown>;
      const cfg = rawCfg as Partial<CompanySettings>;
      if (typeof rawCfg.officeLat !== 'number' || typeof rawCfg.officeLng !== 'number' || typeof rawCfg.geofenceRadiusMeters !== 'number') {
        issues.push(`cfgTypeErr(lat=${typeof rawCfg.officeLat},lng=${typeof rawCfg.officeLng},rad=${typeof rawCfg.geofenceRadiusMeters})`);
      }
      if ('firewallMaxAccuracyMeters' in rawCfg && typeof rawCfg.firewallMaxAccuracyMeters !== 'number') {
        issues.push(`cfgAccTypeErr(${typeof rawCfg.firewallMaxAccuracyMeters})`);
      }
      const radius = Number(cfg.geofenceRadiusMeters ?? 0);
      const maxAcc = Number(cfg.firewallMaxAccuracyMeters ?? 200);
      const fwOn = cfg.firewallEnabled !== false;
      if (fwOn && (params.accuracyMeters <= 0 || params.accuracyMeters > maxAcc)) {
        issues.push(`accRule(acc=${params.accuracyMeters},max=${maxAcc})`);
      }
      if (!params.isFieldBypass) {
        if (!params.insideGeofence) {
          issues.push('insideGeofence=false');
        }
        if (params.distanceMeters > radius) {
          issues.push(`distRule(${params.distanceMeters}>${radius})`);
        }
        const latDiff = Math.abs(params.lat - Number(cfg.officeLat ?? 0));
        const lngDiff = Math.abs(params.lng - Number(cfg.officeLng ?? 0));
        const latMax = radius / 111000 + 0.002;
        const lngMax = radius / 55000 + 0.003;
        if (latDiff > latMax || lngDiff > lngMax) {
          issues.push(`bbox(dLat=${latDiff.toFixed(5)},dLng=${lngDiff.toFixed(5)})`);
        }
      }
    } else {
      issues.push('settingsMissing');
    }
  } catch (e) {
    issues.push(`cfgReadErr(${e instanceof Error ? e.message : 'err'})`);
  }

  const skewSec = Math.round((params.timestampMs - Date.now()) / 1000);
  issues.push(
    `meta(emp=${params.employeeId},role=${params.roleType},date=${params.date},time=${params.clockInTime},acc=${params.accuracyMeters},dist=${params.distanceMeters},late=${params.lateMinutes},nameLen=${params.nameLen},deptLen=${params.deptLen},skew=${skewSec}s)`
  );
  return issues.join(' | ');
}

export async function diagnoseClockOutPermission(params: {
  attendanceId: string;
  lat: number;
  lng: number;
  distanceMeters: number;
  clockOutTimestampMs: number;
  workDurationMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  isFieldBypass: boolean;
}): Promise<string> {
  const issues: string[] = [];
  const u = auth.currentUser;
  if (!u) {
    issues.push('auth=null');
    return issues.join(' | ');
  }
  if (!u.emailVerified) {
    issues.push('emailVerified=false');
  }

  const safeId = sanitizeId(params.attendanceId);
  try {
    const attSnap = await getDoc(doc(db, 'attendance', safeId));
    if (!attSnap.exists()) {
      issues.push(`attNotFound(${safeId})`);
    } else {
      const prev = attSnap.data() as Partial<AttendanceRecord>;
      if (prev.employeeUid !== u.uid) {
        issues.push(`uidMismatch(${String(prev.employeeUid || '')}!=${u.uid})`);
      }
      if (prev.clockOutTime && prev.clockOutTime !== '') {
        issues.push(`alreadyClockedOut(${prev.clockOutTime})`);
      }
      if (
        typeof prev.clockInTimestampMs === 'number' &&
        params.clockOutTimestampMs < prev.clockInTimestampMs
      ) {
        issues.push(
          `clockOutBeforeIn(${params.clockOutTimestampMs}<${prev.clockInTimestampMs})`
        );
      }
    }
  } catch (e) {
    issues.push(`attReadErr(${e instanceof Error ? e.message : 'err'})`);
  }

  if (params.workDurationMinutes > 1440 || params.workDurationMinutes < 0) {
    issues.push(`durRule(${params.workDurationMinutes})`);
  }

  try {
    const cfgSnap = await getDoc(doc(db, 'settings', 'company'));
    if (cfgSnap.exists() && !params.isFieldBypass) {
      const cfg = cfgSnap.data() as Partial<CompanySettings>;
      const radius = Number(cfg.geofenceRadiusMeters ?? 0);
      if (params.distanceMeters > radius) {
        issues.push(`distRule(${params.distanceMeters}>${radius})`);
      }
      const latDiff = Math.abs(params.lat - Number(cfg.officeLat ?? 0));
      const lngDiff = Math.abs(params.lng - Number(cfg.officeLng ?? 0));
      const latMax = radius / 111000 + 0.002;
      const lngMax = radius / 55000 + 0.003;
      if (latDiff > latMax || lngDiff > lngMax) {
        issues.push(`bbox(dLat=${latDiff.toFixed(5)},dLng=${lngDiff.toFixed(5)})`);
      }
    }
  } catch (e) {
    issues.push(`cfgReadErr(${e instanceof Error ? e.message : 'err'})`);
  }

  issues.push(
    `meta(id=${safeId},dist=${params.distanceMeters},dur=${params.workDurationMinutes},early=${params.earlyLeaveMinutes},ot=${params.overtimeMinutes})`
  );
  return issues.join(' | ');
}

export async function updateClockOutRecord(
  attendanceId: string,
  updates: {
    clockOutTime: string;
    clockOutTimestampMs: number;
    clockOutLat: number;
    clockOutLng: number;
    clockOutDistanceMeters: number;
    clockOutAddress?: string;
    earlyLeaveMinutes: number;
    workDurationMinutes: number;
    overtimeMinutes: number;
    firewallStatus?: 'verified' | 'flagged';
    firewallRiskScore?: number;
    firewallSummary?: string;
    deviceSignature?: string;
    syncStatus?: 'online' | 'offline_synced';
    clientRecordedAtMs?: number;
    syncedAtMs?: number;
  }
): Promise<void> {
  const safeId = sanitizeId(attendanceId);
  const clampMins = (v: number) => Math.min(1440, Math.max(0, Math.round(Number(v) || 0)));
  try {
    await updateDoc(doc(db, 'attendance', safeId), {
      ...updates,
      clockOutAddress: updates.clockOutAddress ? updates.clockOutAddress.slice(0, 300) : '',
      earlyLeaveMinutes: clampMins(updates.earlyLeaveMinutes),
      workDurationMinutes: clampMins(updates.workDurationMinutes),
      overtimeMinutes: clampMins(updates.overtimeMinutes),
      firewallSummary: updates.firewallSummary ? updates.firewallSummary.slice(0, 500) : '',
      deviceSignature: updates.deviceSignature ? updates.deviceSignature.slice(0, 128) : '',
      ...(updates.syncStatus ? { syncStatus: updates.syncStatus } : {}),
      ...(typeof updates.clientRecordedAtMs === 'number'
        ? { clientRecordedAtMs: Math.max(0, updates.clientRecordedAtMs) }
        : {}),
      ...(typeof updates.syncedAtMs === 'number'
        ? { syncedAtMs: Math.max(0, updates.syncedAtMs) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${safeId}`);
  }
}

export function subscribeSecurityAlerts(
  onUpdate: (alerts: SecurityAlert[]) => void,
  filterForUid?: string,
  fallbackSelfUid?: string
): () => void {
  const colRef = collection(db, 'security_alerts');
  const q = filterForUid
    ? query(colRef, where('employeeUid', '==', filterForUid))
    : query(colRef, orderBy('createdAt', 'desc'));

  let fallbackUnsub: (() => void) | null = null;
  const mainUnsub = onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SecurityAlert, 'id'>),
        }))
        .sort((a, b) => (b.clientTimestampMs || 0) - (a.clientTimestampMs || 0));
      onUpdate(list);
    },
    (error) => {
      if (!filterForUid && fallbackSelfUid) {
        const selfQ = query(colRef, where('employeeUid', '==', fallbackSelfUid));
        fallbackUnsub = onSnapshot(
          selfQ,
          (snap) => {
            const list = snap.docs
              .map((d) => ({
                id: d.id,
                ...(d.data() as Omit<SecurityAlert, 'id'>),
              }))
              .sort((a, b) => (b.clientTimestampMs || 0) - (a.clientTimestampMs || 0));
            onUpdate(list);
          },
          (err2) => handleFirestoreError(err2, OperationType.LIST, 'security_alerts')
        );
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'security_alerts');
    }
  );

  return () => {
    mainUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function logSecurityAlert(
  alert: Omit<SecurityAlert, 'id' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const docId = sanitizeId(`sec_${alert.employeeId}_${Date.now()}`);
  const payload = {
    employeeId: sanitizeId(alert.employeeId),
    employeeUid: sanitizeId(alert.employeeUid),
    employeeName: alert.employeeName.trim().slice(0, 120) || 'Karyawan',
    department: alert.department.trim().slice(0, 100),
    actionType: alert.actionType,
    severity: alert.severity,
    riskScore: Math.min(100, Math.max(0, Math.round(alert.riskScore))),
    reasonCodes: alert.reasonCodes.slice(0, 200),
    reasonSummary: alert.reasonSummary.slice(0, 500) || 'Anomali keamanan GPS terdeteksi.',
    lat: Number.isFinite(alert.lat) ? alert.lat : 0,
    lng: Number.isFinite(alert.lng) ? alert.lng : 0,
    accuracyMeters: Math.max(0, Number(alert.accuracyMeters) || 0),
    distanceMeters: Math.max(0, Number(alert.distanceMeters) || 0),
    deviceSignature: alert.deviceSignature.slice(0, 128),
    clientTimestampMs: Math.max(0, Number(alert.clientTimestampMs) || Date.now()),
    serverOffsetMs: Number(alert.serverOffsetMs) || 0,
    resolved: Boolean(alert.resolved),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'security_alerts', docId), payload);
  } catch {
    // Jangan gagalkan UI jika pencatatan alert terhalang saat offline
  }
}

export async function resolveSecurityAlert(alertId: string): Promise<void> {
  const safeId = sanitizeId(alertId);
  try {
    await updateDoc(doc(db, 'security_alerts', safeId), {
      resolved: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `security_alerts/${safeId}`);
  }
}

export async function deleteSecurityAlert(alertId: string): Promise<void> {
  const safeId = sanitizeId(alertId);
  try {
    await deleteDoc(doc(db, 'security_alerts', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `security_alerts/${safeId}`);
  }
}

export async function savePayrollBatch(
  records: Array<Omit<PayrollRecord, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const batch = writeBatch(db);
  for (const rec of records) {
    const docId = sanitizeId(`pay_${rec.periodStart}_${rec.periodEnd}_${rec.employeeId}`);
    const ref = doc(db, 'payroll', docId);
    batch.set(ref, {
      ...rec,
      periodLabel: rec.periodLabel.slice(0, 80),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'payroll');
  }
}

export async function updatePayrollStatus(
  payrollId: string,
  paymentStatus: PaymentStatus
): Promise<void> {
  const safeId = sanitizeId(payrollId);
  try {
    await updateDoc(doc(db, 'payroll', safeId), {
      paymentStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payroll/${safeId}`);
  }
}

export async function saveSinglePayrollRecord(
  record: Omit<PayrollRecord, 'id' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const docId = sanitizeId(`pay_${record.periodStart}_${record.periodEnd}_${record.employeeId}`);
  const ref = doc(db, 'payroll', docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        baseSalary: Math.max(0, Number(record.baseSalary) || 0),
        allowance: Math.max(0, Number(record.allowance) || 0),
        overtimePay: Math.max(0, Number(record.overtimePay) || 0),
        lateDeduction: Math.max(0, Number(record.lateDeduction) || 0),
        netSalary: Math.max(0, Number(record.netSalary) || 0),
        paymentStatus: record.paymentStatus,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...record,
        periodLabel: record.periodLabel.slice(0, 80),
        baseSalary: Math.max(0, Number(record.baseSalary) || 0),
        allowance: Math.max(0, Number(record.allowance) || 0),
        overtimePay: Math.max(0, Number(record.overtimePay) || 0),
        lateDeduction: Math.max(0, Number(record.lateDeduction) || 0),
        netSalary: Math.max(0, Number(record.netSalary) || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `payroll/${docId}`);
  }
}

export async function deletePayrollRecord(payrollId: string): Promise<void> {
  const safeId = sanitizeId(payrollId);
  try {
    await deleteDoc(doc(db, 'payroll', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `payroll/${safeId}`);
  }
}

export function subscribeLeaveRequests(
  onUpdate: (requests: LeaveRequest[]) => void,
  filterForUid?: string,
  fallbackSelfUid?: string
): () => void {
  const colRef = collection(db, 'leave_requests');
  const q = filterForUid
    ? query(colRef, where('employeeUid', '==', filterForUid))
    : query(colRef, orderBy('createdAt', 'desc'));

  let fallbackUnsub: (() => void) | null = null;
  const sortList = (docs: Array<{ id: string; data: () => unknown }>) =>
    docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<LeaveRequest, 'id'>),
      }))
      .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const mainUnsub = onSnapshot(
    q,
    (snap) => {
      onUpdate(sortList(snap.docs));
    },
    (error) => {
      if (!filterForUid && fallbackSelfUid) {
        const selfQ = query(colRef, where('employeeUid', '==', fallbackSelfUid));
        fallbackUnsub = onSnapshot(
          selfQ,
          (snap) => onUpdate(sortList(snap.docs)),
          (err2) => handleFirestoreError(err2, OperationType.LIST, 'leave_requests')
        );
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'leave_requests');
    }
  );

  return () => {
    mainUnsub();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function createLeaveRequest(params: {
  employeeId: string;
  employeeUid: string;
  employeeName: string;
  department: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  effectiveDays: number;
  reason: string;
  doctorNoteImage: string;
  createdByUid: string;
  autoApproveByHr?: boolean;
  deductLeaveQuota?: boolean;
  waiveLateDeduction?: boolean;
  deductSalary?: boolean;
  hrNote?: string;
  reviewerName?: string;
}): Promise<string> {
  const docId = sanitizeId(`lv_${params.startDate}_${params.employeeId}_${Date.now()}`);
  const img = (params.doctorNoteImage || '').slice(0, 250000);
  const cleanReason = (params.reason || '').trim().slice(0, 500);
  const isApprovedNow = Boolean(params.autoApproveByHr);

  const payload = {
    employeeId: sanitizeId(params.employeeId),
    employeeUid: (params.employeeUid || '').slice(0, 128),
    employeeName: (params.employeeName || 'Karyawan').trim().slice(0, 120),
    department: (params.department || '').trim().slice(0, 100),
    leaveType: params.leaveType,
    startDate: params.startDate,
    endDate: params.endDate >= params.startDate ? params.endDate : params.startDate,
    effectiveDays: Math.min(366, Math.max(0, Math.round(Number(params.effectiveDays) || 0))),
    reason: cleanReason || (img ? 'Terlampir surat keterangan dokter' : 'Keterangan karyawan'),
    doctorNoteImage: img,
    hasDoctorNote: img.length > 0,
    status: (isApprovedNow ? 'approved' : 'pending') as LeaveRequestStatus,
    deductLeaveQuota: isApprovedNow ? Boolean(params.deductLeaveQuota) : false,
    waiveLateDeduction: isApprovedNow ? Boolean(params.waiveLateDeduction) : false,
    deductSalary: isApprovedNow ? Boolean(params.deductSalary) : false,
    hrNote: isApprovedNow ? (params.hrNote || '').trim().slice(0, 300) : '',
    reviewedBy: isApprovedNow ? sanitizeId(params.createdByUid) : '',
    reviewedByName: isApprovedNow ? (params.reviewerName || 'HRD / Admin').trim().slice(0, 120) : '',
    createdByUid: sanitizeId(params.createdByUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'leave_requests', docId), payload);
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `leave_requests/${docId}`);
  }
}

export async function reviewLeaveRequest(
  requestId: string,
  review: {
    status: LeaveRequestStatus;
    deductLeaveQuota: boolean;
    waiveLateDeduction: boolean;
    deductSalary: boolean;
    hrNote: string;
    reviewedBy: string;
    reviewedByName: string;
  }
): Promise<void> {
  const safeId = sanitizeId(requestId);
  try {
    await updateDoc(doc(db, 'leave_requests', safeId), {
      status: review.status,
      deductLeaveQuota: review.status === 'approved' ? Boolean(review.deductLeaveQuota) : false,
      waiveLateDeduction: review.status === 'approved' ? Boolean(review.waiveLateDeduction) : false,
      deductSalary: review.status === 'approved' ? Boolean(review.deductSalary) : false,
      hrNote: (review.hrNote || '').trim().slice(0, 300),
      reviewedBy: sanitizeId(review.reviewedBy),
      reviewedByName: (review.reviewedByName || 'HRD / Admin').trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `leave_requests/${safeId}`);
  }
}

export async function deleteLeaveRequest(requestId: string): Promise<void> {
  const safeId = sanitizeId(requestId);
  try {
    await deleteDoc(doc(db, 'leave_requests', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `leave_requests/${safeId}`);
  }
}

export async function updateAttendanceHrRemark(
  attendanceId: string,
  hrRemark: string,
  waiveLateDeduction: boolean
): Promise<void> {
  const safeId = sanitizeId(attendanceId);
  try {
    await updateDoc(doc(db, 'attendance', safeId), {
      hrRemark: (hrRemark || '').trim().slice(0, 300),
      waiveLateDeduction: Boolean(waiveLateDeduction),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${safeId}`);
  }
}

export async function updateAttendanceByAdmin(
  attendanceId: string,
  updates: {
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
  }
): Promise<void> {
  const safeId = sanitizeId(attendanceId);
  const clampMins = (v: number) =>
    Math.min(1440, Math.max(0, Math.round(Number(v) || 0)));
  try {
    await updateDoc(doc(db, 'attendance', safeId), {
      clockInTime: updates.clockInTime.trim().slice(0, 16),
      clockInTimestampMs: Math.max(1, Math.round(Number(updates.clockInTimestampMs) || Date.now())),
      clockOutTime: updates.clockOutTime.trim().slice(0, 16),
      clockOutTimestampMs: updates.clockOutTime.trim()
        ? Math.max(0, Math.round(Number(updates.clockOutTimestampMs) || 0))
        : 0,
      lateMinutes: clampMins(updates.lateMinutes),
      earlyLeaveMinutes: clampMins(updates.earlyLeaveMinutes),
      workDurationMinutes: clampMins(updates.workDurationMinutes),
      overtimeMinutes: clampMins(updates.overtimeMinutes),
      status: updates.status,
      hrRemark: (updates.hrRemark || '').trim().slice(0, 300),
      waiveLateDeduction: Boolean(updates.waiveLateDeduction),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${safeId}`);
  }
}

export function subscribeCompanyHolidays(
  onUpdate: (holidays: CompanyHoliday[]) => void
): () => void {
  const colRef = collection(db, 'company_holidays');
  // Wajib filter deductLeaveQuota == false agar selaras dengan firestore.rules allow list
  const q = query(colRef, where('deductLeaveQuota', '==', false));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CompanyHoliday, 'id'>),
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
      onUpdate(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'company_holidays')
  );
}

export async function saveCompanyHoliday(holiday: {
  id?: string;
  date: string;
  title: string;
  holidayType: HolidayType;
  createdBy: string;
}): Promise<string> {
  const docId = sanitizeId(holiday.id || `hol_${holiday.date}_${Date.now()}`);
  const payload = {
    date: holiday.date,
    title: (holiday.title || 'Hari Libur').trim().slice(0, 120),
    holidayType: holiday.holidayType,
    // Aturan mutlak: Libur Nasional & Cuti Bersama TIDAK boleh memotong jatah cuti tahunan
    deductLeaveQuota: false,
    createdBy: sanitizeId(holiday.createdBy),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'company_holidays', docId), payload);
    return docId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `company_holidays/${docId}`);
  }
}

export async function deleteCompanyHoliday(holidayId: string): Promise<void> {
  const safeId = sanitizeId(holidayId);
  try {
    await deleteDoc(doc(db, 'company_holidays', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `company_holidays/${safeId}`);
  }
}

async function deleteCollectionInChunks(collectionName: string): Promise<number> {
  const snap = await getDocs(collection(db, collectionName));
  if (snap.empty) return 0;

  let deleted = 0;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const chunk = snap.docs.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const d of chunk) {
      batch.delete(d.ref);
      deleted += 1;
    }
    await batch.commit();
  }
  return deleted;
}

/**
 * Reset seluruh data uji coba / operasional (absensi, izin/cuti, dan payroll saja) khusus Admin.
 * Database karyawan, kalender libur nasional, dan pengaturan geofence/jam kerja tetap dipertahankan utuh.
 */
export async function resetOperationalDataKeepEmployees(): Promise<{
  attendanceDeleted: number;
  payrollDeleted: number;
  alertsDeleted: number;
  leavesDeleted: number;
}> {
  try {
    const attendanceDeleted = await deleteCollectionInChunks('attendance');
    const payrollDeleted = await deleteCollectionInChunks('payroll');
    const alertsDeleted = await deleteCollectionInChunks('security_alerts');
    const leavesDeleted = await deleteCollectionInChunks('leave_requests');
    return { attendanceDeleted, payrollDeleted, alertsDeleted, leavesDeleted };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'reset_operational_keep_employees');
  }
}

/**
 * Reset seluruh data operasional (absensi, izin/cuti, payroll, alert keamanan, dan daftar karyawan) khusus Admin.
 * Pengaturan lokasi geofence & jam kerja di settings/company tetap dipertahankan.
 */
export async function resetAllCompanyData(): Promise<{
  attendanceDeleted: number;
  payrollDeleted: number;
  employeesDeleted: number;
  alertsDeleted: number;
  leavesDeleted: number;
}> {
  try {
    const attendanceDeleted = await deleteCollectionInChunks('attendance');
    const payrollDeleted = await deleteCollectionInChunks('payroll');
    const employeesDeleted = await deleteCollectionInChunks('employees');
    const alertsDeleted = await deleteCollectionInChunks('security_alerts');
    const leavesDeleted = await deleteCollectionInChunks('leave_requests');
    return {
      attendanceDeleted,
      payrollDeleted,
      employeesDeleted,
      alertsDeleted,
      leavesDeleted,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'reset_all_data');
  }
}


