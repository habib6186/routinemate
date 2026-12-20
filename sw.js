// Service worker: keeps a copy of the app so it opens without internet.
// Everything is network first, so a new version of the app or a new routine
// shows up as soon as it is online, and the saved copy is used when offline.
const CACHE = 'routinemate-v5';
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/parser.js', 'js/routine.js', 'js/exam-parser.js',
  'js/xlsx-reader.js', 'js/ics.js', 'js/faculty.js', 'js/pdf-routine.js', 'data/departments.json', 'data/cse/routine.json', 'data/cse/exams.json', 'data/cse/faculty.json', 'manifest.webmanifest', 'icons/icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // photos from DIU's site load as usual
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
