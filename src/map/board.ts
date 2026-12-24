import type { XY } from '../core/geo.ts';
import { DARK, drawMap, drawWay, LIGHT, type Door } from './draw.ts';
import { mapSquares } from './store.ts';
import { squaresIn } from './tile.ts';
import { fit, goesBelow, pan, toMap, toScreen, zoomAt, type Box, type Room, type Size, type View } from './view.ts';

/** What the map is to show. */
export interface Scene {
  /** the way on foot */
  way: XY[];
  /** what must be in sight besides */
  points: XY[];
  doors: Door[];
}

/** Room for the names of the two ends, and for the buttons that lie over the map: rem, as these grow with the text. */
const ROOM: Room = { top: 4, right: 2.75, bottom: 5.9, left: 2.75 };
/** Pixels between a point and its name. */
const GAP = 11;
/** How much is drawn beyond each edge, so that there is something to see while the map is moving: pixels, and metres at most. */
const SPARE_PX = 120;
const SPARE_M = 500;
const SETTLED_MS = 130;
const GLIDE_MS = 320;
const TAP_MS = 300;
const TAP_PX = 10;
const RETRY_MS = 8000;
const STEP_PX = 60;

/**
 * Draws the map on a canvas and moves it under fingers, mouse and keys.
 * While it moves, the picture last drawn is only shifted and stretched, which every phone can keep up with.
 * Anything inside the box with data-at="east,north" is kept at that place; data-near gives a radius around it in metres.
 * Names keep clear of whatever beside the box has data-over.
 */
export class Board {
  private readonly box: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly tell: (state: { moved?: boolean; missing?: boolean }) => void;
  private view: View = { x: 0, y: 0, scale: 1 };
  private size: Size = { width: 0, height: 0 };
  private scene: Scene = { way: [], points: [], doors: [] };
  private subject = '';
  private drawn: (View & { spare: number }) | null = null;
  private over: Box[] = [];
  private moved = false;
  private readonly fingers = new Map<number, XY>();
  private press: { at: XY; time: number; still: boolean } | null = null;
  private tap: { at: XY; time: number } | null = null;
  private settling: ReturnType<typeof setTimeout> | undefined;
  private retrying: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private gliding = 0;
  private readonly end = new AbortController();
  private readonly dark = matchMedia('(prefers-color-scheme: dark)');
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(box: HTMLElement, canvas: HTMLCanvasElement, tell: Board['tell']) {
    this.box = box;
    this.canvas = canvas;
    this.tell = tell;
    const { signal } = this.end;
    const on = <K extends keyof HTMLElementEventMap>(type: K, then: (e: HTMLElementEventMap[K]) => void) => box.addEventListener(type, then, { signal, passive: false });
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.drag(e));
    on('pointerup', (e) => this.up(e));
    on('pointercancel', (e) => this.fingers.delete(e.pointerId));
    on('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain scrolling is for the page
      e.preventDefault();
      this.move(zoomAt(this.view, this.size, this.where(e), Math.exp(-e.deltaY * 0.01)));
    });
    on('keydown', (e) => {
      const by: Record<string, XY> = { ArrowLeft: [STEP_PX, 0], ArrowRight: [-STEP_PX, 0], ArrowUp: [0, STEP_PX], ArrowDown: [0, -STEP_PX] };
      const middle: XY = [this.size.width / 2, this.size.height / 2];
      if (by[e.key]) this.move(pan(this.view, ...by[e.key]));
      else if (e.key === '+' || e.key === '=') this.move(zoomAt(this.view, this.size, middle, 1.5));
      else if (e.key === '-') this.move(zoomAt(this.view, this.size, middle, 1 / 1.5));
      else return;
      e.preventDefault();
    });
    this.dark.addEventListener('change', () => this.paint(), { signal });
    addEventListener('online', () => this.paint(), { signal });
    const watch = new ResizeObserver(() => {
      const size = { width: box.clientWidth, height: box.clientHeight };
      if (size.width === this.size.width && size.height === this.size.height) return;
      this.size = size;
      if (!this.subject) return; // nothing to show yet
      if (!this.moved) this.view = this.best();
      this.paint();
    });
    watch.observe(box);
    signal.addEventListener('abort', () => watch.disconnect());
  }

  stop() {
    this.end.abort();
    clearTimeout(this.settling);
    clearTimeout(this.retrying);
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.gliding);
  }

  /** subject: another one turns the map to what it shows; with the same one the map stays where fingers have moved it. */
  show(scene: Scene, subject: string) {
    const changed = JSON.stringify(scene) !== JSON.stringify(this.scene);
    const turned = subject !== this.subject;
    this.scene = scene;
    this.subject = subject;
    if (!this.size.width) return;
    if (!changed && !turned) return this.place();
    if (turned) this.follow(false);
    if (this.moved) return this.paint();
    const [from, to] = [this.view, this.best()];
    const shift = Math.hypot(from.x - to.x, from.y - to.y) * to.scale;
    if (!this.drawn) { this.view = to; this.paint(); }
    else if (shift > 12 || Math.abs(Math.log(from.scale / to.scale)) > 0.12) this.glide(to);
    else this.paint();
  }

  /** Goes back to showing the whole way. */
  recentre() {
    this.follow(false);
    this.glide(this.best());
  }

  private follow(moved: boolean) {
    if (this.moved !== moved) this.tell({ moved });
    this.moved = moved;
  }

  private best(): View {
    const points = [...this.scene.way, ...this.scene.points];
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return points.length ? fit(points, this.size, { top: ROOM.top * rem, right: ROOM.right * rem, bottom: ROOM.bottom * rem, left: ROOM.left * rem }) : this.view;
  }

  private where(e: MouseEvent): XY {
    const { left, top } = this.box.getBoundingClientRect();
    return [e.clientX - left, e.clientY - top];
  }

  private down(e: PointerEvent) {
    if (e.button) return;
    this.box.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, this.where(e));
    this.press = this.fingers.size === 1 ? { at: this.where(e), time: e.timeStamp, still: true } : null;
    cancelAnimationFrame(this.gliding);
  }

  private drag(e: PointerEvent) {
    const was = this.fingers.get(e.pointerId);
    if (!was) return;
    const at = this.where(e);
    if (this.press?.still) {
      if (Math.hypot(at[0] - this.press.at[0], at[1] - this.press.at[1]) < TAP_PX) return;
      this.press.still = false;
    }
    const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
    this.fingers.set(e.pointerId, at);
    if (!other) return this.move(pan(this.view, at[0] - was[0], at[1] - was[1]));
    const middle = (p: XY): XY => [(p[0] + other[0]) / 2, (p[1] + other[1]) / 2];
    const apart = (p: XY) => Math.max(20, Math.hypot(p[0] - other[0], p[1] - other[1]));
    const [from, to] = [middle(was), middle(at)];
    this.move(zoomAt(pan(this.view, to[0] - from[0], to[1] - from[1]), this.size, to, apart(at) / apart(was)));
  }

  private up(e: PointerEvent) {
    this.fingers.delete(e.pointerId);
    const { press, tap } = this;
    this.press = null;
    if (!press?.still || e.timeStamp - press.time > TAP_MS) return;
    this.tap = { at: press.at, time: e.timeStamp };
    if (!tap || e.timeStamp - tap.time > TAP_MS || Math.hypot(tap.at[0] - press.at[0], tap.at[1] - press.at[1]) > 3 * TAP_PX) return;
    this.tap = null;
    this.follow(true);
    this.glide(zoomAt(this.view, this.size, press.at, 2));
  }

  private move(to: View) {
    this.view = to;
    this.follow(true);
    this.place();
    clearTimeout(this.settling);
    this.settling = setTimeout(() => this.paint(), SETTLED_MS);
    if (!this.covered()) this.soon();
  }

  private glide(to: View) {
    cancelAnimationFrame(this.gliding);
    if (this.still.matches) { this.view = to; return this.paint(); }
    const from = this.view;
    const began = performance.now();
    const next = (time: number) => {
      const done = Math.min(1, Math.max(0, (time - began) / GLIDE_MS));
      const k = 1 - (1 - done) ** 3;
      this.view = done === 1 ? to : { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, scale: from.scale * (to.scale / from.scale) ** k };
      this.place();
      if (done < 1) this.gliding = requestAnimationFrame(next);
      else this.paint();
    };
    this.gliding = requestAnimationFrame(next);
  }

  /** Whether the picture last drawn, wherever it has been moved to, still fills the box. */
  private covered(): boolean {
    const { drawn: d, view: v, size } = this;
    if (!d) return false;
    const reach = (px: number) => (px / 2 + d.spare) / d.scale - px / 2 / v.scale;
    return Math.abs(v.x - d.x) <= reach(size.width) && Math.abs(v.y - d.y) <= reach(size.height);
  }

  private soon() {
    this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.paint(); });
  }

  private paint() {
    const { canvas, view, size, scene } = this;
    if (!size.width || this.end.signal.aborted) return;
    clearTimeout(this.settling);
    const spare = Math.round(Math.min(SPARE_PX, SPARE_M * view.scale));
    const area: Size = { width: size.width + 2 * spare, height: size.height + 2 * spare };
    const dpr = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [Math.round(area.width * dpr), Math.round(area.height * dpr)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      Object.assign(canvas.style, { width: `${area.width}px`, height: `${area.height}px`, left: `${-spare}px`, top: `${-spare}px` });
    }
    const ids = squaresIn(toMap(view, area, [0, area.height]), toMap(view, area, [area.width, 0]));
    const colours = this.dark.matches ? DARK : LIGHT;
    const ctx = canvas.getContext('2d')!;
    drawMap(ctx, mapSquares.ready(ids), scene.doors, scene.points, view, area, dpr, colours);
    drawWay(ctx, scene.way, view, area, dpr, colours);
    this.drawn = { ...view, spare };
    const at = this.box.getBoundingClientRect();
    this.over = [...this.box.parentElement!.querySelectorAll('[data-over]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left - at.left, right: r.right - at.left, top: r.top - at.top, bottom: r.bottom - at.top };
    });
    this.place();
    this.fill(mapSquares.missing(ids));
  }

  /** Draws again as each square comes in, and keeps trying for those that do not. */
  private async fill(ids: string[]) {
    clearTimeout(this.retrying);
    const came = await Promise.all(ids.map(async (id) => {
      const { complete } = await mapSquares.load([id]);
      if (complete) this.soon();
      return complete;
    }));
    if (this.end.signal.aborted) return;
    const missing = came.includes(false);
    this.tell({ missing });
    if (missing) this.retrying = setTimeout(() => this.paint(), RETRY_MS);
  }

  /** Puts the picture, and what is marked on it, where they belong in the current view. */
  private place() {
    const { drawn: d, view: v, size, box } = this;
    if (d) this.canvas.style.transform = `translate(${(d.x - v.x) * v.scale}px, ${(v.y - d.y) * v.scale}px) scale(${v.scale / d.scale})`;
    const way = this.scene.way.map((p) => toScreen(v, size, p));
    const taken = [...this.over];
    for (const el of box.querySelectorAll<HTMLElement>('[data-at]')) {
      const [x, y] = toScreen(v, size, el.dataset.at!.split(',').map(Number) as XY);
      el.style.transform = `translate(${x}px, ${y}px)`;
      if (el.dataset.near) el.style.setProperty('--near', `${Math.min(70, +el.dataset.near * v.scale)}px`);
      const name = el.querySelector<HTMLElement>('b');
      if (!name) continue;
      const [width, height] = [name.offsetWidth, name.offsetHeight + GAP];
      const below = goesBelow([x, y], { width, height }, way, size, taken);
      el.classList.toggle('below', below);
      taken.push({ left: x - width / 2, right: x + width / 2, top: below ? y : y - height, bottom: below ? y + height : y });
      // Slides the name along so that all of it shows, for as long as it still touches its point.
      const slide = Math.max(8 + width / 2 - x, Math.min(size.width - 8 - width / 2 - x, 0));
      const most = Math.max(0, width / 2 - 14);
      name.style.setProperty('--slide', `${Math.max(-most, Math.min(most, slide))}px`);
    }
  }
}
