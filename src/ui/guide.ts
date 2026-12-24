import type { LatLng } from '../core/types.ts';

/** A link that opens the phone's own map app with the way on foot. from: null for wherever the phone is. */
export function guide(to: LatLng, from: LatLng | null, { userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): string {
  const at = (p: LatLng) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const apple = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  return apple
    ? `https://maps.apple.com/?${new URLSearchParams({ ...(from && { saddr: at(from) }), daddr: at(to), dirflg: 'w' })}`
    : `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', ...(from && { origin: at(from) }), destination: at(to), travelmode: 'walking' })}`;
}
