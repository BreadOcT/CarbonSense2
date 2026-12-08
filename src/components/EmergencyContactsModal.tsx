import React, { useState, useEffect } from 'react';
import { AlertTriangle, Phone, Plus, Trash2, ShieldCheck, ArrowRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, EmergencyContactItem } from '../lib/api';

export function sanitizeEmergencyContacts(list: unknown): EmergencyContactItem[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((c: any) => ({
      name: String(c?.name || '').trim() || 'Kontak Darurat',
      phone: String(c?.phone || '').trim()
    }))
    .filter(c => c.phone.replace(/[^0-9]/g, '').length >= 8);
}

export function getStoredEmergencyContacts(email?: string | null): EmergencyContactItem[] {
  const keys = email ? [`cs_emergency_contacts_${email}`] : ['cs_emergency_contacts'];
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = sanitizeEmergencyContacts(JSON.parse(raw));
      if (parsed.length > 0) return parsed;
    } catch {
      // ignore malformed JSON
    }
  }
  return [];
}

export function saveEmergencyContactsLocally(email: string, contacts: EmergencyContactItem[]) {
  const valid = sanitizeEmergencyContacts(contacts);
  const serialized = JSON.stringify(valid);

  if (email) {
    localStorage.setItem(`cs_emergency_contacts_${email}`, serialized);
  }
  localStorage.setItem('cs_emergency_contacts', serialized);

  // Also sync any cached per-device emergency contact keys for active devices
  try {
    const activeDevs = JSON.parse(localStorage.getItem('cs_active_devices') || '[]');
    if (Array.isArray(activeDevs)) {
      for (const devId of activeDevs) {
        if (devId) {
          localStorage.setItem(`cs_emergency_contacts_${devId}`, serialized);
        }
      }
    }
  } catch {
    // ignore
  }

  window.dispatchEvent(new CustomEvent('cs-emergency-contacts-updated', { detail: valid }));
}

interface EmergencyContactsModalProps {
  isOpen: boolean;
  email: string;
  mode: 'register' | 'login_warning';
  onSaved: (contacts: EmergencyContactItem[]) => void;
  onSkip?: () => void;
}

export default function EmergencyContactsModal({
  isOpen,
  email,
  mode,
  onSaved,
  onSkip
}: EmergencyContactsModalProps) {
  const [contacts, setContacts] = useState<EmergencyContactItem[]>([{ name: '', phone: '' }]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const existing = getStoredEmergencyContacts(email);
      setContacts(existing.length > 0 ? existing : [{ name: '', phone: '' }]);
      setError('');
    }
  }, [isOpen, email]);

  const handleChange = (index: number, field: 'name' | 'phone', val: string) => {
    setError('');
    setContacts(prev => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: val };
      return next;
    });
  };

  const handleAddRow = () => {
    setContacts(prev => [...prev, { name: '', phone: '' }]);
  };

  const handleRemoveRow = (index: number) => {
    if (contacts.length <= 1) return;
    setContacts(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const validContacts = sanitizeEmergencyContacts(contacts);
    if (validContacts.length === 0) {
      setError('Mohon isi minimal 1 nomor WhatsApp darurat yang valid (minimal 8 digit angka, contoh: +6281234567890).');
      return;
    }

    setSaving(true);
    try {
      let savedContacts = validContacts;
      if (email) {
        try {
          const res = await api.users.updateEmergencyContacts({ email, contacts: validContacts });
          if (Array.isArray(res.emergencyContacts) && res.emergencyContacts.length > 0) {
            savedContacts = res.emergencyContacts;
          }
        } catch (apiErr: any) {
          // If backend returned a validation error, show it; if network unreachable, still persist locally
          if (apiErr?.message && !apiErr.message.toLowerCase().includes('fetch')) {
            throw apiErr;
          }
          console.warn('Backend unreachable when saving emergency contacts, saved locally:', apiErr);
        }
      }

      saveEmergencyContactsLocally(email, savedContacts);
      sessionStorage.removeItem('cs_require_emergency_contact');
      onSaved(savedContacts);
    } catch (err: any) {
      setError(err?.message || 'Gagal menyimpan kontak darurat. Silakan coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  const isWarning = mode === 'login_warning';

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            className="bg-white rounded-3xl p-5 sm:p-6 max-w-lg w-full border border-slate-200 shadow-2xl my-auto"
          >
            {/* Header */}
            <div className="flex items-start gap-3 mb-4">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  isWarning
                    ? 'bg-[#FEF3C7] border-[#F59E0B]/40 text-[#D97706]'
                    : 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                }`}
              >
                {isWarning ? <AlertTriangle className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <span
                  className={`inline-block text-[10px] font-mono uppercase tracking-wider font-extrabold mb-0.5 ${
                    isWarning ? 'text-[#D97706]' : 'text-[#15803D]'
                  }`}
                >
                  {isWarning ? 'Peringatan Wajib • Keamanan Akun' : 'Setup Awal Keamanan Akun'}
                </span>
                <h3 className="text-base sm:text-lg font-extrabold text-[#0F172A] leading-snug">
                  {isWarning
                    ? 'Kontak Darurat WhatsApp Belum Diisi'
                    : 'Atur Kontak Darurat WhatsApp'}
                </h3>
              </div>
            </div>

            {/* Banner Info / Warning */}
            <div
              className={`mb-4 p-3.5 rounded-2xl border text-xs leading-relaxed ${
                isWarning
                  ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
                  : 'bg-[#F0F9FF] border-[#BAE6FD] text-[#0369A1]'
              }`}
            >
              {isWarning ? (
                <>
                  <strong>Perhatian:</strong> Akun <span className="font-mono font-bold">{email}</span> belum memiliki nomor WhatsApp darurat. Anda <strong>diharuskan mengisi minimal 1 kontak darurat</strong> agar sistem dapat mengirim peringatan otomatis saat terjadi kebocoran gas berbahaya.
                </>
              ) : (
                <>
                  Masukkan satu atau beberapa nomor WhatsApp (pemilik rumah, anggota keluarga, atau penanggung jawab) yang akan menerima peringatan otomatis saat kadar gas berbahaya terdeteksi.
                </>
              )}
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] text-xs font-semibold">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                {contacts.map((contact, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-[#0284C7] font-bold">
                        Kontak Darurat #{idx + 1}
                      </span>
                      {contacts.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          className="text-[11px] text-[#DC2626] hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] text-[#475569] mb-1 font-semibold">
                          Nama Kontak
                        </label>
                        <input
                          type="text"
                          value={contact.name}
                          onChange={(e) => handleChange(idx, 'name', e.target.value)}
                          placeholder="Bpk. Budi"
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-base sm:text-xs text-[#0F172A] focus:outline-none focus:border-[#0284C7]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#475569] mb-1 font-semibold">
                          Nomor WhatsApp
                        </label>
                        <input
                          type="tel"
                          required={idx === 0}
                          value={contact.phone}
                          onChange={(e) => handleChange(idx, 'phone', e.target.value)}
                          placeholder="+6281234567890"
                          className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-base sm:text-xs font-mono text-[#0F172A] focus:outline-none focus:border-[#0284C7]"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddRow}
                className="w-full py-2.5 rounded-xl border border-dashed border-[#0284C7]/50 text-[#0284C7] hover:bg-[#F0F9FF] text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Tambah Nomor WhatsApp Lain
              </button>

              <div className="pt-2 space-y-2">
                <button
                  type="submit"
                  disabled={saving}
                  className={`w-full py-3.5 rounded-xl text-white font-extrabold text-xs transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
                    isWarning
                      ? 'bg-[#D97706] hover:bg-[#B45309] shadow-[#D97706]/25'
                      : 'bg-[#16A34A] hover:bg-green-700 shadow-[#16A34A]/25'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{saving ? 'Menyimpan...' : 'Simpan Kontak Darurat & Lanjutkan'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                {mode === 'register' && onSkip && (
                  <button
                    type="button"
                    onClick={onSkip}
                    disabled={saving}
                    className="w-full py-2.5 rounded-xl border border-slate-200 bg-[#F9FAFB] hover:bg-slate-100 text-[#475569] font-bold text-xs transition-colors cursor-pointer"
                  >
                    Isi Nanti (Akan Diminta Saat Login Berikutnya)
                  </button>
                )}
              </div>

              <p className="text-[11px] text-center text-[#475569]">
                Daftar kontak darurat dapat diubah kapan saja melalui halaman <strong>Profil Akun &amp; Keamanan</strong>.
              </p>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
