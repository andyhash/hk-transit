import type { Freq, Op } from '../../src/core/types.ts';
import { distance } from '../../src/core/geo.ts';

export interface GtfsStop { id: string; lat: number; lng: number; name: string }
export interface GtfsPattern { op: Op; route: string; dest: string; stops: string[]; off: number[]; freq: Freq[] }
export interface GtfsExtract { services: Record<string, string>; holidays: string[]; stops: GtfsStop[]; patterns: GtfsPattern[] }

const AGENCY: Record<string, { op: Op; label: string }> = {
  TRAM: { op: 'tram', label: '電車' },
  PTRAM: { op: 'peak', label: '山頂纜車' },
  FERRY: { op: 'ferry', label: '渡輪' },
  DB: { op: 'resbus', label: '' },
  PI: { op: 'resbus', label: '' },
};

function splitLine(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export function parseCsv(text: string, keep: (line: string) => boolean = () => true): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  let head: string[] | null = null;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.slice(pos, text[end - 1] === '\r' ? end - 1 : end);
    pos = end + 1;
    if (!line) continue;
    if (!head) { head = splitLine(line); continue; }
    if (!keep(line)) continue;
    const cells = splitLine(line);
    rows.push(Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ''])));
  }
  return rows;
}

const seconds = (hms: string) => {
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
};

/** "[KMB] 甲<BR>乙|[CTB] 丙" -> "甲 乙" */
const stopName = (raw: string) =>
  raw.split('|')[0].replace(/^\[[^\]]*\]\s*/, '').replace(/<BR\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();

function readServices(files: Record<string, string>) {
  const dates = parseCsv(files['calendar_dates.txt']);
  const added = new Set(dates.filter((d) => d.exception_type === '1').map((d) => d.service_id));
  const removed = new Set(dates.filter((d) => d.exception_type === '2').map((d) => d.service_id));
  const services: Record<string, string> = {};
  for (const c of parseCsv(files['calendar.txt'])) {
    const week = c.sunday + c.monday + c.tuesday + c.wednesday + c.thursday + c.friday + c.saturday;
    const holiday = added.has(c.service_id) || (!removed.has(c.service_id) && week === '1111111');
    services[c.service_id] = week + (holiday ? '1' : '0');
  }
  return { services, holidays: [...new Set(dates.map((d) => d.date))].sort() };
}

export function extractGtfs(files: Record<string, string>): GtfsExtract {
  const routes = new Map(parseCsv(files['routes.txt']).filter((r) => AGENCY[r.agency_id]).map((r) => [r.route_id, r]));
  // trip ids start with "<route id>-", which lets the 1.4M-row stop_times file be filtered cheaply
  const wanted = (line: string) => routes.has(line.slice(0, line.indexOf('-')));

  const trips = new Map(parseCsv(files['trips.txt']).filter((t) => routes.has(t.route_id)).map((t) => [t.trip_id, t]));
  const frequencies = Map.groupBy(parseCsv(files['frequencies.txt'], wanted), (f) => f.trip_id);
  const times = Map.groupBy(parseCsv(files['stop_times.txt'], wanted), (s) => s.trip_id);
  const stops = new Map<string, GtfsStop>(
    parseCsv(files['stops.txt']).map((s) => [s.stop_id, { id: `G${s.stop_id}`, lat: +s.stop_lat, lng: +s.stop_lon, name: stopName(s.stop_name) }]),
  );

  const patterns = new Map<string, GtfsPattern>();
  const used = new Set<string>();
  for (const [tripId, trip] of trips) {
    const seq = (times.get(tripId) ?? []).filter((s) => stops.has(s.stop_id)).sort((a, b) => +a.stop_sequence - +b.stop_sequence);
    if (seq.length < 2 || !seq[0].arrival_time) continue;
    const key = `${trip.route_id}|${seq.map((s) => s.stop_id).join(',')}`;
    const start = seconds(seq[0].arrival_time);
    let p = patterns.get(key);
    if (!p) {
      const route = routes.get(trip.route_id)!;
      const { op, label } = AGENCY[route.agency_id];
      const at = seq.map((s) => stops.get(s.stop_id)!);
      at.forEach((s) => used.add(s.id));
      p = { op, route: route.route_short_name || label, dest: at[at.length - 1].name, stops: at.map((s) => s.id), off: fillTimes(seq.map((s) => s.arrival_time), at), freq: [] };
      patterns.set(key, p);
    }
    const windows = frequencies.get(tripId);
    if (windows) for (const f of windows) p.freq.push([trip.service_id, seconds(f.start_time), seconds(f.end_time), +f.headway_secs]);
    else p.freq.push([trip.service_id, start, start, 0]);
  }
  return { ...readServices(files), stops: [...stops.values()].filter((s) => used.has(s.id)), patterns: [...patterns.values()] };
}

/** Only timing points carry a time; spread the gaps between them in proportion to distance. */
function fillTimes(raw: string[], at: GtfsStop[]): number[] {
  const known = raw.map((t) => (t ? seconds(t) : null));
  const base = known[0]!;
  const off = known.map((t) => (t === null ? null : t - base));
  let last = 0;
  for (let i = 1; i < off.length; i++) {
    if (off[i] === null) continue;
    const gaps = [];
    for (let j = last; j < i; j++) gaps.push(Math.max(1, distance(at[j], at[j + 1])));
    const total = gaps.reduce((a, b) => a + b, 0);
    let run = 0;
    for (let j = last + 1; j < i; j++) {
      run += gaps[j - last - 1];
      off[j] = Math.round(off[last]! + ((off[i]! - off[last]!) * run) / total);
    }
    last = i;
  }
  // a trailing stop with no time at all: assume it follows a minute after the one before
  for (let i = last + 1; i < off.length; i++) off[i] = off[i - 1]! + 60;
  return off as number[];
}
