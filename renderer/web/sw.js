// Minimal service worker so phones can install Task Tracker as an app.
// It always goes to the network (task data is live), and only shows a simple page when offline.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(
    fetch(e.request).catch(() => new Response(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:40px;text-align:center"><h2>You are offline</h2><p>Task Tracker needs a connection. Try again when you are back online.</p></body>',
      { headers: { 'Content-Type': 'text/html' } },
    )),
  );
});
