export type Op = 'kmb' | 'ctb' | 'gmb' | 'nlb' | 'mtrbus' | 'lrt' | 'mtr' | 'tram' | 'peak' | 'ferry' | 'resbus';

export interface LatLng { lat: number; lng: number }
/** What the sign says, such as A1, and where it is: latitude, then longitude. */
export type Exit = [label: string, lat: number, lng: number];
/** en: the English name, given for rail stations only. exits: for MTR stations only. */
export interface Stop extends LatLng { id: string; name: string; en?: string; exits?: Exit[] }

/** [serviceId, startSec, endSec, headwaySec]. headway 0 = one departure at startSec. serviceId '*' = every day. */
export type Freq = [string, number, number, number];

export interface Pattern {
  op: Op;
  route: string;
  dest: string;
  stops: number[];
  /** off[i] = seconds from the first stop to stop i */
  off: number[];
  /** null = no timetable published; usable only as a first leg confirmed by live arrivals */
  freq: Freq[] | null;
  /** freq holds at every stop, not only the first: trains start the day from many stations at once, and all finish around the same time */
  allStops?: true;
  bound?: string;
  svc?: string;
  gid?: string;
  nid?: string;
  /** the partner company's stop ids on a jointly operated route, same length as stops */
  joint?: { op: 'kmb' | 'ctb'; bound: string; stops: string[] };
}

/** Streets and paths as lines that meet where they share a point: see scripts/lib/streets.ts. unit: metres that the numbers count in. */
export interface WalkMap { unit: number; lines: string }

/** What is in public/data/network.json. Phones keep a copy that newer pages may meet: give the file another name if they could no longer read it. */
export interface Network {
  builtAt: string;
  /** public holidays, YYYYMMDD */
  holidays: string[];
  /** serviceId -> 8 flags: Sun Mon Tue Wed Thu Fri Sat Holiday */
  services: Record<string, string>;
  stops: Stop[];
  patterns: Pattern[];
  /** left out in tests that walk in straight lines */
  walk?: WalkMap;
}

/** from / to are indexes into pattern.stops; walkBefore is seconds on foot to reach the boarding stop */
export interface Leg { pattern: number; from: number; to: number; walkBefore: number }
/** no legs = walk the whole way */
export interface Candidate { legs: Leg[]; walkAfter: number }
