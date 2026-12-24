import type { Freq, Network, Op, Pattern, Stop } from '../../src/core/types.ts';
import type { GtfsExtract } from './gtfs.ts';
import { rideSeconds } from './speeds.ts';

interface HkbusRoute {
  route: string;
  co: string[];
  dest: { zh: string; en: string };
  bound: Record<string, string>;
  stops: Record<string, string[]>;
  serviceType: string | number;
  freq: Record<string, Record<string, [string, string] | null>> | null;
  gtfsId: string | null;
  nlbId: string | null;
}
export interface HkbusData {
  holidays: string[];
  serviceDayMap: Record<string, string[]>;
  stopList: Record<string, { location: { lat: number; lng: number }; name: { zh: string; en: string } }>;
  routeList: Record<string, HkbusRoute>;
}
export interface Sources { hkbus: HkbusData; times: Record<string, Record<string, number>>; gtfs: GtfsExtract }

// Ferries are deliberately absent: the government timetable covers more of them.
const OPS: Record<string, Op> = { kmb: 'kmb', ctb: 'ctb', gmb: 'gmb', nlb: 'nlb', lrtfeeder: 'mtrbus', lightRail: 'lrt', mtr: 'mtr' };

/** KMB pet buses (PB) and event tours (PN): booked ahead and in no timetable. */
const SPECIAL = /^P[BN]\d/;

/** MTR publishes no timetable. Typical daytime gaps in seconds; live arrivals override them. */
const MTR_HEADWAY: Record<string, number> = { AEL: 600, DRL: 600, EAL: 360, ISL: 240, KTL: 240, SIL: 240, TCL: 480, TKL: 300, TML: 360, TWL: 240 };
const LRT_HEADWAY = 480;
const RAIL_START = 5 * 3600 + 50 * 60;
const RAIL_END = 24 * 3600 + 50 * 60;

const hhmm = (t: string) => +t.slice(0, -2) * 3600 + +t.slice(-2) * 60;

function readFreq(freq: HkbusRoute['freq']): Freq[] | null {
  if (!freq) return null;
  const out: Freq[] = [];
  for (const [service, windows] of Object.entries(freq)) {
    for (const [from, w] of Object.entries(windows)) {
      const start = hhmm(from);
      if (!w) { out.push([service, start, start, 0]); continue; }
      let end = hhmm(w[0]);
      if (end <= start) end += 86400;
      out.push([service, start, end, +w[1]]);
    }
  }
  return out.length ? out : null;
}

/** Drops internal stop codes, and uses the character in 荔枝角 and 荔景 that signs and keyboards have. */
const cleanName = (s: string) => s.replace(/\s*\([A-Z]{2}\d{2,4}\)\s*$/, '').replace(/茘/g, '荔').replace(/\s+/g, ' ').trim();
const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/**
 * In rush hours some Tseung Kwan O line trains run straight between North Point and LOHAS Park. The source lists only the
 * shuttle, so join it to the main line, without a timetable: a journey uses these trains only when live times show one.
 */
function addThroughTrains(patterns: Pattern[], stops: Stop[]) {
  const find = (from: string, to: string) => patterns.find((p) => p.route === 'TKL' && stops[p.stops[0]].id === from && stops[p.stops[p.stops.length - 1]].id === to);
  const join = (a: Pattern | undefined, b: Pattern | undefined, dest: string) => {
    const change = a?.stops.findIndex((s) => stops[s].id === 'TKO') ?? -1;
    const start = b?.stops.findIndex((s) => stops[s].id === 'TKO') ?? -1;
    if (!a || !b || change < 0 || start < 0) return;
    const off = [...a.off.slice(0, change), ...b.off.slice(start).map((t) => a.off[change] + t - b.off[start])];
    patterns.push({ ...a, dest, stops: [...a.stops.slice(0, change), ...b.stops.slice(start)], off, freq: null });
  };
  join(find('NOP', 'POA'), find('TIK', 'LHP'), '康城');
  join(find('LHP', 'TIK'), find('POA', 'NOP'), '北角');
}

export function buildNetwork({ hkbus, times, gtfs }: Sources): Network {
  const stops: Stop[] = [];
  const index = new Map<string, number>();
  const addStop = (s: Stop) => {
    let i = index.get(s.id);
    if (i === undefined) { i = stops.push(s) - 1; index.set(s.id, i); }
    return i;
  };
  const patterns: Pattern[] = [];

  for (const r of Object.values(hkbus.routeList)) {
    const co = r.co.find((c) => OPS[c] && r.stops[c]?.length);
    if (!co || (co === 'kmb' && SPECIAL.test(r.route))) continue;
    const ids = r.stops[co].filter((id) => hkbus.stopList[id]);
    if (ids.length < 2 || ids.length !== r.stops[co].length) continue;
    const op = OPS[co];
    // The source lists a Light Rail loop once round. Going round again lets riders pass the point where its list starts.
    if (op === 'lrt' && /循環/.test(r.dest.zh)) ids.push(...ids.slice(0, -1));
    const at = ids.map((id) => {
      const s = hkbus.stopList[id];
      return addStop({ id, lat: round5(s.location.lat), lng: round5(s.location.lng), name: cleanName(s.name.zh || s.name.en), ...((op === 'mtr' || op === 'lrt') && s.name.en ? { en: s.name.en } : {}) });
    });
    const off = [0];
    for (let i = 1; i < at.length; i++) off.push(off[i - 1] + rideSeconds(op, stops[at[i - 1]], stops[at[i]], times[ids[i - 1]]?.[ids[i]]));

    let freq = readFreq(r.freq);
    if (op === 'mtr') freq = [['*', RAIL_START, RAIL_END, MTR_HEADWAY[r.route] ?? 360]];
    // Starred and SPR services are extras that run only at certain hours, so only live data can vouch for them.
    if (op === 'lrt') freq = /\*$|^SPR$/.test(r.route) ? null : [['*', RAIL_START, RAIL_END, LRT_HEADWAY]];

    const p: Pattern = { op, route: r.route, dest: cleanName(r.dest.zh || r.dest.en), stops: at, off, freq };
    if (op === 'mtr' || op === 'lrt') p.allStops = true;
    if (r.bound[co]) p.bound = r.bound[co];
    if (op === 'kmb') p.svc = String(r.serviceType);
    if (op === 'gmb' && r.gtfsId) p.gid = r.gtfsId;
    if (op === 'nlb' && r.nlbId) p.nid = r.nlbId;
    const partner = r.co.find((c) => c !== co && (c === 'kmb' || c === 'ctb') && r.stops[c]?.length === ids.length);
    if (partner && r.bound[partner]) p.joint = { op: partner as 'kmb' | 'ctb', bound: r.bound[partner], stops: r.stops[partner] };
    patterns.push(p);
  }

  addThroughTrains(patterns, stops);

  const gtfsStops = new Map(gtfs.stops.map((s) => [s.id, s]));
  for (const g of gtfs.patterns) {
    const at = g.stops.map((id) => {
      const s = gtfsStops.get(id)!;
      return addStop({ ...s, lat: round5(s.lat), lng: round5(s.lng) });
    });
    patterns.push({ op: g.op, route: g.route, dest: g.dest, stops: at, off: g.off, freq: g.freq });
  }

  const fallback = Object.fromEntries(Object.entries(hkbus.serviceDayMap).map(([id, d]) => [id, d.join('') + d[0]]));
  return {
    builtAt: new Date().toISOString(),
    holidays: [...new Set([...hkbus.holidays, ...gtfs.holidays])].sort(),
    services: { ...fallback, ...gtfs.services },
    stops,
    patterns,
  };
}
