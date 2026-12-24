import type { Option } from '../core/retime.ts';
import type { Network } from '../core/types.ts';
import { breakdown } from './breakdown.ts';
import { until } from './format.ts';

export interface Difference {
  /** how much later than the first journey it gets there */
  when: string;
  /** how long it leaves you waiting; null for a walk */
  wait: string | null;
  /** the best reason to take it instead, or not to */
  plus: string | null;
  /** plus is a warning */
  doubt: boolean;
}

/** Fewer minutes less on foot than this make no difference to anyone. */
const WORTH_SAYING = 3;

const minute = (t: number) => Math.floor(t / 60);

/** What sets a journey apart from the first one listed. */
export function differs(o: Option, first: Option, net: Network, now: number): Difference {
  const [mine, best] = [breakdown(o, net, now), breakdown(first, net, now)];
  const late = minute(o.arriveAt) - minute(first.arriveAt);
  const rail = (j: Option) => j.legs.every((l) => net.patterns[l.pattern].op === 'mtr');
  const changes = first.legs.length - o.legs.length;
  const reason = () => {
    if (!o.confirmed) return '未確認有車';
    if (!o.legs.length) return '全程行路';
    if (o.fastestBoard) return `最快上車：${until(o.legs[0].boardAt, now)}`;
    if (changes > 0) return o.legs.length === 1 ? '唔使轉車' : '少轉一次車';
    if (best.walk - mine.walk >= WORTH_SAYING) return `少行 ${best.walk - mine.walk} 分`;
    if (rail(o) && !rail(first)) return '全程港鐵';
    return null;
  };
  return {
    when: late > 0 ? `遲 ${late} 分` : late < 0 ? `早 ${-late} 分` : '同時到',
    wait: !o.legs.length ? null : mine.wait ? `等 ${mine.wait} 分` : '唔使等',
    plus: reason(),
    doubt: !o.confirmed,
  };
}
