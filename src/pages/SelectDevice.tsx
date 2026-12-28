import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  Database,
  Cpu,
  Check,
  ChevronRight,
  User,
  Plus,
  X,
  Home,
  Settings as SettingsIcon,
  MessageCircle,
  ShoppingBag,
  ShieldCheck,
  Clock,
  Search,
  CheckSquare,
  Square
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, DeviceOrder } from '../lib/api';

export default function SelectDevice() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [devices, setDevices] = useState<{ id: string; status: string }[]>([]);
  const [selectedDevices, setSelectedDevices] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [onboardingFilter, setOnboardingFilter] = useState<'all' | 'onboarded' | 'unonboarded'>('all');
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

  const cleanUsernameSlug =
    sanitizeRequestedId(username || email.split('@')[0] || 'USER')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'USER';
  const deviceNamePrefix = `CS-${cleanUsernameSlug}-`;

  const buildFullRequestedDeviceName = (rawSuffix: string) => {
    const cleanedSuffix = sanitizeRequestedId(rawSuffix)
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!cleanedSuffix) return '';
    if (cleanedSuffix.startsWith(deviceNamePrefix)) return cleanedSuffix;
    return `${deviceNamePrefix}${cleanedSuffix}`;
  };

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
      buildFullRequestedDeviceName(orderRequestedIds[i] || '')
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
    return localStorage.getItem(`cs_device_onboarding_completed_${devId}`) === 'true';
  };

  const onboardedDeviceIds = useMemo(
    () => devices.filter(d => isDeviceOnboarded(d.id)).map(d => d.id),
    [devices]
  );

  const unonboardedDeviceIds = useMemo(
    () => devices.filter(d => !isDeviceOnboarded(d.id)).map(d => d.id),
    [devices]
  );

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return devices.filter(dev => {
      const configured = isDeviceOnboarded(dev.id);
      if (onboardingFilter === 'onboarded' && !configured) return false;
      if (onboardingFilter === 'unonboarded' && configured) return false;
      if (!q) return true;
      const roomName = (getDeviceRoomProfile(dev.id)?.lokasi || '').toLowerCase();
      const statusStr = String(dev.status || '').toLowerCase();
      return (
        dev.id.toLowerCase().includes(q) ||
        roomName.includes(q) ||
        statusStr.includes(q)
      );
    });
  }, [devices, searchQuery, onboardingFilter]);

  const allSelected = devices.length > 0 && selectedDevices.length === devices.length;
  const onlyOnboardedSelected =
    onboardedDeviceIds.length > 0 &&
    selectedDevices.length === onboardedDeviceIds.length &&
    onboardedDeviceIds.every(id => selectedDevices.includes(id));
  const onlyUnonboardedSelected =
    unonboardedDeviceIds.length > 0 &&
    selectedDevices.length === unonboardedDeviceIds.length &&
    unonboardedDeviceIds.every(id => selectedDevices.includes(id));

  const handleSelectAll = () => {
    setSelectedDevices(devices.map(d => d.id));
  };

  const handleSelectOnboarded = () => {
    setSelectedDevices(onboardedDeviceIds);
  };

  const handleSelectUnonboarded = () => {
    setSelectedDevices(unonboardedDeviceIds);
  };

  const handleClearSelection = () => {
    setSelectedDevices([]);
  };

  const selectedUnonboardedCount = selectedDevices.filter(id => !isDeviceOnboarded(id)).length;
  const selectedOnboardedCount = selectedDevices.length - selectedUnonboardedCount;

  const renderDeviceToolbar = () => (
    <div className="mb-3.5 space-y-2.5 shrink-0">
      {/* Row 1: Search Input + Filter View Tabs side-by-side on desktop */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="CS-DEV-001, Dapur, Online..."
            className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#F8FAFC] border border-slate-200 text-xs sm:text-sm text-[#0F172A] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-[#0F172A] hover:bg-slate-100 cursor-pointer"
              title="Hapus pencarian"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Filter View Tabs */}
        <div className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 text-[11px] shrink-0 self-start sm:self-auto">
          {[
            { key: 'all' as const, label: `Semua (${devices.length})` },
            { key: 'onboarded' as const, label: `Sudah (${onboardedDeviceIds.length})` },
            { key: 'unonboarded' as const, label: `Belum (${unonboardedDeviceIds.length})` }
          ].map(tab => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setOnboardingFilter(tab.key)}
              className={`px-2.5 py-1.5 rounded-lg font-bold transition cursor-pointer whitespace-nowrap ${
                onboardingFilter === tab.key
                  ? 'bg-white text-[#0284C7] shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Row 2: Compact Quick Bulk Select Strip */}
      <div className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-[#475569] mr-0.5">Pilih Cepat:</span>
          <button
            type="button"
            onClick={allSelected ? handleClearSelection : handleSelectAll}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1 ${
              allSelected
                ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-sm'
                : 'bg-white text-[#0F172A] border-slate-300 hover:border-[#0284C7] hover:text-[#0284C7]'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>Semua ({devices.length})</span>
          </button>

          <button
            type="button"
            onClick={handleSelectOnboarded}
            disabled={onboardedDeviceIds.length === 0}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              onlyOnboardedSelected
                ? 'bg-[#16A34A] text-white border-[#16A34A] shadow-sm'
                : 'bg-[#F0FDF4] text-[#15803D] border-[#86EFAC] hover:bg-[#DCFCE7]'
            }`}
          >
            Sudah Onboarding ({onboardedDeviceIds.length})
          </button>

          <button
            type="button"
            onClick={handleSelectUnonboarded}
            disabled={unonboardedDeviceIds.length === 0}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              onlyUnonboardedSelected
                ? 'bg-[#EA580C] text-white border-[#EA580C] shadow-sm'
                : 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74] hover:bg-[#FFEDD5]'
            }`}
          >
            Belum Onboarding ({unonboardedDeviceIds.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          {(searchQuery || onboardingFilter !== 'all') && (
            <span className="text-[11px] text-[#64748B] font-medium">
              Tampil: {filteredDevices.length}
            </span>
          )}
          {selectedDevices.length > 0 && (
            <button
              type="button"
              onClick={handleClearSelection}
              className="text-[11px] font-bold text-[#DC2626] hover:underline cursor-pointer inline-flex items-center gap-1"
            >
              <Square className="w-3 h-3" /> Kosongkan
            </button>
          )}
        </div>
      </div>
    </div>
  );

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

    // Separate already-onboarded devices vs unconfigured devices strictly
    const configuredDevices = selectedDevices.filter(id => isDeviceOnboarded(id));
    const unconfiguredDevices = selectedDevices.filter(id => !isDeviceOnboarded(id));

    // NEVER put unonboarded devices into cs_active_devices until they finish onboarding!
    localStorage.setItem('cs_active_devices', JSON.stringify(configuredDevices));

    if (unconfiguredDevices.length > 0) {
      localStorage.setItem('cs_pending_onboarding_devices', JSON.stringify(unconfiguredDevices));
      navigate(`/onboarding?deviceId=${encodeURIComponent(unconfiguredDevices[0])}`);
    } else {
      localStorage.removeItem('cs_pending_onboarding_devices');
      navigate('/dashboard');
    }
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[#F0F9FF] text-[#0F172A] font-sans">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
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

      {/* Main Content: Full-Width 1-Screen 2-Column Layout on Desktop (No Page Scroll Needed!) */}
      <main className="flex-1 min-h-0 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-5 pb-24 lg:pb-5 flex flex-col">
        {errorMsg && (
          <div className="mb-3 p-3.5 border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] text-xs font-semibold rounded-2xl shrink-0">
            {errorMsg}
          </div>
        )}

        {orderSuccessMsg && (
          <div className="mb-3 p-3.5 border border-[#86EFAC] bg-[#F0FDF4] text-[#15803D] text-xs font-semibold rounded-2xl flex items-start justify-between gap-2 shrink-0">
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

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-stretch">
          {/* LEFT COLUMN (4 cols): Title, Account, Primary Continue CTA, Quick Add/Order & Pending Orders */}
          <div className="lg:col-span-4 flex flex-col gap-3.5 min-h-0 lg:overflow-y-auto pr-0.5">
            {/* Title + User Account Card */}
            <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-3.5">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center text-[#0284C7] shrink-0">
                  {isSimpleMode ? <Home className="w-5 h-5" /> : <Database className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  {isSimpleMode && (
                    <span className="inline-block px-2 py-0.5 rounded-full bg-[#DCFCE7] border border-[#16A34A]/30 text-[#16A34A] text-[10px] font-bold mb-1">
                      Mode Sederhana
                    </span>
                  )}
                  <h1 className="text-lg sm:text-xl font-extrabold text-[#0F172A] leading-tight">
                    {isSimpleMode ? 'Pilih Ruangan yang Dipantau' : 'Pilih Alat Pemantau Aktif'}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#475569] mt-1 leading-relaxed">
                    {isSimpleMode
                      ? 'Sentuh ruangan di sebelah kanan lalu klik tombol biru di bawah untuk mulai memantau.'
                      : 'Pilih alat yang ingin dipantau di sebelah kanan. Alat baru akan diminta atur ruangan 1x sebelum masuk Dashboard.'}
                  </p>
                </div>
              </div>

              {/* Account Strip */}
              <div className="flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-[#F8FAFC] border border-slate-200">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/25 flex items-center justify-center text-[#0284C7] shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate">
                      {username || 'Pengguna'}
                    </h2>
                    <p className="text-[11px] text-[#475569] font-mono truncate">{email}</p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-lg bg-[#DCFCE7] border border-[#16A34A]/30 text-[#16A34A] text-[10px] font-mono font-bold uppercase shrink-0">
                  Aktif
                </span>
              </div>
            </div>

            {/* Primary Action & Selection Summary Card (Always Visible Above the Fold!) */}
            {devices.length > 0 && (
              <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border-2 border-[#0284C7]/25 shadow-md space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0F172A]">Siap Dilanjutkan</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E0F2FE] text-[#0284C7] text-[11px] font-extrabold">
                    {selectedDevices.length} / {devices.length} Alat
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
                    <div className="text-base font-black text-[#15803D] leading-none">
                      {selectedOnboardedCount}
                    </div>
                    <div className="text-[10px] font-bold text-[#166534] mt-1">Siap Dashboard</div>
                  </div>
                  <div className="p-2 rounded-xl bg-[#FFF7ED] border border-[#FED7AA]">
                    <div className="text-base font-black text-[#EA580C] leading-none">
                      {selectedUnonboardedCount}
                    </div>
                    <div className="text-[10px] font-bold text-[#9A3412] mt-1">Perlu Onboarding</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleContinue}
                  disabled={selectedDevices.length === 0}
                  className="w-full py-3.5 px-4 rounded-2xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 text-white font-extrabold text-sm transition-all shadow-lg shadow-[#0284C7]/25 flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                >
                  <span>
                    {selectedDevices.length === 0
                      ? 'Pilih Minimal 1 Alat'
                      : selectedUnonboardedCount > 0
                      ? `Lanjutkan (${selectedDevices.length} Alat)`
                      : isSimpleMode
                      ? `Mulai Pantau (${selectedDevices.length} Ruangan)`
                      : `Buka Dashboard (${selectedDevices.length} Alat)`}
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}

            {/* Quick Add / Order Actions */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowBindModal(true)}
                className="py-3 px-3 rounded-2xl bg-white hover:bg-[#F0F9FF] border border-[#0284C7]/35 text-[#0284C7] font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Tautkan Alat</span>
              </button>
              <button
                type="button"
                onClick={() => setShowOrderModal(true)}
                className="py-3 px-3 rounded-2xl bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#16A34A]/35 text-[#15803D] font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Pesan Alat Baru</span>
              </button>
            </div>

            {/* Pending Orders Box (Compact in Left Column — never pushes device list down!) */}
            {pendingOrders.length > 0 && (
              <div className="p-3.5 border border-[#FDE68A] bg-[#FFFBEB] rounded-2xl space-y-2">
                <div className="flex items-center gap-2 text-[#B45309]">
                  <Clock className="w-4 h-4 shrink-0" />
                  <p className="text-xs font-extrabold">
                    {pendingOrders.length} Pesanan Menunggu ACC Admin
                  </p>
                </div>
                <p className="text-[11px] text-[#92400E] leading-snug">
                  Akan otomatis masuk ke daftar perangkat aktif setelah di-ACC Admin:
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-0.5">
                  {pendingOrders.map((ord) => (
                    <span
                      key={ord.id}
                      className="px-2 py-0.5 rounded-lg bg-white border border-[#FCD34D] text-[#B45309] text-[10px] font-mono font-bold"
                    >
                      {ord.requestedName || 'Otomatis (CS-DEV-xxx)'} • Menunggu ACC
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (8 cols): Full-Height Device List with Search, Quick Select & 2-Column Grid */}
          <div className="lg:col-span-8 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-lg flex flex-col min-h-0">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-3 shrink-0">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#0284C7]" />
                <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#0284C7]">
                  {isSimpleMode
                    ? `Daftar Ruangan & Alat (${devices.length})`
                    : `Daftar Alat Terdaftar (${devices.length})`}
                </h3>
              </div>
              <span className="text-[11px] text-[#64748B] font-semibold">
                Klik kartu untuk memilih / membatalkan
              </span>
            </div>

            {devices.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-10 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD] flex items-center justify-center text-[#0284C7]">
                  {isSimpleMode ? <Home className="w-7 h-7" /> : <Cpu className="w-7 h-7" />}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-[#0F172A]">Belum Ada Alat Terhubung</h3>
                  <p className="text-xs text-[#475569] mt-1 break-all max-w-sm">
                    Akun <strong className="text-[#0284C7]">{email}</strong> belum memiliki perangkat terdaftar.
                  </p>
                </div>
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
                    onClick={() => setShowOrderModal(true)}
                    className="px-4 py-2.5 bg-[#F0FDF4] hover:bg-[#DCFCE7] font-bold rounded-xl transition-colors text-xs border border-[#16A34A]/40 text-[#15803D] cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Pesan Alat Baru via WhatsApp</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col">
                {renderDeviceToolbar()}

                {filteredDevices.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-10 text-center rounded-2xl border border-dashed border-slate-200 bg-[#F8FAFC]">
                    <Search className="w-6 h-6 text-slate-400 mb-2" />
                    <p className="text-xs font-bold text-[#0F172A]">
                      Tidak ada alat yang cocok dengan pencarian &quot;{searchQuery}&quot;
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setOnboardingFilter('all');
                      }}
                      className="mt-2 text-xs font-bold text-[#0284C7] hover:underline cursor-pointer"
                    >
                      Reset Pencarian &amp; Filter
                    </button>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto pr-1 grid grid-cols-1 md:grid-cols-2 gap-2.5 content-start">
                    {filteredDevices.map(dev => {
                      const isSelected = selectedDevices.includes(dev.id);
                      const isOffline = dev.status === 'Offline';
                      const devProfile = getDeviceRoomProfile(dev.id);
                      const configured = isDeviceOnboarded(dev.id);
                      const roomLabel = devProfile?.lokasi ? devProfile.lokasi : `Alat ${dev.id}`;

                      if (isSimpleMode) {
                        return (
                          <div
                            key={dev.id}
                            onClick={() => toggleDevice(dev.id)}
                            className={`p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                              isSelected
                                ? 'border-[#0284C7] bg-[#F0F9FF] shadow-sm'
                                : 'border-slate-200 bg-[#F9FAFB] hover:bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div
                                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                  isSelected ? 'bg-[#0284C7] text-white' : 'bg-slate-200 text-[#475569]'
                                }`}
                              >
                                <Home className="w-5 h-5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                                    {roomLabel}
                                  </h3>
                                  {configured ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#DCFCE7] text-[#16A34A] border border-[#86EFAC]">
                                      Siap
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#FDBA74]">
                                      Perlu Atur (1x)
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-[#475569] mt-0.5 font-mono truncate">
                                  {dev.id}
                                </p>
                                <div className="flex items-center gap-1.5 mt-1">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      isOffline ? 'bg-[#DC2626]' : 'bg-[#16A34A]'
                                    }`}
                                  />
                                  <span
                                    className={`text-[11px] font-bold ${
                                      isOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                    }`}
                                  >
                                    {isOffline ? 'Sedang Mati / Offline' : 'Aktif & Siap Pantau'}
                                  </span>
                                </div>
                              </div>
                            </div>
                            <div
                              className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                isSelected
                                  ? 'border-[#0284C7] bg-[#0284C7] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={dev.id}
                          onClick={() => toggleDevice(dev.id)}
                          className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-2.5 ${
                            isSelected
                              ? 'bg-[#F0F9FF] border-[#0284C7] shadow-sm'
                              : 'bg-[#F9FAFB] border-slate-200 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              className={`w-5 h-5 rounded-md flex items-center justify-center border transition-colors shrink-0 ${
                                isSelected
                                  ? 'border-[#0284C7] bg-[#0284C7] text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="font-bold font-mono text-xs sm:text-sm text-[#0F172A] truncate">
                                  {dev.id}
                                </h4>
                                {configured ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30 truncate max-w-[140px]">
                                    {devProfile?.lokasi || 'Ruangan Teratur'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#FDBA74]">
                                    Belum Diatur
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-x-2.5 gap-y-0.5 flex-wrap mt-1">
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold">
                                  <span
                                    className={`w-2 h-2 rounded-full ${
                                      isOffline ? 'bg-[#DC2626]' : 'bg-[#16A34A]'
                                    }`}
                                  />
                                  <span className={isOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'}>
                                    {isOffline ? 'Terputus' : 'Terhubung'}
                                  </span>
                                </span>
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
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Mobile Sticky Bottom Continue Bar (Always Accessible on Small Screens) */}
      {devices.length > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 px-4 py-3 shadow-lg">
          <button
            type="button"
            onClick={handleContinue}
            disabled={selectedDevices.length === 0}
            className="w-full py-3.5 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md shadow-[#0284C7]/25 cursor-pointer"
          >
            <span>
              {selectedDevices.length === 0
                ? 'Pilih Minimal 1 Alat'
                : selectedUnonboardedCount > 0
                ? `Lanjutkan (${selectedDevices.length} Alat • ${selectedUnonboardedCount} Onboarding)`
                : `Buka Dashboard (${selectedDevices.length} Alat)`}
            </span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      )}

      {/* Manual Bind Device Modal */}
      <AnimatePresence>
        {showBindModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55">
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
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl my-auto"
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
                    <div className="flex items-stretch rounded-xl border border-slate-300 bg-[#F9FAFB] focus-within:border-[#0284C7] focus-within:bg-white overflow-hidden">
                      <span className="px-3 py-2.5 bg-[#E0F2FE]/80 border-r border-slate-300 text-[#0284C7] text-xs font-mono font-extrabold select-none shrink-0 flex items-center">
                        {deviceNamePrefix}
                      </span>
                      <input
                        type="text"
                        value={orderRequestedIds[0] || ''}
                        onChange={(e) => updateOrderRequestedId(0, e.target.value)}
                        placeholder="DAPUR"
                        className="flex-1 min-w-0 px-3 py-2.5 bg-transparent text-xs font-mono uppercase text-[#0F172A] focus:outline-none"
                      />
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                      {Array.from({ length: orderQty }, (_, idx) => {
                        const sampleRooms = ['DAPUR', 'KAMAR', 'RUANG-TAMU', 'GARASI', 'GUDANG'];
                        const samplePlaceholder = sampleRooms[idx % sampleRooms.length];
                        return (
                          <div key={idx} className="flex items-center gap-2">
                            <span className="w-16 shrink-0 px-2 py-2.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-[#0284C7] text-[11px] font-bold text-center">
                              Alat #{idx + 1}
                            </span>
                            <div className="flex-1 min-w-0 flex items-stretch rounded-xl border border-slate-300 bg-[#F9FAFB] focus-within:border-[#0284C7] focus-within:bg-white overflow-hidden">
                              <span className="px-2.5 py-2.5 bg-[#E0F2FE]/80 border-r border-slate-300 text-[#0284C7] text-[11px] font-mono font-extrabold select-none shrink-0 flex items-center">
                                {deviceNamePrefix}
                              </span>
                              <input
                                type="text"
                                value={orderRequestedIds[idx] || ''}
                                onChange={(e) => updateOrderRequestedId(idx, e.target.value)}
                                placeholder={samplePlaceholder}
                                className="flex-1 min-w-0 px-2.5 py-2.5 bg-transparent text-xs font-mono uppercase text-[#0F172A] focus:outline-none"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <p className="text-[11px] text-[#475569] mt-1.5 leading-relaxed">
                    Cukup ketik nama ruangan (otomatis diawali <span className="font-mono font-semibold text-[#0284C7]">{deviceNamePrefix}</span>). Jika dikosongkan, Admin akan memberi nama default <span className="font-mono font-semibold">CS-DEV-xxx</span>.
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

      <footer className="hidden lg:block shrink-0 py-2.5 text-center text-[11px] text-[#64748B] border-t border-slate-200 bg-white">
        CarbonSense — Sistem Pemantauan Keamanan Udara &amp; Gas
      </footer>
    </div>
  );
}
