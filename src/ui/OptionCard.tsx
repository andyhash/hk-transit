import { start } from '../core/follow.ts';
import type { Option } from '../core/retime.ts';
import type { Network } from '../core/types.ts';
import { breakdown } from './breakdown.ts';
import { differs } from './compare.ts';
import { until } from './format.ts';
import { Next } from './icons.tsx';
import { Arrive, Badge, Plates, SourceTag, Strip, Totals } from './Parts.tsx';
import { step } from './step.ts';

interface Props { option: Option; net: Network; now: number; onOpen: () => void }

/** The journey to take, unless there is a reason not to: everything about it, and what to do now. */
export function Lead({ option: o, net, now, tag, destination, onOpen }: Props & { tag: string; destination: string }) {
  const times = breakdown(o, net, now);
  const first = o.legs[0];
  const { title, detail } = step(start(o), net, now, destination);
  return (
    <button type="button" class="card lead" onClick={onOpen}>
      <span class="top">
        <Arrive t={o.arriveAt} now={now} />
        <span class="aside"><span class="tags"><span class="tag">{tag}</span>{o.fastestBoard && <span class="tag">最快上車</span>}</span><span class="total">{times.total} 分鐘</span></span>
      </span>
      <Strip option={o} net={net} times={times} />
      <Totals times={times} walkOnly={!first} />
      <span class="go">
        <span><b>{title}</b>{first && <b class="due"><Badge p={net.patterns[first.pattern]} /> {until(first.boardAt, now)}</b>}</span>
        <span><small>{detail}</small>{first && <small class="due"><SourceTag source={first.source} /></small>}</span>
      </span>
    </button>
  );
}

/** Another journey in one line: when it gets there, on what, and what sets it apart from the first. */
export function Row({ option: o, net, now, best, onOpen }: Props & { best: Option }) {
  const { when, wait, plus, doubt } = differs(o, best, net, now);
  return (
    <button type="button" class="card row" onClick={onOpen}>
      <span class="ends"><Arrive t={o.arriveAt} now={now} bare /><span class="total">{breakdown(o, net, now).total} 分鐘</span></span>
      <span class="how">
        <Plates option={o} net={net} />
        <span class="why">{[when, wait].filter(Boolean).map((s) => <span key={s}>{s}</span>)}{plus && <b class={doubt ? 'doubt' : ''}>{plus}</b>}</span>
      </span>
      {o.legs[0] && <SourceTag source={o.legs[0].source} bare />}
      <Next />
    </button>
  );
}
