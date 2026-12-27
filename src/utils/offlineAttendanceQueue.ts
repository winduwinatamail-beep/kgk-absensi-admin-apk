import { AttendanceRecord, CompanySettings } from '../types/attendance';
import { isCoordinateOnlyAddress, resolveAddressFromCoords } from './geoTagging';

const OFFLINE_QUEUE_KEY = 'gkk_offline_attendance_queue_v1';
const CACHED_SETTINGS_KEY = 'gkk_cached_company_settings_v1';

export type OfflineClockOutPayload = {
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
  clientRecordedAtMs: number;
};

export type OfflineAttendanceQueueItem =
  | {
      queueId: string;
      kind: 'clock_in';
      docId: string;
      employeeUid: string;
      queuedAtMs: number;
      payload: Omit<AttendanceRecord, 'id' | 'createdAt' | 'updatedAt'>;
      attempts: number;
      lastError?: string;
    }
  | {
      queueId: string;
      kind: 'clock_out';
      docId: string;
      employeeUid: string;
      queuedAtMs: number;
      payload: OfflineClockOutPayload;
      attempts: number;
      lastError?: string;
    };

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /network|offline|unavailable|failed to fetch|timeout|deadline|client is offline|err_internet_disconnected/i.test(
    msg
  );
}

export function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /permission[-_\s]?denied|insufficient permissions/i.test(msg);
}

export function saveCachedCompanySettings(settings: CompanySettings): void {
  if (typeof window === 'undefined') return;
  try {
    const safeSnapshot: CompanySettings = {
      ...settings,
      updatedAt: undefined,
    };
    window.localStorage.setItem(CACHED_SETTINGS_KEY, JSON.stringify(safeSnapshot));
  } catch {
    // Abaikan jika storage penuh / mode privat ketat
  }
}

export function loadCachedCompanySettings(): CompanySettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHED_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CompanySettings;
    if (
      typeof parsed?.officeLat === 'number' &&
      typeof parsed?.officeLng === 'number' &&
      typeof parsed?.geofenceRadiusMeters === 'number'
    ) {
      return parsed;
    }
  } catch {
    // Abaikan JSON rusak
  }
  return null;
}

export function readOfflineQueue(employeeUid?: string): OfflineAttendanceQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is OfflineAttendanceQueueItem =>
        item &&
        typeof item.queueId === 'string' &&
        typeof item.docId === 'string' &&
        (item.kind === 'clock_in' || item.kind === 'clock_out') &&
        item.payload &&
        typeof item.queuedAtMs === 'number'
    );
    return employeeUid ? valid.filter((i) => i.employeeUid === employeeUid) : valid;
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: OfflineAttendanceQueueItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('gkk-offline-queue-changed'));
  } catch {
    // Abaikan jika storage penuh
  }
}

export function enqueueOfflineClockIn(params: {
  docId: string;
  employeeUid: string;
  payload: Omit<AttendanceRecord, 'id' | 'createdAt' | 'updatedAt'>;
}): OfflineAttendanceQueueItem {
  const all = readOfflineQueue();
  const filtered = all.filter((item) => !(item.kind === 'clock_in' && item.docId === params.docId));
  const newItem: OfflineAttendanceQueueItem = {
    queueId: `q_in_${params.docId}`,
    kind: 'clock_in',
    docId: params.docId,
    employeeUid: params.employeeUid,
    queuedAtMs: Date.now(),
    payload: {
      ...params.payload,
      syncStatus: 'offline_synced',
      clientRecordedAtMs: params.payload.clientRecordedAtMs || params.payload.clockInTimestampMs,
    },
    attempts: 0,
  };
  writeOfflineQueue([...filtered, newItem]);
  return newItem;
}

export function enqueueOfflineClockOut(params: {
  docId: string;
  employeeUid: string;
  payload: OfflineClockOutPayload;
}): OfflineAttendanceQueueItem {
  const all = readOfflineQueue();
  const filtered = all.filter((item) => !(item.kind === 'clock_out' && item.docId === params.docId));
  const newItem: OfflineAttendanceQueueItem = {
    queueId: `q_out_${params.docId}`,
    kind: 'clock_out',
    docId: params.docId,
    employeeUid: params.employeeUid,
    queuedAtMs: Date.now(),
    payload: params.payload,
    attempts: 0,
  };
  writeOfflineQueue([...filtered, newItem]);
  return newItem;
}

export function removeOfflineQueueItem(queueId: string): void {
  const all = readOfflineQueue();
  writeOfflineQueue(all.filter((item) => item.queueId !== queueId));
}

export interface SyncQueueCallbacks {
  uploadClockIn: (
    docId: string,
    payload: Omit<AttendanceRecord, 'id' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  uploadClockOut: (
    docId: string,
    payload: OfflineClockOutPayload & { syncStatus: 'offline_synced'; syncedAtMs: number }
  ) => Promise<void>;
}

let activeSyncPromise: Promise<{ synced: number; failed: number; remaining: number }> | null = null;

/**
 * Mengirim seluruh antrean absen offline secara berurutan (Clock-In dulu baru Clock-Out)
 * dan melengkapi alamat geo-tagging otomatis saat sinyal sudah tersedia.
 */
export async function syncOfflineAttendanceQueue(
  employeeUid: string,
  callbacks: SyncQueueCallbacks
): Promise<{ synced: number; failed: number; remaining: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const remaining = readOfflineQueue(employeeUid).length;
    return { synced: 0, failed: 0, remaining };
  }
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const allItems = readOfflineQueue();
    const myItems = allItems
      .filter((item) => item.employeeUid === employeeUid)
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'clock_in' ? -1 : 1;
        return a.queuedAtMs - b.queuedAtMs;
      });

    if (myItems.length === 0) {
      return { synced: 0, failed: 0, remaining: 0 };
    }

    const otherItems = allItems.filter((item) => item.employeeUid !== employeeUid);
    const keepItems: OfflineAttendanceQueueItem[] = [...otherItems];
    let synced = 0;
    let failed = 0;
    const failedClockInIds = new Set<string>();

    for (const item of myItems) {
      // Tunda Clock-Out jika Clock-In induknya belum berhasil tersinkron
      if (item.kind === 'clock_out' && failedClockInIds.has(item.docId)) {
        keepItems.push(item);
        continue;
      }

      try {
        const syncedAtMs = Date.now();
        if (item.kind === 'clock_in') {
          let address = item.payload.clockInAddress || '';
          if (isCoordinateOnlyAddress(address)) {
            address = await resolveAddressFromCoords(
              item.payload.clockInLat,
              item.payload.clockInLng
            );
          }
          await callbacks.uploadClockIn(item.docId, {
            ...item.payload,
            clockInAddress: address.slice(0, 300),
            syncStatus: 'offline_synced',
            clientRecordedAtMs: item.payload.clientRecordedAtMs || item.payload.clockInTimestampMs,
            syncedAtMs,
          });
          synced += 1;
        } else {
          let address = item.payload.clockOutAddress || '';
          if (isCoordinateOnlyAddress(address)) {
            address = await resolveAddressFromCoords(
              item.payload.clockOutLat,
              item.payload.clockOutLng
            );
          }
          await callbacks.uploadClockOut(item.docId, {
            ...item.payload,
            clockOutAddress: address.slice(0, 300),
            syncStatus: 'offline_synced',
            syncedAtMs,
          });
          synced += 1;
        }
      } catch (err) {
        failed += 1;
        if (item.kind === 'clock_in') {
          failedClockInIds.add(item.docId);
        }
        const errText = err instanceof Error ? err.message : 'Gagal sinkronisasi.';
        keepItems.push({
          ...item,
          attempts: (item.attempts || 0) + 1,
          lastError: isPermissionDeniedError(err)
            ? 'Ditolak aturan server (periksa status akun, radius kantor, atau akurasi GPS).'
            : errText.slice(0, 200),
        });
      }
    }

    writeOfflineQueue(keepItems);
    const remaining = keepItems.filter((i) => i.employeeUid === employeeUid).length;
    return { synced, failed, remaining };
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

/**
 * Menghasilkan record virtual sementara untuk UI karyawan agar setelah Clock-In offline
 * tombol otomatis berubah menjadi Clock-Out dan riwayat langsung menampilkan data offline.
 */
export function buildLocalPreviewRecords(
  items: OfflineAttendanceQueueItem[]
): AttendanceRecord[] {
  const clockIns = new Map<string, AttendanceRecord>();
  const sorted = [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'clock_in' ? -1 : 1;
    return a.queuedAtMs - b.queuedAtMs;
  });

  for (const item of sorted) {
    if (item.kind === 'clock_in') {
      clockIns.set(item.docId, {
        ...item.payload,
        id: item.docId,
        syncStatus: 'offline_synced',
        clientRecordedAtMs: item.payload.clientRecordedAtMs || item.payload.clockInTimestampMs,
      });
    } else if (clockIns.has(item.docId)) {
      const existing = clockIns.get(item.docId)!;
      clockIns.set(item.docId, {
        ...existing,
        clockOutTime: item.payload.clockOutTime,
        clockOutTimestampMs: item.payload.clockOutTimestampMs,
        clockOutLat: item.payload.clockOutLat,
        clockOutLng: item.payload.clockOutLng,
        clockOutDistanceMeters: item.payload.clockOutDistanceMeters,
        clockOutAddress: item.payload.clockOutAddress,
        earlyLeaveMinutes: item.payload.earlyLeaveMinutes,
        workDurationMinutes: item.payload.workDurationMinutes,
        overtimeMinutes: item.payload.overtimeMinutes,
      });
    }
  }

  return Array.from(clockIns.values());
}
