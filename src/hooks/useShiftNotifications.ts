import { useCallback, useEffect, useMemo, useState } from 'react';
import { CompanySettings } from '../types/attendance';
import { getLocalDateString, parseTimeToMinutes } from '../utils/attendanceCalculations';

export type NotificationPermissionState = NotificationPermission | 'unsupported';

const STORAGE_OPT_IN_KEY = 'geopresensi_shift_reminder_opt_in';
const STORAGE_LAST_SENT_KEY = 'geopresensi_shift_reminder_last_sent_v2';

export interface ShiftReminderOptions {
  hasClockedInToday?: boolean;
  hasClockedOutToday?: boolean;
  skipRemindersToday?: boolean;
  skipReason?: string;
  repeatIntervalMinutes?: number;
}

export function useShiftNotifications(
  settings: CompanySettings | null,
  options: ShiftReminderOptions = {}
) {
  const {
    hasClockedInToday = false,
    hasClockedOutToday = false,
    skipRemindersToday = false,
    skipReason = '',
    repeatIntervalMinutes = 5,
  } = options;

  const isSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationPermissionState>(
    isSupported ? Notification.permission : 'unsupported'
  );
  const [userOptIn, setUserOptIn] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem(STORAGE_OPT_IN_KEY);
    return saved === null ? true : saved === 'true';
  });
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const [todayDow, setTodayDow] = useState<number>(() => new Date().getDay());

  const dispatchNotification = useCallback(
    async (title: string, body: string, tag?: string) => {
      if (!isSupported || Notification.permission !== 'granted') return false;
      const notifOptions: NotificationOptions & { renotify?: boolean } = {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: tag || `gkk-shift-${Date.now()}`,
        requireInteraction: true,
        renotify: true,
      };
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          if (reg && 'showNotification' in reg) {
            await reg.showNotification(title, notifOptions);
            return true;
          }
        }
        new Notification(title, notifOptions);
        return true;
      } catch {
        try {
          new Notification(title, { body, icon: '/pwa-192x192.png' });
          return true;
        } catch {
          return false;
        }
      }
    },
    [isSupported]
  );

  const requestPermission = useCallback(async () => {
    if (!isSupported) return 'unsupported' as const;
    const res = await Notification.requestPermission();
    setPermission(res);
    if (res === 'granted') {
      setUserOptIn(true);
      localStorage.setItem(STORAGE_OPT_IN_KEY, 'true');
    }
    return res;
  }, [isSupported]);

  const toggleUserOptIn = useCallback(
    async (next: boolean) => {
      if (next && isSupported && Notification.permission === 'default') {
        await requestPermission();
      }
      setUserOptIn(next);
      localStorage.setItem(STORAGE_OPT_IN_KEY, String(next));
    },
    [isSupported, requestPermission]
  );

  const sendTestNotification = useCallback(async () => {
    if (!isSupported) return false;
    if (Notification.permission !== 'granted') {
      const res = await requestPermission();
      if (res !== 'granted') return false;
    }
    const start = settings?.workStartTime || '09:00';
    const end = settings?.workEndTime || '16:00';
    return dispatchNotification(
      'Pengingat Shift Harian · Gemilang Karya Konsultan',
      `Jadwal shift Anda hari ini: Masuk ${start} · Pulang ${end}. Pengingat berulang tiap ${repeatIntervalMinutes} menit bila belum absen In/Out (jeda otomatis saat libur/cuti/izin/sakit).`
    );
  }, [
    dispatchNotification,
    isSupported,
    repeatIntervalMinutes,
    requestPermission,
    settings,
  ]);

  useEffect(() => {
    const checkAndNotify = () => {
      const now = new Date();
      const mins = now.getHours() * 60 + now.getMinutes();
      const dow = now.getDay();
      setNowMinutes(mins);
      setTodayDow(dow);

      if (
        !settings ||
        !settings.pushReminderEnabled ||
        !userOptIn ||
        !isSupported ||
        Notification.permission !== 'granted' ||
        skipRemindersToday
      ) {
        return;
      }

      const today = getLocalDateString(now);
      const offset = settings.reminderMinutesBefore ?? 15;
      const startMins = parseTimeToMinutes(settings.workStartTime);
      const endMins = parseTimeToMinutes(settings.workEndTime);
      const startWindowStart = startMins - offset;
      const startWindowEnd = startMins + 120; // ulangi s/d 2 jam setelah jam masuk bila belum Clock-In
      const endWindowStart = endMins - offset;
      const endWindowEnd = endMins + 180; // ulangi s/d 3 jam setelah jam pulang bila belum Clock-Out
      const intervalMs = Math.max(1, repeatIntervalMinutes) * 60 * 1000;
      const nowMs = now.getTime();
      const isWeekend = dow === 0 || dow === 6;

      let lastSentMap: Record<string, number> = {};
      try {
        lastSentMap = JSON.parse(
          localStorage.getItem(STORAGE_LAST_SENT_KEY) || '{}'
        ) as Record<string, number>;
      } catch {
        lastSentMap = {};
      }

      const inKey = `${today}_in`;
      const outKey = `${today}_out`;

      // Pengingat Clock-In berulang bila belum tekan tombol Clock-In (bukan akhir pekan & bukan libur/cuti/sakit/izin)
      if (
        !isWeekend &&
        !hasClockedInToday &&
        mins >= startWindowStart &&
        mins <= startWindowEnd
      ) {
        const lastSent = Number(lastSentMap[inKey] || 0);
        if (nowMs - lastSent >= intervalMs) {
          lastSentMap[inKey] = nowMs;
          localStorage.setItem(STORAGE_LAST_SENT_KEY, JSON.stringify(lastSentMap));
          const diff = startMins - mins;
          const title =
            diff > 0
              ? `Pengingat Clock-In (${settings.workStartTime})`
              : `Belum Clock-In! (Jadwal ${settings.workStartTime})`;
          const body =
            diff > 0
              ? `Shift masuk dimulai dalam ${diff} menit. Jangan lupa tekan tombol Clock-In dengan GPS aktif.`
              : diff === 0
                ? `Waktu masuk kerja telah tiba. Segera tekan tombol Clock-In sekarang.`
                : `Sudah lewat ${Math.abs(diff)} menit dari jam masuk dan Anda belum menekan tombol Clock-In.`;
          void dispatchNotification(title, body, `gkk-clockin-${today}`);
        }
      }

      // Pengingat Clock-Out berulang hanya bila sudah Clock-In hari ini namun belum tekan Clock-Out
      if (
        hasClockedInToday &&
        !hasClockedOutToday &&
        mins >= endWindowStart &&
        mins <= endWindowEnd
      ) {
        const lastSent = Number(lastSentMap[outKey] || 0);
        if (nowMs - lastSent >= intervalMs) {
          lastSentMap[outKey] = nowMs;
          localStorage.setItem(STORAGE_LAST_SENT_KEY, JSON.stringify(lastSentMap));
          const diff = endMins - mins;
          const title =
            diff > 0
              ? `Pengingat Clock-Out (${settings.workEndTime})`
              : `Belum Clock-Out! (Jadwal ${settings.workEndTime})`;
          const body =
            diff > 0
              ? `Jam pulang tiba dalam ${diff} menit. Jangan lupa tekan tombol Clock-Out sebelum pulang.`
              : diff === 0
                ? `Jam pulang kerja telah tiba. Silakan tekan tombol Clock-Out sekarang.`
                : `Sudah lewat ${Math.abs(diff)} menit dari jam pulang dan Anda belum menekan tombol Clock-Out.`;
          void dispatchNotification(title, body, `gkk-clockout-${today}`);
        }
      }
    };

    checkAndNotify();
    const timer = window.setInterval(checkAndNotify, 30000);
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        checkAndNotify();
      }
    };
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [
    dispatchNotification,
    hasClockedInToday,
    hasClockedOutToday,
    isSupported,
    repeatIntervalMinutes,
    settings,
    skipRemindersToday,
    userOptIn,
  ]);

  const upcomingShiftBanner = useMemo(() => {
    if (!settings || !settings.pushReminderEnabled || !userOptIn || skipRemindersToday) {
      return null;
    }
    const offset = settings.reminderMinutesBefore ?? 15;
    const startMins = parseTimeToMinutes(settings.workStartTime);
    const endMins = parseTimeToMinutes(settings.workEndTime);
    const isWeekend = todayDow === 0 || todayDow === 6;

    if (
      !isWeekend &&
      !hasClockedInToday &&
      nowMinutes >= startMins - offset &&
      nowMinutes <= startMins + 120
    ) {
      const diff = startMins - nowMinutes;
      if (diff > 0) {
        return `Pengingat Clock-In: shift masuk (${settings.workStartTime}) dimulai dalam ${diff} menit. Segera lakukan absen masuk.`;
      }
      if (diff === 0) {
        return `Waktunya Clock-In (${settings.workStartTime})! Anda belum menekan tombol masuk.`;
      }
      return `Anda belum Clock-In! Sudah lewat ${Math.abs(diff)} menit dari jam masuk (${settings.workStartTime}).`;
    }

    if (
      hasClockedInToday &&
      !hasClockedOutToday &&
      nowMinutes >= endMins - offset &&
      nowMinutes <= endMins + 180
    ) {
      const diff = endMins - nowMinutes;
      if (diff > 0) {
        return `Pengingat Clock-Out: jam pulang (${settings.workEndTime}) tiba dalam ${diff} menit.`;
      }
      if (diff === 0) {
        return `Waktunya Clock-Out (${settings.workEndTime})! Anda belum menekan tombol pulang.`;
      }
      return `Anda belum Clock-Out! Sudah lewat ${Math.abs(diff)} menit dari jam pulang (${settings.workEndTime}).`;
    }

    return null;
  }, [
    hasClockedInToday,
    hasClockedOutToday,
    nowMinutes,
    settings,
    skipRemindersToday,
    todayDow,
    userOptIn,
  ]);

  return {
    isSupported,
    permission,
    userOptIn,
    upcomingShiftBanner,
    skipRemindersToday,
    skipReason,
    repeatIntervalMinutes,
    requestPermission,
    toggleUserOptIn,
    sendTestNotification,
  };
}
