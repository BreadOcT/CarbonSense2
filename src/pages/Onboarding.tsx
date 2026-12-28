import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BrainCircuit,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  ShieldAlert,
  Activity,
  Brain,
  Cpu,
  Check,
  AlertCircle,
  Layers,
  Lock,
  Save
} from 'lucide-react';
import { motion } from 'framer-motion';
import { api } from '../lib/api';
import { getStoredEmergencyContacts } from '../components/EmergencyContactsModal';

interface OnboardingQuestion {
  id: string;
  title: string;
  desc: string;
  options: string[];
  allowCustom?: boolean;
  customPlaceholder?: string;
}

export interface EmergencyContact {
  name: string;
  phone: string;
}

const MAX_DESKTOP_SIDE_BY_SIDE = 3;

const questions: OnboardingQuestion[] = [
  {
    id: 'lokasi',
    title: 'Di Ruangan Mana Alat Ini Dipasang?',
    desc: 'Pilih lokasi pemasangan agar sistem bisa memberikan saran keamanan yang paling tepat.',
    options: [
      'Dapur / Tempat Masak',
      'Ruang Tamu / Keluarga',
      'Kamar Tidur',
      'Ruang Kerja / Usaha',
      'Gudang / Penyimpanan',
      'Lainnya'
    ],
    allowCustom: true,
    customPlaceholder: 'Garasi / Area Kasir'
  },
  {
    id: 'sirkulasi',
    title: 'Bagaimana Kondisi Pertukaran Udara di Ruangan Tersebut?',
    desc: 'Kondisi jendela dan ventilasi sangat mempengaruhi seberapa cepat gas berkumpul.',
    options: [
      'Ruangan Tertutup Ber-AC',
      'Jendela Sering Dibuka',
      'Ada Kipas Penyedot Udara (Exhaust Fan)',
      'Ruangan Semi-Terbuka',
      'Lainnya'
    ],
    allowCustom: true,
    customPlaceholder: 'Ventilasi atas + kipas dinding'
  },
  {
    id: 'kapasitas',
    title: 'Berapa Banyak Orang yang Biasanya Ada di Ruangan Ini?',
    desc: 'Perkiraan rata-rata orang yang beraktivitas di ruangan tersebut setiap harinya.',
    options: ['1 - 2 Orang', '3 - 5 Orang', 'Lebih dari 5 Orang', 'Jarang Ada Orang'],
    allowCustom: false
  },
  {
    id: 'polutan',
    title: 'Apa Sumber Asap atau Gas yang Paling Dekat dengan Alat?',
    desc: 'Pilih sumber gas atau asap yang paling sering digunakan di dekat alat.',
    options: [
      'Kompor Gas / Tabung LPG',
      'Asap Rokok',
      'Asap Kendaraan / Mesin / Genset',
      'Tidak Ada Sumber Asap',
      'Lainnya'
    ],
    allowCustom: true,
    customPlaceholder: 'Pemanggang Roti / Boiler'
  },
  {
    id: 'luas_ruang',
    title: 'Kira-kira Seberapa Luas Ruangan Tempat Alat Dipasang?',
    desc: 'Semakin kecil ruangan, semakin cepat gas berbahaya menumpuk jika terjadi kebocoran.',
    options: [
      'Kecil (Kurang dari 3x3 meter)',
      'Sedang (Sekitar 4x5 meter)',
      'Luas (Lebih dari 5x5 meter)',
      'Lainnya'
    ],
    allowCustom: true,
    customPlaceholder: '6x8 meter'
  },
  {
    id: 'detektor_lain',
    title: 'Apakah Sudah Ada Alat Pemadam (APAR) atau Alarm Asap Lain?',
    desc: 'Informasi ini membantu kami menyusun langkah penyelamatan jika terjadi kondisi darurat.',
    options: ['Sudah Ada dan Aktif', 'Ada Tapi Jarang Dicek', 'Belum Ada Sama Sekali', 'Lainnya'],
    allowCustom: true,
    customPlaceholder: 'APAR 3kg di dekat pintu'
  }
];

function generateDynamicFallbackSummary(answers: Record<string, string>): string {
  const lokasi = answers.lokasi || 'Ruangan';
  const sirkulasi = answers.sirkulasi || 'sirkulasi standar';
  const kapasitas = answers.kapasitas || '1 - 2 Orang';
  const polutan = answers.polutan || 'Tidak Ada Sumber Asap';
  const luas = answers.luas_ruang || 'Sedang';

  let summary = `Halo! Saya **CarbonSense AI**. Saya telah menganalisis profil ruangan Anda. Alat pemantau dipasang di **${lokasi}** dengan perkiraan ukuran **${luas}**. `;

  if (sirkulasi.toLowerCase().includes('tertutup')) {
    summary += `Karena kondisi ruangan **${sirkulasi}**, gas atau asap berpotensi lebih cepat berkumpul dengan aktivitas sekitar **${kapasitas}**. `;
  } else {
    summary += `Didukung oleh kondisi **${sirkulasi}**, pertukaran udara akan membantu menjaga kenyamanan bagi **${kapasitas}** di ruangan ini. `;
  }

  if (polutan !== 'Tidak Ada Sumber Asap' && polutan !== 'Tidak Ada') {
    summary += `Adanya sumber gas/asap dari **${polutan}** di sekitar area ini membuat sistem menyiagakan pemantauan kebocoran secara aktif agar Anda selalu aman.`;
  } else {
    summary += `Pemantauan kualitas udara akan berjalan secara otomatis guna memastikan keamanan harian keluarga dan ruangan Anda.`;
  }

  return summary;
}

function resolvePendingDevices(queryDeviceId: string | null): string[] {
  let queue: string[] = [];
  try {
    const parsed = JSON.parse(localStorage.getItem('cs_pending_onboarding_devices') || '[]');
    if (Array.isArray(parsed)) {
      queue = parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()));
    }
  } catch {
    queue = [];
  }

  // Keep only devices not yet completed in the queue
  const uncompletedQueue = queue.filter(
    id => localStorage.getItem(`cs_device_onboarding_completed_${id}`) !== 'true'
  );

  if (queryDeviceId && !uncompletedQueue.includes(queryDeviceId)) {
    // If query device isn't in queue: include it if uncompleted, or as single target when queue is empty
    const isQueryCompleted =
      localStorage.getItem(`cs_device_onboarding_completed_${queryDeviceId}`) === 'true';
    if (!isQueryCompleted || uncompletedQueue.length === 0) {
      return [queryDeviceId, ...uncompletedQueue];
    }
  }

  if (uncompletedQueue.length > 0) {
    return uncompletedQueue;
  }

  try {
    const active = JSON.parse(localStorage.getItem('cs_active_devices') || '[]');
    if (Array.isArray(active) && active.length > 0) {
      return [active[0]];
    }
  } catch {
    // ignore
  }

  return ['ALAT-UTAMA'];
}

export default function Onboarding() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const userEmail = localStorage.getItem('cs_user_email');
  const queryDeviceId = searchParams.get('deviceId');

  // Desktop (>= 1024px) supports side-by-side up to 3 devices; mobile/tablet shows 1 device per page
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const [pendingDevices, setPendingDevices] = useState<string[]>(() =>
    resolvePendingDevices(queryDeviceId)
  );
  const [completedCountInSession, setCompletedCountInSession] = useState<number>(0);

  // Sync pendingDevices if queryDeviceId changes externally
  useEffect(() => {
    setPendingDevices(resolvePendingDevices(queryDeviceId));
  }, [queryDeviceId]);

  const activeBatchDevices = useMemo(() => {
    const batchSize = isDesktop ? MAX_DESKTOP_SIDE_BY_SIDE : 1;
    return pendingDevices.slice(0, batchSize);
  }, [pendingDevices, isDesktop]);

  const remainingAfterBatch = useMemo(() => {
    const batchSet = new Set(activeBatchDevices);
    return pendingDevices.filter(id => !batchSet.has(id));
  }, [pendingDevices, activeBatchDevices]);

  const totalSessionDevices = completedCountInSession + pendingDevices.length;
  const isSideBySide = isDesktop && activeBatchDevices.length > 1;

  const firstTargetDevice = activeBatchDevices[0] || 'ALAT-UTAMA';
  const onboardingCompleted =
    activeBatchDevices.length === 1 &&
    localStorage.getItem(`cs_device_onboarding_completed_${firstTargetDevice}`) === 'true';

  // Per-device answer states (preserved cleanly across desktop/mobile resize)
  const [answersByDevice, setAnswersByDevice] = useState<Record<string, Record<string, string>>>({});
  const [customModeByDevice, setCustomModeByDevice] = useState<Record<string, Record<string, boolean>>>({});
  const [customTextByDevice, setCustomTextByDevice] = useState<Record<string, Record<string, string>>>({});
  const [formError, setFormError] = useState('');

  const [showSummary, setShowSummary] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [aiSummariesByDevice, setAiSummariesByDevice] = useState<Record<string, string>>({});
  const [loadingSummary, setLoadingSummary] = useState(false);

  // Sequential form locking for side-by-side desktop mode:
  // 0 = Form 1 active, 1 = Form 2 active (Form 1 locked), ..., activeBatchDevices.length = all forms confirmed
  const [activeFormIdx, setActiveFormIdx] = useState<number>(0);
  const [confirmedInBatch, setConfirmedInBatch] = useState<Record<string, boolean>>({});

  // Hydrate previously saved answers for any device entering activeBatchDevices
  const batchKey = activeBatchDevices.join('|');
  useEffect(() => {
    setFormError('');
    setActiveFormIdx(0);
    setConfirmedInBatch({});
    setAnswersByDevice(prev => {
      const next = { ...prev };
      let changed = false;
      for (const devId of activeBatchDevices) {
        if (next[devId] !== undefined) continue;
        changed = true;
        const saved = localStorage.getItem(`cs_onboarding_answers_${devId}`);
        const devAnswers: Record<string, string> = {};
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
              for (const q of questions) {
                const found = parsed.find((a: any) => a?.id === q.id)?.value;
                if (found) devAnswers[q.id] = found;
              }
            }
          } catch {
            // ignore
          }
        }
        next[devId] = devAnswers;
      }
      return changed ? next : prev;
    });

    setCustomModeByDevice(prevMode => {
      const nextMode = { ...prevMode };
      let modeChanged = false;
      const customTextsToSet: Record<string, Record<string, string>> = {};

      for (const devId of activeBatchDevices) {
        if (nextMode[devId] !== undefined) continue;
        modeChanged = true;
        const devMode: Record<string, boolean> = {};
        const devText: Record<string, string> = {};
        const saved = localStorage.getItem(`cs_onboarding_answers_${devId}`);
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
              for (const q of questions) {
                const found = parsed.find((a: any) => a?.id === q.id)?.value;
                if (found) {
                  const presetOptions = q.options.filter(o => o !== 'Lainnya');
                  if (q.allowCustom && !presetOptions.includes(found)) {
                    devMode[q.id] = true;
                    devText[q.id] = found;
                  }
                }
              }
            }
          } catch {
            // ignore
          }
        }
        nextMode[devId] = devMode;
        customTextsToSet[devId] = devText;
      }

      if (Object.keys(customTextsToSet).length > 0) {
        setCustomTextByDevice(prevText => ({ ...prevText, ...customTextsToSet }));
      }
      return modeChanged ? nextMode : prevMode;
    });
  }, [batchKey]);

  const getEffectiveAnswer = (devId: string, qId: string): string => {
    if (customModeByDevice[devId]?.[qId]) {
      return (customTextByDevice[devId]?.[qId] || '').trim();
    }
    return (answersByDevice[devId]?.[qId] || '').trim();
  };

  const handleSelectOption = (devId: string, q: OnboardingQuestion, opt: string) => {
    setFormError('');
    if (opt === 'Lainnya' && q.allowCustom) {
      setCustomModeByDevice(prev => ({
        ...prev,
        [devId]: { ...(prev[devId] || {}), [q.id]: true }
      }));
      const existingCustom = (customTextByDevice[devId]?.[q.id] || '').trim();
      setAnswersByDevice(prev => ({
        ...prev,
        [devId]: { ...(prev[devId] || {}), [q.id]: existingCustom }
      }));
      return;
    }

    setCustomModeByDevice(prev => ({
      ...prev,
      [devId]: { ...(prev[devId] || {}), [q.id]: false }
    }));
    setAnswersByDevice(prev => ({
      ...prev,
      [devId]: { ...(prev[devId] || {}), [q.id]: opt }
    }));
  };

  const handleCustomTextChange = (devId: string, qId: string, val: string) => {
    setFormError('');
    setCustomTextByDevice(prev => ({
      ...prev,
      [devId]: { ...(prev[devId] || {}), [qId]: val }
    }));
    setAnswersByDevice(prev => ({
      ...prev,
      [devId]: { ...(prev[devId] || {}), [qId]: val.trim() }
    }));
  };

  const getDeviceAnsweredCount = (devId: string) =>
    questions.filter(q => Boolean(getEffectiveAnswer(devId, q.id))).length;

  const totalBatchQuestions = activeBatchDevices.length * questions.length;
  const totalBatchAnswered = activeBatchDevices.reduce(
    (sum, devId) => sum + getDeviceAnsweredCount(devId),
    0
  );
  const overallBatchProgress = showSummary
    ? 100
    : totalBatchQuestions > 0
    ? Math.round((totalBatchAnswered / totalBatchQuestions) * 100)
    : 0;

  const allBatchFormsConfirmed =
    isSideBySide &&
    activeFormIdx >= activeBatchDevices.length &&
    activeBatchDevices.every(devId => Boolean(confirmedInBatch[devId]) && getDeviceAnsweredCount(devId) === questions.length);

  const handleSubmitSingleForm = (devId: string, devIdx: number) => {
    setFormError('');
    const firstMissing = questions.find(q => !getEffectiveAnswer(devId, q.id));
    if (firstMissing) {
      setFormError(
        `Harap lengkapi pertanyaan "${firstMissing.title}" pada alat ${devId} terlebih dahulu sebelum melanjutkan.`
      );
      const el = document.getElementById(`onboarding-q-${devId}-${firstMissing.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    // Save this form's answers to localStorage immediately
    const finalAnswersArr = questions.map(q => ({
      id: q.id,
      value: getEffectiveAnswer(devId, q.id)
    }));
    localStorage.setItem(`cs_onboarding_answers_${devId}`, JSON.stringify(finalAnswersArr));

    setConfirmedInBatch(prev => ({ ...prev, [devId]: true }));
    const nextIdx = devIdx + 1;
    setActiveFormIdx(nextIdx);

    if (nextIdx < activeBatchDevices.length) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setTimeout(() => {
        const finalEl = document.getElementById('batch-final-submit-section');
        if (finalEl) {
          finalEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 80);
    }
  };

  const handleGoToPreviousForm = (targetIdx: number) => {
    if (targetIdx < 0) return;
    setFormError('');
    setActiveFormIdx(targetIdx);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleProceedToSummary = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    // Validate every device in the current batch
    for (const devId of activeBatchDevices) {
      const firstMissing = questions.find(q => !getEffectiveAnswer(devId, q.id));
      if (firstMissing) {
        setFormError(
          activeBatchDevices.length > 1
            ? `Harap lengkapi pertanyaan "${firstMissing.title}" pada alat ${devId} terlebih dahulu.`
            : `Harap lengkapi pertanyaan "${firstMissing.title}" terlebih dahulu.`
        );
        const el = document.getElementById(`onboarding-q-${devId}-${firstMissing.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
    }

    setShowSummary(true);
    setLoadingSummary(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const queryText =
      'Berikan kalimat kesimpulan analisis profil ruangan asisten AI pintar dalam bahasa Indonesia yang ramah dan mudah dipahami orang awam. Perkenalkan diri Anda sebagai CarbonSense AI pendeteksi gas karbon. Sebutkan secara ringkas (maksimal 3 kalimat) tentang lokasi pemasangan alat, luas ruangan, kondisi sirkulasi udara, jumlah orang, dan sumber gas terdekat.';

    Promise.all(
      activeBatchDevices.map(async devId => {
        const finalAnswers: Record<string, string> = {};
        for (const q of questions) {
          finalAnswers[q.id] = getEffectiveAnswer(devId, q.id);
        }
        try {
          const res = await api.ai.getRecommendation({
            question: queryText,
            profile: {
              lokasi: finalAnswers.lokasi || 'Dapur / Tempat Masak',
              sirkulasi: finalAnswers.sirkulasi || 'Jendela Sering Dibuka',
              kapasitas: finalAnswers.kapasitas || '1 - 2 Orang',
              polutan: [finalAnswers.polutan].filter(Boolean),
              rentan: 'Tidak Ada',
              luas_ruang: finalAnswers.luas_ruang || 'Sedang (Sekitar 4x5 meter)',
              detektor_lain: finalAnswers.detektor_lain || 'Belum Ada Sama Sekali'
            },
            carbonLevel: 0,
            type: 'profile_summary'
          });
          return [devId, res] as const;
        } catch (err) {
          console.error(`Failed to load AI summary for ${devId}:`, err);
          return [devId, generateDynamicFallbackSummary(finalAnswers)] as const;
        }
      })
    ).then(entries => {
      const map: Record<string, string> = {};
      for (const [devId, text] of entries) {
        map[devId] = text;
      }
      setAiSummariesByDevice(prev => ({ ...prev, ...map }));
      setLoadingSummary(false);
    });
  };

  const handleFinishBatch = () => {
    setIsFinishing(true);
    const existingContacts = getStoredEmergencyContacts(userEmail);

    for (const devId of activeBatchDevices) {
      const finalAnswersArr = questions.map(q => ({
        id: q.id,
        value: getEffectiveAnswer(devId, q.id)
      }));

      const lokasiVal = getEffectiveAnswer(devId, 'lokasi') || 'Dapur / Tempat Masak';
      const sirkulasiVal = getEffectiveAnswer(devId, 'sirkulasi') || 'Jendela Sering Dibuka';
      const kapasitasVal = getEffectiveAnswer(devId, 'kapasitas') || '1 - 2 Orang';
      const polutanVal = getEffectiveAnswer(devId, 'polutan') || 'Kompor Gas / Tabung LPG';
      const luasVal = getEffectiveAnswer(devId, 'luas_ruang') || 'Sedang (Sekitar 4x5 meter)';
      const detektorVal = getEffectiveAnswer(devId, 'detektor_lain') || 'Belum Ada Sama Sekali';

      const profile = {
        deviceId: devId,
        lokasi: lokasiVal,
        sirkulasi: sirkulasiVal,
        kapasitas: kapasitasVal,
        polutan: [polutanVal].filter(Boolean) as string[],
        rentan: 'Tidak Ada',
        luas_ruang: luasVal,
        detektor_lain: detektorVal,
        ...(existingContacts.length > 0
          ? { wa_darurat: existingContacts[0].phone, emergency_contacts: existingContacts }
          : {})
      };

      localStorage.setItem(`cs_onboarding_answers_${devId}`, JSON.stringify(finalAnswersArr));
      localStorage.setItem(`cs_ai_personality_${devId}`, JSON.stringify(profile));
      localStorage.setItem(`cs_device_onboarding_completed_${devId}`, 'true');

      // Update active fallback keys with the latest configured device
      localStorage.setItem('cs_onboarding_answers', JSON.stringify(finalAnswersArr));
      localStorage.setItem('cs_ai_personality', JSON.stringify(profile));

      if (userEmail) {
        localStorage.setItem(`cs_onboarding_answers_${userEmail}`, JSON.stringify(finalAnswersArr));
        localStorage.setItem(`cs_ai_personality_${userEmail}`, JSON.stringify(profile));
        localStorage.setItem(`cs_onboarding_completed_${userEmail}`, 'true');
      }
    }

    // Add newly onboarded devices into cs_active_devices (keeping only verified onboarded devices)
    try {
      const existingActive = JSON.parse(localStorage.getItem('cs_active_devices') || '[]');
      const validExisting = Array.isArray(existingActive)
        ? existingActive.filter(
            (id: string) =>
              typeof id === 'string' &&
              localStorage.getItem(`cs_device_onboarding_completed_${id}`) === 'true'
          )
        : [];
      const mergedActive = Array.from(new Set([...validExisting, ...activeBatchDevices]));
      localStorage.setItem('cs_active_devices', JSON.stringify(mergedActive));
    } catch {
      localStorage.setItem('cs_active_devices', JSON.stringify(activeBatchDevices));
    }

    // Notify GasAnomalyNotifier so newly onboarded devices immediately start real-time monitoring
    window.dispatchEvent(new CustomEvent('cs-device-onboarded', { detail: activeBatchDevices }));

    const nextRemaining = remainingAfterBatch.filter(
      id => localStorage.getItem(`cs_device_onboarding_completed_${id}`) !== 'true'
    );

    if (nextRemaining.length > 0) {
      localStorage.setItem('cs_pending_onboarding_devices', JSON.stringify(nextRemaining));
      setTimeout(() => {
        setCompletedCountInSession(prev => prev + activeBatchDevices.length);
        setPendingDevices(nextRemaining);
        setShowSummary(false);
        setIsFinishing(false);
        setSearchParams({ deviceId: nextRemaining[0] });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 600);
    } else {
      localStorage.removeItem('cs_pending_onboarding_devices');
      setTimeout(() => {
        navigate('/dashboard');
      }, 700);
    }
  };

  const mainContainerClass =
    isSideBySide && activeBatchDevices.length >= 3
      ? 'max-w-[1440px]'
      : isSideBySide && activeBatchDevices.length === 2
      ? 'max-w-6xl'
      : 'max-w-2xl';

  const sideBySideGridClass =
    isSideBySide && activeBatchDevices.length >= 3
      ? 'grid grid-cols-1 lg:grid-cols-3 gap-5 items-start'
      : isSideBySide && activeBatchDevices.length === 2
      ? 'grid grid-cols-1 lg:grid-cols-2 gap-6 items-start'
      : 'space-y-5';

  const batchRangeStart = completedCountInSession + 1;
  const batchRangeEnd = completedCountInSession + activeBatchDevices.length;

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F0F9FF] text-[#0F172A] font-sans">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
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
              <span className="font-black text-sm sm:text-base tracking-tight block leading-none text-[#0F172A]">
                CARBONSENSE
              </span>
              <span className="hidden sm:block text-[10px] text-[#0284C7] font-mono tracking-widest uppercase font-bold">
                PENGATURAN AWAL RUANGAN
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {onboardingCompleted && (
              <button
                type="button"
                onClick={() => navigate('/select-device')}
                className="text-[11px] sm:text-xs px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:border-[#0284C7] text-[#475569] hover:text-[#0284C7] transition-all font-semibold cursor-pointer"
              >
                <span className="hidden sm:inline">Lewati ke Pilih Alat</span>
                <span className="sm:hidden">Lewati</span>
              </button>
            )}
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
                localStorage.removeItem('cs_emergency_contacts');
                sessionStorage.removeItem('cs_skip_emergency_this_register');
                sessionStorage.removeItem('cs_require_emergency_contact');
                navigate('/login');
              }}
              className="text-[11px] sm:text-xs px-2.5 sm:px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:border-[#DC2626] text-[#475569] hover:text-[#DC2626] transition-all font-semibold cursor-pointer"
            >
              <span className="hidden sm:inline">Keluar Sesi</span>
              <span className="sm:hidden">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className={`flex-1 w-full ${mainContainerClass} mx-auto px-4 sm:px-6 py-6 sm:py-8`}>
        {/* Header Intro */}
        <div className="text-center mb-6 max-w-2xl mx-auto">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#E0F2FE] border border-[#0284C7]/30 flex items-center justify-center mx-auto mb-3 text-[#0284C7] shadow-sm">
            <BrainCircuit className="w-6 h-6 sm:w-7 sm:h-7" />
          </div>

          <div className="inline-flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 px-3 py-1 rounded-full bg-[#E0F2FE] border border-[#0284C7]/30 text-[#0284C7] text-[11px] sm:text-xs font-bold mb-2 max-w-full">
            {isSideBySide ? (
              <>
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Mode Side-by-Side: <strong>{activeBatchDevices.length} Alat</strong> (Alat{' '}
                  {batchRangeStart}–{batchRangeEnd} dari {totalSessionDevices})
                </span>
              </>
            ) : (
              <>
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Alat: <strong className="font-mono">{firstTargetDevice}</strong>
                </span>
                {totalSessionDevices > 1 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#0284C7] text-white text-[10px]">
                    Alat {batchRangeStart} dari {totalSessionDevices}
                  </span>
                )}
              </>
            )}
            {remainingAfterBatch.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#0284C7] text-white text-[10px]">
                +{remainingAfterBatch.length} alat berikutnya
              </span>
            )}
          </div>

          <h1 className="text-xl sm:text-2xl font-extrabold text-[#0F172A]">
            {isSideBySide
              ? `Atur Kondisi Ruangan ${activeBatchDevices.length} Alat Sekaligus`
              : 'Kenali Kondisi Ruangan Alat Ini'}
          </h1>
          <p className="text-xs text-[#475569] mt-1 leading-relaxed">
            {isSideBySide ? (
              <>
                Isi form masing-masing alat secara berdampingan di bawah ini.{' '}
                {remainingAfterBatch.length > 0
                  ? `Setelah ${activeBatchDevices.length} alat ini selesai disimpan, sistem akan langsung melanjutkan ke ${remainingAfterBatch.length} alat berikutnya hingga tuntas.`
                  : 'Pengaturan ini hanya dilakukan 1 kali per alat dan dapat diubah kapan saja di menu Pengaturan.'}
              </>
            ) : (
              <>
                Lengkapi seluruh pertanyaan di bawah ini secara berurutan (1 kali untuk alat{' '}
                <strong className="font-mono text-[#0F172A]">{firstTargetDevice}</strong>). Dapat diubah kapan saja di menu Pengaturan.
              </>
            )}
          </p>
        </div>

        {/* Overall Batch Progress Bar */}
        <div className="mb-6 bg-white/95 backdrop-blur-sm rounded-2xl p-3.5 border border-slate-200 shadow-sm">
          <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${overallBatchProgress}%` }}
              className="h-full bg-[#0284C7] transition-all duration-300"
            />
          </div>
          <div className="flex flex-wrap justify-between gap-2 mt-2 text-[10px] sm:text-[11px] font-mono text-[#475569] uppercase tracking-wider font-semibold">
            <span>
              {showSummary
                ? isSideBySide
                  ? `Ringkasan ${activeBatchDevices.length} Alat`
                  : 'Ringkasan Ruangan'
                : `${totalBatchAnswered} dari ${totalBatchQuestions} Pertanyaan Terjawab`}
            </span>
            <span>{overallBatchProgress}% Selesai</span>
          </div>
        </div>

        {isFinishing ? (
          <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-xl flex flex-col items-center justify-center py-16 text-center max-w-2xl mx-auto">
            <div className="w-16 h-16 rounded-full bg-[#E0F2FE] flex items-center justify-center mb-5">
              <Activity className="w-8 h-8 text-[#0284C7] animate-bounce" />
            </div>
            <h3 className="text-xl font-extrabold text-[#0F172A]">
              Menyimpan Pengaturan {activeBatchDevices.length > 1 ? `${activeBatchDevices.length} Alat` : 'Ruangan'}...
            </h3>
            <p className="text-xs text-[#475569] mt-2">
              {remainingAfterBatch.length > 0
                ? `Melanjutkan ke ${Math.min(
                    remainingAfterBatch.length,
                    isDesktop ? MAX_DESKTOP_SIDE_BY_SIDE : 1
                  )} alat berikutnya (${remainingAfterBatch.length} alat tersisa).`
                : 'Semua alat selesai diatur! Menyiapkan Dashboard pemantauan Anda.'}
            </p>
          </div>
        ) : showSummary ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-6"
          >
            <div className={sideBySideGridClass}>
              {activeBatchDevices.map((devId, devIdx) => {
                const sirkulasiVal = getEffectiveAnswer(devId, 'sirkulasi');
                const polutanVal = getEffectiveAnswer(devId, 'polutan');
                const isHighRisk =
                  sirkulasiVal.toLowerCase().includes('tertutup') ||
                  polutanVal.toLowerCase().includes('kompor') ||
                  polutanVal.toLowerCase().includes('rokok');
                const summaryText = aiSummariesByDevice[devId] || '';

                return (
                  <div
                    key={devId}
                    className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xl space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                      <div className="min-w-0">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-[#16A34A] font-bold block">
                          Ringkasan Alat #{batchRangeStart + devIdx}
                        </span>
                        <h2 className="text-base sm:text-lg font-extrabold text-[#0F172A] font-mono truncate">
                          {devId}
                        </h2>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] text-[10px] font-bold shrink-0">
                        Siap Disimpan
                      </span>
                    </div>

                    {/* AI Analysis Box */}
                    <div className="p-4 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD]">
                      {loadingSummary ? (
                        <div className="py-5 flex flex-col items-center justify-center gap-2">
                          <Brain className="w-6 h-6 text-[#0284C7] animate-spin" />
                          <span className="text-[11px] font-mono text-[#0284C7] uppercase tracking-wider font-bold text-center">
                            Menyusun Analisis Profil...
                          </span>
                        </div>
                      ) : (
                        <div className="text-xs leading-relaxed text-[#0F172A] text-left">
                          <span className="font-bold text-[#0284C7] block mb-1 uppercase tracking-wider text-[10px]">
                            Analisis CarbonSense AI:
                          </span>
                          <span
                            dangerouslySetInnerHTML={{
                              __html: summaryText.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                            }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Sensitivity Badge */}
                    <div
                      className={`p-3.5 rounded-2xl border flex items-start gap-3 ${
                        isHighRisk ? 'bg-[#FFF7ED] border-[#FED7AA]' : 'bg-[#F0FDF4] border-[#BBF7D0]'
                      }`}
                    >
                      {isHighRisk ? (
                        <ShieldAlert className="w-5 h-5 text-[#EA580C] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
                      )}
                      <div>
                        <h4
                          className={`font-bold text-xs ${
                            isHighRisk ? 'text-[#EA580C]' : 'text-[#16A34A]'
                          }`}
                        >
                          {isHighRisk ? 'Mode Peringatan Dini Aktif' : 'Mode Pemantauan Standar Aktif'}
                        </h4>
                        <p className="text-[11px] text-[#475569] mt-0.5 leading-relaxed">
                          {isHighRisk
                            ? 'Ruangan tertutup atau dekat sumber gas/asap — peringatan dini aktif lebih cepat.'
                            : 'Sirkulasi ruangan baik — pemantauan kebocoran gas aktif 24 jam.'}
                        </p>
                      </div>
                    </div>

                    {/* Saved Room Options Pills */}
                    <div className={`grid grid-cols-1 ${isSideBySide ? '' : 'sm:grid-cols-2'} gap-2 text-xs`}>
                      {[
                        { label: 'Lokasi Alat', val: getEffectiveAnswer(devId, 'lokasi') },
                        { label: 'Pertukaran Udara', val: getEffectiveAnswer(devId, 'sirkulasi') },
                        { label: 'Jumlah Orang', val: getEffectiveAnswer(devId, 'kapasitas') },
                        { label: 'Sumber Gas/Asap', val: getEffectiveAnswer(devId, 'polutan') },
                        { label: 'Ukuran Ruangan', val: getEffectiveAnswer(devId, 'luas_ruang') },
                        { label: 'Alat Pengaman Lain', val: getEffectiveAnswer(devId, 'detektor_lain') }
                      ].map(item => (
                        <div key={item.label} className="p-2.5 rounded-xl bg-[#F9FAFB] border border-slate-200">
                          <span className="text-[10px] text-[#475569] block">{item.label}</span>
                          <span className="font-bold text-[#0F172A]">{item.val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Summary Action Bar */}
            <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-md flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowSummary(false);
                  if (isSideBySide) {
                    setActiveFormIdx(Math.max(0, activeBatchDevices.length - 1));
                  }
                }}
                className="py-2.5 sm:py-0 text-xs font-bold text-[#475569] hover:text-[#0F172A] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Ubah Jawaban
              </button>
              <button
                type="button"
                onClick={handleFinishBatch}
                className="px-6 py-3.5 sm:py-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs transition-all shadow-lg shadow-[#0284C7]/25 flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>
                  {remainingAfterBatch.length > 0
                    ? activeBatchDevices.length > 1
                      ? `Simpan ${activeBatchDevices.length} Alat & Lanjut (${remainingAfterBatch.length} Alat Tersisa)`
                      : `Simpan & Atur Alat Berikutnya (${remainingAfterBatch.length} Tersisa)`
                    : activeBatchDevices.length > 1
                    ? `Simpan ${activeBatchDevices.length} Alat & Masuk ke Dashboard`
                    : 'Simpan & Masuk ke Dashboard'}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </motion.div>
        ) : (
          /* Scrollable Vertical Form(s): 1 column on mobile / single device, side-by-side up to 3 on desktop */
          <form onSubmit={handleProceedToSummary} className="space-y-6">
            {formError && (
              <div className="p-4 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Sequential Stepper Indicator for Side-by-Side Mode */}
            {isSideBySide && (
              <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {activeBatchDevices.map((devId, idx) => {
                    const isDone = idx < activeFormIdx && confirmedInBatch[devId];
                    const isCurrent = idx === activeFormIdx;
                    return (
                      <div key={devId} className="flex items-center gap-2">
                        <div
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                            isDone
                              ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                              : isCurrent
                              ? 'bg-[#0284C7] border-[#0284C7] text-white shadow-sm'
                              : 'bg-slate-100 border-slate-200 text-slate-500'
                          }`}
                        >
                          {isDone ? (
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          ) : isCurrent ? (
                            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                          ) : (
                            <Lock className="w-3 h-3" />
                          )}
                          <span>
                            Form #{idx + 1}: <span className="font-mono">{devId}</span>
                          </span>
                        </div>
                        {idx < activeBatchDevices.length - 1 && (
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>
                <span className="text-[11px] font-semibold text-[#475569]">
                  {allBatchFormsConfirmed
                    ? 'Semua form tersimpan — siap submit akhir!'
                    : `Isi secara berurutan: Form #${activeFormIdx + 1} dari ${activeBatchDevices.length}`}
                </span>
              </div>
            )}

            <div className={sideBySideGridClass}>
              {activeBatchDevices.map((devId, devIdx) => {
                const devAnswered = getDeviceAnsweredCount(devId);
                const devComplete = devAnswered === questions.length;
                const isFormActive = !isSideBySide || devIdx === activeFormIdx;
                const isFormCompletedLocked = isSideBySide && devIdx < activeFormIdx;
                const isFormUpcomingLocked = isSideBySide && devIdx > activeFormIdx;
                const isFormLocked = isSideBySide && !isFormActive;
                const isLastInBatch = devIdx === activeBatchDevices.length - 1;
                const prevDeviceId = devIdx > 0 ? activeBatchDevices[devIdx - 1] : '';

                return (
                  <div
                    key={devId}
                    className={
                      isSideBySide
                        ? `rounded-3xl p-4 border-2 transition-all space-y-4 ${
                            isFormActive
                              ? 'bg-white border-[#0284C7] shadow-lg ring-4 ring-[#0284C7]/10'
                              : isFormCompletedLocked
                              ? 'bg-[#F0FDF4]/60 border-[#86EFAC] opacity-75'
                              : 'bg-slate-100/80 border-dashed border-slate-300 opacity-55'
                          }`
                        : 'space-y-5'
                    }
                  >
                    {/* Per-Device Header (shown prominently in Side-by-Side mode) */}
                    {isSideBySide && (
                      <div className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2.5">
                        {/* Prominent "Sebelumnya" Button at Top of Active Form (when devIdx > 0) */}
                        {isFormActive && devIdx > 0 && (
                          <button
                            type="button"
                            onClick={() => handleGoToPreviousForm(devIdx - 1)}
                            className="w-full py-2.5 px-3.5 rounded-xl bg-[#F0F9FF] hover:bg-[#0284C7] text-[#0284C7] hover:text-white border-2 border-[#0284C7]/45 hover:border-[#0284C7] font-extrabold text-xs transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <ArrowLeft className="w-4 h-4 shrink-0" />
                            <span className="truncate">
                              Sebelumnya (Edit Form #{devIdx}: {prevDeviceId})
                            </span>
                          </button>
                        )}

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                                isFormCompletedLocked
                                  ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                                  : isFormActive
                                  ? 'bg-[#0284C7] border-[#0284C7] text-white'
                                  : 'bg-slate-200 border-slate-300 text-slate-500'
                              }`}
                            >
                              {isFormCompletedLocked ? (
                                <Check className="w-4 h-4 stroke-[3]" />
                              ) : isFormUpcomingLocked ? (
                                <Lock className="w-4 h-4" />
                              ) : (
                                <Cpu className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <span
                                className={`text-[10px] font-mono uppercase tracking-wider font-bold block leading-none ${
                                  isFormCompletedLocked
                                    ? 'text-[#15803D]'
                                    : isFormActive
                                    ? 'text-[#0284C7]'
                                    : 'text-slate-500'
                                }`}
                              >
                                Form #{devIdx + 1} • Alat #{batchRangeStart + devIdx}
                              </span>
                              <h2 className="text-sm font-extrabold font-mono text-[#0F172A] truncate mt-0.5">
                                {devId}
                              </h2>
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 inline-flex items-center gap-1 ${
                              isFormCompletedLocked
                                ? 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
                                : isFormUpcomingLocked
                                ? 'bg-slate-200 text-slate-600 border border-slate-300'
                                : devComplete
                                ? 'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC]'
                                : 'bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30'
                            }`}
                          >
                            {isFormCompletedLocked ? (
                              <>
                                <Lock className="w-2.5 h-2.5" /> Tersimpan
                              </>
                            ) : isFormUpcomingLocked ? (
                              <>
                                <Lock className="w-2.5 h-2.5" /> Terkunci
                              </>
                            ) : devComplete ? (
                              'Siap Simpan ✓'
                            ) : (
                              `${devAnswered}/${questions.length}`
                            )}
                          </span>
                        </div>

                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              isFormCompletedLocked || devComplete ? 'bg-[#16A34A]' : 'bg-[#0284C7]'
                            }`}
                            style={{ width: `${Math.round((devAnswered / questions.length) * 100)}%` }}
                          />
                        </div>

                        {isFormUpcomingLocked && (
                          <div className="px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800 flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                            <span>Selesaikan &amp; simpan Form #{devIdx} terlebih dahulu untuk membuka form ini.</span>
                          </div>
                        )}

                        {isFormCompletedLocked && (
                          <div className="px-2.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[11px] font-semibold text-[#15803D] flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>Tersimpan &amp; terkunci. Klik tombol &ldquo;Sebelumnya&rdquo; pada form aktif untuk mengedit.</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Questions 1..6 for this device (locked when not active in side-by-side mode) */}
                    <div className={isFormLocked ? 'space-y-4 pointer-events-none select-none' : isSideBySide ? 'space-y-4' : 'space-y-5'}>
                      {questions.map((q, qIdx) => {
                        const effectiveVal = getEffectiveAnswer(devId, q.id);
                        const isCustomActive = Boolean(customModeByDevice[devId]?.[q.id]);
                        const isAnswered = Boolean(effectiveVal);

                        return (
                          <div
                            key={`${devId}-${q.id}`}
                            id={`onboarding-q-${devId}-${q.id}`}
                            className={`bg-white rounded-2xl ${
                              isSideBySide ? 'p-4' : 'sm:rounded-3xl p-5 sm:p-6'
                            } border shadow-sm transition-colors ${
                              isAnswered ? 'border-[#0284C7]/45' : 'border-slate-200'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 mb-3">
                              <span
                                className={`w-6 h-6 sm:w-7 sm:h-7 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0 mt-0.5 ${
                                  isAnswered
                                    ? 'bg-[#0284C7] text-white'
                                    : 'bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/20'
                                }`}
                              >
                                {isAnswered ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : qIdx + 1}
                              </span>
                              <div className="min-w-0">
                                <h3
                                  className={`${
                                    isSideBySide ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
                                  } font-extrabold text-[#0F172A] leading-snug`}
                                >
                                  {q.title}
                                </h3>
                                <p className="text-[11px] sm:text-xs text-[#475569] mt-0.5 leading-relaxed">
                                  {q.desc}
                                </p>
                              </div>
                            </div>

                            <div
                              className={`grid grid-cols-1 ${
                                isSideBySide ? '' : 'sm:grid-cols-2'
                              } gap-2`}
                            >
                              {q.options.map(opt => {
                                const isSelected =
                                  opt === 'Lainnya'
                                    ? isCustomActive
                                    : !isCustomActive && answersByDevice[devId]?.[q.id] === opt;
                                return (
                                  <button
                                    type="button"
                                    disabled={isFormLocked}
                                    key={opt}
                                    onClick={() => handleSelectOption(devId, q, opt)}
                                    className={`w-full ${
                                      isSideBySide ? 'p-2.5 sm:p-3 rounded-xl' : 'p-3.5 rounded-2xl'
                                    } border text-left transition-all flex items-center justify-between gap-2.5 ${
                                      isFormLocked ? 'cursor-not-allowed' : 'cursor-pointer'
                                    } ${
                                      isSelected
                                        ? 'bg-[#E0F2FE] border-[#0284C7] text-[#0284C7] shadow-xs'
                                        : 'bg-[#F9FAFB] border-slate-200 text-[#0F172A] hover:border-[#0284C7]/50 hover:bg-white'
                                    }`}
                                  >
                                    <span
                                      className={`font-bold leading-snug ${
                                        isSideBySide ? 'text-xs' : 'text-xs sm:text-sm'
                                      }`}
                                    >
                                      {opt === 'Lainnya' ? 'Lainnya (Tulis Sendiri)' : opt}
                                    </span>
                                    <span
                                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                        isSelected
                                          ? 'border-[#0284C7] bg-[#0284C7]'
                                          : 'border-slate-300'
                                      }`}
                                    >
                                      {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {q.allowCustom && isCustomActive && (
                              <div className="mt-2.5 p-3 rounded-xl bg-[#F0F9FF] border border-[#0284C7]/35 space-y-1.5">
                                <label className="block text-[11px] font-bold text-[#0284C7]">
                                  Tuliskan Jawaban Anda:
                                </label>
                                <input
                                  type="text"
                                  disabled={isFormLocked}
                                  value={customTextByDevice[devId]?.[q.id] || ''}
                                  onChange={(e) => handleCustomTextChange(devId, q.id, e.target.value)}
                                  placeholder={q.customPlaceholder || 'Ketik jawaban Anda...'}
                                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-base sm:text-xs text-[#0F172A] focus:outline-none focus:border-[#0284C7] disabled:bg-slate-100"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Dedicated Per-Form Submit Button (Side-by-Side Mode) */}
                    {isSideBySide && isFormActive && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => handleSubmitSingleForm(devId, devIdx)}
                          className={`w-full py-3.5 px-4 rounded-2xl font-extrabold text-xs transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] ${
                            devComplete
                              ? 'bg-[#16A34A] hover:bg-green-700 text-white shadow-[#16A34A]/25'
                              : 'bg-[#0284C7] hover:bg-[#0369A1] text-white shadow-[#0284C7]/25'
                          }`}
                        >
                          <Save className="w-4 h-4 shrink-0" />
                          <span>
                            {isLastInBatch
                              ? `Simpan Form #${devIdx + 1} (${devId})`
                              : `Simpan Form #${devIdx + 1} & Lanjut ke Form #${devIdx + 2}`}
                          </span>
                          {!isLastInBatch && <ArrowRight className="w-4 h-4 shrink-0" />}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom Submit Action */}
            {isSideBySide ? (
              allBatchFormsConfirmed ? (
                <div
                  id="batch-final-submit-section"
                  className="bg-gradient-to-br from-[#F0F9FF] via-white to-[#F0FDF4] rounded-3xl p-6 sm:p-8 border-2 border-[#0284C7] shadow-xl text-center space-y-4"
                >
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] text-xs font-extrabold">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Semua {activeBatchDevices.length} Form Sudah Terisi &amp; Tersimpan!</span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#475569] max-w-xl mx-auto">
                    Seluruh respons untuk{' '}
                    <strong className="font-mono text-[#0F172A]">
                      {activeBatchDevices.join(', ')}
                    </strong>{' '}
                    sudah lengkap. Tekan tombol besar di bawah untuk mengirimkan semua respons sekaligus.
                    {remainingAfterBatch.length > 0 && (
                      <span className="block text-[#0284C7] font-semibold mt-1">
                        Setelah ini sistem akan langsung melanjutkan ke {remainingAfterBatch.length} alat berikutnya hingga tuntas.
                      </span>
                    )}
                  </p>
                  <button
                    type="submit"
                    className="w-full py-4 sm:py-5 px-8 rounded-2xl bg-gradient-to-r from-[#0284C7] to-[#16A34A] hover:from-[#0369A1] hover:to-green-700 text-white font-black text-base sm:text-lg tracking-wide transition-all shadow-xl shadow-[#0284C7]/30 flex items-center justify-center gap-3 cursor-pointer active:scale-[0.99]"
                  >
                    <CheckCircle2 className="w-6 h-6 shrink-0" />
                    <span>
                      Submit Semua Respons ({activeBatchDevices.length} Alat) &amp; Lihat Ringkasan
                    </span>
                    <ArrowRight className="w-6 h-6 shrink-0" />
                  </button>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => handleGoToPreviousForm(activeBatchDevices.length - 1)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-[#F0F9FF] text-[#0284C7] border-2 border-[#0284C7]/40 hover:border-[#0284C7] font-extrabold text-xs transition-all cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>
                        Sebelumnya (Edit Form #{activeBatchDevices.length}:{' '}
                        {activeBatchDevices[activeBatchDevices.length - 1]})
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-[#475569] text-center sm:text-left">
                    <strong className="text-[#0F172A]">
                      {totalBatchAnswered} / {totalBatchQuestions}
                    </strong>{' '}
                    pertanyaan terjawab ({Object.keys(confirmedInBatch).length} dari{' '}
                    {activeBatchDevices.length} form sudah disimpan).
                    <span className="block text-[11px] text-[#475569] mt-0.5">
                      Selesaikan &amp; klik tombol simpan pada setiap form secara berurutan untuk memunculkan tombol submit semua respons.
                    </span>
                  </div>
                  <span className="px-3.5 py-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold inline-flex items-center gap-1.5 shrink-0">
                    <Lock className="w-3.5 h-3.5" /> Menunggu Semua Form Tersimpan
                  </span>
                </div>
              )
            ) : (
              <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-md flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="text-xs text-[#475569]">
                  <strong className="text-[#0F172A]">
                    {totalBatchAnswered} / {totalBatchQuestions}
                  </strong>{' '}
                  pertanyaan terjawab.
                  {remainingAfterBatch.length > 0 && (
                    <span className="block text-[11px] text-[#0284C7] font-semibold mt-0.5">
                      Setelah ini masih ada {remainingAfterBatch.length} alat lagi yang akan langsung dilanjutkan otomatis.
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  className="px-6 py-3.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs transition-all shadow-lg shadow-[#0284C7]/25 flex items-center justify-center gap-2 cursor-pointer shrink-0"
                >
                  <span>Lihat Ringkasan &amp; Simpan</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </form>
        )}
      </main>

      <footer className="py-5 text-center text-xs text-[#475569] border-t border-slate-200 bg-white">
        CarbonSense — Sistem Pemantauan Keamanan Udara &amp; Gas
      </footer>
    </div>
  );
}
