import { expect, test } from 'vitest';
import { current } from '../src/ui/useGlances.ts';
import { at } from './helpers.ts';

const home = { name: '屋企', detail: '', kind: 'place' as const, ...at(9000, 0) };
const seen = { place: home, from: at(0, 0), results: null, at: 1000 };

test('what was found for home still stands a little later and a little further on', () => {
  expect(current(seen, home, at(400, 0), 1090)).toBe(seen);
});

test('says nothing about another time, start or place', () => {
  expect(current(seen, home, at(0, 0), 1100)).toBeNull();
  expect(current(seen, home, at(600, 0), 1010)).toBeNull();
  expect(current(seen, { ...home }, at(0, 0), 1010), 'home was set anew').toBeNull();
  expect(current(undefined, home, at(0, 0), 1000)).toBeNull();
});
