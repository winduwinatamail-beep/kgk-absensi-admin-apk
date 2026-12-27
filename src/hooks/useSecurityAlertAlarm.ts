import { useCallback, useEffect, useRef, useState } from 'react';

interface UseSecurityAlertAlarmOptions {
  enabled: boolean;
  criticalCount: number;
  latestAlertId: string;
}

const getAudioContextConstructor = (): typeof AudioContext | null => {
  if (typeof window === 'undefined') return null;
  const win = window as typeof window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
};

/**
 * Alarm suara keamanan khusus Admin (sirine pendek 3x tegas) yang berbeda nada
 * dari notifikasi izin karyawan. Aktif saat ada indikasi Fake GPS / manipulasi jam / akses ilegal.
 */
export function useSecurityAlertAlarm({
  enabled,
  criticalCount,
  latestAlertId,
}: UseSecurityAlertAlarmOptions) {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isSounding, setIsSounding] = useState(false);
  const [muted, setMuted] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastAlertKeyRef = useRef<string>('');
  const pendingGestureRef = useRef<boolean>(false);
  const lastPlayedAtRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtx();
    }
    return audioCtxRef.current;
  }, []);

  const scheduleAlarmPattern = useCallback((ctx: AudioContext) => {
    const now = ctx.currentTime + 0.02;
    const cycleGap = 0.62;

    for (let i = 0; i < 3; i += 1) {
      const start = now + i * cycleGap;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(620, start);
      osc.frequency.linearRampToValueAtTime(980, start + 0.18);
      osc.frequency.linearRampToValueAtTime(620, start + 0.36);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.44);
    }

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([320, 120, 320, 120, 320]);
      } catch {
        // Abaikan jika browser tidak mendukung getar
      }
    }

    setIsSounding(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setIsSounding(false);
    }, 2000);
  }, []);

  const playSecurityAlarm = useCallback(async (): Promise<boolean> => {
    const nowMs = Date.now();
    if (nowMs - lastPlayedAtRef.current < 500) return false;
    const ctx = ensureAudioContext();
    if (!ctx) return false;

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
    } catch {
      // Tetap cek state di bawah
    }

    if (ctx.state !== 'running') {
      if (mountedRef.current) setAutoplayBlocked(true);
      pendingGestureRef.current = true;
      return false;
    }

    lastPlayedAtRef.current = Date.now();
    if (mountedRef.current) setAutoplayBlocked(false);
    pendingGestureRef.current = false;
    scheduleAlarmPattern(ctx);
    return true;
  }, [ensureAudioContext, scheduleAlarmPattern]);

  useEffect(() => {
    if (!enabled || criticalCount === 0 || muted) {
      if (criticalCount === 0) {
        lastAlertKeyRef.current = '';
        pendingGestureRef.current = false;
        setAutoplayBlocked(false);
      }
      return;
    }

    const alertKey = `${criticalCount}:${latestAlertId}`;
    if (alertKey !== lastAlertKeyRef.current) {
      lastAlertKeyRef.current = alertKey;
      void playSecurityAlarm();
    }
  }, [criticalCount, enabled, latestAlertId, muted, playSecurityAlarm]);

  useEffect(() => {
    if (!enabled || criticalCount === 0 || !autoplayBlocked || muted) return;

    const onGesture = () => {
      if (!pendingGestureRef.current) return;
      void playSecurityAlarm();
    };

    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
    window.addEventListener('touchstart', onGesture, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
  }, [autoplayBlocked, criticalCount, enabled, muted, playSecurityAlarm]);

  return {
    autoplayBlocked,
    isSounding,
    muted,
    setMuted,
    playSecurityAlarm,
  };
}
