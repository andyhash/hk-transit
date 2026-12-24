import { expect, test } from 'vitest';
import type { Option } from '../src/core/retime.ts';
import { breakdown } from '../src/ui/breakdown.ts';
import { hk, network, pat } from './helpers.ts';

const t = (hms: string) => hk(`2026-12-23T${hms}`);
const net = network([[0, 0], [1, 0], [2, 0]], [pat('mtr', 'EAL', [0, 1], [0, 900]), pat('ctb', '722', [1, 2], [0, 600]), pat('mtr', 'ISL', [1, 2], [0, 600])]);
const leg = (pattern: number, walkBefore: number, boardAt: string, alightAt: string) =>
  ({ pattern, from: 0, to: 1, walkBefore, readyAt: 0, boardAt: t(boardAt), alightAt: t(alightAt), source: 'live' as const, upcoming: [], next: null });
const option = (legs: Option['legs'], walkAfter: number, arriveAt: string): Option =>
  ({ key: 'k', legs, walkAfter, departAt: 0, arriveAt: t(arriveAt), confirmed: true, fastestBoard: false });

test('splits a journey into walking, waiting and riding that add up to the clock times shown', () => {
  // a train, then a bus from a stop nearby
  const b = breakdown(option([leg(0, 280, '09:50:10', '10:05:50'), leg(1, 100, '10:14:20', '10:24:30')], 225, '10:28:15'), net, t('09:43:20'));
  expect(b.legs).toEqual([{ walk: 5, wait: 2, ride: 15 }, { walk: 3, wait: 6, ride: 10 }]); // the walk includes getting out of the station
  expect(b.last).toBe(4);
  expect(b.total).toBe(45);
  expect(b.walk + b.wait + b.ride).toBe(b.total);
});

test('counts changing trains inside a station as waiting', () => {
  const b = breakdown(option([leg(0, 0, '10:00:00', '10:07:00'), leg(2, 0, '10:13:00', '10:25:00')], 300, '10:31:00'), net, t('09:58:00'));
  expect(b.legs[1]).toEqual({ walk: 0, wait: 6, ride: 12 });
});

test('counts only what is left of a ride already under way', () => {
  const b = breakdown(option([leg(0, 280, '10:00:00', '10:07:00')], 60, '10:09:00'), net, t('10:01:00'));
  expect(b.legs[0]).toEqual({ walk: 0, wait: 0, ride: 6 });
  expect(b.total).toBe(8);
  const over = breakdown(option([leg(0, 280, '10:00:00', '10:07:00'), leg(1, 100, '10:14:00', '10:20:00')], 60, '10:21:00'), net, t('10:09:00'));
  expect(over.legs[0]).toEqual({ walk: 0, wait: 0, ride: 0 });
  expect(over.total).toBe(12);
});

test('handles walking all the way', () => {
  expect(breakdown(option([], 600, '10:10:00'), net, t('10:00:00'))).toMatchObject({ legs: [], last: 10, walk: 10, wait: 0, ride: 0, total: 10 });
});
