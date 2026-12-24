import { stopOf, type Following } from '../core/follow.ts';
import type { TimedLeg } from '../core/retime.ts';
import type { Network, Op, Pattern, Stop } from '../core/types.ts';
import { clockOn, minutes, serviceName } from './format.ts';

const STREET = /(?:道|路|街|徑|里|坊|巷|段)[東南西北中]?$/;
const BRACKET = /\s*[（(][^（）()]*[）)]\s*$/;
/** Names shorter than this need what is in the brackets behind them. */
const NAME = 4;

/** What people call a stop. Its full name can hold a street, a landmark and a direction. */
export function shortName(name: string): string {
  const plain = (s: string) => { const bare = s.replace(BRACKET, ''); return bare.length >= NAME ? bare : s; };
  const [first, where] = name.split(/\s*[,，]\s*/, 2);
  if (!where || !STREET.test(first.replace(BRACKET, ''))) return plain(first);
  // Minibuses give the street, then where on it.
  const landmark = where.replace(/^近\s*/, '');
  if (landmark !== where) return STREET.test(landmark) ? `${plain(first)}近${landmark}` : `${plain(landmark)}附近`;
  return STREET.test(where) ? plain(first) : plain(where);
}

/** The name of a stop as said in a sentence. */
export const calledAt = (stop: Stop, op: Op) => (op === 'mtr' || op === 'lrt' ? `${stop.name}站` : shortName(stop.name));

/** An end of a walk: a stop, and the vehicle that brings you or takes you from there. */
export interface End { leg: TimedLeg; stop: Stop; pattern: Pattern }

/** Seconds on foot below which there is no walk to speak of, only a change of platform. */
const NO_WALK = 30;
/** Someone this many seconds' walk from their stop is as good as there. In a station, phones are often further out than that. */
const AT_STOP = 60;
const IN_STATION = 150;
const SET_OFF = 120;

/** The next walk along streets. from: null for where the traveller is now; to: null for the destination. */
export function nextWalk({ option: { legs }, boarded }: Following, net: Network, now: number): { from: End | null; to: End | null } {
  const end = (leg: TimedLeg, which: 'from' | 'to'): End => ({ leg, stop: stopOf(net, leg, which), pattern: net.patterns[leg.pattern] });
  if (!boarded) return { from: null, to: legs.length ? end(legs[0], 'from') : null };
  for (let i = boarded; i < legs.length; i++) {
    if (legs[i].walkBefore < NO_WALK) continue;
    return { from: i > boarded || now < legs[i - 1].alightAt ? end(legs[i - 1], 'to') : null, to: end(legs[i], 'from') };
  }
  const last = legs[legs.length - 1];
  return { from: boarded < legs.length || now < last.alightAt ? end(last, 'to') : null, to: null };
}

/** What the traveller has to do now, in as few words as it takes. */
export function step({ option, boarded, atStop }: Following, net: Network, now: number, destination: string): { title: string; detail: string } {
  const { legs } = option;
  const place = (leg: TimedLeg, which: 'from' | 'to') => calledAt(stopOf(net, leg, which), net.patterns[leg.pattern].op);
  const vehicle = (leg: TimedLeg) => { const name = serviceName(net.patterns[leg.pattern]); return /^[A-Za-z0-9]/.test(name) ? ` ${name}` : name; };
  const next = legs[boarded] as TimedLeg | undefined;
  const riding = legs[boarded - 1] as TimedLeg | undefined;

  if (riding && now < riding.alightAt) {
    const left = riding.alightAt - now;
    return { title: `喺${place(riding, 'to')}落車`, detail: left <= 60 ? '就嚟到' : `約 ${minutes(left)} 分鐘後` };
  }
  if (!next) {
    const left = option.arriveAt - now;
    return left > 0 ? { title: `行去${destination}`, detail: `行 ${minutes(left)} 分鐘` } : { title: `就到${destination}`, detail: '少過 1 分鐘' };
  }
  const close = next.walkBefore <= (net.patterns[next.pattern].op === 'mtr' ? IN_STATION : AT_STOP);
  if (atStop !== null ? close : !riding && next.walkBefore < NO_WALK) return { title: `等${vehicle(next)}`, detail: `喺${place(next, 'from')}` };
  if (riding) {
    return next.walkBefore < NO_WALK
      ? { title: `轉${vehicle(next)}`, detail: `喺${place(next, 'from')}` }
      : { title: `行去${place(next, 'from')}`, detail: `行 ${minutes(next.walkBefore)} 分鐘，轉${vehicle(next)}` };
  }
  const spare = option.departAt - now;
  return {
    title: spare < SET_OFF ? '而家出發' : `${Math.floor(spare / 60)} 分鐘內出發`,
    detail: `行 ${minutes(next.walkBefore)} 分鐘到${place(next, 'from')}`,
  };
}

/** What it costs to miss this one. */
export function missed({ boardAt, source, next }: TimedLeg, now: number): string {
  if (!next) return '趕唔切：未知下一班幾時到';
  if (next.source === 'unconfirmed') return '趕唔切：可能已經冇下一班車';
  const wait = Math.max(1, Math.floor(next.t / 60) - Math.floor(boardAt / 60)); // as read off a clock
  if (wait > 60) return `趕唔切：下一班要等到 ${clockOn(next.t, now)}`;
  return `趕唔切：再等${next.source === 'live' && source === 'live' ? '' : '約'} ${wait} 分鐘`;
}
