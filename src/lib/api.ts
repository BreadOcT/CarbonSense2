// Backend API Client for CarbonSense

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

const getAdminHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const adminToken = localStorage.getItem('cs_admin_token');
  if (adminToken) {
    headers['Authorization'] = `Bearer ${adminToken}`;
  }
  return headers;
};

const getUserHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const userToken = localStorage.getItem('cs_user_token');
  if (userToken) {
    headers['Authorization'] = `Bearer ${userToken}`;
  }
  return headers;
};

export interface Device {
  id: string;
  userEmail?: string;
  status: string;
  ppm: string | number;
  lastActive: string;
}

export interface DeviceOrder {
  id: number;
  userEmail: string;
  requestedName: string | null;
  notes?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  assignedDeviceId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface EmergencyContactItem {
  name: string;
  phone: string;
}

export interface User {
  id: number;
  username: string;
  email: string;
  role: 'user' | 'admin';
  emergencyContacts?: EmergencyContactItem[];
}

interface AuthResponse {
  token: string;
  user: User;
  message?: string;
}

export const api = {
  // Authentication API calls
  auth: {
    async register(data: Record<string, string>): Promise<AuthResponse> {
      const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal mendaftar.');
      return body;
    },

    async login(data: Record<string, string>): Promise<AuthResponse> {
      const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal login.');
      return body;
    },

    async adminLogin(data: Record<string, string>): Promise<AuthResponse> {
      const res = await fetch(`${API_BASE_URL}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal login admin.');
      return body;
    }
  },

  // Devices API calls
  devices: {
    async list(email?: string): Promise<Device[]> {
      const url = email 
        ? `${API_BASE_URL}/api/devices?email=${encodeURIComponent(email)}`
        : `${API_BASE_URL}/api/devices`;
      const res = await fetch(url);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat perangkat.');
      return body;
    },

    async create(data: { id?: string; status: string; userEmail?: string }): Promise<Device> {
      const res = await fetch(`${API_BASE_URL}/api/devices`, {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal membuat perangkat.');
      return body;
    },

    async bind(
      data: { deviceId: string; userEmail: string },
      options?: { asAdmin?: boolean }
    ): Promise<{ message: string; device: Device }> {
      const res = await fetch(`${API_BASE_URL}/api/devices/bind`, {
        method: 'POST',
        headers: options?.asAdmin ? getAdminHeaders() : getUserHeaders(),
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal menautkan perangkat.');
      return body;
    },

    async update(
      id: string,
      data: { newId?: string; userEmail?: string | null; status?: string; ppm?: string }
    ): Promise<{ message?: string; device?: Device } & Partial<Device>> {
      const res = await fetch(`${API_BASE_URL}/api/devices/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: getAdminHeaders(),
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memperbarui perangkat.');
      return body;
    },

    async delete(id: string): Promise<{ message: string }> {
      const res = await fetch(`${API_BASE_URL}/api/devices/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAdminHeaders()
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal menghapus perangkat.');
      return body;
    },

    async updateTelemetry(data: {
      id: string;
      ppm?: string | number;
      mq135_ppm?: string | number;
      mq4_ppm?: string | number;
      status?: string;
      skipFirebaseSync?: boolean;
    }): Promise<Device> {
      const res = await fetch(`${API_BASE_URL}/api/devices/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal mengirim telemetri.');
      return body;
    },

    async getHistory(
      id: string,
      limit = 5000
    ): Promise<{ timestamp: string; value: number; mq135?: number | null; mq4?: number | null; status?: string }[]> {
      const res = await fetch(`${API_BASE_URL}/api/devices/${encodeURIComponent(id)}/history?limit=${limit}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat riwayat telemetri.');
      return body;
    }
  },
  users: {
    async list(): Promise<User[]> {
      const res = await fetch(`${API_BASE_URL}/api/users`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat daftar pengguna.');
      return body;
    },
    async updateProfile(data: { email: string; username: string }): Promise<{ message: string; user: User }> {
      const res = await fetch(`${API_BASE_URL}/api/users/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memperbarui profil.');
      return body;
    },
    async updatePassword(data: { email: string; oldPassword?: string; newPassword: string }): Promise<{ message: string }> {
      const res = await fetch(`${API_BASE_URL}/api/users/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memperbarui password.');
      return body;
    },
    async getEmergencyContacts(email: string): Promise<{ emergencyContacts: EmergencyContactItem[] }> {
      const res = await fetch(`${API_BASE_URL}/api/users/emergency-contacts?email=${encodeURIComponent(email)}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat kontak darurat.');
      return body;
    },
    async updateEmergencyContacts(data: {
      email: string;
      contacts: EmergencyContactItem[];
    }): Promise<{ message: string; emergencyContacts: EmergencyContactItem[] }> {
      const res = await fetch(`${API_BASE_URL}/api/users/emergency-contacts`, {
        method: 'PUT',
        headers: getUserHeaders(),
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal menyimpan kontak darurat.');
      return body;
    }
  },
  ai: {
    async getRecommendation(data: { question?: string; profile: any; carbonLevel: number | null; type?: string; isOffline?: boolean; chatHistory?: any[] }): Promise<string> {
      const res = await fetch(`${API_BASE_URL}/api/ai/recommendation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal mengambil rekomendasi AI.');
      return body.recommendation;
    }
  },
  whatsapp: {
    async sendEmergency(data: {
      deviceId: string;
      roomName: string;
      ppm: number | string;
      contacts: { name: string; phone: string }[];
      reason?: string;
    }): Promise<{
      success: boolean;
      gatewayConfigured: boolean;
      dispatchedAt: string;
      totalContacts: number;
      results: { name: string; phone: string; gatewaySent: boolean; waMeUrl: string }[];
    }> {
      const res = await fetch(`${API_BASE_URL}/api/whatsapp/emergency`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal mengirim peringatan WhatsApp Gateway.');
      return body;
    }
  },
  config: {
    async getAdminWhatsApp(): Promise<{ phone: string }> {
      const res = await fetch(`${API_BASE_URL}/api/config/admin-whatsapp`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat kontak WhatsApp Admin.');
      return body;
    }
  },
  orders: {
    async list(params?: { email?: string; status?: string }): Promise<DeviceOrder[]> {
      const search = new URLSearchParams();
      if (params?.email) search.set('email', params.email);
      if (params?.status) search.set('status', params.status);
      const qs = search.toString();
      const url = qs ? `${API_BASE_URL}/api/device-orders?${qs}` : `${API_BASE_URL}/api/device-orders`;
      const res = await fetch(url);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal memuat data pesanan alat.');
      return body;
    },

    async create(data: {
      userEmail: string;
      quantity: number;
      requestedNames: string[];
      notes?: string;
    }): Promise<{ message: string; orders: DeviceOrder[] }> {
      const res = await fetch(`${API_BASE_URL}/api/device-orders`, {
        method: 'POST',
        headers: getUserHeaders(),
        body: JSON.stringify(data)
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal mengirim pesanan alat.');
      return body;
    },

    async approve(orderId: number): Promise<{ message: string; order: DeviceOrder; device: Device }> {
      const res = await fetch(`${API_BASE_URL}/api/device-orders/${orderId}/approve`, {
        method: 'POST',
        headers: getAdminHeaders()
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal meng-ACC pesanan alat.');
      return body;
    },

    async approveUser(userEmail: string): Promise<{
      message: string;
      approvedDevices: Device[];
      failedOrders: { orderId: number; requestedName: string | null; error: string }[];
    }> {
      const res = await fetch(`${API_BASE_URL}/api/device-orders/approve-user`, {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ userEmail })
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal meng-ACC semua pesanan alat.');
      return body;
    },

    async reject(orderId: number): Promise<{ message: string; order: DeviceOrder }> {
      const res = await fetch(`${API_BASE_URL}/api/device-orders/${orderId}/reject`, {
        method: 'POST',
        headers: getAdminHeaders()
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Gagal menolak pesanan alat.');
      return body;
    }
  }
};
