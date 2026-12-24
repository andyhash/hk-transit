import { distance } from '../core/geo.ts';
import type { LatLng, Network } from '../core/types.ts';
import type { Place } from '../search/places.ts';
import { breakdown } from './breakdown.ts';
import { until } from './format.ts';
import { OWN } from './Header.tsx';
import { Add, Edit, Home, Next, Wait, Walk, Work } from './icons.tsx';
import { Arrive, Badge, SourceTag } from './Parts.tsx';
import { same, type Own, type Saved } from './saved.ts';
import { current, type Glances } from './useGlances.ts';

/** Metres from home or work at which there is no need to travel there. */
const HERE = 150;

interface Props {
  saved: Saved;
  glances: Glances;
  net: Network | null;
  /** the route data would not load */
  failed: boolean;
  /** where trips start; null while that is not known */
  origin: LatLng | null;
  locating: boolean;
  now: number;
  onGo: (place: Place, own?: Own) => void;
  onSet: (own: Own) => void;
  onClear: () => void;
}

export function HomeScreen({ saved, glances, net, failed, origin, locating, now, onGo, onSet, onClear }: Props) {
  const recent = saved.recent.filter((p) => ![saved.home, saved.work].some((own) => own && same(own, p)));
  return (
    <>
      <div class="tiles">
        {(['home', 'work'] as const).map((own) => {
          const place = saved[own];
          const name = <span class="name">{own === 'home' ? <Home /> : <Work />}{OWN[own]}</span>;
          if (!place) return <button key={own} type="button" class="tile unset" onClick={() => onSet(own)}>{name}<span class="add"><Add />設定{OWN[own]}</span></button>;
          return (
            <div key={own} class="tile">
              <button type="button" class="open" onClick={() => onGo(place, own)}>{name}<Glance place={place} seen={origin && current(glances[own], place, origin, now)} net={net} failed={failed} origin={origin} locating={locating} now={now} /></button>
              <button type="button" class="change" onClick={() => onSet(own)} aria-label={`更改${OWN[own]}`}><Edit /></button>
            </div>
          );
        })}
      </div>
      {recent.length > 0 ? (
        <section>
          <div class="heading"><h2>最近去過</h2><button type="button" class="plain" onClick={onClear}>清除</button></div>
          <ul class="group">
            {recent.map((p) => (
              <li key={`${p.name}${p.lat}`}><button type="button" class="place" onClick={() => onGo(p)}><Wait /><span><b>{p.name}</b>{p.detail && <small>{p.detail}</small>}</span><Next /></button></li>
            ))}
          </ul>
        </section>
      ) : <p class="intro">輸入目的地，就會用全港巴士、小巴、港鐵、輕鐵、電車同渡輪嘅到站時間，搵出邊個方法最早到。</p>}
    </>
  );
}

interface GlanceProps { place: Place; seen: ReturnType<typeof current>; net: Network | null; failed: boolean; origin: LatLng | null; locating: boolean; now: number }

/** The earliest way home or to work, in two lines whatever there is to say. */
function Glance({ place, seen, net, failed, origin, locating, now }: GlanceProps) {
  const lines = (first: preact.ComponentChildren, second: preact.ComponentChildren) => <><span class="when">{first}</span><span class="first">{second}</span></>;
  if (!origin && !locating) return lines(<span class="said">{place.name}</span>, '未知你喺邊');
  if (origin && distance(origin, place) < HERE) return lines(<span class="said">就喺附近</span>, place.name);
  if (failed || (seen && !seen.results)) return lines(<span class="said">暫時計唔到</span>, '請檢查網絡');
  if (!seen?.results || !net) return lines(<span class="arrive blank"><b>--:--</b></span>, '計緊…');
  const best = seen.results.options[0];
  if (!best) return lines(<span class="said">而家冇車</span>, place.name);
  const leg = best.legs[0];
  return lines(
    <Arrive t={best.arriveAt} now={now} />,
    leg ? <><Badge p={net.patterns[leg.pattern]} /><span class="in">{until(leg.boardAt, now)}<SourceTag source={leg.source} bare /></span></> : <><Walk />行 {breakdown(best, net, now).total} 分鐘</>,
  );
}
