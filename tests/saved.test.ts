import { expect, test } from 'vitest';
import type { Place } from '../src/search/places.ts';
import { EMPTY, keepAs, load, same, store, visited } from '../src/ui/saved.ts';

const place = (name: string, lat = 22.3, lng = 114.17): Place => ({ name, detail: '沙田區', kind: 'place', lat, lng });
const box = (text: string | null = null) => {
  const kept = { text };
  return { kept, getItem: () => kept.text, setItem: (_: string, v: string) => { kept.text = v; } };
};

test('remembers home, work and recent places from one visit to the next', () => {
  const shelf = box();
  let saved = keepAs(EMPTY, 'home', place('香港文化中心', 22.294, 114.17));
  saved = visited(saved, place('第一城站', 22.383, 114.204));
  store(saved, shelf);
  expect(load(shelf)).toEqual(saved);
  expect(keepAs(saved, 'home', null).home).toBeNull();
});

test('lists the latest place first, once, and only the last five', () => {
  let saved = EMPTY;
  ['一', '二', '三', '四', '五', '六'].forEach((n, i) => { saved = visited(saved, place(n, 22.3 + i / 100)); });
  expect(saved.recent.map((p) => p.name)).toEqual(['六', '五', '四', '三', '二']);
  saved = visited(saved, place('四', 22.33));
  expect(saved.recent.map((p) => p.name)).toEqual(['四', '六', '五', '三', '二']);
});

test('tells places of the same name apart by where they are', () => {
  expect(same(place('麥當勞', 22.3), place('麥當勞', 22.3001))).toBe(true);
  expect(same(place('麥當勞', 22.3), place('麥當勞', 22.35))).toBe(false);
});

test('starts afresh when what was stored is damaged, from abroad or blocked', () => {
  expect(load(box('{"home":'))).toEqual(EMPTY);
  expect(load(box('null'))).toEqual(EMPTY);
  expect(load(box(JSON.stringify({ home: { name: '屋企' }, work: { ...place('公司'), lat: 'x' }, recent: [place('好'), 7, place('倫敦', 51.5, -0.1)] })))).toEqual({ ...EMPTY, recent: [place('好')] });
  const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
  expect(load(blocked)).toEqual(EMPTY);
  expect(() => store(EMPTY, blocked)).not.toThrow();
  expect(load(null)).toEqual(EMPTY);
  expect(() => store(EMPTY, null)).not.toThrow();
});
