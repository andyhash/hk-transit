import type { Option, Source } from '../core/retime.ts';
import { hkDayStart } from '../core/timetable.ts';
import type { Network, Pattern } from '../core/types.ts';
import type { PlanResult } from '../planner.ts';
import type { Breakdown } from './breakdown.ts';
import { badgeClass, clock, lineName, serviceName } from './format.ts';
import { Next, Walk } from './icons.tsx';

export const Badge = ({ p }: { p: Pattern }) => <span class={badgeClass(p)}>{serviceName(p)}</span>;

/** The vehicles of a journey in order. */
export const Plates = ({ option, net }: { option: Option; net: Network }) => (
  <span class="plates">
    {option.legs.map((l, i) => <span key={i} class="step">{i > 0 && <Next />}<Badge p={net.patterns[l.pattern]} /></span>)}
    {!option.legs.length && <span class="step"><Walk />行路過去</span>}
  </span>
);

const SOURCE: Record<Source, string> = { live: '即時', schedule: '班次表', unconfirmed: '未確認有車' };
/** How sure a time is. bare: only the mark, for where there is no room for the word. */
export const SourceTag = ({ source, bare }: { source: Source; bare?: boolean }) =>
  <span class={`source ${source}`}>{bare ? <span class="visually-hidden">{SOURCE[source]}</span> : SOURCE[source]}</span>;

/** When a journey gets there. bare: only the time, for a list where that is plain. */
export const Arrive = ({ t, now, bare }: { t: number; now: number; bare?: boolean }) =>
  <span class="arrive">{hkDayStart(t) > hkDayStart(now) && '聽日 '}<b>{clock(t)}</b>{bare ? <span class="visually-hidden"> 到</span> : ' 到'}</span>;

const DISRUPTION = { delay: '而家有延誤，時間可能唔準。', special: '而家有特別車務安排，未必有車，出發前睇下港鐵公佈。' };
/** Trouble on the lines that these journeys use. */
export function Disruptions({ notices, net, options }: { notices: PlanResult['notices']; net: Network; options: Option[] }) {
  const lines = new Set(options.flatMap((o) => o.legs).map((l) => net.patterns[l.pattern]).filter((p) => p.op === 'mtr').map((p) => p.route));
  return <>{notices.filter(({ line }) => lines.has(line)).map(({ line, kind }) => <p key={line} class="hint warn">{lineName(line)}{DISRUPTION[kind]}</p>)}</>;
}

/** Fewest minutes on foot worth an icon, and worth a number as well. */
const ICON = 3;
const NUMBER = 5;

/** Where the time goes, drawn to scale: walking, waiting and each vehicle. */
export function Strip({ option, net, times }: { option: Option; net: Network; times: Breakdown }) {
  const walk = (minutes: number) => ({ kind: `walk${minutes < ICON ? ' brief' : ''}`, minutes, inside: minutes >= ICON && <><Walk />{minutes >= NUMBER && minutes}</> });
  const parts = [
    ...times.legs.flatMap((l, i) => {
      const p = net.patterns[option.legs[i].pattern];
      return [walk(l.walk), { kind: 'wait', minutes: l.wait, inside: null }, { kind: badgeClass(p).replace('badge', 'ride'), minutes: l.ride, inside: serviceName(p) }];
    }),
    walk(times.last),
  ];
  return <span class="strip" aria-hidden="true">{parts.filter((p) => p.minutes > 0).map((p, i) => <span key={i} class={p.kind} style={{ flexGrow: p.minutes }}>{p.inside}</span>)}</span>;
}

/** The same in minutes. */
export const Totals = ({ times, walkOnly }: { times: Breakdown; walkOnly: boolean }) => (
  <span class="totals">
    <span>行 {times.walk} 分</span>
    {!walkOnly && <><span>等 {times.wait} 分</span><span>坐 {times.ride} 分</span></>}
  </span>
);
