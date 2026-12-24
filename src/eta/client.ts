import type { Network, Op, Pattern } from '../core/types.ts';
import * as parse from './parsers.ts';
import type { Arrival, Notice } from './parsers.ts';

/** ok: the feed answered. ok with no times means it knows of no vehicles coming. */
export interface EtaResult { ok: boolean; times: Arrival[] }
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const LIVE = new Set<Op>(['kmb', 'ctb', 'gmb', 'nlb', 'mtrbus', 'lrt', 'mtr']);
export const hasLive = (op: Op) => LIVE.has(op);

const MAX_AT_ONCE = 8;
const FAILED: EtaResult = { ok: false, times: [] };
const RT = 'https://rt.data.gov.hk';

class Refused extends Error {
  readonly status: number;
  constructor(status: number) { super(`HTTP ${status}`); this.status = status; }
}

/** Fetches arrivals for one moment in time. Make a new one for each refresh. */
export class EtaClient {
  private readonly net: Network;
  private readonly now: number;
  private readonly fetchFn: Fetch;
  private readonly timeoutMs: number;
  /** MTR lines that are not running normally */
  readonly notices = new Map<string, Notice>();
  private readonly asked = new Map<string, Promise<unknown>>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(net: Network, now: number, fetchFn: Fetch = (u, i) => fetch(u, i), timeoutMs = 6000) {
    this.net = net;
    this.now = now;
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
  }

  /** Vehicles of this route calling at stop `from` that go on to stop `to`. */
  async get(patternIdx: number, from: number, to: number): Promise<EtaResult> {
    const p = this.net.patterns[patternIdx];
    const sources = this.sources(p, from, to);
    if (!sources.length) return FAILED;
    const results = await Promise.all(sources.map((s) => s.catch(() => null)));
    const times = results.flatMap((r) => r ?? []).sort((a, b) => a.t - b.t);
    return { ok: times.length > 0 || results.every((r) => r !== null), times };
  }

  private sources(p: Pattern, from: number, to: number): Promise<Arrival[]>[] {
    const id = this.net.stops[p.stops[from]].id;
    const seq = from + 1;
    const passes = p.stops.flatMap((s, i) => (s === p.stops[from] ? [i + 1] : []));
    const bus = (op: 'kmb' | 'ctb', stop: string, bound: string) =>
      op === 'kmb'
        ? this.json(`https://data.etabus.gov.hk/v1/transport/kmb/eta/${stop}/${p.route}/${p.svc ?? '1'}`).then((j) => parse.kmb(j, { bound, seq, passes }))
        : this.json(`${RT}/v2/transport/citybus/eta/CTB/${stop}/${p.route}`).then((j) => parse.ctb(j, { bound, seq, passes }));

    switch (p.op) {
      case 'kmb':
      case 'ctb': {
        const own = bus(p.op, id, p.bound ?? '');
        return p.joint ? [own, bus(p.joint.op, p.joint.stops[from], p.joint.bound)] : [own];
      }
      case 'gmb':
        return p.gid
          ? [this.json(`https://data.etagmb.gov.hk/eta/route-stop/${p.gid}/${id}`).then((j) => parse.gmb(j, { bound: p.bound ?? 'O', seq }), (e) => {
              if (e instanceof Refused && e.status === 404) return []; // the operator lists no such stop on this route
              throw e;
            })]
          : [];
      case 'nlb':
        return p.nid ? [this.json(`${RT}/v2/transport/nlb/stop.php?action=estimatedArrivals&routeId=${p.nid}&stopId=${id}&language=zh`).then(parse.nlb)] : [];
      case 'mtrbus':
        return [this.json(`${RT}/v1/transport/mtr/bus/getSchedule`, { language: 'zh', routeName: p.route }).then((j) => parse.mtrBus(j, { stopId: id, now: this.now }))];
      case 'mtr': {
        const beyond = this.onwards(p, to);
        return [this.json(`${RT}/v1/transport/mtr/getSchedule.php?line=${p.route}&sta=${id}`).then((j) => {
          const notice = parse.mtrNotice(j);
          if (notice) this.notices.set(p.route, notice);
          return notice === 'special' ? [] : parse.mtr(j, { key: `${p.route}-${id}`, beyond });
        })];
      }
      case 'lrt': {
        const beyond = [...p.stops.slice(to).map((s) => this.net.stops[s].name), p.dest];
        return [this.json(`${RT}/v1/transport/mtr/lrt/getSchedule?station_id=${id.slice(2)}`).then((j) => parse.lrt(j, { route: p.route.replace(/\*$/, ''), beyond }))];
      }
      default:
        return [];
    }
  }

  /** Stations of an MTR line from stop `to` onwards, down every branch: a train to any of them calls at `to` first. */
  private onwards(p: Pattern, to: number): string[] {
    const neighbours = new Map<number, Set<number>>();
    for (const { op, route, stops } of this.net.patterns) {
      if (op !== 'mtr' || route !== p.route) continue;
      for (let i = 1; i < stops.length; i++) {
        for (const [a, b] of [[stops[i - 1], stops[i]], [stops[i], stops[i - 1]]]) neighbours.set(a, (neighbours.get(a) ?? new Set()).add(b));
      }
    }
    const reached = new Set([p.stops[to]]);
    for (const s of reached) for (const n of neighbours.get(s) ?? []) if (n !== p.stops[to - 1]) reached.add(n);
    return [...reached].map((s) => this.net.stops[s].id);
  }

  private json(url: string, body?: object): Promise<unknown> {
    const key = body ? url + JSON.stringify(body) : url;
    let request = this.asked.get(key);
    if (!request) {
      request = this.load(url, body);
      this.asked.set(key, request);
    }
    return request;
  }

  private async load(url: string, body?: object): Promise<unknown> {
    if (this.active >= MAX_AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    else this.active++;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    try {
      // KMB lets browsers keep answers for five minutes, which would show buses that have gone.
      const init: RequestInit = { cache: 'no-store', signal: abort.signal };
      if (body) Object.assign(init, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const res = await this.fetchFn(url, init);
      if (!res.ok) throw new Refused(res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
      const next = this.waiting.shift(); // hand the slot straight on, or free it
      if (next) next();
      else this.active--;
    }
  }
}
