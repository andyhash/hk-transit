import { useEffect, useState } from 'preact/hooks';
import type { Network } from '../core/types.ts';
import { searchLocal, searchPlaces, type Place } from '../search/places.ts';
import { OWN } from './Header.tsx';
import { Close, Home, Locate, Pin, Station, Wait, Work } from './icons.tsx';
import type { Saved } from './saved.ts';

interface Props {
  query: string;
  net: Network | null;
  saved: Saved;
  /** what choosing the present position does; left out where it makes no sense */
  onUseLocation?: () => void;
  onPick: (p: Place) => void;
  /** given for a place that is set already */
  onRemove?: () => void;
}

const PAUSE_MS = 250; // wait for a pause in typing before asking the server

export function SearchList({ query, net, saved, onUseLocation, onPick, onRemove }: Props) {
  const [found, setFound] = useState<{ q: string; places: Place[]; remoteOk: boolean } | null>(null);
  const q = query.trim();
  const done = found?.q === q;

  useEffect(() => {
    // What is on screen stays put when the route data arrives. An empty list can still be filled.
    if (!q || (done && (found.places.length > 0 || !net))) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const r = await searchPlaces(q, net);
      if (!stale) setFound({ q, ...r });
    }, PAUSE_MS);
    return () => { stale = true; clearTimeout(timer); };
  }, [q, net]);

  // Until the rest arrives show only stations: they stay on top, so nothing moves under a thumb.
  const places = !q ? [] : done ? found.places : net ? searchLocal(q, net).filter((p) => p.kind === 'station') : [];
  const row = (p: Place, icon: preact.ComponentChildren, name = p.name, detail = p.detail) => (
    <li key={`${name}${p.lat}${p.lng}`}><button type="button" class="place" onClick={() => onPick(p)}>{icon}<span><b>{name}</b>{detail && <small>{detail}</small>}</span></button></li>
  );
  return (
    <main class="search">
      <p class="visually-hidden" role="status">{q && done ? `搵到 ${places.length} 個地方` : ''}</p>
      <ul>
        {onUseLocation && <li><button type="button" class="place" onClick={onUseLocation}><Locate /><span><b>現在位置</b></span></button></li>}
        {!q && !onRemove && saved.home && row(saved.home, <Home />, OWN.home, saved.home.name)}
        {!q && !onRemove && saved.work && row(saved.work, <Work />, OWN.work, saved.work.name)}
        {!q && saved.recent.map((p) => row(p, <Wait />))}
        {places.map((p) => row(p, p.kind === 'place' ? <Pin /> : <Station />))}
        {!q && onRemove && <li><button type="button" class="place remove" onClick={onRemove}><Close /><span><b>移除呢個地方</b></span></button></li>}
      </ul>
      {q && !done && <p class="hint">搵緊地方…</p>}
      {q && done && !found.remoteOk && <p class="hint">而家連唔到地方搜尋，暫時只可以搵車站名。</p>}
      {q && done && found.remoteOk && places.length === 0 && <p class="hint">搵唔到「{q}」。試下打大廈名、街名或者附近嘅港鐵站。</p>}
      {!q && <p class="hint">打地方名、大廈名、街名或者車站名。</p>}
    </main>
  );
}
