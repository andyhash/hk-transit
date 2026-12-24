import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { withExits, type Exits } from '../scripts/lib/exits.ts';
import { distance } from '../src/core/geo.ts';
import { network, pat } from './helpers.ts';

const net = () => {
  const n = network([[0, 0], [2000, 0], [0, 50]], [pat('mtr', 'EAL', [0, 1], [0, 300]), pat('kmb', '1', [2, 1], [0, 300])]);
  ['沙田', '第一城', '沙田'].forEach((name, i) => { n.stops[i].name = name; });
  return n;
};

test('gives MTR stations their exits, and leaves a bus stop of the same name alone', () => {
  const n = net();
  expect(withExits(n, { 沙田: [['A1', 22.3, 114.17], ['B', 22.301, 114.17]] })).toEqual(['第一城']);
  expect(n.stops[0].exits).toEqual([['A1', 22.3, 114.17], ['B', 22.301, 114.17]]);
  expect(n.stops[1].exits).toBeUndefined();
  expect(n.stops[2].exits).toBeUndefined();
});

test('the list made for the page covers the whole railway', () => {
  const exits: Exits = JSON.parse(readFileSync('data/station-exits.json', 'utf8'));
  expect(Object.keys(exits).length).toBeGreaterThanOrEqual(97);
  expect(exits.沙田.map(([label]) => label)).toEqual(['A1', 'A2', 'A3', 'A4', 'B']);
  for (const [name, list] of Object.entries(exits)) for (const [label, lat, lng] of list) {
    expect(label, name).toMatch(/^[A-Z]\d*$/);
    expect(distance({ lat, lng }, { lat: list[0][1], lng: list[0][2] }), `${name} ${label}`).toBeLessThan(1000);
  }
});
