import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  RefreshCw,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';

export const SHARED_APP_URL =
  'https://ais-pre-moz4mupjcdkbyzsptbrhbl-544137591484.asia-southeast1.run.app';

export const APP_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__
    ? __APP_BUILD_ID__
    : 'latest';

export function buildVersionedUrl(baseOrigin: string): string {
  const clean = baseOrigin.trim().replace(/\/+$/, '') || SHARED_APP_URL;
  try {
    const parsed = new URL(clean);
    parsed.searchParams.set('v', APP_BUILD_ID);
    return parsed.toString();
  } catch {
    return `${clean}/?v=${encodeURIComponent(APP_BUILD_ID)}`;
  }
}

export function getDefaultShareUrl(): string {
  if (typeof window === 'undefined') {
    return buildVersionedUrl(SHARED_APP_URL);
  }
  const origin = window.location.origin;
  if (
    origin &&
    !origin.includes('localhost') &&
    !origin.includes('127.0.0.1') &&
    !origin.includes('ais-dev-')
  ) {
    return buildVersionedUrl(origin);
  }
  return buildVersionedUrl(SHARED_APP_URL);
}

interface ShareAppModalProps {
  open: boolean;
  onClose: () => void;
  officeName?: string;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const ShareAppModal: React.FC<ShareAppModalProps> = ({
  open,
  onClose,
  officeName,
  onToast,
}) => {
  const latestOfficialUrl = getDefaultShareUrl();
  const [shareUrl, setShareUrl] = useState<string>(latestOfficialUrl);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const isOpenedFromDev =
    typeof window !== 'undefined' &&
    window.location.origin.includes('ais-dev-');

  useEffect(() => {
    if (open) {
      setShareUrl(getDefaultShareUrl());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const trimmed = shareUrl.trim() || latestOfficialUrl;
    void QRCode.toDataURL(trimmed, {
      width: 560,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [latestOfficialUrl, open, shareUrl]);

  if (!open) return null;

  const cleanUrl = shareUrl.trim() || latestOfficialUrl;
  const isManualDevLink = cleanUrl.includes('ais-dev-');
  const whatsappText = encodeURIComponent(
    `Halo rekan-rekan${officeName ? ` ${officeName}` : ''},\n\nSilakan buka *Aplikasi Absensi Gemilang Karya Konsultan* (versi terbaru ${APP_BUILD_ID}) melalui link berikut dari HP Anda (login menggunakan email Google yang sudah didaftarkan):\n${cleanUrl}\n\nTips: Setelah login, pilih "Install Aplikasi" / "Tambah ke Layar Utama" agar akses absen lebih cepat dan otomatis ter-update.`
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cleanUrl);
      setCopied(true);
      onToast('Link aplikasi terbaru berhasil disalin.', 'success');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onToast('Gagal menyalin otomatis. Silakan salin link secara manual.', 'error');
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Aplikasi Absensi Gemilang Karya Konsultan',
          text: 'Buka Aplikasi Absensi Gemilang Karya Konsultan versi terbaru dan login dengan email Google yang sudah didaftarkan.',
          url: cleanUrl,
        });
        return;
      } catch {
        // user cancelled share dialog; ignore
      }
    }
    await handleCopy();
  };

  const handleDownloadPosterQr = () => {
    if (!qrDataUrl) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const width = 720;
      const height = 920;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background card
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);

      // Header banner
      const grad = ctx.createLinearGradient(0, 0, width, 160);
      grad.addColorStop(0, '#020617');
      grad.addColorStop(0.6, '#0f172a');
      grad.addColorStop(1, '#083344');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, 165);

      ctx.fillStyle = '#22d3ee';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PORTAL ABSENSI KARYAWAN', width / 2, 58);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText('Aplikasi Absensi Gemilang Karya Konsultan', width / 2, 110, width - 56);

      if (officeName) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '18px sans-serif';
        ctx.fillText(officeName, width / 2, 144);
      }

      // QR image
      const qrSize = 460;
      const qrX = (width - qrSize) / 2;
      const qrY = 200;
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 3;
      ctx.strokeRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
      ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

      // Instructions
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('Scan QR Code dari Kamera HP', width / 2, 725);

      ctx.fillStyle = '#475569';
      ctx.font = '18px sans-serif';
      ctx.fillText(
        'Login menggunakan akun Google yang terdaftar di Admin',
        width / 2,
        761
      );

      // Version tag
      ctx.fillStyle = '#0e7490';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(`Versi Barcode: v${APP_BUILD_ID}`, width / 2, 792);

      // URL footer
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(48, 814, width - 96, 56);
      ctx.fillStyle = '#0f172a';
      ctx.font = '13px monospace';
      const displayUrl =
        cleanUrl.length > 64 ? `${cleanUrl.slice(0, 61)}...` : cleanUrl;
      ctx.fillText(displayUrl, width / 2, 847);

      const link = document.createElement('a');
      link.download = `QR-Absensi-Gemilang-KK-v${APP_BUILD_ID}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      onToast('Poster QR Code terbaru berhasil diunduh (PNG).', 'success');
    };
    img.src = qrDataUrl;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xl max-h-[92vh] overflow-y-auto">
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-950 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-cyan-400 shrink-0" />
            <div>
              <h3 className="text-sm sm:text-base font-semibold">
                Link &amp; Barcode QR Absensi
              </h3>
              <p className="text-[11px] text-slate-300">
                Bagikan ke HP karyawan atau cetak untuk ditempel di kantor
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-300 hover:text-white rounded"
            aria-label="Tutup modal bagikan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* QR Code Preview */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center text-center space-y-2.5">
            {qrDataUrl ? (
              <div className="p-2.5 bg-white border border-slate-200 rounded-xl shadow-xs">
                <img
                  src={qrDataUrl}
                  alt="QR Code Aplikasi Absensi Gemilang Karya Konsultan"
                  className="w-48 h-48 sm:w-52 sm:h-52 block"
                />
              </div>
            ) : (
              <div className="w-48 h-48 bg-slate-200 animate-pulse rounded-xl" />
            )}
            <p className="text-[11px] font-mono font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 rounded-md px-2.5 py-0.5">
              Barcode Terbaru · v{APP_BUILD_ID}
            </p>
            <p className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-cyan-700 shrink-0" />
              Arahkan kamera HP / Google Lens ke QR ini untuk membuka aplikasi
            </p>
          </div>

          {isOpenedFromDev && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Sinkronisasi Preview ke Link Karyawan:</p>
                <p className="mt-0.5">
                  Barcode &amp; link di bawah memakai link resmi karyawan (<span className="font-mono">ais-pre</span>) dengan parameter versi terbaru. Bila baru saja ada pembaruan di Preview, pastikan klik <strong>Publish / Share</strong> di AI Studio agar server karyawan ikut ter-update—setelah itu semua HP &amp; Desktop yang terinstall akan update otomatis.
                </p>
              </div>
            </div>
          )}

          {/* Link Aplikasi */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Link Aplikasi untuk Karyawan
              </label>
              {cleanUrl !== latestOfficialUrl && (
                <button
                  type="button"
                  onClick={() => setShareUrl(latestOfficialUrl)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 hover:underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  Pakai Link Resmi Terbaru
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={shareUrl}
                onChange={(e) => setShareUrl(e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50 text-slate-800"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Salin
                  </>
                )}
              </button>
            </div>
            {isManualDevLink && (
              <p className="text-[11px] text-red-600 font-medium">
                Link <span className="font-mono">ais-dev-</span> khusus Preview developer. Gunakan tombol &ldquo;Pakai Link Resmi Terbaru&rdquo; untuk dibagikan ke karyawan.
              </p>
            )}
          </div>

          {/* Tombol Aksi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleDownloadPosterQr}
              disabled={!qrDataUrl}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-slate-700" />
              Unduh QR Code (PNG)
            </button>

            <a
              href={`https://wa.me/?text=${whatsappText}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
            >
              <ExternalLink className="w-4 h-4" />
              Share via WhatsApp
            </a>
          </div>

          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-lg"
            >
              <Share2 className="w-3.5 h-3.5" />
              Bagikan lewat Menu HP
            </button>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Pastikan email Google karyawan sudah didaftarkan di menu <strong>Karyawan &amp; Lapangan</strong> agar bisa langsung masuk setelah membuka link atau scan QR Code.
          </p>
        </div>
      </div>
    </div>
  );
};
