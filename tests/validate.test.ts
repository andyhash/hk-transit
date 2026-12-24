import { expect, test } from 'vitest';
import { problems } from '../scripts/lib/validate.ts';
import type { Network, Op } from '../src/core/types.ts';

const OPS: Op[] = ['kmb', 'ctb', 'gmb', 'nlb', 'mtrbus', 'lrt', 'mtr', 'tram', 'peak', 'ferry', 'resbus'];
const net = (n: number, ops = OPS): Network => ({
  builtAt: '', holidays: ['20270101'], services: { '1': '11111111' }, stops: [], walk: { unit: 8, lines: 'A'.repeat(400_000) },
  patterns: Array.from({ length: n }, (_, i) => ({ op: ops[i % ops.length], route: '1', dest: '', stops: [0, 1], off: [0, 60], freq: [['1', 0, 1, 1]] })),
});

test('accepts complete data', () => expect(problems(net(3300))).toEqual([]));
test('rejects data that is far smaller than normal', () => expect(problems(net(500))).toHaveLength(1));
test('rejects data where one operator vanished', () => {
  expect(problems(net(3300, OPS.filter((o) => o !== 'gmb')))).toEqual(['no routes for gmb']);
});
test('rejects data with few or no streets to walk along', () => {
  for (const walk of [undefined, { unit: 8, lines: 'A'.repeat(100_000) }]) expect(problems({ ...net(3300), walk })).toHaveLength(1);
});
test('rejects a timetable that refers to an unknown service day', () => {
  const n = net(3300);
  n.services = {};
  expect(problems(n)).toHaveLength(1);
});
