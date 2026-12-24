import { expect, test } from 'vitest';
import type { Option } from '../src/core/retime.ts';
import { clock, leadTag, minutes, serviceName, until } from '../src/ui/format.ts';
import { hk, pat } from './helpers.ts';

const now = hk('2026-12-22T14:00:00');

test('shows Hong Kong clock time', () => expect(clock(hk('2026-12-22T05:07:00'))).toBe('05:07'));

test('rounds a journey up, so nobody is told less than it takes', () => {
  expect(minutes(61)).toBe(2);
  expect(minutes(120)).toBe(2);
  expect(minutes(5)).toBe(1);
});

test('counts down to a bus, rounding down so nobody misses it', () => {
  expect(until(now + 30, now)).toBe('即將到站');
  expect(until(now + 119, now)).toBe('1 分鐘後');
  expect(until(now + 9 * 60 + 50, now)).toBe('9 分鐘後');
});

test('gives a clock time for anything over an hour away, and says if it is tomorrow', () => {
  expect(until(hk('2026-12-22T16:30:00'), now)).toBe('16:30');
  expect(until(hk('2026-12-23T05:50:00'), now)).toBe('聽日 05:50');
  expect(until(hk('2026-12-23T05:50:00'), hk('2026-12-23T01:10:00'))).toBe('05:50');
});

test('names services the way people do', () => {
  expect(serviceName(pat('mtr', 'TWL', [0, 1], [0, 1]))).toBe('荃灣綫');
  expect(serviceName(pat('kmb', '1A', [0, 1], [0, 1]))).toBe('1A');
  expect(serviceName(pat('lrt', '506P*', [0, 1], [0, 1]))).toBe('506P');
  expect(serviceName(pat('tram', '電車', [0, 1], [0, 1]))).toBe('電車');
});

test('calls the first journey the earliest only when it is', () => {
  const o = (arriveAt: number, confirmed = true) => ({ arriveAt, confirmed }) as Option;
  expect(leadTag([o(10), o(12), o(10)])).toBe('最早到');
  expect(leadTag([o(10), o(12), o(8, false)])).toBe('最穩陣');
});
