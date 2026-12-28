import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Bell,
  BellRing,
  AlertTriangle,
  ShieldAlert,
  X,
  ArrowRight,
  Volume2,
  VolumeX
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../lib/firebase';
import { api } from '../lib/api';
import {
  getNotificationPermission,
  isNotificationSupported,
  playAnomalyAlertSound,
  registerNotificationServiceWorker,
  requestPushNotificationPermission,
  sendSystemPushNotification,
  PushPermissionState
} from '../lib/notifications';

interface GasAnomalyAlert {
  deviceId: string;
  roomName: string;
  ppm: number;
  severity: 'warning' | 'danger';
  detectedAt: string;
  isTest?: boolean;
}

interface DeviceMonitorTracker {
  initialLoaded: boolean;
  lastPing: any;
  lastPpm: number | null;
  lastSeverity: 'safe' | 'warning' | 'danger';
  lastNotifiedAt: number;
}

const WARNING_THRESHOLD = 700;
const DANGER_THRESHOLD = 1200;
const DANGER_COOLDOWN_MS = 60 * 1000;
const WARNING_COOLDOWN_MS = 120 * 1000;

export function isDeviceOnboarded(devId: string): boolean {
  if (!devId) return false;
  return localStorage.getItem(`cs_device_onboarding_completed_${devId}`) === 'true';
}

function getRoomLabelForDevice(devId: string): string {
  try {
    const raw = localStorage.getItem(`cs_ai_personality_${devId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.lokasi) return String(parsed.lokasi);
    }
  } catch {
    // ignore
  }
  return `Ruangan (${devId})`;
}

export default function GasAnomalyNotifier({ email }: { email: string }) {
  const navigate = useNavigate();
  const location = useLocation();

  const [ownedDevices, setOwnedDevices] = useState<{ id: string; sqlStatus: string }[]>([]);
  const [activeAlerts, setActiveAlerts] = useState<GasAnomalyAlert[]>([]);
  const [permission, setPermission] = useState<PushPermissionState>(() => getNotificationPermission());
  const [showPermissionPrompt, setShowPermissionPrompt] = useState<boolean>(() => {
    if (!isNotificationSupported()) return false;
    if (getNotificationPermission() !== 'default') return false;
    return sessionStorage.getItem('cs_push_prompt_dismissed') !== 'true';
  });
  const [soundMuted, setSoundMuted] = useState<boolean>(
    () => localStorage.getItem('cs_alert_sound_muted') === 'true'
  );
  const [onboardingVersion, setOnboardingVersion] = useState<number>(0);

  const trackersRef = useRef<Record<string, DeviceMonitorTracker>>({});

  // Register Service Worker early on both Desktop & Mobile
  useEffect(() => {
    registerNotificationServiceWorker().catch(() => {});

    const onPermChanged = () => {
      const next = getNotificationPermission();
      setPermission(next);
      if (next !== 'default') {
        setShowPermissionPrompt(false);
      }
    };
    const onOnboarded = () => {
      setOnboardingVersion(v => v + 1);
    };
    window.addEventListener('cs-push-permission-changed', onPermChanged);
    window.addEventListener('cs-device-onboarded', onOnboarded);
    return () => {
      window.removeEventListener('cs-push-permission-changed', onPermChanged);
      window.removeEventListener('cs-device-onboarded', onOnboarded);
    };
  }, []);

  // Re-evaluate onboarded devices when navigating between pages
  useEffect(() => {
    setOnboardingVersion(v => v + 1);
    setActiveAlerts(prev => prev.filter(a => a.isTest || isDeviceOnboarded(a.deviceId)));
  }, [location.pathname]);

  // Load all devices owned by the logged-in user
  useEffect(() => {
    if (!email) return;
    let cancelled = false;

    const loadDevices = async () => {
      try {
        const list = await api.devices.list(email);
        if (cancelled) return;
        if (Array.isArray(list) && list.length > 0) {
          setOwnedDevices(list.map(d => ({ id: d.id, sqlStatus: d.status || 'Offline' })));
          return;
        }
      } catch {
        // Fallback to active devices in localStorage when backend unreachable
      }

      try {
        const activeStr = localStorage.getItem('cs_active_devices');
        const parsed = activeStr ? JSON.parse(activeStr) : [];
        if (!cancelled && Array.isArray(parsed) && parsed.length > 0) {
          setOwnedDevices(parsed.map((id: string) => ({ id, sqlStatus: 'Online' })));
        }
      } catch {
        // ignore
      }
    };

    loadDevices();
    const interval = setInterval(loadDevices, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [email]);

  const fireAnomalyNotification = (alert: GasAnomalyAlert) => {
    // 1. Always display sleek responsive In-App Toast Popup (Desktop & Mobile)
    setActiveAlerts(prev => {
      const others = prev.filter(a => a.deviceId !== alert.deviceId);
      return [alert, ...others].slice(0, 2);
    });

    // Auto-dismiss test simulation toast cleanly after 8s
    if (alert.isTest) {
      setTimeout(() => {
        setActiveAlerts(prev => prev.filter(a => !(a.deviceId === alert.deviceId && a.isTest)));
      }, 8000);
    }

    // 2. Audible chime
    playAnomalyAlertSound(alert.severity);

    // 3. Native OS / Browser Push Notification (via Service Worker for Mobile Android/iOS PWA + Desktop)
    const isDanger = alert.severity === 'danger';
    sendSystemPushNotification({
      title: isDanger
        ? `BAHAYA GAS KRITIS (${alert.ppm} PPM) — ${alert.roomName}`
        : `Peringatan Anomali Gas (${alert.ppm} PPM) — ${alert.roomName}`,
      body: isDanger
        ? `Alat ${alert.deviceId} mendeteksi kadar gas berbahaya (${alert.ppm} PPM)! Segera buka ventilasi, matikan sumber gas, dan evakuasi.`
        : `Alat ${alert.deviceId} mendeteksi peningkatan gas (${alert.ppm} PPM — Waspada). Periksa ruangan dan buka sirkulasi udara.`,
      tag: `carbonsense-anomaly-${alert.deviceId}`,
      url: '/dashboard',
      severity: alert.severity,
      requireInteraction: isDanger
    }).catch(() => {});
  };

  // Listen to custom test/manual push trigger events (e.g. from Dashboard Bell button)
  useEffect(() => {
    const onManualTrigger = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      fireAnomalyNotification({
        deviceId: detail.deviceId || 'CS-TEST',
        roomName: detail.roomName || 'Simulasi Notifikasi',
        ppm: Number(detail.ppm ?? 850),
        severity: detail.severity === 'danger' ? 'danger' : 'warning',
        detectedAt: new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        }),
        isTest: Boolean(detail.isTest)
      });
    };

    window.addEventListener('cs-gas-anomaly-notify', onManualTrigger);
    return () => window.removeEventListener('cs-gas-anomaly-notify', onManualTrigger);
  }, []);

  // Subscribe to Firebase RTDB ONLY for devices that have ALREADY completed onboarding
  const onboardedDevices = ownedDevices.filter(d => isDeviceOnboarded(d.id));
  const deviceListKey = `${onboardingVersion}|${onboardedDevices.map(d => `${d.id}:${d.sqlStatus}`).join('|')}`;
  useEffect(() => {
    if (onboardedDevices.length === 0) {
      setActiveAlerts(prev => prev.filter(a => a.isTest));
      return;
    }

    const unsubscribes: (() => void)[] = [];

    for (const dev of onboardedDevices) {
      const devId = dev.id;
      const devRef = ref(rtdb, devId);

      const unsub = onValue(
        devRef,
        (snapshot) => {
          const data = snapshot.val();
          if (!data || typeof data !== 'object') return;

          const rawMq135 =
            data.mq135_ppm ?? data.nilai_mq135 ?? data.mq135 ?? data.nilai_ppm ?? data.ppm;
          const mq135Val =
            rawMq135 !== undefined && rawMq135 !== '--' && rawMq135 !== null && !isNaN(Number(rawMq135))
              ? Math.round(Number(rawMq135))
              : null;
          const rawMq4 =
            data.mq4_ppm ?? data.nilai_mq4 ?? data.mq4 ?? data.lpg_ppm ?? data.nilai_lpg ?? data.lpg;
          const mq4Val =
            rawMq4 !== undefined && rawMq4 !== '--' && rawMq4 !== null && !isNaN(Number(rawMq4))
              ? Math.round(Number(rawMq4))
              : null;
          const ppmVal =
            mq135Val !== null || mq4Val !== null ? Math.max(mq135Val ?? 0, mq4Val ?? 0) : null;
          const pingVal = data.ping;
          const rawStatus = String(data.status || '').trim().toLowerCase();
          const isExplicitOffline = rawStatus === 'offline';

          const prev = trackersRef.current[devId];
          const now = Date.now();

          if (!prev) {
            // Initial snapshot: establish baseline; only trigger immediately if device is NOT Offline in both SQL & Firebase
            const initSeverity: 'safe' | 'warning' | 'danger' =
              isExplicitOffline || ppmVal === null
                ? 'safe'
                : ppmVal > DANGER_THRESHOLD || rawStatus === 'bahaya'
                ? 'danger'
                : ppmVal > WARNING_THRESHOLD
                ? 'warning'
                : 'safe';

            const shouldNotifyOnInitial =
              !isExplicitOffline && dev.sqlStatus !== 'Offline' && initSeverity !== 'safe';

            trackersRef.current[devId] = {
              initialLoaded: true,
              lastPing: pingVal,
              lastPpm: ppmVal,
              lastSeverity: shouldNotifyOnInitial ? initSeverity : 'safe',
              lastNotifiedAt: shouldNotifyOnInitial ? now : 0
            };

            if (shouldNotifyOnInitial && ppmVal !== null) {
              fireAnomalyNotification({
                deviceId: devId,
                roomName: getRoomLabelForDevice(devId),
                ppm: ppmVal,
                severity: initSeverity as 'warning' | 'danger',
                detectedAt: new Date(now).toLocaleTimeString('id-ID', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit'
                })
              });
            }
            return;
          }

          const hasLiveUpdate =
            (pingVal !== undefined && pingVal !== prev.lastPing) ||
            (ppmVal !== null && ppmVal !== prev.lastPpm);

          prev.lastPing = pingVal;
          prev.lastPpm = ppmVal;

          if (isExplicitOffline || ppmVal === null) {
            prev.lastSeverity = 'safe';
            setActiveAlerts(curr => curr.filter(a => a.deviceId !== devId));
            return;
          }

          const nextSeverity: 'safe' | 'warning' | 'danger' =
            ppmVal > DANGER_THRESHOLD || rawStatus === 'bahaya'
              ? 'danger'
              : ppmVal > WARNING_THRESHOLD
              ? 'warning'
              : 'safe';

          if (nextSeverity === 'safe') {
            prev.lastSeverity = 'safe';
            setActiveAlerts(curr => curr.filter(a => a.deviceId !== devId));
            return;
          }

          const escalated =
            (prev.lastSeverity === 'safe' && (nextSeverity === 'warning' || nextSeverity === 'danger')) ||
            (prev.lastSeverity === 'warning' && nextSeverity === 'danger');

          const cooldown = nextSeverity === 'danger' ? DANGER_COOLDOWN_MS : WARNING_COOLDOWN_MS;
          const cooldownElapsed = now - prev.lastNotifiedAt >= cooldown;

          if (hasLiveUpdate && (escalated || cooldownElapsed)) {
            prev.lastSeverity = nextSeverity;
            prev.lastNotifiedAt = now;

            fireAnomalyNotification({
              deviceId: devId,
              roomName: getRoomLabelForDevice(devId),
              ppm: ppmVal,
              severity: nextSeverity,
              detectedAt: new Date(now).toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })
            });
          } else {
            // Keep live PPM value fresh if the popup for this device is already visible
            setActiveAlerts(curr =>
              curr.map(a =>
                a.deviceId === devId ? { ...a, ppm: ppmVal, severity: nextSeverity } : a
              )
            );
          }
        },
        (err) => {
          console.error(`GasAnomalyNotifier Firebase error (${devId}):`, err);
        }
      );

      unsubscribes.push(unsub);
    }

    return () => {
      unsubscribes.forEach(fn => fn());
    };
  }, [deviceListKey]);

  const handleEnablePush = async () => {
    const res = await requestPushNotificationPermission();
    setPermission(res);
    setShowPermissionPrompt(false);

    if (res === 'granted') {
      sendSystemPushNotification({
        title: 'Notifikasi Push CarbonSense Aktif',
        body: 'Anda akan langsung menerima popup peringatan di perangkat ini jika terjadi anomali gas.',
        tag: 'carbonsense-push-ready',
        url: '/dashboard',
        severity: 'info',
        requireInteraction: false
      }).catch(() => {});
    }
  };

  const handleDismissPrompt = () => {
    sessionStorage.setItem('cs_push_prompt_dismissed', 'true');
    setShowPermissionPrompt(false);
  };

  const handleToggleMute = () => {
    const next = !soundMuted;
    setSoundMuted(next);
    localStorage.setItem('cs_alert_sound_muted', next ? 'true' : 'false');
  };

  const handleOpenDeviceDashboard = (devId: string) => {
    // Never allow opening Dashboard for an unonboarded device
    if (!isDeviceOnboarded(devId)) {
      setActiveAlerts(prev => prev.filter(a => a.deviceId !== devId));
      navigate(`/onboarding?deviceId=${encodeURIComponent(devId)}`);
      return;
    }

    // Keep ONLY onboarded devices in cs_active_devices so unonboarded devices never leak into Dashboard
    try {
      const existing = JSON.parse(localStorage.getItem('cs_active_devices') || '[]');
      const onboardedOnly = Array.isArray(existing)
        ? existing.filter((d: string) => typeof d === 'string' && isDeviceOnboarded(d))
        : [];
      const updated = [devId, ...onboardedOnly.filter((d: string) => d !== devId)];
      localStorage.setItem('cs_active_devices', JSON.stringify(updated));
    } catch {
      localStorage.setItem('cs_active_devices', JSON.stringify([devId]));
    }
    setActiveAlerts(prev => prev.filter(a => a.deviceId !== devId));
    if (location.pathname !== '/dashboard') {
      navigate('/dashboard');
    } else {
      window.location.reload();
    }
  };

  return (
    <>
      {/* Sleek Compact Real-Time Gas Anomaly Toast Stack (Desktop & Mobile, positioned cleanly below navbar) */}
      <div
        aria-live="assertive"
        className="fixed top-[72px] sm:top-[80px] inset-x-3 sm:inset-x-auto sm:right-5 sm:w-[350px] z-[500] space-y-2 pointer-events-none"
      >
        <AnimatePresence>
          {activeAlerts.length > 1 && (
            <motion.div
              key="dismiss-all-bar"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="flex justify-end pointer-events-auto"
            >
              <button
                type="button"
                onClick={() => setActiveAlerts([])}
                className="px-2.5 py-1 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white text-[10px] font-bold shadow-md backdrop-blur-sm transition cursor-pointer"
              >
                Tutup Semua ({activeAlerts.length})
              </button>
            </motion.div>
          )}
          {activeAlerts.map(alert => {
            const isDanger = alert.severity === 'danger';
            return (
              <motion.div
                key={alert.deviceId}
                initial={{ opacity: 0, x: 24, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 24, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                className={`pointer-events-auto rounded-2xl bg-white/98 backdrop-blur-md border border-slate-200/90 border-l-4 shadow-xl shadow-slate-900/12 p-3 sm:p-3.5 ${
                  isDanger ? 'border-l-[#DC2626]' : 'border-l-[#F59E0B]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isDanger
                        ? 'bg-[#FEE2E2] text-[#DC2626]'
                        : 'bg-[#FEF3C7] text-[#D97706]'
                    }`}
                  >
                    {isDanger ? (
                      <ShieldAlert className="w-4 h-4 animate-pulse" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide ${
                            isDanger
                              ? 'bg-[#DC2626] text-white'
                              : 'bg-[#FEF3C7] text-[#B45309]'
                          }`}
                        >
                          {isDanger ? 'Bahaya' : 'Waspada'} • {alert.ppm} PPM
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{alert.detectedAt}</span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={handleToggleMute}
                          className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-[#0F172A] transition cursor-pointer"
                          title={soundMuted ? 'Aktifkan suara alarm' : 'Bisukan suara alarm'}
                        >
                          {soundMuted ? (
                            <VolumeX className="w-3.5 h-3.5" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveAlerts(prev => prev.filter(a => a.deviceId !== alert.deviceId))
                          }
                          className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-[#0F172A] transition cursor-pointer"
                          title="Tutup notifikasi"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs font-extrabold text-[#0F172A] truncate mt-1">
                      {alert.roomName}{' '}
                      <span className="font-mono font-semibold text-[11px] text-[#475569]">
                        ({alert.deviceId})
                      </span>
                    </p>
                    <p className="text-[11px] text-[#475569] leading-snug mt-0.5">
                      {isDanger
                        ? 'Buka ventilasi, matikan sumber gas, dan segera evakuasi ruangan.'
                        : 'Kadar gas meningkat (> 700 PPM). Periksa ruangan & buka sirkulasi.'}
                    </p>

                    {location.pathname !== '/dashboard' && !alert.isTest && (
                      <div className="mt-2 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => handleOpenDeviceDashboard(alert.deviceId)}
                          className={`px-2.5 py-1 rounded-lg text-white font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer ${
                            isDanger
                              ? 'bg-[#DC2626] hover:bg-red-700'
                              : 'bg-[#D97706] hover:bg-[#B45309]'
                          }`}
                        >
                          <span>Pantau</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* One-Click Push Notification Permission Prompt (Desktop & Mobile) */}
      <AnimatePresence>
        {showPermissionPrompt && permission === 'default' && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="fixed bottom-4 inset-x-3 sm:inset-x-auto sm:left-5 sm:w-[360px] z-[500]"
          >
            <div className="bg-white rounded-2xl p-4 border-2 border-[#0284C7]/40 shadow-2xl flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/30 text-[#0284C7] flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                  Aktifkan Notifikasi Push Anomali Gas
                </h4>
                <p className="text-[11px] text-[#475569] mt-0.5 leading-relaxed">
                  Terima popup peringatan otomatis di PC &amp; HP setiap kali kadar gas melampaui batas aman, meski tab diminimalkan.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleEnablePush}
                    className="px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>Aktifkan Sekarang</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDismissPrompt}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#475569] font-bold text-xs transition-colors cursor-pointer"
                  >
                    Nanti
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissPrompt}
                className="text-slate-400 hover:text-[#0F172A] cursor-pointer shrink-0"
                aria-label="Tutup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
