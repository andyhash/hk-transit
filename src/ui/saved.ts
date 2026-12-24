import { distance } from '../core/geo.ts';
import { inHongKong, type Place } from '../search/places.ts';

/** The places someone keeps going to. Kept on the phone, and nowhere else. */
export interface Saved { home: Place | null; work: Place | null; recent: Place[] }
export type Own = 'home' | 'work';

export const EMPTY: Saved = { home: null, work: null, recent: [] };
const KEY = 'places';
const MAX_RECENT = 5;
const SAME = 150; // metres

/** Where it is kept. Browsers can refuse even to be asked. */
type Shelf = Pick<Storage, 'getItem' | 'setItem'>;
const onPhone = (): Shelf | null => { try { return localStorage; } catch { return null; } };

export const same = (a: Place, b: Place) => a.name === b.name && distance(a, b) < SAME;

const isPlace = (p: Partial<Place> | null | undefined): p is Place =>
  typeof p?.name === 'string' && !!p.name && typeof p.detail === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && inHongKong(p as Place);

export function load(shelf: Shelf | null = onPhone()): Saved {
  try {
    const kept = JSON.parse(shelf?.getItem(KEY) ?? 'null');
    return {
      home: isPlace(kept?.home) ? kept.home : null,
      work: isPlace(kept?.work) ? kept.work : null,
      recent: Array.isArray(kept?.recent) ? kept.recent.filter(isPlace).slice(0, MAX_RECENT) : [],
    };
  } catch {
    return EMPTY;
  }
}

/** A phone that is full or that forbids it simply forgets once the page is closed. */
export function store(saved: Saved, shelf: Shelf | null = onPhone()) {
  try { shelf?.setItem(KEY, JSON.stringify(saved)); } catch { /* see above */ }
}

export const keepAs = (saved: Saved, own: Own, place: Place | null): Saved => ({ ...saved, [own]: place });

export const visited = (saved: Saved, place: Place): Saved =>
  ({ ...saved, recent: [place, ...saved.recent.filter((p) => !same(p, place))].slice(0, MAX_RECENT) });
