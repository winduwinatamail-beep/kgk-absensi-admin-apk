import React, { useEffect, useRef, useState } from 'react';

interface AppLoadingScreenProps {
  ready: boolean;
  onFinished: () => void;
}

declare global {
  interface Window {
    __gkkBootPercent?: number;
    __gkkBootTimer?: number;
  }
}

function getLoadingStageText(progress: number): string {
  if (progress >= 100) return 'Siap digunakan';
  if (progress >= 88) return 'Menyinkronkan jadwal & data...';
  if (progress >= 55) return 'Memverifikasi sesi akun...';
  if (progress >= 25) return 'Memuat modul aplikasi & peta...';
  return 'Menyiapkan sistem absensi...';
}

export const AppLoadingScreen: React.FC<AppLoadingScreenProps> = ({
  ready,
  onFinished,
}) => {
  const [progress, setProgress] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    const boot = Number(window.__gkkBootPercent ?? 0);
    return Number.isFinite(boot) ? Math.min(84, Math.max(0, Math.round(boot))) : 0;
  });
  const [fadingOut, setFadingOut] = useState(false);
  const progressRef = useRef<number>(progress);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  // Hentikan timer pre-React splash saat komponen React mengambil alih
  useEffect(() => {
    if (typeof window !== 'undefined' && window.__gkkBootTimer) {
      window.clearInterval(window.__gkkBootTimer);
      window.__gkkBootTimer = undefined;
    }
    const bootOverlay = document.getElementById('gkk-boot-splash');
    if (bootOverlay) {
      bootOverlay.remove();
    }
  }, []);

  // Jalankan kenaikan progres bertahap hingga 92% selama menunggu Auth & data awal
  useEffect(() => {
    if (ready) return;

    const timer = window.setInterval(() => {
      const prev = progressRef.current;
      if (prev >= 92) return;
      const step = prev < 35 ? 6 : prev < 65 ? 4 : prev < 82 ? 2 : 1;
      const next = Math.min(92, prev + step);
      progressRef.current = next;
      setProgress(next);
    }, 90);

    return () => window.clearInterval(timer);
  }, [ready]);

  // Saat authReady selesai, luncurkan progres ke 100% lalu fade-out halus
  useEffect(() => {
    if (!ready) return;

    let cancelled = false;
    let fadeTimer: number | null = null;
    let doneTimer: number | null = null;

    const finishTimer = window.setInterval(() => {
      if (cancelled) return;
      const prev = progressRef.current;
      const remaining = 100 - prev;
      const step = Math.max(4, Math.ceil(remaining * 0.35));
      const next = Math.min(100, prev + step);
      progressRef.current = next;
      setProgress(next);

      if (next >= 100) {
        window.clearInterval(finishTimer);
        fadeTimer = window.setTimeout(() => {
          if (cancelled) return;
          setFadingOut(true);
          doneTimer = window.setTimeout(() => {
            if (!cancelled) onFinished();
          }, 280);
        }, 220);
      }
    }, 35);

    return () => {
      cancelled = true;
      window.clearInterval(finishTimer);
      if (fadeTimer !== null) window.clearTimeout(fadeTimer);
      if (doneTimer !== null) window.clearTimeout(doneTimer);
    };
  }, [onFinished, ready]);

  const rounded = Math.min(100, Math.max(0, Math.round(progress)));

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Memuat aplikasi ${rounded} persen`}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center p-6 bg-gradient-to-br from-slate-950 via-slate-900 to-cyan-950 text-white transition-opacity duration-300 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Ambient accent glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute -top-24 -left-24 w-72 h-72 rounded-full bg-cyan-500/15 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 w-80 h-80 rounded-full bg-indigo-500/15 blur-3xl" />
      </div>

      <div className="relative w-full max-w-xs sm:max-w-sm flex flex-col items-center text-center space-y-6">
        {/* Official Brand Logo */}
        <div className="flex flex-col items-center space-y-3">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-white p-2.5 shadow-2xl shadow-cyan-950/60 ring-1 ring-white/25 flex items-center justify-center">
            <img
              src="/pwa-192x192.png"
              alt="Logo Gemilang Karya Konsultan"
              className="w-full h-full object-contain rounded-xl"
            />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
              Gemilang Karya Konsultan
            </h1>
            <p className="text-xs text-cyan-200/85">
              Sistem Absensi GPS &amp; Penggajian
            </p>
          </div>
        </div>

        {/* 0% - 100% Progress Indicator */}
        <div className="w-full space-y-2.5">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <span className="text-xs text-slate-300 truncate">
              {getLoadingStageText(rounded)}
            </span>
            <span className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-cyan-300 leading-none shrink-0">
              {rounded}%
            </span>
          </div>

          <div
            className="w-full h-2.5 rounded-full bg-white/10 overflow-hidden ring-1 ring-white/10"
            role="progressbar"
            aria-valuenow={rounded}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-teal-400 to-emerald-400 transition-[width] duration-100 ease-out shadow-[0_0_12px_rgba(34,211,238,0.55)]"
              style={{ width: `${rounded}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400 px-0.5">
            <span>0%</span>
            <span>50%</span>
            <span>100%</span>
          </div>
        </div>
      </div>

      <p className="absolute bottom-6 text-[11px] text-slate-400/90 tracking-wide text-center px-4">
        © {new Date().getFullYear()} Gemilang Karya Konsultan
      </p>
    </div>
  );
};
