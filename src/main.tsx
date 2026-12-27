import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Google Maps Demo Key quota / auth listener at module root
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const origConsoleError = console.error;
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args);
  const msg = args.map((a) => String(a)).join(' ');
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
};

const CURRENT_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : '';

// Bersihkan parameter ?v= dari URL setelah aplikasi berhasil memuat versi terbaru
if (typeof window !== 'undefined') {
  try {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('v')) {
      currentUrl.searchParams.delete('v');
      window.history.replaceState({}, '', currentUrl.toString());
    }
  } catch {
    // Abaikan jika URL tidak dapat dimodifikasi
  }
}

let versionCheckInFlight = false;
let isReloadingForUpdate = false;

function notifyAppUpdating(buildId?: string) {
  window.dispatchEvent(
    new CustomEvent('gkk-app-updating', { detail: { buildId: buildId || '' } })
  );
}

async function checkServerVersionAndReload(): Promise<void> {
  if (!CURRENT_BUILD_ID || versionCheckInFlight || isReloadingForUpdate || !navigator.onLine) {
    return;
  }
  versionCheckInFlight = true;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return;
    const data = (await res.json()) as { buildId?: unknown };
    if (
      typeof data?.buildId !== 'string' ||
      data.buildId.length < 8 ||
      data.buildId === CURRENT_BUILD_ID
    ) {
      return;
    }

    const reloadKey = `gkk_reloaded_for_${data.buildId}`;
    if (sessionStorage.getItem(reloadKey)) return;
    sessionStorage.setItem(reloadKey, '1');
    isReloadingForUpdate = true;
    notifyAppUpdating(data.buildId);

    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
    }

    window.setTimeout(() => {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('v', data.buildId as string);
      window.location.replace(nextUrl.toString());
    }, 450);
  } catch {
    // Abaikan error jaringan sementara saat offline
  } finally {
    versionCheckInFlight = false;
  }
}

// Daftarkan Service Worker PWA & sinkronisasi pembaruan otomatis di HP yang sudah terinstal
let swRegRef: ServiceWorkerRegistration | undefined;

const triggerAppUpdateCheck = () => {
  if (isReloadingForUpdate) return;
  if (swRegRef) {
    swRegRef.update().catch(() => {});
  }
  void checkServerVersionAndReload();
};

window.addEventListener('focus', triggerAppUpdateCheck);
window.addEventListener('pageshow', triggerAppUpdateCheck);
window.addEventListener('online', triggerAppUpdateCheck);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    triggerAppUpdateCheck();
  }
});
window.setInterval(triggerAppUpdateCheck, 45 * 1000);
void checkServerVersionAndReload();

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || isReloadingForUpdate) return;
    isReloadingForUpdate = true;
    notifyAppUpdating();
    window.setTimeout(() => {
      window.location.reload();
    }, 350);
  });

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (isReloadingForUpdate) return;
      notifyAppUpdating();
      void updateSW(true);
    },
    onRegisteredSW(_swUrl, registration) {
      swRegRef = registration;
      if (registration) {
        registration.update().catch(() => {});
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
