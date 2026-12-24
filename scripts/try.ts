/** Plans a trip from the command line with live data: npm run try -- 22.2977,114.1722 22.2822,114.1577 */
import { readFileSync } from 'node:fs';
import { Router } from '../src/core/raptor.ts';
import type { LatLng, Network } from '../src/core/types.ts';
import { Planner } from '../src/planner.ts';

const point = (s: string): LatLng => {
  const [lat, lng] = s.split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error(`Not a "lat,lng" pair: ${s}`);
  return { lat, lng };
};
const [from, to] = process.argv.slice(2).map(point);
const net: Network = JSON.parse(readFileSync('public/data/network.json', 'utf8'));
const now = Math.floor(Date.now() / 1000);
const { options, feedsDown } = await new Planner(net, new Router(net)).plan(from, to, now);

const clock = (t: number) => new Date((t + 8 * 3600) * 1000).toISOString().slice(11, 16);
const LABEL = { live: '即時', schedule: '班次表', unconfirmed: '未確認' };
console.log(`${clock(now)} 出發${feedsDown.length ? `（冇即時數據：${feedsDown.join('、')}）` : ''}`);
for (const o of options) {
  console.log(`\n${clock(o.arriveAt)} 到，${Math.round((o.arriveAt - now) / 60)} 分鐘${o.fastestBoard ? '  ［最快上車］' : ''}`);
  for (const l of o.legs) {
    const p = net.patterns[l.pattern];
    console.log(`  行 ${Math.round(l.walkBefore / 60)} 分 → ${clock(l.boardAt)}［${LABEL[l.source]}］${p.op} ${p.route} 往${p.dest}：${net.stops[p.stops[l.from]].name} → ${net.stops[p.stops[l.to]].name}（${clock(l.alightAt)}）`);
  }
  console.log(`  行 ${Math.round(o.walkAfter / 60)} 分`);
}
if (!options.length) console.log('搵唔到方案');
