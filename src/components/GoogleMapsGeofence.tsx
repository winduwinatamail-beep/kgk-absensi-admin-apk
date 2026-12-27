import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  InfoWindow,
  Map as GoogleMapView,
  MapMouseEvent,
  Pin,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Crosshair,
  Lock,
  MapPin,
  Maximize2,
  MoveHorizontal,
  Search,
} from 'lucide-react';
import { AttendanceRecord, CompanySettings, GeoCoordinates } from '../types/attendance';
import { getEffectiveLateMinutes, haversineDistanceMeters } from '../utils/attendanceCalculations';

const EARTH_RADIUS_M = 6371000;
const MIN_RADIUS_M = 30;
const MAX_RADIUS_M = 5000;

function clampRadius(radius: number): number {
  return Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, Math.round(radius / 5) * 5));
}

function destinationPoint(
  lat: number,
  lng: number,
  distanceMeters: number,
  bearingRad: number
): { lat: number; lng: number } {
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;
  const angDist = distanceMeters / EARTH_RADIUS_M;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angDist) +
      Math.cos(lat1) * Math.sin(angDist) * Math.cos(bearingRad)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(angDist) * Math.cos(lat1),
      Math.cos(angDist) - Math.sin(lat1) * Math.sin(lat2)
    );

  return {
    lat: (lat2 * 180) / Math.PI,
    lng: (lng2 * 180) / Math.PI,
  };
}

function computeBearingRad(
  lat1Deg: number,
  lng1Deg: number,
  lat2Deg: number,
  lng2Deg: number
): number {
  const lat1 = (lat1Deg * Math.PI) / 180;
  const lat2 = (lat2Deg * Math.PI) / 180;
  const dLng = ((lng2Deg - lng1Deg) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.atan2(y, x);
}

interface GeofenceCircleProps {
  center: { lat: number; lng: number };
  radiusMeters: number;
  strokeColor?: string;
  fillColor?: string;
  fillOpacity?: number;
  strokeOpacity?: number;
  strokeWeight?: number;
  showRadiusLineTo?: { lat: number; lng: number } | null;
  lineColor?: string;
}

const GeofenceCircleOverlay: React.FC<GeofenceCircleProps> = ({
  center,
  radiusMeters,
  strokeColor = '#059669',
  fillColor = '#10b981',
  fillOpacity = 0.16,
  strokeOpacity = 0.92,
  strokeWeight = 2,
  showRadiusLineTo = null,
  lineColor = '#0f766e',
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const circleRef = useRef<google.maps.Circle | null>(null);
  const lineRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map || !mapsLib) return;
    if (!circleRef.current) {
      circleRef.current = new mapsLib.Circle({
        map,
        center,
        radius: radiusMeters,
        strokeColor,
        strokeOpacity,
        strokeWeight,
        fillColor,
        fillOpacity,
        clickable: false,
      });
    } else {
      circleRef.current.setCenter(center);
      circleRef.current.setRadius(radiusMeters);
      circleRef.current.setOptions({
        strokeColor,
        strokeOpacity,
        fillColor,
        fillOpacity,
        strokeWeight,
      });
    }
  }, [map, mapsLib, center, radiusMeters, strokeColor, strokeOpacity, fillColor, fillOpacity, strokeWeight]);

  useEffect(() => {
    if (!map || !mapsLib) return;
    if (showRadiusLineTo) {
      if (!lineRef.current) {
        lineRef.current = new mapsLib.Polyline({
          map,
          path: [center, showRadiusLineTo],
          strokeColor: lineColor,
          strokeOpacity: 0,
          icons: [
            {
              icon: {
                path: 'M 0,-1 0,1',
                strokeOpacity: 0.85,
                scale: 3,
              },
              offset: '0',
              repeat: '12px',
            },
          ],
          clickable: false,
        });
      } else {
        lineRef.current.setPath([center, showRadiusLineTo]);
        lineRef.current.setOptions({ strokeColor: lineColor });
        lineRef.current.setMap(map);
      }
    } else if (lineRef.current) {
      lineRef.current.setMap(null);
    }
  }, [map, mapsLib, center, showRadiusLineTo, lineColor]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      if (lineRef.current) {
        lineRef.current.setMap(null);
        lineRef.current = null;
      }
    };
  }, []);

  return null;
};

const MapLoadingGuard: React.FC<{ children: React.ReactNode; heightClass?: string }> = ({
  children,
  heightClass = 'h-[360px]',
}) => {
  const status = useApiLoadingStatus();

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div
        className={`${heightClass} w-full rounded-xl border border-amber-200 bg-amber-50 flex flex-col items-center justify-center p-6 text-center`}
      >
        <MapPin className="w-7 h-7 text-amber-600 mb-2" />
        <p className="text-sm font-semibold text-amber-950">
          Peta Google Maps tidak dapat dimuat
        </p>
        <p className="mt-1 text-xs text-amber-800 max-w-md">
          Periksa konfigurasi VITE_GOOGLE_MAPS_API_KEY atau kuota Google Maps Platform. Perhitungan koordinat GPS &amp; jarak geofence tetap berjalan normal.
        </p>
      </div>
    );
  }

  return <>{children}</>;
};

/* ============================================================================
 * 1. ADMIN OFFICE LOCATION PICKER MAP (Mode Kunci Titik & Geser Radius + Mode Pindah Titik)
 * ============================================================================ */
type PickerMode = 'radius' | 'pan' | 'tap';

interface OfficeLocationPickerMapProps {
  lat: number;
  lng: number;
  radiusMeters: number;
  officeName: string;
  onSelectLocation: (lat: number, lng: number, address?: string) => void;
  onChangeRadius?: (radiusMeters: number) => void;
}

export const OfficeLocationPickerMap: React.FC<OfficeLocationPickerMapProps> = ({
  lat,
  lng,
  radiusMeters,
  officeName,
  onSelectLocation,
  onChangeRadius,
}) => {
  const placesLib = useMapsLibrary('places');
  const map = useMap('office-picker-map');

  // Default ke 'radius' agar menyentuh/menggeser peta TIDAK merusak koordinat kantor saat hanya memperluas zona Geofence
  const [pickMode, setPickMode] = useState<PickerMode>('radius');
  const [liveCenter, setLiveCenter] = useState<{ lat: number; lng: number }>({ lat, lng });
  const [handleBearingRad, setHandleBearingRad] = useState<number>(Math.PI / 2); // Timur (90°)
  const [draggingHandle, setDraggingHandle] = useState<boolean>(false);
  const [frozenHandlePos, setFrozenHandlePos] = useState<{ lat: number; lng: number } | null>(
    null
  );

  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const internalUpdateRef = useRef(false);

  // Sinkronkan kamera peta hanya saat koordinat berubah dari luar interaksi geser/ketuk peta
  useEffect(() => {
    setLiveCenter({ lat, lng });
    if (internalUpdateRef.current) {
      internalUpdateRef.current = false;
      return;
    }
    if (map) {
      map.panTo({ lat, lng });
    }
  }, [lat, lng, map]);

  useEffect(() => {
    if (!placesLib || !searchInput.trim()) {
      setSuggestions([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        setIsSearching(true);
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: searchInput,
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['id'],
        });
        setSuggestions(res.suggestions || []);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 280);

    return () => window.clearTimeout(timer);
  }, [placesLib, searchInput]);

  const commitFromMap = useCallback(
    (nextLat: number, nextLng: number) => {
      const roundedLat = Number(nextLat.toFixed(6));
      const roundedLng = Number(nextLng.toFixed(6));
      if (
        Math.abs(roundedLat - lat) < 0.000001 &&
        Math.abs(roundedLng - lng) < 0.000001
      ) {
        return;
      }
      internalUpdateRef.current = true;
      setLiveCenter({ lat: roundedLat, lng: roundedLng });
      onSelectLocation(roundedLat, roundedLng);
    },
    [lat, lng, onSelectLocation]
  );

  const handleSuggestionPick = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['location', 'formattedAddress', 'displayName'],
        });
        const loc = place.location;
        if (loc) {
          const nextLat = Number(loc.lat().toFixed(6));
          const nextLng = Number(loc.lng().toFixed(6));
          internalUpdateRef.current = false;
          onSelectLocation(
            nextLat,
            nextLng,
            place.formattedAddress || place.displayName || undefined
          );
          if (map) {
            map.panTo({ lat: nextLat, lng: nextLng });
            map.setZoom(17);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      } finally {
        sessionTokenRef.current = null;
        setSuggestions([]);
        setSearchInput('');
      }
    },
    [map, onSelectLocation]
  );

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      setGeoMessage('Browser tidak mendukung geolokasi.');
      return;
    }
    setGeoMessage('Mendeteksi koordinat GPS saat ini...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        internalUpdateRef.current = false;
        onSelectLocation(nextLat, nextLng);
        if (map) {
          map.panTo({ lat: nextLat, lng: nextLng });
          map.setZoom(17);
        }
        setGeoMessage(null);
      },
      () => {
        setGeoMessage('Gagal mengambil GPS. Pastikan izin lokasi aktif.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleFitCircle = useCallback(() => {
    if (!map) return;
    const north = destinationPoint(lat, lng, radiusMeters * 1.35, 0);
    const south = destinationPoint(lat, lng, radiusMeters * 1.35, Math.PI);
    const east = destinationPoint(lat, lng, radiusMeters * 1.35, Math.PI / 2);
    const west = destinationPoint(lat, lng, radiusMeters * 1.35, (3 * Math.PI) / 2);
    map.fitBounds({
      north: north.lat,
      south: south.lat,
      east: east.lng,
      west: west.lng,
    });
  }, [lat, lng, map, radiusMeters]);

  const handleMapClick = (ev: MapMouseEvent) => {
    if (!ev.detail.latLng) return;
    // Mode Atur Radius mengunci titik kantor sepenuhnya: klik peta tidak menggeser pusat
    if (pickMode === 'radius') return;
    if (pickMode === 'tap') {
      commitFromMap(ev.detail.latLng.lat, ev.detail.latLng.lng);
    } else if (map) {
      map.panTo({ lat: ev.detail.latLng.lat, lng: ev.detail.latLng.lng });
      commitFromMap(ev.detail.latLng.lat, ev.detail.latLng.lng);
    }
  };

  const perimeterHandlePos = useMemo(
    () => destinationPoint(lat, lng, radiusMeters, handleBearingRad),
    [handleBearingRad, lat, lng, radiusMeters]
  );

  const displayedHandlePos =
    draggingHandle && frozenHandlePos ? frozenHandlePos : perimeterHandlePos;

  const activeCircleCenter = pickMode === 'pan' ? liveCenter : { lat, lng };

  const quickRadii = [50, 100, 150, 300, 500, 1000, 2000];

  return (
    <div className="space-y-3">
      {/* Pencarian Alamat & Aksi Lokasi */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Cari alamat atau nama gedung kantor di Google Maps..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-600"
          />
          {suggestions.length > 0 && (
            <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100">
              {suggestions.map((s, idx) => (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => void handleSuggestionPick(s)}
                    className="w-full text-left px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    {s.placePrediction?.text.text}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {isSearching && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
              Mencari...
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:flex gap-2 shrink-0">
          <button
            type="button"
            onClick={handleUseCurrentGps}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Crosshair className="w-4 h-4 text-cyan-600" />
            Lokasi Saya
          </button>
          <button
            type="button"
            onClick={handleFitCircle}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Maximize2 className="w-4 h-4 text-emerald-600" />
            Pas-kan Lingkaran
          </button>
        </div>
      </div>

      {/* Pilihan Mode Peta: Pisahkan Atur Radius (Titik Terkunci) vs Pindah Titik Kantor */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <span className="text-xs font-medium text-slate-700 px-1 flex items-center gap-1.5">
            {pickMode === 'radius' ? (
              <>
                <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Mode Editor Peta (Titik Kantor Terkunci):</span>
              </>
            ) : (
              <>
                <MapPin className="w-3.5 h-3.5 text-cyan-600 shrink-0" />
                <span>Mode Editor Peta (Pindah Titik Kantor):</span>
              </>
            )}
          </span>

          <div className="grid grid-cols-3 sm:inline-flex gap-1.5 p-1 bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setPickMode('radius');
                if (map) map.panTo({ lat, lng });
              }}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap text-center ${
                pickMode === 'radius'
                  ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span className="sm:hidden">Geser Radius</span>
              <span className="hidden sm:inline">Atur Radius (Kunci Titik)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPickMode('pan');
                if (map) map.panTo({ lat, lng });
              }}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap text-center ${
                pickMode === 'pan'
                  ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span className="sm:hidden">Geser Peta</span>
              <span className="hidden sm:inline">Pindah Titik: Geser Peta</span>
            </button>
            <button
              type="button"
              onClick={() => setPickMode('tap')}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap text-center ${
                pickMode === 'tap'
                  ? 'bg-gradient-to-r from-slate-900 via-indigo-900 to-cyan-800 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span className="sm:hidden">Ketuk Peta</span>
              <span className="hidden sm:inline">Pindah Titik: Ketuk Peta</span>
            </button>
          </div>
        </div>

        {/* Pilihan Cepat Ukuran Radius Geofence */}
        {onChangeRadius && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-200/80">
            <span className="text-[11px] font-medium text-slate-600 px-1 mr-1">
              Luas Radius Cepat:
            </span>
            {quickRadii.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onChangeRadius(r)}
                className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md border transition-all whitespace-nowrap ${
                  radiusMeters === r
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white border-transparent shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                }`}
              >
                {r >= 1000 ? `${r / 1000} km` : `${r} m`}
              </button>
            ))}
          </div>
        )}
      </div>

      {geoMessage && <p className="text-xs text-slate-600">{geoMessage}</p>}

      <MapLoadingGuard heightClass="h-[380px]">
        <div className="relative h-[380px] w-full rounded-xl overflow-hidden border border-slate-200">
          <GoogleMapView
            id="office-picker-map"
            mapId="DEMO_MAP_ID"
            defaultCenter={{ lat, lng }}
            defaultZoom={16}
            gestureHandling="greedy"
            streetViewControl={false}
            fullscreenControl={false}
            onClick={handleMapClick}
            onCameraChanged={(ev) => {
              if (pickMode === 'pan') {
                setLiveCenter(ev.detail.center);
              }
            }}
            onIdle={(ev) => {
              if (pickMode === 'pan') {
                const c = ev.map.getCenter();
                if (c) {
                  commitFromMap(c.lat(), c.lng());
                }
              }
            }}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <GeofenceCircleOverlay
              center={activeCircleCenter}
              radiusMeters={radiusMeters}
              strokeWeight={pickMode === 'radius' ? 3 : 2}
              showRadiusLineTo={pickMode === 'radius' ? perimeterHandlePos : null}
            />

            {/* Mode 1: Kunci Titik Kantor & Tampilkan Pegangan Lingkar Batas yang Bisa Ditarik */}
            {pickMode === 'radius' && (
              <>
                <AdvancedMarker
                  position={{ lat, lng }}
                  draggable={false}
                  title={`${officeName} (Titik Pusat Terkunci)`}
                >
                  <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#10b981" />
                </AdvancedMarker>

                {onChangeRadius && (
                  <AdvancedMarker
                    position={displayedHandlePos}
                    draggable
                    title="Seret untuk memperluas atau memperkecil radius Geofence"
                    onDragStart={() => {
                      setFrozenHandlePos(perimeterHandlePos);
                      setDraggingHandle(true);
                    }}
                    onDrag={(ev) => {
                      if (!ev.latLng) return;
                      const dist = haversineDistanceMeters(
                        lat,
                        lng,
                        ev.latLng.lat(),
                        ev.latLng.lng()
                      );
                      const nextBearing = computeBearingRad(
                        lat,
                        lng,
                        ev.latLng.lat(),
                        ev.latLng.lng()
                      );
                      setHandleBearingRad(nextBearing);
                      onChangeRadius(clampRadius(dist));
                    }}
                    onDragEnd={(ev) => {
                      if (ev.latLng) {
                        const dist = haversineDistanceMeters(
                          lat,
                          lng,
                          ev.latLng.lat(),
                          ev.latLng.lng()
                        );
                        const nextBearing = computeBearingRad(
                          lat,
                          lng,
                          ev.latLng.lat(),
                          ev.latLng.lng()
                        );
                        setHandleBearingRad(nextBearing);
                        onChangeRadius(clampRadius(dist));
                      }
                      setDraggingHandle(false);
                      setFrozenHandlePos(null);
                    }}
                  >
                    <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white border-2 border-white shadow-lg cursor-grab active:cursor-grabbing select-none">
                      <MoveHorizontal className="w-3.5 h-3.5 shrink-0" />
                      <span className="text-[11px] font-mono font-bold tabular-nums whitespace-nowrap">
                        {radiusMeters} m
                      </span>
                    </div>
                  </AdvancedMarker>
                )}
              </>
            )}

            {/* Mode 3: Ketuk Peta / Seret Pin Tengah */}
            {pickMode === 'tap' && (
              <AdvancedMarker
                position={{ lat, lng }}
                draggable
                title={officeName}
                onDragEnd={(ev) => {
                  if (ev.latLng) {
                    commitFromMap(ev.latLng.lat(), ev.latLng.lng());
                  }
                }}
              >
                <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#10b981" />
              </AdvancedMarker>
            )}
          </GoogleMapView>

          {/* Pin Target Mengambang di Tengah Peta saat Mode Geser Peta Aktif */}
          {pickMode === 'pan' && (
            <div
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              aria-hidden="true"
            >
              <div className="relative -translate-y-4 flex flex-col items-center">
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-slate-900 via-indigo-950 to-cyan-800 border-2 border-white shadow-lg flex items-center justify-center">
                  <MapPin className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="w-0.5 h-3 bg-slate-900" />
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 border border-white shadow" />
              </div>
            </div>
          )}

          {/* Badge Status Mengambang di Pojok Kiri Atas Peta */}
          <div className="pointer-events-none absolute bottom-3 left-3 bg-slate-900/90 text-white px-3 py-1.5 rounded-lg text-[11px] font-mono tabular-nums shadow">
            {pickMode === 'radius'
              ? `Titik Terkunci · Radius ${radiusMeters} m`
              : `${activeCircleCenter.lat.toFixed(5)}, ${activeCircleCenter.lng.toFixed(5)}`}
          </div>
        </div>
      </MapLoadingGuard>

      <p className="text-xs text-slate-600">
        {pickMode === 'radius' ? (
          <>
            <strong>Mode Atur Radius aktif (Titik Kantor Terkunci):</strong> Menyentuh atau menggeser peta tidak akan mengubah koordinat kantor. Seret tombol hijau <strong>↔ {radiusMeters} m</strong> di tepi lingkaran untuk memperluas atau memperkecil zona Geofence.
          </>
        ) : pickMode === 'pan' ? (
          <>
            <strong>Mode Pindah Titik (Geser Peta) aktif:</strong> Geser peta untuk memindahkan koordinat pusat kantor, lalu kembalikan ke tab <strong>Atur Radius</strong> agar titik kembali terkunci.
          </>
        ) : (
          <>
            <strong>Mode Pindah Titik (Ketuk Peta) aktif:</strong> Ketuk peta atau seret pin tengah untuk memindahkan lokasi kantor, lalu kembalikan ke tab <strong>Atur Radius</strong> agar titik kembali terkunci.
          </>
        )}
      </p>
    </div>
  );
};

/* ============================================================================
 * 2. EMPLOYEE ATTENDANCE MAP (Posisi GPS Karyawan vs Geofence Kantor)
 * ============================================================================ */
interface EmployeeAttendanceMapProps {
  officeLat: number;
  officeLng: number;
  officeName: string;
  radiusMeters: number;
  employeeCoords: GeoCoordinates | null;
  isFieldEmployee: boolean;
  insideGeofence: boolean;
}

export const EmployeeAttendanceMap: React.FC<EmployeeAttendanceMapProps> = ({
  officeLat,
  officeLng,
  officeName,
  radiusMeters,
  employeeCoords,
  isFieldEmployee,
  insideGeofence,
}) => {
  const empMap = useMap('employee-attendance-map');
  const hasAutoFittedWithGpsRef = useRef(false);

  const liveDistanceMeters = useMemo(() => {
    if (!employeeCoords) return null;
    return haversineDistanceMeters(
      employeeCoords.lat,
      employeeCoords.lng,
      officeLat,
      officeLng
    );
  }, [employeeCoords, officeLat, officeLng]);

  const fitBothOfficeAndEmployee = useCallback(() => {
    if (!empMap) return;
    const padRadius = Math.max(radiusMeters * 1.25, 40);
    const north = destinationPoint(officeLat, officeLng, padRadius, 0);
    const south = destinationPoint(officeLat, officeLng, padRadius, Math.PI);
    const east = destinationPoint(officeLat, officeLng, padRadius, Math.PI / 2);
    const west = destinationPoint(officeLat, officeLng, padRadius, (3 * Math.PI) / 2);

    let maxLat = north.lat;
    let minLat = south.lat;
    let maxLng = east.lng;
    let minLng = west.lng;

    if (employeeCoords) {
      maxLat = Math.max(maxLat, employeeCoords.lat);
      minLat = Math.min(minLat, employeeCoords.lat);
      maxLng = Math.max(maxLng, employeeCoords.lng);
      minLng = Math.min(minLng, employeeCoords.lng);
    }

    const latMargin = Math.max((maxLat - minLat) * 0.14, 0.00025);
    const lngMargin = Math.max((maxLng - minLng) * 0.14, 0.00025);

    empMap.fitBounds({
      north: maxLat + latMargin,
      south: minLat - latMargin,
      east: maxLng + lngMargin,
      west: minLng - lngMargin,
    });
  }, [empMap, employeeCoords, officeLat, officeLng, radiusMeters]);

  useEffect(() => {
    if (!empMap) return;
    if (employeeCoords && !hasAutoFittedWithGpsRef.current) {
      hasAutoFittedWithGpsRef.current = true;
      fitBothOfficeAndEmployee();
    } else if (!employeeCoords) {
      hasAutoFittedWithGpsRef.current = false;
      fitBothOfficeAndEmployee();
    }
  }, [empMap, employeeCoords, fitBothOfficeAndEmployee]);

  const circleColor = isFieldEmployee
    ? { stroke: '#0284c7', fill: '#0ea5e9' }
    : insideGeofence
      ? { stroke: '#059669', fill: '#10b981' }
      : { stroke: '#dc2626', fill: '#ef4444' };

  const gpsPinBg = isFieldEmployee
    ? 'bg-sky-600'
    : insideGeofence
      ? 'bg-emerald-600'
      : 'bg-red-600';

  const gpsPingBg = isFieldEmployee
    ? 'bg-sky-400'
    : insideGeofence
      ? 'bg-emerald-400'
      : 'bg-red-400';

  return (
    <div className="space-y-2.5">
      <MapLoadingGuard heightClass="h-[340px]">
        <div className="relative h-[340px] w-full rounded-xl overflow-hidden border border-slate-200">
          <GoogleMapView
            id="employee-attendance-map"
            mapId="DEMO_MAP_ID"
            defaultCenter={{ lat: officeLat, lng: officeLng }}
            defaultZoom={16}
            gestureHandling="greedy"
            streetViewControl={false}
            fullscreenControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            {/* Lingkaran Batas Geofence Kantor yang Ditentukan */}
            <GeofenceCircleOverlay
              center={{ lat: officeLat, lng: officeLng }}
              radiusMeters={radiusMeters}
              strokeColor={circleColor.stroke}
              fillColor={circleColor.fill}
              strokeWeight={2.5}
              showRadiusLineTo={
                employeeCoords
                  ? { lat: employeeCoords.lat, lng: employeeCoords.lng }
                  : null
              }
              lineColor={circleColor.stroke}
            />

            {/* Lingkaran Estimasi Akurasi Sinyal GPS Karyawan */}
            {employeeCoords && employeeCoords.accuracy > 0 && (
              <GeofenceCircleOverlay
                center={{ lat: employeeCoords.lat, lng: employeeCoords.lng }}
                radiusMeters={Math.max(5, Math.min(employeeCoords.accuracy, 500))}
                strokeColor="#0284c7"
                strokeOpacity={0.45}
                fillColor="#38bdf8"
                fillOpacity={0.14}
                strokeWeight={1}
              />
            )}

            {/* Marker 1: Titik Pusat Kantor */}
            <AdvancedMarker
              position={{ lat: officeLat, lng: officeLng }}
              title={`${officeName} (Titik Pusat Kantor)`}
              zIndex={20}
            >
              <div className="flex flex-col items-center -translate-y-1">
                <span className="mb-1 px-2 py-0.5 rounded-md bg-slate-900/95 text-white text-[10px] font-semibold whitespace-nowrap shadow border border-white/20">
                  Kantor ({radiusMeters} m)
                </span>
                <div className="w-6 h-6 rounded-full bg-slate-900 border-2 border-white shadow-md flex items-center justify-center">
                  <MapPin className="w-3.5 h-3.5 text-amber-300" />
                </div>
              </div>
            </AdvancedMarker>

            {/* Marker 2: Titik Real GPS Karyawan Saat Ini */}
            {employeeCoords && (
              <AdvancedMarker
                position={{ lat: employeeCoords.lat, lng: employeeCoords.lng }}
                title="Posisi GPS Anda Saat Ini"
                zIndex={50}
              >
                <div className="flex flex-col items-center">
                  <span
                    className={`mb-1.5 px-2.5 py-0.5 rounded-full text-white text-[10px] font-bold whitespace-nowrap shadow-md border border-white ${gpsPinBg}`}
                  >
                    Posisi Anda{liveDistanceMeters !== null ? ` · ${liveDistanceMeters} m` : ''}
                  </span>
                  <div className="relative flex items-center justify-center w-6 h-6">
                    <span
                      className={`absolute inline-flex h-7 w-7 rounded-full opacity-60 animate-ping ${gpsPingBg}`}
                    />
                    <span
                      className={`relative inline-flex rounded-full h-4 w-4 border-2 border-white shadow-md ${gpsPinBg}`}
                    />
                  </div>
                </div>
              </AdvancedMarker>
            )}
          </GoogleMapView>

          {/* Badge Status Posisi GPS vs Lingkaran di Pojok Kiri Atas Peta */}
          <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2">
            <div
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shadow-sm border backdrop-blur-sm ${
                !employeeCoords
                  ? 'bg-amber-50/95 text-amber-900 border-amber-200'
                  : isFieldEmployee
                    ? 'bg-sky-50/95 text-sky-900 border-sky-200'
                    : insideGeofence
                      ? 'bg-emerald-50/95 text-emerald-900 border-emerald-200'
                      : 'bg-red-50/95 text-red-900 border-red-200'
              }`}
            >
              {!employeeCoords
                ? 'Menunggu titik GPS HP Anda...'
                : isFieldEmployee
                  ? `GPS Aktif · Jarak ${liveDistanceMeters?.toLocaleString('id-ID')} m (Bebas Geofence)`
                  : insideGeofence
                    ? `Di Dalam Lingkaran (${liveDistanceMeters?.toLocaleString('id-ID')} / ${radiusMeters} m)`
                    : `Di Luar Lingkaran (${liveDistanceMeters?.toLocaleString('id-ID')} / ${radiusMeters} m)`}
            </div>
          </div>

          {/* Tombol Fokus Cepat di Pojok Kiri Bawah Peta */}
          <div className="absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={fitBothOfficeAndEmployee}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900/90 hover:bg-slate-900 text-white text-[11px] font-semibold shadow border border-white/15"
            >
              <Maximize2 className="w-3 h-3 text-cyan-300" />
              Semua
            </button>
            {employeeCoords && (
              <button
                type="button"
                onClick={() => {
                  if (!empMap) return;
                  empMap.panTo({ lat: employeeCoords.lat, lng: employeeCoords.lng });
                  empMap.setZoom(18);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-800 text-[11px] font-semibold shadow border border-slate-200"
              >
                <Crosshair className="w-3 h-3 text-blue-600" />
                GPS Saya
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (!empMap) return;
                empMap.panTo({ lat: officeLat, lng: officeLng });
                empMap.setZoom(17);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/95 hover:bg-white text-slate-800 text-[11px] font-semibold shadow border border-slate-200"
            >
              <MapPin className="w-3 h-3 text-slate-700" />
              Kantor
            </button>
          </div>
        </div>
      </MapLoadingGuard>

      {/* Legenda Peta di Bawah Peta */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 px-1">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-2.5 h-2.5 rounded-full border border-white shadow-xs ${gpsPinBg}`}
            />
            <span>Titik GPS Anda {employeeCoords ? `(±${employeeCoords.accuracy} m)` : '(Mencari)'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-900" />
            <span>Titik Kantor</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-3 h-3 rounded-full border-2"
              style={{ borderColor: circleColor.stroke, backgroundColor: `${circleColor.fill}33` }}
            />
            <span>Lingkaran Batas ({radiusMeters} m)</span>
          </span>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. MANAGEMENT LIVE MONITORING MAP (Sebaran Karyawan Kantor & Lapangan)
 * ============================================================================ */
interface ManagementLiveMapProps {
  officeLat: number;
  officeLng: number;
  officeName: string;
  radiusMeters: number;
  todayRecords: AttendanceRecord[];
  settings?: CompanySettings;
}

export const ManagementLiveMap: React.FC<ManagementLiveMapProps> = ({
  officeLat,
  officeLng,
  officeName,
  radiusMeters,
  todayRecords,
  settings,
}) => {
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);
  const getLate = (rec: AttendanceRecord) =>
    settings ? getEffectiveLateMinutes(rec, settings) : rec.lateMinutes;

  return (
    <MapLoadingGuard heightClass="h-[400px]">
      <div className="h-[400px] w-full rounded-xl overflow-hidden border border-slate-200">
        <GoogleMapView
          id="management-live-map"
          mapId="DEMO_MAP_ID"
          defaultCenter={{ lat: officeLat, lng: officeLng }}
          defaultZoom={13}
          gestureHandling="greedy"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
        >
          <GeofenceCircleOverlay
            center={{ lat: officeLat, lng: officeLng }}
            radiusMeters={radiusMeters}
          />

          <AdvancedMarker position={{ lat: officeLat, lng: officeLng }} title={officeName}>
            <Pin background="#0f172a" borderColor="#ffffff" glyphColor="#10b981" />
          </AdvancedMarker>

          {todayRecords.map((rec) => {
            const bg = rec.isFieldBypass
              ? '#0284c7'
              : getLate(rec) > 0
                ? '#dc2626'
                : '#059669';
            return (
              <AdvancedMarker
                key={rec.id}
                position={{ lat: rec.clockInLat, lng: rec.clockInLng }}
                title={`${rec.employeeName} (${rec.clockInTime})`}
                onClick={() => setSelectedRecord(rec)}
              >
                <Pin background={bg} borderColor="#ffffff" glyphColor="#ffffff" />
              </AdvancedMarker>
            );
          })}

          {selectedRecord && (
            <InfoWindow
              position={{ lat: selectedRecord.clockInLat, lng: selectedRecord.clockInLng }}
              onCloseClick={() => setSelectedRecord(null)}
            >
              <div className="p-1 min-w-[180px] text-slate-900">
                <p className="text-sm font-semibold">{selectedRecord.employeeName}</p>
                <p className="text-xs text-slate-500">{selectedRecord.department}</p>
                <div className="mt-1.5 text-xs space-y-0.5 font-mono tabular-nums">
                  <p>In: {selectedRecord.clockInTime}</p>
                  <p>Jarak: {selectedRecord.clockInDistanceMeters} m</p>
                  {getLate(selectedRecord) > 0 && (
                    <p className="text-red-600 font-semibold">
                      Terlambat {getLate(selectedRecord)} menit
                    </p>
                  )}
                  {selectedRecord.isFieldBypass && (
                    <p className="text-sky-700 font-medium">Akses Lapangan (Bebas Geofence)</p>
                  )}
                </div>
                {selectedRecord.fieldNote && (
                  <p className="mt-1 text-xs text-slate-600 italic">
                    &ldquo;{selectedRecord.fieldNote}&rdquo;
                  </p>
                )}
              </div>
            </InfoWindow>
          )}
        </GoogleMapView>
      </div>
    </MapLoadingGuard>
  );
};
