// Cross-device Push Notification, Haptic Vibration & Alert Audio helper (Desktop PC + Mobile Android/iOS)

export type PushPermissionState = NotificationPermission | 'unsupported';

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): PushPermissionState {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(async (reg) => {
        try {
          await navigator.serviceWorker.ready;
        } catch {
          // ignore readiness wait error
        }
        return reg;
      })
      .catch((err) => {
        console.warn('Service worker registration unavailable:', err);
        swRegistrationPromise = null;
        return null;
      });
  }

  return swRegistrationPromise;
}

export async function requestPushNotificationPermission(): Promise<PushPermissionState> {
  if (!isNotificationSupported()) return 'unsupported';

  // Register Service Worker in parallel so Android Chrome & PWAs can use showNotification()
  registerNotificationServiceWorker().catch(() => {});

  try {
    const result = await Notification.requestPermission();
    window.dispatchEvent(new CustomEvent('cs-push-permission-changed', { detail: result }));
    return result;
  } catch (err) {
    console.warn('Failed to request notification permission:', err);
    return Notification.permission;
  }
}

export function triggerDeviceVibration(severity: 'warning' | 'danger' | 'info' = 'warning') {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (severity === 'danger') {
        navigator.vibrate([300, 120, 300, 120, 450]);
      } else if (severity === 'warning') {
        navigator.vibrate([200, 100, 200]);
      } else {
        navigator.vibrate(120);
      }
    }
  } catch {
    // ignore unsupported vibration API
  }
}

export function playAnomalyAlertSound(severity: 'warning' | 'danger' = 'warning') {
  try {
    if (localStorage.getItem('cs_alert_sound_muted') === 'true') return;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const tones = severity === 'danger' ? [880, 660, 880] : [740, 880];

    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = severity === 'danger' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.2);

      gain.gain.setValueAtTime(0.001, now + idx * 0.2);
      gain.gain.exponentialRampToValueAtTime(severity === 'danger' ? 0.14 : 0.09, now + idx * 0.2 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.2 + 0.17);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.2);
      osc.stop(now + idx * 0.2 + 0.18);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, tones.length * 220 + 200);
  } catch {
    // Autoplay may be blocked before first user interaction
  }
}

export interface SystemPushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  severity?: 'warning' | 'danger' | 'info';
  requireInteraction?: boolean;
}

export async function sendSystemPushNotification(payload: SystemPushPayload): Promise<boolean> {
  const severity = payload.severity || 'warning';
  triggerDeviceVibration(severity);

  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: payload.body,
    icon: '/icon-192.svg',
    badge: '/icon-192.svg',
    tag: payload.tag || 'carbonsense-gas-anomaly',
    renotify: true,
    requireInteraction: payload.requireInteraction ?? severity === 'danger',
    vibrate: severity === 'danger' ? [300, 120, 300, 120, 450] : [200, 100, 200],
    data: { url: payload.url || '/dashboard' }
  };

  // 1. Prefer ServiceWorkerRegistration.showNotification (works on Android Mobile, iOS PWA, AND Desktop)
  try {
    const reg =
      (await registerNotificationServiceWorker()) ||
      ('serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined);
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(payload.title, options);
      return true;
    }
  } catch (swErr) {
    console.warn('SW showNotification failed, falling back to window.Notification:', swErr);
  }

  // 2. Desktop fallback: standard Notification constructor
  try {
    const notif = new Notification(payload.title, options);
    notif.onclick = () => {
      window.focus();
      if (payload.url && window.location.pathname !== payload.url) {
        window.location.href = payload.url;
      }
      notif.close();
    };
    return true;
  } catch (err) {
    console.warn('window.Notification fallback failed:', err);
    return false;
  }
}
