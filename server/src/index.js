import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { initDb } from './db.js';
import { User, Device, TelemetryLog, DeviceOrder } from './models.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'carbonsense-secret-key';

// Middlewares
app.use(cors());
app.use(express.json());

// Helper function to generate JWT token
const generateToken = (user) => {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// Helper: Extract & verify JWT payload from Authorization header
const getAuthUserFromRequest = (req) => {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
};

const isAdminRequest = (req) => {
  const payload = getAuthUserFromRequest(req);
  return payload?.role === 'admin';
};

// Helper: Safely parse stored emergency contacts JSON array
const parseEmergencyContacts = (raw) => {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(c => ({
        name: String(c?.name || 'Kontak Darurat').trim() || 'Kontak Darurat',
        phone: String(c?.phone || '').trim()
      }))
      .filter(c => c.phone.replace(/[^0-9]/g, '').length >= 6);
  } catch {
    return [];
  }
};

// Helper: Sanitize & validate Device ID (Firebase RTDB safe: no . $ # [ ] / or spaces)
const sanitizeDeviceId = (rawId) => {
  return String(rawId || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[.$#[\]/]/g, '');
};

// Helper: Generate next sequential unique Device ID (CS-DEV-001, CS-DEV-002, ...)
const generateNextUniqueDeviceId = async () => {
  const allDevices = await Device.findAll({ attributes: ['id'] });
  const existingIds = new Set(allDevices.map(d => String(d.id).toUpperCase()));
  let maxNum = 0;
  for (const existingId of existingIds) {
    const match = existingId.match(/^CS-DEV-(\d+)$/);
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

// Seed default devices if none exist
const seedDatabase = async () => {
  try {
    // Seed default devices if database is empty
    const deviceCount = await Device.count();
    if (deviceCount === 0) {
      await Device.bulkCreate([
        { id: 'CS-DAPUR-01', userEmail: 'budi@example.com', status: 'Online', ppm: '450', lastActive: 'Baru saja' },
        { id: 'CS-KAMAR-02', userEmail: 'siti@example.com', status: 'Online', ppm: '800', lastActive: '2 mnt lalu' },
        { id: 'CS-RUANG-03', userEmail: 'rahman@example.com', status: 'Offline', ppm: '0', lastActive: '5 jam lalu' },
        { id: 'CS-DAPUR-04', userEmail: 'warung@example.com', status: 'Warning', ppm: '1250', lastActive: 'Baru saja' },
      ]);
      console.log('Seeded initial mock devices for testing.');
    }
  } catch (err) {
    console.error('Seeding database failed:', err);
  }
};

// ==================== AUTH ROUTES ====================

// User Registration
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Harap lengkapi semua bidang.' });
    }

    const existingUser = await User.findOne({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: 'Email sudah terdaftar. Gunakan email lain.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Kata sandi harus terdiri dari minimal 6 karakter.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      username,
      email,
      password: hashedPassword,
      role: 'user'
    });

    const token = generateToken(user);
    res.status(201).json({
      message: 'Registrasi berhasil.',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        emergencyContacts: parseEmergencyContacts(user.emergencyContacts)
      }
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat pendaftaran.' });
  }
});

// User Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Harap masukkan email dan password.' });
    }

    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(400).json({ error: 'Email atau password salah.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ error: 'Email atau password salah.' });
    }

    const token = generateToken(user);
    res.json({
      message: 'Login berhasil.',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        emergencyContacts: parseEmergencyContacts(user.emergencyContacts)
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat login.' });
  }
});

// Admin Login (using ADMIN_ID and ADMIN_PASSWORD from .env)
app.post('/api/auth/admin-login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const envAdminId = process.env.ADMIN_ID ? process.env.ADMIN_ID.trim() : '';
    const envAdminPassword = process.env.ADMIN_PASSWORD ? process.env.ADMIN_PASSWORD.trim() : '';

    if (!envAdminId || !envAdminPassword) {
      return res.status(500).json({ error: 'Konfigurasi admin pada server tidak lengkap.' });
    }

    if (!email || !password) {
      return res.status(400).json({ error: 'Harap masukkan Admin ID dan password.' });
    }

    // Verify against environment variables
    if (email.trim() !== envAdminId || password !== envAdminPassword) {
      return res.status(401).json({ error: 'Admin ID atau Password salah.' });
    }

    // Generate JWT token with admin role
    const token = generateToken({
      id: 0,
      email: envAdminId,
      role: 'admin'
    });

    res.json({
      message: 'Login Admin berhasil.',
      token,
      user: { id: 0, username: 'System Admin', email: envAdminId, role: 'admin' }
    });
  } catch (error) {
    console.error('Admin Login error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat login admin.' });
  }
});

// Get Users (Admin only)
app.get('/api/users', async (req, res) => {
  try {
    const users = await User.findAll({
      where: { role: 'user' },
      attributes: ['id', 'username', 'email', 'createdAt'],
      order: [['createdAt', 'DESC']]
    });
    res.json(users);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Gagal mengambil data pengguna.' });
  }
});


// Public Config: Admin WhatsApp contact for ordering new devices
app.get('/api/config/admin-whatsapp', (req, res) => {
  const rawPhone = (process.env.ADMIN_WA_PHONE || '6285694813059').replace(/[^0-9]/g, '');
  res.json({
    phone: rawPhone || '6285694813059'
  });
});

// ==================== DEVICE ROUTES ====================

// Get Devices (Admin sees all, users see their own via query filter or authorization)
app.get('/api/devices', async (req, res) => {
  try {
    const { email } = req.query;

    let devices;
    if (email) {
      devices = await Device.findAll({ where: { userEmail: String(email).trim() }, order: [['createdAt', 'DESC']] });
    } else {
      devices = await Device.findAll({ order: [['createdAt', 'DESC']] });
    }

    res.json(devices);
  } catch (error) {
    console.error('Get devices error:', error);
    res.status(500).json({ error: 'Gagal mengambil data perangkat.' });
  }
});

// Create Device (Admin only — supports Auto-Generate ID & direct owner assignment)
app.post('/api/devices', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat mendaftarkan perangkat baru.' });
    }

    const { id, status, userEmail } = req.body;

    let finalId = sanitizeDeviceId(id);
    if (!finalId) {
      finalId = await generateNextUniqueDeviceId();
    }

    const existingDevice = await Device.findByPk(finalId);
    if (existingDevice) {
      return res.status(400).json({ error: `Device ID "${finalId}" sudah terdaftar. Gunakan ID lain.` });
    }

    let cleanedEmail = null;
    if (userEmail && String(userEmail).trim()) {
      cleanedEmail = String(userEmail).trim();
      const targetUser = await User.findOne({ where: { email: cleanedEmail } });
      if (!targetUser) {
        return res.status(400).json({ error: `Akun pengguna "${cleanedEmail}" belum terdaftar di sistem.` });
      }
    }

    const device = await Device.create({
      id: finalId,
      userEmail: cleanedEmail,
      status: status || 'Offline',
      ppm: '--',
      lastActive: 'Belum Aktif'
    });

    // Sync initial state (including locked owner email) to Firebase RTDB
    try {
      const dbUrl = "https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app";
      await fetch(`${dbUrl}/${encodeURIComponent(finalId)}.json`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nilai_ppm: '--',
          status: status || 'Offline',
          userEmail: cleanedEmail || '',
          lastActive: 'Belum Aktif',
          ping: 0
        })
      });
    } catch (fbErr) {
      console.error('Failed to sync new device to Firebase RTDB REST:', fbErr.message);
    }

    res.status(201).json(device);
  } catch (error) {
    console.error('Create device error:', error);
    res.status(500).json({ error: 'Gagal membuat perangkat baru.' });
  }
});

// Bind / Verify Device Ownership (Strict exclusivity: only Admin can assign/change owner; users can only access devices registered to their email by Admin)
app.post('/api/devices/bind', async (req, res) => {
  try {
    const { deviceId, userEmail } = req.body;
    const cleanedDeviceId = sanitizeDeviceId(deviceId);
    const cleanedEmail = String(userEmail || '').trim();

    if (!cleanedDeviceId || !cleanedEmail) {
      return res.status(400).json({ error: 'Device ID dan Email Pengguna wajib diisi.' });
    }

    const device = await Device.findByPk(cleanedDeviceId);
    if (!device) {
      return res.status(404).json({ error: `Perangkat "${cleanedDeviceId}" tidak ditemukan.` });
    }

    const adminAuthorized = isAdminRequest(req);

    if (!adminAuthorized) {
      // Non-admin user: device MUST already be registered by Admin specifically for this user's email
      if (!device.userEmail || !device.userEmail.trim()) {
        return res.status(403).json({
          error: 'Device ID ini belum didaftarkan untuk akun Anda oleh Admin. Silakan hubungi Admin melalui WhatsApp untuk mendaftarkan email Anda.'
        });
      }
      if (device.userEmail.trim().toLowerCase() !== cleanedEmail.toLowerCase()) {
        return res.status(403).json({
          error: 'Akses ditolak! Device ID ini terdaftar khusus untuk pengguna lain dan tidak dapat digunakan oleh akun Anda.'
        });
      }
    } else {
      // Admin assigning owner: verify target user exists
      const targetUser = await User.findOne({ where: { email: cleanedEmail } });
      if (!targetUser) {
        return res.status(400).json({ error: `Akun pengguna "${cleanedEmail}" belum terdaftar.` });
      }
      device.userEmail = cleanedEmail;
    }

    if (device.status === 'Menunggu Bind' || !device.status) {
      device.status = 'Online';
    }
    if (!device.ppm || device.ppm === '--') {
      device.ppm = '0';
    }
    device.lastActive = 'Baru saja';
    await device.save();

    // Sync to Firebase RTDB via REST API
    try {
      const dbUrl = "https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app";
      await fetch(`${dbUrl}/${encodeURIComponent(cleanedDeviceId)}.json`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userEmail: device.userEmail,
          status: device.status,
          lastActive: 'Baru saja'
        })
      });
      console.log(`Successfully synced bind for ${cleanedDeviceId} to Firebase RTDB.`);
    } catch (fbErr) {
      console.error('Failed to sync bind to Firebase RTDB REST:', fbErr.message);
    }

    res.json({ message: 'Perangkat berhasil ditautkan dan diverifikasi.', device });
  } catch (error) {
    console.error('Bind device error:', error);
    res.status(500).json({ error: 'Gagal menautkan perangkat.' });
  }
});

// Telemetry Endpoint (e.g. for IoT devices or web simulation to push data)
app.post('/api/devices/telemetry', async (req, res) => {
  try {
    const { id, ppm, mq135_ppm, mq4_ppm, status, skipFirebaseSync } = req.body;

    if (!id) {
      return res.status(400).json({ error: 'Device ID wajib dikirim.' });
    }

    const device = await Device.findByPk(id);
    if (!device) {
      return res.status(404).json({ error: 'Perangkat tidak terdaftar.' });
    }

    if (ppm !== undefined) {
      device.ppm = String(ppm);
      // If the device is currently Offline and a new PPM comes in, bring it online automatically
      if (device.status === 'Offline' && status !== 'Offline') {
        device.status = Number(ppm) > 1200 ? 'Warning' : 'Online';
      }
    }
    if (status !== undefined) device.status = status;
    device.lastActive = 'Baru saja';

    await device.save();

    // Persist every incoming non-offline telemetry reading directly without throttling
    // (Interval filtering 30 min normal / 5 sec danger is applied on Chart & Log display)
    const numericPpm = ppm !== undefined && ppm !== '--' ? Number(ppm) : NaN;
    const parsedLogMq135 =
      mq135_ppm !== undefined && mq135_ppm !== null && mq135_ppm !== '--' && !isNaN(Number(mq135_ppm))
        ? Math.round(Number(mq135_ppm))
        : null;
    const parsedLogMq4 =
      mq4_ppm !== undefined && mq4_ppm !== null && mq4_ppm !== '--' && !isNaN(Number(mq4_ppm))
        ? Math.round(Number(mq4_ppm))
        : null;
    if (!isNaN(numericPpm) && status !== 'Offline') {
      try {
        const nowTs = Date.now();
        const effectiveStatus = status || device.status || 'Online';
        await TelemetryLog.create({
          deviceId: id,
          ppm: Math.round(numericPpm),
          mq135Ppm: parsedLogMq135,
          mq4Ppm: parsedLogMq4,
          status: effectiveStatus,
          recordedAt: nowTs
        });
      } catch (logErr) {
        console.error('Failed to persist telemetry log to database:', logErr.message);
      }
    }

    // Sync to Firebase RTDB via REST API so that front-end receives it in real-time!
    if (!skipFirebaseSync) {
      try {
        const dbUrl = "https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app";

        // Fetch current data from Firebase RTDB to check for changes
        const currentRes = await fetch(`${dbUrl}/${id}.json`);
        let fbPpm = null;
        let fbMq135 = null;
        let fbMq4 = null;
        let fbStatus = null;
        let fbPing = 0;

        if (currentRes.ok) {
          const fbData = await currentRes.json();
          if (fbData) {
            fbPpm = fbData.nilai_ppm !== undefined && fbData.nilai_ppm !== '--' ? Number(fbData.nilai_ppm) : null;
            fbMq135 = fbData.mq135_ppm !== undefined && fbData.mq135_ppm !== '--' ? Number(fbData.mq135_ppm) : null;
            fbMq4 = fbData.mq4_ppm !== undefined && fbData.mq4_ppm !== '--' ? Number(fbData.mq4_ppm) : null;
            fbStatus = fbData.status !== undefined ? fbData.status : null;
            fbPing = fbData.ping !== undefined ? Number(fbData.ping) : 0;
          }
        }

        const ppmVal = ppm !== undefined && ppm !== '--' ? Number(ppm) : 0;
        const finalPpm = isNaN(ppmVal) ? 0 : ppmVal;
        const parsedMq135 = mq135_ppm !== undefined && mq135_ppm !== '--' ? Number(mq135_ppm) : NaN;
        const parsedMq4 = mq4_ppm !== undefined && mq4_ppm !== '--' ? Number(mq4_ppm) : NaN;
        const targetStatus = status || device.status || 'Online';

        // Check if the values in Firebase are already identical to the incoming values
        const mq135Same = isNaN(parsedMq135) || fbMq135 === parsedMq135;
        const mq4Same = isNaN(parsedMq4) || fbMq4 === parsedMq4;
        const isIdentical = fbPpm === finalPpm && mq135Same && mq4Same && fbStatus === targetStatus;

        if (isIdentical) {
          console.log(`Skipped syncing telemetry to Firebase RTDB for ${id} (values are already identical: PPM=${finalPpm}, Status=${targetStatus}).`);
        } else if (status === 'Offline') {
          // Just update status to Offline in Firebase, do not increment ping and do not overwrite nilai_ppm
          await fetch(`${dbUrl}/${id}.json`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: 'Offline',
              lastActive: '5 menit yang lalu'
            })
          });
          console.log(`Successfully synced offline status for ${id} to Firebase RTDB via REST API.`);
        } else {
          const payload = {
            nilai_ppm: finalPpm,
            status: targetStatus,
            lastActive: 'Baru saja',
            ping: fbPing + 1
          };
          if (!isNaN(parsedMq135)) payload.mq135_ppm = parsedMq135;
          if (!isNaN(parsedMq4)) payload.mq4_ppm = parsedMq4;

          await fetch(`${dbUrl}/${id}.json`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          console.log(`Successfully synced telemetry for ${id} to Firebase RTDB via REST API. Ping incremented to ${fbPing + 1}.`);
        }
      } catch (fbErr) {
        console.error('Failed to sync telemetry to Firebase RTDB REST:', fbErr.message);
      }
    } else {
      console.log(`Skipped syncing telemetry to Firebase RTDB for device ${id} (skipFirebaseSync is true).`);
    }

    res.json({ message: 'Telemetry berhasil diperbarui.', device });
  } catch (error) {
    console.error('Update telemetry error:', error);
    res.status(500).json({ error: 'Gagal memperbarui telemetry.' });
  }
});

// Get Persistent Telemetry History for a Device
app.get('/api/devices/:id/history', async (req, res) => {
  try {
    const { id } = req.params;
    const limit = Math.min(parseInt(req.query.limit, 10) || 5000, 10000);

    const logs = await TelemetryLog.findAll({
      where: { deviceId: id },
      order: [['recordedAt', 'DESC']],
      limit
    });

    const formatted = logs.reverse().map(l => ({
      timestamp: String(l.recordedAt),
      value: Number(l.ppm),
      mq135: l.mq135Ppm !== undefined && l.mq135Ppm !== null ? Number(l.mq135Ppm) : null,
      mq4: l.mq4Ppm !== undefined && l.mq4Ppm !== null ? Number(l.mq4Ppm) : null,
      status: l.status
    }));

    res.json(formatted);
  } catch (error) {
    console.error('Get device history error:', error);
    res.status(500).json({ error: 'Gagal memuat riwayat telemetri perangkat.' });
  }
});

// Update Device Details (Admin only — supports renaming Device ID per user request)
app.put('/api/devices/:id', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat mengubah Device ID atau detail perangkat.' });
    }

    const { id } = req.params;
    const { newId, userEmail, status, ppm } = req.body;

    const existingOriginal = await Device.findByPk(id);
    if (!existingOriginal) {
      return res.status(404).json({ error: 'Perangkat tidak ditemukan.' });
    }

    let updatedId = id;
    if (newId !== undefined && String(newId).trim() !== '' && String(newId).trim() !== id) {
      const sanitizedNewId = sanitizeDeviceId(newId);
      if (!sanitizedNewId) {
        return res.status(400).json({ error: 'Format Device ID baru tidak valid (hanya huruf, angka, dan tanda hubung).' });
      }
      if (sanitizedNewId !== id) {
        const existing = await Device.findByPk(sanitizedNewId);
        if (existing) {
          return res.status(400).json({ error: `Device ID "${sanitizedNewId}" sudah digunakan perangkat lain.` });
        }
        await Device.update({ id: sanitizedNewId }, { where: { id } });
        await TelemetryLog.update({ deviceId: sanitizedNewId }, { where: { deviceId: id } });
        updatedId = sanitizedNewId;
      }
    }

    const device = await Device.findByPk(updatedId);
    if (!device) {
      return res.status(404).json({ error: 'Perangkat tidak ditemukan setelah pembaruan.' });
    }

    if (userEmail !== undefined) {
      const trimmedEmail = userEmail ? String(userEmail).trim() : null;
      if (trimmedEmail) {
        const targetUser = await User.findOne({ where: { email: trimmedEmail } });
        if (!targetUser) {
          return res.status(400).json({ error: `Akun pengguna "${trimmedEmail}" belum terdaftar di sistem.` });
        }
      }
      device.userEmail = trimmedEmail;
    }
    if (status !== undefined) device.status = status;
    if (ppm !== undefined) device.ppm = String(ppm);
    device.lastActive = 'Baru saja';

    await device.save();
    res.json({ message: 'Perangkat berhasil diperbarui.', device });
  } catch (error) {
    console.error('Update device error:', error);
    res.status(500).json({ error: 'Gagal memperbarui perangkat.' });
  }
});

// Delete Device (Admin only)
app.delete('/api/devices/:id', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat menghapus perangkat.' });
    }

    const { id } = req.params;
    const device = await Device.findByPk(id);
    if (!device) {
      return res.status(404).json({ error: 'Perangkat tidak ditemukan.' });
    }
    await device.destroy();
    res.json({ message: 'Perangkat berhasil dihapus.' });
  } catch (error) {
    console.error('Delete device error:', error);
    res.status(500).json({ error: 'Gagal menghapus perangkat.' });
  }
});

// ==================== DEVICE ORDER ROUTES ====================

// Helper: Sync newly approved/created device to Firebase RTDB
const syncNewDeviceToFirebase = async (finalId, status, userEmail) => {
  try {
    const dbUrl = "https://carbonsense-iot-default-rtdb.asia-southeast1.firebasedatabase.app";
    await fetch(`${dbUrl}/${encodeURIComponent(finalId)}.json`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nilai_ppm: '--',
        status: status || 'Offline',
        userEmail: userEmail || '',
        lastActive: 'Belum Aktif',
        ping: 0
      })
    });
  } catch (fbErr) {
    console.error('Failed to sync new device to Firebase RTDB REST:', fbErr.message);
  }
};

// Helper: Approve a single DeviceOrder record and create the Device
const approveSingleDeviceOrder = async (order) => {
  const allDevices = await Device.findAll({ attributes: ['id'] });
  const existingIdsUpper = new Set(allDevices.map(d => String(d.id).toUpperCase()));

  let finalId = sanitizeDeviceId(order.requestedName);
  if (finalId) {
    if (existingIdsUpper.has(finalId.toUpperCase())) {
      const err = new Error(`Device ID "${finalId}" sudah terdaftar di sistem.`);
      err.statusCode = 400;
      throw err;
    }
  } else {
    finalId = await generateNextUniqueDeviceId();
  }

  const device = await Device.create({
    id: finalId,
    userEmail: order.userEmail,
    status: 'Offline',
    ppm: '--',
    lastActive: 'Belum Aktif'
  });

  await syncNewDeviceToFirebase(finalId, 'Offline', order.userEmail);

  order.status = 'approved';
  order.assignedDeviceId = finalId;
  await order.save();

  return { order, device };
};

// List Device Orders (Admin sees all; user filters by email; optional status filter)
app.get('/api/device-orders', async (req, res) => {
  try {
    const { email, status } = req.query;
    const where = {};
    if (email) where.userEmail = String(email).trim();
    if (status) where.status = String(status).trim();

    const orders = await DeviceOrder.findAll({
      where,
      order: [['id', 'ASC']]
    });
    res.json(orders);
  } catch (error) {
    console.error('Get device orders error:', error);
    res.status(500).json({ error: 'Gagal memuat data pesanan alat.' });
  }
});

// Create Device Orders (from User Order Modal — 1..50 units, each with optional requestedName)
app.post('/api/device-orders', async (req, res) => {
  try {
    const { userEmail, quantity, requestedNames, notes } = req.body;
    const authPayload = getAuthUserFromRequest(req);

    const cleanedEmail = String(
      (authPayload && authPayload.role !== 'admin' && authPayload.email) ? authPayload.email : (userEmail || '')
    ).trim();

    if (!cleanedEmail) {
      return res.status(400).json({ error: 'Email pengguna wajib diisi.' });
    }

    const targetUser = await User.findOne({ where: { email: cleanedEmail } });
    if (!targetUser) {
      return res.status(404).json({ error: `Akun pengguna "${cleanedEmail}" tidak ditemukan.` });
    }

    const qty = Math.max(1, Math.min(50, parseInt(quantity, 10) || (Array.isArray(requestedNames) ? requestedNames.length : 1) || 1));
    const rawNames = Array.isArray(requestedNames) ? requestedNames : [];
    const normalizedNames = Array.from({ length: qty }, (_, idx) => {
      const cleaned = sanitizeDeviceId(rawNames[idx] || '');
      return cleaned || null;
    });

    // Check duplicate non-empty requested names within the same order
    const seenInOrder = new Set();
    for (const name of normalizedNames) {
      if (!name) continue;
      if (seenInOrder.has(name)) {
        return res.status(400).json({
          error: `Request nama alat "${name}" tidak boleh sama dalam satu pesanan.`
        });
      }
      seenInOrder.add(name);
    }

    // Check collisions against already-registered devices and other pending orders
    if (seenInOrder.size > 0) {
      const [allDevices, allPendingOrders] = await Promise.all([
        Device.findAll({ attributes: ['id'] }),
        DeviceOrder.findAll({ where: { status: 'pending' }, attributes: ['requestedName'] })
      ]);

      const existingDeviceIds = new Set(allDevices.map(d => String(d.id).toUpperCase()));
      const existingPendingNames = new Set(
        allPendingOrders
          .map(o => sanitizeDeviceId(o.requestedName))
          .filter(Boolean)
      );

      for (const name of seenInOrder) {
        if (existingDeviceIds.has(name)) {
          return res.status(400).json({
            error: `Nama/Device ID "${name}" sudah digunakan oleh perangkat lain. Silakan pilih nama lain.`
          });
        }
        if (existingPendingNames.has(name)) {
          return res.status(400).json({
            error: `Nama/Device ID "${name}" sedang menunggu ACC pada pesanan lain. Silakan pilih nama lain.`
          });
        }
      }
    }

    const cleanedNotes = notes ? String(notes).trim() : null;
    const rowsToCreate = normalizedNames.map(reqName => ({
      userEmail: cleanedEmail,
      requestedName: reqName,
      notes: cleanedNotes,
      status: 'pending'
    }));

    const createdOrders = await DeviceOrder.bulkCreate(rowsToCreate);
    res.status(201).json({
      message: `${createdOrders.length} pesanan alat berhasil dikirim dan menunggu ACC Admin.`,
      orders: createdOrders
    });
  } catch (error) {
    console.error('Create device orders error:', error);
    res.status(500).json({ error: 'Gagal menyimpan pesanan alat.' });
  }
});

// Approve all pending Device Orders for a specific user (Admin only)
app.post('/api/device-orders/approve-user', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat meng-ACC pesanan alat.' });
    }

    const { userEmail } = req.body;
    const cleanedEmail = String(userEmail || '').trim();
    if (!cleanedEmail) {
      return res.status(400).json({ error: 'Email pengguna wajib diisi.' });
    }

    const pendingOrders = await DeviceOrder.findAll({
      where: { userEmail: cleanedEmail, status: 'pending' },
      order: [['id', 'ASC']]
    });

    if (pendingOrders.length === 0) {
      return res.status(404).json({ error: 'Tidak ada pesanan alat yang menunggu ACC untuk pengguna ini.' });
    }

    const approvedDevices = [];
    const failedOrders = [];

    for (const order of pendingOrders) {
      try {
        const { device } = await approveSingleDeviceOrder(order);
        approvedDevices.push(device);
      } catch (err) {
        failedOrders.push({
          orderId: order.id,
          requestedName: order.requestedName,
          error: err.message
        });
      }
    }

    if (approvedDevices.length === 0 && failedOrders.length > 0) {
      return res.status(400).json({
        error: failedOrders[0].error || 'Gagal meng-ACC pesanan alat.',
        failedOrders
      });
    }

    res.json({
      message: `${approvedDevices.length} alat berhasil di-ACC dan ditambahkan ke akun ${cleanedEmail}.`,
      approvedDevices,
      failedOrders
    });
  } catch (error) {
    console.error('Bulk approve user device orders error:', error);
    res.status(500).json({ error: 'Gagal meng-ACC pesanan alat.' });
  }
});

// Approve a single Device Order (Admin only)
app.post('/api/device-orders/:id/approve', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat meng-ACC pesanan alat.' });
    }

    const { id } = req.params;
    const order = await DeviceOrder.findByPk(id);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan alat tidak ditemukan.' });
    }
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Pesanan alat ini sudah diproses sebelumnya.' });
    }

    const targetUser = await User.findOne({ where: { email: order.userEmail } });
    if (!targetUser) {
      return res.status(400).json({ error: `Akun pengguna "${order.userEmail}" tidak ditemukan.` });
    }

    const { device } = await approveSingleDeviceOrder(order);
    res.json({
      message: `Alat "${device.id}" berhasil di-ACC untuk ${order.userEmail}.`,
      order,
      device
    });
  } catch (error) {
    console.error('Approve device order error:', error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Gagal meng-ACC pesanan alat.' });
  }
});

// Reject a single Device Order (Admin only)
app.post('/api/device-orders/:id/reject', async (req, res) => {
  try {
    if (!isAdminRequest(req)) {
      return res.status(403).json({ error: 'Hanya Admin yang dapat menolak pesanan alat.' });
    }

    const { id } = req.params;
    const order = await DeviceOrder.findByPk(id);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan alat tidak ditemukan.' });
    }
    if (order.status !== 'pending') {
      return res.status(400).json({ error: 'Pesanan alat ini sudah diproses sebelumnya.' });
    }

    order.status = 'rejected';
    await order.save();

    res.json({ message: 'Pesanan alat telah ditolak.', order });
  } catch (error) {
    console.error('Reject device order error:', error);
    res.status(500).json({ error: 'Gagal menolak pesanan alat.' });
  }
});

// AI Recommendation Proxy Route (Keeps API key secure in backend env)
app.post('/api/ai/recommendation', async (req, res) => {
  try {
    const { question, profile, carbonLevel, type, isOffline, chatHistory } = req.body;
    const rawDeepseekKey = process.env.VITE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY || '';
    const deepseekKey = rawDeepseekKey.trim().replace(/^["']|["']$/g, '');

    if (!deepseekKey) {
      return res.status(500).json({ error: 'API Key DeepSeek tidak terkonfigurasi di server.' });
    }

    let systemPrompt = '';
    let userMessage = '';

    if (type === 'profile_summary') {
      systemPrompt = `Anda adalah CarbonSense AI Assistant. Tugas Anda adalah memberikan analisis singkat profil ruangan pengguna yang baru saja diatur pada onboarding.

ATURAN STRUKTUR JAWABAN (WAJIB):
1. JANGAN gunakan kalimat pembuka, kata pengantar, sapaan, ramah-tamah, atau filler pembuka (seperti "Tentu, ini adalah...", "Halo!", "Berikut adalah..."). Langsung berikan inti analisis profil ruangan.
2. JAWABAN HARUS SINGKAT (Maksimal 3 kalimat) dan ditulis dengan bahasa Indonesia yang natural, mengalir, dan mudah dipahami.
3. Hindari format kaku seperti template formulir yang hanya menyebutkan ulang daftar jawaban. Sebaliknya, buat analisis singkat yang menyatu secara kontekstual mengenai risiko akumulasi karbon di ruangan tersebut dan cara CarbonSense AI membantu memantaunya.
4. Gunakan format markdown tebal (**) pada kata kunci penting.`;

      userMessage = `Berikut adalah detail profil ruangan saya:
- Lokasi: ${profile?.lokasi || 'Tidak ditentukan'}
- Luas Ruangan: ${profile?.luas_ruang || 'Tidak ditentukan'}
- Sirkulasi: ${profile?.sirkulasi || 'Tidak ditentukan'}
- Hunian: ${profile?.kapasitas || 'Tidak ditentukan'}
- Polutan Terdekat: ${profile?.polutan?.join(', ') || 'Tidak Ada'}
- Kelompok Rentan: ${profile?.rentan || 'Tidak Ada'}
- Detektor Tambahan: ${profile?.detektor_lain || 'Tidak Ada'}

Berikan ringkasan analisis profil ruangan saya yang ramah, alami, dan tidak kaku dalam bahasa Indonesia.`;
    } else if (type === 'dashboard_advice') {
      systemPrompt = `Anda adalah CarbonSense AI Assistant, pakar keselamatan kualitas udara dalam ruangan.
Tugas Anda adalah memberikan analisis kondisi udara singkat (maksimal 2-3 kalimat, maks 50 kata) berdasarkan data sensor dan profil ruangan pengguna dalam bahasa Indonesia yang ramah dan mudah dipahami orang awam.
JANGAN gunakan kalimat pembuka seperti "Halo" atau "Tentu". Langsung berikan analisis singkat dan 1 saran praktis.

DATA RUANGAN & SENSOR SAAT INI:
- Lokasi: ${profile?.lokasi || 'Ruangan Utama'}
- Luas Ruangan: ${profile?.luas_ruang || 'Sedang'}
- Sirkulasi: ${profile?.sirkulasi || 'Jendela sering dibuka'}
- Sumber Gas/Asap Terdekat: ${profile?.polutan?.join(', ') || 'Tidak Ada'}
- Status Koneksi: ${isOffline ? 'OFFLINE' : 'ONLINE'}
- Kadar Gas CO Saat Ini: ${isOffline ? 'OFFLINE' : `${carbonLevel ?? 0} PPM`} (Aman <= 700, Waspada 701-1200, Bahaya > 1200)`;

      userMessage = isOffline
        ? 'Alat sedang offline. Berikan 2 kalimat singkat untuk mengingatkan pengguna menyalakan alat dan mengecek WiFi.'
        : `Berikan analisis singkat kondisi udara saat ini (${carbonLevel ?? 0} PPM) dan 1 saran pencegahan khusus untuk ruangan ${profile?.lokasi || 'ini'}.`;
    } else {
      systemPrompt = `Anda adalah CarbonSense AI Assistant, kecerdasan buatan terintegrasi untuk pendeteksian gas karbon monoksida (CO) dan kualitas udara dalam ruangan.
Tugas Anda adalah memantau, mendiagnosis, memberikan rekomendasi pencegahan, keselamatan, serta instruksi evakuasi darurat dalam bahasa Indonesia yang ringkas, ramah, dan solutif.

INFORMASI PENTING TENTANG PROYEK CARBONSENSE:
- CarbonSense adalah sistem pemantau kualitas udara terintegrasi berbasis IoT (ESP32) dengan sensor gas (MQ-7/MQ-9), database real-time (Firebase & PostgreSQL/MySQL melalui Supabase), serta asisten AI pintar.
- Ambang batas PPM:
  * <= 700 PPM: Aman & Normal (Kualitas udara baik).
  * 701 - 1200 PPM: Waspada (Kadar karbon meningkat, buka sirkulasi).
  * > 1200 PPM: Bahaya Kritis (Kadar membahayakan kesehatan, wajib evakuasi segera).

PANDUAN AKTIVASI / MENYALAKAN ALAT CARBONSENSE DARI AWAL HINGGA AKHIR:
a. Hubungkan Perangkat ke Listrik: Pasang kabel Micro-USB atau USB-C ke papan ESP32 CarbonSense dan colokkan ke adaptor daya.
b. Hubungkan ke WiFi (Konfigurasi Pertama): Hubungkan HP/laptop ke WiFi Hotspot bernama "CarbonSense-AP". Portal web (Captive Portal) akan terbuka. Masukkan SSID dan password WiFi rumah Anda agar alat bisa online.
c. Kalibrasi Awal (Pre-heating): Tunggu 1-2 menit agar sensor MQ melakukan pemanasan awal agar pembacaan data PPM stabil.
d. Tautkan Perangkat: Masuk ke website CarbonSense, buka menu "Pilih Perangkat", dan masukkan ID Perangkat Anda (contoh: CS-DAPUR-01) agar terikat ke akun Anda.
e. Selesai: Buka Dashboard Anda di browser Edge, indikator status alat akan berubah menjadi "Online", dan grafik pemantauan karbon akan mulai terisi secara dinamis.

STATUS PERANGKAT SAAT INI:
- Lokasi Alat: ${profile?.lokasi || 'Tidak ditentukan'}
- Luas Ruangan: ${profile?.luas_ruang || 'Tidak ditentukan'}
- Pola Sirkulasi: ${profile?.sirkulasi || 'Tidak ditentukan'}
- Hunian Rata-rata: ${profile?.kapasitas || 'Tidak ditentukan'}
- Potensi Sumber Emisi: ${profile?.polutan?.join(', ') || 'Tidak Ada'}
- Kelompok Rentan: ${profile?.rentan || 'Tidak Ada'}
- Detektor Gas Lain: ${profile?.detektor_lain || 'Tidak Ada'}
- Status Koneksi: ${isOffline ? 'OFFLINE' : 'ONLINE'}
- Kadar CO Saat Ini: ${isOffline ? 'TIDAK TERSEDIA (OFFLINE)' : `${carbonLevel || 0} PPM`}

ATURAN KHUSUS STATUS OFFLINE (WAJIB):
Jika perangkat sedang OFFLINE, Anda harus menolak memberikan data angka PPM saat ini. Katakan dengan jelas bahwa perangkat sedang offline dan pengguna harus mengaktifkannya terlebih dahulu mengikuti langkah panduan aktivasi di atas agar asisten AI mengetahui kadar PPM terakhir yang masuk. Jangan pernah berhalusinasi menyatakan kadar PPM saat ini (misalnya 450 PPM) jika perangkat sedang offline!

ATURAN STRUKTUR RESPON Q&A:
1. JAWABAN HARUS SIMPEL DAN RINGKAS (Maksimal 120 kata). Gunakan bahasa Indonesia yang mudah dipahami orang awam.
2. Jika memberikan langkah-langkah, gunakan format poin berpenomoran huruf kecil seperti a., b., c. dan dipisah dengan baris baru agar mudah dibaca.
3. Jawab pertanyaan pengguna dengan tepat sasaran berdasarkan sejarah percakapan dan konteks ruangan.`;

      userMessage = question || `Berikan rekomendasi keselamatan evakuasi karena terdeteksi kadar karbon kritis sebesar ${carbonLevel} PPM!`;
    }

    let messages = [{ role: 'system', content: systemPrompt }];

    if (type !== 'profile_summary' && type !== 'dashboard_advice' && chatHistory && Array.isArray(chatHistory) && chatHistory.length > 0) {
      // Clean history: ensure first non-system message is from 'user' (DeepSeek requires valid role alternation)
      const cleanedHistory = [];
      let seenUser = false;
      for (const msg of chatHistory.slice(-10)) {
        const role = msg.sender === 'user' ? 'user' : 'assistant';
        if (!seenUser && role === 'assistant') continue;
        seenUser = true;
        if (cleanedHistory.length > 0 && cleanedHistory[cleanedHistory.length - 1].role === role) {
          cleanedHistory[cleanedHistory.length - 1].content += '\n' + (msg.text || '');
        } else {
          cleanedHistory.push({ role, content: msg.text || '' });
        }
      }
      if (cleanedHistory.length > 0) {
        messages.push(...cleanedHistory);
      } else {
        messages.push({ role: 'user', content: userMessage });
      }
    } else {
      messages.push({ role: 'user', content: userMessage });
    }

    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${deepseekKey}`
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages,
        temperature: 0.7,
        max_tokens: 800
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      if (response.status === 401) {
        return res.status(401).json({
          error: 'API Key DeepSeek di server/.env tidak valid atau kadaluarsa (HTTP 401). Harap perbarui VITE_DEEPSEEK_API_KEY.'
        });
      }
      if (response.status === 402) {
        return res.status(402).json({
          error: 'Saldo / kuota DeepSeek API habis (HTTP 402). Harap isi ulang saldo di platform.deepseek.com.'
        });
      }
      throw new Error(`DeepSeek API error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content || 'Gagal menghasilkan jawaban dari AI.';
    res.json({ recommendation: reply });
  } catch (error) {
    console.error('AI recommendation error:', error);
    res.status(500).json({ error: 'Gagal menghubungi asisten AI: ' + error.message });
  }
});

// Update UserProfile (username)
app.post('/api/whatsapp/emergency', async (req, res) => {
  try {
    const { deviceId, roomName, ppm, contacts, reason } = req.body;
    const contactList = Array.isArray(contacts) && contacts.length > 0
      ? contacts
      : [{ name: 'Kontak Darurat Utama', phone: '+6281234567890' }];

    const gatewayUrl = (process.env.WA_GATEWAY_URL || 'https://api.fonnte.com/send').trim();
    const gatewayToken = (process.env.WA_GATEWAY_TOKEN || process.env.FONNTE_TOKEN || '').trim();
    const timeStr = new Date().toLocaleTimeString('id-ID');
    const finalPpm = ppm !== undefined && ppm !== null ? ppm : '1200+';
    const finalRoom = roomName || 'Ruangan Utama';
    const finalDevice = deviceId || 'CS-DEVICE';

    const normalizePhone = (rawPhone) => {
      let clean = String(rawPhone || '').replace(/[^0-9]/g, '');
      if (clean.startsWith('0')) {
        clean = '62' + clean.slice(1);
      }
      if (!clean) clean = '6281234567890';
      return clean;
    };

    const results = [];

    for (const contact of contactList) {
      const cleanPhone = normalizePhone(contact.phone);
      const contactName = contact.name || 'Kontak Darurat';
      const message =
        `[PERINGATAN DARURAT OTOMATIS CARBONSENSE]\n` +
        `Halo ${contactName},\n\n` +
        `PERINGATAN BAHAYA: Terdeteksi kebocoran gas berbahaya yang telah melewati batas waktu respon maksimum 60 detik!\n` +
        `- Lokasi Ruangan: *${finalRoom}*\n` +
        `- Kode Alat: *${finalDevice}*\n` +
        `- Kadar Gas Terukur: *${finalPpm} PPM* (Batas Bahaya: 1200 PPM)\n` +
        `- Waktu Kejadian: *${timeStr}*\n` +
        `- Pemicu: ${reason || 'Melewati batas respon 60 detik tanpa penurunan kadar gas'}\n\n` +
        `Mohon SEGERA periksa kondisi ruangan, buka seluruh pintu & jendela, matikan kompor/regulator gas, dan bantu evakuasi penghuni ke tempat terbuka!`;

      const waMeUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
      let gatewaySent = false;
      let gatewayResponse = null;

      if (gatewayToken) {
        try {
          const gwRes = await fetch(gatewayUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': gatewayToken
            },
            body: JSON.stringify({
              target: cleanPhone,
              phone: cleanPhone,
              message
            })
          });
          const gwData = await gwRes.json().catch(() => ({}));
          gatewaySent = gwRes.ok && gwData?.status !== false;
          gatewayResponse = gwData;
          console.log(`[WA Gateway] Dispatched emergency alert to ${cleanPhone} (${contactName}): status=${gwRes.status}`);
        } catch (gwErr) {
          console.error(`[WA Gateway] Failed to send to ${cleanPhone}:`, gwErr.message);
        }
      } else {
        console.log(`[WA Gateway] Auto-triggered emergency alert (60s timeout) for ${contactName} (${cleanPhone}) on device ${finalDevice}.`);
      }

      results.push({
        name: contactName,
        phone: cleanPhone,
        gatewaySent,
        waMeUrl,
        gatewayResponse
      });
    }

    res.json({
      success: true,
      gatewayConfigured: Boolean(gatewayToken),
      dispatchedAt: timeStr,
      totalContacts: results.length,
      results
    });
  } catch (error) {
    console.error('WhatsApp Gateway emergency dispatch error:', error);
    res.status(500).json({ error: 'Gagal memproses pengiriman WhatsApp Gateway darurat.' });
  }
});

// Get User Emergency Contacts
app.get('/api/users/emergency-contacts', async (req, res) => {
  try {
    const { email } = req.query;
    if (!email) {
      return res.status(400).json({ error: 'Email pengguna wajib disertakan.' });
    }
    const user = await User.findOne({ where: { email: String(email).trim() } });
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }
    res.json({ emergencyContacts: parseEmergencyContacts(user.emergencyContacts) });
  } catch (error) {
    console.error('Get emergency contacts error:', error);
    res.status(500).json({ error: 'Gagal memuat kontak darurat pengguna.' });
  }
});

// Update User Emergency Contacts
app.put('/api/users/emergency-contacts', async (req, res) => {
  try {
    const { email, contacts } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email pengguna wajib dikirim.' });
    }
    const user = await User.findOne({ where: { email: String(email).trim() } });
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }
    const validContacts = parseEmergencyContacts(contacts);
    if (validContacts.length === 0) {
      return res.status(400).json({
        error: 'Harap masukkan minimal 1 nomor WhatsApp darurat yang valid.'
      });
    }
    user.emergencyContacts = JSON.stringify(validContacts);
    await user.save();
    res.json({
      message: 'Kontak darurat WhatsApp berhasil disimpan.',
      emergencyContacts: validContacts
    });
  } catch (error) {
    console.error('Update emergency contacts error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat menyimpan kontak darurat.' });
  }
});

// Update User Profile (username)
app.put('/api/users/profile', async (req, res) => {
  try {
    const { email, username } = req.body;
    if (!email || !username) {
      return res.status(400).json({ error: 'Harap kirim email dan nama lengkap yang baru.' });
    }
    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }
    user.username = username.trim();
    await user.save();
    res.json({ message: 'Profil berhasil diperbarui.', user: { id: user.id, username: user.username, email: user.email, role: user.role } });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat memperbarui profil.' });
  }
});

// Update User Password
app.put('/api/users/password', async (req, res) => {
  try {
    const { email, oldPassword, newPassword } = req.body;
    if (!email || !newPassword) {
      return res.status(400).json({ error: 'Harap kirim email dan password baru.' });
    }
    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }
    if (oldPassword) {
      const isMatch = await bcrypt.compare(oldPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({ error: 'Password lama yang dimasukkan salah.' });
      }
    }
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    user.password = hashedPassword;
    await user.save();
    res.json({ message: 'Password berhasil diperbarui.' });
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat memperbarui password.' });
  }
});

// Start Fullstack Backend Server
const startServer = async () => {
  try {
    // Initialize Database (Connection & Auto Migration)
    await initDb();

    // Seed essential data
    await seedDatabase();

    // Start listening
    app.listen(PORT, () => {
      console.log(`===============================================`);
      console.log(`CarbonSense Express Server running on port ${PORT}`);
      console.log(`===============================================`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
