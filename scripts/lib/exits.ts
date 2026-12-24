import type { Exit, Network } from '../../src/core/types.ts';

/** Exits by station name. Made by scripts/station-exits.ts. */
export type Exits = Record<string, Exit[]>;

/** Tells every MTR station where its exits are. Gives back the stations we have none for. */
export function withExits(net: Network, exits: Exits): string[] {
  const stations = new Set(net.patterns.filter((p) => p.op === 'mtr').flatMap((p) => p.stops));
  const without: string[] = [];
  for (const i of stations) {
    const stop = net.stops[i];
    if (exits[stop.name]) stop.exits = exits[stop.name];
    else without.push(stop.name);
  }
  return without;
}
