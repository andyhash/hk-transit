import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { notOn, start, stopOf, type Following } from '../core/follow.ts';
import { fasterThan, type Option } from '../core/retime.ts';
import type { LatLng } from '../core/types.ts';
import type { Place } from '../search/places.ts';
import { Detail } from './Detail.tsx';
import { clock, COMPANY, leadTag } from './format.ts';
import { Header, OWN, type Field } from './Header.tsx';
import { HomeScreen } from './HomeScreen.tsx';
import { oneAtATime } from './oneAtATime.ts';
import { Lead, Row } from './OptionCard.tsx';
import { Disruptions } from './Parts.tsx';
import { keepAs, load, store, visited, type Own, type Saved } from './saved.ts';
import { SearchList } from './SearchList.tsx';
import { current, useGlances, type Results } from './useGlances.ts';
import { seconds, useLocation, useMoved, type Located } from './useLocation.ts';
import { useNetwork } from './useNetwork.ts';
import { useReady, useStreet } from './useWay.ts';

const REFRESH_MS = 30_000;
/** Metres from the last search before a new position is worth another. */
const MOVED = 100;
const NEWS = 120; // seconds
/** Live times usually follow within this many milliseconds. Showing the timetable only after that spares people a list that changes as they reach for it. */
const HOLD_BACK_MS = 1500;
const OLD_DATA = 14 * 86400;

/** Somewhere to go. own: chosen as home or work, and called that. */
type Goal = Place & { own?: Own };
/** What lies on top of the first screen, as the phone's back button sees it. */
type Layer = 'results' | 'edit' | 'trip';
const layer = (): Layer | undefined => history.state?.layer;
const push = (l: Layer) => history.pushState({ layer: l }, '');

export function App() {
  const [network, retryNetwork] = useNetwork();
  const [startPlace, setStartPlace] = useState<Place | null>(null); // null = follow the phone
  const { located, retry: retryLocation, renew } = useLocation(startPlace === null);
  const [saved, setSaved] = useState(load);
  const [dest, setDest] = useState<Goal | null>(null);
  const [editing, setEditing] = useState<Field | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [trip, setTrip] = useState<Following | null>(null); // the journey on screen
  const [lost, setLost] = useState(false); // the last refresh found no way to make that journey any more
  // How far behind the best that journey already was when opened: only news is worth interrupting for.
  const [knownGap, setKnownGap] = useState(0);
  const [now, setNow] = useState(seconds);

  // Refreshes start from timers and outside React's cycle, so they read the newest values here.
  const following = useRef<Following | null>(null);
  const follow = (f: Following | null) => { following.current = f; setTrip(f); setLost(false); };
  const origin: LatLng | null = startPlace ?? (located.status === 'ok' ? located.point : null);
  const latest = useRef(origin);
  latest.current = origin;
  const lastKnown = useRef(origin);
  if (origin) lastKnown.current = origin;

  const planner = network.status === 'ready' ? network.planner : null;
  const refresh = useRef<() => void>(() => {});
  const planned = useRef<{ from: LatLng; at: number } | null>(null);
  const placed = origin !== null;

  const street = useStreet(startPlace ? null : origin);
  const glances = useGlances(planner, origin, saved, !dest, startPlace ? null : renew);
  const seed = useRef<Results | null>(null); // what the first screen already found out about where to go

  // One trip: a destination and a way of starting. Plan it at once, then keep it fresh while the page is visible.
  useEffect(() => {
    if (!planner || !dest || !placed) return;
    const known = seed.current;
    seed.current = null;
    let over = false;
    let live = known?.live ?? false;
    const early = (r: Results) => setTimeout(() => { if (!over && !live) setResults(r); }, HOLD_BACK_MS);
    setResults(live ? known : null);
    if (known && !live) early(known);
    setFailed(false);
    const plan = oneAtATime(async () => {
      const from = latest.current;
      if (over || !from) return;
      const at = seconds();
      const mine = following.current;
      planned.current = { from, at };
      setBusy(true);
      setNow(at);
      try {
        const { followed, ...found } = await planner.plan(from, dest, at, {
          onEarly: (options) => { if (!live && options.length) early({ options, feedsDown: [], notices: [], at, live: false }); },
          follow: mine ?? undefined,
          here: startPlace ? undefined : from,
        });
        if (over) return;
        live = true;
        setResults({ ...found, at, live: true });
        setFailed(false);
        setNow(seconds());
        const current = following.current;
        if (current && current === mine) {
          if (followed) follow(followed);
          else setLost(true);
        } else if (current && !current.boarded && !current.missed) {
          // Opened while this was running: show its newest times now, and follow it properly in the run that comes next.
          const same = found.options.find((o) => o.key === current.option.key);
          if (same) follow(start(same));
        }
      } catch {
        if (!over) setFailed(true);
      } finally {
        if (!over) setBusy(false);
      }
    });
    refresh.current = plan;
    plan();
    let timer = setInterval(plan, REFRESH_MS);
    const onVisible = async () => {
      clearInterval(timer);
      if (document.hidden) return;
      timer = setInterval(plan, REFRESH_MS);
      // The phone may have travelled a long way in a pocket: find out where to before drawing conclusions.
      if (!startPlace) latest.current = (await renew()) ?? latest.current;
      plan();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      over = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      refresh.current = () => {};
      planned.current = null;
      setBusy(false);
    };
  }, [planner, dest, startPlace, placed]);

  useMoved(origin, planned, refresh, MOVED);

  useEffect(() => {
    const tick = () => setNow(seconds());
    const timer = setInterval(tick, 10_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  // The phone's back button closes a search or a journey, then goes back to the first screen, instead of leaving the page.
  const back = () => history.back();
  const lastDest = useRef<Goal | null>(null);
  useEffect(() => {
    history.scrollRestoration = 'manual';
    history.replaceState(null, '');
    const onPop = () => {
      setEditing(null);
      follow(null);
      if (!layer()) setDest(null);
      else if (layer() === 'results') setDest((d) => d ?? lastDest.current); // the forward button
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const screen = trip ? 'trip' : editing ?? (dest ? 'results' : 'home');
  useLayoutEffect(() => scrollTo(0, 0), [screen]);

  const keep = (next: Saved) => { setSaved(next); store(next); };
  const goTo = (place: Place, own?: Own) => {
    const seen = own && origin && current(glances[own], place, origin, seconds());
    seed.current = (seen && seen.results) || null;
    lastDest.current = { ...place, own };
    setDest(lastDest.current);
    if (!own) keep(visited(saved, place));
    if (!editing) push('results');
    else if (dest) back();
    else { history.replaceState({ layer: 'results' }, ''); setEditing(null); }
  };

  // Tapping a tile puts the cursor in the box for destinations, on behalf of the place to be set.
  const box = useRef<HTMLInputElement>(null);
  const meant = useRef<Own | null>(null);
  const edit = (tapped: Field) => {
    const f = meant.current ?? tapped;
    meant.current = null;
    if (editing === f) return;
    if (!editing) push('edit');
    setEditing(f);
    setQuery('');
  };
  const set = (own: Own) => { meant.current = own; box.current!.focus(); };
  const pick = (place: Place | null) => {
    if (editing === 'home' || editing === 'work') keep(keepAs(saved, editing, place));
    else if (editing === 'dest') return goTo(place!, (['home', 'work'] as const).find((own) => saved[own] === place));
    else setStartPlace(place);
    back();
  };
  const useHere = () => {
    if (editing === 'origin') { if (located.status !== 'ok') retryLocation(); pick(null); }
    else if (located.status === 'ok') pick({ name: street ? `${street}附近` : '現在位置附近', detail: '', kind: 'place', ...located.point });
  };

  const net = network.status === 'ready' ? network.net : null;
  const first = results?.live ? results.options[0]?.legs[0] : undefined;
  useReady(origin, net && first ? stopOf(net, first, 'from') : null);
  const destName = dest && (dest.own ? OWN[dest.own] : dest.name);
  const gapFor = (o: Option) => (results ? fasterThan(o, results.options)?.seconds ?? 0 : 0);
  const choose = (o: Option) => { setKnownGap(gapFor(o)); follow(start(o)); refresh.current(); };

  if (trip && net && dest) {
    // Someone on board is not going to swap vehicles in mid-road.
    const faster = results && !trip.boarded ? fasterThan(trip.option, results.options) : null;
    return (
      <Detail
        trip={trip} net={net} now={now} lost={lost} notices={results?.notices ?? []}
        start={startPlace ?? { ...lastKnown.current!, name: '現在位置', accuracy: located.status === 'ok' ? located.accuracy : 0 }} dest={{ ...dest, name: destName! }}
        faster={faster && faster.seconds >= knownGap + NEWS ? faster : null}
        onSwitch={(o) => { choose(o); scrollTo(0, 0); }} onBack={back}
        onMissed={() => { follow(notOn(trip)); refresh.current(); }}
      />
    );
  }

  const own = editing === 'home' || editing === 'work' ? editing : null;
  return (
    <>
      <Header
        editing={editing} query={query} origin={startPlace?.name ?? (origin || located.status === 'locating' ? '現在位置' : '由邊度出發？')} street={startPlace ? null : street} dest={destName} busy={busy} destInput={box}
        onEdit={edit} onInput={setQuery} onCancel={back} onHome={back} onRefresh={() => refresh.current()}
      />
      {network.status === 'failed' && <Problem text="載入唔到路線資料，請檢查網絡。" action="再試" onAction={retryNetwork} />}
      {editing ? (
        <SearchList
          key={editing} query={query} net={net} saved={saved} onPick={pick}
          onUseLocation={editing === 'origin' || (own && located.status === 'ok') ? useHere : undefined}
          onRemove={own && saved[own] ? () => pick(null) : undefined}
        />
      ) : (
        <main class={dest ? 'results' : 'home'}>
          {!startPlace && <LocationProblem located={located} onRetry={retryLocation} onEnter={() => document.querySelector<HTMLInputElement>('.origin input')!.focus()} />}
          {!dest && <HomeScreen saved={saved} glances={glances} net={net} failed={network.status === 'failed'} origin={origin} locating={!startPlace && located.status === 'locating'} now={now} onGo={goTo} onSet={set} onClear={() => keep({ ...saved, recent: [] })} />}
          {dest && !results && !failed && (origin || located.status === 'locating') && network.status !== 'failed' && (
            <p class="loading" role="status">{!origin ? '搵緊你嘅位置…' : !net ? '載入緊路線資料…' : '計緊路線…'}</p>
          )}
          {dest && failed && <Problem text="計唔到路線，請檢查網絡。" action="再試" onAction={() => refresh.current()} />}
          {dest && results && net && origin && (
            <>
              <h1 class="visually-hidden">去{destName}嘅方案</h1>
              <p class={`updated${results.live ? ' live' : ''}`} role="status">{results.live ? `${clock(results.at)} 更新` : '先睇班次表，等緊即時到站時間…'}</p>
              {results.feedsDown.length > 0 && <p class="hint warn">暫時攞唔到{results.feedsDown.map((op) => COMPANY[op]).join('、')}嘅即時數據，嗰啲時間以班次表估算。</p>}
              <Disruptions notices={results.notices} net={net} options={results.options} />
              {now - Date.parse(net.builtAt) / 1000 > OLD_DATA && <p class="hint warn">路線資料係 {net.builtAt.slice(0, 10)} 整理嘅，之後改咗嘅路線同班次未必反映到。</p>}
              {results.options.length === 0 ? (
                <p class="intro">搵唔到方案。附近可能冇車站，或者而家冇車行。</p>
              ) : (
                <ol class="options">
                  {results.options.map((o, i) => {
                    const open = () => { push('trip'); choose(o); };
                    return (
                      <li key={o.key}>
                        {i === 0 ? <Lead option={o} net={net} now={now} tag={leadTag(results.options)} destination={destName!} onOpen={open} /> : <Row option={o} net={net} now={now} best={results.options[0]} onOpen={open} />}
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
          {(!dest || results || failed) && <About built={net?.builtAt.slice(0, 10)} />}
        </main>
      )}
    </>
  );
}

const About = ({ built }: { built: string | undefined }) => (
  <footer>
    <details>
      <summary>位置同紀錄只留喺你部手機　<u>資料來源</u></summary>
      <p>你嘅位置只會喺你部手機入面計路線，唔會儲存；屋企、公司同最近去過嘅地方只記喺呢部手機。查到站時間時，營辦商會收到附近車站嘅編號；搜尋文字會送去地政總署；街道圖每格 1 公里，用到先由呢個網站下載。撳「帶我行」會開你部手機嘅地圖 app，並且話畀佢知要行去邊。</p>
      <p>行路、坐車同轉車時間係估算。資料來源：資料一線通、地政總署、<a href="https://github.com/hkbus/hk-bus-crawling">HK Bus Crawling@2021</a>、<a href="https://github.com/HK-Bus-ETA/hk-bus-time-between-stops">HK Bus Time Between Stops</a>、Overture Maps、<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>。{built && `路線資料 ${built}。`}</p>
    </details>
  </footer>
);

const Problem = ({ text, action, onAction }: { text: string; action: string; onAction: () => void }) => (
  <div class="notice" role="alert"><p>{text}</p><button type="button" class="action" onClick={onAction}>{action}</button></div>
);

function LocationProblem({ located, onRetry, onEnter }: { located: Located; onRetry: () => void; onEnter: () => void }) {
  if (located.status === 'locating') return null;
  if (located.status === 'ok' && located.lost) return <p class="hint warn">而家收唔到定位，用緊 {clock(located.at)} 嘅位置。</p>;
  if (located.status === 'ok') return located.accuracy > 500 ? <p class="hint warn">定位唔太準（誤差約 {Math.round(located.accuracy / 100) * 100} 米），可以自己輸入起點。</p> : null;
  const text = {
    denied: '未有權限讀取你嘅位置。可以喺瀏覽器設定開返，或者自己輸入起點。',
    outside: '你而家似乎唔喺香港。輸入起點一樣可以計路線。',
    failed: '暫時定唔到位。可以再試，或者自己輸入起點。',
  }[located.status];
  return (
    <div class="notice" role="alert">
      <p>{text}</p>
      <button type="button" class="action" onClick={onEnter}>輸入起點</button>
      {located.status !== 'outside' && <button type="button" class="action plain" onClick={onRetry}>再試定位</button>}
    </div>
  );
}
