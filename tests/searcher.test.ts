import { expect, test, vi } from 'vitest';
import type { Network } from '../src/core/types.ts';
import { searcher, type WorkerLike } from '../src/ui/searcher.ts';
import { at, network } from './helpers.ts';

const net: Network = network([[0, 0]], []);
const trip = [at(0, 0), at(1, 1), 0] as const;

/** Workers that record what they are sent and speak when told to. */
function factory() {
  const made: (WorkerLike & { sent: unknown[]; stopped: boolean })[] = [];
  const make = () => {
    const w = { sent: [] as unknown[], stopped: false, onmessage: null as WorkerLike['onmessage'], onerror: null as WorkerLike['onerror'], postMessage(m: unknown) { w.sent.push(m); }, terminate() { w.stopped = true; } };
    made.push(w);
    return w;
  };
  return { made, make };
}

test('loads the route data once and matches each answer to its question', async () => {
  const f = factory();
  const { candidates } = searcher(f.make, net, 'route data');
  const first = candidates(...trip);
  const second = candidates(...trip);
  const [w] = f.made;
  expect(f.made).toHaveLength(1);
  expect(w.sent[0]).toEqual({ network: 'route data' });
  w.onmessage!({ data: { id: 2, answer: ['b'] } } as never);
  w.onmessage!({ data: { id: 1, answer: ['a'] } } as never);
  expect(await first).toEqual(['a']);
  expect(await second).toEqual(['b']);
});

test('asks the same worker how long a walk takes', async () => {
  const f = factory();
  const { candidates, walk } = searcher(f.make, net, 'route data');
  candidates(...trip).catch(() => {});
  const seconds = walk(at(0, 0), at(90, 0));
  const [w] = f.made;
  expect(w.sent.slice(1)).toEqual([{ id: 1, ask: 'candidates', about: trip }, { id: 2, ask: 'walk', about: [at(0, 0), at(90, 0)] }]);
  w.onmessage!({ data: { id: 2, answer: 75 } } as never);
  expect(await seconds).toBe(75);
});

test('replaces a worker that died, whether or not a search was running', async () => {
  const f = factory();
  const { candidates } = searcher(f.make, net, 'route data');
  f.made[0].onerror!({ message: 'out of memory' } as never); // killed while nobody was waiting
  const after = candidates(...trip);
  expect(f.made).toHaveLength(2);
  expect(f.made[1].sent[0]).toEqual({ network: JSON.stringify(net) });
  f.made[1].onerror!({ message: 'again' } as never);
  await expect(after).rejects.toThrow('again');
  candidates(...trip).catch(() => {});
  expect(f.made).toHaveLength(3);
});

test('gives up on a worker that never answers, and starts afresh next time', async () => {
  vi.useFakeTimers();
  const f = factory();
  const { candidates } = searcher(f.make, net, 'route data');
  const stuck = expect(candidates(...trip)).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(30_000);
  await stuck;
  expect(f.made[0].stopped).toBe(true);
  candidates(...trip).catch(() => {});
  expect(f.made).toHaveLength(2);
  vi.useRealTimers();
});

test('stops the worker when the page is done with it', () => {
  const f = factory();
  searcher(f.make, net, 'route data').stop();
  expect(f.made[0].stopped).toBe(true);
});
