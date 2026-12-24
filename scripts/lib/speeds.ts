import { distance } from '../../src/core/geo.ts';
import type { LatLng, Op } from '../../src/core/types.ts';

/**
 * Stop-to-stop time where nothing was measured: a fixed cost for stopping plus cruising.
 * Bus and minibus values are fitted to the measured hops in the same data set; MTR to live
 * trains followed from station to station and published whole-line times (all within 7%).
 */
const MODEL: Partial<Record<Op, { stop: number; city: number; open: number }>> = {
  kmb: { stop: 60, city: 6.3, open: 14 },
  ctb: { stop: 60, city: 6.3, open: 14 },
  mtrbus: { stop: 45, city: 6.3, open: 14 },
  gmb: { stop: 25, city: 6.1, open: 14 },
  nlb: { stop: 30, city: 6.5, open: 11 },
  lrt: { stop: 60, city: 8, open: 14 },
  mtr: { stop: 80, city: 21, open: 31 },
};
const CITY_HOP = 2000; // metres; beyond this a bus is in a tunnel or on an expressway, and a train gets up to speed

/** The travel-time data fills unmeasured hops with exactly this speed (m/s). */
const PLACEHOLDER = 12.4;

export function rideSeconds(op: Op, a: LatLng, b: LatLng, measured?: number): number {
  const metres = distance(a, b);
  // The source runs MTR trains 10 to 20% faster than live trains and published line times.
  if (op !== 'mtr' && measured && measured > 0) {
    const speed = metres / measured;
    const placeholder = Math.abs(speed - PLACEHOLDER) < 0.04;
    // Very short hops give meaningless speeds, so only an upper time limit applies to them.
    const plausible = speed <= 30 && (speed >= 0.3 || (metres < 50 && measured < 300));
    if (plausible && !placeholder) return Math.round(measured);
  }
  const m = MODEL[op] ?? MODEL.kmb!;
  return Math.round(m.stop + Math.min(metres, CITY_HOP) / m.city + Math.max(0, metres - CITY_HOP) / m.open);
}
