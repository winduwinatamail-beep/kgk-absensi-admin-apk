/**
 * Utilitas geo-tagging untuk mengonversi koordinat GPS menjadi alamat terbaca
 * menggunakan Google Maps Geocoder (jika aktif) dengan fallback koordinat aman.
 */

export function formatCoordsFallback(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '-';
  return `Koordinat ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return '';
  const safeLat = encodeURIComponent(lat.toFixed(6));
  const safeLng = encodeURIComponent(lng.toFixed(6));
  return `https://www.google.com/maps?q=${safeLat},${safeLng}`;
}

export function isCoordinateOnlyAddress(address?: string): boolean {
  if (!address || !address.trim()) return true;
  return /^Koordinat\s+-?\d+\.\d+,\s*-?\d+\.\d+$/i.test(address.trim());
}

/**
 * Mengubah lat/lng menjadi alamat jalan yang mudah dibaca.
 * Tidak pernah melempar error — saat offline atau kuota habis otomatis fallback ke koordinat.
 */
export async function resolveAddressFromCoords(
  lat: number,
  lng: number,
  timeoutMs = 5500
): Promise<string> {
  const fallback = formatCoordsFallback(lat, lng);
  if (
    typeof window === 'undefined' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  ) {
    return fallback;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return fallback;
  }

  // Prioritas 1: Google Maps JavaScript Geocoder (menggunakan API key yang sudah dimuat)
  const gmaps = (window as typeof window & { google?: typeof google }).google;
  if (gmaps?.maps?.Geocoder) {
    const fromGoogle = await new Promise<string | null>((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, timeoutMs);

      try {
        const geocoder = new gmaps.maps.Geocoder();
        geocoder.geocode(
          { location: { lat, lng }, language: 'id' },
          (results, status) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            if (status === 'OK' && results && results.length > 0 && results[0].formatted_address) {
              resolve(results[0].formatted_address.slice(0, 300));
            } else {
              resolve(null);
            }
          }
        );
      } catch {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      }
    });

    if (fromGoogle) return fromGoogle;
  }

  // Prioritas 2: OpenStreetMap Nominatim (fallback ringan saat Geocoder belum siap)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(6)
    )}&lon=${encodeURIComponent(lng.toFixed(6))}&accept-language=id`;
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { display_name?: string };
      if (data?.display_name && typeof data.display_name === 'string') {
        return data.display_name.slice(0, 300);
      }
    }
  } catch {
    // Tetap aman dengan fallback koordinat
  }

  return fallback;
}

/**
 * Menghitung selisih waktu antara jam offline HP saat absen dan waktu sinkron server.
 * Digunakan sebagai tanda verifikasi bagi HRD.
 */
export function getOfflineSyncDelayMinutes(
  clientRecordedAtMs?: number,
  syncedAtMs?: number
): number {
  if (!clientRecordedAtMs || !syncedAtMs) return 0;
  return Math.max(0, Math.round((syncedAtMs - clientRecordedAtMs) / 60000));
}
