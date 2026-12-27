import React, { useState } from 'react';
import { Download, Monitor, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      {isInstallable ? (
        <button
          type="button"
          onClick={() => void install()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 shadow-xs"
        >
          <Download className="w-3.5 h-3.5 text-rose-600" />
          <span>Instal Aplikasi</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
          title="Pasang Ikon Aplikasi di Desktop atau Layar Utama HP"
        >
          {isIOS ? (
            <Smartphone className="w-3.5 h-3.5 text-cyan-300" />
          ) : (
            <Monitor className="w-3.5 h-3.5 text-cyan-300" />
          )}
          <span className="hidden sm:inline">
            {isIOS ? 'Instal di iOS' : 'Taruh di Desktop / HP'}
          </span>
          <span className="sm:hidden">Instal</span>
        </button>
      )}

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 text-slate-900">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="Ikon Aplikasi Absensi Gemilang Karya Konsultan"
                  className="w-12 h-12 rounded-xl border border-slate-200 shrink-0 bg-white"
                />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Instal Aplikasi Absensi Gemilang Karya Konsultan
                  </h3>
                  <p className="text-xs text-slate-500">
                    Pasang sebagai aplikasi dengan ikon resmi di Desktop atau HP
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs sm:text-sm text-slate-700 space-y-2 leading-relaxed">
                <p className="font-semibold text-slate-900">iPhone / iPad (Safari):</p>
                <p>
                  1. Ketuk ikon <strong>Bagikan (Share)</strong> pada bilah Safari.
                  <br />
                  2. Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    Laptop / PC Desktop (Chrome &amp; Microsoft Edge):
                  </p>
                  <p>
                    1. Klik ikon <strong>Instal (layar + panah)</strong> di ujung kanan kotak alamat URL browser, <em>atau</em>
                    <br />
                    2. Buka menu <strong>⋮</strong> (pojok kanan atas) → pilih <strong>Simpan dan bagikan</strong> (atau <strong>Aplikasi</strong>) → klik <strong>Instal halaman sebagai aplikasi...</strong> / <strong>Buat pintasan</strong> (centang <em>Buka sebagai jendela</em>).
                  </p>
                  <p className="text-[11px] text-slate-500 pt-0.5">
                    Ikon <strong>Aplikasi Absensi Gemilang Karya Konsultan</strong> akan langsung muncul di Desktop &amp; Start Menu Anda.
                  </p>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                  <p className="font-semibold text-slate-900">HP Android (Chrome):</p>
                  <p>
                    Ketuk menu <strong>⋮</strong> di kanan atas → pilih <strong>Tambahkan ke layar utama</strong> → ketuk <strong>Instal</strong>.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-slate-900 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-md">
      <WifiOff className="w-3.5 h-3.5" />
      <span>Koneksi Terputus — Menampilkan data tersimpan</span>
    </div>
  );
};
