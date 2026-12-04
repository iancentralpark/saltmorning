const CACHE = 'mrpark-shell-2026-12-04.03';
const SHELL = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/apple-touch-icon.png',
  '/icon-512.png',
  '/favicon-32.png',
  '/js/messenger-realtime.js',
  '/js/messenger-ui.js',
  '/css/messenger-ui.css'
];

function isAppHtml(pathname) {
  // Always network-first for app shells — never serve a stale Teacher/Student HTML
  // from Cache Storage (that was replaying the old Placement grade prompt).
  if (
    pathname === '/class' ||
    pathname === '/teacher' ||
    pathname === '/brooks' ||
    pathname === '/teacher-login' ||
    pathname === '/student' ||
    pathname === '/Teacher.html' ||
    pathname === '/Student.html' ||
    pathname === '/TeacherLogin.html' ||
    pathname === '/Home.html' ||
    pathname === '/magic' ||
    pathname === '/MagicAcademy.html' ||
    pathname === '/' ||
    pathname === '/index.html'
  ) {
    return true;
  }
  return pathname.startsWith('/tools/');
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (event.request.method !== 'GET') return;

  if (event.request.mode === 'navigate' && isAppHtml(url.pathname)) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  if (isAppHtml(url.pathname)) {
    event.respondWith(fetch(event.request));
    return;
  }

  // Magic Academy art changes often — never serve stale sprites from Cache Storage.
  if (url.pathname.startsWith('/img/magic/')) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request).then((res) => {
        if (!res || res.status !== 200 || res.type === 'opaque') return res;
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return res;
      }).catch(() => cached);

      if (cached) {
        networkFetch.catch(() => {});
        return cached;
      }
      return networkFetch;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    try {
      data = { body: event.data ? event.data.text() : '' };
    } catch (e2) {
      data = {};
    }
  }
  const title = String(data.title || 'Mr.Park Class');
  const options = {
    body: String(data.body || 'New message'),
    icon: '/apple-touch-icon.png',
    badge: '/favicon-32.png',
    tag: String(data.tag || 'mrpark-message'),
    renotify: true,
    data: {
      url: String(data.url || '/class'),
      classId: data.classId || '',
      studentId: data.studentId || ''
    }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/class';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (client.url && 'focus' in client) {
          try {
            client.postMessage({ type: 'mrpark-push-open', data: event.notification.data || {} });
          } catch (e) { /* ignore */ }
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return undefined;
    })
  );
});
