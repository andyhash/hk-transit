import type { LatLng } from './types.ts';

const RAD = Math.PI / 180;
const EARTH = 6371008.8;

/** Metres between two points. Flat-earth approximation: under 0.1% error at Hong Kong scale. */
export function distance(a: LatLng, b: LatLng): number {
  const x = (b.lng - a.lng) * RAD * Math.cos(((a.lat + b.lat) / 2) * RAD);
  const y = (b.lat - a.lat) * RAD;
  return Math.hypot(x, y) * EARTH;
}

/** Metres east and north of the south-west corner of the map. */
export type XY = [number, number];

// Keep in step with scripts/lib/overture.py.
const WEST = 113.8;
const SOUTH = 22.12;
export const LAT_M = 111195;
export const LNG_M = 102880;

export const toXY = ({ lat, lng }: LatLng): XY => [(lng - WEST) * LNG_M, (lat - SOUTH) * LAT_M];
export const toLatLng = ([x, y]: XY): LatLng => ({ lat: SOUTH + y / LAT_M, lng: WEST + x / LNG_M });

/** Metres a second on foot, with an allowance for waiting to cross. */
const WALK_SPEED = 1.2;

/** Time on foot for a distance along the streets. */
export const walkSeconds = (metres: number) => Math.round(metres / WALK_SPEED);

/**
 * HK1980 Grid (used by Lands Department search) to WGS84.
 * Inverse transverse Mercator on the International 1924 ellipsoid, then the published
 * mean datum shift (-5.5" latitude, +8.8" longitude). Good to a few metres.
 */
export function hk80ToWgs84(easting: number, northing: number): LatLng {
  const a = 6378388;
  const e2 = 6.722670022e-3;
  const lat0 = (22 + 18 / 60 + 43.68 / 3600) * RAD;
  const lng0 = (114 + 10 / 60 + 42.8 / 3600) * RAD;
  const dE = easting - 836694.05;
  const dN = northing - 819069.8;

  const a0 = 1 - e2 / 4 - (3 * e2 ** 2) / 64;
  const a2 = (3 / 8) * (e2 + e2 ** 2 / 4);
  const a4 = (15 / 256) * e2 ** 2;
  const meridian = (lat: number) => a * (a0 * lat - a2 * Math.sin(2 * lat) + a4 * Math.sin(4 * lat));

  const target = meridian(lat0) + dN;
  let lat = lat0 + dN / a;
  for (let i = 0; i < 6; i++) lat += (target - meridian(lat)) / a;

  const s2 = 1 - e2 * Math.sin(lat) ** 2;
  const nu = a / Math.sqrt(s2);
  const rho = (a * (1 - e2)) / s2 ** 1.5;
  const psi = nu / rho;
  const t = Math.tan(lat);
  const x = dE / nu;
  const lng = lng0 + (x - (x ** 3 / 6) * (psi + 2 * t * t)) / Math.cos(lat);
  const phi = lat - (t / rho) * ((dE * dE) / (2 * nu));
  return { lat: phi / RAD - 5.5 / 3600, lng: lng / RAD + 8.8 / 3600 };
}
