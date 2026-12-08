import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Database, Cpu, Check, ChevronRight, User, Plus, X, Home, Settings as SettingsIcon, MessageCircle, ShoppingBag, ShieldCheck, Clock } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, DeviceOrder } from '../lib/api';

export default function SelectDevice() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [devices, setDevices] = useState<{ id: string; status: string }[]>([]);
  const [selectedDevices, setSelectedDevices] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSimpleMode, setIsSimpleMode] = useState<boolean>(() => {
    return localStorage.getItem('cs_simple_mode') === 'true';
  });

  // Manual bind modal state
  const [showBindModal, setShowBindModal] = useState(false);
  const [manualDeviceId, setManualDeviceId] = useState('');
  const [bindLoading, setBindLoading] = useState(false);
  const [bindError, setBindError] = useState('');

  // WhatsApp Order Modal state (Option A)
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [adminWaPhone, setAdminWaPhone] = useState<string>(
    (import.meta.env.VITE_ADMIN_WA_PHONE || '6285694813059').replace(/[^0-9]/g, '')
  );
  const [orderQty, setOrderQty] = useState<number>(1);
  const [orderRequestedIds, setOrderRequestedIds] = useState<string[]>(['']);
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [orderSubmitting, setOrderSubmitting] = useState<boolean>(false);
  const [orderError, setOrderError] = useState<string>('');
  const [orderSuccessMsg, setOrderSuccessMsg] = useState<string>('');
  const [pendingOrders, setPendingOrders] = useState<DeviceOrder[]>([]);

  const sanitizeRequestedId = (val: string) =>
    val.toUpperCase().replace(/\s+/g, '-').replace(/[.$#[\]/]/g, '');

  const updateOrderQty = (nextQty: number) => {
    const clamped = Math.max(1, Math.min(50, Number.isNaN(nextQty) ? 1 : nextQty));
    setOrderQty(clamped);
    setOrderRequestedIds(prev => {
      if (clamped === prev.length) return prev;
      if (clamped > prev.length) {
        return [...prev, ...Array(clamped - prev.length).fill('')];
      }
      return prev.slice(0, clamped);
    });
    setOrderError('');
  };

  const updateOrderRequestedId = (index: number, rawVal: string) => {
    const sanitized = sanitizeRequestedId(rawVal);
    setOrderRequestedIds(prev => {
      const next = Array.from({ length: Math.max(orderQty, index + 1) }, (_, i) => prev[i] || '');
      next[index] = sanitized;
      return next;
    });
    setOrderError('');
  };

  useEffect(() => {
    setOrderRequestedIds(prev => {
      if (prev.length === orderQty) return prev;
      if (orderQty > prev.length) {
        return [...prev, ...Array(orderQty - prev.length).fill('')];
      }
      return prev.slice(0, orderQty);
    });
  }, [orderQty]);

  const fetchUserPendingOrders = async (userEmail: string) => {
    try {
      const orders = await api.orders.list({ email: userEmail, status: 'pending' });
      setPendingOrders(orders);
    } catch (e) {
      console.error('Error fetching user pending orders:', e);
    }
  };

  const fetchUserDevices = async (userEmail: string) => {
    try {
      const myDevs = await api.devices.list(userEmail);
      const mapped = myDevs.map((d: any) => ({ id: d.id, status: d.status }));
      setDevices(mapped);
      setSelectedDevices(mapped.map((d: any) => d.id));
    } catch (e) {
      console.error('Error fetching user devices from MySQL:', e);
    }
    fetchUserPendingOrders(userEmail);
  };

  useEffect(() => {
    api.config
      .getAdminWhatsApp()
      .then((cfg) => {
        if (cfg?.phone) setAdminWaPhone(cfg.phone.replace(/[^0-9]/g, ''));
      })
      .catch(() => {
        // Keep fallback phone if config endpoint unavailable
      });

    const storedEmail = localStorage.getItem('cs_user_email');
    if (!storedEmail) {
      navigate('/login');
      return;
    }
    setEmail(storedEmail);

    const storedUser = localStorage.getItem('cs_user');
    if (storedUser) {
      try {
        const userObj = JSON.parse(storedUser);
        setUsername(userObj.username || '');
      } catch (e) {
        setUsername(storedEmail.split('@')[0]);
      }
    } else {
      setUsername(storedEmail.split('@')[0]);
    }

    const pendingDevice = localStorage.getItem('cs_pending_bind_device');

    if (pendingDevice) {
      api.devices.bind({ deviceId: pendingDevice, userEmail: storedEmail })
        .then(() => {
          localStorage.removeItem('cs_pending_bind_device');
          fetchUserDevices(storedEmail);
        })
        .catch(err => {
          console.error('Failed to auto-bind device from QR Code:', err);
          localStorage.removeItem('cs_pending_bind_device');
          setErrorMsg(
            err?.message ||
            `Perangkat ${pendingDevice} tidak dapat ditautkan karena belum didaftarkan untuk akun Anda oleh Admin.`
          );
          fetchUserDevices(storedEmail);
        });
    } else {
      fetchUserDevices(storedEmail);
    }
  }, [navigate]);

  const handleOpenOrderWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError('');

    const cleanedIds = Array.from({ length: orderQty }, (_, i) =>
      sanitizeRequestedId(orderRequestedIds[i] || '').trim()
    );

    // Check duplicate non-empty requested names within this order
    const seen = new Set<string>();
    for (const id of cleanedIds) {
      if (!id) continue;
      if (seen.has(id)) {
        setOrderError(`Request nama alat "${id}" tidak boleh sama dalam satu pesanan.`);
        return;
      }
      seen.add(id);
    }

    setOrderSubmitting(true);
    try {
      await api.orders.create({
        userEmail: email,
        quantity: orderQty,
        requestedNames: cleanedIds,
        notes: orderNotes.trim()
      });

      const cleanPhone = (adminWaPhone || '6285694813059').replace(/[^0-9]/g, '') || '6285694813059';
      const requestLines =
        orderQty === 1
          ? [`• Request Device ID: ${cleanedIds[0] || 'Otomatis dari Admin (CS-DEV-xxx)'}`]
          : [
              '• Request Device ID per Unit:',
              ...cleanedIds.map(
                (name, idx) => `  ${idx + 1}. ${name || 'Otomatis dari Admin (CS-DEV-xxx)'}`
              )
            ];

      const lines = [
        'Halo Admin CarbonSense, saya ingin memesan alat pemantau gas baru:',
        '',
        `• Nama Akun: ${username || '-'}`,
        `• Email Akun (untuk aktivasi alat): ${email}`,
        `• Jumlah Unit: ${orderQty} unit`,
        ...requestLines,
        `• Catatan / Alamat: ${orderNotes.trim() || '-'}`,
        '',
        'Mohon informasi total biaya dan proses ACC pendaftaran perangkat ke akun saya. Terima kasih!'
      ];

      localStorage.setItem('cs_purchase_status', 'pending');
      await fetchUserPendingOrders(email);

      setOrderSuccessMsg(
        `Pesanan ${orderQty} unit alat berhasil dikirim ke sistem Admin dan sedang menunggu ACC.`
      );
      setOrderQty(1);
      setOrderRequestedIds(['']);
      setOrderNotes('');
      setShowOrderModal(false);

      window.open(
        `https://wa.me/${cleanPhone}?text=${encodeURIComponent(lines.join('\n'))}`,
        '_blank',
        'noopener,noreferrer'
      );
    } catch (err: any) {
      setOrderError(err?.message || 'Gagal mengirim pesanan alat. Silakan coba lagi.');
    } finally {
      setOrderSubmitting(false);
    }
  };

  const toggleSimpleMode = () => {
    const next = !isSimpleMode;
    setIsSimpleMode(next);
    localStorage.setItem('cs_simple_mode', next ? 'true' : 'false');
  };

  const toggleDevice = (id: string) => {
    setSelectedDevices(prev =>
      prev.includes(id) ? prev.filter(d => d !== id) : [...prev, id]
    );
  };

  const getDeviceRoomProfile = (devId: string) => {
    try {
      const raw = localStorage.getItem(`cs_ai_personality_${devId}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const isDeviceOnboarded = (devId: string) => {
    return (
      localStorage.getItem(`cs_device_onboarding_completed_${devId}`) === 'true' ||
      Boolean(localStorage.getItem(`cs_ai_personality_${devId}`))
    );
  };

  const handleManualBind = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDeviceId.trim()) return;
    setBindLoading(true);
    setBindError('');
    try {
      const targetId = manualDeviceId.trim().toUpperCase();
      await api.devices.bind({ deviceId: targetId, userEmail: email });
      await fetchUserDevices(email);
      setManualDeviceId('');
      setShowBindModal(false);
    } catch (err: any) {
      setBindError(err.message || 'Gagal menautkan perangkat. Pastikan ID perangkat sudah terdaftar oleh Admin.');
    } finally {
      setBindLoading(false);
    }
  };

  const handleContinue = () => {
    setErrorMsg('');

    if (!username.trim()) {
      setErrorMsg('Harap isi Nama Lengkap terlebih dahulu agar sistem dapat mengenali profil Anda.');
      return;
    }

    if (selectedDevices.length === 0) {
      setErrorMsg('Harap pilih minimal 1 perangkat pemantau untuk dibuka di Dashboard.');
      return;
    }

    localStorage.setItem('cs_user', JSON.stringify({ username, email }));
    localStorage.setItem('cs_active_devices', JSON.stringify(selectedDevices));

    // Check which selected devices have NOT yet completed their 1-time per-device onboarding
    const unconfiguredDevices = selectedDevices.filter(id => !isDeviceOnboarded(id));

    if (unconfiguredDevices.length > 0) {
      localStorage.setItem('cs_pending_onboarding_devices', JSON.stringify(unconfiguredDevices));
      navigate(`/onboarding?deviceId=${encodeURIComponent(unconfiguredDevices[0])}`);
    } else {
      localStorage.removeItem('cs_pending_onboarding_devices');
      navigate('/dashboard');
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F0F9FF] text-[#0F172A] font-sans">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <span
              className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl shadow-md shrink-0"
              style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <circle cx="6" cy="12" r="2.5" fill="#FFFFFF" />
                <circle cx="18" cy="12" r="2.5" fill="#FFFFFF" />
                <circle cx="12" cy="12" r="3.2" fill="#FFFFFF" />
              </svg>
            </span>
            <div className="min-w-0">
              <span className="font-black text-sm sm:text-base tracking-tight block leading-none text-[#0F172A]">CARBONSENSE</span>
              <span className="hidden sm:block text-[10px] text-[#0284C7] font-mono tracking-widest uppercase font-bold">PILIH ALAT PEMANTAU</span>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleSimpleMode}
              className={`text-[11px] sm:text-xs px-2.5 sm:px-3 py-2 rounded-xl border transition-all flex items-center gap-1 font-bold cursor-pointer ${isSimpleMode
                  ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]'
                  : 'border-slate-300 bg-white text-[#475569] hover:border-[#0284C7]'
                }`}
              title="Ubah Mode Tampilan"
            >
              <span className="hidden sm:inline">Mode Sederhana:</span>
              <span className="sm:hidden">Simpel:</span>
              <span className="font-extrabold">{isSimpleMode ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem('cs_user');
                localStorage.removeItem('cs_user_email');
                localStorage.removeItem('cs_user_token');
                localStorage.removeItem('cs_active_devices');
                localStorage.removeItem('cs_ai_personality');
                localStorage.removeItem('cs_onboarding_answers');
                localStorage.removeItem('cs_purchase_status');
                navigate('/login');
              }}
              className="text-[11px] sm:text-xs px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:border-[#DC2626] text-[#475569] hover:text-[#DC2626] transition-all font-semibold cursor-pointer"
            >
              Keluar
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 my-4">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-xl w-full"
        >
          {errorMsg && (
            <div className="mb-5 p-4 border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] text-xs font-semibold rounded-2xl">
              {errorMsg}
            </div>
          )}

          {orderSuccessMsg && (
            <div className="mb-5 p-4 border border-[#86EFAC] bg-[#F0FDF4] text-[#15803D] text-xs font-semibold rounded-2xl flex items-start justify-between gap-2">
              <span>{orderSuccessMsg}</span>
              <button
                type="button"
                onClick={() => setOrderSuccessMsg('')}
                className="text-[#15803D] hover:opacity-75 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {pendingOrders.length > 0 && (
            <div className="mb-5 p-4 border border-[#FDE68A] bg-[#FFFBEB] rounded-2xl space-y-2">
              <div className="flex items-center gap-2 text-[#B45309]">
                <Clock className="w-4 h-4 shrink-0" />
                <p className="text-xs font-extrabold">
                  {pendingOrders.length} Pesanan Alat Menunggu ACC Admin
                </p>
              </div>
              <p className="text-[11px] text-[#92400E] leading-relaxed">
                Alat di bawah ini sudah masuk ke daftar Admin dan akan otomatis muncul di daftar perangkat aktif setelah di-ACC:
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {pendingOrders.map((ord) => (
                  <span
                    key={ord.id}
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#FCD34D] text-[#B45309] text-[11px] font-mono font-bold"
                  >
                    {ord.requestedName || 'Otomatis (CS-DEV-xxx)'} • Belum di-ACC
                  </span>
                ))}
              </div>
            </div>
          )}

          {isSimpleMode ? (
            /* ==================== SIMPLE MODE UI ==================== */
            <div>
              <div className="text-center mb-6">
                <span className="inline-block px-3.5 py-1 rounded-full bg-[#DCFCE7] border border-[#16A34A]/30 text-[#16A34A] text-xs font-bold mb-3">
                  Tampilan Mudah (Mode Sederhana)
                </span>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0F172A]">Pilih Ruangan yang Dipantau</h1>
                <p className="text-sm text-[#475569] mt-2 leading-relaxed">
                  Halo <strong className="text-[#0F172A]">{username || 'Ibu/Bapak'}</strong>, sentuh ruangan yang ingin Anda lihat kondisi keamanannya, lalu tekan tombol biru di bawah.
                </p>
              </div>

              <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-slate-200 shadow-lg mb-6">
                {devices.length === 0 ? (
                  <div className="py-8 text-center space-y-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD] flex items-center justify-center mx-auto text-[#0284C7]">
                      <Home className="w-7 h-7" />
                    </div>
                    <div>
                      <h3 className="text-base font-extrabold text-[#0F172A]">Belum Ada Alat Terhubung</h3>
                      <p className="text-xs text-[#475569] mt-1 break-all">
                        Akun <strong>{email}</strong> belum memiliki alat pemantau yang ditautkan.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
                      <button
                        type="button"
                        onClick={() => setShowBindModal(true)}
                        className="px-5 py-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs transition-all cursor-pointer"
                      >
                        + Masukkan Kode Alat
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowOrderModal(true)}
                        className="px-5 py-3 rounded-xl border border-[#16A34A]/40 bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#15803D] font-bold text-xs transition-all cursor-pointer inline-flex items-center justify-center gap-1.5"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>Pesan Alat Baru (WhatsApp)</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {devices.map((dev) => {
                      const isSelected = selectedDevices.includes(dev.id);
                      const isOffline = dev.status === 'Offline';
                      const devProfile = getDeviceRoomProfile(dev.id);
                      const configured = isDeviceOnboarded(dev.id);
                      const roomLabel = devProfile?.lokasi ? devProfile.lokasi : `Alat ${dev.id}`;
                      return (
                        <div
                          key={dev.id}
                          onClick={() => toggleDevice(dev.id)}
                          className={`p-4 sm:p-5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-3 sm:gap-4 ${isSelected
                              ? 'border-[#0284C7] bg-[#F0F9FF] shadow-sm'
                              : 'border-slate-200 bg-[#F9FAFB] hover:bg-white'
                            }`}
                        >
                          <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                            <div
                              className={`w-10 h-10 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center shrink-0 ${isSelected ? 'bg-[#0284C7] text-white' : 'bg-slate-200 text-[#475569]'
                                }`}
                            >
                              <Home className="w-5 h-5 sm:w-6 sm:h-6" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                                <h3 className="text-base sm:text-lg font-extrabold text-[#0F172A] break-words">{roomLabel}</h3>
                                {configured ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#DCFCE7] text-[#16A34A] border border-[#86EFAC]">
                                    Ruangan Terkonfigurasi
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#FDBA74]">
                                    Perlu Atur Ruangan (1x)
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#475569] mt-0.5 font-mono truncate">Kode Alat: {dev.id}</p>
                              <div className="flex items-center gap-1.5 mt-1.5">
                                <span
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${isOffline ? 'bg-[#DC2626]' : 'bg-[#16A34A]'
                                    }`}
                                />
                                <span
                                  className={`text-xs font-bold ${isOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                    }`}
                                >
                                  {isOffline ? 'Alat Sedang Mati / Terputus' : 'Alat Menyala & Siap Memantau'}
                                </span>
                              </div>
                            </div>
                          </div>
                          <div
                            className={`w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 ${isSelected ? 'border-[#0284C7] bg-[#0284C7] text-white' : 'border-slate-300 bg-white'
                              }`}
                          >
                            {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {devices.length > 0 && (
                <button
                  type="button"
                  onClick={handleContinue}
                  className="w-full py-4 sm:py-5 rounded-2xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-black text-base transition-all shadow-lg shadow-[#0284C7]/25 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  <span>Mulai Pantau Ruangan Ini</span>
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}

              <div className="mt-4 text-center flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
                <button
                  type="button"
                  onClick={() => setShowBindModal(true)}
                  className="text-xs text-[#0284C7] font-bold hover:underline cursor-pointer"
                >
                  + Masukkan Kode Alat
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setShowOrderModal(true)}
                  className="text-xs text-[#15803D] font-bold hover:underline cursor-pointer"
                >
                  Pesan Alat Baru via WhatsApp
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={toggleSimpleMode}
                  className="text-xs text-[#475569] hover:text-[#0284C7] underline cursor-pointer"
                >
                  Ingin melihat daftar kode teknis alat? Klik di sini
                </button>
              </div>
            </div>
          ) : (
            /* ==================== DETAILED MODE UI ==================== */
            <div>
              <div className="text-center mb-6">
                <div className="w-14 h-14 rounded-2xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center mx-auto mb-3 text-[#0284C7]">
                  <Database className="w-7 h-7" />
                </div>
                <h1 className="text-2xl font-extrabold text-[#0F172A]">Pilih Alat Pemantau Aktif</h1>
                <p className="text-xs text-[#475569] mt-1">
                  Setiap alat memiliki pengaturan kamar/ruangan tersendiri. Alat baru akan diminta pengaturan ruangan 1 kali sebelum masuk ke Dashboard.
                </p>
              </div>

              {/* User Greeting Card */}
              <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 mb-5 flex items-center justify-between gap-3 border border-slate-200 shadow-md">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center text-[#0284C7] font-extrabold text-sm shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-[#475569]">Selamat Datang,</p>
                    <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] truncate">{username || 'Pengguna'}</h2>
                    <p className="text-[11px] text-[#475569] font-mono truncate">{email}</p>
                  </div>
                </div>
                <span className="px-2.5 sm:px-3 py-1 rounded-lg bg-[#DCFCE7] border border-[#16A34A]/30 text-[#16A34A] text-[10px] font-mono font-bold uppercase tracking-wider shrink-0">
                  Aktif
                </span>
              </div>

              {/* Device List Card */}
              <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 mb-6 border border-slate-200 shadow-lg">
                <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#0284C7]" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#0284C7]">
                      Daftar Alat Terdaftar ({devices.length})
                    </h3>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowOrderModal(true)}
                      className="text-xs font-bold text-[#15803D] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Pesan Alat
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBindModal(true)}
                      className="text-xs font-bold text-[#0284C7] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Tautkan Alat
                    </button>
                  </div>
                </div>

                {devices.length === 0 ? (
                  <div className="py-6 text-center">
                    <Cpu className="w-10 h-10 text-slate-400 mx-auto mb-3" />
                    <p className="text-xs text-[#475569] mb-4">
                      Belum ada perangkat terdaftar atas email: <strong className="text-[#0284C7]">{email}</strong>
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setShowBindModal(true)}
                        className="px-4 py-2.5 bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold rounded-xl transition-colors text-xs cursor-pointer"
                      >
                        + Tautkan ID Perangkat
                      </button>
                      <button
                        type="button"
                        className="px-4 py-2.5 bg-[#F0FDF4] hover:bg-[#DCFCE7] font-bold rounded-xl transition-colors text-xs border border-[#16A34A]/40 text-[#15803D] cursor-pointer inline-flex items-center gap-1.5"
                        onClick={() => setShowOrderModal(true)}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Pesan Alat Baru via WhatsApp</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                    {devices.map(dev => {
                      const isSelected = selectedDevices.includes(dev.id);
                      const isOffline = dev.status === 'Offline';
                      const devProfile = getDeviceRoomProfile(dev.id);
                      const configured = isDeviceOnboarded(dev.id);
                      return (
                        <div
                          key={dev.id}
                          onClick={() => toggleDevice(dev.id)}
                          className={`p-4 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${isSelected
                              ? 'bg-[#F0F9FF] border-[#0284C7] shadow-sm'
                              : 'bg-[#F9FAFB] border-slate-200 hover:bg-white'
                            }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-5 h-5 rounded-md flex items-center justify-center border transition-colors shrink-0 ${isSelected ? 'border-[#0284C7] bg-[#0284C7] text-white' : 'border-slate-300 bg-white'
                                }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-bold font-mono text-sm text-[#0F172A]">{dev.id}</h4>
                                {configured ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30">
                                    {devProfile?.lokasi || 'Ruangan Teratur'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#FDBA74]">
                                    Belum Diatur Ruangan
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-x-3 gap-y-1 flex-wrap mt-1">
                                <p className="text-[11px] text-[#475569]">Status Alat: {dev.status}</p>
                                {configured && (
                                  <Link
                                    to={`/settings?deviceId=${encodeURIComponent(dev.id)}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="text-[11px] text-[#0284C7] hover:underline font-bold inline-flex items-center gap-1"
                                  >
                                    <SettingsIcon className="w-3 h-3" /> Edit Ruangan
                                  </Link>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`w-2 h-2 rounded-full ${isOffline ? 'bg-[#DC2626]' : 'bg-[#16A34A] animate-pulse'
                                }`}
                            />
                            <span
                              className={`text-[11px] font-bold hidden sm:inline ${isOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                }`}
                            >
                              {isOffline ? 'Terputus' : 'Terhubung'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {devices.length > 0 && (
                <button
                  type="button"
                  onClick={handleContinue}
                  className="w-full py-4 rounded-2xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-sm transition-all shadow-lg shadow-[#0284C7]/25 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  <span>Lanjutkan ke Pemantauan</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </motion.div>
      </main>

      {/* Manual Bind Device Modal */}
      <AnimatePresence>
        {showBindModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-200 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-extrabold text-[#0F172A]">Tautkan Alat Baru</h3>
                <button
                  type="button"
                  onClick={() => setShowBindModal(false)}
                  className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-[#475569] mb-3 leading-relaxed">
                Masukkan Kode ID Perangkat yang telah <strong>didaftarkan khusus untuk akun Anda oleh Admin</strong>.
              </p>
              <div className="mb-4 p-2.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-[11px] text-[#0369A1] flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Demi keamanan, Device ID hanya dapat digunakan oleh email pemilik yang didaftarkan Admin (
                  <strong className="font-mono">{email}</strong>).
                </span>
              </div>
              {bindError && (
                <div className="mb-4 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] text-xs font-medium">
                  {bindError}
                </div>
              )}
              <form onSubmit={handleManualBind} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#475569] mb-1">Kode ID Perangkat</label>
                  <input
                    type="text"
                    required
                    value={manualDeviceId}
                    onChange={(e) => setManualDeviceId(e.target.value)}
                    placeholder="Contoh: CS-DAPUR-01"
                    className="w-full px-4 py-2.5 rounded-xl bg-[#F9FAFB] border border-slate-300 text-sm font-mono uppercase text-[#0F172A] focus:outline-none focus:border-[#0284C7] focus:bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={bindLoading}
                  className="w-full py-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  {bindLoading ? 'Menautkan...' : 'Simpan & Tautkan Alat'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* WhatsApp Order Modal (Option A: Direct to Admin WhatsApp with Auto-Filled Account Info & Optional Custom ID Request) */}
      <AnimatePresence>
        {showOrderModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-200 shadow-2xl my-auto"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-[#0F172A]">Pesan Alat CarbonSense</h3>
                    <p className="text-[11px] text-[#475569]">Terhubung langsung ke WhatsApp Admin</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowOrderModal(false)}
                  className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="mb-4 p-3 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD] text-xs space-y-1">
                <p className="text-[10px] font-mono uppercase tracking-wider font-bold text-[#0284C7]">
                  Akun Terdaftar untuk Aktivasi Alat
                </p>
                <p className="font-bold text-[#0F172A] truncate">{username || 'Pengguna'}</p>
                <p className="font-mono text-[11px] text-[#475569] truncate">{email}</p>
              </div>

              <form onSubmit={handleOpenOrderWhatsApp} className="space-y-4">
                {orderError && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] text-xs font-semibold">
                    {orderError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#475569] mb-1.5">Jumlah Unit Alat</label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => updateOrderQty(orderQty - 1)}
                      className="w-10 h-10 rounded-xl border border-slate-300 bg-[#F9FAFB] hover:bg-slate-100 text-[#0F172A] font-extrabold text-base cursor-pointer"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={orderQty}
                      onChange={(e) => updateOrderQty(Number(e.target.value) || 1)}
                      className="w-20 text-center py-2 rounded-xl bg-[#F9FAFB] border border-slate-300 font-mono font-bold text-sm text-[#0F172A] focus:outline-none focus:border-[#0284C7]"
                    />
                    <button
                      type="button"
                      onClick={() => updateOrderQty(orderQty + 1)}
                      className="w-10 h-10 rounded-xl border border-slate-300 bg-[#F9FAFB] hover:bg-slate-100 text-[#0F172A] font-extrabold text-base cursor-pointer"
                    >
                      +
                    </button>
                    <span className="text-xs text-[#475569] font-medium">Unit ESP32 CarbonSense</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-[#475569]">
                      Request Nama / Device ID Khusus <span className="font-normal text-slate-400">(Opsional)</span>
                    </label>
                    {orderQty > 1 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#E0F2FE] text-[#0284C7] text-[10px] font-bold">
                        {orderQty} Alat
                      </span>
                    )}
                  </div>

                  {orderQty === 1 ? (
                    <input
                      type="text"
                      value={orderRequestedIds[0] || ''}
                      onChange={(e) => updateOrderRequestedId(0, e.target.value)}
                      placeholder="CS-DAPUR-01"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F9FAFB] border border-slate-300 text-xs font-mono uppercase text-[#0F172A] focus:outline-none focus:border-[#0284C7] focus:bg-white"
                    />
                  ) : (
                    <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                      {Array.from({ length: orderQty }, (_, idx) => {
                        const sampleRooms = ['DAPUR', 'KAMAR', 'RUANG', 'GARASI', 'GUDANG'];
                        const samplePlaceholder = `CS-${sampleRooms[idx % sampleRooms.length]}-${String(idx + 1).padStart(2, '0')}`;
                        return (
                          <div key={idx} className="flex items-center gap-2">
                            <span className="w-16 shrink-0 px-2 py-2.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-[#0284C7] text-[11px] font-bold text-center">
                              Alat #{idx + 1}
                            </span>
                            <input
                              type="text"
                              value={orderRequestedIds[idx] || ''}
                              onChange={(e) => updateOrderRequestedId(idx, e.target.value)}
                              placeholder={samplePlaceholder}
                              className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#F9FAFB] border border-slate-300 text-xs font-mono uppercase text-[#0F172A] focus:outline-none focus:border-[#0284C7] focus:bg-white"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <p className="text-[11px] text-[#475569] mt-1.5 leading-relaxed">
                    Nama alat akan langsung masuk ke daftar Admin untuk di-ACC. Jika dikosongkan, Admin akan menambahkan nama otomatis (misal <span className="font-mono font-semibold">CS-DEV-xxx</span>).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#475569] mb-1">
                    Catatan / Alamat Pengiriman <span className="font-normal text-slate-400">(Opsional)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Jl. Merdeka No. 10, Jakarta"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#F9FAFB] border border-slate-300 text-xs text-[#0F172A] focus:outline-none focus:border-[#0284C7] focus:bg-white resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={orderSubmitting}
                  className="w-full py-3.5 rounded-xl bg-[#16A34A] hover:bg-green-700 text-white font-extrabold text-xs transition-all cursor-pointer shadow-md shadow-[#16A34A]/25 flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{orderSubmitting ? 'Mengirim Pesanan...' : 'Lanjutkan Pesanan ke WhatsApp Admin'}</span>
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <footer className="py-5 text-center text-xs text-[#475569] border-t border-slate-200 bg-white">
        CarbonSense — Sistem Pemantauan Keamanan Udara &amp; Gas
      </footer>
    </div>
  );
}
