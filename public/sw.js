// CarbonSense Service Worker — Cross-Device Push Notifications (Desktop & Mobile)

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Handle incoming Web Push events (if pushed from backend / FCM in the future)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Peringatan Anomali Gas — CarbonSense',
    body: 'Terdeteksi kadar gas tidak normal pada perangkat Anda. Segera periksa Dashboard!',
    url: '/dashboard',
    tag: 'carbonsense-gas-anomaly',
    requireInteraction: true
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icon-192.svg',
      badge: '/icon-192.svg',
      tag: payload.tag || 'carbonsense-gas-anomaly',
      renotify: true,
      requireInteraction: payload.requireInteraction !== false,
      vibrate: [250, 120, 250, 120, 400],
      data: { url: payload.url || '/dashboard' }
    })
  );
});

// Focus existing app window or open Dashboard when user taps/clicks the notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            try {
              const currentPath = new URL(client.url).pathname;
              if (currentPath !== targetUrl) {
                client.navigate(targetUrl);
              }
            } catch {
              // ignore URL parse issues
            }
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
