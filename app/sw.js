// Service worker: offline-first.
// - Keeps the app's own files on the device, so the planner opens without internet.
// - Keeps the speech library (from jsDelivr) too; the Whisper model files are cached by the library itself.
// - Updates: a new version installs in the background; main.js switches to it when she opens or leaves
//   the planner (never in the middle of something).
//   Change CACHE when you publish a new version.
//
// Track: B - Data + device

const CACHE = 'pwr-app-0.16.2';
const RUNTIME = 'pwr-runtime';
const APP_FILES = [
  './', './index.html', './manifest.json', './css/styles.css', './css/fonts.css',
  './fonts/atkinson-next-variable.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './js/main.js', './js/config.js', './js/context.js', './js/store.js', './js/rules.js', './js/ui-kit.js',
  './js/ui-week.js', './js/ui-appointment.js', './js/i18n.js', './js/i18n-fr.js', './js/icons.js', './js/reminders.js', './js/photo.js', './js/photo-parse.js', './js/tutorial.js', './js/practice.js', './js/guide.js', './js/setup.js', './js/energy-level.js', './js/find.js', './js/find-match.js', './js/ui-daily.js', './js/ui-library.js', './js/ui-device.js', './js/print.js', './js/device.js', './js/device-wifi.js', './js/lifelog.js', './js/team.js', './js/feedback.js',
  './js/voice/parser.js', './js/voice/transcribe.js', './js/voice/whisper-worker.js', './js/voice/notes.js',
  './js/voice/recorder.js', './js/voice/wakeword.js', './js/voice/mic.js', './js/voice/wakeword-core.js', './models/wake/word.json', './js/voice/inbox.js', './js/voice/wav.js',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' = always fetch fresh files from the network, never an older copy the browser kept.
  // Dec 3 2026: the version is in each address (?v=…), so GitHub's servers can never hand back a 10-minute-old copy
  // of a file under the new version. Lookups ignore the ?v=… part.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_FILES.map((u) => new Request(`${u}${u.includes('?') ? '&' : '?'}v=${CACHE}`, { cache: 'reload' })))));
  // No skipWaiting() here: main.js chooses the moment (see the update code there).
});

// main.js asks the waiting version to take over when the moment is right.
self.addEventListener('message', (event) => { if (event.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  // Only the app's own older copies are removed. The speech model ('transformers-cache', about 80 MB) and the
  // runtime copies stay, so voice notes keep working offline after an update (review Dec 2).
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pwr-app-') && k !== CACHE).map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // App files: from the device first, then the network.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
        // The wake-word models (a few MB, fetched only when listening is turned on) are kept across updates.
        const keep = /\/models\/wake\/[^/]+\.onnx$/.test(url.pathname) ? RUNTIME : CACHE;
        if (res.ok) { const copy = res.clone(); caches.open(keep).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match('./index.html', { ignoreSearch: true }))),
    );
    return;
  }

  // Speech library (jsDelivr): use the saved copy, refresh it in the background when online.
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(caches.open(RUNTIME).then(async (c) => {
      const hit = await c.match(req);
      const network = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || network;
    }));
  }
  // Everything else (e.g. the model files from Hugging Face) is handled by the browser and the speech library's own cache.
});
