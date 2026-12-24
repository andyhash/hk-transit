"""Makes public/map/: the streets, buildings, parks and water of Hong Kong, one file for each square kilometre.

The page draws its map from these and finds the way on foot over the same streets, so nobody else learns where
the person is. Streets change slowly, so this is run by hand now and then, not in the daily build:

    pip install pyarrow requests shapely numpy
    python scripts/map-tiles.py 2026-12-16.0      # an Overture Maps release

A file called 40_31.json covers the square 40 km east and 31 km north of the corner at WEST, SOUTH. Inside it:

    names    street names
    ways     {kind: lines}. The first letter of a kind says how to draw it, the second who may walk there:
             h highway, m main road, s street, v service road, w pedestrian street, f path, i path indoors or underground,
             u steps, c cycle track, t road in a tunnel, r railway, l light rail or tram;  p private, x closed to walkers
    green, sand, water, pier, homes    outlines (homes are buildings)
    labels   [east, north, square metres, name]

Lines and outlines are strings of numbers: see `pack`. Read by src/map/tile.ts.
Source: Overture Maps. Data (c) OpenStreetMap contributors, under the ODbL.
"""
import collections, itertools, json, math, os, re, sys

import numpy as np
import shapely
from shapely.geometry import MultiLineString, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import substring

from lib.overture import BORDER, EAST, LAT_M, LNG_M, NORTH, SOUTH, WEST, hong_kong

UNIT = 0.5  # metres: everything is rounded to this
SIDE = 2000  # units along the side of a square
SEAM = 4  # units that outlines reach past their square, so that no gap shows between two
OUT = 'public/map'

DRAWN_AS = {'motorway': 'h', 'trunk': 'h', 'primary': 'm', 'secondary': 'm', 'tertiary': 'm', 'residential': 's', 'unclassified': 's', 'living_street': 's',
            'service': 'v', 'pedestrian': 'w', 'footway': 'f', 'path': 'f', 'track': 'f', 'bridleway': 'f', 'steps': 'u', 'cycleway': 'c'}
FOR_CARS = {'h', 'm', 's', 'v'}
GONE = {'is_under_construction', 'is_abandoned', 'is_disused'}
GREEN = {('land', k) for k in ('forest', 'grass', 'shrub', 'wetland')} | {('land_use', k) for k in ('park', 'horticulture', 'golf', 'managed', 'recreation', 'cemetery', 'agriculture')}

DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
CHINESE = re.compile('[\u3400-\u9fff]')
# Parts of a place rather than the place: no help in finding the way.
PART = re.compile(r'^(?:第?[\d一二三四五六七八九十A-Za-z]+\s*(?:座|期|號|樓|翼|段|區)|.{0,2}(?:變電站|電錶房|垃圾站|垃圾收集站|泵房|停車場|公廁|洗手間|行人天橋|行人隧道|地盤))$')


def pack(numbers):
    """Whole numbers as text, six bits a letter: five of the number, lowest first, and one to say that more follow."""
    out = []
    for n in numbers:
        while n > 31:
            out.append(DIGITS[32 | n & 31])
            n >>= 5
        out.append(DIGITS[n])
    return ''.join(out)


signed = lambda n: n * 2 if n >= 0 else -n * 2 - 1


def route(points, at):
    """Steps from one point to the next, starting from `at`."""
    out = []
    for p in points:
        out += (signed(p[0] - at[0]), signed(p[1] - at[1]))
        at = p
    return out


def chinese(names):
    """The Chinese name of something, or whatever name it has."""
    if not names: return None
    common = dict(names['common'] or [])
    for language in ('zh-Hant', 'yue-Hant', 'zh', 'yue'):
        if CHINESE.search(common.get(language, '')): return common[language].strip()
    name = (names['primary'] or '').strip()
    if not CHINESE.search(name): return name or None
    return re.sub(r"\s+[(（]?[A-Za-z][A-Za-z0-9\s.,'’&/()#–-]*$", '', name).strip()


in_hk = Polygon([*BORDER, (EAST, SOUTH), (WEST, SOUTH)])
shapely.prepare(in_hk)
units = lambda xy: (xy - [WEST, SOUTH]) * [LNG_M / UNIT, LAT_M / UNIT]
shapes = lambda table: shapely.from_wkb(np.array(table.column('geometry').to_pylist(), dtype=object))
column = lambda table, name: table.column(name).to_pylist()


def on_foot(rules):
    """'' for anyone, 'p' for residents and the like, 'x' for nobody."""
    verdict = ''
    for rule in rules or []:
        when = {k: v for k, v in (rule['when'] or {}).items() if v}
        modes = when.get('mode') or []
        if 'foot' in modes and rule['access_type'] != 'denied': return ''
        if 'foot' in modes or (rule['access_type'] == 'denied' and not when): verdict = 'x'
        elif not modes and 'as_private' in (when.get('recognized') or []) and not verdict: verdict = 'p'
    return verdict


def parts(line, flags, wanted):
    """A line cut where one of the wanted flags starts or stops, as (piece, whether the flag holds there)."""
    spans = [x.get('between') or [0, 1] for x in flags or [] if wanted & {*x['values']}]
    if not spans: return [(line, False)]
    cuts = sorted({0, 1, *(c for s in spans for c in s)})
    return [(substring(line, a, b, normalized=True), any(s[0] <= (a + b) / 2 <= s[1] for s in spans)) for a, b in zip(cuts, cuts[1:]) if b - a > 1e-6]


def ways(release):
    """(kind, name, line) for everything that people walk, drive or ride trains on, in units."""
    table = hong_kong(release, 'transportation/segment', ['geometry', 'subtype', 'class', 'subclass', 'names', 'rail_flags', 'road_flags', 'access_restrictions'])
    lines = shapes(table)
    ends = shapely.contains_xy(in_hk, *shapely.get_coordinates(shapely.get_point(lines, 0)).T) | shapely.contains_xy(in_hk, *shapely.get_coordinates(shapely.get_point(lines, -1)).T)
    lines = shapely.transform(lines, units)
    for keep, line, subtype, cls, sub, names, rail, road, rules in zip(ends, lines, *(column(table, c) for c in ('subtype', 'class', 'subclass', 'names', 'rail_flags', 'road_flags', 'access_restrictions'))):
        if not keep or subtype not in ('road', 'rail') or sub == 'parking_aisle': continue
        flags = rail if subtype == 'rail' else road
        if any(GONE & {*x['values']} for x in flags or []): continue
        if subtype == 'rail':
            for piece, under in parts(line, flags, {'is_tunnel'}):
                if not under: yield ('l' if cls in ('light_rail', 'tram') else 'r'), None, piece
        elif cls in DRAWN_AS:
            style, foot, name = DRAWN_AS[cls], on_foot(rules), chinese(names)
            for piece, under in parts(line, flags, {'is_tunnel', 'is_indoor'}):
                if style == 'h': yield ('t' if under else 'h') + 'x', name, piece
                elif under and style in FOR_CARS: yield 't' + (foot or 'p' if style == 'v' else 'x'), name, piece
                else: yield ('i' if under and style in ('f', 'u') else style) + foot, name, piece


def thinned(lines):
    """Rounds lines and drops points that make no difference, but never one where lines meet."""
    xy, which = shapely.get_coordinates(lines, return_index=True)
    xy = np.rint(xy).astype(np.int64)
    fresh = np.r_[True, (which[1:] != which[:-1]) | (xy[1:] != xy[:-1]).any(axis=1)]
    xy, which = xy[fresh], which[fresh]
    _, place, count = np.unique(xy[:, 0] << 32 | xy[:, 1], return_inverse=True, return_counts=True)
    first = np.r_[True, which[1:] != which[:-1]]
    last = np.r_[first[1:], True]
    fixed = first | last | (count[place] > 1)
    for part in np.split(np.arange(len(xy)), np.flatnonzero(first)[1:]):
        points, stops = xy[part], np.flatnonzero(fixed[part])
        out = [points[0]]
        for a, b in zip(stops, stops[1:]):
            out += [*shapely.get_coordinates(shapely.simplify(shapely.linestrings(points[a:b + 1]), 1.4, preserve_topology=False))[1:]] if b - a > 1 else [points[b]]
        yield which[part[0]], [(int(x), int(y)) for x, y in out]


def by_square(points):
    """Cuts a line at the edges of the squares. Both sides keep the point where it crosses, so the two halves still meet."""
    square = lambda a, b: ((a[0] + b[0]) // 2 // SIDE, (a[1] + b[1]) // 2 // SIDE)
    run, home = [points[0]], None
    for a, b in zip(points, points[1:]):
        cuts = [(0.0, a), (1.0, b)]
        for axis in (0, 1):
            low, high = sorted((a[axis], b[axis]))
            for k in range(low // SIDE + 1, -(-high // SIDE)):
                t = (k * SIDE - a[axis]) / (b[axis] - a[axis])
                p = [round(a[0] + (b[0] - a[0]) * t), round(a[1] + (b[1] - a[1]) * t)]
                p[axis] = k * SIDE
                cuts.append((t, tuple(p)))
        cuts.sort()
        for (_, p), (_, q) in zip(cuts, cuts[1:]):
            if p == q: continue
            here = square(p, q)
            if home not in (None, here):
                yield home, run
                run = [p]
            home = here
            run.append(q)
    if home: yield home, run


def outlines(polygons, slack, least):
    """Lays shapes out by square, joined where they touch: {square: text}."""
    found = collections.defaultdict(list)
    for shape in polygons:
        west, south, east, north = shape.bounds
        for x in range(math.floor((west - SEAM) / SIDE), math.floor((east + SEAM) / SIDE) + 1):
            for y in range(math.floor((south - SEAM) / SIDE), math.floor((north + SEAM) / SIDE) + 1):
                piece = shapely.clip_by_rect(shape, x * SIDE - SEAM, y * SIDE - SEAM, (x + 1) * SIDE + SEAM, (y + 1) * SIDE + SEAM)
                if not piece.is_empty: found[x, y].append(piece if piece.is_valid else piece.buffer(0))
    return {square: text for square, pieces in found.items() if (text := rings(square, [shapely.unary_union(pieces).simplify(slack)], least))}


def rings(square, shapes, least):
    at, out = (square[0] * SIDE, square[1] * SIDE), []
    for shape in shapes:
        for polygon in shapely.get_parts(shape):
            if polygon.geom_type != 'Polygon' or polygon.area < least: continue
            polygon = orient(polygon)
            for ring in (polygon.exterior, *polygon.interiors):
                points = [p for p, _ in itertools.groupby((round(x), round(y)) for x, y in ring.coords)][:-1]
                if len(points) < 3: continue
                out += (len(points), *route(points, at))
                at = points[-1]
    return pack(out)


def main(release):
    squares = collections.defaultdict(dict)

    kinds, names, lines = zip(*ways(release))
    laid = collections.defaultdict(lambda: collections.defaultdict(list))
    for i, points in thinned(np.array(lines, dtype=object)):
        for square, run in by_square(points): laid[square][kinds[i], names[i]].append(run)
    for square, groups in laid.items():
        listed, text = [], collections.defaultdict(list)
        ends = collections.defaultdict(lambda: (square[0] * SIDE, square[1] * SIDE))
        for (kind, name), runs in sorted(groups.items(), key=lambda g: (g[0][0], g[0][1] or '')):
            if name and name not in listed: listed.append(name)
            joined = shapely.get_parts(shapely.line_merge(MultiLineString(runs))) if len(runs) > 1 else [shapely.linestrings(runs[0])]
            for line in joined:
                points = [(int(x), int(y)) for x, y in line.coords]
                text[kind] += (listed.index(name) + 1 if name else 0, len(points), *route(points, ends[kind]))
                ends[kind] = points[-1]
        squares[square].update(names=listed, ways={k: pack(v) for k, v in text.items()})
    land_squares = {*squares}

    outside = lambda table: shapely.transform(shapes(table), units)
    border = shapely.transform(in_hk, units)
    shapely.prepare(border)
    layers = {'green': [], 'sand': [], 'water': [], 'pier': []}
    labels = []
    for kind in ('land', 'land_use', 'water', 'infrastructure', 'building'):
        table = hong_kong(release, 'buildings/building' if kind == 'building' else f'base/{kind}', ['geometry', 'subtype', 'class', 'names'])
        shaped = shapely.make_valid(outside(table))
        subtypes, classes, called = (column(table, c) for c in ('subtype', 'class', 'names'))
        flat = np.isin(shapely.get_type_id(shaped), (3, 6))
        middle = shapely.point_on_surface(shaped)
        here = shapely.contains(border, middle)
        area = shapely.area(shaped) * UNIT * UNIT
        if kind == 'building':
            homes = collections.defaultdict(list)
            for shape, m in zip(shapely.simplify(shaped, 1.6)[flat & here & (area > 12)], middle[flat & here & (area > 12)]): homes[int(m.x // SIDE), int(m.y // SIDE)].append(shape)
            for square, found in homes.items(): squares[square]['homes'] = rings(square, found, 40)
        else:
            for shape, sub, cls in zip(shaped[flat], np.array(subtypes, dtype=object)[flat], np.array(classes, dtype=object)[flat]):
                if kind == 'water': layers['water'].append(shape)
                elif cls == 'pier': layers['pier'].append(shape)
                elif sub == 'sand': layers['sand'].append(shape)
                elif (kind, sub) in GREEN: layers['green'].append(shape)
        for i in np.flatnonzero(flat & here):
            if not called[i] or (kind, subtypes[i]) not in LABELLED: continue
            name = chinese(called[i])
            if CHINESE.search(name) and len(name) <= 14 and not PART.search(name): labels.append((area[i], name, middle[i].x, middle[i].y))
        print(f'{kind}: {len(shaped)} shapes', flush=True)

    # What sticks out of the water is kept; what lies beyond the border is not.
    inside = lambda found: [s for s in (shapely.intersection(p, border) for p in found if shapely.intersects(border, p)) if not s.is_empty]
    for name, slack, least in (('green', 4, 200), ('sand', 3, 200), ('pier', 1.6, 40), ('water', 3, 200)):
        found = outlines(layers[name] if name == 'water' else inside(layers[name]), slack, least)
        for square, text in found.items(): squares[square][name] = text

    placed = collections.defaultdict(list)
    for size, name, x, y in sorted(labels, reverse=True):
        if any(math.hypot(x - a, y - b) < 300 / UNIT for a, b in placed[name]): continue  # an estate and a building in it, say
        placed[name].append((x, y))
        square = (int(x // SIDE), int(y // SIDE))
        squares[square].setdefault('labels', []).append([round(x - square[0] * SIDE), round(y - square[1] * SIDE), round(size), name])

    # The sea next to the streets is needed too. Further out nobody walks.
    wanted = {(x + dx, y + dy) for x, y in land_squares for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
    os.makedirs(OUT, exist_ok=True)
    for old in os.listdir(OUT): os.remove(f'{OUT}/{old}')
    sizes = []
    for x, y in wanted:
        body = json.dumps(squares.get((x, y), {}), ensure_ascii=False, separators=(',', ':'))
        with open(f'{OUT}/{x}_{y}.json', 'w') as out: out.write(body)
        sizes.append(len(body.encode()))
    print(f'{len(sizes)} squares, {sum(sizes) / 1e6:.1f} MB, the largest {max(sizes) / 1e3:.0f} kB')


LABELLED = {('land_use', k) for k in ('residential', 'park', 'education', 'medical', 'recreation', 'cemetery', 'horticulture')} | {('land_use', 'developed')} | {
    ('building', k) for k in ('residential', 'commercial', 'civic', 'education', 'medical', 'religious', 'transportation', 'entertainment', 'industrial', None)}

main(sys.argv[1])
