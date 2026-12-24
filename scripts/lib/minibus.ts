import type { HkbusData } from './buildNetwork.ts';

const API = 'https://data.etagmb.gov.hk';
const AT_ONCE = 20;
/** After this many failures the feed is taken to be down, and the remaining routes keep the stops they have. */
const ENOUGH = 40;

interface Listed { stop_id: number; name_tc: string; name_en: string }

/**
 * Puts green minibuses at the stops their operator lists today. The copy we build from can be weeks behind, which sends
 * people to a stop the minibus has left and shows them no live times there.
 * get: the JSON at an address, or null if there is none.
 */
export async function withCurrentMinibusStops(old: HkbusData, get: (url: string) => Promise<any>): Promise<{ hkbus: HkbusData; moved: string[]; unchecked: number }> {
  const hkbus: HkbusData = { ...old, stopList: { ...old.stopList }, routeList: { ...old.routeList } };
  const moved: string[] = [];
  let unchecked = 0;

  const place = async ({ stop_id, name_tc, name_en }: Listed) => {
    if (hkbus.stopList[stop_id]) return;
    const { latitude: lat, longitude: lng } = (await get(`${API}/stop/${stop_id}`)).data.coordinates.wgs84;
    hkbus.stopList[stop_id] = { location: { lat, lng }, name: { zh: name_tc, en: name_en } };
  };
  const update = async (key: string) => {
    const r = old.routeList[key];
    const listed: Listed[] = (await get(`${API}/route-stop/${r.gtfsId}/${r.bound.gmb === 'I' ? 2 : 1}`)).data.route_stops;
    const ids = listed.map((s) => String(s.stop_id));
    if (ids.length < 2 || ids.join() === r.stops.gmb.join()) return;
    await Promise.all(listed.map(place));
    hkbus.routeList[key] = { ...r, stops: { ...r.stops, gmb: ids } };
    moved.push(r.route);
  };

  const todo = Object.keys(old.routeList).filter((k) => old.routeList[k].stops.gmb && old.routeList[k].gtfsId);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let key = todo.shift(); key; key = todo.shift()) {
        if (unchecked < ENOUGH) await update(key).catch(() => { unchecked++; });
        else unchecked++;
      }
    }),
  );
  return { hkbus, moved, unchecked };
}
