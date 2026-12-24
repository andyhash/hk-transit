"""Reads Hong Kong out of Overture Maps, whose files cover the world. Used by map-tiles.py."""
import io, os, re
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests

BUCKET = 'https://overturemaps-us-west-2.s3.amazonaws.com/'
WEST, SOUTH, EAST, NORTH = 113.80, 22.12, 114.52, 22.60
LNG_M, LAT_M = 102880.0, 111195.0  # metres per degree, as in src/core/geo.ts
# Beyond this line is Shenzhen. Keep in step with BORDER in src/search/places.ts.
# The bump is the Hong Kong part of the Shenzhen Bay port, which stands on the far shore.
BORDER = [(113.80, 22.470), (113.938, 22.476), (113.9385, 22.504), (113.9535, 22.504), (113.954, 22.483), (113.97, 22.487), (114.035, 22.507), (114.060, 22.5175), (114.090, 22.525),
          (114.118, 22.534), (114.135, 22.5405), (114.150, 22.556), (114.165, 22.561), (114.200, 22.557), (114.222, 22.5495),
          (114.240, 22.553), (114.300, 22.572), (114.51, 22.572)]

web = requests.Session()
web.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=16, max_retries=3))


class Remote(io.RawIOBase):
    """A file on the server, read a piece at a time."""

    def __init__(self, url, size): self.url, self.size, self.at = url, size, 0
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.at

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def read(self, n=-1):
        n = self.size - self.at if n is None or n < 0 else n
        if not n: return b''
        res = web.get(self.url, headers={'Range': f'bytes={self.at}-{self.at + n - 1}'}, timeout=60)
        res.raise_for_status()
        self.at += len(res.content)
        return res.content


def overlapping(file, columns):
    """Rows of one worldwide file that touch Hong Kong, skipping blocks that cannot."""
    key, size = file
    parquet = pq.ParquetFile(Remote(BUCKET + key, size), pre_buffer=True)
    meta, out = parquet.metadata, []
    column = {meta.schema.column(i).path: i for i in range(meta.num_columns)}
    for g in range(meta.num_row_groups):
        s = {n: meta.row_group(g).column(column[f'bbox.{n}']).statistics for n in ('xmin', 'xmax', 'ymin', 'ymax')}
        if s['xmin'].min > EAST or s['xmax'].max < WEST or s['ymin'].min > NORTH or s['ymax'].max < SOUTH: continue
        rows = parquet.read_row_group(g, columns=['bbox', *columns])
        box = rows.column('bbox').combine_chunks()
        f = lambda n: pc.struct_field(box, n)
        out.append(rows.filter(pc.and_(
            pc.and_(pc.less_equal(f('xmin'), EAST), pc.greater_equal(f('xmax'), WEST)),
            pc.and_(pc.less_equal(f('ymin'), NORTH), pc.greater_equal(f('ymax'), SOUTH)))))
    return out


def hong_kong(release, kind, columns):
    """One type of feature, such as 'transportation/segment', as a table. Kept in .cache, as reading it takes a minute or two."""
    theme, type_ = kind.split('/')
    kept = f'.cache/overture-{release}-{type_}.parquet'
    if os.path.exists(kept) and {*columns} <= {*pq.read_schema(kept).names}: return pq.read_table(kept)
    files, more = [], {}
    while more is not None:
        listing = web.get(BUCKET, params={'list-type': 2, 'prefix': f'release/{release}/theme={theme}/type={type_}/', **more}, timeout=30).text
        files += [(k, int(n)) for k, n in re.findall(r'<Key>([^<]+)</Key>.*?<Size>(\d+)</Size>', listing)]
        token = re.search('<NextContinuationToken>([^<]+)', listing)
        more = {'continuation-token': token[1]} if token else None
    if not files: raise SystemExit(f'No {kind} in release {release}')
    with ThreadPoolExecutor(12) as pool: rows = pa.concat_tables([t for part in pool.map(lambda f: overlapping(f, columns), files) for t in part])
    os.makedirs('.cache', exist_ok=True)
    pq.write_table(rows, kept)
    return rows
