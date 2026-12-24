import type { XY } from './geo.ts';

const VALUE = new Uint8Array(128);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'].forEach((c, i) => { VALUE[c.charCodeAt(0)] = i; });

/** Reads whole numbers written six bits a letter: five of the number, lowest first, and one to say that more follow. */
class Numbers {
  private at = 0;
  private readonly text: string;
  constructor(text: string) { this.text = text; }
  get more() { return this.at < this.text.length; }
  next(): number {
    let n = 0;
    for (let shift = 0; ; shift += 5) {
      const v = VALUE[this.text.charCodeAt(this.at++)];
      n |= (v & 31) << shift;
      if (!(v & 32)) return n;
    }
  }
  /** One that can be below zero. */
  signed(): number {
    const n = this.next();
    return n & 1 ? -((n + 1) >> 1) : n >> 1;
  }
}

/**
 * Reads lines that each carry on from where the last one ended, starting from a place in metres.
 * unit: metres that the numbers count in. head: how many other numbers stand in front of every line.
 */
export function readLines(text: string | undefined, [x0, y0]: XY, unit: number, head: number): { head: number; line: number[] }[] {
  const found = [];
  const read = new Numbers(text ?? '');
  let x = x0 / unit;
  let y = y0 / unit;
  while (read.more) {
    const first = head ? read.next() : 0;
    const line = new Array<number>(read.next() * 2);
    for (let i = 0; i < line.length; i += 2) {
      line[i] = (x += read.signed()) * unit;
      line[i + 1] = (y += read.signed()) * unit;
    }
    found.push({ head: first, line });
  }
  return found;
}
