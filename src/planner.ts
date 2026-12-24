import { gotOn, isAt, leftBehind, notOn, stopOf, underWay, type Following } from './core/follow.ts';
import { distance } from './core/geo.ts';
import { rank, retime, type Option, type Progress } from './core/retime.ts';
import { Timetable } from './core/timetable.ts';
import type { Candidate, LatLng, Leg, Network, Op } from './core/types.ts';
import { EtaClient, hasLive, type EtaResult, type Fetch } from './eta/client.ts';
import type { Notice } from './eta/parsers.ts';

export interface PlanResult {
  options: Option[];
  /** operators whose live feed gave no usable answer at all this time */
  feedsDown: Op[];
  /** MTR lines running late or to a special plan */
  notices: { line: string; kind: Notice }[];
  /** the journey being followed with fresh times, listed or not; null if it can no longer be made */
  followed: Following | null;
}

export interface PlanExtras {
  /** receives timetable-only results while live arrivals load */
  onEarly?: (options: Option[]) => void;
  /** keep timing this journey even when better ones push it off the list */
  follow?: Following;
  /** where the traveller's phone is; leave out when the start was typed in and they may be anywhere */
  here?: LatLng;
}

const LATER_LEGS_FOR = 8; // journeys worth checking connections on
const CONNECTION_HORIZON = 60 * 60;
/** A position further than this from where they should have got off is one the phone could not update underground. */
const LOST = 1500;

/** What a Router can say, or one in a worker, which takes its time. */
export interface Finder {
  candidates(o: LatLng, d: LatLng, now: number): Candidate[] | Promise<Candidate[]>;
  walk(from: LatLng, to: LatLng): number | Promise<number>;
}

export class Planner {
  private readonly net: Network;
  private readonly finder: Finder;
  private readonly fetchFn?: Fetch;

  constructor(net: Network, finder: Finder, fetchFn?: Fetch) {
    this.net = net;
    this.finder = finder;
    this.fetchFn = fetchFn;
  }

  async plan(o: LatLng, d: LatLng, now: number, { onEarly, follow, here }: PlanExtras = {}): Promise<PlanResult> {
    const candidates = await this.finder.candidates(o, d, now);
    const tt = new Timetable(this.net, now);
    const client = new EtaClient(this.net, now, this.fetchFn);
    const etas = new Map<string, EtaResult>();
    const id = (l: Leg) => `${l.pattern}/${l.from}/${l.to}`;
    const eta = (l: Leg) => etas.get(id(l));
    const time = (list: Candidate[]) => list.flatMap((c) => retime(c, this.net, tt, now, eta) ?? []);
    const load = (legs: Leg[]) =>
      Promise.all(
        legs
          .filter((l) => hasLive(this.net.patterns[l.pattern].op) && !etas.has(id(l)))
          .map(async (l) => { etas.set(id(l), await client.get(l.pattern, l.from, l.to)); }),
      );
    const later = (option: Option, boarded = 0) => option.legs.slice(boarded + 1).filter((l) => l.readyAt - now < CONNECTION_HORIZON);

    onEarly?.(rank(time(candidates), now));

    /** Times the journey being followed from where it has got to. */
    const carryOn = async (f: Following): Promise<Option | null> => {
      const from = await this.resume(o, d, f, now, here !== undefined);
      if (!from) return null;
      const again = () => retime(from.candidate, this.net, tt, now, eta, from.progress);
      await load(f.option.legs.slice(f.boarded, f.boarded + 1));
      const first = again();
      if (first) await load(later(first, f.boarded));
      return again();
    };
    const following = async (last: Following): Promise<Following | null> => {
      const f = here && leftBehind(last, this.net, here, now) ? notOn(last) : last;
      let { boarded, onSince } = f;
      let option = await carryOn(f);
      if (here && !f.missed && gotOn(f, this.net, here, now, option?.legs[boarded])) {
        option = await carryOn({ ...f, boarded: ++boarded, atStop: null });
        onSince = now;
      }
      if (!option) return null;
      const next = option.legs[boarded];
      const there = here && next && isAt(this.net, next, 'from', here);
      return { option, boarded, onSince, atStop: there ? now : here && boarded === f.boarded && !f.missed ? f.atStop : null };
    };
    const [followed] = await Promise.all([
      follow ? following(follow) : null,
      load(candidates.flatMap((c) => c.legs.slice(0, 1))).then(() =>
        load(time(candidates).sort((a, b) => a.arriveAt - b.arriveAt).slice(0, LATER_LEGS_FOR).flatMap((x) => later(x)))),
    ]);

    const answered = new Map<Op, boolean>();
    for (const [key, result] of etas) {
      const { op } = this.net.patterns[+key.split('/')[0]];
      answered.set(op, (answered.get(op) ?? false) || result.ok);
    }
    return {
      options: rank(time(candidates), now),
      feedsDown: [...answered].filter(([, ok]) => !ok).map(([op]) => op),
      notices: [...client.notices].map(([line, kind]) => ({ line, kind })),
      followed,
    };
  }

  /** Picks a journey up from where the traveller now is; null if it can no longer be made. */
  private async resume(o: LatLng, d: LatLng, { option, boarded }: Following, now: number, inPerson: boolean): Promise<{ candidate: Candidate; progress: Progress } | null> {
    const legs = [...option.legs];
    const last = legs[boarded - 1];
    if (last) legs[boarded - 1] = underWay(last, this.net, o, now);
    const done = legs.slice(0, boarded);
    if (last && done[boarded - 1].alightAt > now) return { candidate: { legs, walkAfter: option.walkAfter }, progress: { done } };

    // On foot, to the next stop or the end.
    const next = legs[boarded];
    const gotOff = last && stopOf(this.net, last, 'to');
    const from = gotOff && distance(o, gotOff) > LOST ? gotOff : o;
    const inside = gotOff && next && gotOff === stopOf(this.net, next, 'from'); // changing without leaving the station
    const walk = inside ? 0 : await this.finder.walk(from, next ? stopOf(this.net, next, 'from') : d);
    if (walk === Infinity) return null;
    if (!next) return { candidate: { legs, walkAfter: walk }, progress: { done } };
    legs[boarded] = { ...next, walkBefore: walk };
    return { candidate: { legs, walkAfter: option.walkAfter }, progress: { done, readySince: inPerson && isAt(this.net, next, 'from', from) ? next.readyAt : undefined } };
  }
}
