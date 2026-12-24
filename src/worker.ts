import { Router } from './core/raptor.ts';

/** Something the page has a Router work out here, so that its own screen never stands still. */
export type Question = { [A in 'candidates' | 'walk']: { ask: A; about: Parameters<Router[A]> } }['candidates' | 'walk'];
export type ToWorker = { network: string } | ({ id: number } & Question);

let router: Router | null = null;

self.onmessage = ({ data: m }: MessageEvent<ToWorker>) => {
  if ('network' in m) router = new Router(JSON.parse(m.network));
  else self.postMessage({ id: m.id, answer: m.ask === 'walk' ? router!.walk(...m.about) : router!.candidates(...m.about) });
};
