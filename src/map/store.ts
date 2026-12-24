import { parseTile, type Tile } from './tile.ts';

export interface Squares {
  tiles: Tile[];
  /** false when some could not be fetched this time */
  complete: boolean;
}

/** Squares kept in memory: a few screens' worth, even zoomed all the way out. */
export const KEEP = 160;
const TIMEOUT_MS = 12_000;

/** Fetches squares of the map, each once. One that fails is asked for again the next time. */
export function squares(get: (url: string) => Promise<Response>) {
  const known = new Map<string, Promise<Tile | null>>();
  const here = new Map<string, Tile | null>(); // the same, once they have arrived. null: nothing but sea

  const ask = (id: string) => get(`./map/${id}.json`);
  const fetchOne = async (id: string): Promise<Tile | null> => {
    const res = await ask(id);
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const text = res.ok ? await res.text() : '';
    return text.startsWith('{') ? parseTile(id, JSON.parse(text)) : null; // some servers answer with the page itself where there is no file
  };
  const one = (id: string): Promise<Tile | null> => {
    let tile = known.get(id);
    if (tile) known.delete(id); // to put it back as the latest
    else {
      tile = fetchOne(id);
      tile.then((t) => { if (known.has(id)) here.set(id, t); }, () => known.delete(id));
    }
    known.set(id, tile);
    return tile;
  };
  return {
    async load(ids: string[]): Promise<Squares> {
      let complete = true;
      const found = await Promise.all(ids.map((id) => one(id).catch(() => { complete = false; return null; })));
      for (const id of known.keys()) {
        if (known.size <= KEEP) break;
        known.delete(id);
        here.delete(id);
      }
      return { tiles: found.filter((t) => t !== null), complete };
    },
    /** Those that are here already. */
    ready: (ids: string[]): Tile[] => ids.flatMap((id) => here.get(id) ?? []),
    missing: (ids: string[]): string[] => ids.filter((id) => !here.has(id)),
    /** Asks for all of it once more, for whoever stores what passes by and came too late the first time. */
    again() { for (const id of here.keys()) ask(id).catch(() => {}); },
  };
}

export const mapSquares = squares((url) => fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }));
