import React, { useEffect, useState } from 'react';
import {
  Wifi,
  WifiOff,
  X,
  RotateCcw,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Radio,
  ShieldCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../lib/firebase';

interface WifiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviceId: string;
  isDeviceOffline?: boolean;
}

interface DeviceWifiTelemetry {
  wifiSsid: string;
  ipAddress: string;
  wifiRssi: number | null;
  wifiStatus: string;
  wifiMessage: string;
  cmdPending: boolean;
  fbOffline: boolean;
}

export default function WifiConfigModal({
  isOpen,
  onClose,
  deviceId,
  isDeviceOffline = false
}: WifiConfigModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [localError, setLocalError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [wifiInfo, setWifiInfo] = useState<DeviceWifiTelemetry>({
    wifiSsid: '',
    ipAddress: '',
    wifiRssi: null,
    wifiStatus: '',
    wifiMessage: '',
    cmdPending: false,
    fbOffline: isDeviceOffline
  });

  useEffect(() => {
    if (!isOpen) return;
    setLocalError('');
    setConfirmReset(false);
  }, [isOpen, deviceId]);

  useEffect(() => {
    if (!isOpen || !deviceId) return;

    const devRef = ref(rtdb, deviceId);
    const unsub = onValue(devRef, snapshot => {
      const data = snapshot.val();
      if (!data || typeof data !== 'object') return;
      const rawStatus = String(data.status || '').trim().toLowerCase();
      setWifiInfo({
        wifiSsid: data.wifi_ssid ? String(data.wifi_ssid) : '',
        ipAddress: data.ip_address ? String(data.ip_address) : '',
        wifiRssi:
          data.wifi_rssi !== undefined && data.wifi_rssi !== null && !isNaN(Number(data.wifi_rssi))
            ? Number(data.wifi_rssi)
            : null,
        wifiStatus: data.wifi_status ? String(data.wifi_status) : '',
        wifiMessage: data.wifi_message ? String(data.wifi_message) : '',
        cmdPending: Boolean(data.wifi_cmd_pending),
        fbOffline: rawStatus === 'offline'
      });
    });

    return () => unsub();
  }, [isOpen, deviceId]);

  const isResetReadyForHotspot =
    wifiInfo.fbOffline && wifiInfo.wifiStatus === 'resetting' && !wifiInfo.cmdPending;

  const effectiveOffline = isDeviceOffline || wifiInfo.fbOffline;

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 2000);
    } catch {
      // ignore
    }
  };

  const getRssiMeta = (rssi: number | null) => {
    if (rssi === null) return null;
    if (rssi >= -60) return { label: `Kuat (${rssi} dBm)`, cls: 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]' };
    if (rssi >= -75) return { label: `Sedang (${rssi} dBm)`, cls: 'bg-[#FEF3C7] text-[#B45309] border-[#FCD34D]' };
    return { label: `Lemah (${rssi} dBm)`, cls: 'bg-[#FEE2E2] text-[#DC2626] border-[#FCA5A5]' };
  };

  const handleRemoteResetWifi = async () => {
    if (!deviceId) return;
    setLocalError('');
    setSubmitting(true);
    try {
      await update(ref(rtdb, deviceId), {
        wifi_cmd_pending: true,
        wifi_command: {
          action: 'reset_wifi',
          requestedAt: Date.now()
        },
        wifi_status: 'resetting',
        wifi_message: 'Perintah reset WiFi dikirim. Menunggu ESP32 membuka hotspot Setup_CarbonSense...'
      });
      setConfirmReset(false);
    } catch (err: any) {
      setLocalError(err?.message || 'Gagal mengirim perintah reset WiFi ke Firebase.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async () => {
    if (!deviceId) return;
    setLocalError('');
    try {
      await update(ref(rtdb, deviceId), {
        wifi_cmd_pending: false,
        wifi_command: null,
        wifi_status: 'connected',
        wifi_message: ''
      });
    } catch {
      // ignore
    }
  };

  const rssiMeta = getRssiMeta(wifiInfo.wifiRssi);
  const isWaitingEsp = submitting || wifiInfo.cmdPending;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-3 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/55"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 14 }}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 shadow-2xl relative z-10 custom-scrollbar"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                    effectiveOffline
                      ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]'
                      : 'bg-[#E0F2FE] text-[#0284C7] border-[#BAE6FD]'
                  }`}
                >
                  {effectiveOffline ? <WifiOff className="w-5 h-5" /> : <Wifi className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-extrabold text-[#0F172A] leading-tight">
                    Reset WiFi &amp; Setup ESP32
                  </h3>
                  <p className="text-xs text-[#475569] mt-0.5 truncate">
                    Perangkat: <strong className="font-mono text-[#0284C7]">{deviceId || '—'}</strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal WiFi"
                className="w-10 h-10 -mr-1 -mt-1 rounded-xl flex items-center justify-center bg-slate-50 hover:bg-slate-200/80 text-[#475569] hover:text-[#0F172A] transition cursor-pointer shrink-0 select-none"
                title="Tutup"
              >
                <X className="w-5 h-5 pointer-events-none" />
              </button>
            </div>

            {/* Live Connection Summary Strip */}
            <div className="mt-4 p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#475569] flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-[#0284C7]" />
                  Status Koneksi Saat Ini
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                    effectiveOffline
                      ? 'bg-[#FEF2F2] text-[#DC2626] border-[#FCA5A5]'
                      : 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]'
                  }`}
                >
                  {effectiveOffline ? 'OFFLINE' : 'ONLINE'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <div className="px-3 py-2 rounded-xl bg-white border border-slate-200">
                  <div className="text-[10px] text-[#64748B] font-semibold">WiFi Aktif</div>
                  <div className="font-bold text-[#0F172A] truncate mt-0.5">
                    {wifiInfo.wifiSsid || (effectiveOffline ? 'Tidak terhubung' : 'Belum terbaca')}
                  </div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white border border-slate-200">
                  <div className="text-[10px] text-[#64748B] font-semibold">IP Lokal / Sinyal</div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <span className="font-mono font-bold text-[#0F172A]">
                      {wifiInfo.ipAddress || '—'}
                    </span>
                    {rssiMeta && (
                      <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${rssiMeta.cls}`}>
                        {rssiMeta.label}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Live Feedback Banner */}
            {(wifiInfo.wifiMessage || localError || isResetReadyForHotspot) && (
              <div
                className={`mt-3 p-3 rounded-2xl border text-xs flex items-start justify-between gap-2.5 ${
                  localError
                    ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                    : isResetReadyForHotspot
                    ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#15803D]'
                    : 'bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {localError ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : isResetReadyForHotspot ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : isWaitingEsp ? (
                    <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span className="font-semibold leading-relaxed">
                    {localError ||
                      (isResetReadyForHotspot
                        ? 'ESP32 sudah mereset WiFi dan membuka hotspot Setup_CarbonSense! Sambungkan HP/Laptop ke Setup_CarbonSense lalu buka 192.168.4.1 untuk memilih WiFi baru.'
                        : wifiInfo.wifiMessage)}
                  </span>
                </div>
                {isWaitingEsp && !submitting && (
                  <button
                    type="button"
                    onClick={handleCancelPending}
                    className="px-2 py-1 rounded-lg bg-white/80 hover:bg-white border border-slate-300 text-[10px] font-bold text-[#475569] shrink-0 cursor-pointer"
                  >
                    Batalkan
                  </button>
                )}
              </div>
            )}

            {/* Dedicated Reset WiFi ESP32 Action */}
            <div className="mt-4 p-4 rounded-2xl bg-[#FFF5F5] border border-[#FECACA] space-y-3">
              <div>
                <p className="text-xs font-extrabold text-[#991B1B]">
                  Reset WiFi ESP32 dari Aplikasi
                </p>
                <p className="text-[11px] text-[#7F1D1D] mt-0.5 leading-relaxed">
                  Menghapus WiFi tersimpan di ESP32 agar alat otomatis membuka hotspot{' '}
                  <strong className="font-mono">Setup_CarbonSense</strong> untuk mengatur WiFi baru.
                  {effectiveOffline && (
                    <span>
                      {' '}
                      (Saat alat sedang Offline, tekan tahan tombol <strong>BOOT</strong> di ESP32 selama 3 detik atau sambungkan langsung ke hotspot di bawah.)
                    </span>
                  )}
                </p>
              </div>

              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  disabled={isWaitingEsp || effectiveOffline}
                  className="w-full py-3 px-4 rounded-xl bg-[#DC2626] hover:bg-red-700 disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
                >
                  {isWaitingEsp ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Mengirim Perintah Reset ke ESP32...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-4 h-4" />
                      <span>Reset WiFi ESP32 Sekarang</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-white border border-[#FCA5A5] space-y-2.5">
                  <p className="text-xs text-[#991B1B] font-semibold">
                    Yakin ingin mereset WiFi pada <strong className="font-mono">{deviceId}</strong>? Alat akan memutus WiFi saat ini dan membuka hotspot{' '}
                    <strong className="font-mono">Setup_CarbonSense</strong>.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="flex-1 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-[#475569] cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoteResetWifi}
                      disabled={submitting}
                      className="flex-1 py-2 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      Ya, Reset WiFi ESP32
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Hotspot Setup_CarbonSense Portal Credentials & Steps */}
            <div className="mt-4 space-y-3">
              <div className="p-3.5 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-2.5">
                <p className="text-xs font-extrabold text-[#0369A1]">
                  Setup WiFi Baru via Portal ESP32 (WiFiManager)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200">
                    <div className="min-w-0">
                      <div className="text-[10px] text-[#64748B]">Nama WiFi (AP)</div>
                      <div className="font-mono font-extrabold text-[#0F172A] truncate">
                        Setup_CarbonSense
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('ap', 'Setup_CarbonSense')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-[#0284C7] cursor-pointer shrink-0"
                      title="Salin SSID"
                    >
                      {copiedKey === 'ap' ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200">
                    <div className="min-w-0">
                      <div className="text-[10px] text-[#64748B]">Password AP</div>
                      <div className="font-mono font-extrabold text-[#0F172A] truncate">
                        carbonsense123
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText('pass', 'carbonsense123')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-[#0284C7] cursor-pointer shrink-0"
                      title="Salin Password"
                    >
                      {copiedKey === 'pass' ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <a
                    href="http://192.168.4.1"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[160px] py-2.5 px-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka Portal AP (192.168.4.1)</span>
                  </a>
                  {wifiInfo.ipAddress && !effectiveOffline && (
                    <a
                      href={`http://${wifiInfo.ipAddress}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-[160px] py-2.5 px-3 rounded-xl bg-white hover:bg-slate-50 border border-[#0284C7]/40 text-[#0284C7] font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Portal Lokal ({wifiInfo.ipAddress})</span>
                    </a>
                  )}
                </div>
              </div>

              <ol className="space-y-1.5 text-xs text-[#334155] list-decimal list-inside bg-[#F8FAFC] p-3.5 rounded-2xl border border-slate-200 leading-relaxed">
                <li>
                  Klik tombol <strong>Reset WiFi ESP32 Sekarang</strong> di atas (atau tahan tombol fisik{' '}
                  <strong className="font-mono text-[#0F172A]">BOOT</strong> 3 detik jika alat offline).
                </li>
                <li>
                  Sambungkan HP/Laptop ke WiFi{' '}
                  <strong className="font-mono text-[#0F172A]">Setup_CarbonSense</strong> (password:{' '}
                  <strong className="font-mono text-[#0F172A]">carbonsense123</strong>).
                </li>
                <li>
                  Buka <strong>http://192.168.4.1</strong>, pilih <strong>Configure WiFi</strong>, lalu masukkan WiFi <strong>2.4 GHz</strong> Anda dan tekan <strong>Save</strong>.
                </li>
              </ol>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
