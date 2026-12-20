// Service worker: keeps a copy of the app so it opens without internet.
// Files: cache first. Routine data: network first, so a new routine shows up
// as soon as it is online, and the saved copy is used when offline.
const CACHE = 'routinemate-v4';
const FILES = ['./', 'index.html', 'css/style.css', 'js/app.js', 'js/parser.js', 'js/routine.js', 'js/exam-parser.js',
  'js/xlsx-reader.js', 'js/ics.js', 'data/departments.json', 'data/cse/routine.json', 'data/cse/exams.json', 'data/cse/faculty.json', 'manifest.webmanifest', 'icons/icon.svg'];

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
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    e.respondWith(fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
