import type { XY } from '../core/geo.ts';
import type { Style, Tile } from './tile.ts';
import { spot, toScreen, type Size, type View } from './view.ts';

export interface Colours {
  land: string; green: string; sand: string; water: string; home: string; homeEdge: string;
  road: string; edge: string; main: string; path: string; rail: string;
  text: string; halo: string; way: string; wayHalo: string; sign: string; onSign: string;
}
/** An exit of a station, by the letter on its sign. */
export interface Door { at: XY; label: string }
export const LIGHT: Colours = {
  land: '#e6ebe7', green: '#d3e4d6', sand: '#efe6cc', water: '#b9d7e6', home: '#d6ddd9', homeEdge: '#c5cfca',
  road: '#ffffff', edge: '#c6d1cb', main: '#fdf3d8', path: '#ffffff', rail: '#8fa19a',
  text: '#43544e', halo: 'rgb(255 255 255 / .85)', way: '#0b6b4f', wayHalo: '#ffffff', sign: '#24332e', onSign: '#ffffff',
};
export const DARK: Colours = {
  land: '#19231f', green: '#1b2e25', sand: '#2e2b20', water: '#10303f', home: '#25322d', homeEdge: '#31413b',
  road: '#3a4a44', edge: '#111a17', main: '#544b32', path: '#44554e', rail: '#6d7f78',
  text: '#c3d0ca', halo: 'rgb(13 20 18 / .85)', way: '#63d2a7', wayHalo: '#0d1412', sign: '#c3d0ca', onSign: '#17211e',
};

type Shapes = 'green' | 'sand' | 'water' | 'pier' | 'homes';
/** The shapes of a square as the canvas wants them, kept because a map is drawn many times over. */
interface Drawing { ways: Map<Style, Path2D>; shapes: Record<Shapes, Path2D> }
const drawings = new WeakMap<Tile, Drawing>();

const SHAPES: Shapes[] = ['green', 'sand', 'water', 'pier', 'homes'];
const STYLES: Style[] = ['h', 'm', 's', 'v', 'w', 'f', 'i', 'u', 'c', 't', 'r', 'l'];

function drawingOf(tile: Tile): Drawing {
  let d = drawings.get(tile);
  if (!d) {
    const [x0, y0] = corner(tile);
    const trace = (path: Path2D, line: number[]) => { for (let i = 0; i < line.length; i += 2) path[i ? 'lineTo' : 'moveTo'](line[i] - x0, line[i + 1] - y0); };
    const ways = new Map<Style, Path2D>(STYLES.map((s) => [s, new Path2D()]));
    for (const { style, line } of tile.ways) trace(ways.get(style)!, line);
    const shapes = Object.fromEntries(SHAPES.map((kind) => {
      const path = new Path2D();
      for (const ring of tile[kind]) { trace(path, ring); path.closePath(); }
      return [kind, path];
    })) as Record<Shapes, Path2D>;
    drawings.set(tile, (d = { ways, shapes }));
  }
  return d;
}
const corner = ({ id }: Tile): XY => id.split('_').map((n) => +n * 1000) as XY;

/** Metres across, and the fewest pixels, for each kind of way. */
const WIDTH: Record<'h' | 'm' | 's' | 'v' | 'w' | 'f' | 'u' | 'i' | 'c', [number, number]> = {
  h: [16, 2.5], m: [13, 2], s: [8, 1.2], v: [5.5, 0.8], w: [7, 1.2], f: [2.4, 0.9], u: [2.4, 0.9], i: [2.4, 0.9], c: [2.4, 0.8],
};
/** Below these many pixels to a metre there is too much of something to show it. */
const FROM = { homes: 0.35, small: 0.13, path: 0.3, names: 0.3, doors: 0.25 };

/** Draws the ground: land, water, buildings, streets and railways, then station exits and names, clear of the points in `pins`. */
export function drawMap(ctx: CanvasRenderingContext2D, tiles: Tile[], doors: Door[], pins: XY[], v: View, size: Size, dpr: number, c: Colours) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = c.land;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = v.scale;
  const each = (draw: (d: Drawing) => void) => {
    for (const tile of tiles) {
      const [x, y] = toScreen(v, size, corner(tile));
      ctx.setTransform(s * dpr, 0, 0, -s * dpr, x * dpr, y * dpr);
      draw(drawingOf(tile));
    }
  };
  const fill = (kind: Shapes, colour: string) => { ctx.fillStyle = colour; each((d) => ctx.fill(d.shapes[kind])); };
  const across = (style: keyof typeof WIDTH) => Math.max(WIDTH[style][1], WIDTH[style][0] * s);
  const line = (styles: Style[], colour: string, px: number, dash: number[] = []) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = px / s;
    ctx.setLineDash(dash.map((n) => n / s));
    each((d) => { for (const k of styles) ctx.stroke(d.ways.get(k)!); });
    ctx.setLineDash([]);
  };

  fill('green', c.green);
  fill('sand', c.sand);
  fill('water', c.water);
  fill('pier', c.land);
  if (s >= FROM.homes) {
    fill('homes', c.home);
    if (s >= 0.8) { ctx.strokeStyle = c.homeEdge; ctx.lineWidth = 1 / s; each((d) => ctx.stroke(d.shapes.homes)); }
  }
  if (s >= FROM.path) {
    line(['i'], c.path, across('i'), [2, 3]);
    line(['f', 'c'], c.path, across('f'));
    line(['u'], c.path, across('u') + 0.6, [1.5, 2.2]);
  }
  const small = s >= FROM.small;
  const kinds = (['v', 's', 'w', 'm', 'h'] as const).filter((k) => small || k === 'm' || k === 'h');
  for (const k of kinds) line([k], c.edge, across(k) + 1.5);
  for (const k of kinds) line([k], k === 'h' ? c.main : c.road, across(k));
  line(['r'], c.rail, 2.2);
  line(['r'], c.road, 1.1, [5, 5]);
  if (small) line(['l'], c.rail, 1);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const taken: Dot[] = pins.map((p) => { const [x, y] = toScreen(v, size, p); return { x, y, r: PIN }; });
  if (s >= FROM.doors) drawDoors(ctx, doors, v, size, c, taken);
  if (s >= FROM.names) drawNames(ctx, tiles, v, size, c, taken);
}

const FONT = '"PingFang HK", "Noto Sans HK", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
const TEXT = 12; // pixels
/** Metres from one writing of a street's name to the next. */
const AGAIN = 260;

/** Pixels around a pin that belong to it. */
const PIN = 11;
/** Space on the map that is taken. A piece of writing is a row of these, which is all it takes to see whether two of them touch. */
interface Dot { x: number; y: number; r: number }
const clear = (dots: Dot[], taken: Dot[]) => dots.every((d) => taken.every((t) => Math.hypot(t.x - d.x, t.y - d.y) > t.r + d.r));

function drawDoors(ctx: CanvasRenderingContext2D, doors: Door[], v: View, size: Size, c: Colours, taken: Dot[]) {
  ctx.font = `700 11px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { at, label } of doors) {
    const [x, y] = toScreen(v, size, at);
    const half = Math.max(8, ctx.measureText(label).width / 2 + 4);
    const dots = [{ x, y, r: half }];
    if (!clear(dots, taken)) continue;
    taken.push(...dots);
    ctx.fillStyle = c.sign;
    ctx.beginPath();
    ctx.roundRect(x - half, y - 8, half * 2, 16, 4);
    ctx.fill();
    ctx.fillStyle = c.onSign;
    ctx.fillText(label, x, y + 0.5);
  }
}

/** Writes the names of streets along them and of places across them, larger ones first, where there is room. */
function drawNames(ctx: CanvasRenderingContext2D, tiles: Tile[], v: View, size: Size, c: Colours, taken: Dot[]) {
  const dots = (x: number, y: number, long: number, angle: number) => {
    const n = Math.max(1, Math.round(long / TEXT));
    return Array.from({ length: n }, (_, i) => { const at = (i - (n - 1) / 2) * TEXT; return { x: x + at * Math.cos(angle), y: y + at * Math.sin(angle), r: TEXT * 0.62 }; });
  };
  const inside = (x: number, y: number, room: number) => x > room && y > room && x < size.width - room && y < size.height - room;
  const write = (text: string, x: number, y: number, angle: number, weight: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.font = `${weight} ${TEXT}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = c.halo;
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = c.text;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };

  ctx.font = `500 ${TEXT}px ${FONT}`;
  const written = new Map<string, XY[]>();
  const streets = tiles.flatMap((t) => t.ways.filter((w) => w.name && 'hmswv'.includes(w.style)));
  streets.sort((a, b) => 'hmswv'.indexOf(a.style) - 'hmswv'.indexOf(b.style));
  for (const { name, line } of streets) {
    const shown = line.flatMap((_, i) => (i % 2 ? [] : toScreen(v, size, [line[i], line[i + 1]])));
    if (!shown.some((_, i) => i % 2 === 0 && inside(shown[i], shown[i + 1], -40))) continue;
    const long = ctx.measureText(name!).width;
    const at = spot(shown, long + 8);
    if (!at || !inside(at.x, at.y, long / 3)) continue;
    const before = written.get(name!) ?? [];
    if (before.some(([x, y]) => Math.hypot(x - at.x, y - at.y) < AGAIN * Math.max(v.scale, 0.7))) continue;
    const spots = dots(at.x, at.y, long, at.angle);
    if (!clear(spots, taken)) continue;
    taken.push(...spots);
    written.set(name!, [...before, [at.x, at.y]]);
    write(name!, at.x, at.y, at.angle, 500);
  }
  const labels = tiles.flatMap((t) => t.labels).filter((l) => Math.sqrt(l.size) * v.scale > 22).sort((a, b) => b.size - a.size);
  for (const { at, name } of labels) {
    const [x, y] = toScreen(v, size, at);
    const long = ctx.measureText(name).width;
    if (!inside(x, y, 8) || x < long / 2 + 4 || x > size.width - long / 2 - 4) continue;
    const spots = dots(x, y, long, 0);
    if (!clear(spots, taken)) continue;
    taken.push(...spots);
    write(name, x, y, 0, 400);
  }
}

/** Draws the way on foot as a row of dots. */
export function drawWay(ctx: CanvasRenderingContext2D, line: XY[], v: View, size: Size, dpr: number, c: Colours) {
  if (line.length < 2) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.beginPath();
  line.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...toScreen(v, size, p)));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = c.wayHalo;
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = c.way;
  ctx.lineWidth = 5.5;
  ctx.setLineDash([0, 9]);
  ctx.stroke();
  ctx.setLineDash([]);
}
