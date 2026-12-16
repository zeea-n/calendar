const CACHE_NAME = 'my-calendar-pwa-v13';
const APP_SHELL = [
  './index.html',
  './styles.css?v=13',
  './app.js?v=13',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map(path => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('my-calendar-pwa-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Google Apps Script API 요청은 절대 캐시하지 않고 네트워크로 전달
  if (url.hostname.includes('script.google.com') || url.hostname.includes('googleusercontent.com')) {
    return;
  }

  // 시작 페이지는 온라인이면 항상 재검증하고, 오프라인에서는 설치된 버전을 연다.
  const start = new URL(self.registration.scope);
  const index = new URL('index.html', start);
  if (req.mode === 'navigate' && url.origin === start.origin &&
      (url.pathname === start.pathname || url.pathname === index.pathname)) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .catch(() => caches.match(index.href, { cacheName: CACHE_NAME }))
    );
    return;
  }

  // 같은 출처(앱 파일)는 캐시 우선(즉시 로딩) + 백그라운드 최신화
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { cacheName: CACHE_NAME }).then((cached) => {
        const fetchPromise = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // 웹폰트 등 외부 정적 리소스는 캐시 우선
  event.respondWith(
    caches.match(req, { cacheName: CACHE_NAME }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
    })
  );
});
