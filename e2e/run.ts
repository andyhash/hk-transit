/**
 * Drives the built page in a phone-sized browser with a fixed clock, position and set of arrivals.
 * Needs Playwright (npm i -D playwright). Usage: npm run e2e, or npm run e2e -- tablet for the tests with that word in their name.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const SHOTS = 'e2e/shots';
mkdirSync(SHOTS, { recursive: true });

const START = Date.parse('2026-12-22T14:00:00+08:00');
const SHATIN = { latitude: 22.3872, longitude: 114.2044 };
const PLACES = readFileSync('tests/fixtures/search_times_square.json', 'utf8');

/** What the pretend operators say. Tests change it to simulate events. */
interface World { down: boolean; delay: (route: string) => number; calls: number; bodies: string[]; lag: number; delayed: boolean }

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7);
const net = JSON.parse(readFileSync('dist/data/network.json', 'utf8'));
const jointRoutes = new Set(net.patterns.filter((p: any) => p.joint).map((p: any) => p.route));
const seqs = new Map<string, number[]>();
for (const p of net.patterns) p.stops.forEach((s: number, i: number) => {
  const k = `${p.gid ?? p.route}|${net.stops[s].id}`;
  seqs.set(k, [...(seqs.get(k) ?? []), i + 1]);
});

async function open(browser: any, base: string, options: object = {}, world: Partial<World> = {}) {
  const w: World = { down: false, delay: () => 0, calls: 0, bodies: [], lag: 0, delayed: false, ...world };
  const context = await browser.newContext({ ...devices['iPhone 13'], geolocation: SHATIN, permissions: ['geolocation'], locale: 'zh-HK', timezoneId: 'Asia/Hong_Kong', serviceWorkers: 'block', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.clock.install({ time: START });
  const clock = async () => (await page.evaluate(() => Date.now())) as number;
  const json = (route: any, body: unknown) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) });

  await context.route(/www\.map\.gov\.hk/, (r: any) => json(r, PLACES));
  await context.route(/etabus\.gov\.hk|etagmb\.gov\.hk|rt\.data\.gov\.hk/, async (r: any) => {
    w.calls++;
    if (w.down) return r.abort();
    if (w.lag) await pause(w.lag);
    const url = r.request().url();
    const now = await clock().catch(() => 0);
    if (!now) return; // the page has gone
    const at = (minutes: number) => new Date(now + minutes * 60_000 + 8 * 3600_000).toISOString().slice(0, 19);
    // Vehicles come every nine minutes from two o'clock, and drop off the board once gone.
    const gone = (now - START) / 60_000;
    const waits = (key: string) => Array.from({ length: 12 }, (_, n) => (hash(key) % 7) + 2 + n * 9 + w.delay(key) - gone).filter((x) => x >= 0).slice(0, 3);
    let m;
    if ((m = url.match(/kmb\/eta\/(\w+)\/(\w+)\//)) || (m = url.match(/eta\/CTB\/(\w+)\/(\w+)/))) {
      const [, stop, route] = m;
      const shift = url.includes('/CTB/') && jointRoutes.has(route) ? 4 : 0; // each company reports only its own buses
      return json(r, { data: ['O', 'I'].flatMap((dir) => (seqs.get(`${route}|${stop}`) ?? [1]).flatMap((seq) => waits(route).map((w) => w + shift).map((x) => ({ dir, seq, eta: `${at(x)}+08:00`, rmk_tc: '' })))) });
    }
    if ((m = url.match(/route-stop\/(\d+)\/(\d+)/))) {
      const [, gid, stop] = m;
      return json(r, { data: [1, 2].flatMap((route_seq) => (seqs.get(`${gid}|${stop}`) ?? [1]).map((stop_seq) => ({ route_seq, stop_seq, enabled: true, eta: waits(gid).map((x) => ({ timestamp: `${at(x)}+08:00`, remarks_tc: '' })) }))) });
    }
    if ((m = url.match(/line=(\w+)&sta=(\w+)/))) {
      const [, line, sta] = m;
      const ends = new Set(net.patterns.filter((p: any) => p.op === 'mtr' && p.route === line).map((p: any) => net.stops[p.stops.at(-1)].id));
      return json(r, { status: 1, isdelay: w.delayed ? 'Y' : 'N', data: { [`${line}-${sta}`]: { UP: [...ends].flatMap((dest) => waits(line).map((x) => ({ dest, valid: 'Y', time: at(x).replace('T', ' ') }))) } } });
    }
    return r.fulfill({ status: 500, body: '' });
  });
  await page.goto(base);
  if (base !== 'about:blank') await loaded(page);
  return { page, context, w, errors };
}

/** The date the route data was made is on the page: the data is in. */
const loaded = (page: any) => page.getByText('路線資料 20').waitFor({ state: 'attached' });

async function choose(page: any, label: string, text: string, name: string) {
  await page.getByLabel(label, { exact: true }).click();
  await page.getByLabel(label, { exact: true }).fill(text);
  await page.clock.runFor(400);
  await page.locator('.place').filter({ has: page.getByText(name, { exact: true }) }).first().click();
}
const toTimesSquare = async (page: any) => {
  await choose(page, '目的地', '時代廣場', '時代廣場');
  await page.getByText('14:00 更新').waitFor();
};
/** Lets time pass in the page, waiting for each refresh along the way to finish: a search takes real time however fast the clock runs. */
const pass = async (page: any, w: World, seconds: number) => {
  for (let left = seconds; left > 0; left -= 30) {
    const before = w.calls;
    await page.clock.runFor(Math.min(left, 30) * 1000);
    for (let i = 0; left >= 30 && w.calls === before && i < 100; i++) await pause(50);
    for (let heard = -1; heard !== w.calls; await pause(250)) heard = w.calls;
  }
};
/** Texts that reach past the edge of the screen or are cut off. Phones widen the page to fit what sticks out, so compare with the real width. The map is drawn larger than its frame on purpose, but the names on it must fit. */
const sticksOut = (page: any, width: number) => page.evaluate((w: number) => [...document.querySelectorAll('body *')]
  .filter((e) => !e.closest('.visually-hidden') && !e.matches('.street, canvas') && (e.getBoundingClientRect().right > w + 0.5 || (e.tagName !== 'INPUT' && getComputedStyle(e).overflowX === 'hidden' && e.scrollWidth > e.clientWidth + 1)))
  .map((e) => `${e.tagName}.${(e as HTMLElement).className}: ${e.textContent!.slice(0, 20)}`), width);
/** Names on the map, and buttons lying over it, that cover each other. */
const covered = (page: any) => page.evaluate(() => {
  const all = [...document.querySelectorAll('.pin b, .map [data-over]')].map((e) => ({ e, r: e.getBoundingClientRect() }));
  return all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.r.left < b.r.right && b.r.left < a.r.right && a.r.top < b.r.bottom && b.r.top < a.r.bottom).map((b) => `${a.e.textContent || a.e.ariaLabel} × ${b.e.textContent || b.e.ariaLabel}`));
});
/** Texts that stand out less than 4.5 to 1 from what is behind them, or are smaller than 12 pixels, and buttons too small for a thumb. */
const hardToUse = (page: any) => page.evaluate(() => {
  const colour = (c: string) => { const n = c.match(/[\d.]+/g)!.map(Number); return [...n.slice(0, 3).map((v) => (c.startsWith('color(') ? v * 255 : v)), n[3] ?? 1]; };
  const over = (top: number[], under: number[]) => under.map((v, i) => top[i] * top[3] + v * (1 - top[3]));
  const behind = (e: Element | null): number[] => (e ? over(colour(getComputedStyle(e).backgroundColor), behind(e.parentElement)) : [255, 255, 255]);
  const light = (c: number[]) => 0.05 + c.map((v) => v / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const seen = [...document.querySelectorAll('#app *')].filter((e) => e.checkVisibility() && !e.closest('.visually-hidden'));
  const said = (e: Element) => (e.ariaLabel || e.textContent!).slice(0, 20);
  const texts = seen.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).flatMap((e) => {
    const { color, fontSize } = getComputedStyle(e);
    const [a, b] = [light(over(colour(color), behind(e))), light(behind(e))];
    const ratio = Math.max(a, b) / Math.min(a, b);
    return ratio < 4.5 ? [`${said(e)}: ${ratio.toFixed(2)} to 1`] : parseFloat(fontSize) < 12 ? [`${said(e)}: ${fontSize}`] : [];
  });
  // The credit on the map is seldom pressed, and pressing it by accident would lead away.
  const buttons = seen.filter((e) => e.matches('button, a, summary')).flatMap((e) => { const { width, height } = e.getBoundingClientRect(); return Math.min(width, height) < (e.matches('.osm') ? 24 : 43.5) ? [`${said(e)}: ${width.toFixed(0)} × ${height.toFixed(0)}`] : []; });
  return [...texts, ...buttons];
});
const cards = (page: any) => page.locator('.card');
const mins = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3);

const tests: Record<string, (b: any, base: string) => Promise<void>> = {
  async 'plans from the phone position, earliest arrival first, with live times'(b, base) {
    const { page, errors } = await open(b, base);
    await page.screenshot({ path: `${SHOTS}/1-start.png` });
    await page.getByLabel('目的地', { exact: true }).fill('時代廣場');
    await page.clock.runFor(400);
    await page.getByText('勿地臣街').first().waitFor();
    await page.screenshot({ path: `${SHOTS}/2-search.png` });
    assert.equal(await page.locator('.place b').first().innerText(), '時代廣場');
    await page.keyboard.press('Enter'); // the keyboard's search key uncovers the results
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BODY');
    await page.locator('.place').first().click();
    await page.getByText('14:00 更新').waitFor();
    const count = await cards(page).count();
    assert.ok(count >= 3 && count <= 5, `${count} options`);
    const arrivals = (await page.locator('.card .arrive b').allTextContents()).map(mins);
    assert.deepEqual(arrivals, [...arrivals].sort((x, y) => x - y));
    assert.match(await cards(page).first().innerText(), /最早到/);
    assert.equal(await page.locator('.tag, .why b', { hasText: '最快上車' }).count(), 1);
    assert.match(await cards(page).nth(1).innerText(), /(遲|早) \d+ 分|同時到/, 'the others say how they differ');
    assert.match(await cards(page).nth(1).innerText(), /等 \d+ 分|唔使等|全程行路/);
    assert.ok((await page.locator('.source.live').count()) >= 3);
    await page.screenshot({ path: `${SHOTS}/3-options.png`, fullPage: true });
    assert.deepEqual(await hardToUse(page), []);
    assert.deepEqual(errors, []);
  },
  async 'opens a journey with stops and following buses, and the back button returns'(b, base) {
    const { page } = await open(b, base);
    await toTimesSquare(page);
    const arrive = await page.locator('.card .arrive b').first().innerText();
    await cards(page).first().click();
    const text = await page.locator('.sheet').innerText();
    assert.ok(text.includes(arrive));
    assert.match(text, /落車/);
    assert.match(text, /趕唔切：再等(約)? \d+ 分鐘/);
    // Every minute is accounted for: the steps add up to the whole journey.
    const steps = [...(await page.locator('.timeline').innerText()).matchAll(/(?:行|等車約|個站，約) (\d+) 分鐘/g)].reduce((sum, m) => sum + +m[1], 0);
    assert.equal(steps, parseInt(await page.locator('.now .total').innerText()));
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1', 'screen readers start at the new page');
    await page.screenshot({ path: `${SHOTS}/4-journey.png`, fullPage: true });
    assert.deepEqual(await hardToUse(page), []);
    await page.goBack();
    await cards(page).first().waitFor();
    assert.ok(page.url().startsWith(base), 'still on the page');
  },
  async 'sets home and work, then shows on opening when each would be reached'(b, base) {
    const { page, context, errors } = await open(b, base);
    const tile = (name: string) => page.locator('.tile', { hasText: name });
    await page.getByRole('button', { name: '設定屋企' }).click();
    await choose(page, '屋企', '中環', '中環站');
    await page.getByRole('button', { name: '設定公司' }).click();
    await choose(page, '公司', '時代廣場', '時代廣場');
    for (const name of ['屋企', '公司']) {
      await tile(name).locator('.source.live').waitFor({ state: 'attached' });
      assert.match(await tile(name).innerText(), /\d\d:\d\d 到/);
      assert.match(await tile(name).innerText(), /分鐘後|即將到站/);
    }
    await page.screenshot({ path: `${SHOTS}/14-home.png` });
    assert.deepEqual(await hardToUse(page), []);
    await page.reload();
    await tile('公司').locator('.arrive b', { hasText: /\d\d:\d\d/ }).waitFor();
    await tile('公司').locator('.source.live').waitFor({ state: 'attached' });
    const due = await tile('公司').locator('.arrive b').innerText();
    await tile('公司').locator('.open').click();
    await page.getByRole('heading', { name: '去公司嘅方案' }).waitFor({ state: 'attached' });
    assert.equal(await cards(page).first().locator('.arrive b').innerText(), due, 'the journeys the tile spoke of are there at once');
    await page.goBack();
    assert.equal(await page.getByRole('heading', { name: '最近去過' }).count(), 0, 'home and work have their own place');

    await page.getByRole('button', { name: '更改公司' }).click();
    await choose(page, '公司', '中環', '中環站');
    await page.getByRole('button', { name: '更改屋企' }).click();
    await page.getByRole('button', { name: '移除呢個地方' }).click();
    await page.getByRole('button', { name: '設定屋企' }).waitFor();
    await tile('公司').locator('.source.live').waitFor({ state: 'attached' });
    const central = net.stops.find((x: any) => x.name === '中環' && x.exits);
    await context.setGeolocation({ latitude: central.lat, longitude: central.lng });
    await tile('公司').getByText('就喺附近').waitFor();
    assert.deepEqual(Object.keys(await page.evaluate(() => ({ ...localStorage }))), ['places'], 'nothing else is kept, the position least of all');
    assert.deepEqual(errors, []);
  },
  async 'keeps up with the way home while on the move'(b, base) {
    const { page, context } = await open(b, base);
    await page.getByRole('button', { name: '設定屋企' }).click();
    await choose(page, '屋企', '中環', '中環站');
    const time = page.locator('.tile .arrive b', { hasText: /\d\d:\d\d/ });
    await time.waitFor();
    await context.setGeolocation({ ...SHATIN, latitude: SHATIN.latitude - 0.006 }); // 670 metres on, long before the next look is due
    await page.getByText('計緊…').waitFor();
    await page.clock.runFor(10_000);
    await time.waitFor();
  },
  async 'remembers where someone has been until told to forget'(b, base) {
    const { page } = await open(b, base);
    await toTimesSquare(page);
    await page.getByRole('button', { name: '返首頁' }).click();
    await page.reload();
    await page.locator('.group .place', { hasText: '時代廣場' }).click();
    await page.getByText('14:00 更新').waitFor();
    await page.goBack();
    assert.equal(await page.locator('.group .place').count(), 1, 'listed once');
    await page.getByRole('button', { name: '清除' }).click();
    await page.reload();
    await page.getByRole('button', { name: '設定屋企' }).waitFor();
    assert.equal(await page.locator('.group .place').count(), 0);
  },
  async 'shows five journeys on one iPhone screen'(b, base) {
    const { page } = await open(b, base);
    await toTimesSquare(page);
    assert.equal(await cards(page).count(), 5);
    // As long as reasons usually get. Only the quickest one to board has more to say.
    const { bottom, height } = await page.evaluate(() => {
      document.querySelectorAll('.why').forEach((el, i) => { el.innerHTML = `<span>遲 12 分</span><span>等 14 分</span><b>${i ? '少行 12 分' : '最快上車：8 分鐘後'}</b>`; });
      return { bottom: [...document.querySelectorAll('.card')].at(-1)!.getBoundingClientRect().bottom, height: innerHeight };
    });
    assert.ok(bottom <= height, `the last one ends at ${bottom} of ${height}`);
  },
  async 'shows the next walk on a map that follows fingers and finds its way back'(b, base) {
    const { page, context, errors } = await open(b, base);
    const asked = new Set<string>();
    page.on('request', (r: any) => { const id = r.url().match(/map\/(\w+)\.json/)?.[1]; if (id) asked.add(id); });
    await toTimesSquare(page);
    await pause(300);
    assert.ok(asked.has('41_30'), `the map of the first walk is on its way before it is asked for: ${[...asked]}`);
    await cards(page).first().click();
    const spots = () => page.evaluate(() => [...document.querySelectorAll('.street [data-at]')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; })) as Promise<number[][]>;
    /** How much of the map is drawn in the colour of the way, and in how many colours. */
    const ink = () => page.evaluate(() => {
      const c = document.querySelector('canvas')!;
      const px = new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer);
      const seen = new Map<number, number>();
      for (const p of px) seen.set(p, (seen.get(p) ?? 0) + 1);
      return { way: seen.get(0xff4f6b0b) ?? 0, land: (seen.get(0xffe7ebe6) ?? 0) / px.length, colours: seen.size };
    });
    await page.waitForFunction(() => document.querySelector('.pin')?.getBoundingClientRect().left);
    await pause(700);
    const first = await spots();
    assert.equal(first.length, 2, 'the phone and the stop');
    for (const [x, y] of first) assert.ok(x > 20 && x < 370 && y > 20 && y < 252, `${x}, ${y} is in sight`);
    assert.equal(await page.locator('.pin b').innerText(), await page.locator('.vehicle .badge').innerText());
    const drawn = await ink();
    assert.ok(drawn.way > 300 && drawn.colours > 50 && drawn.land < 0.9, JSON.stringify(drawn));
    assert.deepEqual(await covered(page), []);
    assert.match(await page.locator('.guide').getAttribute('href'), /^https:\/\/maps\.apple\.com\/\?daddr=22\.\d+%2C114\.\d+&dirflg=w$/);

    const finger = await context.newCDPSession(page);
    const touch = (type: string, ...points: number[][]) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await touch('touchStart', [200, 150]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [200 - i * 12, 150 - i * 6]);
    await touch('touchEnd');
    const moved = await spots();
    assert.ok(Math.abs(moved[0][0] - first[0][0] + 60) < 14 && Math.abs(moved[0][1] - first[0][1] + 30) < 14, `${first[0]} → ${moved[0]}`);
    assert.equal(await page.evaluate(() => scrollY), 0, 'the page stays where it is');
    const apart = (at: number[][]) => Math.hypot(at[0][0] - at[1][0], at[0][1] - at[1][1]);
    await touch('touchStart', [150, 130], [230, 130]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [150 - i * 8, 130], [230 + i * 8, 130]);
    await touch('touchEnd');
    const zoomed = await spots();
    assert.ok(Math.abs(apart(zoomed) / apart(moved) - 2) < 0.15, `twice as large: ${apart(moved)} → ${apart(zoomed)}`);
    await pause(300);
    assert.ok((await ink()).colours > 50, 'still a map after moving it');
    await page.getByRole('button', { name: '返去路線' }).click();
    await page.getByRole('button', { name: '返去路線' }).waitFor({ state: 'detached' });
    await pause(500);
    const back = await spots();
    back.forEach(([x, y], i) => assert.ok(Math.hypot(x - first[i][0], y - first[i][1]) < 15, `${first} → ${back}`));

    await page.locator('.street').focus();
    await page.keyboard.press('ArrowLeft');
    assert.ok((await spots())[0][0] > first[0][0] + 40, 'arrow keys move it as well');
    assert.deepEqual(errors, []);
  },
  async 'does without the map where there is no signal, and draws it once there is'(b, base) {
    const { page, context } = await open(b, 'about:blank');
    let signal = false;
    await context.route(/\/map\/\w+\.json/, (r: any) => (signal ? r.continue() : r.abort()));
    await page.goto(base);
    await toTimesSquare(page);
    await cards(page).first().click();
    await page.getByText('有部分地圖載入唔到').waitFor();
    assert.ok(await page.locator('.pin b').isVisible());
    assert.ok(await page.locator('.vehicle').isVisible());
    signal = true;
    await page.clock.runFor(9000);
    await page.getByText('有部分地圖載入唔到').waitFor({ state: 'detached' });
  },
  async 'goes back one screen at a time'(b, base) {
    const { page } = await open(b, base);
    const at = async (name: string, sign: string) => { await page.locator(sign).first().waitFor({ timeout: 3000 }).catch(() => assert.fail(`expected ${name}`)); };
    const [home, search, results, journey] = [['the first screen', '.tiles'], ['the search', 'main.search'], ['the journeys', 'ol.options'], ['one journey', 'main.detail']] as const;
    await page.getByLabel('目的地', { exact: true }).click();
    await at(...search);
    await page.goBack();
    await at(...home);
    await toTimesSquare(page);
    await cards(page).nth(1).click();
    await at(...journey);
    await page.getByRole('button', { name: '返去所有方案' }).click();
    await at(...results);
    await page.getByLabel('目的地', { exact: true }).click();
    await at(...search);
    await page.getByRole('button', { name: '取消' }).click();
    await at(...results);
    await choose(page, '目的地', '中環', '中環站');
    await at(...results);
    await page.getByRole('heading', { name: '去中環站嘅方案' }).waitFor({ state: 'attached' });
    await cards(page).first().click();
    await at(...journey);
    await page.goBack();
    await at(...results);
    await page.goBack();
    await at(...home);
    await page.goForward();
    await at(...results);
  },
  async 'never moves a search result once it is on screen'(b, base) {
    const { page, context } = await open(b, base);
    let answer = () => {};
    const held = new Promise<void>((go) => { answer = go; });
    await context.route(/www\.map\.gov\.hk/, async (r: any) => { await held; await r.fallback(); });
    await page.getByLabel('目的地', { exact: true }).fill('中環');
    await page.clock.runFor(400);
    await page.locator('.place').first().waitFor();
    const early = await page.locator('.place').allInnerTexts();
    assert.match(early[0], /中環站/);
    answer();
    await page.getByText('搵緊地方').waitFor({ state: 'detached' });
    assert.deepEqual((await page.locator('.place').allInnerTexts()).slice(0, early.length), early);
  },
  async 'refreshes every 30 seconds'(b, base) {
    const { page, w } = await open(b, base);
    await toTimesSquare(page);
    const before = w.calls;
    await page.clock.runFor(61_000);
    await page.getByText('14:01 更新').waitFor();
    assert.ok(w.calls > before);
  },
  async 'tells someone following a journey when another becomes faster'(b, base) {
    const { page, w } = await open(b, base);
    await toTimesSquare(page);
    const routes = await cards(page).first().locator('.ride').allTextContents();
    await cards(page).first().click();
    assert.equal(await page.locator('.notice.better').count(), 0, 'no interruption while it is still the best');
    const gids = net.patterns.filter((p: any) => p.op === 'gmb' && routes.includes(p.route)).map((p: any) => p.gid);
    const codes: Record<string, string> = { 東鐵綫: 'EAL', 屯馬綫: 'TML', 荃灣綫: 'TWL', 港島綫: 'ISL', 觀塘綫: 'KTL' };
    w.delay = (key) => (routes.includes(key) || gids.includes(key) || routes.some((r: string) => codes[r] === key) ? 25 : 0);
    await page.clock.runFor(31_000);
    await page.locator('.notice.better').waitFor({ timeout: 8000 });
    await page.screenshot({ path: `${SHOTS}/5-faster.png` });
    await page.getByRole('button', { name: '睇呢個方案' }).click();
    assert.equal(await page.locator('.notice.better').count(), 0);
  },
  async 'says when it has become faster to walk'(b, base) {
    const { page, w } = await open(b, base);
    await choose(page, '目的地', '沙田圍', '沙田圍站');
    await page.getByText('14:00 更新').waitFor();
    await cards(page).first().click();
    await pass(page, w, 1); // opening a journey sets off a refresh
    w.delay = () => 25; // everything: longer than it takes to walk
    await pass(page, w, 30);
    assert.match(await page.locator('.notice.better p').innerText({ timeout: 8000 }), /^而家行路會早 \d+ 分鐘到。$/);
  },
  async 'still gets an answer on a moving bus'(b, base) {
    const { page, context } = await open(b, base, {}, { lag: 250 });
    await choose(page, '目的地', '時代廣場', '時代廣場');
    let moving = true;
    const drive = (async () => {
      for (let i = 1; moving; i++) { await context.setGeolocation({ ...SHATIN, latitude: SHATIN.latitude + (i % 20) * 0.0015 }); await pause(150); }
    })();
    try { await page.getByText('更新', { exact: false }).filter({ hasText: /14:0\d/ }).waitFor({ timeout: 8000 }); } finally { moving = false; await drive; }
    assert.ok((await page.locator('.source.live').count()) > 0);
  },
  async 'follows someone onto the bus, along the road and back if they were left behind'(b, base) {
    const { page, context, w } = await open(b, base);
    await toTimesSquare(page);
    await page.locator(['kmb', 'ctb'].flatMap((op) => [`.row:has(.step:first-child .op-${op})`, `.lead:has(.strip :nth-child(1 of .ride).op-${op})`]).join()).first().click();
    const leg = page.locator('.leg').first();
    const route = await page.locator('.vehicle .badge').innerText();
    const board = await leg.locator('b').first().innerText();
    const off = (await page.locator('.timeline .point', { hasText: '落車' }).first().locator('b').innerText()) as string;
    const p = net.patterns.find((x: any) => ['kmb', 'ctb'].includes(x.op) && x.route === route && [board, off].every((n) => x.stops.some((s: number) => net.stops[s].name === n)));
    const names = p.stops.map((s: number) => net.stops[s].name);
    const go = async (i: number) => { const s = net.stops[p.stops[i]]; await context.setGeolocation({ latitude: s.lat, longitude: s.lng }); };
    const [from, to] = [names.indexOf(board), names.lastIndexOf(off)];
    await go(from);
    await pass(page, w, 30);
    assert.equal(await page.getByText('喺車上').count(), 0, 'still waiting');
    const due = mins(await leg.locator('.time').innerText()) - mins('14:00');
    await pass(page, w, due * 60 + 30);
    await page.getByText('喺車上').waitFor();
    assert.equal(await page.getByText('趕唔切').count(), (await page.locator('.leg').count()) - 1, 'no next bus for the one they are on');
    assert.equal(await page.locator('h1').innerText().then((t: string) => t.includes('落車')), true, 'the largest letters say where to get off');
    assert.ok((await page.evaluate(() => document.querySelector('.sheet')!.getBoundingClientRect().bottom - innerHeight)) >= 0, 'the sheet reaches the foot of the screen, however little there is on it');
    await page.screenshot({ path: `${SHOTS}/9-on-board.png`, fullPage: true });
    const left = async () => +(await page.locator('.vehicle').innerText()).match(/約 (\d+) 分鐘後/)![1];
    const before = await left();
    await go(Math.round((from + to) / 2));
    await pass(page, w, 30);
    assert.ok((await left()) < before, 'less to go further along the road');
    await go(from);
    await page.getByRole('button', { name: '未上到車' }).click();
    await page.getByText('喺車上').waitFor({ state: 'detached' });
    assert.ok(await page.locator('.vehicle .missed').isVisible(), 'waiting for the next one');
  },
  async 'does not cry wolf when a journey is opened before the live times are in'(b, base) {
    const { page } = await open(b, base, {}, { lag: 1200 });
    await choose(page, '目的地', '時代廣場', '時代廣場');
    await page.getByText('先睇班次表').waitFor();
    await cards(page).last().click();
    let said = false;
    for (let i = 0; i < 50; i++) { said ||= (await page.getByText('已經更新唔到').count()) > 0; await pause(100); }
    assert.equal(said, false);
    assert.ok((await page.locator('.detail .source.live').count()) > 0, 'live times came in for the journey on screen');
  },
  async 'says so when the phone loses its position, and when trains are delayed'(b, base) {
    const { page, context } = await open(b, base, {}, { delayed: true });
    await toTimesSquare(page);
    await page.getByText(/綫.*有延誤/).waitFor();
    await context.setGeolocation(null);
    await page.getByText('而家收唔到定位').waitFor();
    assert.ok((await cards(page).count()) >= 3, 'the journeys stay');
    await context.setGeolocation(SHATIN);
    await page.getByText('而家收唔到定位').waitFor({ state: 'detached' });
  },
  async 'names the projects its data comes from, in the words they ask for'(b, base) {
    const { page, context } = await open(b, base);
    await page.goto(base);
    await page.locator('footer summary').click();
    const links = await page.locator('footer a').evaluateAll((all: any[]) => all.map((a) => [a.textContent, a.href]));
    assert.deepEqual(links, [
      ['HK Bus Crawling@2021', 'https://github.com/hkbus/hk-bus-crawling'],
      ['HK Bus Time Between Stops', 'https://github.com/HK-Bus-ETA/hk-bus-time-between-stops'],
      ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
    ]);
    await context.close();
  },
  async 'works without location permission'(b, base) {
    const { page } = await open(b, base, { permissions: [], geolocation: undefined });
    await page.getByText('未有權限讀取你嘅位置').waitFor();
    assert.equal(await page.locator('.origin .text').innerText(), '由邊度出發？', 'does not claim to know where they are');
    await page.screenshot({ path: `${SHOTS}/6-no-location.png` });
    await choose(page, '起點', '第一城', '第一城站');
    await toTimesSquare(page);
    assert.ok((await cards(page).count()) >= 3);
    assert.equal(await page.getByLabel('起點', { exact: true }).inputValue(), '第一城站');
  },
  async 'asks for a starting point when abroad'(b, base) {
    const { page } = await open(b, base, { geolocation: { latitude: 51.5, longitude: -0.12 }, timezoneId: 'Europe/London' });
    await page.getByText('你而家似乎唔喺香港').waitFor();
    await choose(page, '起點', '第一城', '第一城站');
    await toTimesSquare(page); // Hong Kong time, whatever the phone says
  },
  async 'keeps planning from the timetable when every live feed is down'(b, base) {
    const { page } = await open(b, base, {}, { down: true });
    await toTimesSquare(page);
    await page.getByText('暫時攞唔到').waitFor();
    assert.equal(await page.locator('.source.live').count(), 0);
    assert.ok((await cards(page).count()) >= 1);
  },
  async 'finds places while the route data is still on its way, and nothing jumps when journeys arrive'(b, base) {
    const { page, context } = await open(b, 'about:blank', {}, { lag: 300 });
    let arrive = () => {};
    const held = new Promise<void>((go) => { arrive = go; });
    await context.route(/network\.json/, async (r: any) => { await held; await r.continue(); });
    await page.goto(base);
    await page.evaluate(() => { (window as any).jumps = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).jumps += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
    await choose(page, '目的地', '時代廣場', '時代廣場');
    await page.getByText('載入緊路線資料').waitFor();
    await pause(600);
    arrive();
    await page.getByText('14:00 更新').waitFor();
    await pause(300);
    const jumps = await page.evaluate(() => (window as any).jumps);
    assert.ok(jumps < 0.1, `layout shift of ${jumps.toFixed(3)}`);
  },
  async 'fills in stations once the route data is there, if nothing else was found'(b, base) {
    const { page, context } = await open(b, 'about:blank');
    let arrive = () => {};
    const held = new Promise<void>((go) => { arrive = go; });
    await context.route(/network\.json/, async (r: any) => { await held; await r.continue(); });
    await context.route(/www\.map\.gov\.hk/, (r: any) => r.abort());
    await page.goto(base);
    await page.getByLabel('目的地', { exact: true }).fill('中環');
    await page.clock.runFor(400);
    await page.getByText('而家連唔到地方搜尋').waitFor();
    assert.equal(await page.locator('.place').count(), 0);
    arrive();
    await page.locator('.place', { hasText: '中環站' }).first().waitFor();
  },
  async 'offers a retry when the route data cannot load'(b, base) {
    const { page, context } = await open(b, 'about:blank');
    let broken = true;
    await context.route(/network\.json/, (r: any) => (broken ? r.abort() : r.continue()));
    await context.addInitScript(() => localStorage.setItem('places', JSON.stringify({ home: { name: '時代廣場', detail: '', kind: 'place', lat: 22.2782, lng: 114.182 }, work: null, recent: [] })));
    await page.goto(base);
    await page.getByText('載入唔到路線資料').waitFor();
    assert.match(await page.locator('.tile', { hasText: '屋企' }).innerText(), /暫時計唔到/, 'nothing is being worked out');
    await page.getByLabel('目的地', { exact: true }).fill('中環');
    await page.getByText('載入唔到路線資料').waitFor(); // still explained while searching
    broken = false;
    await page.getByRole('button', { name: '再試' }).click();
    await toTimesSquare(page);
  },
  async 'opens without a connection after a single visit'(b, base) {
    const { page, context } = await open(b, base, { serviceWorkers: 'allow' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await toTimesSquare(page);
    await cards(page).first().click();
    await pause(1500); // the map comes in
    await context.setOffline(true);
    await context.unrouteAll();
    await page.goBack();
    await page.goBack();
    await page.reload();
    await page.locator('.group .place', { hasText: '時代廣場' }).click();
    await page.getByText('暫時攞唔到').waitFor({ timeout: 8000 });
    assert.ok((await cards(page).count()) >= 1);
    await cards(page).first().click();
    await pause(1500);
    assert.equal(await page.getByText('有部分地圖載入唔到').count(), 0, 'the map around here is still there');
    await page.goBack();
    await page.getByLabel('目的地', { exact: true }).fill('時代廣場');
    await page.clock.runFor(400);
    await page.getByText('暫時只可以搵車站名').waitFor({ timeout: 8000 });
  },
  async 'fits a 320-pixel phone in dark mode'(b, base) {
    const { page } = await open(b, base, { viewport: { width: 320, height: 640 }, colorScheme: 'dark' });
    await toTimesSquare(page);
    assert.deepEqual(await sticksOut(page, 320), []);
    await page.screenshot({ path: `${SHOTS}/7-dark-320.png`, fullPage: true });
    assert.deepEqual(await hardToUse(page), []);
    await cards(page).nth(1).click();
    assert.deepEqual(await sticksOut(page, 320), []);
    await page.screenshot({ path: `${SHOTS}/8-dark-journey.png`, fullPage: true });
    assert.deepEqual(await hardToUse(page), []);
  },
  async 'stays readable with text at twice the size'(b, base) {
    const { page } = await open(b, base);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    assert.deepEqual(await sticksOut(page, 390), []);
    await toTimesSquare(page);
    assert.deepEqual(await sticksOut(page, 390), []);
    await page.screenshot({ path: `${SHOTS}/10-large-text.png` });
    await cards(page).first().click();
    assert.deepEqual(await sticksOut(page, 390), []);
    await pause(700);
    assert.deepEqual(await covered(page), []);
    await page.screenshot({ path: `${SHOTS}/11-large-text-journey.png` });
  },
  async 'uses the whole width on its side and on a tablet'(b, base) {
    for (const [name, viewport] of [['12-landscape', { width: 844, height: 390 }], ['13-tablet', { width: 810, height: 1080 }]] as const) {
      const { page, context } = await open(b, base, { viewport });
      await toTimesSquare(page);
      const header = await page.evaluate(() => { const r = document.querySelector('header')!.getBoundingClientRect(); return [r.left, r.right]; });
      assert.deepEqual(header, [0, viewport.width], `${name}: the green panel reaches both edges`);
      const [left, right] = await page.evaluate(() => { const r = document.querySelector('.card')!.getBoundingClientRect(); return [r.left, innerWidth - r.right]; });
      assert.ok(Math.abs(left - right) < 2 && left >= 16, `${name}: journeys sit in the middle`);
      await page.screenshot({ path: `${SHOTS}/${name}.png` });
      if (viewport.height < 480) {
        await page.evaluate(() => scrollTo(0, 400));
        assert.ok((await page.evaluate(() => document.querySelector('header')!.getBoundingClientRect().bottom)) <= 0, 'a short screen is not half covered by the header');
      }
      await cards(page).first().click();
      await pause(700);
      const [map, sheet] = await page.evaluate(() => ['.map', '.sheet'].map((q) => { const r = document.querySelector(q)!.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; }));
      if (viewport.height < 480) assert.ok(map.right === sheet.left && map.bottom === viewport.height && sheet.right === viewport.width, `${name}: the map beside what there is to read`);
      else assert.deepEqual([map.left, map.right], [0, viewport.width], `${name}: the map reaches both edges`);
      assert.deepEqual(await sticksOut(page, viewport.width), []);
      assert.deepEqual(await covered(page), []);
      await page.screenshot({ path: `${SHOTS}/${name}-journey.png` });
      await context.close();
    }
  },
};

// In a folder of its own, as GitHub Pages serves it.
const server = await preview({ base: '/hk-transit/', preview: { port: 4179, strictPort: false }, logLevel: 'silent' });
const base = server.resolvedUrls!.local[0];
const browser = await chromium.launch();
let failures = 0;
const only = process.argv.slice(2); // words from the names of the tests to run; all of them by default
const queue = Object.entries(tests).filter(([name]) => !only.length || only.some((word) => name.includes(word)));
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, run] = next;
    try {
      await Promise.race([run(browser, base), new Promise((_, no) => setTimeout(() => no(new Error('timed out after 45 s')), 45_000))]);
      console.log(`ok   ${name}`);
    } catch (e) {
      failures++;
      console.log(`FAIL ${name}\n     ${(e as Error).message.split('\n').slice(0, 6).join('\n     ')}`);
    }
  }
}));
await browser.close();
await server.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
