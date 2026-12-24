import { hkDayStart } from '../core/timetable.ts';
import type { Option } from '../core/retime.ts';
import type { Op, Pattern } from '../core/types.ts';

export const clock = (t: number) => new Date((t + 8 * 3600) * 1000).toISOString().slice(11, 16);

/** Length of time, rounded up. */
export const minutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

/** Clock time, saying so when it falls on the next day. */
export const clockOn = (t: number, now: number) => (hkDayStart(t) > hkDayStart(now) ? `聽日 ${clock(t)}` : clock(t));

/** How long until a vehicle comes, rounded down. */
export function until(t: number, now: number): string {
  const s = t - now;
  if (s < 60) return '即將到站';
  if (s <= 3600) return `${Math.floor(s / 60)} 分鐘後`;
  return clockOn(t, now);
}

const LINE: Record<string, string> = {
  TWL: '荃灣綫', KTL: '觀塘綫', ISL: '港島綫', TKL: '將軍澳綫', TCL: '東涌綫', EAL: '東鐵綫', TML: '屯馬綫', SIL: '南港島綫', AEL: '機場快綫', DRL: '迪士尼綫',
};
export const lineName = (route: string) => LINE[route] ?? route;
export const serviceName = (p: Pattern) => (p.op === 'mtr' ? lineName(p.route) : p.route.replace(/\*$/, ''));

/** Why the first journey listed comes first. One that may not run at all is listed lower even if it claims to get there sooner. */
export const leadTag = (options: Option[]) => (options.every((o) => o.arriveAt >= options[0].arriveAt) ? '最早到' : '最穩陣');

/** What to call the vehicle in a sentence. */
export const VEHICLE: Record<Op, string> = {
  kmb: '巴士', ctb: '巴士', nlb: '嶼巴', mtrbus: '港鐵巴士', resbus: '居民巴士', gmb: '小巴', lrt: '輕鐵', mtr: '港鐵', tram: '電車', peak: '纜車', ferry: '渡輪',
};
export const COMPANY: Record<Op, string> = {
  kmb: '九巴', ctb: '城巴', nlb: '嶼巴', mtrbus: '港鐵巴士', resbus: '居民巴士', gmb: '小巴', lrt: '輕鐵', mtr: '港鐵', tram: '電車', peak: '山頂纜車', ferry: '渡輪',
};
/** Colours come from the operator, or the line on the MTR. */
export const badgeClass = (p: Pattern) => `badge op-${p.op}${p.op === 'mtr' ? ` line-${p.route}` : ''}`;
