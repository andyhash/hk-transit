// Lets the page open without a connection, or on a poor one. Live arrivals and place search are never stored.
// The build puts two constants above this line: VERSION and FILES, the page's own files.
const DATA = 'route-data';
const MAP = 'map';
/** Squares of the map to keep: many more than anyone passes through in a week. */
const SQUARES = 400;
const MONTH_MS = 30 * 86400_000;
/** How long to wait for something newer when there is a stored copy to show. */
const PATIENCE_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    Promise.all([
      caches.open(VERSION).then((c) => c.addAll(FILES)),
      caches.open(DATA).then((c) => c.add('./data/network.json')),
    ]).catch(() => {}), // no room or no signal: the page still works, only not offline
  );
});

self.addEventListener('activate', (e) => {
  const drop = async () => {
    for (const name of await caches.keys()) if (![VERSION, DATA, MAP].includes(name)) await caches.delete(name);
    await clients.claim();
  };
  e.waitUntil(drop());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Built files have a fingerprint in their name, so a stored copy is always right.
  if (url.pathname.includes('/assets/')) e.respondWith(stored(e.request).then((hit) => hit ?? fetch(e.request)));
  else e.respondWith(url.pathname.includes('/map/') ? square(e) : newest(e));
});

const stored = (request) => caches.match(request, { ignoreSearch: true, ignoreVary: true });

async function keep(request, res, name) {
  try {
    const cache = await caches.open(name);
    await cache.put(request, res);
    if (name === MAP) for (const old of (await cache.keys()).slice(0, -SQUARES)) await cache.delete(old);
  } catch {
    // The phone is full, or the download broke off. Whatever was stored before stays.
  }
}

async function newest(event) {
  const { request } = event;
  const fresh = fetch(request);
  const complete = fresh.then(async (res) => {
    if (res.ok) await keep(request, res.clone(), request.url.endsWith('.json') ? DATA : VERSION);
    return res;
  });
  event.waitUntil(complete.catch(() => {})); // carries on for next time even if the stored copy is shown now
  const hit = await stored(request);
  if (!hit) return fresh;
  return Promise.race([
    complete.then((res) => (res.ok ? res : hit), () => hit),
    new Promise((show) => { setTimeout(() => show(hit), PATIENCE_MS); }),
  ]);
}

/** Streets hardly change: the stored copy will do, and is replaced for next time once it is a month old. Not found means open sea. */
async function square(event) {
  const { request } = event;
  const hit = await stored(request);
  if (hit && Date.now() - Date.parse(hit.headers.get('date')) < MONTH_MS) return hit;
  const fresh = fetch(request);
  event.waitUntil(fresh.then((res) => (res.ok || res.status === 404) && keep(request, res.clone(), MAP)).catch(() => {}));
  return hit ?? fresh;
}
