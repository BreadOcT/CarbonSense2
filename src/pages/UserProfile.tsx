import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  User, Mail, Lock, LogOut, ArrowLeft, Check, AlertCircle, Save, Key, Shield, Phone, Plus, Trash2
} from 'lucide-react';
import { motion } from 'framer-motion';
import { api, EmergencyContactItem } from '../lib/api';
import {
  getStoredEmergencyContacts,
  sanitizeEmergencyContacts,
  saveEmergencyContactsLocally
} from '../components/EmergencyContactsModal';

export default function UserProfile() {
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContactItem[]>([
    { name: '', phone: '' }
  ]);
  const [contactsSuccess, setContactsSuccess] = useState('');
  const [contactsError, setContactsError] = useState('');
  const [savingContacts, setSavingContacts] = useState(false);

  // Password states
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Notice states
  const [profileSuccess, setProfileSuccess] = useState('');
  const [profileError, setProfileError] = useState('');
  const [pwSuccess, setPwSuccess] = useState('');
  const [pwError, setPwError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const userEmail = localStorage.getItem('cs_user_email');
    if (!userEmail) {
      navigate('/login');
      return;
    }
    setEmail(userEmail);

    const savedUser = localStorage.getItem('cs_user');
    if (savedUser) {
      try {
        const userObj = JSON.parse(savedUser);
        setUsername(userObj.username || '');
      } catch (e) {
        setUsername(userEmail.split('@')[0]);
      }
    } else {
      setUsername(userEmail.split('@')[0]);
    }

    const localContacts = getStoredEmergencyContacts(userEmail);
    if (localContacts.length > 0) {
      setEmergencyContacts(localContacts);
    }

    api.users
      .getEmergencyContacts(userEmail)
      .then(res => {
        const dbContacts = sanitizeEmergencyContacts(res.emergencyContacts);
        if (dbContacts.length > 0) {
          setEmergencyContacts(dbContacts);
          saveEmergencyContactsLocally(userEmail, dbContacts);
        }
      })
      .catch(() => {
        // Fallback to local contacts if backend temporarily unreachable
      });
  }, [navigate]);

  const handleContactChange = (index: number, field: 'name' | 'phone', val: string) => {
    setContactsError('');
    setContactsSuccess('');
    setEmergencyContacts(prev => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: val };
      return next;
    });
  };

  const handleAddContactRow = () => {
    setContactsError('');
    setContactsSuccess('');
    setEmergencyContacts(prev => [...prev, { name: '', phone: '' }]);
  };

  const handleRemoveContactRow = (index: number) => {
    if (emergencyContacts.length <= 1) return;
    setContactsError('');
    setContactsSuccess('');
    setEmergencyContacts(prev => prev.filter((_, i) => i !== index));
  };

  const handleSaveEmergencyContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactsSuccess('');
    setContactsError('');

    const validContacts = sanitizeEmergencyContacts(emergencyContacts);
    if (validContacts.length === 0) {
      setContactsError('Harap isi minimal 1 nomor WhatsApp darurat yang valid (minimal 8 digit angka).');
      return;
    }

    setSavingContacts(true);
    try {
      let savedList = validContacts;
      try {
        const res = await api.users.updateEmergencyContacts({ email, contacts: validContacts });
        if (Array.isArray(res.emergencyContacts) && res.emergencyContacts.length > 0) {
          savedList = res.emergencyContacts;
        }
      } catch (apiErr: any) {
        if (apiErr?.message && !apiErr.message.toLowerCase().includes('fetch')) {
          throw apiErr;
        }
      }

      saveEmergencyContactsLocally(email, savedList);
      setEmergencyContacts(savedList);
      setContactsSuccess('Kontak darurat WhatsApp berhasil diperbarui!');
    } catch (err: any) {
      setContactsError(err?.message || 'Gagal menyimpan kontak darurat.');
    } finally {
      setSavingContacts(false);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSuccess('');
    setProfileError('');

    if (!username.trim()) {
      setProfileError('Nama Lengkap / Username tidak boleh kosong.');
      return;
    }

    setLoading(true);
    try {
      const response = await api.users.updateProfile({ email, username });
      localStorage.setItem('cs_user', JSON.stringify({ username: response.user.username, email: response.user.email }));
      setProfileSuccess('Profil Anda berhasil diperbarui!');
    } catch (err: any) {
      setProfileError(err.message || 'Gagal memperbarui profil di database.');
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSuccess('');
    setPwError('');

    if (!newPassword || !confirmPassword) {
      setPwError('Harap lengkapi semua kolom kata sandi.');
      return;
    }

    if (newPassword.length < 5) {
      setPwError('Kata sandi baru harus minimal 5 karakter.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setPwError('Konfirmasi kata sandi tidak cocok dengan kata sandi baru.');
      return;
    }

    setLoading(true);
    try {
      await api.users.updatePassword({ email, oldPassword, newPassword });
      setPwSuccess('Kata sandi berhasil diubah!');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPwError(err.message || 'Gagal memperbarui kata sandi di database.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    setLoading(true);
    setTimeout(() => {
      localStorage.removeItem('cs_user');
      localStorage.removeItem('cs_user_email');
      localStorage.removeItem('cs_user_token');
      localStorage.removeItem('cs_active_devices');
      localStorage.removeItem('cs_ai_personality');
      localStorage.removeItem('cs_onboarding_answers');
      localStorage.removeItem('cs_purchase_status');
      localStorage.removeItem('cs_emergency_contacts');
      sessionStorage.removeItem('cs_skip_emergency_this_register');
      sessionStorage.removeItem('cs_require_emergency_contact');
      navigate('/login');
    }, 600);
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F0F9FF] text-[#0F172A] font-sans">
      {/* Navigation Header */}
      <nav className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-4xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              to="/dashboard"
              className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-xl transition-colors text-[#475569] hover:text-[#0284C7] group shrink-0"
              title="Kembali ke Dashboard"
            >
              <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
            </Link>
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
            <div className="flex flex-col leading-none text-left min-w-0">
              <span className="text-sm sm:text-base font-black tracking-tight text-[#0F172A]">CARBONSENSE</span>
              <span className="hidden sm:block text-[10px] uppercase tracking-widest text-[#0284C7] font-mono font-bold">
                PROFIL PENGGUNA
              </span>
            </div>
          </div>
          <Link
            to="/dashboard"
            className="text-xs px-3 sm:px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:border-[#0284C7] text-[#475569] hover:text-[#0284C7] transition-all font-semibold shrink-0"
          >
            <span className="hidden sm:inline">&lt;- Kembali ke Dashboard</span>
            <span className="sm:hidden">Dashboard</span>
          </Link>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-3 sm:p-6 my-2 sm:my-4">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-3xl w-full"
        >
          <div className="mb-5 sm:mb-6">
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#0F172A]">Pengaturan Akun &amp; Keamanan</h1>
            <p className="text-xs text-[#475569] mt-1">
              Kelola identitas akun Anda, ubah kata sandi, atau keluar dari sesi aktif.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6">
            {/* Left Column */}
            <div className="md:col-span-7 space-y-4 sm:space-y-6">
              {/* Form Edit Profile */}
              <form
                onSubmit={handleUpdateProfile}
                className="p-4 sm:p-6 bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-md"
              >
                <div className="flex items-center gap-2.5 mb-5">
                  <User className="w-5 h-5 text-[#0284C7]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#0284C7]">
                    Informasi Profil
                  </h3>
                </div>

                {profileSuccess && (
                  <div className="mb-4 p-3 border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] rounded-xl text-xs font-semibold flex items-center gap-2">
                    <Check className="w-4 h-4" /> {profileSuccess}
                  </div>
                )}

                {profileError && (
                  <div className="mb-4 p-3 border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] rounded-xl text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4" /> {profileError}
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="block text-[11px] text-[#475569] font-semibold uppercase mb-1.5">
                      Email Akun (Tetap)
                    </label>
                    <div className="flex items-center gap-3 border border-slate-200 bg-slate-100 px-4 py-3 rounded-xl min-w-0">
                      <Mail className="w-4 h-4 text-[#475569] shrink-0" />
                      <span className="text-sm font-mono text-[#475569] truncate">{email}</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#475569] font-semibold uppercase mb-1.5">
                      Nama Lengkap / Nama Usaha
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="w-full bg-[#F9FAFB] border border-slate-300 focus:border-[#0284C7] focus:bg-white px-4 py-3 pl-11 rounded-xl text-base sm:text-sm font-bold text-[#0F172A] focus:outline-none transition-all"
                        placeholder="Ubah nama profil..."
                      />
                      <User className="w-4 h-4 text-[#475569] absolute left-4 top-1/2 -translate-y-1/2" />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all shadow-md shadow-[#0284C7]/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                  >
                    <Save className="w-4 h-4" /> Simpan Perubahan Profil
                  </button>
                </div>
              </form>

              {/* Editable Emergency Contacts Card */}
              <form
                onSubmit={handleSaveEmergencyContacts}
                className="p-4 sm:p-6 bg-white border-2 border-[#16A34A]/30 rounded-2xl sm:rounded-3xl shadow-md space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-[#16A34A] shrink-0" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#16A34A]">
                      Kontak Darurat WhatsApp
                    </h3>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10px] font-bold">
                    {sanitizeEmergencyContacts(emergencyContacts).length} Nomor Aktif
                  </span>
                </div>

                <p className="text-xs text-[#475569] leading-relaxed">
                  Nomor di bawah ini akan otomatis dihubungi saat kadar gas berbahaya terdeteksi. Anda dapat menambah atau mengubah kontak darurat kapan saja di sini.
                </p>

                {contactsSuccess && (
                  <div className="p-3 border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] rounded-xl text-xs font-semibold flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0" /> {contactsSuccess}
                  </div>
                )}

                {contactsError && (
                  <div className="p-3 border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] rounded-xl text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" /> {contactsError}
                  </div>
                )}

                <div className="space-y-3">
                  {emergencyContacts.map((contact, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[#0284C7] font-bold">
                          Kontak Darurat #{idx + 1}
                        </span>
                        {emergencyContacts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveContactRow(idx)}
                            className="text-[11px] text-[#DC2626] hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Hapus
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-semibold text-[#475569] mb-1">
                            Nama Kontak
                          </label>
                          <input
                            type="text"
                            value={contact.name}
                            onChange={(e) => handleContactChange(idx, 'name', e.target.value)}
                            placeholder="Bpk. Budi"
                            className="w-full px-3 py-2.5 rounded-xl bg-white border border-slate-300 text-base sm:text-xs text-[#0F172A] focus:outline-none focus:border-[#16A34A]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-[#475569] mb-1">
                            Nomor WhatsApp
                          </label>
                          <input
                            type="tel"
                            value={contact.phone}
                            onChange={(e) => handleContactChange(idx, 'phone', e.target.value)}
                            placeholder="+6281234567890"
                            className="w-full px-3 py-2.5 rounded-xl bg-white border border-slate-300 text-base sm:text-xs font-mono text-[#0F172A] focus:outline-none focus:border-[#16A34A]"
                          />
                        </div>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={handleAddContactRow}
                    className="w-full py-2.5 rounded-xl border border-dashed border-[#16A34A] text-[#16A34A] hover:bg-[#F0FDF4] text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> Tambah Nomor WhatsApp Lain
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={savingContacts}
                  className="w-full py-3 bg-[#16A34A] hover:bg-green-700 text-white font-extrabold text-xs rounded-xl transition-all shadow-md shadow-[#16A34A]/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingContacts ? 'Menyimpan...' : 'Simpan Kontak Darurat'}</span>
                </button>
              </form>

              {/* Logout Card */}
              <div className="p-4 sm:p-6 bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-md">
                <div className="flex items-center gap-2.5 mb-2">
                  <Shield className="w-4 h-4 text-[#475569]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                    Keluar Sesi Akun
                  </h3>
                </div>
                <p className="text-xs text-[#475569] mb-4 leading-relaxed">
                  Keluar dari akun Anda pada perangkat ini. Anda dapat masuk kembali kapan saja menggunakan email terdaftar.
                </p>

                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loading}
                  className="w-full py-3 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] active:scale-95 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" /> {loading ? 'Mengeluarkan...' : 'Keluar dari Akun'}
                </button>
              </div>
            </div>

            {/* Right Column: Password Change */}
            <div className="md:col-span-5">
              <form
                onSubmit={handleChangePassword}
                className="p-4 sm:p-6 bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-md h-full flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center gap-2.5 mb-5">
                    <Key className="w-5 h-5 text-[#0284C7]" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#0284C7]">
                      Ubah Kata Sandi
                    </h3>
                  </div>

                  {pwSuccess && (
                    <div className="mb-4 p-3 border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] rounded-xl text-xs font-semibold flex items-center gap-2">
                      <Check className="w-4 h-4" /> {pwSuccess}
                    </div>
                  )}

                  {pwError && (
                    <div className="mb-4 p-3 border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] rounded-xl text-xs font-semibold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4" /> {pwError}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <label className="block text-[11px] text-[#475569] font-semibold uppercase mb-1.5">
                        Kata Sandi Lama (Opsional)
                      </label>
                      <div className="relative">
                        <input
                          type="password"
                          value={oldPassword}
                          onChange={(e) => setOldPassword(e.target.value)}
                          className="w-full bg-[#F9FAFB] border border-slate-300 focus:border-[#0284C7] focus:bg-white px-4 py-3 pl-11 rounded-xl text-base sm:text-xs font-bold text-[#0F172A] focus:outline-none transition-all"
                          placeholder="Masukkan sandi lama..."
                        />
                        <Lock className="w-4 h-4 text-[#475569] absolute left-4 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#475569] font-semibold uppercase mb-1.5">
                        Kata Sandi Baru
                      </label>
                      <div className="relative">
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="w-full bg-[#F9FAFB] border border-slate-300 focus:border-[#0284C7] focus:bg-white px-4 py-3 pl-11 rounded-xl text-base sm:text-xs font-bold text-[#0F172A] focus:outline-none transition-all"
                          placeholder="Minimal 5 karakter..."
                        />
                        <Key className="w-4 h-4 text-[#475569] absolute left-4 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#475569] font-semibold uppercase mb-1.5">
                        Ulangi Kata Sandi Baru
                      </label>
                      <div className="relative">
                        <input
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="w-full bg-[#F9FAFB] border border-slate-300 focus:border-[#0284C7] focus:bg-white px-4 py-3 pl-11 rounded-xl text-base sm:text-xs font-bold text-[#0F172A] focus:outline-none transition-all"
                          placeholder="Ketik ulang sandi baru..."
                        />
                        <Check className="w-4 h-4 text-[#475569] absolute left-4 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-6 py-3 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all active:scale-95 shadow-md shadow-[#0284C7]/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  Simpan Kata Sandi Baru
                </button>
              </form>
            </div>
          </div>
        </motion.div>
      </main>

      <footer className="py-5 text-center text-xs text-[#475569] border-t border-slate-200 bg-white">
        CarbonSense — Sistem Pemantauan Keamanan Udara &amp; Gas
      </footer>
    </div>
  );
}
