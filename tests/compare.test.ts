import { expect, test } from 'vitest';
import type { Option, TimedLeg } from '../src/core/retime.ts';
import { differs } from '../src/ui/compare.ts';
import { hk, network, pat } from './helpers.ts';

const t = (hm: string) => hk(`2026-12-23T${hm}:00`);
const now = t('17:53');
const net = network([[0, 0], [1, 0], [2, 0], [3, 0]], [pat('mtr', 'EAL', [0, 1], [0, 900]), pat('ctb', '720', [1, 2], [0, 600]), pat('mtr', 'ISL', [1, 2], [0, 600])]);
const leg = (pattern: number, walk: number, boardAt: string, alightAt: string): TimedLeg =>
  ({ pattern, from: 0, to: 1, walkBefore: walk * 60, readyAt: 0, boardAt: t(boardAt), alightAt: t(alightAt), source: 'live', upcoming: [], next: null });
const option = (arriveAt: string, legs: TimedLeg[], extra: Partial<Option> = {}): Option =>
  ({ key: 'k', legs, walkAfter: 0, departAt: now, arriveAt: t(arriveAt), confirmed: true, fastestBoard: false, ...extra });
const best = option('18:42', [leg(0, 7, '18:02', '18:17'), leg(1, 3, '18:22', '18:31')]); // 22 minutes on foot, 3 waiting
const say = (o: Option, first = best) => differs(o, first, net, now);

test('says how much later a journey gets there and how long it leaves you waiting', () => {
  expect(say(option('18:45', [leg(0, 7, '18:02', '18:17'), leg(1, 3, '18:30', '18:40')]))).toMatchObject({ when: '遲 3 分', wait: '等 11 分' });
  expect(say(option('18:42', [leg(0, 9, '18:02', '18:17')]))).toMatchObject({ when: '同時到', wait: '唔使等' });
});

test('says so when a doubtful journey claims to be earlier than the safest one', () => {
  expect(say(option('18:40', [leg(0, 7, '18:02', '18:17')], { confirmed: false }))).toMatchObject({ when: '早 2 分', plus: '未確認有車', doubt: true });
});

test('gives one good reason to take it instead', () => {
  const two = (walk: number, end: string, second = 1) => [leg(0, walk, '18:02', '18:17'), leg(second, 3, '18:22', end)];
  expect(say(option('18:46', [leg(0, 7, '18:02', '18:40')])).plus).toBe('唔使轉車');
  expect(say(option('18:45', two(7, '18:41'))).plus).toBe('少行 7 分');
  expect(say(option('18:46', two(7, '18:36', 2))).plus).toBe('全程港鐵');
  expect(say(option('18:46', two(7, '18:36'))).plus).toBeNull();
  const three = option('18:42', [leg(0, 7, '18:02', '18:10'), leg(2, 0, '18:12', '18:17'), leg(1, 3, '18:22', '18:31')]);
  expect(say(option('18:46', two(7, '18:36')), three).plus).toBe('少轉一次車');
});

test('always points out the one that is quickest to board', () => {
  expect(say(option('18:57', [leg(1, 2, '17:56', '18:57')], { fastestBoard: true })).plus).toBe('最快上車：3 分鐘後');
});

test('calls a walk a walk', () => {
  expect(say(option('18:50', []))).toEqual({ when: '遲 8 分', wait: null, plus: '全程行路', doubt: false });
});
