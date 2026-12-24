/**
 * One reader per live-arrival feed. Each takes the feed's JSON and returns the vehicles that serve one stop.
 * They throw on anything unrecognisable; the client turns that into "feed unavailable".
 */
export interface Arrival {
  /** epoch seconds */
  t: number;
  /** true when the feed is quoting its timetable rather than tracking a vehicle */
  scheduled: boolean;
}

type Json = any;

const time = (iso: string) => Math.round(Date.parse(iso) / 1000);
/** "2026-12-23 00:46:52", which is Hong Kong time without saying so */
const hkTime = (s: string) => time(`${s.replace(' ', 'T')}+08:00`);
const tidy = (list: Arrival[]) => list.filter((a) => Number.isFinite(a.t)).sort((a, b) => a.t - b.t);

/** Versions of one route number their stops slightly differently; much further apart is another place on it. */
const SLIP = 6;

/** Which call at a stop is wanted, as stop numbers counted from 1: a circular route comes by some stops twice. */
interface Pass { bound: string; seq: number; passes: number[] }

const atPass = (rows: Json[], { seq, passes }: Pass): Json[] =>
  rows.filter((r) => Math.abs(r.seq - seq) <= SLIP && passes.every((other) => Math.abs(r.seq - seq) <= Math.abs(r.seq - other)));

export function kmb(json: Json, q: Pass): Arrival[] {
  const rows = json.data.filter((r: Json) => r.dir === q.bound);
  return tidy(atPass(rows, q).filter((r) => r.eta).map((r) => ({ t: time(r.eta), scheduled: /原定|預定/.test(r.rmk_tc ?? '') })));
}

export function ctb(json: Json, q: Pass): Arrival[] {
  const rows = json.data.filter((r: Json) => q.bound.includes(r.dir));
  return tidy(atPass(rows, q).filter((r) => r.eta).map((r) => ({ t: time(r.eta), scheduled: /原定|預定/.test(r.rmk_tc ?? '') })));
}

export function gmb(json: Json, q: { bound: string; seq: number }): Arrival[] {
  const direction = q.bound === 'I' ? 2 : 1;
  const rows = json.data.filter((r: Json) => r.route_seq === direction && r.stop_seq === q.seq);
  if (rows.some((r: Json) => !r.enabled)) throw new Error('This stop is not tracked');
  return tidy(
    rows
      .flatMap((r: Json) => r.eta)
      .map((e: Json) => ({ t: time(e.timestamp), scheduled: /未開出|預定/.test(e.remarks_tc ?? '') })),
  );
}

export function nlb(json: Json): Arrival[] {
  return tidy(
    json.estimatedArrivals
      .filter((e: Json) => e.estimatedArrivalTime)
      .map((e: Json) => ({ t: hkTime(e.estimatedArrivalTime), scheduled: Number(e.departed) !== 1 || Number(e.noGPS) === 1 })),
  );
}

const NO_ARRIVAL = '108000'; // sent at a terminus, where only the departure time means anything

export function mtrBus(json: Json, q: { stopId: string; now: number }): Arrival[] {
  return tidy(
    json.busStop
      .filter((s: Json) => s.busStopId === q.stopId)
      .flatMap((s: Json) => s.bus)
      .map((b: Json) => ({
        t: q.now + Number(b.arrivalTimeInSecond === NO_ARRIVAL ? b.departureTimeInSecond : b.arrivalTimeInSecond),
        scheduled: b.isScheduled === '1',
      })),
  );
}

export type Notice = 'delay' | 'special';

/** What MTR says about the line as a whole: running late, or running to a special plan in place of the usual times. */
export function mtrNotice(json: Json): Notice | null {
  if (json?.isdelay === 'Y') return 'delay';
  return json?.status === 0 && (json.url || /special|特別/i.test(json.message ?? '')) ? 'special' : null;
}

/** beyond: codes of the stations a useful train may end at. One ending before our stop is no use. */
export function mtr(json: Json, q: { key: string; beyond: string[] }): Arrival[] {
  if (json.status !== 1) {
    if (json.error?.errorCode === 'NT-204') return [];
    throw new Error(json.message ?? 'MTR feed error');
  }
  const { UP = [], DOWN = [] } = json.data[q.key];
  return tidy(
    [...UP, ...DOWN]
      .filter((r: Json) => r.valid === 'Y' && q.beyond.includes(r.dest))
      .map((r: Json) => ({ t: hkTime(r.time), scheduled: false })),
  );
}

/** beyond: stop names from the one we need onwards, plus the route's destination */
export function lrt(json: Json, q: { route: string; beyond: string[] }): Arrival[] {
  if (json.status !== 1) throw new Error('Light Rail feed error');
  const now = hkTime(json.system_time);
  return tidy(
    json.platform_list
      .flatMap((p: Json) => p.route_list ?? [])
      .filter((r: Json) => r.route_no === q.route && !r.stop && (r.dest_ch.includes('循環') || q.beyond.includes(r.dest_ch)))
      // "Arriving", "Departing" and "-" all mean it is here
      .map((r: Json) => ({ t: now + (parseInt(r.time_en, 10) || 0) * 60, scheduled: false })),
  );
}
