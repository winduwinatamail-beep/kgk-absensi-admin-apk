import { AttendanceRecord, CompanySettings, GeoCoordinates } from '../types/attendance';
import { haversineDistanceMeters } from './attendanceCalculations';

export interface GpsSample extends GeoCoordinates {
  timestampMs: number;
}

export interface FirewallEvaluation {
  allowed: boolean;
  severity: 'verified' | 'warning' | 'blocked';
  riskScore: number; // 0..100
  reasonCodes: string[];
  reasons: string[];
  summary: string;
  serverOffsetMs: number;
  serverNowMs: number;
  deviceSignature: string;
}

const DEVICE_ID_STORAGE_KEY = 'gkk_firewall_device_id';
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000; // 5 menit selisih maksimal jam HP vs server

function simpleHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

export function getOrCreateDeviceSignature(): string {
  if (typeof window === 'undefined') return 'DEV-SERVER';
  let persisted = '';
  try {
    persisted = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY) || '';
    if (!persisted) {
      const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
      persisted = `${Date.now().toString(36).toUpperCase()}${rand}`;
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, persisted);
    }
  } catch {
    persisted = 'NOPERSIST';
  }

  const nav = window.navigator;
  const scr = window.screen;
  const traits = [
    nav.platform || '',
    String(nav.hardwareConcurrency || 0),
    String(scr?.width || 0),
    String(scr?.height || 0),
    String(Intl.DateTimeFormat().resolvedOptions().timeZone || ''),
  ].join('|');

  return `DEV-${simpleHash(traits)}-${persisted.slice(0, 12)}`.slice(0, 64);
}

/**
 * Mengambil selisih waktu server menggunakan header Date HTTP tanpa memboroskan kuota Firestore.
 * Jika gagal / offline, mengembalikan null agar tidak memblokir saat offline sementara.
 */
export async function fetchServerTimeOffsetMs(): Promise<number | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  try {
    const t0 = Date.now();
    let res = await fetch(`${window.location.origin}/version.json?_t=${t0}`, {
      method: 'HEAD',
      cache: 'no-store',
    });
    if (!res.ok || !res.headers.get('date')) {
      res = await fetch(`${window.location.origin}/?_t=${t0}`, {
        method: 'HEAD',
        cache: 'no-store',
      });
    }
    const t1 = Date.now();
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return null;
    const serverMs = Date.parse(dateHeader);
    if (!Number.isFinite(serverMs)) return null;
    const rttHalf = Math.round((t1 - t0) / 2);
    const localMid = t0 + rttHalf;
    return serverMs - localMid;
  } catch {
    return null;
  }
}

export function toGeoCoordinates(pos: GeolocationPosition): GeoCoordinates {
  const rawAcc = pos.coords.accuracy;
  const normalizedAcc =
    typeof rawAcc === 'number' && Number.isFinite(rawAcc)
      ? rawAcc > 1 && rawAcc < 1.5
        ? 2
        : Math.round(rawAcc)
      : 15;
  return {
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracy: normalizedAcc,
    altitude: pos.coords.altitude,
    altitudeAccuracy: pos.coords.altitudeAccuracy,
    heading: pos.coords.heading,
    speed: pos.coords.speed,
    timestampMs: pos.timestamp || Date.now(),
    source: 'gps',
  };
}

function isNativeFunction(fn: unknown): boolean {
  if (typeof fn !== 'function') return false;
  try {
    const src = Function.prototype.toString.call(fn);
    return src.includes('[native code]');
  } catch {
    return false;
  }
}

function countSignificantDecimals(num: number): number {
  const s = num.toFixed(7).replace(/0+$/, '');
  const dotIdx = s.indexOf('.');
  if (dotIdx === -1) return 0;
  return s.length - dotIdx - 1;
}

export function inspectEnvironmentTampering(): {
  tampered: boolean;
  hardTampered: boolean;
  codes: string[];
  messages: string[];
} {
  const codes: string[] = [];
  const messages: string[] = [];
  let hardTampered = false;

  if (typeof window === 'undefined') {
    return { tampered: false, hardTampered: false, codes, messages };
  }

  const nav = window.navigator as Navigator & { webdriver?: boolean };

  if (nav.webdriver === true) {
    codes.push('AUTOMATION_WEBDRIVER');
    messages.push('Terdeteksi browser otomasi / bot (WebDriver aktif).');
    hardTampered = true;
  }

  if (nav.geolocation) {
    const getPosOk = isNativeFunction(nav.geolocation.getCurrentPosition);
    const watchPosOk = isNativeFunction(nav.geolocation.watchPosition);
    const protoOk =
      typeof Geolocation !== 'undefined' &&
      Geolocation.prototype &&
      isNativeFunction(Geolocation.prototype.getCurrentPosition);

    if (!getPosOk || !watchPosOk || !protoOk) {
      codes.push('GEOLOCATION_API_HOOKED');
      messages.push(
        'API Lokasi browser dimodifikasi (WebView / ekstensi). Disarankan buka langsung lewat Chrome/Safari.'
      );
    }
  }

  return {
    tampered: codes.length > 0,
    hardTampered,
    codes,
    messages,
  };
}

export function evaluateGpsFirewall(params: {
  coords: GeoCoordinates;
  history: GpsSample[];
  todayOpenRecord: AttendanceRecord | null;
  distanceMeters: number;
  settings: CompanySettings;
  serverOffsetMs: number | null;
  isTrustedEvent?: boolean;
  nativeIsMock?: boolean;
}): FirewallEvaluation {
  const {
    coords,
    history,
    todayOpenRecord,
    distanceMeters,
    settings,
    serverOffsetMs,
    isTrustedEvent = true,
    nativeIsMock = false,
  } = params;

  const deviceSignature = getOrCreateDeviceSignature();
  const offset = serverOffsetMs ?? 0;
  const serverNowMs = Date.now() + offset;

  const firewallActive = settings.firewallEnabled !== false;
  const maxAccuracy = settings.firewallMaxAccuracyMeters || 150;
  const blockMockSignals = settings.firewallBlockMockSignals !== false;
  const blockTeleport = settings.firewallBlockTeleport !== false;
  const blockTimeTamper = settings.firewallBlockTimeTamper !== false;

  const reasonCodes: string[] = [];
  const reasons: string[] = [];
  let riskScore = 0;
  let hardBlock = false;

  // 0. Validasi Fake GPS bawaan Android Native (aktif saat memakai APK Kotlin)
  if (nativeIsMock || coords.source === 'simulated') {
    reasonCodes.push('NATIVE_MOCK_LOCATION_DETECTED');
    reasons.push(
      'Terdeteksi Fake GPS / Mock Location langsung oleh sistem Android. Matikan aplikasi lokasi palsu lalu coba lagi.'
    );
    riskScore = 100;
    if (firewallActive && blockMockSignals) hardBlock = true;
  }

  // 1. Validasi event klik asli (anti auto-clicker / console script)
  if (!isTrustedEvent) {
    reasonCodes.push('UNTRUSTED_SCRIPT_ACTION');
    reasons.push('Aksi absen dipicu oleh skrip otomatis, bukan sentuhan pengguna.');
    riskScore += 80;
    if (firewallActive && blockMockSignals) hardBlock = true;
  }

  // 2. Validasi integritas API browser & WebDriver
  const envCheck = inspectEnvironmentTampering();
  if (envCheck.tampered) {
    reasonCodes.push(...envCheck.codes);
    reasons.push(...envCheck.messages);
    riskScore += envCheck.hardTampered ? 90 : 35;
    if (firewallActive && blockMockSignals && envCheck.hardTampered) hardBlock = true;
  }

  // 3. Validasi manipulasi jam perangkat terhadap waktu server
  if (serverOffsetMs !== null && Math.abs(serverOffsetMs) > MAX_CLOCK_SKEW_MS) {
    const diffMins = Math.round(Math.abs(serverOffsetMs) / 60000);
    reasonCodes.push('CLOCK_TAMPER_SKEW');
    reasons.push(
      `Jam perangkat berbeda ${diffMins} menit dari waktu server resmi. Aktifkan sinkronisasi waktu otomatis di HP/PC.`
    );
    riskScore += 75;
    if (firewallActive && blockTimeTamper) hardBlock = true;
  }

  // 4. Validasi koordinat tidak valid / Null Island (0, 0)
  if (
    !Number.isFinite(coords.lat) ||
    !Number.isFinite(coords.lng) ||
    (Math.abs(coords.lat) < 0.0001 && Math.abs(coords.lng) < 0.0001)
  ) {
    reasonCodes.push('INVALID_COORDS');
    reasons.push('Koordinat GPS tidak valid (0, 0).');
    riskScore += 90;
    if (firewallActive) hardBlock = true;
  }

  // 5. Deteksi akurasi GPS tidak valid (<= 0 m) atau terlalu sempurna (<= 1 m)
  if (!Number.isFinite(coords.accuracy) || coords.accuracy <= 0) {
    reasonCodes.push('MOCK_ACCURACY_TOO_PERFECT');
    reasons.push(
      `Akurasi GPS tidak valid (±${coords.accuracy} m). Indikasi kuat Fake GPS / Mock Location.`
    );
    riskScore += 85;
    if (firewallActive && blockMockSignals) hardBlock = true;
  } else if (coords.accuracy <= 1) {
    reasonCodes.push('MOCK_ACCURACY_TOO_PERFECT');
    reasons.push(
      `Akurasi GPS sangat tinggi (±${coords.accuracy} m). Ditandai untuk verifikasi HRD.`
    );
    riskScore += 35;
  }

  // 6. Deteksi akurasi terlalu buruk / lokasi IP VPN
  if (coords.accuracy > maxAccuracy) {
    reasonCodes.push('ACCURACY_EXCEEDS_LIMIT');
    reasons.push(
      `Akurasi GPS terlalu lemah (±${coords.accuracy} m, batas maksimal ${maxAccuracy} m). Matikan VPN/hemat baterai lalu tunggu sinyal GPS mengunci.`
    );
    riskScore += 60;
    if (firewallActive) hardBlock = true;
  }

  // 7. Deteksi koordinat terpotong / pola sintetis (peringatan, bukan blokir keras agar HP indoor tetap bisa absen)
  const latDec = countSignificantDecimals(coords.lat);
  const lngDec = countSignificantDecimals(coords.lng);
  if (latDec <= 4 && lngDec <= 4) {
    reasonCodes.push('LOW_DECIMAL_PRECISION');
    reasons.push('Presisi desimal koordinat rendah (perlu verifikasi).');
    riskScore += 25;
  }

  if (
    coords.altitude === 0 &&
    coords.speed === 0 &&
    coords.heading === 0 &&
    coords.accuracy <= 5
  ) {
    reasonCodes.push('SYNTHETIC_ZERO_TELEMETRY');
    reasons.push(
      'Telemetri sensor GPS statis (altitude/speed/heading 0). Ditandai untuk verifikasi HRD.'
    );
    riskScore += 25;
  }

  // 8. Deteksi Teleportasi / Lonjakan Koordinat Ekstrem antar sampel GPS yang sama-sama akurat
  const nowTs = coords.timestampMs || Date.now();
  const recentSamples = history.slice(-10);
  for (const prev of recentSamples) {
    const dtSec = Math.max(1, (nowTs - prev.timestampMs) / 1000);
    if (dtSec > 300) continue; // Abaikan sampel lebih dari 5 menit lalu
    // Abaikan perpindahan dari sinyal kasar BTS/Wi-Fi (> 100 m) ke GPS asli agar tidak false-positive
    if (prev.accuracy > 100 || coords.accuracy > 100) continue;
    const jumpMeters = haversineDistanceMeters(prev.lat, prev.lng, coords.lat, coords.lng);
    const speedMps = jumpMeters / dtSec;
    const speedKmh = Math.round(speedMps * 3.6);

    const bothGoodAccuracy = prev.accuracy <= 35 && coords.accuracy <= 35;
    const isExtremeJump = jumpMeters >= 1500 && speedKmh > 120;
    const isSuspiciousJump = bothGoodAccuracy && jumpMeters >= 500 && speedKmh > 120;

    if (isExtremeJump || isSuspiciousJump) {
      reasonCodes.push('TELEPORTATION_DETECTED');
      reasons.push(
        `Perpindahan lokasi ekstrem terdeteksi: melompat ${jumpMeters.toLocaleString('id-ID')} m dalam ${Math.round(dtSec)} detik (${speedKmh.toLocaleString('id-ID')} km/jam).`
      );
      riskScore += 90;
      if (firewallActive && blockTeleport) hardBlock = true;
      break;
    }
  }

  // 9. Cek teleportasi terhadap posisi Clock-In hari ini (saat akan Clock-Out)
  if (todayOpenRecord && todayOpenRecord.clockInLat && todayOpenRecord.clockInLng) {
    const dtSec = Math.max(1, (serverNowMs - todayOpenRecord.clockInTimestampMs) / 1000);
    if (dtSec <= 1800) {
      const jumpMeters = haversineDistanceMeters(
        todayOpenRecord.clockInLat,
        todayOpenRecord.clockInLng,
        coords.lat,
        coords.lng
      );
      const speedKmh = Math.round((jumpMeters / dtSec) * 3.6);
      if (jumpMeters >= 2000 && speedKmh > 140) {
        reasonCodes.push('CLOCK_OUT_TELEPORT');
        reasons.push(
          `Jarak lokasi Clock-Out melompat ${(jumpMeters / 1000).toFixed(1)} km dari posisi Clock-In dalam ${Math.round(dtSec / 60)} menit (${speedKmh} km/jam).`
        );
        riskScore += 80;
        if (firewallActive && blockTeleport) hardBlock = true;
      }
    }
  }

  // 10. Deteksi jarak mencurigakan saat sudah terjadi jitter konstan 0.0000000 dengan akurasi sangat kecil
  if (recentSamples.length >= 2) {
    const lastTwo = recentSamples.slice(-2);
    const allIdenticalZeroDrift = lastTwo.every(
      (s) =>
        s.lat === coords.lat &&
        s.lng === coords.lng &&
        s.accuracy === coords.accuracy &&
        s.accuracy <= 5 &&
        s.altitude === 0
    );
    if (allIdenticalZeroDrift && !reasonCodes.includes('SYNTHETIC_ZERO_TELEMETRY')) {
      reasonCodes.push('STATIC_MOCK_FREEZE');
      reasons.push('Koordinat dan sensor GPS terkunci statis identik (indikasi Mock GPS).');
      riskScore += 45;
    }
  }

  // Pastikan jarak tercatat valid
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    reasonCodes.push('INVALID_DISTANCE');
    reasons.push('Perhitungan jarak ke kantor tidak valid.');
    riskScore += 50;
    if (firewallActive) hardBlock = true;
  }

  const clampedRisk = Math.min(100, riskScore);
  const severity: FirewallEvaluation['severity'] = hardBlock
    ? 'blocked'
    : clampedRisk >= 30
      ? 'warning'
      : 'verified';

  const summary =
    reasons.length > 0
      ? reasons.join(' ')
      : `Terverifikasi aman (akurasi ±${coords.accuracy} m, waktu tersinkron server).`;

  return {
    allowed: !hardBlock,
    severity,
    riskScore: clampedRisk,
    reasonCodes: Array.from(new Set(reasonCodes)),
    reasons,
    summary: summary.slice(0, 480),
    serverOffsetMs: offset,
    serverNowMs,
    deviceSignature,
  };
}

/**
 * Meminta pembacaan GPS on-demand dari jembatan Android Native (jika berjalan di APK Kotlin)
 * sekaligus memeriksa flag asli `Location.isMock` / `isFromMockProvider`.
 */
export function probeNativeAndroidGps(timeoutMs = 10000): Promise<GeoCoordinates | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const win = window as typeof window & {
    KGKAdminBridge?: {
      requestNativeLocation?: () => void;
    };
    __onKGKNativeLocation?: (jsonStr: string) => void;
  };
  if (!win.KGKAdminBridge?.requestNativeLocation) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let done = false;
    const prevHandler = win.__onKGKNativeLocation;
    const finish = (val: GeoCoordinates | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      win.__onKGKNativeLocation = prevHandler;
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    win.__onKGKNativeLocation = (jsonStr: string) => {
      try {
        const data = JSON.parse(jsonStr) as {
          ok?: boolean;
          lat?: number;
          lng?: number;
          accuracy?: number;
          altitude?: number | null;
          speed?: number | null;
          heading?: number | null;
          timestampMs?: number;
          isMock?: boolean;
        };
        if (
          data?.ok &&
          typeof data.lat === 'number' &&
          Number.isFinite(data.lat) &&
          typeof data.lng === 'number' &&
          Number.isFinite(data.lng)
        ) {
          finish({
            lat: data.lat,
            lng: data.lng,
            accuracy: Math.max(0, Math.round(Number(data.accuracy) || 0)),
            altitude: typeof data.altitude === 'number' ? data.altitude : null,
            speed: typeof data.speed === 'number' ? data.speed : null,
            heading: typeof data.heading === 'number' ? data.heading : null,
            timestampMs: typeof data.timestampMs === 'number' ? data.timestampMs : Date.now(),
            source: data.isMock ? 'simulated' : 'gps',
          });
          return;
        }
      } catch {
        // Fallback ke GPS browser
      }
      finish(null);
    };

    try {
      win.KGKAdminBridge?.requestNativeLocation?.();
    } catch {
      finish(null);
    }
  });
}

/**
 * Mengambil pembacaan GPS segar (maximumAge: 0) sesaat sebelum absensi dikirim
 * untuk mencegah penggunaan lokasi cache / fake GPS yang baru saja diaktifkan.
 */
export function probeFreshGps(): Promise<GeoCoordinates> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS tidak didukung di browser ini.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(toGeoCoordinates(pos)),
      (err) => {
        if (err.code === 1) {
          reject(new Error('Izin lokasi GPS ditolak oleh pengguna.'));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve(toGeoCoordinates(pos)),
          () => reject(new Error('Gagal memverifikasi sinyal GPS langsung.')),
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 }
        );
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 5000 }
    );
  });
}

