import { useCallback, useEffect, useState } from 'preact/hooks';
import { distance } from '../core/geo.ts';
import type { LatLng } from '../core/types.ts';
import { inHongKong } from '../search/places.ts';

export type Located =
  | { status: 'locating' }
  /** at: when this position was taken. lost: the phone cannot get a newer one. */
  | { status: 'ok'; point: LatLng; accuracy: number; at: number; lost: boolean }
  | { status: 'denied' | 'outside' | 'failed' };

/** A phone lying still can go quiet for a while; past this many seconds it has lost its position. */
const QUIET = 120;
/** The least seconds between two searches only because the phone has moved. */
const BREATHER = 10;
export const seconds = () => Math.floor(Date.now() / 1000);

const read = ({ coords }: GeolocationPosition): Located => {
  const point = { lat: coords.latitude, lng: coords.longitude };
  return inHongKong(point) ? { status: 'ok', point, accuracy: coords.accuracy, at: seconds(), lost: false } : { status: 'outside' };
};

/**
 * Follows the phone's position while `active`. Nothing is stored.
 * retry starts over after a refusal or failure; renew asks for a position this very moment.
 */
export function useLocation(active: boolean): { located: Located; retry: () => void; renew: () => Promise<LatLng | null> } {
  const [located, setLocated] = useState<Located>({ status: 'locating' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    if (!('geolocation' in navigator)) { setLocated({ status: 'failed' }); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => setLocated(read(p)),
      (e) => setLocated((was) => {
        if (e.code === e.PERMISSION_DENIED) return { status: 'denied' };
        if (was.status !== 'ok') return { status: 'failed' };
        return e.code === e.TIMEOUT && seconds() - was.at < QUIET ? was : { ...was, lost: true };
      }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active, attempt]);

  const retry = useCallback(() => { setLocated({ status: 'locating' }); setAttempt((n) => n + 1); }, []);
  const renew = useCallback(() => new Promise<LatLng | null>((done) => {
    if (!('geolocation' in navigator)) return done(null);
    navigator.geolocation.getCurrentPosition(
      (p) => { const now = read(p); setLocated(now); done(now.status === 'ok' ? now.point : null); },
      () => done(null),
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 5000 },
    );
  }), []);
  return { located, retry, renew };
}

/** Searches again once the phone is more than so many metres from where it was at the last search. */
export function useMoved(origin: LatLng | null, last: { current: { from: LatLng; at: number } | null }, search: { current: () => void }, metres: number) {
  useEffect(() => {
    if (!origin || !last.current || distance(origin, last.current.from) <= metres) return;
    const timer = setTimeout(() => search.current(), Math.max(0, last.current.at + BREATHER - seconds()) * 1000);
    return () => clearTimeout(timer);
  }, [origin?.lat, origin?.lng]);
}
