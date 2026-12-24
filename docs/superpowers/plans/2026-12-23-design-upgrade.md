# Design Upgrade Implementation Plan

**Goal:** Turn the three approved pictures into the real page: an opening screen that already has the answer, five journeys on one screen, and a journey screen with a street map.

**Architecture:** Still a static page. A hand-run Python script turns Overture Maps into 1 km street tiles that ship with the page; the browser draws them on a canvas and finds the way on foot over the same streets. Saved places live in localStorage. The planner and its timing stay as they are.

**Spec:** `docs/superpowers/specs/2026-12-23-design-upgrade-design.md`, on top of `2026-12-22-hk-transit-planner-design.md`.

## Global constraints

- Nothing about the person leaves the phone: no map service, no account. The one exception is 「帶我行」, which hands the walk to the phone's own map app when pressed.
- Every journey shows walking, waiting and riding minutes, and they add up to the total. Every vehicle shows live or timetable, and the cost of missing it.
- Traditional Chinese copy, plain words. Touch targets of 44 px or more, contrast of 4.5:1 or more, 320 px wide, text at 200 %, dark mode, landscape, tablet, reduced motion, offline.
- © OpenStreetMap contributors always visible on the map.

## Review focus

1. No signal, or a tile that will not load: the journey stays readable, with a straight dotted line and the pins.
2. A start or stop with no street near it (hillside, pier, inside an estate): never a missing or absurd path.
3. Storage switched off or full (private browsing): the page works, only without memory.
4. A saved place that is where the person already is, or that has no service now.
5. Coming back after minutes away: no stale times shown as fresh on the opening screen.

## Tasks

### 1. Street tiles and station exits
- `scripts/map-tiles.py <release>` writes `public/map/{x}_{y}.json`; `scripts/station-exits.ts` writes `data/station-exits.json`; `scripts/build-data.ts` puts exits on MTR stops (`Stop.exits?: [label, lat, lng][]`).
- `src/map/tile.ts`: `toXY(LatLng): XY` and `toLatLng(XY)` in metres from the south-west corner of the map, `tilesIn(box): string[]`, `parseTile(id, json): Tile`.
- Tests: a hand-made tile decodes to the right lines, names and shapes; a real tile holds 羅素街; streets meet across a tile border.

### 2. The way on foot
- `src/map/ways.ts`: `wayOnFoot(tiles, from: XY[], to: XY[]): { line: XY[]; from: number; to: number } | null`; `streetAt(tiles, p: XY): string | null`.
- Tests: follows streets round a block; never uses a motorway or a road closed to walkers; prefers a footpath to a main road of like length; picks the nearest exit; crosses tile borders; null when nothing connects.

### 3. The map on screen
- `src/map/view.ts`: `fit(points, size, padding)`, `zoomAt`, `pan`. `src/map/draw.ts`: canvas drawing, light and dark. `src/map/store.ts`: `tiles(ids)`, remembered and retried after a failure. `src/ui/StreetMap.tsx`.
- Tests: `fit` keeps every point inside the padding and within the zoom limits; zooming keeps the point under the finger still.

### 4. Saved places
- `src/ui/saved.ts`: `load()`, `savePlace(kind, place | null)`, `addRecent(place)`, `clearRecents()`; keeps five recents, newest first.
- Tests: round trip; the same place is not listed twice; damaged or blocked storage gives an empty list and no exception.

### 5. What to say
- `src/ui/compare.ts`: how a journey differs from the first. `src/ui/step.ts`: what to do now, and the next walk to draw.
- Tests: each wording; order of reasons; each stage of a journey, on foot, waiting, riding, changing, last walk.

### 6. The screens
- `App.tsx` (state and history), `Header.tsx`, `Home.tsx`, `OptionCard.tsx` (first card and rows), `Detail.tsx`, `styles.css`, `sw.js` (tiles: stored copy first).
- Phone tests cover: tiles filled in on opening; setting, changing and removing 屋企; recents; five journeys on one iPhone screen; the map, its path and pins; map without signal; back button through every level.

### 7. Checks and delivery
- Compare with the pictures; 320 px dark, 200 % text, landscape, tablet, WebKit, slow network, offline; two real journeys with live data; README; zip built from a clean copy.
