import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { CarbonSenseLanding } from './components/generated/CarbonSenseLanding';
import UserLogin from './pages/UserLogin';
import Register from './pages/Register';
import AdminLogin from './pages/AdminLogin';
import AdminDashboard from './pages/AdminDashboard';
import Onboarding from './pages/Onboarding';
import Settings from './pages/Settings';
import SelectDevice from './pages/SelectDevice';
import Dashboard from './pages/Dashboard';
import UserProfile from './pages/UserProfile';
import EmergencyContactsModal, {
  getStoredEmergencyContacts,
  sanitizeEmergencyContacts,
  saveEmergencyContactsLocally
} from './components/EmergencyContactsModal';
import GasAnomalyNotifier from './components/GasAnomalyNotifier';
import { api } from './lib/api';

// Gate that checks if logged-in user has emergency WhatsApp contacts configured.
// Shows mandatory warning popup on login / protected pages until filled.
function EmergencyContactGate({ email, children }: { email: string; children: React.ReactNode }) {
  const [needsContact, setNeedsContact] = useState<boolean>(() => {
    if (sessionStorage.getItem('cs_skip_emergency_this_register') === 'true') return false;
    if (sessionStorage.getItem('cs_require_emergency_contact') === 'true') return true;
    return getStoredEmergencyContacts(email).length === 0;
  });

  useEffect(() => {
    let cancelled = false;
    const skippedOnRegister = sessionStorage.getItem('cs_skip_emergency_this_register') === 'true';
    const localContacts = getStoredEmergencyContacts(email);

    if (localContacts.length > 0) {
      setNeedsContact(false);
    } else if (!skippedOnRegister) {
      setNeedsContact(true);
    }

    // Also sync with backend DB in case contacts were saved on another device/browser
    api.users
      .getEmergencyContacts(email)
      .then(res => {
        if (cancelled) return;
        const dbContacts = sanitizeEmergencyContacts(res.emergencyContacts);
        if (dbContacts.length > 0) {
          saveEmergencyContactsLocally(email, dbContacts);
          sessionStorage.removeItem('cs_require_emergency_contact');
          setNeedsContact(false);
        } else if (!skippedOnRegister && localContacts.length === 0) {
          setNeedsContact(true);
        }
      })
      .catch(() => {
        // Keep local check if backend temporarily unreachable
      });

    const handleUpdated = () => {
      if (getStoredEmergencyContacts(email).length > 0) {
        setNeedsContact(false);
      }
    };
    window.addEventListener('cs-emergency-contacts-updated', handleUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('cs-emergency-contacts-updated', handleUpdated);
    };
  }, [email]);

  return (
    <>
      {children}
      <GasAnomalyNotifier email={email} />
      <EmergencyContactsModal
        isOpen={needsContact}
        email={email}
        mode="login_warning"
        onSaved={() => setNeedsContact(false)}
      />
    </>
  );
}

// Auth Guards (Business Flow: Login/Register -> Select Device -> 1x Per-Device Onboarding -> Dashboard)
function UserGuard({ children }: { children: React.ReactNode }) {
  const userEmail = localStorage.getItem('cs_user_email');
  
  if (!userEmail) return <Navigate to="/login" replace />;
  
  return <EmergencyContactGate email={userEmail}>{children}</EmergencyContactGate>;
}

function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const userEmail = localStorage.getItem('cs_user_email');
  if (!userEmail) return <Navigate to="/login" replace />;
  return <EmergencyContactGate email={userEmail}>{children}</EmergencyContactGate>;
}

function AdminGuard({ children }: { children: React.ReactNode }) {
  const token = localStorage.getItem('cs_admin_token');
  
  if (!token) {
    return <Navigate to="/admin" replace />;
  }

  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new Error('Format token tidak valid');
    }
    const payloadBase64 = parts[1];
    // Base64url decoding
    const payloadJson = atob(payloadBase64.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(payloadJson);
    
    if (payload.role !== 'admin') {
      throw new Error('Peran bukan admin');
    }
  } catch (error) {
    console.error('Verifikasi admin gagal:', error);
    localStorage.removeItem('cs_admin_token');
    localStorage.removeItem('cs_admin_email');
    return <Navigate to="/admin" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  // Normalize pathnames with double slashes (e.g. //login -> /login)
  if (window.location.pathname.includes('//')) {
    const cleanPath = window.location.pathname.replace(/\/+/g, '/');
    window.location.replace(cleanPath + window.location.search);
    return null;
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CarbonSenseLanding />} />
        
        {/* Auth Routes */}
        <Route path="/login" element={<UserLogin />} />
        <Route path="/register" element={<Register />} />
        
        {/* Admin Routes */}
        <Route path="/admin" element={<AdminLogin />} />
        <Route path="/admin/dashboard" element={<AdminGuard><AdminDashboard /></AdminGuard>} />
        
        {/* Protected User Routes */}
        <Route path="/onboarding" element={<OnboardingGuard><Onboarding /></OnboardingGuard>} />
        <Route path="/select-device" element={<UserGuard><SelectDevice /></UserGuard>} />
        <Route path="/dashboard" element={<UserGuard><Dashboard /></UserGuard>} />
        <Route path="/settings" element={<UserGuard><Settings /></UserGuard>} />
        <Route path="/profile" element={<UserGuard><UserProfile /></UserGuard>} />

        {/* Fallback Wildcard Route */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
