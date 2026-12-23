// HealthBridge service worker: makes the app installable on a phone's home screen.
// It stores nothing: every request goes to the network as usual, so the app never shows a stale version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
