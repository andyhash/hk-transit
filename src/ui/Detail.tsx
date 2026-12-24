import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Following } from '../core/follow.ts';
import type { Option, TimedLeg } from '../core/retime.ts';
import type { LatLng, Network, Pattern } from '../core/types.ts';
import type { PlanResult } from '../planner.ts';
import { breakdown } from './breakdown.ts';
import { clock, clockOn, COMPANY, serviceName, until } from './format.ts';
import { Arrive, Badge, Disruptions, SourceTag, Totals } from './Parts.tsx';
import { missed, nextWalk, step } from './step.ts';
import { WalkMap } from './WalkMap.tsx';

interface Props {
  trip: Following;
  net: Network;
  now: number;
  /** where the trip starts; accuracy in metres when that is where the phone is */
  start: LatLng & { name: string; accuracy?: number };
  dest: LatLng & { name: string };
  /** a refresh found no way to make this journey any more */
  lost: boolean;
  notices: PlanResult['notices'];
  faster: { option: Option; seconds: number } | null;
  onSwitch: (o: Option) => void;
  /** the traveller says they did not get on after all */
  onMissed: () => void;
  onBack: () => void;
}

/** One journey: where to go now on a map, what to do now in the largest letters, and then everything after that. */
export function Detail({ trip, net, now, start, dest, lost, notices, faster, onSwitch, onMissed, onBack }: Props) {
  const { option: o, boarded } = trip;
  const times = breakdown(o, net, now);
  const riding = boarded > 0 && o.legs[boarded - 1].alightAt > now;
  const first = riding ? boarded - 1 : boarded; // rides already over are left out
  const { title, detail } = step(trip, net, now, dest.name);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), [o.key]);

  /** What there is to do between two vehicles, or before the first and after the last. */
  const between = (i: number) => {
    const next = times.legs[i];
    const train = i > first && net.patterns[o.legs[i - 1].pattern].op === 'mtr';
    if (!next) return times.last ? `${train ? '出閘' : ''}行 ${times.last} 分鐘` : '';
    const gate = net.patterns[o.legs[i].pattern].op !== 'mtr' ? '' : train && !next.walk ? '轉綫' : '入閘';
    return [next.walk > 0 && `${train ? '出閘' : ''}行 ${next.walk} 分鐘`, `${gate}等車${next.wait ? `約 ${next.wait} 分鐘` : '少過 1 分鐘'}`].filter(Boolean).join('，');
  };

  return (
    <main class="detail">
      <WalkMap walk={nextWalk(trip, net, now)} start={start} dest={dest} onBack={onBack} />
      <div class="sheet">
        <div role="status">
          {faster && (
            <div class="notice better">
              <p>而家{faster.option.legs.length ? <>改搭 <b>{faster.option.legs.map((l) => serviceName(net.patterns[l.pattern])).join(' 轉 ')}</b> </> : <b>行路</b>}會早 {Math.floor(faster.seconds / 60)} 分鐘到。</p>
              <button type="button" class="action" onClick={() => onSwitch(faster.option)}>睇呢個方案</button>
            </div>
          )}
          {lost && <div class="notice"><p>呢個方案已經更新唔到，架車可能啱啱開走。下面係最後一次嘅時間。</p></div>}
        </div>
        <div class="now">
          <h1 ref={heading} tabIndex={-1} class={title.length > 9 ? 'long' : ''}><b>{title}</b> <small>{detail}</small></h1>
          <p class="due"><Arrive t={o.arriveAt} now={now} /><span class="total">{times.total} 分鐘</span></p>
        </div>
        <Disruptions notices={notices} net={net} options={[{ ...o, legs: o.legs.slice(first) }]} />
        {o.legs[first] && <Vehicle leg={o.legs[first]} net={net} now={now} left={riding ? times.legs[first].ride : null} onMissed={onMissed} />}
        <Totals times={times} walkOnly={!o.legs.length} />
        <ol class="timeline">
          {!riding && <Point time={clock(now)} name={start.accuracy === undefined && !boarded ? start.name : '現在位置'}>{between(first)}</Point>}
          {o.legs.map((l, i) => i >= first && <Ride key={i} leg={l} net={net} now={now} ride={times.legs[i].ride} full={i > first} then={between(i + 1)} />)}
          <Point time={clock(o.arriveAt)} name={dest.name} end />
        </ol>
      </div>
    </main>
  );
}

const Bound = ({ p }: { p: Pattern }) => (
  <p class="take"><Badge p={p} /><span>往{p.dest}{p.op !== 'mtr' && <> <small>{p.op === 'kmb' && p.joint ? '九巴／城巴' : p.op === 'ctb' && p.joint ? '城巴／九巴' : COMPANY[p.op]}</small></>}</span></p>
);

const Point = ({ time, name, off, end, children }: { time: string; name: string; off?: boolean; end?: boolean; children?: ComponentChildren }) => (
  <li class={`point${end ? ' end' : ''}`}><span class="time">{time}</span><div><b>{name}</b>{off && ' 落車'}{children && <small>{children}</small>}</div></li>
);

/** The vehicle to catch next, or the one being ridden. left: minutes until it gets there, for one being ridden. */
function Vehicle({ leg: l, net, now, left, onMissed }: { leg: TimedLeg; net: Network; now: number; left: number | null; onMissed: () => void }) {
  const p = net.patterns[l.pattern];
  const later = l.upcoming.length > 1 ? l.upcoming.slice(1, 3).map((a) => ({ t: a.t, sure: !a.scheduled })) : l.next && l.next.source !== 'unconfirmed' ? [{ t: l.next.t, sure: l.next.source === 'live' }] : [];
  return (
    <section class="vehicle" aria-label={serviceName(p)}>
      <Bound p={p} />
      {left === null ? (
        <>
          <p class="next"><b>{until(l.boardAt, now)}</b><SourceTag source={l.source} /></p>
          <p class="after">
            <span class="opt on">{clock(l.boardAt)}</span>
            {later.map((a) => <span key={a.t} class={`opt${a.sure ? '' : ' guess'}`}>{clock(a.t)}{!a.sure && <span class="visually-hidden">（班次表）</span>}</span>)}
            <span class="missed">{missed(l, now)}</span>
          </p>
          {l.source === 'unconfirmed' && <p class="hint">班次表話應該有車，但即時系統見唔到，可能已經收車。</p>}
        </>
      ) : (
        <>
          <p class="next"><b>{left > 1 ? `約 ${left} 分鐘後落車` : '就嚟落車'}</b><span>喺車上</span></p>
          <button type="button" class="action plain" onClick={onMissed}>未上到車</button>
        </>
      )}
    </section>
  );
}

/** Getting on and getting off. full: with what the card above says about the first vehicle. */
function Ride({ leg: l, net, now, ride, full, then }: { leg: TimedLeg; net: Network; now: number; ride: number; full: boolean; then: string }) {
  const p = net.patterns[l.pattern];
  const stop = (i: number) => net.stops[p.stops[i]].name;
  return (
    <>
      <li class={`leg line-of ${p.op === 'mtr' ? `line-${p.route}` : `op-${p.op}`}`}>
        <span class="time">{clock(l.boardAt)}</span>
        <div>
          <b>{stop(l.from)}</b>
          {full && <Bound p={p} />}
          {full && <small class="sure"><SourceTag source={l.source} />{missed(l, now)}{l.next && l.next.source !== 'unconfirmed' && l.next.t - l.boardAt <= 3600 && `（${clockOn(l.next.t, now)}）`}</small>}
          <small>坐 {l.to - l.from} 個站，約 {ride} 分鐘</small>
        </div>
      </li>
      <Point time={clock(l.alightAt)} name={stop(l.to)} off>{then}</Point>
    </>
  );
}
