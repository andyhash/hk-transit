import { expect, test } from 'vitest';
import { oneAtATime } from '../src/ui/oneAtATime.ts';

/** A job that ends only when told to. */
const job = () => {
  const ends: (() => void)[] = [];
  return { ends, run: () => new Promise<void>((done) => { ends.push(done); }) };
};
const settle = () => new Promise((r) => setTimeout(r));

test('requests made during a run become a single run after it', async () => {
  const j = job();
  const ask = oneAtATime(j.run);
  ask(); ask(); ask(); ask();
  expect(j.ends).toHaveLength(1);
  j.ends[0]();
  await settle();
  expect(j.ends).toHaveLength(2);
  j.ends[1]();
  await settle();
  expect(j.ends).toHaveLength(2);
});

test('runs again straight away once idle, even after a run that failed', async () => {
  let runs = 0;
  const ask = oneAtATime(async () => { runs++; throw new Error('no signal'); });
  await ask();
  await ask();
  expect(runs).toBe(2);
});
