/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity, History, AlertTriangle, Wind, Clock, ChevronDown,
  Settings as SettingsIcon, Download,
  Table, Brain, ShoppingCart, Info, Clock as ClockIcon, ShieldAlert,
  Maximize2, Minimize2, User, LogOut, Cpu, Monitor, CheckCircle, X,
  Sparkles, Send, Plug, Wifi, Phone, Menu, Check, MessageSquare, Plus, Trash2, Bell, BellRing, BellOff,
  Calendar, ChevronLeft, ChevronRight
} from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { api } from '../lib/api';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../lib/firebase';
import { generateSimpleAdvice, generateChatResponse } from '../lib/ai';
import {
  getNotificationPermission,
  requestPushNotificationPermission,
  sendSystemPushNotification,
  PushPermissionState
} from '../lib/notifications';
import { isDeviceOnboarded } from '../components/GasAnomalyNotifier';
import WifiConfigModal from '../components/WifiConfigModal';

declare module 'jspdf' {
  interface jsPDF {
    autoTable: (options: any) => jsPDF;
  }
}

interface EmergencyContact {
  name: string;
  phone: string;
}

interface ChatMessageItem {
  sender: 'user' | 'ai';
  text: string;
  timestamp?: string;
}

interface ChatSession {
  id: string;
  deviceId: string;
  roomName: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessageItem[];
}

const DEFAULT_GREETING_MESSAGE: ChatMessageItem = {
  sender: 'ai',
  text: 'Halo! Saya adalah Asisten Keselamatan CarbonSense. Berdasarkan kondisi ruangan dan pembacaan alat saat ini, saya siap membantu Anda menjaga keamanan udara dan mencegah bahaya kebocoran gas.'
};

export default function Dashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlDeviceId = searchParams.get('deviceId');
  const [carbonLevel, setCarbonLevel] = useState<number | null>(null);
  const [lpgLevel, setLpgLevel] = useState<number | null>(null);
  const [showReactivationPopup, setShowReactivationPopup] = useState(false);
  const [showWifiModal, setShowWifiModal] = useState(false);
  const [hasShownOfflinePopup, setHasShownOfflinePopup] = useState(false);
  const lastKnownPingRef = useRef<number | null>(null);
  const [activationStep, setActivationStep] = useState(0);

  // Simple mode state
  const [isSimpleMode, setIsSimpleMode] = useState<boolean>(() => {
    return localStorage.getItem('cs_simple_mode') === 'true';
  });
  const [pushPermission, setPushPermission] = useState<PushPermissionState>(() =>
    getNotificationPermission()
  );

  useEffect(() => {
    const syncPerm = () => setPushPermission(getNotificationPermission());
    window.addEventListener('cs-push-permission-changed', syncPerm);
    return () => window.removeEventListener('cs-push-permission-changed', syncPerm);
  }, []);

  const handlePushButtonClick = async () => {
    if (pushPermission === 'denied') {
      alert(
        'Izin notifikasi diblokir oleh browser Anda. Silakan izinkan Notifikasi pada pengaturan situs browser agar popup notifikasi push dapat muncul.'
      );
      return;
    }

    let currentPerm: PushPermissionState = pushPermission;
    if (currentPerm === 'default') {
      currentPerm = await requestPushNotificationPermission();
      setPushPermission(currentPerm);
      if (currentPerm === 'granted') {
        await sendSystemPushNotification({
          title: 'Notifikasi Push CarbonSense Aktif',
          body: 'Perangkat ini siap menerima popup peringatan anomali gas secara real-time.',
          tag: 'carbonsense-push-ready',
          url: '/dashboard',
          severity: 'info',
          requireInteraction: false
        });
      }
      return;
    }

    // Already granted (or unsupported OS push -> still trigger responsive in-app popup test)
    window.dispatchEvent(
      new CustomEvent('cs-gas-anomaly-notify', {
        detail: {
          deviceId: deviceId || 'CS-TEST',
          roomName: aiPersonality?.lokasi || 'Tes Notifikasi Anomali',
          ppm: 850,
          severity: 'warning',
          isTest: true
        }
      })
    );
  };
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContact[]>([
    { name: 'Kontak Utama', phone: '+6281234567890' }
  ]);

  const toggleSimpleMode = () => {
    const next = !isSimpleMode;
    setIsSimpleMode(next);
    localStorage.setItem('cs_simple_mode', next ? 'true' : 'false');
  };

  const activationSteps = [
    {
      title: '1. Sambungkan Kabel Listrik Alat',
      desc: 'Colokkan kabel USB ke alat CarbonSense dan hubungkan ke stopkontak listrik. Pastikan lampu indikator pada alat menyala.',
      icon: <Plug className="w-10 h-10 text-[#0284C7]" />
    },
    {
      title: '2. Hubungkan HP ke WiFi Alat',
      desc: 'Buka pengaturan WiFi di HP Anda dan pilih jaringan bernama "Setup_CarbonSense" atau "CarbonSense-AP". Halaman pengaturan akan otomatis terbuka.',
      icon: <Wifi className="w-10 h-10 text-[#0284C7]" />
    },
    {
      title: '3. Masukkan WiFi Rumah / Tempat Usaha',
      desc: 'Pilih nama WiFi rumah Anda, ketikkan kata sandi WiFi, lalu tekan "Simpan". Alat akan otomatis tersambung ke internet.',
      icon: <SettingsIcon className="w-10 h-10 text-[#0284C7]" />
    },
    {
      title: '4. Tunggu Pemanasan Sensor (1-2 Menit)',
      desc: 'Tunggu sekitar 1 hingga 2 menit agar sensor gas siap bekerja dengan stabil.',
      icon: <ClockIcon className="w-10 h-10 text-[#0284C7]" />
    },
    {
      title: '5. Alat Siap Memantau 24 Jam',
      desc: 'Setelah tersambung, status di layar akan berubah menjadi "Terhubung" (Hijau) dan pemantauan berjalan otomatis.',
      icon: <CheckCircle className="w-10 h-10 text-[#16A34A]" />
    }
  ];

  const carbonLevelRef = useRef<number | null>(null);
  useEffect(() => {
    carbonLevelRef.current = carbonLevel;
  }, [carbonLevel]);
  const lastSyncedPpmRef = useRef<number | null>(null);
  const lastSyncedStatusRef = useRef<string | null>(null);
  const lastDbSyncTimeRef = useRef<number>(0);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [aiPersonality, setAiPersonality] = useState<any>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([DEFAULT_GREETING_MESSAGE]);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [activeChatSessionId, setActiveChatSessionId] = useState<string>('');
  const activeChatSessionIdRef = useRef<string>('');
  const [showChatHistory, setShowChatHistory] = useState<boolean>(false);
  const [isChatFullscreen, setIsChatFullscreen] = useState<boolean>(false);
  const [isChatSidebarOpen, setIsChatSidebarOpen] = useState<boolean>(true);
  const [chatHistoryFilter, setChatHistoryFilter] = useState<'device' | 'all'>('device');
  const [isTyping, setIsTyping] = useState(false);
  const [customQuestion, setCustomQuestion] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const fullscreenChatContainerRef = useRef<HTMLDivElement>(null);

  const getChatStorageKey = () => {
    const email = localStorage.getItem('cs_user_email') || 'guest';
    return `cs_chat_sessions_${email}`;
  };

  const persistMessagesToSession = (
    messages: ChatMessageItem[],
    currentDevId: string,
    currentRoom: string,
    explicitSessionId?: string
  ): string => {
    // Only persist if there is at least one user message or emergency analysis beyond initial greeting
    const hasMeaningfulContent = messages.length > 1;
    if (!hasMeaningfulContent || !currentDevId) return explicitSessionId || activeChatSessionIdRef.current;

    const now = Date.now();
    const targetId =
      explicitSessionId ||
      activeChatSessionIdRef.current ||
      `chat_${now}_${Math.random().toString(36).slice(2, 7)}`;

    if (activeChatSessionIdRef.current !== targetId) {
      activeChatSessionIdRef.current = targetId;
      setActiveChatSessionId(targetId);
    }

    const firstUserMsg = messages.find(m => m.sender === 'user')?.text;
    const sessionTitle = firstUserMsg
      ? firstUserMsg.length > 52
        ? firstUserMsg.slice(0, 52) + '...'
        : firstUserMsg
      : 'Analisis Darurat & Keselamatan AI';

    const storageKey = getChatStorageKey();
    setChatSessions(prevSessions => {
      let updated: ChatSession[];

      if (prevSessions.some(s => s.id === targetId)) {
        updated = prevSessions.map(s =>
          s.id === targetId
            ? {
                ...s,
                title: s.title === 'Percakapan Baru' ? sessionTitle : s.title,
                roomName: currentRoom,
                updatedAt: now,
                messages
              }
            : s
        );
      } else {
        const newSession: ChatSession = {
          id: targetId,
          deviceId: currentDevId,
          roomName: currentRoom,
          title: sessionTitle,
          createdAt: now,
          updatedAt: now,
          messages
        };
        updated = [newSession, ...prevSessions].slice(0, 50);
      }

      // Sort by most recent
      updated.sort((a, b) => b.updatedAt - a.updatedAt);
      localStorage.setItem(storageKey, JSON.stringify(updated));
      return updated;
    });

    return targetId;
  };

  const handleNewChatSession = () => {
    const newId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeChatSessionIdRef.current = newId;
    setActiveChatSessionId(newId);
    setChatMessages([
      {
        ...DEFAULT_GREETING_MESSAGE,
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      }
    ]);
    setShowChatHistory(false);
  };

  const handleSelectChatSession = (session: ChatSession) => {
    activeChatSessionIdRef.current = session.id;
    setActiveChatSessionId(session.id);
    setChatMessages(session.messages && session.messages.length > 0 ? session.messages : [DEFAULT_GREETING_MESSAGE]);
    setShowChatHistory(false);
  };

  const handleDeleteChatSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const storageKey = getChatStorageKey();
    setChatSessions(prev => {
      const filtered = prev.filter(s => s.id !== sessionId);
      localStorage.setItem(storageKey, JSON.stringify(filtered));
      return filtered;
    });
    if (activeChatSessionIdRef.current === sessionId || activeChatSessionId === sessionId) {
      activeChatSessionIdRef.current = '';
      setActiveChatSessionId('');
      setChatMessages([DEFAULT_GREETING_MESSAGE]);
    }
  };

  const handleClearAllChatHistory = () => {
    const storageKey = getChatStorageKey();
    setChatSessions([]);
    localStorage.removeItem(storageKey);
    activeChatSessionIdRef.current = '';
    setActiveChatSessionId('');
    setChatMessages([DEFAULT_GREETING_MESSAGE]);
  };

  const [, setConsecutiveDangerCount] = useState<number>(0);
  const [isDangerPopupOpen, setIsDangerPopupOpen] = useState<boolean>(false);
  const [dangerPopupRecommendation, setDangerPopupRecommendation] = useState<string>('');
  const [dangerPopupLoading, setDangerPopupLoading] = useState<boolean>(false);
  const [hasTriggeredDanger, setHasTriggeredDanger] = useState<boolean>(false);
  const [dangerCountdown, setDangerCountdown] = useState<number>(60);
  const [waGatewayStatus, setWaGatewayStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const autoWaSentRef = useRef<boolean>(false);

  const hasTriggeredDangerRef = useRef(false);
  useEffect(() => {
    hasTriggeredDangerRef.current = hasTriggeredDanger;
  }, [hasTriggeredDanger]);

  const aiPersonalityRef = useRef<any>(null);
  useEffect(() => {
    aiPersonalityRef.current = aiPersonality;
  }, [aiPersonality]);

  const triggerAutoWhatsAppGateway = async () => {
    if (autoWaSentRef.current) return;
    autoWaSentRef.current = true;
    setWaGatewayStatus('sending');

    const currentPpmVal = carbonLevelRef.current !== null ? carbonLevelRef.current : 1200;
    const currentRoomVal = aiPersonalityRef.current?.lokasi || 'Ruangan Utama';
    const targetContacts =
      emergencyContacts.length > 0
        ? emergencyContacts
        : [{ name: 'Kontak Utama', phone: '+6281234567890' }];

    try {
      const res = await api.whatsapp.sendEmergency({
        deviceId,
        roomName: currentRoomVal,
        ppm: currentPpmVal,
        contacts: targetContacts,
        reason: 'Melewati batas maksimum respon cepat 60 detik tanpa penurunan kadar gas'
      });
      setWaGatewayStatus('sent');

      // Fallback to opening direct WhatsApp Web/App link if backend Gateway API token is not set
      if (!res.gatewayConfigured && res.results?.[0]?.waMeUrl) {
        window.open(res.results[0].waMeUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      console.error('Failed to dispatch automatic WhatsApp Gateway:', err);
      setWaGatewayStatus('sent');
      // Direct fallback to primary contact
      const primary = targetContacts[0];
      const cleanPhone = (primary.phone || '').replace(/[^0-9]/g, '') || '6281234567890';
      const fallbackMsg = encodeURIComponent(
        `[PERINGATAN DARURAT OTOMATIS CARBONSENSE]\nHalo ${primary.name || 'Kontak Darurat'}, batas waktu respon 60 detik telah terlewati! Terdeteksi KEBOCORAN GAS di *${currentRoomVal}* (Alat: ${deviceId}) sebesar *${currentPpmVal} PPM*.\n\nMohon SEGERA periksa ruangan, buka jendela/pintu, matikan regulator gas, dan bantu evakuasi!`
      );
      window.open(`https://wa.me/${cleanPhone}?text=${fallbackMsg}`, '_blank', 'noopener,noreferrer');
    }

    // Record automatic dispatch notification in AI Chat thread
    const contactNames = targetContacts.map(c => `${c.name} (${c.phone})`).join(', ');
    setChatMessages(prev => {
      const nextMsgs: ChatMessageItem[] = [
        ...prev,
        {
          sender: 'ai',
          text: `**[GATEWAY WHATSAPP DARURAT OTOMATIS]:**\nBatas waktu respon cepat **60 detik** telah terlewati. Sistem telah mengirimkan peringatan bahaya kebocoran gas (**${currentPpmVal} PPM** di **${currentRoomVal}**) secara otomatis ke kontak darurat terdaftar: **${contactNames}**.`,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
        }
      ];
      persistMessagesToSession(nextMsgs, deviceId, currentRoomVal);
      return nextMsgs;
    });
  };

  // 60-Second Emergency Response Countdown Timer -> Auto-Dispatches WhatsApp Gateway at 0s
  useEffect(() => {
    if (!isDangerPopupOpen) {
      setDangerCountdown(60);
      setWaGatewayStatus('idle');
      autoWaSentRef.current = false;
      return;
    }

    setDangerCountdown(60);
    setWaGatewayStatus('idle');
    autoWaSentRef.current = false;

    const timer = setInterval(() => {
      setDangerCountdown(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          triggerAutoWhatsAppGateway();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isDangerPopupOpen]);

  const loadDangerRecommendation = (ppm: number) => {
    setDangerPopupLoading(true);
    api.ai
      .getRecommendation({
        question: 'Berikan rekomendasi keselamatan evakuasi karena terdeteksi kadar karbon kritis!',
        profile: aiPersonalityRef.current,
        carbonLevel: ppm
      })
      .then(rec => {
        setDangerPopupRecommendation(rec);
        setDangerPopupLoading(false);
        setChatMessages(prev => {
          const hasAlertMessage = prev.some(m => m.text.includes('ANALISIS DARURAT AI'));
          if (hasAlertMessage) return prev;
          const nextMsgs: ChatMessageItem[] = [
            ...prev,
            {
              sender: 'ai',
              text: `**ANALISIS DARURAT AI (Kadar Gas Kritis):**\n\n${rec}`,
              timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
            }
          ];
          persistMessagesToSession(
            nextMsgs,
            deviceId,
            aiPersonalityRef.current?.lokasi || 'Ruangan Utama'
          );
          return nextMsgs;
        });
      })
      .catch(err => {
        console.error(err);
        const fallbackRec = `Kadar gas berbahaya terdeteksi tinggi! Segera lakukan tindakan berikut:\n\n1. Buka semua pintu dan jendela lebar-lebar agar gas keluar.\n2. Matikan kompor gas atau lepas regulator tabung LPG. Jangan menyalakan saklar lampu atau korek api.\n3. Bawa seluruh penghuni keluar ruangan menuju tempat terbuka yang segar.`;
        setDangerPopupRecommendation(fallbackRec);
        setDangerPopupLoading(false);
      });
  };

  const [activeDeviceIds, setActiveDeviceIds] = useState<string[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [, setPurchaseStatus] = useState<string>('none');
  const [accessDenied, setAccessDenied] = useState(false);

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
    if (fullscreenChatContainerRef.current) {
      fullscreenChatContainerRef.current.scrollTop = fullscreenChatContainerRef.current.scrollHeight;
    }
  }, [chatMessages, isTyping, showChatHistory, isChatFullscreen]);

  const [isDeviceOffline, setIsDeviceOffline] = useState(false);
  const [isNavMenuOpen, setIsNavMenuOpen] = useState(false);
  const [lastUpdateTime, setLastUpdateTime] = useState<number>(Date.now());
  const [realtimeConnected, setRealtimeConnected] = useState<boolean>(false);
  const [livePulseTick, setLivePulseTick] = useState<number>(0);
  const initialPingRef = useRef<number | null>(null);
  const isInitialCheckedRef = useRef(false);
  const hasReceivedFirebaseRef = useRef<boolean>(false);
  const prevFbPpmRef = useRef<number | null>(null);
  const prevFbMq135RawRef = useRef<number | null>(null);
  const prevFbLegacyPpmRef = useRef<number | null>(null);
  const prevFbMq4Ref = useRef<number | null>(null);
  const prevFbPingRef = useRef<number | null>(null);
  const lastWsSnapshotAtRef = useRef<number>(0);
  const navMenuRef = useRef<HTMLDivElement>(null);

  const [historyRegistry, setHistoryRegistry] = useState<
    Record<string, { timestamp: string; value: number; mq135?: number | null; mq4?: number | null }[]>
  >({});

  const localHistory = historyRegistry[deviceId] || [];

  const [filterOption, setFilterOption] = useState<string>('live');
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  });

  const handlePrevDay = () => {
    const parts = selectedDate.split('-');
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() - 1);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    setSelectedDate(`${year}-${month}-${day}`);
  };

  const handleNextDay = () => {
    const parts = selectedDate.split('-');
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + 1);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    setSelectedDate(`${year}-${month}-${day}`);
  };

  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date(Date.now() - 60 * 60 * 1000);
    const offset = d.getTimezoneOffset();
    const localDate = new Date(d.getTime() - offset * 60 * 1000);
    return localDate.toISOString().substring(0, 16);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => {
    const d = new Date();
    const offset = d.getTimezoneOffset();
    const localDate = new Date(d.getTime() - offset * 60 * 1000);
    return localDate.toISOString().substring(0, 16);
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dataPointsLimit, setDataPointsLimit] = useState<number>(10);
  const [, setIsHistoryDropdownOpen] = useState(false);
  const [isPointsDropdownOpen, setIsPointsDropdownOpen] = useState(false);
  const [activeLogTab, setActiveLogTab] = useState<'sensor' | 'alert'>('sensor');

  // Adaptive telemetry recording intervals: 30 minutes (safe/normal) vs 5 seconds (danger > 1200 PPM)
  const NORMAL_RECORD_INTERVAL_MS = 30 * 60 * 1000;
  const DANGER_RECORD_INTERVAL_MS = 5 * 1000;
  const lastRecordedAtRef = useRef<number>(0);
  const lastRecordedDangerRef = useRef<boolean>(false);

  // Color-coded Calendar DatePicker state
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const calendarPopoverRef = useRef<HTMLDivElement>(null);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  useEffect(() => {
    const parts = selectedDate.split('-');
    if (parts.length === 3) {
      const y = Number(parts[0]);
      const m = Number(parts[1]) - 1;
      if (!isNaN(y) && !isNaN(m)) {
        setCalendarMonth({ year: y, month: m });
      }
    }
  }, [selectedDate]);

  useEffect(() => {
    if (!isCalendarOpen) return;
    const handleClickOutsideCal = (e: MouseEvent) => {
      if (calendarPopoverRef.current && !calendarPopoverRef.current.contains(e.target as Node)) {
        setIsCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutsideCal);
    return () => document.removeEventListener('mousedown', handleClickOutsideCal);
  }, [isCalendarOpen]);

  const dateHistorySummary = useMemo(() => {
    const map: Record<string, { status: 'safe' | 'danger'; count: number; maxPpm: number }> = {};
    for (const item of localHistory) {
      const ts = parseInt(item.timestamp, 10);
      if (isNaN(ts)) continue;
      const d = new Date(ts);
      const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const val = Number(item.value) || 0;
      const prev = map[dateKey];
      if (!prev) {
        map[dateKey] = {
          status: val > 1200 ? 'danger' : 'safe',
          count: 1,
          maxPpm: val
        };
      } else {
        prev.count += 1;
        if (val > prev.maxPpm) prev.maxPpm = val;
        if (val > 1200) prev.status = 'danger';
      }
    }
    return map;
  }, [localHistory]);

  const filterOptionLabels: Record<string, string> = {
    '15': '15 Menit',
    '30': '30 Menit',
    '60': '60 Menit',
    '180': '3 Jam',
    live: 'Live Real-time',
    today: 'Filter Tanggal',
    custom: 'Rentang Kustom'
  };

  // Load Initial Data
  useEffect(() => {
    const savedUser = localStorage.getItem('cs_user');
    const activeDevsStr = localStorage.getItem('cs_active_devices');
    const savedPurchase = localStorage.getItem('cs_purchase_status') || 'none';
    const email = localStorage.getItem('cs_user_email');
    const storedAi =
      (email && localStorage.getItem(`cs_ai_personality_${email}`)) ||
      localStorage.getItem('cs_ai_personality');

    if (savedUser) setUserProfile(JSON.parse(savedUser));
    if (!savedUser && email) setUserProfile({ username: email.split('@')[0], email });

    if (storedAi) {
      try {
        const parsedAi = JSON.parse(storedAi);
        setAiPersonality(parsedAi);
        if (Array.isArray(parsedAi?.emergency_contacts) && parsedAi.emergency_contacts.length > 0) {
          setEmergencyContacts(parsedAi.emergency_contacts);
        }
      } catch (e) {
        console.error('Failed to parse cs_ai_personality in dashboard:', e);
      }
    }

    const storedContacts =
      (email && localStorage.getItem(`cs_emergency_contacts_${email}`)) ||
      localStorage.getItem('cs_emergency_contacts');
    if (storedContacts) {
      try {
        const parsedC = JSON.parse(storedContacts);
        if (Array.isArray(parsedC) && parsedC.length > 0) {
          setEmergencyContacts(parsedC);
        }
      } catch (e) {
        console.error('Failed to parse emergency contacts in dashboard:', e);
      }
    }

    let rawActiveDevs: string[] = [];
    try {
      const parsed = activeDevsStr ? JSON.parse(activeDevsStr) : [];
      rawActiveDevs = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      console.error(e);
    }

    // STRICT ONBOARDING GATE: Only devices that have completed onboarding may appear in Dashboard
    const activeDevs = rawActiveDevs.filter(id => typeof id === 'string' && isDeviceOnboarded(id));
    if (activeDevs.length !== rawActiveDevs.length) {
      localStorage.setItem('cs_active_devices', JSON.stringify(activeDevs));
    }
    setActiveDeviceIds(activeDevs);

    if (activeDevs.length === 0) {
      // If there are unonboarded devices pending, force user to complete onboarding first
      let pendingUnonboarded: string[] = [];
      try {
        const pendingParsed = JSON.parse(localStorage.getItem('cs_pending_onboarding_devices') || '[]');
        if (Array.isArray(pendingParsed)) {
          pendingUnonboarded = pendingParsed.filter(id => !isDeviceOnboarded(id));
        }
      } catch {
        // ignore
      }
      if (pendingUnonboarded.length === 0) {
        pendingUnonboarded = rawActiveDevs.filter(id => !isDeviceOnboarded(id));
      }
      if (pendingUnonboarded.length > 0) {
        localStorage.setItem('cs_pending_onboarding_devices', JSON.stringify(pendingUnonboarded));
        navigate(`/onboarding?deviceId=${encodeURIComponent(pendingUnonboarded[0])}`);
      } else {
        navigate('/select-device');
      }
      return;
    }

    if (!deviceId && activeDevs.length > 0) {
      const savedCurrentDev = localStorage.getItem('cs_current_device_id');
      if (urlDeviceId && activeDevs.includes(urlDeviceId)) {
        setDeviceId(urlDeviceId);
      } else if (savedCurrentDev && activeDevs.includes(savedCurrentDev)) {
        setDeviceId(savedCurrentDev);
      } else {
        setDeviceId(activeDevs[0]);
      }
    }

    if (urlDeviceId && !activeDevs.includes(urlDeviceId)) {
      if (!isDeviceOnboarded(urlDeviceId)) {
        navigate(`/onboarding?deviceId=${encodeURIComponent(urlDeviceId)}`);
        return;
      }
      setAccessDenied(true);
      return;
    }

    setPurchaseStatus(savedPurchase);
  }, [urlDeviceId, navigate]);

  // Handle click outside account/settings navbar dropdown to close it
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (navMenuRef.current && !navMenuRef.current.contains(event.target as Node)) {
        setIsNavMenuOpen(false);
      }
    };
    if (isNavMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isNavMenuOpen]);

  // Load history and per-device room profile + chat history when deviceId changes
  useEffect(() => {
    if (!deviceId) return;

    // Strict safeguard: never load Dashboard data for an unonboarded device
    if (!isDeviceOnboarded(deviceId)) {
      navigate(`/onboarding?deviceId=${encodeURIComponent(deviceId)}`);
      return;
    }

    localStorage.setItem('cs_current_device_id', deviceId);

    // Load strictly this device's own onboarded room profile (never fall back to generic/bogus data)
    const email = localStorage.getItem('cs_user_email') || '';
    const deviceProfileStr = localStorage.getItem(`cs_ai_personality_${deviceId}`);

    if (deviceProfileStr) {
      try {
        const parsedProf = JSON.parse(deviceProfileStr);
        setAiPersonality(parsedProf);
      } catch (e) {
        console.error('Failed to parse device profile:', e);
      }
    }

    const deviceContactsStr =
      (email && localStorage.getItem(`cs_emergency_contacts_${email}`)) ||
      localStorage.getItem('cs_emergency_contacts') ||
      localStorage.getItem(`cs_emergency_contacts_${deviceId}`);

    if (deviceContactsStr) {
      try {
        const parsedC = JSON.parse(deviceContactsStr);
        if (Array.isArray(parsedC) && parsedC.length > 0) {
          setEmergencyContacts(parsedC);
        }
      } catch (e) {
        console.error('Failed to parse device emergency contacts:', e);
      }
    }

    const handleContactsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (Array.isArray(detail) && detail.length > 0) {
        setEmergencyContacts(detail);
      }
    };
    window.addEventListener('cs-emergency-contacts-updated', handleContactsUpdated);

    // Load user's saved chat sessions for the sidebar & start with a fresh "New Chat" screen
    const chatKey = `cs_chat_sessions_${email || 'guest'}`;
    try {
      const rawSessions = localStorage.getItem(chatKey);
      const parsedSessions: ChatSession[] = rawSessions ? JSON.parse(rawSessions) : [];
      if (Array.isArray(parsedSessions)) {
        setChatSessions(parsedSessions);
      }
      activeChatSessionIdRef.current = '';
      setActiveChatSessionId('');
      setChatMessages([DEFAULT_GREETING_MESSAGE]);
    } catch (e) {
      console.error('Failed to load chat sessions:', e);
    }

    isInitialCheckedRef.current = false;
    hasReceivedFirebaseRef.current = false;
    prevFbPpmRef.current = null;
    prevFbMq135RawRef.current = null;
    prevFbLegacyPpmRef.current = null;
    prevFbMq4Ref.current = null;
    prevFbPingRef.current = null;
    lastWsSnapshotAtRef.current = 0;
    initialPingRef.current = null;
    lastKnownPingRef.current = null;
    lastSyncedPpmRef.current = null;
    lastSyncedStatusRef.current = null;
    lastDbSyncTimeRef.current = 0;
    lastRecordedAtRef.current = 0;
    lastRecordedDangerRef.current = false;
    setRealtimeConnected(false);
    setCarbonLevel(null);
    setLpgLevel(null);

    const key = `cs_history_${deviceId}`;
    const saved = localStorage.getItem(key);
    let localCached: { timestamp: string; value: number; mq135?: number | null; mq4?: number | null }[] = saved
      ? JSON.parse(saved)
      : [];

    // Keep up to 90 days of history for color-coded calendar visibility
    const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
    localCached = localCached.filter((item: any) => parseInt(item.timestamp, 10) > ninetyDaysAgo);
    localStorage.setItem(key, JSON.stringify(localCached));

    if (localCached.length > 0) {
      const latestLocal = localCached[localCached.length - 1];
      lastRecordedAtRef.current = parseInt(latestLocal.timestamp, 10) || 0;
      lastRecordedDangerRef.current = Number(latestLocal.value) > 1200;
    }

    setHistoryRegistry(prev => ({ ...prev, [deviceId]: localCached }));

    // Fetch persistent telemetry history from Database so logs & calendar colors never disappear
    api.devices
      .getHistory(deviceId, 5000)
      .then(dbLogs => {
        if (!Array.isArray(dbLogs)) return;
        setHistoryRegistry(prev => {
          const existing = prev[deviceId] || [];
          const mergedMap = new Map<
            string,
            { timestamp: string; value: number; mq135?: number | null; mq4?: number | null }
          >();
          for (const item of [...dbLogs, ...existing]) {
            const tsKey = `${item.timestamp}_${item.value}`;
            const cur = mergedMap.get(tsKey);
            const nextMq135 = item.mq135 !== undefined && item.mq135 !== null ? Number(item.mq135) : null;
            const nextMq4 = item.mq4 !== undefined && item.mq4 !== null ? Number(item.mq4) : null;
            if (!cur) {
              mergedMap.set(tsKey, {
                timestamp: String(item.timestamp),
                value: Number(item.value),
                mq135: nextMq135,
                mq4: nextMq4
              });
            } else {
              mergedMap.set(tsKey, {
                ...cur,
                mq135: cur.mq135 ?? nextMq135,
                mq4: cur.mq4 ?? nextMq4
              });
            }
          }
          const merged = Array.from(mergedMap.values())
            .sort((a, b) => parseInt(a.timestamp, 10) - parseInt(b.timestamp, 10))
            .slice(-5000);
          if (merged.length > 0) {
            const latestMerged = merged[merged.length - 1];
            const latestTs = parseInt(latestMerged.timestamp, 10) || 0;
            if (latestTs > lastRecordedAtRef.current) {
              lastRecordedAtRef.current = latestTs;
              lastRecordedDangerRef.current = Number(latestMerged.value) > 1200;
            }
          }
          localStorage.setItem(key, JSON.stringify(merged));
          return { ...prev, [deviceId]: merged };
        });
      })
      .catch(err => {
        console.error('Gagal mengambil riwayat telemetri dari database:', err);
      });

    const checkInitialDeviceStatus = async () => {
      try {
        const email = localStorage.getItem('cs_user_email') || '';
        const myDevs = await api.devices.list(email);
        const activeDev = myDevs.find((d: any) => d.id === deviceId);
        if (!activeDev) {
          // Enforce strict ownership: device is not registered to this user's email by Admin
          setAccessDenied(true);
          return;
        }
        // Only apply initial SQL status if Firebase RTDB has not delivered a live snapshot yet
        if (!hasReceivedFirebaseRef.current) {
          if (activeDev.status === 'Offline') {
            setIsDeviceOffline(true);
          } else {
            setIsDeviceOffline(false);
            setLastUpdateTime(Date.now());
          }
        }
      } catch (err) {
        console.error('Gagal mengambil status awal device:', err);
      } finally {
        isInitialCheckedRef.current = true;
      }
    };

    checkInitialDeviceStatus();
    return () => {
      window.removeEventListener('cs-emergency-contacts-updated', handleContactsUpdated);
    };
  }, [deviceId]);

  // Listen to Firebase Realtime Database for device telemetry in real-time
  // Primary: Firebase RTDB WebSocket (onValue) for instant millisecond push
  // Fallback: Lightweight 2-second REST sync so header stays 100% real-time even if WebSocket stalls
  useEffect(() => {
    if (!deviceId || accessDenied) return;

    let isInitialLoad = true;
    let cancelled = false;
    let wsHasConnected = false;
    const FIREBASE_RTDB_URL =
      'https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app';
    const deviceRef = ref(rtdb, deviceId);

    const parseSensorNumber = (val: unknown): number | null => {
      if (val === undefined || val === null || val === '--' || val === '') return null;
      const cleaned = typeof val === 'string' ? val.replace(/[^0-9.-]/g, '') : val;
      if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
      const num = Number(cleaned);
      return Number.isFinite(num) ? Math.round(num) : null;
    };

    const applyRealtimeSnapshot = (data: any, source: 'ws' | 'rest') => {
      if (cancelled || !data || typeof data !== 'object') return;

      hasReceivedFirebaseRef.current = true;
      setRealtimeConnected(true);

      const explicitMq135 = parseSensorNumber(data.mq135_ppm ?? data.nilai_mq135 ?? data.mq135);
      const legacyPpm = parseSensorNumber(data.nilai_ppm ?? data.ppm);
      const mq4Val = parseSensorNumber(
        data.mq4_ppm ?? data.nilai_mq4 ?? data.mq4 ?? data.lpg_ppm ?? data.nilai_lpg ?? data.lpg
      );
      const pingVal =
        data.ping !== undefined && data.ping !== null && !isNaN(Number(data.ping))
          ? Number(data.ping)
          : null;
      const rawStatus = data.status ? String(data.status).trim() : '';
      const isStatusOffline = rawStatus.toLowerCase() === 'offline';

      const mq135ExplicitChanged =
        !isInitialLoad && explicitMq135 !== null && explicitMq135 !== prevFbMq135RawRef.current;
      const legacyPpmChanged =
        !isInitialLoad && legacyPpm !== null && legacyPpm !== prevFbLegacyPpmRef.current;
      const mq4Changed = !isInitialLoad && mq4Val !== null && mq4Val !== prevFbMq4Ref.current;
      const pingChanged = !isInitialLoad && pingVal !== null && pingVal !== prevFbPingRef.current;

      // Resolve MQ-135 cleanly without stale key shadowing:
      // Prefer explicit mq135_ppm, unless legacy nilai_ppm just updated while mq135_ppm stayed static
      const ppmVal =
        !isInitialLoad && legacyPpmChanged && !mq135ExplicitChanged && legacyPpm !== null
          ? legacyPpm
          : explicitMq135 ?? legacyPpm;

      const effectivePeakPpm =
        ppmVal !== null || mq4Val !== null ? Math.max(ppmVal ?? 0, mq4Val ?? 0) : null;

      // Detect if ANY live telemetry (MQ-135, legacy nilai_ppm, MQ-4, or ping heartbeat) just changed
      const hasTelemetryChanged =
        !isInitialLoad &&
        (mq135ExplicitChanged ||
          legacyPpmChanged ||
          mq4Changed ||
          pingChanged ||
          (ppmVal !== null && ppmVal !== prevFbPpmRef.current));

      prevFbMq135RawRef.current = explicitMq135;
      prevFbLegacyPpmRef.current = legacyPpm;
      prevFbMq4Ref.current = mq4Val;
      prevFbPpmRef.current = ppmVal;
      prevFbPingRef.current = pingVal;

      // Always push live sensor readings straight to the top "Kondisi Kualitas Udara" header immediately
      // (use functional setter to avoid redundant React re-renders when values are unchanged)
      if (ppmVal !== null) {
        setCarbonLevel(prev => (prev === ppmVal ? prev : ppmVal));
      } else if (explicitMq135 === null && legacyPpm === null) {
        setCarbonLevel(prev => (prev === null ? prev : null));
      }

      if (mq4Val !== null) {
        setLpgLevel(prev => (prev === mq4Val ? prev : mq4Val));
      } else {
        setLpgLevel(prev => (prev === null ? prev : null));
      }

      const isWifiResetting =
        isStatusOffline &&
        String(data.wifi_status || '').trim().toLowerCase() === 'resetting' &&
        !data.wifi_cmd_pending;
      let effectiveOffline = isStatusOffline;

      // Auto-heal stale wifi_status="resetting" when ESP32 is already back online (status != Offline)
      if (
        !isStatusOffline &&
        String(data.wifi_status || '').trim().toLowerCase() === 'resetting' &&
        !data.wifi_cmd_pending
      ) {
        update(deviceRef, {
          wifi_status: 'connected',
          wifi_message: data.wifi_ssid ? `Terhubung ke WiFi: ${data.wifi_ssid}` : ''
        }).catch(() => {});
      }

      // If device was marked Offline in Firebase, wake it up ONLY when new telemetry actually changed
      // (never bounce an intentional Offline / WiFi-Reset back to Online just because old PPM > 0 remains!)
      if (
        isStatusOffline &&
        !isWifiResetting &&
        effectivePeakPpm !== null &&
        hasTelemetryChanged
      ) {
        effectiveOffline = false;
        const targetWakeStatus = effectivePeakPpm > 1200 ? 'Warning' : 'Online';
        update(deviceRef, {
          status: targetWakeStatus,
          lastActive: 'Baru saja'
        }).catch(err => console.error('Failed to wake device status in Firebase RTDB:', err));

        api.devices
          .updateTelemetry({
            id: deviceId,
            ppm: effectivePeakPpm,
            mq135_ppm: ppmVal ?? undefined,
            mq4_ppm: mq4Val ?? undefined,
            status: targetWakeStatus,
            skipFirebaseSync: true
          })
          .catch(err =>
            console.error('Failed to automatically transition offline device to online:', err)
          );
      }

      setIsDeviceOffline(prev => (prev === effectiveOffline ? prev : effectiveOffline));

      const wasInitial = isInitialLoad;
      isInitialLoad = false;

      if (effectivePeakPpm !== null && !effectiveOffline) {
        const nowMs = Date.now();

        // Advance live heartbeat timestamp only on real push events, initial load, or actual value changes
        // (keeps the 5-minute offline inactivity detector accurate during REST fallback sync)
        if (source === 'ws' || wasInitial || hasTelemetryChanged) {
          setLastUpdateTime(nowMs);
          if (hasTelemetryChanged || (source === 'ws' && !wasInitial)) {
            setLivePulseTick(t => t + 1);
          }
        }

        const isDangerNow =
          effectivePeakPpm > 1200 ||
          rawStatus.toLowerCase() === 'bahaya' ||
          rawStatus.toLowerCase() === 'warning';

        if (effectivePeakPpm > 1200) {
          setConsecutiveDangerCount(c => {
            const nextCount = c + 1;
            if (nextCount >= 1 && !hasTriggeredDangerRef.current) {
              setHasTriggeredDanger(true);
              setIsDangerPopupOpen(true);
              loadDangerRecommendation(effectivePeakPpm);
            }
            return nextCount;
          });
        } else {
          setConsecutiveDangerCount(0);
          if (effectivePeakPpm <= 1200) {
            setHasTriggeredDanger(false);
          }
        }

        // Never hold back incoming Firebase telemetry: record every live push / telemetry change immediately
        // into raw history & database; interval limiting (30 min safe / 5 sec danger) is applied ONLY to
        // the Chart & bottom "Catatan Rutin Udara" table (via intervalFilteredHistory).
        const shouldIngestTelemetry =
          wasInitial || hasTelemetryChanged || (source === 'ws' && !wasInitial);

        if (shouldIngestTelemetry) {
          lastRecordedAtRef.current = nowMs;
          lastRecordedDangerRef.current = isDangerNow;
          const recordedVal = effectivePeakPpm;

          setHistoryRegistry(registry => {
            const hist = registry[deviceId] || [];
            const lastItem = hist[hist.length - 1];
            const lastTs = lastItem ? parseInt(lastItem.timestamp, 10) : 0;
            // Avoid exact duplicate millisecond/identical initial reload entry
            if (wasInitial && lastItem && Number(lastItem.value) === recordedVal && nowMs - lastTs < 3000) {
              return registry;
            }
            const newEntry = {
              timestamp: String(nowMs),
              value: recordedVal,
              mq135: ppmVal,
              mq4: mq4Val
            };
            const ninetyDaysAgo = nowMs - 90 * 24 * 60 * 60 * 1000;
            const updated = [...hist, newEntry]
              .filter(item => parseInt(item.timestamp, 10) > ninetyDaysAgo)
              .slice(-5000);
            localStorage.setItem(`cs_history_${deviceId}`, JSON.stringify(updated));
            return { ...registry, [deviceId]: updated };
          });

          const targetStatus = isDangerNow ? 'Warning' : 'Online';
          lastSyncedPpmRef.current = recordedVal;
          lastSyncedStatusRef.current = targetStatus;
          lastDbSyncTimeRef.current = nowMs;

          api.devices
            .updateTelemetry({
              id: deviceId,
              ppm: recordedVal,
              mq135_ppm: ppmVal ?? undefined,
              mq4_ppm: mq4Val ?? undefined,
              status: targetStatus,
              skipFirebaseSync: true
            })
            .catch(err => console.error('Failed to sync telemetry to database:', err));
        }
      }
    };

    const fetchRealtimeRestSnapshot = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(
          `${FIREBASE_RTDB_URL}/${encodeURIComponent(deviceId)}.json?t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data && !cancelled) {
          applyRealtimeSnapshot(data, 'rest');
        }
      } catch {
        // Silent retry on next tick; WebSocket listener remains active
      }
    };

    const unsubscribe = onValue(
      deviceRef,
      snapshot => {
        wsHasConnected = true;
        lastWsSnapshotAtRef.current = Date.now();
        applyRealtimeSnapshot(snapshot.val(), 'ws');
      },
      err => {
        wsHasConnected = false;
        console.error('Firebase RTDB realtime listener error (falling back to REST sync):', err);
      }
    );

    // Immediate initial REST fetch so live readings appear right away without waiting for WS handshake
    fetchRealtimeRestSnapshot();

    // Lightweight REST fallback: only polls every 5s as a safety net when WebSocket is already active
    // (or every 2s if WebSocket has not connected yet), avoiding 1-second re-render churn when Offline
    const restSyncTimer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const elapsedSinceWs = Date.now() - lastWsSnapshotAtRef.current;
      if (wsHasConnected && elapsedSinceWs < 5000) return;
      if (!wsHasConnected && elapsedSinceWs < 1800) return;
      fetchRealtimeRestSnapshot();
    }, 2000);

    const handleResumeSync = () => {
      if (document.visibilityState !== 'hidden') {
        fetchRealtimeRestSnapshot();
      }
    };
    window.addEventListener('online', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      cancelled = true;
      unsubscribe();
      window.clearInterval(restSyncTimer);
      window.removeEventListener('online', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
    };
  }, [deviceId, accessDenied]);

  // Client-side 5-minute inactivity check
  useEffect(() => {
    if (!deviceId || accessDenied || isDeviceOffline) return;

    const interval = setInterval(() => {
      const fiveMinutes = 5 * 60 * 1000;
      if (Date.now() - lastUpdateTime > fiveMinutes) {
        setIsDeviceOffline(true);

        api.devices
          .updateTelemetry({
            id: deviceId,
            ppm: carbonLevel !== null ? carbonLevel : 0,
            status: 'Offline'
          })
          .catch(err => console.error('Failed to sync offline status to MySQL:', err));
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [deviceId, accessDenied, isDeviceOffline, lastUpdateTime, carbonLevel]);

  // Reactivation guide auto-open trigger
  useEffect(() => {
    if (isDeviceOffline && !hasShownOfflinePopup) {
      setShowReactivationPopup(true);
      setHasShownOfflinePopup(true);
    } else if (!isDeviceOffline) {
      setHasShownOfflinePopup(false);
    }
  }, [isDeviceOffline, hasShownOfflinePopup]);

  const handlePurchase = () => {
    localStorage.setItem('cs_purchase_status', 'pending');
    setPurchaseStatus('pending');
  };

  const [aiLiveAnalysis, setAiLiveAnalysis] = useState<string>('');
  const [aiLiveLoading, setAiLiveLoading] = useState<boolean>(false);
  const [aiLiveStatus, setAiLiveStatus] = useState<'idle' | 'deepseek' | 'error'>('idle');
  const [aiLiveError, setAiLiveError] = useState<string>('');

  const fetchLiveAiAnalysis = (targetPpm: number | null, offlineFlag: boolean, prof: any) => {
    setAiLiveLoading(true);
    setAiLiveError('');
    api.ai
      .getRecommendation({
        type: 'dashboard_advice',
        profile: prof,
        carbonLevel: targetPpm,
        isOffline: offlineFlag
      })
      .then(rec => {
        setAiLiveAnalysis(rec);
        setAiLiveStatus('deepseek');
        setAiLiveLoading(false);
      })
      .catch((err: any) => {
        console.error('Failed to fetch live AI dashboard advice:', err);
        setAiLiveStatus('error');
        setAiLiveError(err?.message || 'Gagal menghubungi DeepSeek AI');
        setAiLiveAnalysis(generateSimpleAdvice(prof, targetPpm, offlineFlag));
        setAiLiveLoading(false);
      });
  };

  useEffect(() => {
    if (!deviceId) return;
    fetchLiveAiAnalysis(carbonLevelRef.current, isDeviceOffline, aiPersonalityRef.current);
  }, [deviceId, aiPersonality, isDeviceOffline]);

  const handleAskAI = (questionText: string) => {
    if (!questionText.trim() || isTyping) return;

    const timeNow = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessageItem = { sender: 'user', text: questionText, timestamp: timeNow };
    const updatedMessages = [...chatMessages, userMsg];
    setChatMessages(updatedMessages);
    const sessionId = persistMessagesToSession(
      updatedMessages,
      deviceId,
      aiPersonality?.lokasi || 'Ruangan Utama'
    );
    setIsTyping(true);

    setTimeout(async () => {
      const currentPpm = carbonLevelRef.current;
      try {
        const aiResponse = await generateChatResponse(
          questionText,
          aiPersonality,
          currentPpm,
          isDeviceOffline,
          updatedMessages
        );
        const replyTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        const finalMessages: ChatMessageItem[] = [
          ...updatedMessages,
          { sender: 'ai', text: aiResponse, timestamp: replyTime }
        ];
        setChatMessages(finalMessages);
        persistMessagesToSession(
          finalMessages,
          deviceId,
          aiPersonality?.lokasi || 'Ruangan Utama',
          sessionId
        );
      } catch (err) {
        console.error(err);
        const errMessages: ChatMessageItem[] = [
          ...updatedMessages,
          {
            sender: 'ai',
            text: 'Gagal memproses respons asisten AI.',
            timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          }
        ];
        setChatMessages(errMessages);
        persistMessagesToSession(
          errMessages,
          deviceId,
          aiPersonality?.lokasi || 'Ruangan Utama',
          sessionId
        );
      }
      setIsTyping(false);
    }, 800);
  };

  const isGreaterOrEqual60Min = useMemo(() => {
    if (filterOption === '60' || filterOption === '180' || filterOption === 'today') {
      return true;
    }
    if (filterOption === 'custom' && customStart && customEnd) {
      const startMs = new Date(customStart).getTime();
      const endMs = new Date(customEnd).getTime();
      return endMs - startMs >= 60 * 60 * 1000;
    }
    return false;
  }, [filterOption, customStart, customEnd]);

  // Apply adaptive interval filter to historical data for clean Chart, Table & CSV/PDF exports:
  // - Safe/Normal data (<= 1200 PPM): 1 data point per 30 minutes (~48 pts/day)
  // - Danger data (> 1200 PPM): kept per 5 seconds (plus state transitions into/out of danger)
  const intervalFilteredHistory = useMemo(() => {
    const sorted = [...localHistory]
      .filter(item => item && item.timestamp !== undefined && !isNaN(Number(item.value)))
      .sort((a, b) => parseInt(a.timestamp, 10) - parseInt(b.timestamp, 10));

    const kept: { timestamp: string; value: number; mq135?: number | null; mq4?: number | null }[] = [];
    let lastKeptTs = 0;
    let lastKeptDanger = false;

    for (const item of sorted) {
      const ts = parseInt(item.timestamp, 10);
      const val = Number(item.value);
      const isDanger = val > 1200;
      const entry = {
        timestamp: String(ts),
        value: val,
        mq135: item.mq135 !== undefined && item.mq135 !== null ? Number(item.mq135) : null,
        mq4: item.mq4 !== undefined && item.mq4 !== null ? Number(item.mq4) : null
      };

      if (kept.length === 0) {
        kept.push(entry);
        lastKeptTs = ts;
        lastKeptDanger = isDanger;
        continue;
      }

      const requiredGap = isDanger ? DANGER_RECORD_INTERVAL_MS : NORMAL_RECORD_INTERVAL_MS;
      const elapsed = ts - lastKeptTs;
      const stateChanged = isDanger !== lastKeptDanger;

      if (stateChanged || elapsed >= requiredGap) {
        kept.push(entry);
        lastKeptTs = ts;
        lastKeptDanger = isDanger;
      }
    }

    return kept;
  }, [localHistory]);

  const processedChartData = useMemo(() => {
    const sortedAll = [...intervalFilteredHistory];

    const formatTimeLabel = (ts: number, showSeconds: boolean) => {
      const d = new Date(ts);
      if (!showSeconds) {
        const hours = d.getHours().toString().padStart(2, '0');
        const minutes = d.getMinutes().toString().padStart(2, '0');
        return `${hours}:${minutes}`;
      }
      return d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    };

    if (filterOption === 'live') {
      return sortedAll.slice(-dataPointsLimit).map(item => {
        const ts = parseInt(item.timestamp, 10);
        return {
          timestamp: item.timestamp,
          value: Number(item.value),
          timeFormatted: formatTimeLabel(ts, true)
        };
      });
    }

    let startTime = Date.now() - 30 * 60 * 1000;
    let endTime = Date.now();

    if (filterOption === '15') {
      startTime = Date.now() - 15 * 60 * 1000;
    } else if (filterOption === '30') {
      startTime = Date.now() - 30 * 60 * 1000;
    } else if (filterOption === '60') {
      startTime = Date.now() - 60 * 60 * 1000;
    } else if (filterOption === '180') {
      startTime = Date.now() - 180 * 60 * 1000;
    } else if (filterOption === 'today') {
      const dateParts = selectedDate.split('-');
      const dStart = new Date(
        Number(dateParts[0]),
        Number(dateParts[1]) - 1,
        Number(dateParts[2]),
        0,
        0,
        0,
        0
      );
      const dEnd = new Date(
        Number(dateParts[0]),
        Number(dateParts[1]) - 1,
        Number(dateParts[2]),
        23,
        59,
        59,
        999
      );
      startTime = dStart.getTime();
      endTime = dEnd.getTime();
    } else if (filterOption === 'custom') {
      if (customStart && customEnd) {
        startTime = new Date(customStart).getTime();
        endTime = new Date(customEnd).getTime();
      }
    }

    const filtered = sortedAll.filter(item => {
      const ts = parseInt(item.timestamp, 10);
      return ts >= startTime && ts <= endTime;
    });

    if (filtered.length === 0) {
      return [];
    }

    const firstTs = parseInt(filtered[0].timestamp, 10);
    const lastTs = parseInt(filtered[filtered.length - 1].timestamp, 10);
    const showSeconds = !isGreaterOrEqual60Min || lastTs - firstTs < 60 * 60 * 1000;

    // Jika jumlah data <= batas titik, tampilkan langsung agar garis langsung terbentuk tanpa kolaps ke 1 slot
    if (filtered.length <= dataPointsLimit) {
      return filtered.map(item => {
        const ts = parseInt(item.timestamp, 10);
        return {
          timestamp: item.timestamp,
          value: Number(item.value),
          timeFormatted: formatTimeLabel(ts, showSeconds)
        };
      });
    }

    // Jika data lebih banyak dari batas titik, kelompokkan secara merata ke N titik tanpa slot kosong
    const N = dataPointsLimit;
    const aggregated: { timestamp: string; value: number; timeFormatted: string }[] = [];

    for (let i = 0; i < N; i++) {
      const startIdx = Math.floor((i * filtered.length) / N);
      const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * filtered.length) / N));
      const slice = filtered.slice(startIdx, endIdx);
      if (slice.length === 0) continue;

      const avgValue = Math.round(
        slice.reduce((sum, item) => sum + Number(item.value), 0) / slice.length
      );
      const repItem = i === N - 1 ? slice[slice.length - 1] : slice[Math.floor(slice.length / 2)];
      const repTs = parseInt(repItem.timestamp, 10);

      aggregated.push({
        timestamp: repTs.toString(),
        value: avgValue,
        timeFormatted: formatTimeLabel(repTs, showSeconds)
      });
    }

    return aggregated;
  }, [
    intervalFilteredHistory,
    filterOption,
    dataPointsLimit,
    isGreaterOrEqual60Min,
    customStart,
    customEnd,
    selectedDate
  ]);

  const displayedHistory = useMemo(() => {
    let filtered = [...intervalFilteredHistory];
    let startTime = 0;
    let endTime = Date.now();

    if (filterOption === '15') {
      startTime = Date.now() - 15 * 60 * 1000;
    } else if (filterOption === '30') {
      startTime = Date.now() - 30 * 60 * 1000;
    } else if (filterOption === '60') {
      startTime = Date.now() - 60 * 60 * 1000;
    } else if (filterOption === '180') {
      startTime = Date.now() - 180 * 60 * 1000;
    } else if (filterOption === 'today') {
      const dateParts = selectedDate.split('-');
      const dStart = new Date(
        Number(dateParts[0]),
        Number(dateParts[1]) - 1,
        Number(dateParts[2]),
        0,
        0,
        0,
        0
      );
      const dEnd = new Date(
        Number(dateParts[0]),
        Number(dateParts[1]) - 1,
        Number(dateParts[2]),
        23,
        59,
        59,
        999
      );
      startTime = dStart.getTime();
      endTime = dEnd.getTime();
    } else if (filterOption === 'custom') {
      if (customStart && customEnd) {
        startTime = new Date(customStart).getTime();
        endTime = new Date(customEnd).getTime();
      }
    } else if (filterOption === 'live') {
      startTime = 0;
    }

    filtered = filtered.filter(item => {
      const ts = parseInt(item.timestamp);
      return ts >= startTime && ts <= endTime;
    });

    return filtered
      .sort((a, b) => parseInt(b.timestamp) - parseInt(a.timestamp))
      .slice(0, 100);
  }, [intervalFilteredHistory, filterOption, selectedDate, customStart, customEnd]);

  const hasChartData = useMemo(() => {
    if (filterOption === 'live') {
      return processedChartData.length > 0;
    }
    return processedChartData.some(item => item.value !== null);
  }, [processedChartData, filterOption]);

  const peakCurrentPpm = Math.max(carbonLevel ?? 0, lpgLevel ?? 0);
  const isAlert = (carbonLevel !== null || lpgLevel !== null) && peakCurrentPpm > 1200;
  const isWarning =
    (carbonLevel !== null || lpgLevel !== null) && peakCurrentPpm >= 700 && peakCurrentPpm <= 1200;

  // WhatsApp Emergency Message Helper
  const sendWhatsAppEmergency = (contact?: EmergencyContact) => {
    const target = contact || emergencyContacts[0] || { name: 'Kontak Darurat', phone: '+6281234567890' };
    const cleanPhone = (target.phone || '').replace(/[^0-9]/g, '');
    const roomName = aiPersonality?.lokasi || 'Ruangan Utama';
    const currentPpm = carbonLevel !== null ? carbonLevel : 1200;
    const message = encodeURIComponent(
      `[PERINGATAN DARURAT CARBONSENSE]\nHalo ${target.name}, terdeteksi indikasi KEBOCORAN GAS / UDARA BERBAHAYA di *${roomName}* (Alat: ${deviceId}) dengan kadar *${currentPpm} PPM* pada pukul ${new Date().toLocaleTimeString('id-ID')}.\n\nMohon segera bantu periksa kondisi ruangan, buka ventilasi, dan matikan sumber gas!`
    );
    window.open(`https://wa.me/${cleanPhone || '6281234567890'}?text=${message}`, '_blank', 'noopener,noreferrer');
  };

  // Export functions
  const exportToExcel = () => {
    const data = displayedHistory.map(item => ({
      Waktu: new Date(parseInt(item.timestamp)).toLocaleString('id-ID'),
      'MQ-135 Kualitas Udara (PPM)':
        item.mq135 !== undefined && item.mq135 !== null ? item.mq135 : '-',
      'MQ-4 Gas LPG (PPM)':
        item.mq4 !== undefined && item.mq4 !== null ? item.mq4 : '-',
      'PPM Puncak (PPM)': item.value,
      Status: item.value < 700 ? 'Aman' : item.value <= 1200 ? 'Waspada' : 'Bahaya'
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CarbonSense Data');
    XLSX.writeFile(wb, `Report_CarbonSense_${deviceId}.xlsx`);
  };

  const exportToPDF = () => {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.setTextColor(2, 132, 199); // Ocean Blue #0284C7
    doc.text('Laporan Pemantauan CarbonSense', 14, 20);

    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text(`Pengguna: ${userProfile?.username || 'Pelanggan'}`, 14, 30);
    doc.text(`Kode Alat: ${deviceId}`, 14, 35);
    doc.text(`Tanggal Cetak: ${new Date().toLocaleString('id-ID')}`, 14, 40);

    const tableData = displayedHistory.map(item => [
      new Date(parseInt(item.timestamp)).toLocaleString('id-ID'),
      item.mq135 !== undefined && item.mq135 !== null ? `${item.mq135} PPM` : '-',
      item.mq4 !== undefined && item.mq4 !== null ? `${item.mq4} PPM` : '-',
      `${item.value} PPM`,
      item.value < 700
        ? 'Aman (Normal)'
        : item.value <= 1200
        ? 'Waspada (Perlu Ventilasi)'
        : 'Bahaya (Indikasi Gas Bocor!)'
    ]);

    autoTable(doc, {
      startY: 50,
      head: [['Waktu Pencatatan', 'MQ-135 (Udara)', 'MQ-4 (LPG)', 'PPM Puncak', 'Status Keamanan']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [2, 132, 199], textColor: 255 },
      styles: { fontSize: 8.5 },
      didDrawCell: (data: any) => {
        if (data.section === 'body' && data.column.index === 4) {
          const txt = data.cell.text[0];
          if (txt.includes('Bahaya')) doc.setTextColor(220, 38, 38);
          else if (txt.includes('Waspada')) doc.setTextColor(234, 88, 12);
          else doc.setTextColor(22, 163, 74);
        }
      }
    });

    doc.save(`Report_CarbonSense_${deviceId}.pdf`);
  };

  const roomName = aiPersonality?.lokasi || 'Ruangan Utama';
  const isNewChatState = chatMessages.length <= 1 && !isTyping;
  const starterPrompts = [
    {
      icon: Sparkles,
      short: `Apakah kondisi udara di ${roomName} saat ini aman?`,
      full: `Apakah kondisi udara di ruangan ${roomName} saat ini aman untuk keluarga dan aktivitas?`
    },
    {
      icon: Wind,
      short: 'Bagaimana cara menurunkan kadar PPM gas dengan cepat?',
      full: 'Bagaimana langkah cepat dan efektif untuk menurunkan kadar PPM gas di ruangan ini?'
    },
    {
      icon: AlertTriangle,
      short: 'Apa tindakan darurat pertama jika tercium bau gas?',
      full: 'Apa tindakan penyelamatan pertama yang wajib saya lakukan jika tercium bau gas bocor?'
    }
  ];

  const renderMinimizedChatCard = (extraClass = '') => {
    const filteredSessions =
      chatHistoryFilter === 'device'
        ? chatSessions.filter(s => s.deviceId === deviceId)
        : chatSessions;

    return (
      <div
        className={`bg-white p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-md flex flex-col h-[430px] relative overflow-hidden ${extraClass}`}
      >
        {/* Minimized Header */}
        <div className="flex flex-wrap items-center justify-between pb-3 border-b border-slate-200 mb-3 gap-2 relative z-10">
          <div className="flex items-center gap-2">
            <div
              className="w-7 h-7 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0"
              style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-[#0F172A]">CarbonSense AI</h4>
              <p className="text-[10px] text-[#475569]">Mode Ringkas (Minimized)</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleNewChatSession}
              className="px-2 py-1 rounded-lg bg-[#F9FAFB] border border-slate-200 hover:border-[#0284C7] text-[#475569] hover:text-[#0284C7] text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
              title="Mulai Chat Baru"
            >
              <Plus className="w-3 h-3" />
              <span>Chat Baru</span>
            </button>
            <button
              type="button"
              onClick={() => setShowChatHistory(!showChatHistory)}
              className={`px-2 py-1 rounded-lg border text-[10px] font-bold transition cursor-pointer ${
                showChatHistory
                  ? 'bg-[#0284C7] border-[#0284C7] text-white'
                  : 'bg-[#F0F9FF] border-[#BAE6FD] text-[#0284C7] hover:bg-[#E0F2FE]'
              }`}
              title="Lihat Riwayat Chat"
            >
              Riwayat ({chatSessions.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setShowChatHistory(false);
                setIsChatFullscreen(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[10px] font-bold transition cursor-pointer flex items-center gap-1 shadow-sm"
              title="Buka Chatbot Layar Penuh (Fullscreen)"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Fullscreen</span>
            </button>
          </div>
        </div>

        {/* Minimized Body */}
        {showChatHistory ? (
          <div className="flex-1 overflow-y-auto mb-2 p-2.5 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-2 text-xs text-left custom-scrollbar">
            <div className="flex items-center justify-between pb-1.5 border-b border-[#0284C7]/20">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setChatHistoryFilter('device')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                    chatHistoryFilter === 'device'
                      ? 'bg-[#0284C7] text-white'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  Alat Ini ({chatSessions.filter(s => s.deviceId === deviceId).length})
                </button>
                <button
                  type="button"
                  onClick={() => setChatHistoryFilter('all')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                    chatHistoryFilter === 'all'
                      ? 'bg-[#0284C7] text-white'
                      : 'bg-white text-[#475569]'
                  }`}
                >
                  Semua ({chatSessions.length})
                </button>
              </div>
              {chatSessions.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllChatHistory}
                  className="text-[10px] font-bold text-[#DC2626] hover:underline cursor-pointer"
                >
                  Hapus Semua
                </button>
              )}
            </div>

            {filteredSessions.length === 0 ? (
              <div className="p-4 text-center text-[#475569] bg-white rounded-xl border border-slate-200">
                Belum ada riwayat chat tersimpan.
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredSessions.map(session => {
                  const isCurrent = session.id === activeChatSessionId;
                  const dateStr = new Date(session.updatedAt).toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit'
                  });
                  return (
                    <div
                      key={session.id}
                      onClick={() => handleSelectChatSession(session)}
                      className={`p-2.5 rounded-xl border cursor-pointer transition flex items-start justify-between gap-2 ${
                        isCurrent
                          ? 'bg-[#E0F2FE] border-[#0284C7]'
                          : 'bg-white border-slate-200 hover:border-[#0284C7]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#0F172A] truncate">{session.title}</div>
                        <div className="text-[10px] text-[#0284C7] font-mono mt-0.5">
                          {session.roomName} &bull; {dateStr}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteChatSession(session.id, e)}
                        className="text-[#DC2626] font-bold text-xs px-1.5 hover:bg-[#FEE2E2] rounded cursor-pointer"
                        title="Hapus"
                      >
                        &times;
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : isNewChatState ? (
          /* Compact Gemini-style New Chat View */
          <div
            className="flex-1 flex flex-col items-center justify-center px-2 py-2 rounded-2xl relative overflow-hidden"
            style={{
              background:
                'radial-gradient(circle at 50% 45%, rgba(2, 132, 199, 0.14) 0%, rgba(240, 249, 255, 0.6) 55%, #FFFFFF 100%)'
            }}
          >
            <h3 className="text-lg sm:text-xl font-extrabold text-[#0F172A] tracking-tight text-center mb-3">
              Mulai dari mana kita hari ini?
            </h3>

            {/* Pill Input Box */}
            <div className="w-full flex items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-slate-300 shadow-md focus-within:border-[#0284C7] focus-within:ring-2 focus-within:ring-[#0284C7]/15 transition-all mb-3.5">
              <Plus className="w-4 h-4 text-[#0284C7] shrink-0" />
              <input
                type="text"
                placeholder="Tanya CarbonSense AI..."
                value={customQuestion}
                onChange={(e) => setCustomQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && customQuestion.trim()) {
                    handleAskAI(customQuestion);
                    setCustomQuestion('');
                  }
                }}
                disabled={isTyping}
                className="flex-1 min-w-0 bg-transparent text-[#0F172A] text-base sm:text-xs focus:outline-none placeholder:text-[#475569]"
              />
              <span className="hidden sm:inline-block px-2 py-0.5 rounded-full bg-[#F0F9FF] text-[#0284C7] border border-[#BAE6FD] text-[10px] font-bold truncate max-w-[110px]">
                {roomName}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (customQuestion.trim()) {
                    handleAskAI(customQuestion);
                    setCustomQuestion('');
                  }
                }}
                disabled={isTyping || !customQuestion.trim()}
                className="w-7 h-7 rounded-full bg-[#0284C7] hover:bg-[#0369A1] text-white flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0 transition"
                title="Kirim"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 3 Vertical Suggested Prompt Rows */}
            <div className="w-full space-y-1.5 text-left px-1">
              {starterPrompts.map((item, i) => {
                const IconComp = item.icon;
                return (
                  <button
                    type="button"
                    key={i}
                    onClick={() => handleAskAI(item.full)}
                    disabled={isTyping}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/90 border border-transparent hover:border-[#BAE6FD] text-xs text-[#475569] hover:text-[#0284C7] font-medium transition-all cursor-pointer text-left group"
                  >
                    <IconComp className="w-3.5 h-3.5 text-[#0284C7] shrink-0 group-hover:scale-110 transition-transform" />
                    <span className="truncate">{item.short}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Active Conversation Thread in Minimized Mode */
          <>
            <div
              ref={chatContainerRef}
              className="flex-1 overflow-y-auto space-y-2.5 pr-1 text-xs mb-3 text-left custom-scrollbar"
            >
              {chatMessages.map((msg, idx) => {
                const isAi = msg.sender === 'ai';
                return (
                  <div
                    key={idx}
                    className={
                      isAi
                        ? 'bg-[#F9FAFB] text-[#0F172A] p-3 rounded-2xl rounded-tl-none border border-slate-200 mr-4 leading-relaxed'
                        : 'bg-[#0284C7] text-white p-3 rounded-2xl rounded-tr-none border border-[#0284C7] ml-4 leading-relaxed'
                    }
                  >
                    <div
                      dangerouslySetInnerHTML={{
                        __html: msg.text
                          .replace(/\n/g, '<br/>')
                          .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold">$1</strong>')
                      }}
                    />
                    {msg.timestamp && (
                      <div className="text-[9px] opacity-70 mt-1 font-mono text-right">
                        {msg.timestamp}
                      </div>
                    )}
                  </div>
                );
              })}

              {isTyping && (
                <div className="bg-[#F0F9FF] text-[#0284C7] p-3 rounded-2xl rounded-tl-none border border-[#BAE6FD] mr-4 text-xs font-semibold flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  <span>CarbonSense AI sedang menganalisis...</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Bottom Pill Input in Minimized Active Chat */}
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F9FAFB] border border-slate-300 focus-within:bg-white focus-within:border-[#0284C7] transition-all">
              <Plus className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
              <input
                type="text"
                placeholder="Tanya CarbonSense AI..."
                value={customQuestion}
                onChange={(e) => setCustomQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && customQuestion.trim()) {
                    handleAskAI(customQuestion);
                    setCustomQuestion('');
                  }
                }}
                disabled={isTyping}
                className="flex-1 min-w-0 bg-transparent text-[#0F172A] text-base sm:text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (customQuestion.trim()) {
                    handleAskAI(customQuestion);
                    setCustomQuestion('');
                  }
                }}
                disabled={isTyping || !customQuestion.trim()}
                className="w-7 h-7 rounded-full bg-[#0284C7] hover:bg-[#0369A1] text-white flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
                title="Kirim"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F0F9FF] text-[#0F172A] font-sans flex flex-col justify-between pt-16 sm:pt-[72px]">
      {/* Top Navbar (Simplified & Layman-Friendly) */}
      <nav className="fixed top-0 left-0 right-0 z-[100] isolate pointer-events-auto bg-white border-b border-slate-200 shadow-2xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4 relative z-10">
          {/* Left: Brand Logo + Roomy Room/Device Switcher */}
          <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1">
            <Link
              to="/"
              className="inline-flex items-center gap-2 min-h-[40px] py-1 rounded-xl shrink-0 cursor-pointer select-none"
              title="Beranda CarbonSense"
            >
              <span
                className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl shadow-md pointer-events-none shrink-0"
                style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <circle cx="6" cy="12" r="2.5" fill="#FFFFFF" />
                  <circle cx="18" cy="12" r="2.5" fill="#FFFFFF" />
                  <circle cx="12" cy="12" r="3.2" fill="#FFFFFF" />
                </svg>
              </span>
              <span className="font-black text-base tracking-tight hidden md:block text-[#0F172A] pointer-events-none">
                CARBONSENSE
              </span>
            </Link>

            {/* Roomy Room & Device Switcher (never squished) */}
            {!accessDenied && activeDeviceIds.length > 0 && (
              <div className="flex items-center gap-2 bg-[#F8FAFC] hover:bg-[#F0F9FF] border border-slate-200 hover:border-[#0284C7]/40 px-3 min-h-[40px] py-1.5 rounded-xl min-w-0 flex-1 max-w-[230px] sm:max-w-[340px] transition-colors">
                <Cpu className="w-4 h-4 text-[#0284C7] shrink-0 pointer-events-none" />
                <select
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  aria-label="Pilih Ruangan atau Alat"
                  className="bg-transparent text-xs sm:text-sm font-bold text-[#0F172A] focus:outline-none cursor-pointer truncate w-full min-h-[30px]"
                >
                  {activeDeviceIds.map(id => {
                    let devRoom = 'Ruangan Utama';
                    try {
                      const p = localStorage.getItem(`cs_ai_personality_${id}`);
                      if (p) devRoom = JSON.parse(p).lokasi || devRoom;
                    } catch {
                      // ignore
                    }
                    const displayRoom = id === deviceId ? roomName : devRoom;
                    return (
                      <option key={id} value={id}>
                        {displayRoom} • {id}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Right: Notification Button + Clean Account/Settings Dropdown (Desktop) / Burger (Mobile) */}
          <div className="flex items-center gap-2 text-xs shrink-0">
            {/* Notification Toggle Button */}
            <button
              type="button"
              onClick={handlePushButtonClick}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 min-h-[40px] min-w-[40px] py-2 rounded-xl border font-bold transition cursor-pointer select-none ${
                pushPermission === 'granted'
                  ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D] hover:bg-[#BBF7D0]'
                  : pushPermission === 'denied'
                  ? 'bg-slate-100 border-slate-300 text-slate-500'
                  : 'bg-[#FFFBEB] border-[#F59E0B]/50 text-[#B45309] hover:bg-[#FEF3C7]'
              }`}
              aria-label="Notifikasi Peringatan Gas"
              title={
                pushPermission === 'granted'
                  ? 'Notifikasi Aktif — Klik untuk tes popup peringatan'
                  : pushPermission === 'denied'
                  ? 'Notifikasi diblokir browser'
                  : 'Aktifkan Notifikasi Peringatan Bahaya Gas'
              }
            >
              {pushPermission === 'granted' ? (
                <BellRing className="w-4 h-4 shrink-0 pointer-events-none" />
              ) : pushPermission === 'denied' ? (
                <BellOff className="w-4 h-4 shrink-0 pointer-events-none" />
              ) : (
                <Bell className="w-4 h-4 shrink-0 pointer-events-none" />
              )}
              <span className="hidden sm:inline pointer-events-none">
                {pushPermission === 'granted'
                  ? 'Notif Aktif'
                  : pushPermission === 'denied'
                  ? 'Notif Off'
                  : 'Aktifkan Notif'}
              </span>
            </button>

            {/* Desktop Account & Menu Dropdown */}
            <div ref={navMenuRef} className="hidden sm:block relative">
              <button
                type="button"
                onClick={() => setIsNavMenuOpen(prev => !prev)}
                className={`inline-flex items-center justify-center gap-2 px-3.5 min-h-[40px] py-2 rounded-xl border font-bold transition cursor-pointer select-none ${
                  isNavMenuOpen
                    ? 'bg-[#0284C7] text-white border-[#0284C7]'
                    : 'bg-[#F0F9FF] text-[#0F172A] border-[#BAE6FD] hover:border-[#0284C7]'
                }`}
                aria-expanded={isNavMenuOpen}
                aria-label="Menu Akun dan Pengaturan"
              >
                <span
                  className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0 ${
                    isNavMenuOpen ? 'bg-white/20 text-white' : 'bg-[#0284C7] text-white'
                  }`}
                >
                  {(userProfile?.username || 'U').charAt(0).toUpperCase()}
                </span>
                <span className="max-w-[110px] truncate">
                  {userProfile?.username || 'Menu'}
                </span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform ${
                    isNavMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isNavMenuOpen && (
                <div className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden py-1.5 text-left">
                  {/* Account Summary Header */}
                  <div className="px-4 py-2.5 border-b border-slate-100">
                    <p className="text-xs font-extrabold text-[#0F172A] truncate">
                      {userProfile?.username || 'Pengguna'}
                    </p>
                    <p className="text-[11px] text-[#64748B] truncate">
                      {userProfile?.email || localStorage.getItem('cs_user_email') || ''}
                    </p>
                  </div>

                  <div className="p-1.5 space-y-0.5">
                    {deviceId && !accessDenied && (
                      <button
                        type="button"
                        onClick={() => {
                          toggleSimpleMode();
                          setIsNavMenuOpen(false);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-[#F8FAFC] flex items-center justify-between gap-2 text-xs text-[#0F172A] font-semibold transition cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5">
                          <Monitor className="w-4 h-4 text-[#0284C7] shrink-0" />
                          <span>Mode Tampilan</span>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#E0F2FE] text-[#0284C7] text-[10px] font-extrabold">
                          {isSimpleMode ? 'Sederhana' : 'Detail'}
                        </span>
                      </button>
                    )}

                    <Link
                      to="/select-device"
                      onClick={() => setIsNavMenuOpen(false)}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[#F8FAFC] flex items-center gap-2.5 text-xs text-[#0F172A] font-semibold transition"
                    >
                      <Cpu className="w-4 h-4 text-[#0284C7] shrink-0" />
                      <span>Pilih / Tambah Alat</span>
                    </Link>

                    <Link
                      to={deviceId ? `/settings?deviceId=${encodeURIComponent(deviceId)}` : '/settings'}
                      onClick={() => setIsNavMenuOpen(false)}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[#F8FAFC] flex items-center gap-2.5 text-xs text-[#0F172A] font-semibold transition"
                    >
                      <SettingsIcon className="w-4 h-4 text-[#0284C7] shrink-0" />
                      <span>Atur Kondisi Ruangan</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => {
                        setIsNavMenuOpen(false);
                        setShowWifiModal(true);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[#F8FAFC] flex items-center gap-2.5 text-xs text-[#0F172A] font-semibold transition cursor-pointer text-left"
                    >
                      <Wifi className="w-4 h-4 text-[#0284C7] shrink-0" />
                      <span>Reset &amp; Setup WiFi Alat</span>
                    </button>

                    <Link
                      to="/profile"
                      onClick={() => setIsNavMenuOpen(false)}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[#F8FAFC] flex items-center gap-2.5 text-xs text-[#0F172A] font-semibold transition"
                    >
                      <User className="w-4 h-4 text-[#0284C7] shrink-0" />
                      <span>Profil &amp; Kontak Darurat</span>
                    </Link>
                  </div>

                  <div className="border-t border-slate-100 p-1.5 mt-0.5">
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
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-[#FEF2F2] flex items-center gap-2.5 text-xs text-[#DC2626] font-bold transition cursor-pointer"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>Keluar Akun</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Mobile Hamburger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="sm:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] p-2 rounded-xl border border-slate-300 bg-white text-[#0F172A] cursor-pointer select-none"
              aria-label="Menu Navigasi"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5 pointer-events-none" />
              ) : (
                <Menu className="w-5 h-5 pointer-events-none" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Menu (Clean & Layman-Friendly) */}
        {mobileMenuOpen && (
          <div className="sm:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-2 shadow-lg">
            <div className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#0F172A] truncate">
                  {userProfile?.username || 'Pengguna'}
                </p>
                <p className="text-[10px] text-[#64748B] truncate">
                  {userProfile?.email || localStorage.getItem('cs_user_email') || ''}
                </p>
              </div>
              {deviceId && !accessDenied && (
                <button
                  type="button"
                  onClick={() => {
                    toggleSimpleMode();
                    setMobileMenuOpen(false);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#E0F2FE] text-[#0284C7] text-[11px] font-bold shrink-0 cursor-pointer"
                >
                  Mode: {isSimpleMode ? 'Sederhana' : 'Detail'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/select-device"
                onClick={() => setMobileMenuOpen(false)}
                className="text-xs px-3 py-2.5 rounded-xl border border-slate-200 bg-[#F9FAFB] text-[#0F172A] font-semibold text-center"
              >
                Pilih / Tambah Alat
              </Link>
              <Link
                to={deviceId ? `/settings?deviceId=${encodeURIComponent(deviceId)}` : '/settings'}
                onClick={() => setMobileMenuOpen(false)}
                className="text-xs px-3 py-2.5 rounded-xl border border-slate-200 bg-[#F9FAFB] text-[#0F172A] font-semibold text-center"
              >
                Atur Ruangan
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowWifiModal(true);
                }}
                className="text-xs px-3 py-2.5 rounded-xl border border-[#0284C7]/30 bg-[#F0F9FF] text-[#0284C7] font-bold text-center cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>Reset WiFi</span>
              </button>
              <Link
                to="/profile"
                onClick={() => setMobileMenuOpen(false)}
                className="text-xs px-3 py-2.5 rounded-xl border border-slate-200 bg-[#F9FAFB] text-[#0F172A] font-semibold text-center truncate"
              >
                Profil &amp; Kontak
              </Link>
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
                className="col-span-2 text-xs px-3 py-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] font-bold text-center cursor-pointer"
              >
                Keluar Akun
              </button>
            </div>
          </div>
        )}
      </nav>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-8">
        {accessDenied ? (
          <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
            <div className="max-w-md w-full p-8 bg-white border-2 border-[#DC2626] rounded-3xl shadow-xl">
              <div className="w-16 h-16 bg-[#FEE2E2] rounded-2xl flex items-center justify-center mx-auto mb-4 text-[#DC2626]">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h2 className="text-2xl font-extrabold text-[#DC2626] mb-2">Akses Alat Ditolak</h2>
              <p className="text-[#475569] text-xs leading-relaxed mb-6">
                Perangkat ini belum ditautkan ke akun Anda. Silakan pilih perangkat yang terdaftar pada akun Anda.
              </p>
              <button
                onClick={() => navigate('/select-device')}
                className="w-full py-3.5 px-6 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all cursor-pointer"
              >
                Kembali ke Perangkat Saya
              </button>
            </div>
          </div>
        ) : !deviceId ? (
          <div className="flex flex-col items-center justify-center min-h-[60vh] text-center w-full">
            <header className="mb-6">
              <h1 className="text-3xl font-extrabold text-[#0F172A] mb-1">
                Halo, {userProfile?.username || 'Pelanggan'}!
              </h1>
              <p className="text-[#475569] text-xs">
                Ikuti panduan singkat berikut untuk menyalakan alat CarbonSense Anda.
              </p>
            </header>

            <div className="max-w-md w-full p-8 bg-white border border-slate-200 rounded-3xl shadow-xl text-left">
              <h3 className="text-xs font-mono text-[#0284C7] uppercase tracking-widest font-bold mb-4">
                Panduan Menyalakan Alat
              </h3>

              <div className="space-y-4 min-h-[140px] flex flex-col justify-between">
                <div className="flex items-center gap-4">
                  <div className="p-3 rounded-2xl bg-[#F0F9FF] border border-[#BAE6FD]">
                    {activationSteps[activationStep].icon}
                  </div>
                  <h4 className="text-sm font-extrabold text-[#0F172A]">
                    {activationSteps[activationStep].title}
                  </h4>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  {activationSteps[activationStep].desc}
                </p>
              </div>

              <div className="flex items-center justify-between mt-6 pt-4 border-t border-slate-200">
                <button
                  onClick={() => setActivationStep(prev => Math.max(0, prev - 1))}
                  disabled={activationStep === 0}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-[#475569] disabled:opacity-40 cursor-pointer"
                >
                  Sebelumnya
                </button>
                <span className="text-[11px] font-mono text-[#475569]">
                  Langkah {activationStep + 1} / {activationSteps.length}
                </span>
                {activationStep < activationSteps.length - 1 ? (
                  <button
                    onClick={() => setActivationStep(prev => prev + 1)}
                    className="px-4 py-2 bg-[#0284C7] text-white font-bold rounded-xl text-xs cursor-pointer"
                  >
                    Lanjut
                  </button>
                ) : (
                  <button
                    onClick={() => setActivationStep(0)}
                    className="px-4 py-2 border border-[#0284C7] text-[#0284C7] font-bold rounded-xl text-xs cursor-pointer"
                  >
                    Ulangi
                  </button>
                )}
              </div>

              <div className="border-t border-slate-200 mt-6 pt-5 text-center">
                <p className="text-xs text-[#475569] mb-3">Belum memiliki alat fisik CarbonSense?</p>
                <button
                  onClick={handlePurchase}
                  className="w-full py-3 px-6 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs flex items-center justify-center gap-2 rounded-xl transition-all cursor-pointer"
                >
                  <ShoppingCart className="w-4 h-4" />
                  Pesan Perangkat Sekarang
                </button>
              </div>
            </div>
          </div>
        ) : isSimpleMode ? (
          /* ============================================================================
             SIMPLE MODE VIEW (CLEAN & FOCUSED — ONLY THIS SECTION + NAVBAR)
             ============================================================================ */
          <div className="max-w-2xl mx-auto my-1 sm:my-2">
            {/* Big Status Card */}
            <div
              className={`rounded-2xl sm:rounded-3xl p-5 sm:p-10 text-center border-2 transition-all duration-300 shadow-lg mb-4 sm:mb-5 ${
                isDeviceOffline
                  ? 'bg-[#FEF2F2] border-[#FECACA]'
                  : isAlert
                  ? 'bg-[#FEF2F2] border-[#DC2626]'
                  : isWarning
                  ? 'bg-[#FFF7ED] border-[#FDBA74]'
                  : 'bg-[#F0FDF4] border-[#86EFAC]'
              }`}
            >
              {/* Status Icon */}
              <div
                className={`w-20 h-20 sm:w-24 sm:h-24 rounded-2xl sm:rounded-3xl flex items-center justify-center mx-auto mb-4 sm:mb-5 border-2 ${
                  isDeviceOffline
                    ? 'bg-[#FEE2E2] border-[#DC2626]/30 text-[#DC2626]'
                    : isAlert
                    ? 'bg-[#FEE2E2] border-[#DC2626] text-[#DC2626] animate-bounce'
                    : isWarning
                    ? 'bg-[#FFEDD5] border-[#EA580C]/40 text-[#EA580C]'
                    : 'bg-[#DCFCE7] border-[#16A34A]/30 text-[#16A34A]'
                }`}
              >
                {isDeviceOffline ? (
                  <Wifi className="w-12 h-12" />
                ) : isAlert || isWarning ? (
                  <AlertTriangle className="w-12 h-12" />
                ) : (
                  <Check className="w-12 h-12 stroke-[3]" />
                )}
              </div>

              {/* Giant Status Label */}
              <h2
                className={`text-4xl sm:text-5xl font-black tracking-tight mb-3 ${
                  isDeviceOffline || isAlert
                    ? 'text-[#DC2626]'
                    : isWarning
                    ? 'text-[#EA580C]'
                    : 'text-[#16A34A]'
                }`}
              >
                {isDeviceOffline
                  ? 'ALAT MATI'
                  : isAlert
                  ? 'BAHAYA!'
                  : isWarning
                  ? 'WASPADA'
                  : 'AMAN'}
              </h2>

              {/* Plain Layman Explanation */}
              <p className="text-base sm:text-lg text-[#0F172A] font-semibold max-w-md mx-auto leading-relaxed">
                {isDeviceOffline
                  ? 'Alat pemantau sedang mati atau terputus dari WiFi rumah. Pastikan kabel listrik alat menyala.'
                  : isAlert
                  ? 'TERDETEKSI KEBOCORAN GAS! Segera buka pintu dan jendela, matikan kompor, dan keluar ruangan!'
                  : isWarning
                  ? 'Udara mulai kurang bersih. Sebaiknya segera buka jendela atau pintu agar udara segar masuk.'
                  : 'Udara di ruangan ini bersih dan tidak berbahaya. Anda dan keluarga aman.'}
              </p>

              {/* Room / Device Pill */}
              <div className="mt-5 inline-flex flex-wrap items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-2xl sm:rounded-full bg-white border border-slate-200 text-xs text-[#475569] font-semibold shadow-sm max-w-full">
                <span>Alat di:</span>
                <strong className="text-[#0F172A]">{roomName}</strong>
                <span className="font-mono text-[11px] text-[#0284C7]">({deviceId})</span>
              </div>

              {/* Dual Live Realtime Sensor Strip in Simple Mode */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 max-w-md mx-auto">
                <div className="p-3 rounded-2xl bg-white/90 border border-slate-200 shadow-sm text-center">
                  <div className="flex items-center justify-between text-[10px] font-bold mb-1">
                    <span className="px-1.5 py-0.5 rounded bg-[#E0F2FE] text-[#0284C7] font-mono">MQ-135</span>
                    <span className={isDeviceOffline ? 'text-slate-400' : 'text-[#16A34A]'}>
                      {isDeviceOffline ? 'Offline' : '● LIVE'}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">Kualitas Udara</div>
                  <div className="text-2xl font-black font-mono text-[#0F172A] mt-0.5">
                    {carbonLevel !== null ? carbonLevel : '--'}{' '}
                    <span className="text-[10px] font-semibold text-[#64748B]">PPM</span>
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-white/90 border border-slate-200 shadow-sm text-center">
                  <div className="flex items-center justify-between text-[10px] font-bold mb-1">
                    <span className="px-1.5 py-0.5 rounded bg-[#FFF7ED] text-[#EA580C] font-mono">MQ-4</span>
                    <span className={isDeviceOffline ? 'text-slate-400' : 'text-[#16A34A]'}>
                      {isDeviceOffline ? 'Offline' : '● LIVE'}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">
                    Kandungan Gas LPG
                  </div>
                  <div className="text-2xl font-black font-mono text-[#0F172A] mt-0.5">
                    {lpgLevel !== null ? lpgLevel : '--'}{' '}
                    <span className="text-[10px] font-semibold text-[#64748B]">PPM</span>
                  </div>
                </div>
              </div>

              {/* Action Button if Offline or Danger */}
              {isDeviceOffline && (
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => setShowReactivationPopup(true)}
                    className="px-6 py-3 rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs shadow-md cursor-pointer"
                  >
                    Lihat Cara Menyambungkan Alat
                  </button>
                </div>
              )}

              {isAlert && !isDeviceOffline && (
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsDangerPopupOpen(true);
                      if (!dangerPopupRecommendation) {
                        loadDangerRecommendation(carbonLevel || 1200);
                      }
                    }}
                    className="px-6 py-3 rounded-2xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs shadow-md cursor-pointer animate-pulse"
                  >
                    Buka Langkah Penyelamatan Darurat
                  </button>
                </div>
              )}
            </div>

            {/* 2 Action Cards: Tips & WhatsApp Help */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              {/* Safety Tips Card */}
              <div
                className={`p-5 rounded-2xl border flex flex-col justify-between ${
                  isAlert
                    ? 'bg-[#FEF2F2] border-[#FECACA]'
                    : isWarning
                    ? 'bg-[#FFF7ED] border-[#FED7AA]'
                    : 'bg-[#F0FDF4] border-[#BBF7D0]'
                }`}
              >
                <div>
                  <p
                    className={`text-sm font-extrabold mb-3 flex items-center gap-2 ${
                      isAlert
                        ? 'text-[#DC2626]'
                        : isWarning
                        ? 'text-[#EA580C]'
                        : 'text-[#16A34A]'
                    }`}
                  >
                    <CheckCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {isAlert
                        ? 'TINDAKAN DARURAT SEKARANG:'
                        : isWarning
                        ? 'Langkah Pencegahan Sekarang:'
                        : 'Tips Keselamatan Hari Ini:'}
                    </span>
                  </p>
                  <ul className="text-xs sm:text-sm text-[#0F172A] space-y-2 leading-relaxed font-medium">
                    {isAlert ? (
                      <>
                        <li>• <strong>Buka semua pintu &amp; jendela</strong> lebar-lebar</li>
                        <li>• <strong>Matikan kompor</strong> &amp; jangan nyalakan saklar listrik</li>
                        <li>• <strong>Segera keluar ruangan</strong> ke tempat terbuka</li>
                      </>
                    ) : isWarning ? (
                      <>
                        <li>• Buka jendela dan pintu ruangan sekarang</li>
                        <li>• Nyalakan kipas angin atau penghisap asap dapur</li>
                        <li>• Periksa apakah kompor gas masih menyala</li>
                      </>
                    ) : (
                      <>
                        <li>• Buka jendela setiap pagi minimal 15 menit</li>
                        <li>• Pastikan lubang udara tidak terhalang barang</li>
                        <li>• Periksa selang &amp; regulator tabung gas secara rutin</li>
                      </>
                    )}
                  </ul>
                </div>
              </div>

              {/* WhatsApp Quick Emergency Card */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
                <div>
                  <p className="text-sm font-extrabold text-[#0F172A] mb-1">Butuh Bantuan Cepat?</p>
                  <p className="text-xs text-[#475569] mb-4 leading-relaxed">
                    Kirim pesan peringatan otomatis ke nomor WhatsApp keluarga yang sudah terdaftar (
                    <strong className="text-[#0F172A]">{emergencyContacts[0]?.name || 'Kontak Utama'}</strong>).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => sendWhatsAppEmergency(emergencyContacts[0])}
                  className="w-full py-4 rounded-xl bg-[#16A34A] hover:bg-green-700 text-white font-extrabold text-sm transition-all flex items-center justify-center gap-2 shadow-md shadow-[#16A34A]/20 cursor-pointer active:scale-95"
                >
                  <Phone className="w-4 h-4" />
                  <span>Kirim Pesan Darurat WhatsApp</span>
                </button>
              </div>
            </div>

            {/* Simple Mode AI Chat Assistant Card (Minimized / Expandable to Fullscreen) */}
            {renderMinimizedChatCard('mb-4')}

            {/* Footer Info & Switch to Technical Mode */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#475569] px-1 pt-2">
              <span>
                Terakhir diperbarui: {new Date(lastUpdateTime).toLocaleTimeString('id-ID')}
              </span>
              <button
                type="button"
                onClick={toggleSimpleMode}
                className="text-[#0284C7] font-bold hover:underline cursor-pointer text-left sm:text-right"
              >
                Beralih ke Mode Detail Teknis -&gt;
              </button>
            </div>
          </div>
        ) : (
          /* ============================================================================
             DETAILED TECHNICAL MODE VIEW (FOLLOWING TESTING-SITE DASHBOARD SCREENSHOT)
             ============================================================================ */
          <div className="space-y-4 sm:space-y-6">
            {/* ROW 1: Primary Telemetry Card (2 Cols) + AI Advice & Hardware Status (1 Col) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
              {/* Primary Gas Telemetry Widget (2 Cols) */}
              <div className="lg:col-span-2 bg-white p-4 sm:p-8 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-md relative overflow-hidden flex flex-col justify-between">
                <div>
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 mb-5 sm:mb-6">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/20 flex items-center justify-center font-bold shrink-0">
                        <Wind className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2
                            className="text-base sm:text-lg font-bold text-[#0F172A] tracking-wider uppercase truncate"
                            style={{ fontFamily: 'var(--font-display)' }}
                          >
                            Kondisi Kualitas Udara
                          </h2>
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isDeviceOffline
                                ? 'bg-slate-100 text-slate-500 border-slate-200'
                                : 'bg-[#F0FDF4] text-[#15803D] border-[#86EFAC]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isDeviceOffline
                                  ? 'bg-slate-400'
                                  : 'bg-[#16A34A] animate-pulse'
                              }`}
                            />
                            {isDeviceOffline
                              ? 'OFFLINE'
                              : realtimeConnected
                              ? 'LIVE REALTIME'
                              : 'MENYAMBUNG...'}
                          </span>
                        </div>
                        <p className="text-xs text-[#475569] truncate flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                          <span>Lokasi: {roomName}</span>
                          {!isDeviceOffline && realtimeConnected && (
                            <span className="text-[11px] font-mono text-[#0284C7] font-semibold">
                              • Update{' '}
                              {new Date(lastUpdateTime).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit'
                              })}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div
                      className={`px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold border shrink-0 ${
                        isDeviceOffline
                          ? 'bg-[#FEF2F2] text-[#DC2626] border-[#DC2626]/30'
                          : isAlert
                          ? 'bg-[#FEE2E2] text-[#DC2626] border-[#DC2626]/40 animate-pulse'
                          : isWarning
                          ? 'bg-[#FFEDD5] text-[#EA580C] border-[#EA580C]/30'
                          : 'bg-[#DCFCE7] text-[#16A34A] border-[#16A34A]/30'
                      }`}
                    >
                      {isDeviceOffline
                        ? 'Alat Offline'
                        : isAlert
                        ? 'Bahaya Kebocoran!'
                        : isWarning
                        ? 'Waspada Ventilasi'
                        : 'Aman & Stabil'}
                    </div>
                  </div>

                  {/* Dual Real-Time Sensor Readouts: MQ-135 (Kualitas Udara) & MQ-4 (Kandungan Gas LPG pada Ruangan) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-5 mb-4 sm:mb-5">
                    {/* Sensor 1: MQ-135 — Kualitas Udara */}
                    {(() => {
                      const mq135Val = carbonLevel !== null ? carbonLevel : 0;
                      const mq135Danger = !isDeviceOffline && mq135Val > 1200;
                      const mq135Warn = !isDeviceOffline && mq135Val >= 700 && mq135Val <= 1200;
                      const mq135Color = isDeviceOffline
                        ? '#94A3B8'
                        : mq135Danger
                        ? '#DC2626'
                        : mq135Warn
                        ? '#EA580C'
                        : '#16A34A';
                      return (
                        <div className="flex flex-col items-center justify-between p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-[#F9FAFB] border border-slate-200 text-center relative">
                          <div className="w-full flex items-center justify-between gap-2 mb-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/25 text-[10px] font-mono font-extrabold">
                              MQ-135
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                                isDeviceOffline ? 'text-slate-400' : 'text-[#16A34A]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isDeviceOffline ? 'bg-slate-400' : 'bg-[#16A34A] animate-pulse'
                                }`}
                              />
                              {isDeviceOffline ? 'Offline' : 'Realtime'}
                            </span>
                          </div>
                          <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] tracking-wide">
                            Kualitas Udara
                          </span>
                          <motion.div
                            key={`mq135-${livePulseTick}-${mq135Val}`}
                            initial={{ scale: 1.04 }}
                            animate={{ scale: 1 }}
                            transition={{ duration: 0.2 }}
                            className="text-5xl sm:text-6xl tracking-wider my-2 font-bold leading-none"
                            style={{ fontFamily: 'var(--font-display)', color: mq135Color }}
                          >
                            {carbonLevel !== null ? mq135Val : '--'}
                          </motion.div>
                          <span className="text-[11px] font-mono text-[#475569] uppercase tracking-wider">
                            PPM • {isDeviceOffline ? 'Mati' : carbonLevel === null ? 'Menunggu Data' : mq135Danger ? 'Bahaya' : mq135Warn ? 'Waspada' : 'Aman'}
                          </span>
                          <div className="w-full mt-3.5">
                            <div className="flex justify-between text-[9px] text-[#475569] mb-1 font-mono font-semibold">
                              <span className="text-[#16A34A]">&lt;700</span>
                              <span className="text-[#EA580C]">700–1200</span>
                              <span className="text-[#DC2626]">&gt;1200</span>
                            </div>
                            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden flex">
                              <div className="h-full bg-[#16A34A] w-[40%]" />
                              <div className="h-full bg-[#EA580C] w-[25%]" />
                              <div className="h-full bg-[#DC2626] w-[35%]" />
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Sensor 2: MQ-4 — Kandungan Gas LPG pada Ruangan */}
                    {(() => {
                      const mq4Val = lpgLevel !== null ? lpgLevel : 0;
                      const mq4Danger = !isDeviceOffline && mq4Val > 1200;
                      const mq4Warn = !isDeviceOffline && mq4Val >= 700 && mq4Val <= 1200;
                      const mq4Color = isDeviceOffline
                        ? '#94A3B8'
                        : mq4Danger
                        ? '#DC2626'
                        : mq4Warn
                        ? '#EA580C'
                        : '#16A34A';
                      return (
                        <div className="flex flex-col items-center justify-between p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-[#F9FAFB] border border-slate-200 text-center relative">
                          <div className="w-full flex items-center justify-between gap-2 mb-2">
                            <span className="px-2 py-0.5 rounded-md bg-[#FFF7ED] text-[#EA580C] border border-[#FDBA74] text-[10px] font-mono font-extrabold">
                              MQ-4
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                                isDeviceOffline ? 'text-slate-400' : 'text-[#16A34A]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isDeviceOffline ? 'bg-slate-400' : 'bg-[#16A34A] animate-pulse'
                                }`}
                              />
                              {isDeviceOffline ? 'Offline' : 'Realtime'}
                            </span>
                          </div>
                          <span className="text-xs sm:text-sm font-extrabold text-[#0F172A] tracking-wide">
                            Kandungan Gas LPG pada Ruangan
                          </span>
                          <motion.div
                            key={`mq4-${livePulseTick}-${mq4Val}`}
                            initial={{ scale: 1.04 }}
                            animate={{ scale: 1 }}
                            transition={{ duration: 0.2 }}
                            className="text-5xl sm:text-6xl tracking-wider my-2 font-bold leading-none"
                            style={{ fontFamily: 'var(--font-display)', color: mq4Color }}
                          >
                            {lpgLevel !== null ? mq4Val : '--'}
                          </motion.div>
                          <span className="text-[11px] font-mono text-[#475569] uppercase tracking-wider">
                            PPM • {isDeviceOffline ? 'Mati' : lpgLevel === null ? 'Menunggu Data' : mq4Danger ? 'Bahaya LPG' : mq4Warn ? 'Waspada LPG' : 'Aman'}
                          </span>
                          <div className="w-full mt-3.5">
                            <div className="flex justify-between text-[9px] text-[#475569] mb-1 font-mono font-semibold">
                              <span className="text-[#16A34A]">&lt;700</span>
                              <span className="text-[#EA580C]">700–1200</span>
                              <span className="text-[#DC2626]">&gt;1200</span>
                            </div>
                            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden flex">
                              <div className="h-full bg-[#16A34A] w-[40%]" />
                              <div className="h-full bg-[#EA580C] w-[25%]" />
                              <div className="h-full bg-[#DC2626] w-[35%]" />
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* 4-Column Compact Parameter Row (Status Alat, Status Udara, Batas Waspada, Batas Bahaya) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 mb-5">
                    <div className="p-3 sm:p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200">
                      <div className="flex items-center justify-between gap-1 text-[#475569] text-[11px] mb-1">
                        <span className="truncate">Status Alat</span>
                        <span
                          className={`text-[10px] font-bold shrink-0 ${
                            isDeviceOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                          }`}
                        >
                          KONEKSI
                        </span>
                      </div>
                      <div
                        className={`text-lg sm:text-xl font-bold font-mono ${
                          isDeviceOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                        }`}
                      >
                        {isDeviceOffline ? 'Offline' : 'Online'}
                      </div>
                      <span className="text-[10px] text-[#475569] block leading-tight mt-0.5">
                        {isDeviceOffline ? 'Terputus dari WiFi' : 'Terhubung aktif'}
                      </span>
                    </div>

                    <div className="p-3 sm:p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200">
                      <div className="flex items-center justify-between gap-1 text-[#475569] text-[11px] mb-1">
                        <span className="truncate">Status Udara</span>
                        <span className="text-[#0284C7] text-[10px] font-bold shrink-0">LEVEL</span>
                      </div>
                      <div
                        className={`text-lg sm:text-xl font-bold font-mono ${
                          isDeviceOffline
                            ? 'text-[#475569]'
                            : isAlert
                            ? 'text-[#DC2626]'
                            : isWarning
                            ? 'text-[#EA580C]'
                            : 'text-[#16A34A]'
                        }`}
                      >
                        {isDeviceOffline
                          ? 'Mati'
                          : isAlert
                          ? 'Bahaya'
                          : isWarning
                          ? 'Waspada'
                          : 'Aman'}
                      </div>
                      <span className="text-[10px] text-[#475569] block leading-tight mt-0.5">
                        Sensor MQ-135 &amp; MQ-4
                      </span>
                    </div>

                    <div className="p-3 sm:p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200">
                      <div className="flex items-center justify-between gap-1 text-[#475569] text-[11px] mb-1">
                        <span className="truncate">Batas Waspada</span>
                        <span className="text-[#EA580C] text-[10px] font-bold shrink-0">WARN</span>
                      </div>
                      <div className="text-lg sm:text-xl font-bold text-[#0F172A] font-mono">700</div>
                      <span className="text-[10px] text-[#475569] block leading-tight mt-0.5">PPM (Buka ventilasi)</span>
                    </div>

                    <div className="p-3 sm:p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200">
                      <div className="flex items-center justify-between gap-1 text-[#475569] text-[11px] mb-1">
                        <span className="truncate">Batas Bahaya</span>
                        <span className="text-[#DC2626] text-[10px] font-bold shrink-0">LIMIT</span>
                      </div>
                      <div className="text-lg sm:text-xl font-bold text-[#0F172A] font-mono">1200</div>
                      <span className="text-[10px] text-[#475569] block leading-tight mt-0.5">PPM (Batas evakuasi)</span>
                    </div>
                  </div>
                </div>

                {/* Bottom Action & Info Bar */}
                <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[#475569] font-semibold">Indikator Ambang Gas:</span>
                    <span className="px-3 py-1 rounded-lg bg-[#F0FDF4] text-[#16A34A] border border-[#16A34A]/30 font-bold">
                      Aman (&lt;700)
                    </span>
                    <span className="px-3 py-1 rounded-lg bg-[#FFF7ED] text-[#EA580C] border border-[#EA580C]/30 font-bold">
                      Waspada (700–1200)
                    </span>
                    <span className="px-3 py-1 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#DC2626]/30 font-bold">
                      Bahaya (&gt;1200)
                    </span>
                  </div>

                  {isDeviceOffline && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowWifiModal(true)}
                        className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white hover:bg-[#0369A1] font-bold transition cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Wifi className="w-3.5 h-3.5" />
                        <span>Reset &amp; Setup WiFi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowReactivationPopup(true)}
                        className="px-3 py-1.5 rounded-lg bg-[#E0F2FE] text-[#0284C7] border border-[#0284C7]/30 hover:bg-[#BAE6FD] font-bold transition cursor-pointer"
                      >
                        Panduan Reaktivasi WiFi
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column of Row 1: Petunjuk Keselamatan Udara & Status Alat Pendeteksi */}
              <div className="space-y-4 sm:space-y-6 flex flex-col justify-between">
                {/* Petunjuk Keselamatan Udara Box (Real AI Analysis) */}
                <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-md flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center justify-between pb-3 border-b border-slate-200 mb-4 gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            aiLiveStatus === 'error' ? 'bg-[#EA580C]' : 'bg-[#0284C7] animate-pulse'
                          }`}
                        />
                        <h3 className="text-xs font-bold text-[#0284C7] uppercase tracking-wider">
                          Petunjuk Keselamatan Udara
                        </h3>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                            aiLiveStatus === 'deepseek'
                              ? 'bg-[#DCFCE7] text-[#16A34A] border-[#16A34A]/30'
                              : aiLiveStatus === 'error'
                              ? 'bg-[#FFF7ED] text-[#EA580C] border-[#EA580C]/30'
                              : 'bg-[#E0F2FE] text-[#0284C7] border-[#0284C7]/20'
                          }`}
                        >
                          {aiLiveLoading
                            ? 'Menganalisis...'
                            : aiLiveStatus === 'deepseek'
                            ? 'DeepSeek AI'
                            : aiLiveStatus === 'error'
                            ? 'Fallback'
                            : 'Otomatis'}
                        </span>
                        <button
                          type="button"
                          onClick={() => fetchLiveAiAnalysis(carbonLevel, isDeviceOffline, aiPersonality)}
                          disabled={aiLiveLoading}
                          className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#F9FAFB] hover:bg-[#E0F2FE] text-[#0284C7] border border-slate-200 cursor-pointer disabled:opacity-50"
                          title="Minta analisis terbaru dari DeepSeek AI"
                        >
                          Analisis Ulang
                        </button>
                      </div>
                    </div>

                    <h4 className="text-base font-bold text-[#0F172A] mb-2">
                      {isDeviceOffline
                        ? 'Alat Pemantau Sedang Offline'
                        : isAlert
                        ? 'BAHAYA: Indikasi Kebocoran Gas!'
                        : isWarning
                        ? 'Waspada: Perlu Ventilasi Tambahan'
                        : 'Kualitas Udara Bersih & Aman'}
                    </h4>

                    {aiLiveLoading ? (
                      <div className="py-3 flex items-center gap-2 text-xs text-[#0284C7] font-semibold">
                        <Brain className="w-4 h-4 animate-spin shrink-0" />
                        <span>Menghubungi DeepSeek AI untuk menganalisis ruangan {roomName}...</span>
                      </div>
                    ) : (
                      <div className="space-y-2 mb-4">
                        <p
                          className="text-xs text-[#475569] leading-relaxed"
                          dangerouslySetInnerHTML={{
                            __html: (
                              aiLiveAnalysis ||
                              generateSimpleAdvice(aiPersonality, carbonLevel, isDeviceOffline)
                            ).replace(/\*\*(.*?)\*\*/g, '<strong class="text-[#0F172A]">$1</strong>')
                          }}
                        />
                        {aiLiveStatus === 'error' && aiLiveError && (
                          <p className="text-[10px] text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-2.5 py-1.5 font-medium">
                            Info AI: {aiLiveError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-xs">
                    <span className="text-[#475569] font-medium truncate max-w-[180px]">
                      Lokasi: {roomName}
                    </span>
                    <Link
                      to={deviceId ? `/settings?deviceId=${encodeURIComponent(deviceId)}` : '/settings'}
                      className="text-[#0284C7] font-bold hover:underline shrink-0"
                    >
                      Ubah Pengaturan &rarr;
                    </Link>
                  </div>
                </div>

                {/* Status Alat Pendeteksi Card */}
                <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569] mb-4 flex items-center gap-2">
                    <SettingsIcon className="w-4 h-4 text-[#0284C7]" />
                    <span>Status Alat Pendeteksi</span>
                  </h3>

                  <div className="space-y-2.5 text-xs">
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#475569]">ID Perangkat:</span>
                      <span className="font-mono font-semibold text-[#0F172A]">{deviceId}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#475569]">Status Online:</span>
                      <span
                        className={`font-bold ${
                          isDeviceOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                        }`}
                      >
                        {isDeviceOffline ? 'Terputus (Offline)' : 'Aktif & Stabil (Online)'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#475569]">Batas Bahaya Gas:</span>
                      <span className="text-[#DC2626] font-mono font-bold text-[11px]">
                        &gt; 1200 PPM
                      </span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-[#475569]">Koneksi Data:</span>
                      <span className="font-mono font-bold text-[#0284C7]">
                        {isDeviceOffline ? 'Menunggu Sinyal' : 'Firebase Real-time'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* ROW 2: Historical PPM Line Chart (2 Cols) + Interactive AI Chat Assistant (1 Col) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
              {/* Historical PPM Line Chart (2 Cols) */}
              <div className="lg:col-span-2 bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-md flex flex-col justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 mb-4">
                    <div>
                      <h3
                        className="text-base font-bold text-[#0F172A] tracking-wider uppercase"
                        style={{ fontFamily: 'var(--font-display)' }}
                      >
                        Grafik Tren Konsentrasi Gas Historis
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <p className="text-xs text-[#475569]">
                          Analisis fluktuasi PPM terhadap waktu
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            !isDeviceOffline && isAlert
                              ? 'bg-[#FEE2E2] border-[#FCA5A5] text-[#DC2626] animate-pulse'
                              : 'bg-[#F0F9FF] border-[#BAE6FD] text-[#0284C7]'
                          }`}
                          title="Telemetri Firebase masuk secara real-time tanpa ditahan; tampilan grafik & catatan dibatasi 30 menit saat normal dan 5 detik saat bahaya (>1200 PPM)"
                        >
                          <ClockIcon className="w-3 h-3" />
                          {!isDeviceOffline && isAlert
                            ? 'Tampil Bahaya: 5 dtk/data'
                            : 'Tampil Normal: 30 mnt/data'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex flex-wrap rounded-xl bg-[#F9FAFB] border border-slate-200 p-1 text-xs gap-0.5">
                        {[
                          { key: 'live', label: 'Live' },
                          { key: '60', label: '1 Jam' },
                          { key: 'today', label: '24 Jam / Tanggal' },
                          { key: 'custom', label: 'Kustom' }
                        ].map(tab => (
                          <button
                            type="button"
                            key={tab.key}
                            onClick={() => setFilterOption(tab.key)}
                            className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                              filterOption === tab.key
                                ? 'bg-[#0284C7] text-white font-bold'
                                : 'text-[#475569] hover:text-[#0284C7] font-medium'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      {/* Points Limit Selector */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setIsPointsDropdownOpen(!isPointsDropdownOpen)}
                          className="px-2.5 py-1.5 rounded-xl bg-[#F9FAFB] border border-slate-200 text-xs font-bold text-[#0284C7] flex items-center gap-1 cursor-pointer"
                          title="Jumlah titik sampel grafik"
                        >
                          <span>{dataPointsLimit} Titik</span>
                          <ChevronDown className="w-3 h-3" />
                        </button>
                        <AnimatePresence>
                          {isPointsDropdownOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: -6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -6 }}
                              className="absolute right-0 mt-1 w-32 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden"
                            >
                              {[5, 10, 20, 50, 100].map(p => (
                                <button
                                  type="button"
                                  key={p}
                                  onClick={() => {
                                    setDataPointsLimit(p);
                                    setIsPointsDropdownOpen(false);
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F0F9FF] hover:text-[#0284C7] border-b border-slate-100 last:border-0 cursor-pointer"
                                >
                                  {p} Titik Data
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <button
                        type="button"
                        onClick={() => setIsFullscreen(true)}
                        className="p-1.5 rounded-xl bg-[#F9FAFB] border border-slate-200 text-[#475569] hover:text-[#0284C7] transition cursor-pointer"
                        title="Lihat Grafik Fullscreen"
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Optional Color-Coded Calendar DatePicker or Custom Range Sub-bar */}
                  {filterOption === 'today' && (() => {
                    const monthNames = [
                      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
                      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
                    ];
                    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
                    const selectedSummary = dateHistorySummary[selectedDate];
                    const selParts = selectedDate.split('-');
                    const selLabel =
                      selParts.length === 3
                        ? `${Number(selParts[2])} ${monthNames[Number(selParts[1]) - 1]?.slice(0, 3) || ''} ${selParts[0]}`
                        : selectedDate;

                    const firstDayOfMonth = new Date(calendarMonth.year, calendarMonth.month, 1).getDay();
                    const daysInMonth = new Date(calendarMonth.year, calendarMonth.month + 1, 0).getDate();

                    const goPrevMonth = () => {
                      setCalendarMonth(prev =>
                        prev.month === 0
                          ? { year: prev.year - 1, month: 11 }
                          : { year: prev.year, month: prev.month - 1 }
                      );
                    };
                    const goNextMonth = () => {
                      setCalendarMonth(prev =>
                        prev.month === 11
                          ? { year: prev.year + 1, month: 0 }
                          : { year: prev.year, month: prev.month + 1 }
                      );
                    };
                    const selectToday = () => {
                      const d = new Date();
                      const todayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                      setSelectedDate(todayKey);
                      setIsCalendarOpen(false);
                    };

                    return (
                      <div className="mb-4 px-2.5 sm:px-3 py-2 rounded-xl bg-[#F9FAFB] border border-slate-200 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={handlePrevDay}
                            className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-[#0F172A] rounded-lg font-bold border border-slate-200 cursor-pointer shrink-0"
                          >
                            &larr; <span className="hidden sm:inline">Kemarin</span>
                          </button>

                          {/* Color-Coded Calendar Trigger & Popover */}
                          <div className="relative flex-1 min-w-[160px] max-w-[240px]" ref={calendarPopoverRef}>
                            <button
                              type="button"
                              onClick={() => setIsCalendarOpen(prev => !prev)}
                              className="w-full px-3 py-1.5 bg-white hover:bg-[#F0F9FF] border border-slate-300 hover:border-[#0284C7] rounded-lg text-xs font-bold text-[#0F172A] flex items-center justify-between gap-2 cursor-pointer transition"
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Calendar className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                                <span className="truncate">{selLabel}</span>
                              </span>
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`w-2.5 h-2.5 rounded-full ${
                                    selectedSummary?.status === 'danger'
                                      ? 'bg-[#DC2626]'
                                      : selectedSummary?.status === 'safe'
                                      ? 'bg-[#16A34A]'
                                      : 'bg-slate-300'
                                  }`}
                                  title={
                                    selectedSummary?.status === 'danger'
                                      ? `Ada kondisi bahaya (${selectedSummary.count} data)`
                                      : selectedSummary?.status === 'safe'
                                      ? `Data aman (${selectedSummary.count} data)`
                                      : 'Tidak ada data / alat mati'
                                  }
                                />
                                <ChevronDown className="w-3.5 h-3.5 text-[#475569]" />
                              </span>
                            </button>

                            <AnimatePresence>
                              {isCalendarOpen && (
                                <motion.div
                                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                                  transition={{ duration: 0.15 }}
                                  className="absolute left-1/2 -translate-x-1/2 mt-2 w-[290px] sm:w-[310px] bg-white border border-slate-200 rounded-2xl shadow-2xl p-3.5 z-[60]"
                                >
                                  {/* Month Navigation */}
                                  <div className="flex items-center justify-between mb-3">
                                    <button
                                      type="button"
                                      onClick={goPrevMonth}
                                      className="p-1.5 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                                      aria-label="Bulan sebelumnya"
                                    >
                                      <ChevronLeft className="w-4 h-4" />
                                    </button>
                                    <span className="text-xs font-extrabold text-[#0F172A]">
                                      {monthNames[calendarMonth.month]} {calendarMonth.year}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={goNextMonth}
                                      className="p-1.5 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                                      aria-label="Bulan berikutnya"
                                    >
                                      <ChevronRight className="w-4 h-4" />
                                    </button>
                                  </div>

                                  {/* Weekday Headers */}
                                  <div className="grid grid-cols-7 gap-1 mb-1.5 text-center">
                                    {dayNames.map(dn => (
                                      <span key={dn} className="text-[10px] font-bold text-slate-400">
                                        {dn}
                                      </span>
                                    ))}
                                  </div>

                                  {/* Day Grid */}
                                  <div className="grid grid-cols-7 gap-1">
                                    {Array.from({ length: firstDayOfMonth }).map((_, idx) => (
                                      <span key={`empty-${idx}`} className="h-8" />
                                    ))}
                                    {Array.from({ length: daysInMonth }, (_, idx) => {
                                      const dayNum = idx + 1;
                                      const dateKey = `${calendarMonth.year}-${String(calendarMonth.month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                                      const info = dateHistorySummary[dateKey];
                                      const isSelected = selectedDate === dateKey;

                                      let cellStyle =
                                        'text-slate-400 bg-transparent hover:bg-slate-100 border border-transparent';
                                      if (info?.status === 'danger') {
                                        cellStyle =
                                          'bg-[#FEE2E2] text-[#DC2626] border border-[#FCA5A5] font-extrabold hover:bg-[#FECACA]';
                                      } else if (info?.status === 'safe') {
                                        cellStyle =
                                          'bg-[#DCFCE7] text-[#15803D] border border-[#86EFAC] font-extrabold hover:bg-[#BBF7D0]';
                                      }

                                      return (
                                        <button
                                          key={dateKey}
                                          type="button"
                                          onClick={() => {
                                            setSelectedDate(dateKey);
                                            setIsCalendarOpen(false);
                                          }}
                                          title={
                                            info?.status === 'danger'
                                              ? `${dateKey}: Bahaya terdeteksi (maks ${info.maxPpm} PPM, ${info.count} data)`
                                              : info?.status === 'safe'
                                              ? `${dateKey}: Aman (maks ${info.maxPpm} PPM, ${info.count} data)`
                                              : `${dateKey}: Tidak ada data (alat mati/offline)`
                                          }
                                          className={`h-8 rounded-lg text-[11px] flex flex-col items-center justify-center relative transition cursor-pointer ${cellStyle} ${
                                            isSelected ? 'ring-2 ring-[#0284C7] ring-offset-1' : ''
                                          }`}
                                        >
                                          <span className="leading-none">{dayNum}</span>
                                          {info && (
                                            <span
                                              className={`w-1 h-1 rounded-full mt-0.5 ${
                                                info.status === 'danger' ? 'bg-[#DC2626]' : 'bg-[#16A34A]'
                                              }`}
                                            />
                                          )}
                                        </button>
                                      );
                                    })}
                                  </div>

                                  {/* Calendar Legend & Today Shortcut */}
                                  <div className="mt-3 pt-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                    <div className="flex items-center gap-2.5 flex-wrap">
                                      <span className="inline-flex items-center gap-1 font-bold text-[#15803D]">
                                        <span className="w-2.5 h-2.5 rounded bg-[#DCFCE7] border border-[#86EFAC]" />
                                        Aman
                                      </span>
                                      <span className="inline-flex items-center gap-1 font-bold text-[#DC2626]">
                                        <span className="w-2.5 h-2.5 rounded bg-[#FEE2E2] border border-[#FCA5A5]" />
                                        Bahaya
                                      </span>
                                      <span className="inline-flex items-center gap-1 font-semibold text-slate-400">
                                        <span className="w-2.5 h-2.5 rounded bg-slate-100 border border-slate-300" />
                                        Mati
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={selectToday}
                                      className="text-[10px] font-extrabold text-[#0284C7] hover:underline cursor-pointer"
                                    >
                                      Hari Ini
                                    </button>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>

                          <button
                            type="button"
                            onClick={handleNextDay}
                            className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-[#0F172A] rounded-lg font-bold border border-slate-200 cursor-pointer shrink-0"
                          >
                            <span className="hidden sm:inline">Besok</span> &rarr;
                          </button>
                        </div>

                        {/* Compact Legend Strip under Date Bar */}
                        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] text-[#475569] pt-1 border-t border-slate-200/70">
                          <span className="inline-flex items-center gap-1 font-semibold text-[#15803D]">
                            <span className="w-2 h-2 rounded-full bg-[#16A34A]" /> Tanggal Hijau: Data Aman
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#DC2626]">
                            <span className="w-2 h-2 rounded-full bg-[#DC2626]" /> Tanggal Merah: Ada Bahaya (&gt;1200 PPM)
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <span className="w-2 h-2 rounded-full bg-slate-300" /> Polos: Alat Mati / Tanpa Data
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {filterOption === 'custom' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4 p-3 rounded-xl bg-[#F9FAFB] border border-slate-200 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#475569] w-12">Mulai:</span>
                        <input
                          type="datetime-local"
                          value={customStart}
                          onChange={(e) => setCustomStart(e.target.value)}
                          className="flex-1 bg-white border border-slate-300 px-2.5 py-1 rounded-lg text-xs font-semibold text-[#0F172A]"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#475569] w-12">Hingga:</span>
                        <input
                          type="datetime-local"
                          value={customEnd}
                          onChange={(e) => setCustomEnd(e.target.value)}
                          className="flex-1 bg-white border border-slate-300 px-2.5 py-1 rounded-lg text-xs font-semibold text-[#0F172A]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Legend Pill */}
                <div className="flex items-center justify-center gap-2 mb-2 text-xs text-[#475569] font-semibold">
                  <span className="inline-block w-6 h-2.5 rounded-sm bg-[#0284C7]/20 border-2 border-[#0284C7]" />
                  <span>Konsentrasi Gas MQ-135 (PPM)</span>
                </div>

                {/* Chart Container */}
                <div className="h-64 sm:h-72 w-full relative">
                  {!hasChartData ? (
                    <div className="w-full h-full flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-2xl bg-[#F9FAFB]">
                      <Wind className="w-9 h-9 text-slate-400 mb-2" />
                      <p className="text-xs font-bold text-[#0F172A]">Belum Ada Riwayat Data</p>
                      <p className="text-[11px] text-[#475569] mt-1 text-center px-4">
                        {filterOption === 'today'
                          ? (() => {
                              const parts = selectedDate.split('-');
                              const d = new Date(
                                Number(parts[0]),
                                Number(parts[1]) - 1,
                                Number(parts[2])
                              );
                              return `Belum ada pencatatan data pada ${d.toLocaleDateString('id-ID', {
                                day: 'numeric',
                                month: 'long',
                                year: 'numeric'
                              })}`;
                            })()
                          : 'Coba pilih rentang waktu atau tanggal lainnya'}
                      </p>
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={processedChartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis
                          dataKey="timeFormatted"
                          stroke="#475569"
                          fontSize={10}
                          axisLine={false}
                          tickLine={false}
                          tickMargin={10}
                        />
                        <YAxis
                          stroke="#475569"
                          fontSize={10}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #CBD5E1',
                            borderRadius: '12px',
                            color: '#0F172A',
                            boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.1)'
                          }}
                          itemStyle={{ color: '#0284C7', fontWeight: 'bold' }}
                        />
                        <Line
                          type="monotone"
                          dataKey="value"
                          name="Kadar Gas (PPM)"
                          connectNulls={true}
                          isAnimationActive={false}
                          stroke="#0284C7"
                          strokeWidth={2.5}
                          dot={{ r: 3, fill: '#0284C7', strokeWidth: 0 }}
                          activeDot={{ r: 6, stroke: '#FFFFFF', strokeWidth: 2, fill: '#0284C7' }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              {/* Interactive AI Chat Assistant (1 Col — Minimized / Expandable to Fullscreen) */}
              {renderMinimizedChatCard()}
            </div>

            {/* ROW 3: Data Logs & Report Export Section (Full Width) */}
            <div className="bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-md">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-slate-200 mb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <button
                      type="button"
                      onClick={() => setActiveLogTab('sensor')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        activeLogTab === 'sensor'
                          ? 'bg-[#0284C7] text-white'
                          : 'bg-[#F9FAFB] text-[#475569] border border-slate-200 hover:text-[#0284C7]'
                      }`}
                    >
                      Catatan Rutin Udara
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveLogTab('alert')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                        activeLogTab === 'alert'
                          ? 'bg-[#0284C7] text-white font-bold'
                          : 'bg-[#F9FAFB] text-[#475569] border border-slate-200 hover:text-[#0284C7]'
                      }`}
                    >
                      <span>Kejadian Bahaya</span>
                      <span className="px-1.5 py-0.2 rounded-full bg-[#DC2626] text-white text-[10px] font-bold">
                        {displayedHistory.filter(i => i.value > 1200).length}
                      </span>
                    </button>
                  </div>
                  <p className="text-xs text-[#475569]">
                    Riwayat pencatatan kadar udara untuk keamanan ruangan ({roomName}) &bull;{' '}
                    <span className="font-semibold text-[#0284C7]">
                      Aman: tiap 30 menit &bull; Bahaya: tiap 5 detik
                    </span>
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={exportToExcel}
                    className="px-3 sm:px-3.5 py-2.5 sm:py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F0F9FF] text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Table className="w-4 h-4 text-[#16A34A] shrink-0" />
                    <span className="truncate">Ekspor CSV</span>
                  </button>

                  <button
                    type="button"
                    onClick={exportToPDF}
                    className="px-3 sm:px-3.5 py-2.5 sm:py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md shadow-[#0284C7]/20 cursor-pointer transition"
                  >
                    <Download className="w-4 h-4 text-white shrink-0" />
                    <span className="truncate">Laporan PDF</span>
                  </button>
                </div>
              </div>

              {/* Table Content */}
              {(() => {
                const rowsToShow =
                  activeLogTab === 'alert'
                    ? displayedHistory.filter(i => i.value > 1200)
                    : displayedHistory;

                if (rowsToShow.length === 0) {
                  return (
                    <div className="py-10 text-center flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-2xl bg-[#F9FAFB]">
                      <Info className="w-6 h-6 text-slate-400 mb-2" />
                      <p className="text-xs font-bold text-[#0F172A]">
                        {activeLogTab === 'alert'
                          ? 'Tidak Ada Kejadian Bahaya (> 1200 PPM) Tercatat'
                          : 'Belum Ada Catatan Pembacaan pada Rentang Ini'}
                      </p>
                      <p className="text-[11px] text-[#475569] mt-0.5">
                        Data pembacaan dari sensor {deviceId} akan otomatis tercatat di tabel ini.
                      </p>
                    </div>
                  );
                }

                return (
                  <>
                    {/* Mobile Card List (No horizontal scroll on phones) */}
                    <div className="md:hidden space-y-2.5">
                      {rowsToShow.slice(0, 15).map((item, idx) => {
                        const tsNum = parseInt(item.timestamp);
                        const d = new Date(tsNum);
                        const formattedDate = d.toLocaleDateString('id-ID', {
                          day: 'numeric',
                          month: 'short'
                        });
                        const formattedTime = d.toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit'
                        });
                        const isItemDanger = item.value > 1200;
                        const isItemWarn = item.value >= 700 && item.value <= 1200;

                        return (
                          <div
                            key={idx}
                            className="p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] text-[#475569] font-semibold">
                                {formattedDate} • {formattedTime}
                              </span>
                              {isItemDanger ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FEE2E2] text-[#DC2626] border border-[#DC2626]/40">
                                  Bahaya
                                </span>
                              ) : isItemWarn ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#EA580C]/30">
                                  Waspada
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#DCFCE7] text-[#16A34A] border border-[#16A34A]/30">
                                  Aman
                                </span>
                              )}
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              {item.mq135 !== undefined && item.mq135 !== null ||
                              (item.mq4 !== undefined && item.mq4 !== null) ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold font-mono border ${
                                      (item.mq135 ?? 0) > 1200
                                        ? 'bg-[#FEE2E2] text-[#DC2626] border-[#DC2626]/30'
                                        : (item.mq135 ?? 0) >= 700
                                        ? 'bg-[#FFEDD5] text-[#EA580C] border-[#EA580C]/30'
                                        : 'bg-[#F0F9FF] text-[#0284C7] border-[#BAE6FD]'
                                    }`}
                                  >
                                    <span className="text-[10px] font-sans opacity-80">MQ-135:</span>
                                    {item.mq135 !== undefined && item.mq135 !== null ? `${item.mq135} PPM` : '--'}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold font-mono border ${
                                      (item.mq4 ?? 0) > 1200
                                        ? 'bg-[#FEE2E2] text-[#DC2626] border-[#DC2626]/30'
                                        : (item.mq4 ?? 0) >= 700
                                        ? 'bg-[#FFEDD5] text-[#EA580C] border-[#EA580C]/30'
                                        : 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]'
                                    }`}
                                  >
                                    <span className="text-[10px] font-sans opacity-80">MQ-4:</span>
                                    {item.mq4 !== undefined && item.mq4 !== null ? `${item.mq4} PPM` : '--'}
                                  </span>
                                </div>
                              ) : (
                                <span
                                  className={`text-lg font-extrabold font-mono ${
                                    isItemDanger
                                      ? 'text-[#DC2626]'
                                      : isItemWarn
                                      ? 'text-[#EA580C]'
                                      : 'text-[#16A34A]'
                                  }`}
                                >
                                  {item.value} PPM
                                </span>
                              )}
                              <span className="text-[11px] text-[#475569] shrink-0">
                                Batas: <strong className="font-mono">1200</strong> •{' '}
                                <span
                                  className={`font-bold ${
                                    isDeviceOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                  }`}
                                >
                                  {isDeviceOffline ? 'Offline' : 'Online'}
                                </span>
                              </span>
                            </div>
                            <p className="text-[11px] text-[#475569] leading-snug pt-1 border-t border-slate-200/70">
                              {isItemDanger
                                ? 'Peringatan kebocoran gas - buka ventilasi & evakuasi!'
                                : isItemWarn
                                ? 'Buka ventilasi atau jendela segera'
                                : 'Kondisi udara normal'}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-[#475569] uppercase tracking-wider font-bold">
                          <th className="py-3 px-4">Waktu Perekaman</th>
                          <th className="py-3 px-4">PPM Terbaca</th>
                          <th className="py-3 px-4">Batas Bahaya</th>
                          <th className="py-3 px-4">Status Alat</th>
                          <th className="py-3 px-4">Status Udara</th>
                          <th className="py-3 px-4">Keterangan AI</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-[#0F172A]">
                        {rowsToShow.slice(0, 15).map((item, idx) => {
                          const tsNum = parseInt(item.timestamp);
                          const d = new Date(tsNum);
                          const formattedDate = d.toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short'
                          });
                          const formattedTime = d.toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit'
                          });
                          const isItemDanger = item.value > 1200;
                          const isItemWarn = item.value >= 700 && item.value <= 1200;

                          return (
                            <tr key={idx} className="hover:bg-[#F0F9FF] transition">
                              <td className="py-3 px-4 font-mono text-[11px] text-[#475569]">
                                {formattedDate} {formattedTime}
                              </td>
                              <td className="py-3 px-4">
                                {(item.mq135 !== undefined && item.mq135 !== null) ||
                                (item.mq4 !== undefined && item.mq4 !== null) ? (
                                  <div className="flex flex-col gap-1">
                                    <div className="flex items-center gap-1.5 text-[11px]">
                                      <span className="px-1.5 py-0.5 rounded bg-[#E0F2FE] text-[#0369A1] font-bold text-[10px]">
                                        MQ-135
                                      </span>
                                      <span
                                        className={`font-bold font-mono ${
                                          (item.mq135 ?? 0) > 1200
                                            ? 'text-[#DC2626]'
                                            : (item.mq135 ?? 0) >= 700
                                            ? 'text-[#EA580C]'
                                            : 'text-[#16A34A]'
                                        }`}
                                      >
                                        {item.mq135 !== undefined && item.mq135 !== null
                                          ? `${item.mq135} PPM`
                                          : '--'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 text-[11px]">
                                      <span className="px-1.5 py-0.5 rounded bg-[#FFEDD5] text-[#C2410C] font-bold text-[10px]">
                                        MQ-4
                                      </span>
                                      <span
                                        className={`font-bold font-mono ${
                                          (item.mq4 ?? 0) > 1200
                                            ? 'text-[#DC2626]'
                                            : (item.mq4 ?? 0) >= 700
                                            ? 'text-[#EA580C]'
                                            : 'text-[#16A34A]'
                                        }`}
                                      >
                                        {item.mq4 !== undefined && item.mq4 !== null
                                          ? `${item.mq4} PPM`
                                          : '--'}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <span
                                    className={`font-bold font-mono ${
                                      isItemDanger
                                        ? 'text-[#DC2626]'
                                        : isItemWarn
                                        ? 'text-[#EA580C]'
                                        : 'text-[#16A34A]'
                                    }`}
                                  >
                                    {item.value} PPM
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono text-[#475569]">1200 PPM</td>
                              <td className="py-3 px-4">
                                <span
                                  className={`font-semibold ${
                                    isDeviceOffline ? 'text-[#DC2626]' : 'text-[#16A34A]'
                                  }`}
                                >
                                  {isDeviceOffline ? 'Offline' : 'Online'}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                {isItemDanger ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#FEE2E2] text-[#DC2626] border border-[#DC2626]/40">
                                    Bahaya
                                  </span>
                                ) : isItemWarn ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#FFEDD5] text-[#EA580C] border border-[#EA580C]/30">
                                    Waspada
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-[#DCFCE7] text-[#16A34A] border border-[#16A34A]/30">
                                    Aman
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-[#475569] text-[11px]">
                                {isItemDanger
                                  ? 'Peringatan kebocoran gas - buka ventilasi & evakuasi!'
                                  : isItemWarn
                                  ? 'Buka ventilasi atau jendela segera'
                                  : 'Kondisi udara normal'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}
      </main>

      {/* ============================================================================
         FULLSCREEN GEMINI-STYLE AI CHATBOT MODAL (SIDEBAR HISTORY + CENTERED NEW CHAT)
         ============================================================================ */}
      <AnimatePresence>
        {isChatFullscreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[1500] bg-[#F0F9FF] text-[#0F172A] flex overflow-hidden font-sans"
          >
            {/* Mobile Backdrop when Sidebar Open */}
            {isChatSidebarOpen && (
              <div
                onClick={() => setIsChatSidebarOpen(false)}
                className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-20 md:hidden"
              />
            )}

            {/* LEFT SIDEBAR: New Chat, Room Context, & Chat History List */}
            <aside
              className={`${
                isChatSidebarOpen
                  ? 'translate-x-0 w-72 sm:w-80'
                  : '-translate-x-full w-0 md:w-0 overflow-hidden'
              } fixed md:relative inset-y-0 left-0 z-30 bg-white border-r border-slate-200 flex flex-col justify-between transition-all duration-300 shadow-xl md:shadow-none shrink-0`}
            >
              <div className="p-4 flex flex-col h-full min-h-0">
                {/* Sidebar Header: Brand & Collapse Button */}
                <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-white shadow-md"
                      style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
                    >
                      <Sparkles className="w-4 h-4" />
                    </span>
                    <div>
                      <span className="font-black text-sm tracking-tight text-[#0F172A] block leading-none">
                        CarbonSense AI
                      </span>
                      <span className="text-[10px] font-mono text-[#0284C7] font-bold uppercase tracking-wider">
                        Asisten Keselamatan
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsChatSidebarOpen(false)}
                    className="p-1.5 rounded-xl hover:bg-slate-100 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    title="Sembunyikan Sidebar"
                  >
                    <X className="w-4 h-4 md:hidden" />
                    <Menu className="w-4 h-4 hidden md:block" />
                  </button>
                </div>

                {/* + New Chat Button (Gemini Style) */}
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => {
                      handleNewChatSession();
                      if (window.innerWidth < 768) setIsChatSidebarOpen(false);
                    }}
                    className="w-full py-3 px-4 rounded-2xl bg-[#F0F9FF] hover:bg-[#E0F2FE] border border-[#BAE6FD] text-[#0284C7] font-extrabold text-xs flex items-center gap-2.5 transition-all cursor-pointer shadow-xs"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>Chat Baru</span>
                  </button>
                </div>

                {/* Active Room & Sensor Context Section */}
                <div className="mt-4 p-3 rounded-2xl bg-[#F9FAFB] border border-slate-200 space-y-1.5 text-xs">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#475569] font-bold">
                    Konteks Ruangan Aktif
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Lokasi:</span>
                    <strong className="text-[#0F172A] truncate max-w-[140px]">{roomName}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Kode Alat:</span>
                    <span className="font-mono font-bold text-[#0284C7]">{deviceId}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">Kadar Gas:</span>
                    <span
                      className={`font-mono font-extrabold ${
                        isDeviceOffline
                          ? 'text-slate-400'
                          : isAlert
                          ? 'text-[#DC2626]'
                          : isWarning
                          ? 'text-[#EA580C]'
                          : 'text-[#16A34A]'
                      }`}
                    >
                      {isDeviceOffline ? 'Offline' : `${carbonLevel ?? 0} PPM`}
                    </span>
                  </div>
                </div>

                {/* Chat History Section in Sidebar */}
                <div className="mt-5 flex-1 flex flex-col min-h-0">
                  <div className="flex items-center justify-between mb-2 px-1">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#475569] flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Riwayat Chat</span>
                    </span>
                    {chatSessions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllChatHistory}
                        className="text-[10px] font-bold text-[#DC2626] hover:underline cursor-pointer"
                      >
                        Hapus Semua
                      </button>
                    )}
                  </div>

                  {/* Filter Tabs: Alat Ini vs Semua */}
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F9FAFB] border border-slate-200 mb-2.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setChatHistoryFilter('device')}
                      className={`py-1 rounded-lg font-bold transition cursor-pointer ${
                        chatHistoryFilter === 'device'
                          ? 'bg-[#0284C7] text-white'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Alat Ini ({chatSessions.filter(s => s.deviceId === deviceId).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setChatHistoryFilter('all')}
                      className={`py-1 rounded-lg font-bold transition cursor-pointer ${
                        chatHistoryFilter === 'all'
                          ? 'bg-[#0284C7] text-white'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Semua ({chatSessions.length})
                    </button>
                  </div>

                  {/* Scrollable History List */}
                  <div className="flex-1 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                    {(() => {
                      const sidebarSessions =
                        chatHistoryFilter === 'device'
                          ? chatSessions.filter(s => s.deviceId === deviceId)
                          : chatSessions;

                      if (sidebarSessions.length === 0) {
                        return (
                          <div className="p-4 text-center text-xs text-[#475569] bg-[#F9FAFB] rounded-2xl border border-dashed border-slate-200 mt-2">
                            Belum ada riwayat percakapan. Mulai chat baru di sebelah kanan.
                          </div>
                        );
                      }

                      return sidebarSessions.map(session => {
                        const isCurrent = session.id === activeChatSessionId && !isNewChatState;
                        const dateStr = new Date(session.updatedAt).toLocaleDateString('id-ID', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit'
                        });
                        return (
                          <div
                            key={session.id}
                            onClick={() => {
                              handleSelectChatSession(session);
                              if (window.innerWidth < 768) setIsChatSidebarOpen(false);
                            }}
                            className={`group px-3 py-2.5 rounded-xl cursor-pointer transition-all flex items-center justify-between gap-2 text-xs ${
                              isCurrent
                                ? 'bg-[#E0F2FE] text-[#0284C7] font-bold border border-[#0284C7]/30'
                                : 'hover:bg-[#F9FAFB] text-[#0F172A] border border-transparent'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <MessageSquare
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  isCurrent ? 'text-[#0284C7]' : 'text-[#475569]'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate leading-snug">{session.title}</div>
                                <div className="text-[10px] text-[#475569] font-mono truncate">
                                  {session.roomName} &bull; {dateStr}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteChatSession(session.id, e)}
                              className="opacity-70 group-hover:opacity-100 p-1 rounded-lg hover:bg-[#FEE2E2] text-[#475569] hover:text-[#DC2626] transition cursor-pointer shrink-0"
                              title="Hapus Riwayat Ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                {/* Bottom User Profile Bar (like Gemini Sidebar Footer) */}
                <div className="pt-3 mt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-full bg-[#E0F2FE] border border-[#0284C7]/30 text-[#0284C7] flex items-center justify-center font-extrabold text-xs shrink-0">
                      {(userProfile?.username || 'P')[0].toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#0F172A] truncate">
                        {userProfile?.username || 'Pelanggan'}
                      </div>
                      <div className="text-[10px] text-[#16A34A] font-bold">CarbonSense Aktif</div>
                    </div>
                  </div>
                  <Link
                    to={deviceId ? `/settings?deviceId=${encodeURIComponent(deviceId)}` : '/settings'}
                    onClick={() => setIsChatFullscreen(false)}
                    className="p-2 rounded-xl hover:bg-slate-100 text-[#475569] hover:text-[#0284C7] transition"
                    title="Pengaturan AI Ruangan"
                  >
                    <SettingsIcon className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </aside>

            {/* RIGHT MAIN CANVAS: Top Bar + Centered "Where should we start?" OR Active Chat Thread */}
            <div
              className="flex-1 flex flex-col justify-between h-full min-w-0 relative"
              style={{
                background:
                  'radial-gradient(circle at 50% 42%, rgba(2, 132, 199, 0.14) 0%, rgba(240, 249, 255, 0.85) 52%, #F9FAFB 100%)'
              }}
            >
              {/* Main Canvas Top Bar */}
              <header className="h-14 sm:h-16 px-4 sm:px-6 bg-white/80 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsChatSidebarOpen(!isChatSidebarOpen)}
                    className="p-2 rounded-xl bg-white border border-slate-200 hover:border-[#0284C7] text-[#0F172A] cursor-pointer shadow-2xs"
                    title="Buka/Tutup Sidebar Riwayat"
                  >
                    <Menu className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-extrabold text-[#0F172A] truncate">
                      {isNewChatState
                        ? 'Percakapan Baru — CarbonSense AI'
                        : chatSessions.find(s => s.id === activeChatSessionId)?.title ||
                          'Percakapan CarbonSense AI'}
                    </h3>
                    <p className="text-[10px] text-[#475569] truncate">
                      Ruangan: <strong className="text-[#0284C7]">{roomName}</strong> ({deviceId})
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleNewChatSession}
                    className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-[#0284C7] text-[#0F172A] hover:text-[#0284C7] text-xs font-bold transition cursor-pointer shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Chat Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsChatFullscreen(false)}
                    className="px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer shadow-sm"
                    title="Kembali ke Mode Kecil (Minimized)"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Minimized</span>
                  </button>
                </div>
              </header>

              {/* Main Canvas Content */}
              {isNewChatState ? (
                /* ==================== GEMINI-STYLE NEW CHAT HERO SCREEN ==================== */
                <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-8 overflow-y-auto">
                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3 }}
                    className="w-full max-w-2xl mx-auto flex flex-col items-center"
                  >
                    {/* Greeting Title */}
                    <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/90 border border-[#BAE6FD] text-[#0284C7] text-xs font-bold mb-4 shadow-2xs">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        CarbonSense AI &bull; {roomName} ({isDeviceOffline ? 'Alat Offline' : `${carbonLevel ?? 0} PPM`})
                      </span>
                    </div>

                    <h2 className="text-2xl sm:text-4xl font-extrabold text-[#0F172A] tracking-tight text-center mb-7">
                      Mulai dari mana kita hari ini?
                    </h2>

                    {/* Prominent Centered Pill Input Box (Matches Screenshot 2) */}
                    <div className="w-full flex items-center gap-3 px-5 py-3.5 sm:py-4 rounded-full bg-white border border-slate-300 shadow-xl shadow-[#0284C7]/10 focus-within:border-[#0284C7] focus-within:ring-4 focus-within:ring-[#0284C7]/15 transition-all">
                      <button
                        type="button"
                        onClick={handleNewChatSession}
                        className="w-8 h-8 rounded-full bg-[#F0F9FF] hover:bg-[#E0F2FE] text-[#0284C7] flex items-center justify-center shrink-0 cursor-pointer transition"
                        title="Reset Percakapan Baru"
                      >
                        <Plus className="w-5 h-5" />
                      </button>

                      <input
                        type="text"
                        placeholder="Tanya CarbonSense AI seputar kualitas udara atau keamanan gas..."
                        value={customQuestion}
                        onChange={(e) => setCustomQuestion(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && customQuestion.trim()) {
                            handleAskAI(customQuestion);
                            setCustomQuestion('');
                          }
                        }}
                        disabled={isTyping}
                        autoFocus
                        className="flex-1 min-w-0 bg-transparent text-[#0F172A] text-base sm:text-sm font-medium focus:outline-none placeholder:text-[#475569]"
                      />

                      {/* Room / Device Context Pill inside the Input Bar (like "Hydrogen v" in Screenshot 2) */}
                      <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F0F9FF] border border-[#BAE6FD] text-[#0284C7] text-xs font-bold shrink-0">
                        <Cpu className="w-3.5 h-3.5" />
                        <span>{roomName}</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          if (customQuestion.trim()) {
                            handleAskAI(customQuestion);
                            setCustomQuestion('');
                          }
                        }}
                        disabled={isTyping || !customQuestion.trim()}
                        className="w-9 h-9 rounded-full bg-[#0284C7] hover:bg-[#0369A1] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 transition shadow-md shadow-[#0284C7]/25"
                        title="Kirim Pertanyaan"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>

                    {/* 3 Vertical Suggested Prompts with Icons underneath the Input Bar (Matches Screenshot 2) */}
                    <div className="w-full max-w-xl mt-6 space-y-2 text-left">
                      {starterPrompts.map((item, idx) => {
                        const IconComp = item.icon;
                        return (
                          <button
                            type="button"
                            key={idx}
                            onClick={() => handleAskAI(item.full)}
                            disabled={isTyping}
                            className="w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl bg-white/75 hover:bg-white border border-transparent hover:border-[#BAE6FD] hover:shadow-sm text-xs sm:text-sm font-semibold text-[#475569] hover:text-[#0F172A] transition-all cursor-pointer text-left group"
                          >
                            <span className="w-7 h-7 rounded-xl bg-[#E0F2FE] text-[#0284C7] flex items-center justify-center shrink-0 group-hover:bg-[#0284C7] group-hover:text-white transition-colors">
                              <IconComp className="w-4 h-4" />
                            </span>
                            <span>{item.short}</span>
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                </div>
              ) : (
                /* ==================== ACTIVE CONVERSATION THREAD IN FULLSCREEN ==================== */
                <>
                  <div
                    ref={fullscreenChatContainerRef}
                    className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 custom-scrollbar"
                  >
                    <div className="max-w-3xl mx-auto space-y-4">
                      {chatMessages.map((msg, idx) => {
                        const isAi = msg.sender === 'ai';
                        return (
                          <div
                            key={idx}
                            className={`flex gap-3 ${isAi ? 'justify-start' : 'justify-end'}`}
                          >
                            {isAi && (
                              <div
                                className="w-8 h-8 rounded-xl flex items-center justify-center text-white shrink-0 mt-1 shadow-sm"
                                style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
                              >
                                <Sparkles className="w-4 h-4" />
                              </div>
                            )}
                            <div
                              className={
                                isAi
                                  ? 'max-w-[85%] bg-white text-[#0F172A] p-4 rounded-3xl rounded-tl-sm border border-slate-200 shadow-xs text-xs sm:text-sm leading-relaxed text-left'
                                  : 'max-w-[85%] bg-[#0284C7] text-white p-4 rounded-3xl rounded-tr-sm shadow-md shadow-[#0284C7]/15 text-xs sm:text-sm leading-relaxed text-left'
                              }
                            >
                              <div
                                dangerouslySetInnerHTML={{
                                  __html: msg.text
                                    .replace(/\n/g, '<br/>')
                                    .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold">$1</strong>')
                                }}
                              />
                              {msg.timestamp && (
                                <div className="text-[10px] opacity-70 mt-1.5 font-mono text-right">
                                  {msg.timestamp}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {isTyping && (
                        <div className="flex gap-3 justify-start">
                          <div
                            className="w-8 h-8 rounded-xl flex items-center justify-center text-white shrink-0 mt-1 shadow-sm"
                            style={{ background: 'linear-gradient(135deg, #0284C7, #0369A1)' }}
                          >
                            <Sparkles className="w-4 h-4 animate-spin" />
                          </div>
                          <div className="bg-white text-[#0284C7] px-4 py-3 rounded-3xl rounded-tl-sm border border-[#BAE6FD] text-xs sm:text-sm font-semibold shadow-xs">
                            CarbonSense AI sedang menyusun analisis...
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom Input Dock for Active Conversation */}
                  <div className="p-4 sm:p-6 bg-white/85 backdrop-blur-md border-t border-slate-200/80">
                    <div className="max-w-3xl mx-auto space-y-2.5">
                      {/* Quick Suggestion Pills */}
                      <div className="flex gap-2 overflow-x-auto pb-1 text-xs">
                        {starterPrompts.map((chip, i) => (
                          <button
                            type="button"
                            key={i}
                            onClick={() => handleAskAI(chip.full)}
                            disabled={isTyping}
                            className="whitespace-nowrap px-3 py-1.5 rounded-full bg-[#F0F9FF] hover:bg-[#E0F2FE] border border-[#BAE6FD] text-[#0284C7] font-semibold transition cursor-pointer disabled:opacity-50"
                          >
                            {chip.short}
                          </button>
                        ))}
                      </div>

                      {/* Pill Input Bar */}
                      <div className="flex items-center gap-3 px-4 py-2.5 rounded-full bg-white border border-slate-300 shadow-md focus-within:border-[#0284C7] focus-within:ring-2 focus-within:ring-[#0284C7]/15 transition-all">
                        <button
                          type="button"
                          onClick={handleNewChatSession}
                          className="w-7 h-7 rounded-full bg-[#F0F9FF] hover:bg-[#E0F2FE] text-[#0284C7] flex items-center justify-center shrink-0 cursor-pointer"
                          title="Mulai Chat Baru"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                        <input
                          type="text"
                          placeholder="Tanya CarbonSense AI..."
                          value={customQuestion}
                          onChange={(e) => setCustomQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && customQuestion.trim()) {
                              handleAskAI(customQuestion);
                              setCustomQuestion('');
                            }
                          }}
                          disabled={isTyping}
                          className="flex-1 min-w-0 bg-transparent text-[#0F172A] text-base sm:text-sm focus:outline-none"
                        />
                        <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F0F9FF] border border-[#BAE6FD] text-[#0284C7] text-[11px] font-bold shrink-0">
                          {roomName}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (customQuestion.trim()) {
                              handleAskAI(customQuestion);
                              setCustomQuestion('');
                            }
                          }}
                          disabled={isTyping || !customQuestion.trim()}
                          className="w-8 h-8 rounded-full bg-[#0284C7] hover:bg-[#0369A1] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 transition"
                          title="Kirim"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Chart Modal */}
      <AnimatePresence>
        {isFullscreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#F0F9FF] z-[1000] p-4 sm:p-6 md:p-10 flex flex-col justify-between"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-4 sm:mb-6">
              <div className="min-w-0">
                <h3 className="text-base sm:text-xl font-extrabold text-[#0F172A] flex items-center gap-2">
                  <Activity className="w-5 h-5 text-[#0284C7] shrink-0" />
                  <span className="truncate">Grafik Gas — {deviceId}</span>
                </h3>
                <p className="text-xs text-[#475569] mt-1">
                  Rentang: <span className="font-bold text-[#0284C7]">{filterOptionLabels[filterOption]}</span> |{' '}
                  {processedChartData.length} titik data
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFullscreen(false)}
                className="px-3.5 py-2 bg-white hover:bg-slate-100 text-[#0F172A] rounded-xl transition-all font-bold flex items-center gap-1.5 text-xs border border-slate-300 cursor-pointer shadow-sm shrink-0"
              >
                <Minimize2 className="w-4 h-4" /> Tutup
              </button>
            </div>

            <div className="flex-1 w-full flex items-center justify-center bg-white border border-slate-200 rounded-2xl sm:rounded-3xl p-3 sm:p-6 min-h-0 shadow-lg">
              {!hasChartData ? (
                <div className="flex flex-col items-center justify-center text-center">
                  <Wind className="w-12 h-12 text-slate-400 mb-3" />
                  <h4 className="text-base font-bold text-[#0F172A]">Tidak Ada Data Terpantau</h4>
                  <p className="text-xs text-[#475569] mt-1">
                    Silakan pilih rentang waktu atau navigasi ke hari lain.
                  </p>
                </div>
              ) : (
                <div className="w-full h-full min-h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={processedChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="timeFormatted"
                        stroke="#475569"
                        fontSize={11}
                        axisLine={false}
                        tickLine={false}
                        tickMargin={12}
                      />
                      <YAxis
                        stroke="#475569"
                        fontSize={11}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          borderRadius: '16px',
                          padding: '12px',
                          color: '#0F172A'
                        }}
                        itemStyle={{ color: '#0284C7', fontWeight: 'bold' }}
                      />
                      <Line
                        type="monotone"
                        dataKey="value"
                        name="Kadar Gas (PPM)"
                        connectNulls={true}
                        isAnimationActive={false}
                        stroke="#0284C7"
                        strokeWidth={4}
                        dot={{ r: 5, fill: '#0284C7', strokeWidth: 0 }}
                        activeDot={{ r: 7, stroke: '#FFFFFF', strokeWidth: 2, fill: '#0284C7' }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ============================================================================
         HIGH-CONTRAST READABLE DANGER EMERGENCY ALERT MODAL (SIMPLE & DETAILED)
         ============================================================================ */}
      <AnimatePresence>
        {isDangerPopupOpen && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 overflow-y-auto">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-900/65 pointer-events-auto"
            />

            {/* Modal Box */}
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 20 }}
              transition={{ duration: 0.25 }}
              className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white border-[3px] border-[#DC2626] rounded-2xl sm:rounded-3xl p-4 sm:p-8 relative z-10 shadow-2xl my-auto"
            >
              {isSimpleMode ? (
                /* ---------- SIMPLE MODE DANGER ALERT (SINGKAT, TEPAT, TEGAS) ---------- */
                <div className="text-center space-y-5">
                  <div className="w-16 h-16 rounded-2xl bg-[#FEE2E2] border-2 border-[#DC2626] flex items-center justify-center mx-auto text-[#DC2626]">
                    <AlertTriangle className="w-9 h-9" />
                  </div>

                  <div>
                    <span
                      className={`inline-block px-3.5 py-1 rounded-full text-white text-xs font-extrabold uppercase tracking-wider mb-2 ${
                        waGatewayStatus === 'sent' ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
                      }`}
                    >
                      {waGatewayStatus === 'sent'
                        ? 'WHATSAPP DARURAT OTOMATIS TERKIRIM'
                        : 'PERINGATAN DARURAT'}
                    </span>
                    <h2 className="text-3xl sm:text-4xl font-black text-[#DC2626] tracking-tight">
                      {waGatewayStatus === 'sent'
                        ? 'SEGERA KELUAR RUANGAN!'
                        : 'BAHAYA! GAS BOCOR!'}
                    </h2>
                    <p className="text-sm font-bold text-[#0F172A] mt-1">
                      Terdeteksi di <span>{roomName}</span> — Segera Bertindak!
                    </p>
                  </div>

                  {/* 60-Second Auto WhatsApp Gateway Countdown Bar (Simple Mode) */}
                  <div
                    className={`px-4 py-3 rounded-2xl border text-left ${
                      waGatewayStatus === 'sent'
                        ? 'bg-[#F0FDF4] border-[#86EFAC]'
                        : 'bg-[#F9FAFB] border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
                      <span className="font-bold text-[#0F172A]">
                        {waGatewayStatus === 'sent'
                          ? 'Status Gateway WhatsApp Darurat:'
                          : waGatewayStatus === 'sending'
                          ? 'Mengirim otomatis ke kontak darurat...'
                          : 'Otomatis kirim WhatsApp ke kontak darurat dalam:'}
                      </span>
                      <span
                        className={`font-mono font-extrabold text-sm shrink-0 ${
                          waGatewayStatus === 'sent' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        {waGatewayStatus === 'sent'
                          ? `✓ Terkirim (${emergencyContacts.length} Kontak)`
                          : `${dangerCountdown} detik`}
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-1000 ${
                          waGatewayStatus === 'sent' ? 'bg-[#16A34A]' : 'bg-[#DC2626]'
                        }`}
                        style={{
                          width:
                            waGatewayStatus === 'sent'
                              ? '100%'
                              : `${Math.max(0, (dangerCountdown / 60) * 100)}%`
                        }}
                      />
                    </div>
                  </div>

                  {/* 3 Direct Steps */}
                  <div className="p-5 rounded-2xl bg-[#FEF2F2] border-2 border-[#FCA5A5] text-left space-y-3">
                    <p className="text-xs font-extrabold uppercase tracking-wider text-[#DC2626]">
                      LAKUKAN 3 HAL INI SEKARANG:
                    </p>
                    <ol className="space-y-2.5 text-sm sm:text-base font-bold text-[#0F172A]">
                      <li className="flex items-start gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-[#DC2626] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                          1
                        </span>
                        <span>Buka semua pintu dan jendela sekarang.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-[#DC2626] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                          2
                        </span>
                        <span>Matikan kompor, jangan nyalakan listrik atau api.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-[#DC2626] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                          3
                        </span>
                        <span>Segera keluar ruangan ke tempat terbuka.</span>
                      </li>
                    </ol>
                  </div>

                  {/* 2 Clear Action Buttons */}
                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => sendWhatsAppEmergency(emergencyContacts[0])}
                      className="w-full py-4 rounded-2xl bg-[#16A34A] hover:bg-green-700 text-white font-black text-base transition-all shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Phone className="w-5 h-5" />
                      <span>Kirim Pesan Darurat WhatsApp</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsDangerPopupOpen(false)}
                      className="w-full py-3.5 rounded-2xl bg-[#0F172A] hover:bg-slate-800 text-white font-bold text-sm transition-all cursor-pointer"
                    >
                      Sudah Aman / Tutup Peringatan
                    </button>
                  </div>
                </div>
              ) : (
                /* ---------- DETAILED MODE DANGER ALERT (HIGH-CONTRAST & EASY TO READ) ---------- */
                <div className="space-y-5 text-left">
                  {/* Top Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <span
                      className={`px-3 py-1 rounded-full border text-[11px] sm:text-xs font-extrabold uppercase tracking-wider ${
                        waGatewayStatus === 'sent'
                          ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                          : 'bg-[#FFF7ED] border-[#FDBA74] text-[#EA580C]'
                      }`}
                    >
                      {waGatewayStatus === 'sent'
                        ? 'TAHAP 2: GATEWAY WHATSAPP DARURAT OTOMATIS TERKIRIM'
                        : 'TAHAP 1: ALARM PENDETEKSI BERBUNYI'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#475569]">
                      Pukul: {new Date().toLocaleTimeString('id-ID')}
                    </span>
                  </div>

                  {/* Center Alert Title & PPM */}
                  <div className="text-center">
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#FEE2E2] border-2 border-[#DC2626] flex items-center justify-center mx-auto mb-3 text-[#DC2626]">
                      <AlertTriangle className="w-6 h-6 sm:w-7 sm:h-7" />
                    </div>
                    <h2 className="text-xl sm:text-3xl font-black text-[#DC2626] tracking-tight">
                      {waGatewayStatus === 'sent'
                        ? 'SEGERA KOSONGKAN RUANGAN (EVAKUASI)!'
                        : 'KEBOCORAN GAS BERBAHAYA TERDETEKSI!'}
                    </h2>
                    <div className="mt-2 inline-flex flex-wrap items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#F8FAFC] border border-slate-300">
                      <span className="text-xs font-semibold text-[#475569]">Kadar gas terukur:</span>
                      <strong className="text-base font-black text-[#0F172A]">
                        {carbonLevel || '1200+'} PPM
                      </strong>
                      <span className="text-xs font-semibold text-[#475569]">di {roomName}</span>
                    </div>
                  </div>

                  {/* 60-Second Countdown Timer Card (Auto WhatsApp Gateway Dispatch after 60s) */}
                  <div
                    className={`p-4 rounded-2xl border space-y-2 ${
                      waGatewayStatus === 'sent'
                        ? 'bg-[#F0FDF4] border-[#86EFAC]'
                        : 'bg-[#FEF2F2] border-[#FCA5A5]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-extrabold uppercase tracking-wider ${
                          waGatewayStatus === 'sent' ? 'text-[#15803D]' : 'text-[#DC2626]'
                        }`}
                      >
                        {waGatewayStatus === 'sent'
                          ? 'GATEWAY WHATSAPP DARURAT TELAH DIKIRIM OTOMATIS:'
                          : 'BATAS WAKTU RESPON CEPAT (MAKSIMUM 60 DETIK):'}
                      </span>
                      <span
                        className={`font-mono font-black text-base shrink-0 ${
                          waGatewayStatus === 'sent' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        {waGatewayStatus === 'sent'
                          ? 'TERKIRIM (0s)'
                          : waGatewayStatus === 'sending'
                          ? 'MENGIRIM...'
                          : `${dangerCountdown}s`}
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-1000 ${
                          waGatewayStatus === 'sent'
                            ? 'bg-[#16A34A]'
                            : dangerCountdown <= 20
                            ? 'bg-[#DC2626]'
                            : 'bg-gradient-to-r from-[#EA580C] to-[#DC2626]'
                        }`}
                        style={{
                          width:
                            waGatewayStatus === 'sent'
                              ? '100%'
                              : `${Math.max(0, (dangerCountdown / 60) * 100)}%`
                        }}
                      />
                    </div>
                    <p className="text-xs text-[#0F172A] leading-relaxed">
                      {waGatewayStatus === 'sent' ? (
                        <>
                          <strong className="text-[#15803D]">✓ Sinyal Darurat Terkirim Otomatis:</strong>{' '}
                          Batas waktu respon 60 detik telah terlewati. Sistem Gateway WhatsApp telah mengirimkan pesan peringatan darurat ke seluruh{' '}
                          <strong>{emergencyContacts.length} kontak darurat terdaftar</strong>.
                        </>
                      ) : (
                        <>
                          Jika dalam <strong>60 detik</strong> kadar gas tidak turun atau peringatan ini belum ditutup, sistem akan otomatis{' '}
                          <strong>mengirim sinyal peringatan bahaya melalui Gateway WhatsApp ke seluruh kontak darurat</strong> yang terdaftar.
                        </>
                      )}
                    </p>
                  </div>

                  {/* Ordered Emergency Steps */}
                  <div className="p-4 rounded-2xl bg-[#FFF7ED] border border-[#FDBA74] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-[#9A3412] uppercase tracking-wider">
                        LANGKAH DARURAT YANG HARUS SEGERA DILAKUKAN:
                      </span>
                      <span className="text-[10px] font-mono font-bold text-[#475569] uppercase">
                        IKUTI URUTAN BERIKUT
                      </span>
                    </div>
                    <ol className="text-xs text-[#0F172A] space-y-2 leading-relaxed">
                      <li className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#EA580C] text-white font-extrabold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                          1
                        </span>
                        <span>
                          <strong>Buka Semua Jendela &amp; Pintu:</strong> Segera buat ventilasi agar gas keluar ke udara bebas.
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#EA580C] text-white font-extrabold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                          2
                        </span>
                        <span>
                          <strong>Matikan Kompor &amp; Lepas Regulator Gas:</strong> Jangan nyalakan saklar lampu atau korek api.
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-[#EA580C] text-white font-extrabold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                          3
                        </span>
                        <span>
                          <strong>Evakuasi Semua Orang:</strong> Segera bawa semua keluarga dan karyawan keluar ruangan ke tempat terbuka.
                        </span>
                      </li>
                    </ol>
                  </div>

                  {/* AI Recommendation Box */}
                  <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-slate-200 space-y-1.5">
                    <span className="text-[11px] font-extrabold text-[#0284C7] uppercase tracking-wider block">
                      Analisis &amp; Rekomendasi Asisten AI:
                    </span>
                    {dangerPopupLoading ? (
                      <div className="py-4 flex items-center gap-2 text-xs text-[#475569] font-semibold">
                        <Brain className="w-4 h-4 text-[#0284C7] animate-spin" />
                        <span>Menyusun protokol evakuasi ruangan...</span>
                      </div>
                    ) : (
                      <div className="max-h-[110px] overflow-y-auto custom-scrollbar text-xs text-[#0F172A] leading-relaxed">
                        <p
                          className="whitespace-pre-line"
                          dangerouslySetInnerHTML={{
                            __html: (
                              dangerPopupRecommendation ||
                              'Segera buka pintu dan jendela, matikan sumber gas, dan evakuasi penghuni ke area terbuka.'
                            ).replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* WhatsApp Emergency Contacts Box */}
                  <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#86EFAC] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold text-[#14532D] uppercase tracking-wider">
                        KONTAK WHATSAPP TANGGAP DARURAT:
                      </span>
                      <span className="text-[10px] font-mono bg-[#DCFCE7] text-[#15803D] px-2.5 py-0.5 rounded-full font-bold">
                        {emergencyContacts.length} Kontak Terdaftar
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                      {emergencyContacts.map((c, idx) => (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-slate-200 text-xs"
                        >
                          <div className="min-w-0">
                            <strong className="text-[#0F172A] block sm:inline">{c.name || `Kontak #${idx + 1}`}</strong>
                            <span className="font-mono text-[#475569] sm:ml-2 block sm:inline">{c.phone}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {waGatewayStatus === 'sent' && (
                              <span className="px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D] font-bold text-[10px] border border-[#86EFAC]">
                                ✓ Terkirim Otomatis
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => sendWhatsAppEmergency(c)}
                              className="px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-green-700 text-white font-bold text-[11px] cursor-pointer shrink-0"
                            >
                              Kirim WA
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => sendWhatsAppEmergency(emergencyContacts[0])}
                      className="w-full py-3 rounded-xl bg-[#16A34A] hover:bg-green-700 text-white font-extrabold text-xs transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Kirim Pesan Bahaya ke WhatsApp Kontak Utama</span>
                    </button>
                  </div>

                  {/* Bottom Dismiss / Action Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsDangerPopupOpen(false)}
                      className="py-3.5 px-4 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white font-extrabold text-xs transition-all cursor-pointer"
                    >
                      Langkah Selesai &amp; Tutup Peringatan
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWhatsAppEmergency(emergencyContacts[0])}
                      className="py-3.5 px-4 rounded-xl bg-[#EA580C] hover:bg-orange-700 text-white font-extrabold text-xs transition-all cursor-pointer"
                    >
                      Minta Bantuan ke Orang Terdekat
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Reactivation Guide Modal Popup (Lightweight, zero backdrop-blur lag, full-area close button) */}
      {showReactivationPopup && (
        <div
          className="fixed inset-0 z-[2000] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Panduan Menyambungkan Alat ke WiFi"
        >
          {/* Solid semi-transparent backdrop — avoids heavy full-screen GPU Gaussian blur framing */}
          <div
            onClick={() => setShowReactivationPopup(false)}
            className="absolute inset-0 bg-slate-900/55 pointer-events-auto"
          />

          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl sm:rounded-3xl p-5 sm:p-6 relative z-10 shadow-xl flex flex-col justify-between"
          >
            <div className="space-y-5 text-left">
              {/* Header with dedicated full-hitbox close button inside flex row (never blocked by z-index) */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 bg-[#E0F2FE] border border-[#0284C7]/30 rounded-xl flex items-center justify-center shrink-0 text-[#0284C7]">
                    <Wifi className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-extrabold text-[#0F172A] leading-snug">
                      Panduan Menyambungkan Alat ke WiFi
                    </h3>
                    <p className="text-[10px] font-mono text-[#0284C7] uppercase tracking-wider font-bold mt-0.5">
                      Langkah Mudah Aktivasi Perangkat
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowReactivationPopup(false)}
                  aria-label="Tutup panduan WiFi"
                  title="Tutup"
                  className="w-10 h-10 -mr-1 -mt-1 rounded-xl flex items-center justify-center bg-slate-50 hover:bg-slate-200/80 active:bg-slate-200 text-[#475569] hover:text-[#0F172A] transition-colors cursor-pointer shrink-0 select-none"
                >
                  <X className="w-5 h-5 pointer-events-none" />
                </button>
              </div>

              {/* Lightweight Step Content (no nested AnimatePresence layout thrashing) */}
              <div className="space-y-3 min-h-[132px] flex flex-col justify-between">
                <div className="flex items-center gap-3.5">
                  <div className="p-3 rounded-2xl border border-[#BAE6FD] bg-[#F0F9FF] shrink-0">
                    {activationSteps[activationStep].icon}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-extrabold text-[#0F172A]">
                      {activationSteps[activationStep].title}
                    </h4>
                    <span className="text-[11px] font-mono text-[#475569]">
                      Langkah {activationStep + 1} dari {activationSteps.length}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  {activationSteps[activationStep].desc}
                </p>
              </div>

              {/* Step Progress Dots */}
              <div className="flex items-center justify-center gap-1.5">
                {activationSteps.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActivationStep(idx)}
                    aria-label={`Langkah ${idx + 1}`}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      idx === activationStep ? 'w-6 bg-[#0284C7]' : 'w-1.5 bg-slate-300 hover:bg-slate-400'
                    }`}
                  />
                ))}
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setActivationStep(prev => Math.max(0, prev - 1))}
                  disabled={activationStep === 0}
                  className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-[#475569] hover:text-[#0F172A] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  Sebelumnya
                </button>
                {activationStep < activationSteps.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setActivationStep(prev => prev + 1)}
                    className="px-5 py-2 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold rounded-xl text-xs transition-colors cursor-pointer"
                  >
                    Lanjut
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowReactivationPopup(false)}
                    className="px-5 py-2 bg-[#16A34A] hover:bg-green-700 text-white font-extrabold rounded-xl text-xs transition-colors cursor-pointer"
                  >
                    Saya Mengerti
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hybrid WiFi Config Modal (Online via Firebase RTDB + Offline WiFiManager Portal) */}
      <WifiConfigModal
        isOpen={showWifiModal}
        onClose={() => setShowWifiModal(false)}
        deviceId={deviceId}
        isDeviceOffline={isDeviceOffline}
      />

      <footer className="py-5 text-center text-xs text-[#475569] border-t border-slate-200 bg-white">
        CarbonSense — Sistem Pemantauan Keamanan Udara &amp; Gas Real-time
      </footer>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 5px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #CBD5E1; border-radius: 10px; }
      `}</style>
    </div>
  );
}
