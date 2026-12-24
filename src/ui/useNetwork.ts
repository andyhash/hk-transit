import { useCallback, useEffect, useState } from 'preact/hooks';
import type { Network } from '../core/types.ts';
import { Planner } from '../planner.ts';
import { searcher } from './searcher.ts';

export interface Loaded { net: Network; planner: Planner }
export type NetworkState = { status: 'loading' } | { status: 'failed' } | ({ status: 'ready' } & Loaded);

/** Loads the route data and starts the search worker. */
export function useNetwork(): [NetworkState, () => void] {
  const [state, setState] = useState<NetworkState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stop: (() => void) | null = null;
    let gone = false;
    (async () => {
      const res = await fetch('./data/network.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const net: Network = JSON.parse(text);
      if (gone) return;
      const s = searcher(() => new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' }), net, text);
      stop = s.stop;
      setState({ status: 'ready', net, planner: new Planner(net, s) });
    })().catch(() => { if (!gone) setState({ status: 'failed' }); });
    return () => { gone = true; stop?.(); };
  }, [attempt]);

  const retry = useCallback(() => { setState({ status: 'loading' }); setAttempt((n) => n + 1); }, []);
  return [state, retry];
}
