import { useCallback, useEffect, useRef, useState } from 'react';

interface UsePendingLeaveAlertOptions {
  enabled: boolean;
  pendingCount: number;
}

const getAudioContextConstructor = (): typeof AudioContext | null => {
  if (typeof window === 'undefined') return null;
  const win = window as typeof window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext || null;
};

/**
 * Plays a crisp 2-tone alert chime repeated 3 times for HRD pending leave approvals.
 * Falls back cleanly on first user interaction when browser autoplay blocks audio.
 */
export function usePendingLeaveAlert({
  enabled,
  pendingCount,
}: UsePendingLeaveAlertOptions) {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevPendingCountRef = useRef<number>(0);
  const pendingGestureReplayRef = useRef<boolean>(false);
  const playingTimeoutRef = useRef<number | null>(null);
  const lastPlayedAtRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (playingTimeoutRef.current !== null) {
        window.clearTimeout(playingTimeoutRef.current);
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

  const scheduleThreeBeeps = useCallback((ctx: AudioContext) => {
    const now = ctx.currentTime + 0.03;
    const cycleGap = 0.72;

    for (let i = 0; i < 3; i += 1) {
      const start = now + i * cycleGap;

      // Nada pertama (lebih tinggi, tegas)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(880, start);
      gain1.gain.setValueAtTime(0.0001, start);
      gain1.gain.exponentialRampToValueAtTime(0.32, start + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(start);
      osc1.stop(start + 0.22);

      // Nada kedua (penguat peringatan)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1174.66, start + 0.22);
      gain2.gain.setValueAtTime(0.0001, start + 0.22);
      gain2.gain.exponentialRampToValueAtTime(0.28, start + 0.24);
      gain2.gain.exponentialRampToValueAtTime(0.0001, start + 0.46);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(start + 0.22);
      osc2.stop(start + 0.48);
    }

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([220, 140, 220, 140, 220]);
      } catch {
        // Abaikan jika browser tidak mendukung getar
      }
    }

    setIsPlaying(true);
    if (playingTimeoutRef.current !== null) {
      window.clearTimeout(playingTimeoutRef.current);
    }
    playingTimeoutRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setIsPlaying(false);
      }
    }, 2400);
  }, []);

  const playAlert3Times = useCallback(async (): Promise<boolean> => {
    const nowMs = Date.now();
    if (nowMs - lastPlayedAtRef.current < 500) {
      return false;
    }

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
      if (mountedRef.current) {
        setAutoplayBlocked(true);
      }
      pendingGestureReplayRef.current = true;
      return false;
    }

    lastPlayedAtRef.current = Date.now();
    if (mountedRef.current) {
      setAutoplayBlocked(false);
    }
    pendingGestureReplayRef.current = false;
    scheduleThreeBeeps(ctx);
    return true;
  }, [ensureAudioContext, scheduleThreeBeeps]);

  // Putar suara 3x saat HRD membuka aplikasi dengan pengajuan pending atau saat ada pengajuan baru masuk
  useEffect(() => {
    if (!enabled) {
      prevPendingCountRef.current = 0;
      pendingGestureReplayRef.current = false;
      setAutoplayBlocked(false);
      return;
    }

    const prev = prevPendingCountRef.current;
    prevPendingCountRef.current = pendingCount;

    if (pendingCount === 0) {
      pendingGestureReplayRef.current = false;
      setAutoplayBlocked(false);
      return;
    }

    if (pendingCount > prev) {
      void playAlert3Times();
    }
  }, [enabled, pendingCount, playAlert3Times]);

  // Jika autoplay diblokir browser saat baru dibuka, bunyikan otomatis pada sentuhan/klik pertama HRD
  useEffect(() => {
    if (!enabled || pendingCount === 0 || !autoplayBlocked) return;

    const handleFirstGesture = () => {
      if (!pendingGestureReplayRef.current) return;
      void playAlert3Times();
    };

    window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
    window.addEventListener('keydown', handleFirstGesture, { passive: true });
    window.addEventListener('touchstart', handleFirstGesture, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
      window.removeEventListener('touchstart', handleFirstGesture);
    };
  }, [autoplayBlocked, enabled, pendingCount, playAlert3Times]);

  return {
    autoplayBlocked,
    isPlaying,
    playAlert3Times,
  };
}
