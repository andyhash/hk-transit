import type { Candidate, LatLng, Network } from '../core/types.ts';
import type { Question, ToWorker } from '../worker.ts';

export interface WorkerLike {
  postMessage: (m: unknown) => void;
  terminate: () => void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}
interface Asked { resolve: (answer: never) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

/** Far longer than any search takes, even on an old phone still loading the route data. */
const GIVE_UP_MS = 25_000;

/**
 * Runs searches in a worker, and replaces it if it dies: phones short of memory kill workers without warning.
 * text: the route data as downloaded, to save turning it back into text for the first worker.
 */
export function searcher(make: () => WorkerLike, net: Network, text: string) {
  const asked = new Map<number, Asked>();
  let last = 0;
  let worker: WorkerLike | null = null;

  const fail = (reason: string) => {
    worker?.terminate();
    worker = null;
    for (const { reject, timer } of asked.values()) { clearTimeout(timer); reject(new Error(reason)); }
    asked.clear();
  };
  const begin = (network: string) => {
    const w = make();
    w.onmessage = ({ data }: MessageEvent<{ id: number; answer: never }>) => {
      const a = asked.get(data.id);
      if (!a) return;
      clearTimeout(a.timer);
      asked.delete(data.id);
      a.resolve(data.answer);
    };
    w.onerror = (e: ErrorEvent) => { if (w === worker) fail(e.message || 'The search stopped'); };
    w.postMessage({ network } satisfies ToWorker);
    return (worker = w);
  };
  begin(text);

  const send = <T>(question: Question) =>
    new Promise<T>((resolve, reject) => {
      const w = worker ?? begin(JSON.stringify(net));
      const id = ++last;
      asked.set(id, { resolve, reject, timer: setTimeout(() => fail('The search took too long'), GIVE_UP_MS) });
      w.postMessage({ id, ...question } satisfies ToWorker);
    });

  return {
    candidates: (o: LatLng, d: LatLng, now: number) => send<Candidate[]>({ ask: 'candidates', about: [o, d, now] }),
    walk: (from: LatLng, to: LatLng) => send<number>({ ask: 'walk', about: [from, to] }),
    stop: () => fail('Stopped'),
  };
}
