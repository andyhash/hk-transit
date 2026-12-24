import { distance, hk80ToWgs84 } from '../core/geo.ts';
import type { LatLng, Network, Op } from '../core/types.ts';
import type { Fetch } from '../eta/client.ts';

export interface Place extends LatLng { name: string; detail: string; kind: 'station' | 'stop' | 'place' }

/** Lands Department location search. Allows requests straight from a browser. */
const SEARCH_URL = 'https://www.map.gov.hk/gs/api/v1.0.0/locationSearch';
const TIMEOUT_MS = 6000;
const MAX_REMOTE = 12;
const MAX_STATIONS = 3;
const MAX_STOPS = 4;
const SAME_STOP = 300; // metres
const SAME_STATION = 500;
const NEARBY = 400;

const STOP_LABEL: Record<Op, string> = {
  mtr: '港鐵站', lrt: '輕鐵站', kmb: '巴士站', ctb: '巴士站', nlb: '巴士站', mtrbus: '巴士站', resbus: '巴士站',
  gmb: '小巴站', tram: '電車站', peak: '纜車站', ferry: '碼頭',
};

/**
 * The land border from west to east, as [lng, lat]. Keep in step with BORDER in scripts/lib/overture.py.
 * The bump is the Hong Kong part of the Shenzhen Bay port, which stands on the far shore.
 */
const BORDER = [
  [113.80, 22.470], [113.938, 22.476], [113.9385, 22.504], [113.9535, 22.504], [113.954, 22.483], [113.97, 22.487], [114.035, 22.507], [114.060, 22.5175], [114.090, 22.525],
  [114.118, 22.534], [114.135, 22.5405], [114.150, 22.556], [114.165, 22.561], [114.200, 22.557], [114.222, 22.5495], [114.240, 22.553], [114.300, 22.572], [114.51, 22.572],
];

export function inHongKong({ lat, lng }: LatLng): boolean {
  if (lat < 22.13 || lng < 113.81 || lng >= 114.51) return false;
  const east = BORDER.findIndex(([x]) => x > lng);
  const [[x0, y0], [x1, y1]] = [BORDER[east - 1], BORDER[east]];
  return lat < y0 + ((y1 - y0) * (lng - x0)) / (x1 - x0);
}

/** Pairs of characters that people use for one another in place names, the second standing for both. */
const VARIANTS = new Map(['臺台', '邨村', '啓啟', '峯峰', '衞衛', '綫線', '巿市', '羣群', '牀床', '裏里', '裡里', '湧涌', '峽硤', '則鰂', '步埗'].map(([a, b]) => [a, b]));
/** Reduces a name to what matters for matching: no spaces, punctuation, capitals or choice of variant. */
const fold = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+]/gu, '').replace(/[^a-z0-9]/g, (c) => VARIANTS.get(c) ?? c);
const foldStation = (s: string) => fold(s).replace(/^(?:香港)?(?:港鐵|輕鐵|mtr)(?=.)/, '').replace(/(?<=.)(?:車?站|station)$/, '');

/** 3 for the very name, 2 for its beginning, 1 for a part of it, 0 for no match. */
const fit = (name: string, q: string) => (name === q ? 3 : name.startsWith(q) ? 2 : name.includes(q) ? 1 : 0);

/** calls: how many routes stop there. */
interface Entry { label: string; rail: boolean; zh: string; en: string; calls: number }
const indexes = new WeakMap<Network, Entry[]>();
function indexOf(net: Network): Entry[] {
  let index = indexes.get(net);
  if (!index) {
    index = net.stops.map((s) => ({ label: '', rail: false, zh: fold(s.name), en: s.en ? foldStation(s.en) : '', calls: 0 }));
    for (const p of net.patterns) for (const s of p.stops) {
      if (!index[s].calls++) Object.assign(index[s], { label: STOP_LABEL[p.op], rail: p.op === 'mtr' || p.op === 'lrt' });
    }
    indexes.set(net, index);
  }
  return index;
}

/** Stations and stops by name. Works offline and instantly. */
export function searchLocal(query: string, net: Network): Place[] {
  const q = fold(query);
  if (!q) return [];
  const bare = foldStation(query);
  const stations: (Place & { fit: number })[] = [];
  const stops: typeof stations = [];
  indexOf(net).forEach(({ label, rail, zh, en }, i) => {
    if (!label) return;
    const s = net.stops[i];
    const byName = fit(zh, rail ? bare : q);
    const byEnglish = en && bare.length > 1 ? fit(en, bare) : 0;
    if (!byName && !byEnglish) return;
    const place = { name: rail ? `${s.name}站` : s.name, detail: byName ? label : `${label} ${s.en}`, kind: rail ? 'station' : 'stop', lat: s.lat, lng: s.lng, fit: Math.max(byName, byEnglish) } as const;
    const list = rail ? stations : stops;
    if (!list.some((p) => p.name === place.name && p.detail === place.detail && distance(p, s) < SAME_STOP)) list.push(place);
  });
  const mtr = (p: Place) => Number(p.detail.startsWith('港鐵'));
  const best = (list: typeof stations, most: number) =>
    list.sort((a, b) => mtr(b) - mtr(a) || b.fit - a.fit || a.name.length - b.name.length).slice(0, most).map(({ fit: _, ...p }): Place => p);
  return [...best(stations, MAX_STATIONS), ...best(stops, MAX_STOPS)];
}

/** How well served a place is, which tells the one most people mean from others of the same name. */
const busyness = (net: Network, at: LatLng) =>
  indexOf(net).reduce((sum, { calls }, i) => (Math.abs(net.stops[i].lat - at.lat) < 0.004 && distance(net.stops[i], at) < NEARBY ? sum + calls : sum), 0);

interface GovResult { nameZH: string; addressZH: string; districtZH: string; x: number; y: number }

/** Listed by the government but not places anyone travels to. */
const NOT_PLACES = /除顫器|WiFi 熱點|氣象站網絡|郵箱/;
/** What the list says about a place in front of its name, and behind it. */
const BEFORE_NAME = /^(?:Wi-Fi\.HK 熱點位置|回收機構及收集點)\s*[:：]\s*/;
const AFTER_NAME = /\s*\((?:前稱|別稱)\)\s*$/;
/** Things inside or beside a place. Someone who wants one says so. */
const EXTRAS = ['公廁', '洗手間', '停車場', '的士站', '加油站', '智郵站', '便利店', '出口', '診所', '醫生', '醫務', '醫療', '牙科'];

/** Stations first, then places and addresses. remoteOk is false when only stations could be searched. net is null until the route data has arrived. */
export async function searchPlaces(query: string, net: Network | null, fetchFn: Fetch = (u, i) => fetch(u, i)): Promise<{ places: Place[]; remoteOk: boolean }> {
  const q = query.trim();
  if (!q) return { places: [], remoteOk: true };
  const local = net ? searchLocal(q, net) : [];
  const stations = local.filter((p) => p.kind === 'station');
  const stops = local.filter((p) => p.kind === 'stop');
  const asked = q.replace(/^m\s*[+＋]$/i, 'M+ 博物館'); // the service ignores plus signs
  try {
    const res = await fetchFn(`${SEARCH_URL}?q=${encodeURIComponent(asked)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 403) return { places: local, remoteOk: true }; // its way of saying nothing matched
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const wanted: Place[] = [];
    const extras: Place[] = [];
    const former = new Set<Place>();
    let first: Place[] | null = null; // the group that the service's own best answer fell in
    for (const r of (await res.json()) as GovResult[]) {
      if (NOT_PLACES.test(r.nameZH)) continue;
      const address = r.addressZH.split('|')[0].replace(/\s+/g, ' ').trim();
      const listed = r.nameZH.replace(AFTER_NAME, '').trim();
      const own = listed.replace(BEFORE_NAME, '');
      const place: Place = { ...hk80ToWgs84(r.x, r.y), name: own || address, detail: [r.districtZH, own ? address : ''].filter(Boolean).join(' '), kind: 'place' };
      if (!place.name || (!own && r.nameZH.trim())) continue; // some names are nothing but a label
      const extra = EXTRAS.some((word) => own.includes(word) && !q.includes(word)) || (own !== listed && !fit(fold(own), fold(q)) && !fit(fold(q), fold(own)));
      const group = extra ? extras : wanted;
      first ??= group;
      if ([...wanted, ...extras].some((p) => p.name === place.name && (p.detail === place.detail || distance(p, place) < SAME_STOP))) continue;
      if (/站$/.test(own) && stations.some((s) => foldStation(s.name) === foldStation(own) && distance(s, place) < SAME_STATION)) continue;
      group.push(place);
      if (r.nameZH.includes('前稱')) former.add(place);
    }
    // Several places can have the very name typed, a stop among them. One outside the place itself adds nothing.
    const exactly = (p: Place) => fold(p.name) === fold(q) && !former.has(p);
    const named = wanted.filter(exactly);
    const rivals = named.length ? stops.filter((s) => exactly(s) && named.every((p) => distance(p, s) > SAME_STATION)) : [];
    const order = [...named, ...rivals].map((p) => ({ p, busy: net ? busyness(net, p) : 0 })).sort((a, b) => b.busy - a.busy).map(({ p }) => p);
    const top = [...order, ...wanted.filter((p) => !order.includes(p))].slice(0, MAX_REMOTE);
    const rest = extras.slice(0, MAX_REMOTE - top.length);
    const others = stops.filter((s) => !top.includes(s));
    // People typing a name usually want the place itself. When the service knows only of, say, a toilet by that name, a stop is the better answer.
    return { places: first === extras ? [...stations, ...others, ...top, ...rest] : [...stations, ...top, ...others, ...rest], remoteOk: true };
  } catch {
    return { places: local, remoteOk: false };
  }
}
