import React, { useState, useEffect, useRef } from 'react';
import { Activity, Cpu, Users, ArrowLeft, Plus, Code, QrCode, X, Copy, CheckCircle2, UserPlus, Search, Trash2, Edit, RefreshCw, Lock, AlertTriangle, Check } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { motion, AnimatePresence } from 'framer-motion';
import { api, DeviceOrder } from '../lib/api';
import { ref, set, update, onValue } from 'firebase/database';
import { rtdb } from '../lib/firebase';

const TEMPLATE_SOURCE_CODE = `#include <WiFi.h>
#include <Firebase_ESP_Client.h>
#include <WiFiManager.h>

#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

#define API_KEY "AIzaSyD421U8mdS4GT-E4ETxBkfz4A3VLgRtlFM"
#define DATABASE_URL "https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app"

const char* DEVICE_ID   = "{{DEVICE_NAME}}";
const char* USER_EMAIL  = "{{USER_EMAIL}}";
const char* AP_NAME     = "Setup_CarbonSense";
const char* AP_PASSWORD = "carbonsense123";

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;
WiFiManager wm;

const int mq135Pin   = 34;
const int mq4Pin     = 35;
const int buzzerPin  = 32;
const int buttonPin  = 0;
const int buzzerFreq = 2000;

// Interval terpisah:
// - Sensor & Buzzer lokal baca setiap 1 detik (aktif 24 jam, baik ONLINE maupun OFFLINE tanpa WiFi!)
// - Kirim data ke Firebase setiap 5 detik (stabil untuk SSL & RAM)
unsigned long lastSensorReadMillis  = 0;
const long sensorReadInterval       = 1000;  // 1 detik (deteksi cepat anomali gas & buzzer)

unsigned long lastFirebaseMillis    = 0;
const long firebaseInterval         = 5000;  // 5 detik sekali kirim sensor ke Firebase

unsigned long lastWifiCheckMillis   = 0;
const long wifiCheckInterval        = 5000;  // Cek perintah ganti WiFi tiap 5 detik (bergantian)

unsigned long lastFirebaseRetry     = 0;
unsigned long buttonPressTime       = 0;
bool isPressing                     = false;
bool firebaseInitialized            = false;
bool hasSyncedBootWifi              = false;
bool wasWifiConnected               = false;

// Nilai sensor terakhir (dipakai bersama oleh mode Offline Buzzer & mode Online Firebase)
int raw135         = 0;
int raw4           = 0;
int nilaiPPM135    = 0;
int nilaiPPM4      = 0;
int nilaiPPMUtama  = 0;
String statusUdara = "aman";

// ============================================================================
// FUNGSI SENSOR & BUZZER LOKAL (SELALU JALAN MESKIPUN TIDAK ADA WIFI / OFFLINE)
// ============================================================================
void readSensorsAndUpdateBuzzer() {
  long sum135 = 0;
  long sum4 = 0;
  for (int i = 0; i < 10; i++) {
    sum135 += analogRead(mq135Pin);
    sum4   += analogRead(mq4Pin);
    delay(5);
  }

  raw135 = sum135 / 10;
  raw4   = sum4 / 10;

  nilaiPPM135   = raw135 * 0.75;
  nilaiPPM4     = raw4 * 0.75;
  nilaiPPMUtama = max(nilaiPPM135, nilaiPPM4);

  if (nilaiPPM135 > 1200 || nilaiPPM4 > 1200) {
    statusUdara = "bahaya";
    tone(buzzerPin, buzzerFreq);
  } else {
    statusUdara = "aman";
    noTone(buzzerPin);
    digitalWrite(buzzerPin, HIGH);
  }
}

// ============================================================================
// INISIALISASI FIREBASE SAAT WIFI TERSEDIA (TIDAK MEMBLOKIR SAAT MODE OFFLINE)
// ============================================================================
void ensureFirebaseReady() {
  if (firebaseInitialized) return;
  if (WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastFirebaseRetry < 5000 && lastFirebaseRetry != 0) return;

  lastFirebaseRetry = millis();
  Serial.println("[Firebase] WiFi terhubung, menginisialisasi koneksi Firebase...");

  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  config.timeout.serverResponse = 5 * 1000;
  config.timeout.socketConnection = 5 * 1000;

  if (Firebase.signUp(&config, &auth, "", "")) {
    Serial.println("[Firebase] Koneksi ke Firebase Siap!");
    fbdo.setBSSLBufferSize(4096, 1024);
    fbdo.setResponseSize(1024);
    Firebase.begin(&config, &auth);
    Firebase.reconnectWiFi(true);
    firebaseInitialized = true;
    hasSyncedBootWifi = false;
  } else {
    Serial.printf("[Firebase] Gagal init (coba lagi 5 dtk): %s\\n",
                  config.signer.signupError.message.c_str());
  }
}

void sendWifiStatusToFirebase(const String& wifiStatus, const String& wifiMessage) {
  if (WiFi.status() != WL_CONNECTED || !firebaseInitialized || !Firebase.ready()) return;
  FirebaseJson stJson;
  stJson.set("wifi_ssid", WiFi.SSID());
  stJson.set("ip_address", WiFi.localIP().toString());
  stJson.set("wifi_rssi", WiFi.RSSI());
  stJson.set("wifi_status", wifiStatus);
  stJson.set("wifi_message", wifiMessage);
  stJson.set("wifi_cmd_pending", false);
  Firebase.RTDB.updateNodeSilent(&fbdo, DEVICE_ID, &stJson);
}

void handleRemoteWifiCommand() {
  if (WiFi.status() != WL_CONNECTED || !firebaseInitialized || !Firebase.ready()) return;

  String basePath = String(DEVICE_ID);
  if (!Firebase.RTDB.getBool(&fbdo, basePath + "/wifi_cmd_pending")) {
    return;
  }
  if (!fbdo.boolData()) {
    return;
  }

  Serial.println("[WiFi-Remote] Perintah reset WiFi terdeteksi dari aplikasi!");

  String action = "";
  if (Firebase.RTDB.getJSON(&fbdo, basePath + "/wifi_command")) {
    FirebaseJson &cmdJson = fbdo.jsonObject();
    FirebaseJsonData jd;
    if (cmdJson.get(jd, "action")) action = jd.stringValue;
  }

  // Hapus node perintah secepat mungkin agar tidak loop
  Firebase.RTDB.deleteNode(&fbdo, basePath + "/wifi_command");

  if (action == "reset_wifi") {
    Serial.println("[WiFi-Remote] Reset WiFi -> membuka hotspot Setup_CarbonSense...");
    FirebaseJson rstJson;
    rstJson.set("status", "Offline");
    rstJson.set("wifi_cmd_pending", false);
    rstJson.set("wifi_status", "resetting");
    rstJson.set("wifi_message", "Hotspot Setup_CarbonSense aktif! Sambungkan HP/Laptop ke Setup_CarbonSense.");
    Firebase.RTDB.updateNodeSilent(&fbdo, DEVICE_ID, &rstJson);

    noTone(buzzerPin);
    digitalWrite(buzzerPin, HIGH);
    wm.resetSettings();
    delay(600);
    ESP.restart();
    return;
  }

  Firebase.RTDB.setBool(&fbdo, basePath + "/wifi_cmd_pending", false);
}

void setup() {
  Serial.begin(115200);

  pinMode(mq135Pin, INPUT);
  pinMode(mq4Pin, INPUT);
  pinMode(buzzerPin, OUTPUT);
  noTone(buzzerPin);
  digitalWrite(buzzerPin, HIGH);
  pinMode(buttonPin, INPUT_PULLUP);

  Serial.println("\\nMemulai sistem CarbonSense (MQ-135 + MQ-4 + Offline Safety Mode)...");

  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);

  // PENTING: Non-blocking portal + timeout konek 10 detik
  // Jika WiFi tidak ada / router mati, alat TIDAK restart & TIDAK macet — langsung masuk Mode Offline!
  wm.setConfigPortalBlocking(false);
  wm.setConnectTimeout(10);

  bool res = wm.autoConnect(AP_NAME, AP_PASSWORD);

  if (res) {
    wasWifiConnected = true;
    Serial.println("[ONLINE MODE] Berhasil terhubung ke WiFi tersimpan!");
    Serial.print("WiFi Aktif   : ");
    Serial.println(WiFi.SSID());
    Serial.print("Alamat IP STA: ");
    Serial.println(WiFi.localIP());
    wm.startWebPortal();
    ensureFirebaseReady();
  } else {
    wasWifiConnected = false;
    Serial.println("[OFFLINE MODE] WiFi tidak ditemukan / belum disetup.");
    Serial.println("[OFFLINE MODE] Sensor MQ-135, MQ-4 & Buzzer tetap AKTIF 24 JAM!");
    Serial.printf("[OFFLINE MODE] Hotspot '%s' (pass: %s) aktif di http://%s\\n",
                  AP_NAME, AP_PASSWORD, WiFi.softAPIP().toString().c_str());
  }
}

void loop() {
  wm.process();

  // 1. Tombol Reset WiFi Fisik (Tahan BOOT 3 Detik)
  if (digitalRead(buttonPin) == LOW) {
    if (!isPressing) {
      isPressing = true;
      buttonPressTime = millis();
    } else if (millis() - buttonPressTime > 3000) {
      noTone(buzzerPin);
      digitalWrite(buzzerPin, HIGH);
      wm.resetSettings();
      delay(600);
      ESP.restart();
    }
  } else {
    isPressing = false;
  }

  unsigned long currentMillis = millis();

  // 2. PRIORITAS UTAMA: Baca Sensor & Kontrol Buzzer Tiap 1 Detik (ONLINE MAUPUN OFFLINE!)
  if (currentMillis - lastSensorReadMillis >= sensorReadInterval) {
    lastSensorReadMillis = currentMillis;
    readSensorsAndUpdateBuzzer();

    bool onlineNow = (WiFi.status() == WL_CONNECTED);
    Serial.printf("[%s] MQ-135: %d PPM | MQ-4: %d PPM | Utama: %d PPM | Status: %s | Buzzer: %s | FreeHeap: %d\\n",
                  onlineNow ? "ONLINE" : "OFFLINE",
                  nilaiPPM135,
                  nilaiPPM4,
                  nilaiPPMUtama,
                  statusUdara.c_str(),
                  (statusUdara == "bahaya") ? "NYALA" : "MATI",
                  ESP.getFreeHeap());
  }

  // 3. Deteksi perpindahan status WiFi (Offline <-> Online otomatis)
  bool isOnline = (WiFi.status() == WL_CONNECTED);
  if (isOnline && !wasWifiConnected) {
    wasWifiConnected = true;
    Serial.printf("[ONLINE MODE] WiFi tersambung ke '%s' (IP: %s)\\n",
                  WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
    wm.startWebPortal();
  } else if (!isOnline && wasWifiConnected) {
    wasWifiConnected = false;
    Serial.println("[OFFLINE MODE] WiFi terputus! Sensor & Buzzer tetap aktif menjaga ruangan.");
  }

  // Jika sedang OFFLINE, lewati operasi Firebase (jangan memblokir sensor & buzzer!)
  if (!isOnline) {
    return;
  }

  // Pastikan Firebase sudah terinisialisasi setelah WiFi online
  ensureFirebaseReady();
  if (!firebaseInitialized) {
    return;
  }

  // Bersihkan status 'resetting' lama di Firebase begitu alat berhasil online
  if (!hasSyncedBootWifi && Firebase.ready()) {
    hasSyncedBootWifi = true;
    sendWifiStatusToFirebase("connected", "Terhubung ke WiFi: " + WiFi.SSID());
  }

  // 4. Kirim Data Sensor ke Firebase TIAP 5 DETIK SEKALI
  if (currentMillis - lastFirebaseMillis >= firebaseInterval) {
    lastFirebaseMillis = currentMillis;

    if (Firebase.ready()) {
      static int pingCount = 0;
      pingCount++;

      FirebaseJson json;
      json.set("nilai_ppm", nilaiPPMUtama);
      json.set("mq135_ppm", nilaiPPM135);
      json.set("mq4_ppm", nilaiPPM4);
      json.set("status", statusUdara);
      json.set("ping", pingCount);
      json.set("lastActive", "Baru saja");
      json.set("userEmail", USER_EMAIL);
      json.set("wifi_ssid", WiFi.SSID());
      json.set("ip_address", WiFi.localIP().toString());
      json.set("wifi_rssi", WiFi.RSSI());

      if (Firebase.RTDB.updateNodeSilent(&fbdo, DEVICE_ID, &json)) {
        Serial.printf("[Firebase] Update #%d (5 dtk) berhasil!\\n", pingCount);
      } else {
        Serial.printf("[Firebase] Gagal: %s\\n", fbdo.errorReason().c_str());
      }
    }
  } else if (currentMillis - lastWifiCheckMillis >= wifiCheckInterval) {
    // 5. Cek Perintah Ganti / Reset WiFi dari Aplikasi Web (tiap 5 detik, bergantian dengan sensor)
    lastWifiCheckMillis = currentMillis;
    handleRemoteWifiCommand();
  }
}
`;

export default function AdminDashboard() {
  const navigate = useNavigate();
  const [devices, setDevices] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [pendingOrders, setPendingOrders] = useState<DeviceOrder[]>([]);
  const [orderActionLoading, setOrderActionLoading] = useState<Record<string, boolean>>({});
  const [orderActionNotice, setOrderActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [, setLoading] = useState(true);
  const [firebaseData, setFirebaseData] = useState<Record<string, any>>({});
  const prevFirebaseSnapshotRef = useRef<Record<string, { ping: any; ppm: any; mq135: any; mq4: any }> | null>(null);
  const [liveHeartbeats, setLiveHeartbeats] = useState<Record<string, number>>({});
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 menit tanpa aktivitas dianggap Offline

  const handleLogout = () => {
    localStorage.removeItem('cs_admin_token');
    localStorage.removeItem('cs_admin_email');
    navigate('/admin');
  };

  useEffect(() => {
    const rootRef = ref(rtdb);
    const unsubscribe = onValue(
      rootRef,
      (snapshot) => {
        const data = snapshot.val() || {};
        setFirebaseData(data);

        const prevMap = prevFirebaseSnapshotRef.current;
        const nextMap: Record<string, { ping: any; ppm: any; mq135: any; mq4: any }> = {};
        const now = Date.now();
        const updatedHeartbeats: Record<string, number> = {};

        for (const [devId, val] of Object.entries<any>(data)) {
          if (!val || typeof val !== 'object') continue;
          const curPing = val.ping;
          const curPpm = val.nilai_ppm !== undefined ? val.nilai_ppm : val.ppm;
          const curMq135 = val.mq135_ppm;
          const curMq4 = val.mq4_ppm;
          nextMap[devId] = { ping: curPing, ppm: curPpm, mq135: curMq135, mq4: curMq4 };

          // Hitung sebagai heartbeat aktif jika ping, nilai_ppm, mq135_ppm, atau mq4_ppm berubah setelah load awal
          if (prevMap !== null) {
            const prev = prevMap[devId];
            const fbStatusLower = String(val.status || '').trim().toLowerCase();
            const changed =
              !prev ||
              (curPing !== undefined && curPing !== prev.ping) ||
              (curPpm !== undefined && curPpm !== '--' && curPpm !== prev.ppm) ||
              (curMq135 !== undefined && curMq135 !== '--' && curMq135 !== prev.mq135) ||
              (curMq4 !== undefined && curMq4 !== '--' && curMq4 !== prev.mq4);
            if (changed && fbStatusLower !== 'offline') {
              updatedHeartbeats[devId] = now;
            }
          }
        }

        prevFirebaseSnapshotRef.current = nextMap;
        if (Object.keys(updatedHeartbeats).length > 0) {
          setLiveHeartbeats(prev => ({ ...prev, ...updatedHeartbeats }));
        }
      },
      (err) => {
        console.error('Firebase listen error:', err);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const getDeviceStatus = (dev: any) => {
    if (dev.status === 'Menunggu Bind') return 'Menunggu Bind';

    const fbDev = firebaseData[dev.id];
    const fbStatusRaw = fbDev?.status !== undefined ? String(fbDev.status).trim() : '';
    const fbStatusLower = fbStatusRaw.toLowerCase();
    const lastHeartbeat = liveHeartbeats[dev.id];
    const hasLiveHeartbeat = Boolean(lastHeartbeat && nowTick - lastHeartbeat <= INACTIVITY_TIMEOUT_MS);

    // 1. Jika perangkat benar-benar mengirim heartbeat live via Firebase RTDB
    if (hasLiveHeartbeat && fbStatusLower !== 'offline') {
      const rawPpm = fbDev?.nilai_ppm !== undefined ? fbDev.nilai_ppm : fbDev?.ppm;
      const numericPpm = rawPpm !== undefined && rawPpm !== '--' ? Number(rawPpm) : NaN;
      if (
        fbStatusLower === 'bahaya' ||
        fbStatusLower === 'warning' ||
        (!isNaN(numericPpm) && numericPpm > 1200)
      ) {
        return 'Warning';
      }
      return 'Online';
    }

    // 2. Tidak ada heartbeat live: jangan timpa status Offline dengan data lama di Firebase
    if (dev.status === 'Offline' || fbStatusLower === 'offline') {
      return 'Offline';
    }

    // 3. Pertahankan status Warning yang tercatat di database
    if (dev.status === 'Warning') {
      return 'Warning';
    }

    // 4. Status database Online tanpa heartbeat live: jika sudah > 5 menit tanpa update, anggap Offline
    if (dev.status === 'Online') {
      const updatedAtMs = dev.updatedAt ? new Date(dev.updatedAt).getTime() : NaN;
      if (!isNaN(updatedAtMs) && nowTick - updatedAtMs > INACTIVITY_TIMEOUT_MS) {
        return 'Offline';
      }
      return 'Online';
    }

    return dev.status || 'Offline';
  };

  const getDevicePPM = (dev: any) => {
    const fbDev = firebaseData[dev.id];
    if (fbDev && fbDev.nilai_ppm !== undefined) {
      return fbDev.nilai_ppm;
    }
    return dev.ppm || '--';
  };

  const [currentView, setCurrentView] = useState<'devices' | 'users' | 'warning_devices'>('devices');
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setSearchQuery('');
  }, [currentView]);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [devicesData, usersData, ordersData] = await Promise.all([
        api.devices.list(),
        api.users.list(),
        api.orders.list({ status: 'pending' }).catch(() => [] as DeviceOrder[])
      ]);
      setDevices(devicesData);
      setUsers(usersData);
      setPendingOrders(ordersData);
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showBindModal, setShowBindModal] = useState(false);

  const [newDeviceId, setNewDeviceId] = useState('');
  const [newDeviceStatus, setNewDeviceStatus] = useState('Offline');
  const [newDeviceUserEmail, setNewDeviceUserEmail] = useState('');
  const [addUserSearchQuery, setAddUserSearchQuery] = useState('');
  const [bindUserEmail, setBindUserEmail] = useState('');
  const [bindSuccess, setBindSuccess] = useState(false);

  const [selectedDevice, setSelectedDevice] = useState<any | null>(null);
  const [copied, setCopied] = useState(false);

  // States for Edit Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editDeviceId, setEditDeviceId] = useState('');
  const [newEditDeviceId, setNewEditDeviceId] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserSearchQuery, setEditUserSearchQuery] = useState('');
  const [editStatus, setEditStatus] = useState('Online');
  const [editPpm, setEditPpm] = useState('--');

  const sanitizeDeviceIdInput = (val: string) =>
    val.toUpperCase().replace(/\s+/g, '-').replace(/[.$#[\]/]/g, '');

  const generateNextDeviceId = (existingList: any[]) => {
    const existingIds = new Set(existingList.map(d => String(d.id || '').toUpperCase()));
    let maxNum = 0;
    for (const id of existingIds) {
      const match = id.match(/^CS-DEV-(\d+)$/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    }
    let nextNum = maxNum + 1;
    let candidate = `CS-DEV-${String(nextNum).padStart(3, '0')}`;
    while (existingIds.has(candidate)) {
      nextNum += 1;
      candidate = `CS-DEV-${String(nextNum).padStart(3, '0')}`;
    }
    return candidate;
  };

  const openAddDeviceModal = () => {
    setNewDeviceId(generateNextDeviceId(devices));
    setNewDeviceStatus('Offline');
    setNewDeviceUserEmail('');
    setAddUserSearchQuery('');
    setShowAddModal(true);
  };

  useEffect(() => {
    if (!showBindModal) {
      setUserSearchQuery('');
      setBindUserEmail('');
    }
  }, [showBindModal]);

  const handleAddDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedId = sanitizeDeviceIdInput(newDeviceId).trim() || generateNextDeviceId(devices);

    try {
      const newDev = await api.devices.create({
        id: cleanedId,
        status: newDeviceStatus,
        userEmail: newDeviceUserEmail.trim() || undefined
      });

      const createdId = newDev.id || cleanedId;
      try {
        const fbDev = firebaseData[createdId];
        if (!fbDev) {
          await set(ref(rtdb, createdId), {
            nilai_ppm: '--',
            status: newDeviceStatus || 'Offline',
            userEmail: newDeviceUserEmail.trim() || '',
            lastActive: 'Belum Aktif',
            ping: 0
          });
        } else if (newDeviceUserEmail.trim()) {
          await update(ref(rtdb, createdId), {
            userEmail: newDeviceUserEmail.trim(),
            status: newDeviceStatus || 'Offline'
          });
        }
      } catch (fbErr) {
        console.error('Failed to initialize device in Firebase RTDB:', fbErr);
      }

      await fetchData();

      setShowAddModal(false);
      setSelectedDevice(newDev);
      setShowQRModal(true);

      setNewDeviceId('');
      setNewDeviceStatus('Offline');
      setNewDeviceUserEmail('');
      setAddUserSearchQuery('');
    } catch (err: any) {
      alert(err.message || 'Gagal menambahkan device.');
    }
  };

  const handleBindUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDevice || !bindUserEmail.trim()) return;

    try {
      await api.devices.bind(
        {
          deviceId: selectedDevice.id,
          userEmail: bindUserEmail
        },
        { asAdmin: true }
      );

      try {
        await update(ref(rtdb, selectedDevice.id), {
          userEmail: bindUserEmail,
          status: 'Online',
          lastActive: 'Baru saja'
        });
      } catch (fbErr) {
        console.error('Failed to update device userEmail in Firebase RTDB:', fbErr);
      }

      await fetchData();

      setBindSuccess(true);
      setTimeout(() => {
        setBindSuccess(false);
        setShowBindModal(false);
        setBindUserEmail('');
      }, 2000);
    } catch (err: any) {
      alert(err.message || 'Gagal menautkan user.');
    }
  };

  const handleDeleteDevice = async (id: string) => {
    if (!window.confirm(`Apakah Anda yakin ingin menghapus perangkat ${id}?`)) return;
    try {
      await api.devices.delete(id);

      try {
        const { ref: fbRef, remove } = await import('firebase/database');
        await remove(fbRef(rtdb, id));
      } catch (fbErr) {
        console.error('Failed to delete from Firebase RTDB:', fbErr);
      }

      await fetchData();
    } catch (err: any) {
      alert(err.message || 'Gagal menghapus perangkat.');
    }
  };

  const handleEditDeviceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedNewId = sanitizeDeviceIdInput(newEditDeviceId).trim();
    if (!cleanedNewId) {
      alert('Device ID tidak boleh kosong.');
      return;
    }

    try {
      await api.devices.update(editDeviceId, {
        newId: cleanedNewId !== editDeviceId ? cleanedNewId : undefined,
        userEmail: editUserEmail ? editUserEmail.trim() : null,
        status: editStatus,
        ppm: editPpm
      });

      try {
        const { ref: fbRef, update: fbUpdate, remove: fbRemove, set: fbSet } = await import('firebase/database');
        const ppmVal = editPpm !== '--' ? Number(editPpm) : 0;
        const finalPpm = isNaN(ppmVal) ? 0 : ppmVal;

        if (cleanedNewId !== editDeviceId) {
          const oldData = firebaseData[editDeviceId] || {};
          const newData = {
            ...oldData,
            userEmail: editUserEmail ? editUserEmail.trim() : '',
            status: editStatus,
            nilai_ppm: finalPpm,
            lastActive: 'Baru saja'
          };

          await fbSet(fbRef(rtdb, cleanedNewId), newData);
          await fbRemove(fbRef(rtdb, editDeviceId));
        } else {
          await fbUpdate(fbRef(rtdb, editDeviceId), {
            userEmail: editUserEmail ? editUserEmail.trim() : '',
            status: editStatus,
            nilai_ppm: finalPpm
          });
        }
      } catch (fbErr) {
        console.error('Failed to sync edit to Firebase RTDB:', fbErr);
      }

      setShowEditModal(false);
      await fetchData();
    } catch (err: any) {
      alert(err.message || 'Gagal memperbarui perangkat.');
    }
  };

  const handleCopySourceCode = () => {
    if (!selectedDevice) return;
    const emailStr = selectedDevice.userEmail || 'Belum Terhubung';
    const sourceCode = TEMPLATE_SOURCE_CODE
      .replace(/\{\{DEVICE_NAME\}\}/g, selectedDevice.id)
      .replace(/\{\{USER_EMAIL\}\}/g, emailStr);
    navigator.clipboard.writeText(sourceCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApproveOrder = async (order: DeviceOrder) => {
    const key = `order-${order.id}`;
    setOrderActionLoading(prev => ({ ...prev, [key]: true }));
    setOrderActionNotice(null);
    try {
      const res = await api.orders.approve(order.id);
      await fetchData();
      setOrderActionNotice({
        type: 'success',
        text: res.message || `Alat "${res.device.id}" berhasil di-ACC untuk ${order.userEmail}.`
      });
    } catch (err: any) {
      setOrderActionNotice({
        type: 'error',
        text: err?.message || 'Gagal meng-ACC pesanan alat.'
      });
    } finally {
      setOrderActionLoading(prev => ({ ...prev, [key]: false }));
    }
  };

  const handleApproveAllUserOrders = async (userEmail: string) => {
    const key = `user-${userEmail}`;
    setOrderActionLoading(prev => ({ ...prev, [key]: true }));
    setOrderActionNotice(null);
    try {
      const res = await api.orders.approveUser(userEmail);
      await fetchData();
      const extraWarn =
        res.failedOrders && res.failedOrders.length > 0
          ? ` (${res.failedOrders.length} gagal: ${res.failedOrders[0].error})`
          : '';
      setOrderActionNotice({
        type: 'success',
        text: `${res.message}${extraWarn}`
      });
    } catch (err: any) {
      setOrderActionNotice({
        type: 'error',
        text: err?.message || 'Gagal meng-ACC semua pesanan alat.'
      });
    } finally {
      setOrderActionLoading(prev => ({ ...prev, [key]: false }));
    }
  };

  const handleRejectOrder = async (order: DeviceOrder) => {
    const key = `order-${order.id}`;
    setOrderActionLoading(prev => ({ ...prev, [key]: true }));
    setOrderActionNotice(null);
    try {
      await api.orders.reject(order.id);
      await fetchData();
      setOrderActionNotice({
        type: 'success',
        text: `Pesanan "${order.requestedName || 'Otomatis CS-DEV-xxx'}" dari ${order.userEmail} telah ditolak.`
      });
    } catch (err: any) {
      setOrderActionNotice({
        type: 'error',
        text: err?.message || 'Gagal menolak pesanan alat.'
      });
    } finally {
      setOrderActionLoading(prev => ({ ...prev, [key]: false }));
    }
  };

  // Pre-compute sequential default ID previews (CS-DEV-xxx) for pending orders without requestedName
  const defaultPreviewIdMap: Record<number, string> = (() => {
    const map: Record<number, string> = {};
    const takenIds = new Set(devices.map(d => String(d.id || '').toUpperCase()));
    let maxNum = 0;
    for (const id of takenIds) {
      const match = id.match(/^CS-DEV-(\d+)$/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    }
    let nextNum = maxNum + 1;
    for (const ord of pendingOrders) {
      if (!ord.requestedName) {
        let candidate = `CS-DEV-${String(nextNum).padStart(3, '0')}`;
        while (takenIds.has(candidate)) {
          nextNum += 1;
          candidate = `CS-DEV-${String(nextNum).padStart(3, '0')}`;
        }
        map[ord.id] = candidate;
        takenIds.add(candidate);
        nextNum += 1;
      }
    }
    return map;
  })();

  const pendingUserCount = new Set(pendingOrders.map(o => o.userEmail)).size;

  const filteredUsers = users.filter(
    u =>
      u.email.toLowerCase().includes(userSearchQuery.toLowerCase()) ||
      u.username.toLowerCase().includes(userSearchQuery.toLowerCase())
  );

  const displayedUsers = users
    .filter(u => {
      const searchLower = searchQuery.toLowerCase();
      const matchesUser =
        u.email.toLowerCase().includes(searchLower) || u.username.toLowerCase().includes(searchLower);
      const matchesDevice = devices.some(
        d => d.userEmail === u.email && d.id.toLowerCase().includes(searchLower)
      );
      const matchesPendingOrder = pendingOrders.some(
        o =>
          o.userEmail === u.email &&
          (
            (o.requestedName || defaultPreviewIdMap[o.id] || 'cs-dev').toLowerCase().includes(searchLower) ||
            'belum di-acc'.includes(searchLower)
          )
      );
      return matchesUser || matchesDevice || matchesPendingOrder;
    })
    .sort((a, b) => {
      const aPending = pendingOrders.filter(o => o.userEmail === a.email).length;
      const bPending = pendingOrders.filter(o => o.userEmail === b.email).length;
      if (aPending > 0 && bPending === 0) return -1;
      if (bPending > 0 && aPending === 0) return 1;
      return 0;
    });

  const displayedDevices = (
    currentView === 'warning_devices'
      ? devices.filter(d => getDeviceStatus(d) === 'Warning')
      : devices
  ).filter(d => {
    const searchLower = searchQuery.toLowerCase();
    const deviceId = d.id.toLowerCase();
    const userEmail = (d.userEmail || '').toLowerCase();
    const status = getDeviceStatus(d).toLowerCase();
    const ppm = String(getDevicePPM(d)).toLowerCase();
    const lastActive = (d.lastActive || '').toLowerCase();
    return (
      deviceId.includes(searchLower) ||
      userEmail.includes(searchLower) ||
      status.includes(searchLower) ||
      ppm.includes(searchLower) ||
      lastActive.includes(searchLower)
    );
  });

  return (
    <div className="min-h-screen bg-[#F0F9FF] text-[#0F172A] font-sans p-3 sm:p-8 md:p-12 relative">
      <div className="max-w-6xl mx-auto">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 sm:mb-10 bg-white p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-widest text-[#0284C7] font-bold">
              PANEL ADMINISTRATOR
            </span>
            <h1 className="text-xl sm:text-3xl font-extrabold text-[#0F172A] mt-0.5">
              Admin Dashboard CarbonSense
            </h1>
            <p className="text-xs text-[#475569]">
              Manajemen Perangkat IoT ESP32, Penautan Pengguna, &amp; Kode Firmware
            </p>
          </div>
          <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:gap-3 w-full sm:w-auto">
            <button
              onClick={openAddDeviceModal}
              className="px-3.5 sm:px-4 py-2.5 bg-[#0284C7] hover:bg-[#0369A1] text-white rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5 sm:gap-2 shadow-md shadow-[#0284C7]/25"
            >
              <Plus className="w-4 h-4 shrink-0" /> <span>Tambah Device</span>
            </button>
            <button
              onClick={handleLogout}
              className="px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 sm:gap-2 border border-slate-300 bg-white hover:border-[#DC2626] text-[#475569] hover:text-[#DC2626] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" /> <span>Keluar</span>
            </button>
          </div>
        </header>

        {/* Dynamic Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6 mb-6 sm:mb-10">
          <motion.div
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setCurrentView('devices')}
            className={`p-6 bg-white border-2 rounded-3xl cursor-pointer transition-all relative overflow-hidden shadow-sm ${
              currentView === 'devices' ? 'border-[#0284C7]' : 'border-slate-200'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-[#E0F2FE] flex items-center justify-center mb-3 text-[#0284C7]">
              <Cpu className="w-6 h-6" />
            </div>
            <p className="text-3xl font-black text-[#0284C7]">{devices.length}</p>
            <p className="text-xs text-[#475569] font-bold mt-1">Total Perangkat Terdaftar</p>
            {currentView === 'devices' && (
              <motion.div layoutId="activeBorder" className="absolute bottom-0 left-0 right-0 h-1 bg-[#0284C7]" />
            )}
          </motion.div>

          <motion.div
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setCurrentView('users')}
            className={`p-6 bg-white border-2 rounded-3xl cursor-pointer transition-all relative overflow-hidden shadow-sm ${
              currentView === 'users'
                ? 'border-[#0284C7]'
                : pendingOrders.length > 0
                ? 'border-[#F59E0B]'
                : 'border-slate-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div className="w-11 h-11 rounded-2xl bg-[#E0F2FE] flex items-center justify-center text-[#0284C7]">
                <Users className="w-6 h-6" />
              </div>
              {pendingOrders.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] text-[10px] font-extrabold">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  {pendingOrders.length} Belum di-ACC
                </span>
              )}
            </div>
            <p className="text-3xl font-black text-[#0284C7]">{users.length}</p>
            <p className="text-xs text-[#475569] font-bold mt-1">Pengguna Terdaftar</p>
            {currentView === 'users' && (
              <motion.div layoutId="activeBorder" className="absolute bottom-0 left-0 right-0 h-1 bg-[#0284C7]" />
            )}
          </motion.div>

          <motion.div
            whileHover={{ scale: 1.02, y: -4 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setCurrentView('warning_devices')}
            className={`p-6 bg-[#FEF2F2] border-2 rounded-3xl cursor-pointer transition-all relative overflow-hidden shadow-sm ${
              currentView === 'warning_devices' ? 'border-[#DC2626]' : 'border-[#FECACA]'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-[#FEE2E2] flex items-center justify-center mb-3 text-[#DC2626]">
              <Activity className="w-6 h-6 animate-pulse" />
            </div>
            <p className="text-3xl font-black text-[#DC2626]">
              {devices.filter(d => getDeviceStatus(d) === 'Warning').length}
            </p>
            <p className="text-xs text-[#DC2626] font-bold mt-1">Perangkat Status Bahaya</p>
            {currentView === 'warning_devices' && (
              <motion.div layoutId="activeBorder" className="absolute bottom-0 left-0 right-0 h-1 bg-[#DC2626]" />
            )}
          </motion.div>
        </div>

        {/* Tables */}
        <AnimatePresence mode="wait">
          {currentView === 'users' ? (
            <motion.div
              key="users-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.25 }}
              className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-md"
            >
              <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A]">
                    Daftar Pengguna Terdaftar &amp; Perangkatnya
                  </h2>
                  {pendingOrders.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] text-[11px] font-extrabold">
                      <AlertTriangle className="w-3 h-3" />
                      {pendingOrders.length} Pesanan Masuk
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={fetchData}
                    className="p-2.5 sm:p-2 rounded-xl border border-slate-300 bg-[#F9FAFB] hover:bg-white hover:border-[#0284C7] text-[#475569] hover:text-[#0284C7] transition-colors cursor-pointer shrink-0"
                    title="Muat ulang daftar & pesanan masuk"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <div className="relative flex-1 sm:w-72">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#475569]" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-10 pr-9 py-2.5 sm:py-2 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white transition-colors text-base sm:text-xs text-[#0F172A]"
                      placeholder="Cari pengguna, email, device..."
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Inline Warning Banner for Unapproved Device Orders (No Modal) */}
              {pendingOrders.length > 0 && (
                <div className="px-4 sm:px-6 py-3.5 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-start gap-2.5 text-[#92400E]">
                  <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <p className="text-xs leading-relaxed">
                    <strong className="font-extrabold text-[#B45309]">Peringatan Pesanan Masuk:</strong>{' '}
                    Terdapat <strong>{pendingOrders.length} alat baru</strong> yang dipesan oleh{' '}
                    <strong>{pendingUserCount} pengguna</strong> namun <strong>belum di-ACC</strong>. Alat dengan request nama akan langsung dinamai sesuai inputan user, sedangkan yang dikosongkan akan otomatis diberi nama default (<span className="font-mono font-bold">CS-DEV-xxx</span>) saat di-ACC.
                  </p>
                </div>
              )}

              {/* Inline Feedback Banner after ACC / Reject (No Modal) */}
              {orderActionNotice && (
                <div
                  className={`px-4 sm:px-6 py-3 border-b flex items-center justify-between gap-2 text-xs font-semibold ${
                    orderActionNotice.type === 'success'
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                  }`}
                >
                  <span>{orderActionNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setOrderActionNotice(null)}
                    className="hover:opacity-70 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Mobile Cards for Users */}
              <div className="md:hidden p-3 space-y-2.5">
                {displayedUsers.map((u, i) => {
                  const userDevices = devices.filter(d => d.userEmail === u.email);
                  const userPendingOrders = pendingOrders.filter(o => o.userEmail === u.email);
                  const hasPending = userPendingOrders.length > 0;
                  const bulkBusy = Boolean(orderActionLoading[`user-${u.email}`]);
                  const firstNote = userPendingOrders.find(o => o.notes)?.notes;
                  return (
                    <div
                      key={u.id ?? i}
                      className={`p-3.5 rounded-2xl border space-y-2.5 ${
                        hasPending
                          ? 'bg-[#FFFBEB]/80 border-[#FCD34D]'
                          : 'bg-[#F9FAFB] border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-[#0F172A]">{u.username}</p>
                          <p className="text-xs font-mono text-[#475569] break-all">{u.email}</p>
                        </div>
                        {hasPending && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] text-[10px] font-extrabold shrink-0">
                            <AlertTriangle className="w-3 h-3" />
                            {userPendingOrders.length} Belum ACC
                          </span>
                        )}
                      </div>
                      <div className="pt-2 border-t border-slate-200/80 space-y-2.5">
                        {userDevices.length === 0 && !hasPending ? (
                          <span className="text-xs text-slate-400 italic">Tidak ada perangkat</span>
                        ) : (
                          <>
                            {userDevices.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {userDevices.map(d => (
                                  <span
                                    key={d.id}
                                    className="px-2 py-0.5 bg-[#E0F2FE] border border-[#0284C7]/30 text-[#0284C7] rounded-lg text-[11px] font-mono font-bold"
                                  >
                                    {d.id} ({getDeviceStatus(d)})
                                  </span>
                                ))}
                              </div>
                            )}

                            {hasPending && (
                              <div className="p-2.5 rounded-xl bg-white/90 border border-[#FCD34D] space-y-2">
                                <div className="flex items-start justify-between gap-2 flex-wrap">
                                  <p className="text-[11px] font-bold text-[#B45309] flex items-start gap-1.5">
                                    <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                                    <span>
                                      Ada {userPendingOrders.length} alat yang dipesan namun belum di-ACC untuk user ini:
                                    </span>
                                  </p>
                                  {userPendingOrders.length > 1 && (
                                    <button
                                      type="button"
                                      disabled={bulkBusy}
                                      onClick={() => handleApproveAllUserOrders(u.email)}
                                      className="px-2.5 py-1 rounded-lg bg-[#16A34A] hover:bg-green-700 text-white text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      <Check className="w-3 h-3" />
                                      {bulkBusy ? 'Memproses...' : `ACC Semua (${userPendingOrders.length})`}
                                    </button>
                                  )}
                                </div>
                                {firstNote && (
                                  <p className="text-[11px] text-[#78350F] italic">
                                    Catatan: {firstNote}
                                  </p>
                                )}
                                <div className="flex flex-col gap-1.5">
                                  {userPendingOrders.map((ord) => {
                                    const itemBusy = Boolean(orderActionLoading[`order-${ord.id}`]) || bulkBusy;
                                    const displayLabel = ord.requestedName
                                      ? ord.requestedName
                                      : `${defaultPreviewIdMap[ord.id] || 'CS-DEV-xxx'}`;
                                    return (
                                      <div
                                        key={ord.id}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7]/70 border border-[#F59E0B]/40"
                                      >
                                        <div className="min-w-0">
                                          <span className="font-mono font-bold text-[11px] text-[#92400E] block truncate">
                                            {displayLabel}
                                          </span>
                                          <span className="text-[10px] text-[#B45309]">
                                            {ord.requestedName
                                              ? 'Request user • Belum di-ACC'
                                              : 'Default otomatis • Belum di-ACC'}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            disabled={itemBusy}
                                            onClick={() => handleApproveOrder(ord)}
                                            className="px-2.5 py-1 rounded-md bg-[#16A34A] hover:bg-green-700 text-white text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                            title="ACC & daftarkan alat ini"
                                          >
                                            <Check className="w-3 h-3" />
                                            ACC
                                          </button>
                                          <button
                                            type="button"
                                            disabled={itemBusy}
                                            onClick={() => handleRejectOrder(ord)}
                                            className="p-1 rounded-md bg-white hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] cursor-pointer disabled:opacity-50"
                                            title="Tolak pesanan ini"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                {displayedUsers.length === 0 && (
                  <p className="text-center py-8 text-xs text-[#475569]">
                    {users.length === 0
                      ? 'Belum ada pengguna terdaftar.'
                      : 'Tidak ada pengguna yang cocok dengan pencarian.'}
                  </p>
                )}
              </div>
              {/* Desktop Table for Users */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[#475569] bg-[#F9FAFB] border-b border-slate-200 uppercase font-bold">
                    <tr>
                      <th className="px-6 py-4">Username</th>
                      <th className="px-6 py-4">Email</th>
                      <th className="px-6 py-4">Perangkat Dimiliki</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {displayedUsers.map((u, i) => {
                      const userDevices = devices.filter(d => d.userEmail === u.email);
                      const userPendingOrders = pendingOrders.filter(o => o.userEmail === u.email);
                      const hasPending = userPendingOrders.length > 0;
                      const bulkBusy = Boolean(orderActionLoading[`user-${u.email}`]);
                      const firstNote = userPendingOrders.find(o => o.notes)?.notes;
                      return (
                        <tr
                          key={u.id ?? i}
                          className={`transition-colors align-top ${
                            hasPending
                              ? 'bg-[#FFFBEB]/60 hover:bg-[#FEF3C7]/50'
                              : 'hover:bg-[#F0F9FF]/60'
                          }`}
                        >
                          <td className="px-6 py-4">
                            <div className="font-bold text-[#0F172A]">{u.username}</div>
                            {hasPending && (
                              <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] text-[10px] font-extrabold">
                                <AlertTriangle className="w-3 h-3" />
                                {userPendingOrders.length} Belum di-ACC
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-[#475569] font-mono">{u.email}</td>
                          <td className="px-6 py-4 space-y-2.5">
                            {userDevices.length === 0 && !hasPending ? (
                              <span className="text-slate-400 italic">Tidak ada perangkat</span>
                            ) : (
                              <>
                                {userDevices.length > 0 && (
                                  <div className="flex flex-wrap gap-2">
                                    {userDevices.map(d => (
                                      <span
                                        key={d.id}
                                        className="px-2.5 py-1 bg-[#E0F2FE] border border-[#0284C7]/30 text-[#0284C7] rounded-lg text-xs font-mono font-bold"
                                      >
                                        {d.id} ({getDeviceStatus(d)})
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {hasPending && (
                                  <div className="p-3 rounded-xl bg-white/95 border border-[#FCD34D] space-y-2">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <p className="text-[11px] font-bold text-[#B45309] flex items-center gap-1.5">
                                        <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                                        <span>
                                          Ada {userPendingOrders.length} alat yang dipesan namun belum di-ACC untuk user ini:
                                        </span>
                                      </p>
                                      {userPendingOrders.length > 1 && (
                                        <button
                                          type="button"
                                          disabled={bulkBusy}
                                          onClick={() => handleApproveAllUserOrders(u.email)}
                                          className="px-2.5 py-1 rounded-lg bg-[#16A34A] hover:bg-green-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                          {bulkBusy ? 'Memproses...' : `ACC Semua (${userPendingOrders.length})`}
                                        </button>
                                      )}
                                    </div>
                                    {firstNote && (
                                      <p className="text-[11px] text-[#78350F] italic">
                                        Catatan pesanan: {firstNote}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                      {userPendingOrders.map((ord) => {
                                        const itemBusy = Boolean(orderActionLoading[`order-${ord.id}`]) || bulkBusy;
                                        const displayLabel = ord.requestedName
                                          ? ord.requestedName
                                          : `${defaultPreviewIdMap[ord.id] || 'CS-DEV-xxx'}`;
                                        return (
                                          <div
                                            key={ord.id}
                                            className="inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1 rounded-lg bg-[#FEF3C7]/80 border border-[#F59E0B]/40"
                                          >
                                            <span className="font-mono font-bold text-xs text-[#92400E]">
                                              {displayLabel}
                                            </span>
                                            <span className="text-[10px] font-semibold text-[#B45309]">
                                              ({ord.requestedName ? 'Request User' : 'Default'} • Belum ACC)
                                            </span>
                                            <button
                                              type="button"
                                              disabled={itemBusy}
                                              onClick={() => handleApproveOrder(ord)}
                                              className="px-2 py-0.5 rounded-md bg-[#16A34A] hover:bg-green-700 text-white text-[10px] font-extrabold inline-flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50"
                                              title="ACC & daftarkan alat ini ke akun user"
                                            >
                                              <Check className="w-3 h-3" />
                                              ACC
                                            </button>
                                            <button
                                              type="button"
                                              disabled={itemBusy}
                                              onClick={() => handleRejectOrder(ord)}
                                              className="p-0.5 rounded-md bg-white hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] transition-colors cursor-pointer disabled:opacity-50"
                                              title="Tolak pesanan alat ini"
                                            >
                                              <X className="w-3 h-3" />
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {displayedUsers.length === 0 && (
                      <tr>
                        <td colSpan={3} className="text-center py-8 text-[#475569]">
                          {users.length === 0
                            ? 'Belum ada pengguna terdaftar.'
                            : 'Tidak ada pengguna yang cocok dengan pencarian.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="devices-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.25 }}
              className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-md"
            >
              <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A]">
                  {currentView === 'warning_devices'
                    ? 'Daftar Perangkat Status Bahaya'
                    : 'Daftar Perangkat Terdaftar'}
                </h2>
                <div className="relative w-full sm:w-72">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#475569]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-10 pr-9 py-2.5 sm:py-2 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white transition-colors text-base sm:text-xs text-[#0F172A]"
                    placeholder="Cari device ID, pengguna, status..."
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              {/* Mobile Cards for Devices */}
              <div className="md:hidden p-3 space-y-3">
                {displayedDevices.map((dev, i) => {
                  const st = getDeviceStatus(dev);
                  return (
                    <div key={i} className="p-3.5 rounded-2xl bg-[#F9FAFB] border border-slate-200 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-sm text-[#0284C7]">{dev.id}</span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            st === 'Online'
                              ? 'bg-[#DCFCE7] text-[#16A34A] border-[#86EFAC]'
                              : st === 'Warning'
                              ? 'bg-[#FEE2E2] text-[#DC2626] border-[#FCA5A5]'
                              : st === 'Menunggu Bind'
                              ? 'bg-[#FFEDD5] text-[#EA580C] border-[#FDBA74]'
                              : 'bg-slate-100 text-[#475569] border-slate-300'
                          }`}
                        >
                          {st}
                        </span>
                      </div>
                      <div className="text-xs space-y-1">
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475569]">Pengguna:</span>
                          <span className="font-medium text-[#0F172A] text-right break-all">
                            {dev.userEmail || <span className="text-slate-400 italic">Belum Terdaftar</span>}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475569]">PPM Terakhir:</span>
                          <span className="font-bold font-mono text-[#0F172A]">{getDevicePPM(dev)}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-[#475569]">Aktivitas:</span>
                          <span className="text-[#475569]">{dev.lastActive}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-200">
                        {(!dev.userEmail || dev.status === 'Menunggu Bind') && (
                          <>
                            <button
                              onClick={() => {
                                setSelectedDevice(dev);
                                setBindUserEmail(dev.userEmail || '');
                                setShowBindModal(true);
                              }}
                              className="p-2 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] text-[#0284C7] border border-[#0284C7]/20 cursor-pointer"
                              title="Tautkan Pengguna"
                            >
                              <UserPlus className="w-4 h-4" />
                            </button>
                            {!dev.userEmail && (
                              <button
                                onClick={() => {
                                  setSelectedDevice(dev);
                                  setShowQRModal(true);
                                }}
                                className="p-2 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] text-[#0284C7] border border-[#0284C7]/20 cursor-pointer"
                                title="Tampilkan QR Code"
                              >
                                <QrCode className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                        <button
                          onClick={() => {
                            setSelectedDevice(dev);
                            setShowSourceModal(true);
                          }}
                          className="p-2 rounded-xl bg-white hover:bg-slate-100 text-[#0F172A] border border-slate-300 cursor-pointer"
                          title="Lihat Source Code"
                        >
                          <Code className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            setEditDeviceId(dev.id);
                            setNewEditDeviceId(dev.id);
                            setEditUserEmail(dev.userEmail || '');
                            setEditStatus(getDeviceStatus(dev));
                            setEditPpm(getDevicePPM(dev));
                            setShowEditModal(true);
                          }}
                          className="p-2 rounded-xl bg-white hover:bg-[#E0F2FE] text-[#0284C7] border border-slate-300 cursor-pointer"
                          title="Edit Perangkat"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteDevice(dev.id)}
                          className="p-2 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] cursor-pointer"
                          title="Hapus Perangkat"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {displayedDevices.length === 0 && (
                  <p className="text-center py-8 text-xs text-[#475569]">
                    {devices.length === 0
                      ? 'Tidak ada perangkat terdaftar.'
                      : 'Tidak ada perangkat yang cocok dengan pencarian.'}
                  </p>
                )}
              </div>
              {/* Desktop Table for Devices */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[#475569] bg-[#F9FAFB] border-b border-slate-200 uppercase font-bold">
                    <tr>
                      <th className="px-6 py-4">Device ID</th>
                      <th className="px-6 py-4">Pengguna</th>
                      <th className="px-6 py-4">Status</th>
                      <th className="px-6 py-4">PPM Terakhir</th>
                      <th className="px-6 py-4">Aktivitas Terakhir</th>
                      <th className="px-6 py-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {displayedDevices.map((dev, i) => {
                      const st = getDeviceStatus(dev);
                      return (
                        <tr key={i} className="hover:bg-[#F0F9FF]/60 transition-colors">
                          <td className="px-6 py-4 font-mono font-bold text-[#0284C7]">{dev.id}</td>
                          <td className="px-6 py-4 font-medium text-[#0F172A]">
                            {dev.userEmail || <span className="text-slate-400 italic">Belum Terdaftar</span>}
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                                st === 'Online'
                                  ? 'bg-[#DCFCE7] text-[#16A34A] border-[#86EFAC]'
                                  : st === 'Warning'
                                  ? 'bg-[#FEE2E2] text-[#DC2626] border-[#FCA5A5]'
                                  : st === 'Menunggu Bind'
                                  ? 'bg-[#FFEDD5] text-[#EA580C] border-[#FDBA74]'
                                  : 'bg-slate-100 text-[#475569] border-slate-300'
                              }`}
                            >
                              {st}
                            </span>
                          </td>
                          <td className="px-6 py-4 font-bold text-[#0F172A]">{getDevicePPM(dev)}</td>
                          <td className="px-6 py-4 text-[#475569]">{dev.lastActive}</td>
                          <td className="px-6 py-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {(!dev.userEmail || dev.status === 'Menunggu Bind') && (
                                <>
                                  <button
                                    onClick={() => {
                                      setSelectedDevice(dev);
                                      setBindUserEmail(dev.userEmail || '');
                                      setShowBindModal(true);
                                    }}
                                    className="p-2 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] text-[#0284C7] border border-[#0284C7]/20 transition-colors cursor-pointer"
                                    title="Tautkan Pengguna"
                                  >
                                    <UserPlus className="w-4 h-4" />
                                  </button>
                                  {!dev.userEmail && (
                                    <button
                                      onClick={() => {
                                        setSelectedDevice(dev);
                                        setShowQRModal(true);
                                      }}
                                      className="p-2 rounded-xl bg-[#E0F2FE] hover:bg-[#BAE6FD] text-[#0284C7] border border-[#0284C7]/20 transition-colors cursor-pointer"
                                      title="Tampilkan QR Code"
                                    >
                                      <QrCode className="w-4 h-4" />
                                    </button>
                                  )}
                                </>
                              )}
                              <button
                                onClick={() => {
                                  setSelectedDevice(dev);
                                  setShowSourceModal(true);
                                }}
                                className="p-2 rounded-xl bg-[#F9FAFB] hover:bg-slate-100 text-[#0F172A] border border-slate-300 transition-colors cursor-pointer"
                                title="Lihat Source Code"
                              >
                                <Code className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => {
                                  setEditDeviceId(dev.id);
                                  setNewEditDeviceId(dev.id);
                                  setEditUserEmail(dev.userEmail || '');
                                  setEditStatus(getDeviceStatus(dev));
                                  setEditPpm(getDevicePPM(dev));
                                  setShowEditModal(true);
                                }}
                                className="p-2 rounded-xl bg-[#F9FAFB] hover:bg-[#E0F2FE] text-[#0284C7] border border-slate-300 transition-colors cursor-pointer"
                                title="Edit Perangkat"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteDevice(dev.id)}
                                className="p-2 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] border border-[#FECACA] transition-colors cursor-pointer"
                                title="Hapus Perangkat"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {displayedDevices.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center py-8 text-[#475569]">
                          {devices.length === 0
                            ? 'Tidak ada perangkat terdaftar.'
                            : 'Tidak ada perangkat yang cocok dengan pencarian.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bind User Modal */}
      {showBindModal && selectedDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-md overflow-hidden rounded-3xl shadow-2xl">
            <div className="p-6 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#0F172A]">Tautkan Akun ke Device</h3>
              <button
                disabled={bindSuccess}
                onClick={() => setShowBindModal(false)}
                className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              {bindSuccess ? (
                <div className="text-center py-6">
                  <CheckCircle2 className="w-16 h-16 mx-auto mb-4 text-[#16A34A]" />
                  <h4 className="text-xl font-extrabold text-[#0F172A] mb-2">Berhasil Ditautkan!</h4>
                  <p className="text-xs text-[#475569]">
                    Device <strong>{selectedDevice.id}</strong> sekarang milik <strong>{bindUserEmail}</strong>.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleBindUser} className="space-y-4">
                  <p className="text-xs text-[#475569] mb-4">
                    Pilih pengguna terdaftar untuk menautkan perangkat{' '}
                    <strong className="text-[#0284C7]">{selectedDevice.id}</strong>.
                  </p>

                  <div className="space-y-3">
                    <label className="block text-xs font-bold text-[#475569]">Pilih Akun Pengguna</label>
                    <div className="relative">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#475569]" />
                      <input
                        type="text"
                        value={userSearchQuery}
                        onChange={(e) => setUserSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white text-xs text-[#0F172A]"
                        placeholder="Cari berdasarkan username atau email..."
                      />
                    </div>

                    <div className="border border-slate-200 bg-[#F9FAFB] rounded-2xl max-h-48 overflow-y-auto divide-y divide-slate-200 p-2 space-y-1">
                      {filteredUsers.map((u) => {
                        const isSelected = bindUserEmail === u.email;
                        return (
                          <div
                            key={u.id}
                            onClick={() => setBindUserEmail(u.email)}
                            className={`p-3 rounded-xl cursor-pointer transition-all flex items-center justify-between ${
                              isSelected
                                ? 'bg-[#E0F2FE] border border-[#0284C7] text-[#0284C7]'
                                : 'hover:bg-white text-[#0F172A]'
                            }`}
                          >
                            <div className="text-left">
                              <p className="font-bold text-xs text-[#0F172A]">{u.username}</p>
                              <p className="text-[11px] text-[#475569] font-mono">{u.email}</p>
                            </div>
                            {isSelected && (
                              <span className="text-[10px] font-bold px-2 py-0.5 bg-[#0284C7] text-white rounded-md uppercase">
                                Terpilih
                              </span>
                            )}
                          </div>
                        );
                      })}
                      {filteredUsers.length === 0 && (
                        <p className="text-center py-6 text-xs text-[#475569] italic">
                          Tidak ada pengguna ditemukan.
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!bindUserEmail}
                    className={`w-full py-3 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all mt-6 flex justify-center items-center gap-2 cursor-pointer ${
                      !bindUserEmail ? 'opacity-40 cursor-not-allowed' : ''
                    }`}
                  >
                    <UserPlus className="w-4 h-4" /> Konfirmasi Penautan
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Device Modal (Auto-Generated ID + Direct Exclusive User Assignment) */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white border border-slate-200 w-full max-w-md overflow-hidden rounded-3xl shadow-2xl my-auto">
            <div className="p-6 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-[#0F172A]">Daftarkan Device Baru</h3>
                <p className="text-[11px] text-[#475569] mt-0.5">
                  ID otomatis dibuat &amp; dapat disesuaikan sesuai request user
                </p>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 max-h-[80vh] overflow-y-auto">
              <form onSubmit={handleAddDevice} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-[#475569]">
                      Device ID (Otomatis / Request User)
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewDeviceId(generateNextDeviceId(devices))}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                      title="Generate ulang Device ID otomatis"
                    >
                      <RefreshCw className="w-3 h-3" /> Auto ID
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={newDeviceId}
                    onChange={(e) => setNewDeviceId(sanitizeDeviceIdInput(e.target.value))}
                    className="w-full px-4 py-3 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white text-sm text-[#0F172A] font-mono font-bold uppercase"
                    placeholder="CS-DEV-001"
                  />
                  <p className="text-[11px] text-[#475569] mt-1.5">
                    Terisi otomatis setiap tambah alat. Anda dapat langsung mengubahnya sesuai request user (tanpa spasi).
                  </p>
                </div>

                {/* Exclusive User Assignment */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[#475569] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Daftarkan Khusus untuk User</span>
                    </label>
                    {newDeviceUserEmail && (
                      <button
                        type="button"
                        onClick={() => setNewDeviceUserEmail('')}
                        className="text-[11px] font-bold text-[#DC2626] hover:underline cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#475569]" />
                    <input
                      type="text"
                      value={addUserSearchQuery}
                      onChange={(e) => setAddUserSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white text-xs text-[#0F172A]"
                      placeholder="Cari username atau email pemesan..."
                    />
                  </div>
                  <div className="border border-slate-200 bg-[#F9FAFB] rounded-2xl max-h-36 overflow-y-auto divide-y divide-slate-200 p-1.5 space-y-1">
                    {users
                      .filter(
                        u =>
                          u.email.toLowerCase().includes(addUserSearchQuery.toLowerCase()) ||
                          u.username.toLowerCase().includes(addUserSearchQuery.toLowerCase())
                      )
                      .map(u => {
                        const isPicked = newDeviceUserEmail === u.email;
                        return (
                          <div
                            key={u.id}
                            onClick={() => setNewDeviceUserEmail(isPicked ? '' : u.email)}
                            className={`px-3 py-2 rounded-xl cursor-pointer transition-all flex items-center justify-between ${
                              isPicked
                                ? 'bg-[#E0F2FE] border border-[#0284C7]'
                                : 'hover:bg-white border border-transparent'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-xs text-[#0F172A] truncate">{u.username}</p>
                              <p className="text-[11px] text-[#475569] font-mono truncate">{u.email}</p>
                            </div>
                            {isPicked && (
                              <span className="text-[10px] font-bold px-2 py-0.5 bg-[#0284C7] text-white rounded-md uppercase shrink-0">
                                Pemilik
                              </span>
                            )}
                          </div>
                        );
                      })}
                    {users.length === 0 && (
                      <p className="text-center py-4 text-xs text-[#475569] italic">
                        Belum ada akun user terdaftar.
                      </p>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] text-[11px] text-[#0369A1] leading-relaxed">
                    {newDeviceUserEmail ? (
                      <>
                        Terkunci eksklusif untuk <strong>{newDeviceUserEmail}</strong>. Pengguna lain tidak akan bisa menautkan atau memakai Device ID ini.
                      </>
                    ) : (
                      <>
                        <strong>Proteksi Aktif:</strong> Selama belum didaftarkan ke akun user oleh Admin, tidak ada pengguna lain yang bisa mengklaim Device ID ini.
                      </>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#475569] mb-1.5">Status Awal</label>
                  <div className="grid grid-cols-3 gap-2">
                    {['Online', 'Offline', 'Warning'].map(status => (
                      <label
                        key={status}
                        className={`p-2.5 border rounded-xl text-center cursor-pointer transition-colors text-xs font-bold ${
                          newDeviceStatus === status
                            ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]'
                            : 'border-slate-200 bg-[#F9FAFB] text-[#475569]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="status"
                          value={status}
                          className="sr-only"
                          checked={newDeviceStatus === status}
                          onChange={(e) => setNewDeviceStatus(e.target.value)}
                        />
                        {status}
                      </label>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-3.5 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all mt-2 cursor-pointer shadow-md shadow-[#0284C7]/25"
                >
                  Simpan Device &amp; Tampilkan QR
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* QR Code Modal */}
      {showQRModal && selectedDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-sm overflow-hidden text-center rounded-3xl shadow-2xl">
            <div className="p-5 pb-0 flex justify-end">
              <button
                onClick={() => setShowQRModal(false)}
                className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-8 pt-2">
              <h3 className="text-lg font-extrabold text-[#0F172A] mb-2">Device Berhasil Dibuat</h3>
              <p className="text-xs text-[#475569] mb-3">
                Device ID <strong className="text-[#0284C7] font-mono">{selectedDevice.id}</strong> siap digunakan.
              </p>
              {selectedDevice.userEmail ? (
                <div className="mb-4 px-3 py-2 rounded-xl bg-[#DCFCE7] border border-[#86EFAC] text-[11px] text-[#15803D] font-semibold">
                  Terkunci eksklusif untuk: <strong className="font-mono">{selectedDevice.userEmail}</strong>
                </div>
              ) : (
                <div className="mb-4 px-3 py-2 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-[11px] text-[#C2410C] font-semibold">
                  Belum ditautkan ke user. Daftarkan email pemilik agar akun tersebut dapat mengakses alat ini.
                </div>
              )}

              <div className="bg-white p-5 rounded-2xl inline-block mb-6 border border-slate-200 shadow-sm">
                <QRCodeSVG
                  value={`${window.location.origin}/register?device=${selectedDevice.id}`}
                  size={200}
                  level="H"
                  includeMargin={false}
                />
              </div>

              <button
                onClick={() => {
                  setShowQRModal(false);
                  setShowSourceModal(true);
                }}
                className="w-full py-3 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-colors cursor-pointer"
              >
                Lihat Source Code .ino
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Source Code Modal */}
      {showSourceModal && selectedDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden rounded-3xl shadow-2xl">
            <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-[#F9FAFB]">
              <div>
                <h3 className="text-lg font-extrabold text-[#0F172A]">Source Code Firmware `.ino`</h3>
                <p className="text-xs text-[#475569] mt-0.5">
                  Kode khusus untuk perangkat: <strong className="text-[#0284C7]">{selectedDevice.id}</strong>
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  onClick={handleCopySourceCode}
                  className={`px-4 py-2 border rounded-xl flex items-center gap-2 text-xs font-bold transition-colors cursor-pointer ${
                    copied
                      ? 'bg-[#DCFCE7] border-[#16A34A] text-[#16A34A]'
                      : 'bg-white border-slate-300 text-[#0F172A] hover:border-[#0284C7]'
                  }`}
                >
                  {copied ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" /> Tersalin!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" /> Salin Kode
                    </>
                  )}
                </button>
                <button
                  onClick={() => setShowSourceModal(false)}
                  className="p-2 border border-slate-300 bg-white text-[#475569] hover:text-[#0F172A] rounded-xl cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-6 bg-slate-900 font-mono text-xs text-sky-200">
              <pre>
                <code>
                  {TEMPLATE_SOURCE_CODE.replace(/\{\{DEVICE_NAME\}\}/g, selectedDevice.id)
                    .replace(/\{\{USER_EMAIL\}\}/g, selectedDevice.userEmail || 'Belum Terhubung')
                    .split('\n')
                    .map((line, i) => (
                      <div key={i} className="hover:bg-slate-800/70 px-2 py-0.5 rounded flex">
                        <span className="w-8 text-slate-500 select-none border-r border-slate-700 mr-4 text-right pr-2">
                          {i + 1}
                        </span>
                        <span
                          className={
                            line.includes('API_KEY') ||
                            line.includes('DATABASE_URL') ||
                            line.includes(selectedDevice.id)
                              ? 'text-sky-400 font-bold'
                              : ''
                          }
                        >
                          {line}
                        </span>
                      </div>
                    ))}
                </code>
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Edit Device Modal (Supports Renaming Device ID per User Request + Owner Lock) */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white border border-slate-200 w-full max-w-md overflow-hidden rounded-3xl shadow-2xl my-auto">
            <div className="p-6 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-[#0F172A]">Edit Device: {editDeviceId}</h3>
                <p className="text-[11px] text-[#475569] mt-0.5">
                  Ganti Device ID sesuai request user atau ubah pemilik terdaftar
                </p>
              </div>
              <button
                onClick={() => setShowEditModal(false)}
                className="text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 max-h-[80vh] overflow-y-auto">
              <form onSubmit={handleEditDeviceSubmit} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-[#475569]">
                      Device ID (Ganti Sesuai Request User)
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewEditDeviceId(generateNextDeviceId(devices))}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0284C7] hover:underline cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Auto ID
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={newEditDeviceId}
                    onChange={(e) => setNewEditDeviceId(sanitizeDeviceIdInput(e.target.value))}
                    className="w-full px-4 py-2.5 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white font-mono font-bold text-sm text-[#0F172A] uppercase"
                  />
                  {newEditDeviceId && newEditDeviceId !== editDeviceId && (
                    <p className="text-[11px] text-[#0284C7] font-semibold mt-1">
                      ID akan diubah dari <span className="font-mono">{editDeviceId}</span> &rarr;{' '}
                      <span className="font-mono">{newEditDeviceId}</span> (Database, riwayat log, &amp; Firebase ikut disinkronkan).
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[#475569] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Pemilik Terdaftar (Eksklusif)</span>
                    </label>
                    {editUserEmail && (
                      <button
                        type="button"
                        onClick={() => setEditUserEmail('')}
                        className="text-[11px] font-bold text-[#DC2626] hover:underline cursor-pointer"
                      >
                        Unbind / Lepas
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={editUserEmail}
                    onChange={(e) => setEditUserEmail(e.target.value)}
                    className="w-full px-4 py-2 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white text-xs font-mono text-[#0F172A]"
                    placeholder="Kosongkan untuk unbind, atau pilih user di bawah..."
                  />
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#475569]" />
                    <input
                      type="text"
                      value={editUserSearchQuery}
                      onChange={(e) => setEditUserSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#0284C7] text-[11px] text-[#0F172A]"
                      placeholder="Filter daftar user terdaftar..."
                    />
                  </div>
                  <div className="border border-slate-200 bg-[#F9FAFB] rounded-xl max-h-28 overflow-y-auto divide-y divide-slate-200 p-1">
                    {users
                      .filter(
                        u =>
                          u.email.toLowerCase().includes(editUserSearchQuery.toLowerCase()) ||
                          u.username.toLowerCase().includes(editUserSearchQuery.toLowerCase())
                      )
                      .map(u => {
                        const isSelected = editUserEmail === u.email;
                        return (
                          <div
                            key={u.id}
                            onClick={() => setEditUserEmail(u.email)}
                            className={`px-2.5 py-1.5 rounded-lg cursor-pointer flex items-center justify-between text-xs ${
                              isSelected ? 'bg-[#E0F2FE] text-[#0284C7] font-bold' : 'hover:bg-white text-[#0F172A]'
                            }`}
                          >
                            <span className="truncate">
                              {u.username} <span className="text-[10px] font-mono text-[#475569]">({u.email})</span>
                            </span>
                            {isSelected && <span className="text-[10px] font-bold shrink-0">✓</span>}
                          </div>
                        );
                      })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#475569] mb-1.5">Status Perangkat</label>
                  <div className="grid grid-cols-3 gap-2">
                    {['Online', 'Offline', 'Warning'].map(status => (
                      <label
                        key={status}
                        className={`p-2.5 border rounded-xl text-center cursor-pointer transition-colors text-xs font-bold ${
                          editStatus === status
                            ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0284C7]'
                            : 'border-slate-200 bg-[#F9FAFB] text-[#475569]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="editStatus"
                          value={status}
                          className="sr-only"
                          checked={editStatus === status}
                          onChange={(e) => setEditStatus(e.target.value)}
                        />
                        {status}
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#475569] mb-1.5">
                    Kadar CO (PPM) Terakhir
                  </label>
                  <input
                    type="text"
                    required
                    value={editPpm}
                    onChange={(e) => setEditPpm(e.target.value)}
                    className="w-full px-4 py-2.5 bg-[#F9FAFB] border border-slate-300 rounded-xl focus:outline-none focus:border-[#0284C7] focus:bg-white text-sm text-[#0F172A]"
                    placeholder="Contoh: 450 atau --"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-3.5 bg-[#0284C7] hover:bg-[#0369A1] text-white font-extrabold text-xs rounded-xl transition-all mt-2 cursor-pointer shadow-md shadow-[#0284C7]/25"
                >
                  Simpan Perubahan
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
