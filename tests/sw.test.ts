import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const DATA_URL = 'https://app.test/data/network.json';
const square = (id: number | string) => `https://app.test/map/${id}.json`;
interface Setup { stored?: string; full?: boolean; online: () => Promise<Response> }

/** Runs the real worker script against stand-ins for the browser's caches and network. */
function worker({ stored, full, online }: Setup) {
  const stores = new Map<string, Map<string, { body: string; status: number; date: string | null }>>([['v1', new Map()], ['route-data', new Map()]]);
  if (stored !== undefined) stores.get('route-data')!.set(DATA_URL, { body: stored, status: 200, date: null });
  const handlers: Record<string, (e: unknown) => void> = {};
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      addAll: async () => {},
      add: async () => { if (full) throw new DOMException('full', 'QuotaExceededError'); },
      put: async ({ url }: Request, res: Response) => {
        const kept = { body: await res.text(), status: res.status, date: res.headers.get('date') };
        if (full) throw new DOMException('full', 'QuotaExceededError');
        store.delete(url);
        store.set(url, kept);
      },
      keys: async () => [...store.keys()].map((url) => new Request(url)),
      delete: async ({ url }: Request) => store.delete(url),
    };
  };
  const match = async ({ url }: Request) => {
    const kept = [...stores.values()].find((store) => store.has(url))?.get(url);
    return kept && new Response(kept.body, { status: kept.status, headers: kept.date ? { date: kept.date } : {} });
  };
  const context = createContext({
    VERSION: 'v2', FILES: [], URL, Response, Promise, Date, setTimeout, location: { origin: 'https://app.test' }, fetch: online,
    self: { addEventListener: (type: string, f: (e: unknown) => void) => { handlers[type] = f; } },
    clients: { claim: async () => {} },
    caches: { open, match, keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name) },
  });
  runInContext(readFileSync('src/sw.js', 'utf8'), context);
  const background: Promise<unknown>[] = [];
  let answer = Promise.resolve(new Response());
  const event = (url: string) => ({ request: new Request(url), waitUntil: (p: Promise<unknown>) => { background.push(p); }, respondWith: (p: Promise<Response>) => { answer = p; } });
  return {
    stores,
    kept: (url = DATA_URL) => [...stores.values()].find((store) => store.has(url))?.get(url)?.body,
    installs: async () => { handlers.install(event(DATA_URL)); await Promise.all(background); },
    takesOver: async () => { handlers.activate(event(DATA_URL)); await Promise.all(background); },
    ask: (url = DATA_URL) => { handlers.fetch(event(url)); return answer.then((r) => r.text()); },
    rest: () => Promise.all(background),
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const after = (ms: number, body: string, status = 200) => () => new Promise<Response>((go) => { setTimeout(() => go(new Response(body, { status })), ms); });

test('prefers new route data, and keeps it for next time', async () => {
  const w = worker({ stored: 'old', online: after(500, 'new') });
  const answer = w.ask();
  await vi.advanceTimersByTimeAsync(600);
  expect(await answer).toBe('new');
  expect(w.kept()).toBe('new');
});

test('on a weak signal opens with the stored copy after three seconds, and still fetches the new one', async () => {
  const w = worker({ stored: 'old', online: after(9000, 'new') });
  const answer = w.ask();
  await vi.advanceTimersByTimeAsync(3000);
  expect(await answer).toBe('old');
  await vi.advanceTimersByTimeAsync(6000);
  await w.rest();
  expect(w.kept()).toBe('new');
});

test('also uses the stored copy when the download starts but stalls', async () => {
  const stalls = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('half')); } }));
  const answer = worker({ stored: 'old', online: stalls }).ask();
  await vi.advanceTimersByTimeAsync(3000);
  expect(await answer).toBe('old');
});

test('waits as long as it takes when nothing is stored', async () => {
  const answer = worker({ online: after(20_000, 'new') }).ask();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await answer).toBe('new');
});

test('falls back to the stored copy without a connection, or when the site is in trouble', async () => {
  expect(await worker({ stored: 'old', online: () => Promise.reject(new TypeError('offline')) }).ask()).toBe('old');
  const trouble = worker({ stored: 'old', online: after(10, 'maintenance', 503) }).ask();
  await vi.advanceTimersByTimeAsync(10);
  expect(await trouble).toBe('old');
});

test('a phone with no room left still gets the page and its data', async () => {
  const w = worker({ full: true, online: async () => new Response('new') });
  await expect(w.installs()).resolves.toBeUndefined();
  expect(await w.ask()).toBe('new');
  await w.rest();
  const again = worker({ stored: 'old', full: true, online: async () => new Response('new') });
  expect(await again.ask()).toBe('new');
});

test('says there is no connection when nothing is stored and nothing can be fetched', async () => {
  await expect(worker({ online: () => Promise.reject(new TypeError('offline')) }).ask()).rejects.toThrow('offline');
});

const dated = (body: string, status = 200) => async () => new Response(body, { status, headers: { date: new Date().toUTCString() } });
const DAY = 86400_000;

test('shows a stored square of the map at once, and fetches it again only when it is old', async () => {
  let answer = dated('streets');
  let asked = 0;
  const w = worker({ online: () => { asked++; return answer(); } });
  expect(await w.ask(square('41_29'))).toBe('streets');
  await w.rest();
  answer = () => new Promise(() => {}); // from here on the signal is too weak
  expect(await w.ask(square('41_29'))).toBe('streets');
  expect(asked).toBe(1);
  vi.setSystemTime(Date.now() + 40 * DAY);
  answer = dated('new streets');
  expect(await w.ask(square('41_29')), 'still without waiting').toBe('streets');
  await w.rest();
  expect(asked).toBe(2);
  expect(await w.ask(square('41_29'))).toBe('new streets');
});

test('remembers where there is only sea, but not that the site was in trouble', async () => {
  const sea = worker({ online: dated('', 404) });
  await sea.ask(square('9_9'));
  await sea.rest();
  expect(sea.kept(square('9_9'))).toBe('');
  const trouble = worker({ online: dated('maintenance', 503) });
  await trouble.ask(square('9_9'));
  await trouble.rest();
  expect(trouble.kept(square('9_9'))).toBeUndefined();
});

test('does not fill the phone with map', async () => {
  const w = worker({ online: dated('streets') });
  for (let i = 0; i < 450; i++) { await w.ask(square(i)); await w.rest(); }
  expect(w.stores.get('map')!.size).toBe(400);
  expect(w.kept(square(449))).toBe('streets');
  expect(w.kept(square(0))).toBeUndefined();
});

test('a new version of the page throws away the last one, not the map or the route data', async () => {
  const w = worker({ stored: 'routes', online: dated('streets') });
  await w.ask(square('41_29'));
  await w.takesOver();
  expect(w.kept()).toBe('routes');
  expect(w.kept(square('41_29'))).toBe('streets');
  expect(w.stores.has('v1')).toBe(false);
});
