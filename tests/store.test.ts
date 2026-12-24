import { expect, test } from 'vitest';
import { squares } from '../src/map/store.ts';

const raw = JSON.stringify({ names: [], ways: {} });
/** A server that answers with what is in `site`: text, a status, or null for no connection. */
const server = (site: Record<string, string | number | null>) => {
  const asked: string[] = [];
  const get = async (url: string) => {
    const id = url.match(/(\w+)\.json$/)![1];
    asked.push(id);
    const answer = site[id];
    if (answer === null) throw new TypeError('no connection');
    return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer ?? '', { status: answer === undefined ? 404 : 200 });
  };
  return { get, asked, site };
};

test('fetches every square once, however often it is asked for', async () => {
  const s = server({ '1_1': raw, '1_2': raw });
  const { load } = squares(s.get);
  const [a, b] = await Promise.all([load(['1_1', '1_2']), load(['1_1'])]);
  expect(a.tiles.map((t) => t.id)).toEqual(['1_1', '1_2']);
  expect(b.tiles[0]).toBe(a.tiles[0]);
  await load(['1_2']);
  expect(s.asked.sort()).toEqual(['1_1', '1_2']);
});

test('takes a square that does not exist for open sea, whatever the site says about it', async () => {
  const s = server({ '1_1': raw, '9_8': '<!doctype html>' });
  const { load } = squares(s.get);
  expect(await load(['1_1', '9_9', '9_8'])).toMatchObject({ tiles: [{ id: '1_1' }], complete: true });
  await load(['9_9', '9_8']);
  expect(s.asked).toHaveLength(3);
});

test('shows what it has when the connection fails, and asks again next time', async () => {
  const s = server({ '1_1': raw, '1_2': null, '1_3': 503 });
  const { load } = squares(s.get);
  expect(await load(['1_1', '1_2', '1_3'])).toMatchObject({ tiles: [{ id: '1_1' }], complete: false });
  s.site['1_2'] = s.site['1_3'] = raw;
  expect(await load(['1_1', '1_2', '1_3'])).toMatchObject({ tiles: [{ id: '1_1' }, { id: '1_2' }, { id: '1_3' }], complete: true });
});

test('lets go of squares not looked at for a long time', async () => {
  const s = server(Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${i}_1`, raw])));
  const { load } = squares(s.get);
  for (let i = 0; i < 200; i++) await load([`${i}_1`, '0_1']);
  await load(['0_1', '1_1']);
  expect(s.asked.filter((id) => id === '0_1')).toHaveLength(1);
  expect(s.asked.filter((id) => id === '1_1')).toHaveLength(2);
});

test('gives at once what it already has', async () => {
  const s = server({ '1_1': raw, '1_2': raw });
  const store = squares(s.get);
  expect(store.missing(['1_1', '9_9'])).toEqual(['1_1', '9_9']);
  await store.load(['1_1', '9_9']);
  expect(store.ready(['1_1', '1_2', '9_9']).map((t) => t.id)).toEqual(['1_1']);
  expect(store.missing(['1_1', '1_2', '9_9'])).toEqual(['1_2']);
});

test('asks for what it has once more when told to, so that it can be stored for use without a connection', async () => {
  const s = server({ '1_1': raw, '1_2': raw });
  const store = squares(s.get);
  await store.load(['1_1', '1_2']);
  s.site['1_2'] = null;
  store.again();
  await store.load(['1_1', '1_2']);
  expect(s.asked.sort()).toEqual(['1_1', '1_1', '1_2', '1_2']);
  expect(store.missing(['1_1', '1_2'])).toEqual([]);
});
