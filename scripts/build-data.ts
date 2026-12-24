import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { parseTile } from '../src/map/tile.ts';
import { buildNetwork, type HkbusData } from './lib/buildNetwork.ts';
import { withExits, type Exits } from './lib/exits.ts';
import { extractGtfs } from './lib/gtfs.ts';
import { withCurrentMinibusStops } from './lib/minibus.ts';
import { walkMap } from './lib/streets.ts';
import { problems } from './lib/validate.ts';

const URLS = {
  hkbus: 'https://raw.githubusercontent.com/hkbus/hk-bus-crawling/gh-pages/routeFareList.min.json',
  times: 'https://raw.githubusercontent.com/HK-Bus-ETA/hk-bus-time-between-stops/refs/heads/pages/times/all.json',
  gtfs: 'https://static.data.gov.hk/td/pt-headway-tc/gtfs.zip',
};

async function download(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      if (attempt === 3) throw new Error(`${url}: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
}

/** One small answer out of a thousand: worth a second try, but not a long wait. */
async function ask(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
}

const [{ hkbus, moved, unchecked }, times, zip] = await Promise.all([
  download(URLS.hkbus).then((r) => r.json()).then((data) => withCurrentMinibusStops(data as HkbusData, ask)),
  download(URLS.times).then((r) => r.json()),
  download(URLS.gtfs).then((r) => r.arrayBuffer()),
]);
const NEEDED = new Set(['routes.txt', 'trips.txt', 'frequencies.txt', 'stops.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt']);
const files = Object.fromEntries(
  Object.entries(unzipSync(new Uint8Array(zip), { filter: (f) => NEEDED.has(f.name) })).map(([n, b]) => [n, strFromU8(b)]),
);

const net = buildNetwork({ hkbus, times: times as never, gtfs: extractGtfs(files) });
net.walk = walkMap(readdirSync('public/map').map((file) => parseTile(file.replace('.json', ''), JSON.parse(readFileSync(`public/map/${file}`, 'utf8')))));
const noExits = withExits(net, JSON.parse(readFileSync('data/station-exits.json', 'utf8')) as Exits);
const bad = problems(net);
if (bad.length) {
  console.error(`Not written: ${bad.join('; ')}`);
  process.exit(1);
}

const json = JSON.stringify(net);
mkdirSync('public/data', { recursive: true });
writeFileSync('public/data/network.json', json);

const count: Record<string, number> = {};
for (const p of net.patterns) count[p.op] = (count[p.op] ?? 0) + 1;
console.log(`${net.patterns.length} routes, ${net.stops.length} stops, ${(json.length / 1e6).toFixed(1)} MB (${(gzipSync(json).length / 1e6).toFixed(2)} MB compressed)`);
console.log(`minibuses moved to their current stops: ${moved.join(' ') || 'none'}; not checked: ${unchecked}`);
console.log(`stations without exits: ${noExits.join(' ') || 'none'}`);
console.log(count, `without timetable: ${net.patterns.filter((p) => !p.freq).length}`);
