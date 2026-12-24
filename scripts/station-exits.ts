/**
 * Makes data/station-exits.json: where the way in is at every MTR station, from the Lands Department's place search.
 * Exits seldom change, so this is run by hand now and then, after `npm run data`: node scripts/station-exits.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { distance, hk80ToWgs84 } from '../src/core/geo.ts';
import type { Network } from '../src/core/types.ts';

const SEARCH = 'https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q=';
/** Metres from the middle of a station beyond which an exit must belong to something else. */
const FAR = 900;

const net: Network = JSON.parse(readFileSync('public/data/network.json', 'utf8'));
const stations = [...new Set(net.patterns.filter((p) => p.op === 'mtr').flatMap((p) => p.stops))].map((i) => net.stops[i]);
const found: Record<string, [string, number, number][]> = {};

async function look(name: string, tries = 3): Promise<{ nameZH: string; x: number; y: number }[]> {
  try {
    const res = await fetch(SEARCH + encodeURIComponent(name), { headers: { 'User-Agent': '' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    if (tries > 1) return look(name, tries - 1);
    throw e;
  }
}

const queue = [...stations];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    const label = new RegExp(`^港鐵${s.name}站[-－]([A-Z]\\d*)(?:進出口|出口|入口)$`);
    const exits = new Map<string, [string, number, number]>();
    for (const q of [`港鐵${s.name}站進出口`, `港鐵${s.name}站出口`]) for (const r of await look(q)) {
      const m = r.nameZH.match(label);
      if (!m) continue;
      const at = hk80ToWgs84(r.x, r.y);
      if (distance(at, s) < FAR) exits.set(m[1], [m[1], +at.lat.toFixed(5), +at.lng.toFixed(5)]);
    }
    found[s.name] = [...exits.values()].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
  }
}));

const none = stations.filter((s) => !found[s.name].length).map((s) => s.name);
const sorted = Object.fromEntries(Object.entries(found).filter(([, exits]) => exits.length).sort(([a], [b]) => a.localeCompare(b, 'zh-HK')));
if (stations.length - none.length < 90) throw new Error(`Only ${stations.length - none.length} of ${stations.length} stations have exits: something is wrong with the search`);
writeFileSync('data/station-exits.json', `${JSON.stringify(sorted, null, 0).replaceAll('],"', '],\n"')}\n`);
console.log(`${Object.values(sorted).flat().length} exits at ${Object.keys(sorted).length} stations. None found: ${none.join('、') || '-'}`);
