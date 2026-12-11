// Service Worker v5.2 (True Offline Edition):
// - Precaches BOTH App Shell AND Core PDF Engines (PDF.js, PDF.js Worker, pdf-lib, JSZip) on first open!
// - Fixes opaque-response bug so CDN scripts actually stay cached offline.
// - Never returns HTML for failed JS/CSS requests.
const CACHE_NAME = 'pdf-studio-pro-v5.2';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon.svg',
  './src/styles.css',
  './src/libs-config.js',
  './src/state.js',
  './src/pdfjs.js',
  './src/ingest.js',
  './src/render.js',
  './src/workbench.js',
  './src/editor.js',
  './src/ocr.js',
  './src/ops.js',
  './src/pdf-worker.js',
  './src/main.js'
];

// Core engines precached immediately so adding/editing/exporting PDFs works 100% offline!
const CORE_LIBS = [
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
];

async function precacheCoreLibs(cache) {
  await Promise.all(
    CORE_LIBS.map(async (url) => {
      try {
        const isRemote = url.startsWith('http://') || url.startsWith('https://');
        const req = isRemote ? new Request(url, { mode: 'cors', credentials: 'omit' }) : new Request(url);
        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(url, res);
        }
      } catch (err) {
        console.warn('Core lib precache skipped:', url, err);
      }
    })
  );
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      await precacheCoreLibs(cache);
      await self.skipWaiting();
    })
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isCdn =
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('cdn.jsdelivr.net');

  if (isCdn) {
    // Cache-First for versioned CDN libraries (matches both Request and raw URL key)
    e.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = (await cache.match(req)) || (await cache.match(req.url));
        if (hit) return hit;

        const res = await fetch(req);
        if (res && (res.ok || res.type === 'opaque')) {
          cache.put(req.url, res.clone());
        }
        return res;
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Local ./libs/ are versioned/static -> Cache-First for instant offline speed
    if (url.pathname.includes('/libs/')) {
      e.respondWith(
        caches.open(CACHE_NAME).then(async (cache) => {
          const hit = (await cache.match(req)) || (await cache.match(req.url));
          if (hit) return hit;
          const res = await fetch(req);
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
      );
      return;
    }

    // Network-First for app shell files so updates apply cleanly when online, and fall back to cache offline
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
        )
    );
  }
});
