import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { toLatLng, toXY, type XY } from '../core/geo.ts';
import type { LatLng } from '../core/types.ts';
import { Board, type Scene } from '../map/board.ts';
import { badgeClass, serviceName } from './format.ts';
import { guide } from './guide.ts';
import { Back, Guide, Locate } from './icons.tsx';
import { calledAt, type End } from './step.ts';
import { useWay } from './useWay.ts';

interface Props {
  /** the walk to show; null for where the trip starts or where it ends */
  walk: { from: End | null; to: End | null };
  /** where the trip starts: a place typed in, or the phone */
  start: LatLng & { name: string; accuracy?: number };
  dest: LatLng & { name: string };
  onBack: () => void;
}

const isStation = ({ pattern: { op } }: End) => op === 'mtr' || op === 'lrt';
/** The points where someone may leave the street for a stop, and what the sign there says. */
const doorsOf = ({ stop, pattern }: End) =>
  (pattern.op === 'mtr' && stop.exits?.length ? stop.exits.map(([label, lat, lng]) => ({ label, at: toXY({ lat, lng }) })) : [{ label: '', at: toXY(stop) }]);

/** The next walk on a map: where you are, the way along the streets, and where it goes. */
export function WalkMap({ walk: { from, to }, start, dest, onBack }: Props) {
  const starts = from ? doorsOf(from) : [{ label: '', at: toXY(start) }];
  const ends = to ? doorsOf(to) : [{ label: '', at: toXY(dest) }];
  const way = useWay(starts.map((d) => d.at), ends.map((d) => d.at));
  const [a, b] = [starts[way?.from ?? 0], ends[way?.to ?? 0]];
  const exit = (label: string) => (way && label ? ` ${label} 出口` : '');

  const name = (end: End | null, label: string) => (end ? `${calledAt(end.stop, end.pattern.op)}${exit(label)}` : null);
  const plate = (end: End, label: string) => (isStation(end) ? name(end, label) : serviceName(end.pattern));
  const byPhone = start.accuracy !== undefined;
  const scene: Scene = {
    way: way?.line ?? [],
    points: way ? [a.at, b.at] : [...starts, ...ends].map((d) => d.at),
    doors: [from && starts, to && ends].flatMap((doors) => doors || []).filter((d) => d.label && d !== a && d !== b),
  };
  return (
    <div class="map">
      <Street scene={scene} subject={JSON.stringify([from && a.at, ends.map((d) => d.at)])} label={`地圖：${name(from, a.label) ?? start.name}行去${name(to, b.label) ?? dest.name}`}>
        {/* The first one is named first, and the other keeps clear of it. */}
        {to ? <Pin at={b.at} class={`name ${badgeClass(to.pattern)}`}>{plate(to, b.label)}</Pin> : <Pin at={b.at} class="name goal">{dest.name}</Pin>}
        {from && <Pin at={a.at} class="name off">{name(from, a.label)}</Pin>}
        {byPhone ? <span class="you" data-at={toXY(start)} data-near={start.accuracy} /> : !from && <span class="begin" data-at={a.at} />}
      </Street>
      <button type="button" class="round" data-over onClick={onBack} aria-label="返去所有方案"><Back /></button>
      {!from && <a class="guide" data-over href={guide(toLatLng(b.at), byPhone ? null : start)} target="_blank" rel="noopener"><Guide />帶我行</a>}
      <a class="osm" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
    </div>
  );
}

const Pin = ({ at, class: look, children }: { at: XY; class: string; children: ComponentChildren }) => <span class="pin" data-at={at}><b class={look}>{children}</b></span>;

function Street({ scene, subject, label, children }: { scene: Scene; subject: string; label: string; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const board = useRef<Board | null>(null);
  const [state, setState] = useState({ moved: false, missing: false });
  useLayoutEffect(() => {
    const b = new Board(box.current!, canvas.current!, (s) => setState((was) => ({ ...was, ...s })));
    board.current = b;
    return () => b.stop();
  }, []);
  useEffect(() => board.current!.show(scene, subject));
  return (
    <>
      <div ref={box} class="street" role="group" aria-label={label} tabIndex={0}>
        <canvas ref={canvas} />
        {children}
      </div>
      {state.missing && <p class="missing" role="status">有部分地圖載入唔到</p>}
      {state.moved && <button type="button" class="round recentre" data-over onClick={() => board.current!.recentre()} aria-label="返去路線"><Locate /></button>}
    </>
  );
}
