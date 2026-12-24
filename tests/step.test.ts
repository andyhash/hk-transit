import { expect, test } from 'vitest';
import type { Following } from '../src/core/follow.ts';
import type { Option, TimedLeg } from '../src/core/retime.ts';
import { missed, nextWalk, shortName, step } from '../src/ui/step.ts';
import { hk, network, pat } from './helpers.ts';

const t = (hm: string) => hk(`2026-12-23T${hm}:00`);
// 沙田 to 會展 by train, a walk to 灣仔碼頭, a bus, a walk. The third pattern leaves from the platform where the first arrives.
const net = network([[0, 0], [9000, 0], [9300, 0], [9400, 4000], [9000, 3000]], [pat('mtr', 'EAL', [0, 1], [0, 900]), pat('ctb', '720', [2, 3], [0, 540]), pat('mtr', 'ISL', [1, 4], [0, 600])]);
['沙田', '會展', '灣仔碼頭, 鴻興道', '太古城中心, 康山道', '太古'].forEach((name, i) => { net.stops[i].name = name; });
const leg = (pattern: number, walk: number, boardAt: string, alightAt: string): TimedLeg =>
  ({ pattern, from: 0, to: 1, walkBefore: walk * 60, readyAt: t(boardAt) - 120, boardAt: t(boardAt), alightAt: t(alightAt), source: 'live', upcoming: [], next: null });
const trip = (now: string, boarded = 0, atStop = false, legs = [leg(0, 7, '18:02', '18:17'), leg(1, 3, '18:22', '18:31')], arriveAt = '18:42'): Following => ({
  option: { key: 'k', legs, walkAfter: 660, departAt: legs.length ? Math.max(t(now), t(now) + legs[0].boardAt - legs[0].readyAt - 420) : t(now), arriveAt: t(arriveAt), confirmed: true, fastestBoard: false } as Option,
  boarded, atStop: atStop ? t(now) : null,
});
const at = (now: string, f: Following) => step(f, net, t(now), '康怡廣場');

test('says when to set off and where to', () => {
  expect(at('17:53', trip('17:53'))).toEqual({ title: '而家出發', detail: '行 7 分鐘到沙田站' });
  const later = trip('17:45');
  later.option.departAt = t('17:52');
  expect(at('17:45', later)).toEqual({ title: '7 分鐘內出發', detail: '行 7 分鐘到沙田站' });
});

test('at the stop, says what to wait for', () => {
  const [train, bus] = [leg(0, 1, '18:02', '18:17'), leg(1, 0, '18:22', '18:31')];
  expect(at('17:59', trip('17:59', 0, true, [train, bus]))).toEqual({ title: '等東鐵綫', detail: '喺沙田站' });
  expect(at('18:20', trip('18:20', 1, true, [train, bus]))).toEqual({ title: '等 720', detail: '喺灣仔碼頭' });
});

test('close enough to be counted as there, but with a way still to go, says to walk', () => {
  // Anywhere within 400 m of a station counts, or people would be thought to have missed their train.
  expect(at('17:53', trip('17:53', 0, true))).toEqual({ title: '而家出發', detail: '行 7 分鐘到沙田站' });
  expect(at('18:18', trip('18:18', 1, true))).toEqual({ title: '行去灣仔碼頭', detail: '行 3 分鐘，轉 720' });
});

test('someone who starts out from the stop has nowhere to walk', () => {
  expect(at('17:59', trip('17:59', 0, false, [leg(0, 0, '18:02', '18:17')]))).toEqual({ title: '等東鐵綫', detail: '喺沙田站' });
});

test('on board, says where to get off', () => {
  expect(at('18:05', trip('18:05', 1))).toEqual({ title: '喺會展站落車', detail: '約 12 分鐘後' });
  expect(at('18:16', trip('18:16', 1))).toEqual({ title: '喺會展站落車', detail: '就嚟到' });
});

test('between two vehicles, says where to walk or that there is nowhere to walk', () => {
  expect(at('18:18', trip('18:18', 1))).toEqual({ title: '行去灣仔碼頭', detail: '行 3 分鐘，轉 720' });
  expect(at('18:18', trip('18:18', 1, false, [leg(0, 7, '18:02', '18:17'), leg(2, 0, '18:22', '18:31')]))).toEqual({ title: '轉港島綫', detail: '喺會展站' });
});

test('at the end, says to walk the rest', () => {
  expect(at('18:31', trip('18:31', 2))).toEqual({ title: '行去康怡廣場', detail: '行 11 分鐘' });
  expect(at('18:42', trip('18:42', 2))).toEqual({ title: '就到康怡廣場', detail: '少過 1 分鐘' });
  expect(at('18:31', trip('18:31', 0, false, []))).toEqual({ title: '行去康怡廣場', detail: '行 11 分鐘' });
});

test('says what it costs to miss one, in minutes that agree with the times on screen', () => {
  const miss = (board: string, next: string | null, source: 'live' | 'schedule' | 'unconfirmed' = 'live') =>
    missed({ ...leg(0, 7, '18:02', '18:17'), boardAt: hk(`2026-12-23T${board}`), next: next === null ? null : { t: hk(`2026-12-23T${next}`), source } }, t('17:53'));
  expect(miss('19:48:40', '19:51:05')).toBe('趕唔切：再等 3 分鐘');
  expect(miss('19:48:05', '19:51:40')).toBe('趕唔切：再等 3 分鐘');
  expect(miss('19:48:05', '19:51:40', 'schedule')).toBe('趕唔切：再等約 3 分鐘');
  expect(miss('19:48:05', '19:48:50')).toBe('趕唔切：再等 1 分鐘');
  expect(miss('19:48:05', '20:55:00', 'schedule')).toBe('趕唔切：下一班要等到 20:55');
  expect(miss('19:48:05', '19:58:00', 'unconfirmed')).toBe('趕唔切：可能已經冇下一班車');
  expect(miss('19:48:05', null)).toBe('趕唔切：未知下一班幾時到');
});

test('shows the walk that comes next', () => {
  const walk = (f: Following, now: string) => { const { from, to } = nextWalk(f, net, t(now)); return [from?.stop.name ?? null, to?.stop.name ?? null]; };
  expect(walk(trip('17:53'), '17:53')).toEqual([null, '沙田']);
  expect(walk(trip('18:05', 1), '18:05')).toEqual(['會展', '灣仔碼頭, 鴻興道']);
  expect(walk(trip('18:18', 1), '18:18')).toEqual([null, '灣仔碼頭, 鴻興道']);
  expect(walk(trip('18:25', 2), '18:25')).toEqual(['太古城中心, 康山道', null]);
  expect(walk(trip('18:32', 2), '18:32')).toEqual([null, null]);
  // Changing trains on the way takes no walking, so look ahead to the end.
  const change = [leg(0, 7, '18:02', '18:17'), leg(2, 0, '18:22', '18:31')];
  expect(walk(trip('18:05', 1, false, change), '18:05')).toEqual(['太古', null]);
  expect(walk(trip('18:18', 1, false, change), '18:18')).toEqual(['太古', null]);
});

test('shortens the name of a stop to what people call it', () => {
  expect(shortName('灣仔碼頭, 鴻興道')).toBe('灣仔碼頭');
  expect(shortName('拔萃男書院,太子道西')).toBe('拔萃男書院');
  expect(shortName('中環 (港澳碼頭)')).toBe('中環 (港澳碼頭)');
  expect(shortName('北角（東）渡輪碼頭(近北角海濱花園)')).toBe('北角（東）渡輪碼頭');
  expect(shortName('山頂廣場（下層巴士總站）')).toBe('山頂廣場');
  expect(shortName('(只供落客)')).toBe('(只供落客)');
});

test('says where on the street a minibus stops, not only which street', () => {
  expect(shortName('民祥街, 近國際金融中心二期')).toBe('國際金融中心二期附近');
  expect(shortName('渣華道, 渣華道市政大廈外')).toBe('渣華道市政大廈外');
  expect(shortName('清水灣道(西行線), 坪石邨紅石樓外')).toBe('坪石邨紅石樓外');
  expect(shortName('碧雲道, 近德田街')).toBe('碧雲道近德田街');
  expect(shortName('重華路, 近厚德邨 TKO Gateway (只供落客)')).toBe('厚德邨 TKO Gateway附近');
  // Other companies put the place first and the street after it, or two streets that cross.
  expect(shortName('林士街, 德輔道中')).toBe('林士街');
  expect(shortName('廣東道,北京道')).toBe('廣東道');
  expect(shortName('匯翔道,高鐵站')).toBe('高鐵站');
});
