"""What the land is covered with, for the ground of the Sky view: water, trees, bare ground and buildings.

From ESA WorldCover 2021: the whole world's land at ten metres, told apart from the pictures of two satellites (free, no
key, CC BY 4.0). It comes as one cloud-optimised GeoTIFF for every 3 x 3 degrees. Only the few pieces of a file that a
place needs are fetched, a few hundred kilobytes, by asking for byte ranges.

For a point this builds four nested square maps centred on it (+-4, +-16, +-64 and +-256 km), SIZE x SIZE, in the same
local frame as the terrain (x east, y north, rows running north). Each cell says how much of it is water, trees, bare
(sand, rock, snow, ice) and built up, 0..255. Land cover changes slowly: a point is built once.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import math
import struct
import time
import zlib
from collections import OrderedDict
from pathlib import Path

import numpy as np

from .derive import NotAvailable
from .http import FetchError, fetch_ranges, get_bytes
from .terrain import KM_PER_DEG, _read_touch, _write_atomic

log = logging.getLogger("mammatus.landcover")

HALF_KM = (4.0, 16.0, 64.0, 256.0)
SIZE = 512
MAGIC = b"MMC1"
URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"
ATTRIBUTION = "© ESA WorldCover 2021 (modified Copernicus Sentinel data)"
STEP = 3                          # degrees each file covers, both ways
HEADER = 65536                    # every file's directories lie within this much of its start
SUB = 3                           # looks per cell each way
LAT_MIN, LAT_MAX = -60.0, 84.0    # there are no files beyond: all sea and ice there

# the map's classes: 10 trees, 20 shrubs, 30 grass, 40 crops, 50 built up, 60 bare or sparse, 70 snow and ice,
# 80 open water, 90 herbaceous wetland, 95 mangroves, 100 moss and lichen; 0 (or no file) is the open sea
WATER, TREES, BARE, BUILT = range(4)
_SHARE = np.zeros((4, 256), np.float32)
_SHARE[WATER, [0, 80]] = 1.0
_SHARE[TREES, [10, 95]] = 1.0
_SHARE[TREES, 20] = 0.06          # a bush here and there
_SHARE[BARE, [60, 70]] = 1.0
_SHARE[BARE, 100] = 0.55
_SHARE[BARE, 20] = 0.35
_SHARE[BUILT, 50] = 1.0


def tile_name(lat: float, lon: float) -> str:
    """The file a place is in, named after its south-west corner."""
    la = math.floor(lat / STEP) * STEP
    lo = math.floor((((lon + 180.0) % 360.0) - 180.0) / STEP) * STEP
    return f"{'S' if la < 0 else 'N'}{abs(la):02d}{'W' if lo < 0 else 'E'}{abs(lo):03d}"


def treeless(lat: float, lon: float) -> bool:
    """Past the tree line of the far north and the far south, where the map takes moss, shadow and wet rock for woods."""
    north = (lat > 71.3 or (lat > 59.0 and -74.0 < lon < -25.0) or (lat > 68.0 and -25.0 <= lon < -5.0)      # Greenland, Jan Mayen
             or (lat > 62.0 and -95.0 < lon <= -74.0) or (lat > 69.5 and -141.0 < lon < -60.0) or (lat > 68.6 and lon <= -141.0))
    south = lat < -56.2 or (lat < -53.0 and not -76.0 < lon < -63.0) or (-53.0 <= lat < -51.0 and -62.0 < lon < -57.0) \
        or (-50.5 < lat < -46.0 and 37.0 < lon < 71.0)
    return north or south


# ------------------------------------------------------------------ just enough TIFF

_TYPES = {1: ("B", 1), 3: ("H", 2), 4: ("I", 4), 16: ("Q", 8)}


def parse_directories(head: bytes) -> list[dict]:
    """The pictures in a (classic, one-byte, deflated, tiled) TIFF, largest first: width, tile size, where its tiles lie."""
    if len(head) < 8 or head[:2] not in (b"II", b"MM"):
        raise ValueError("not a TIFF")
    e = "<" if head[:2] == b"II" else ">"
    if struct.unpack_from(e + "H", head, 2)[0] != 42:
        raise ValueError("an unknown kind of TIFF")
    off, out = struct.unpack_from(e + "I", head, 4)[0], []
    while off and len(out) < 16:
        if off + 2 > len(head):
            raise ValueError("a directory past the header")
        n, tags = struct.unpack_from(e + "H", head, off)[0], {}
        for i in range(n):
            tag, typ, count = struct.unpack_from(e + "HHI", head, off + 2 + 12 * i)
            if typ not in _TYPES or tag not in (256, 257, 258, 259, 317, 322, 323, 324, 325):
                continue
            code, size = _TYPES[typ]
            at = off + 10 + 12 * i
            if size * count > 4:
                at = struct.unpack_from(e + "I", head, at)[0]
            if at + size * count > len(head):
                raise ValueError("a table past the header")
            tags[tag] = struct.unpack_from(f"{e}{count}{code}", head, at)
        one = lambda t, d=None: tags.get(t, (d,))[0]      # noqa: E731
        if one(258, 8) != 8 or one(259) not in (8, 32946) or one(317, 1) != 1 or 324 not in tags:
            raise ValueError("a TIFF this doesn't read")
        out.append({"w": one(256), "h": one(257), "tile": one(322), "off": tags[324], "len": tags[325]})
        off = struct.unpack_from(e + "I", head, off + 2 + 12 * n)[0]
    if not out:
        raise ValueError("an empty TIFF")
    return sorted(out, key=lambda d: -d["w"])


def pick_level(levels: list[dict], cell_deg: float) -> dict:
    """The coarsest picture still at least as fine as the cells looked for."""
    good = [d for d in levels if STEP / d["w"] <= cell_deg * 1.05]
    return good[-1] if good else levels[0]


# ------------------------------------------------------------------ one map

def axes(lat: float, lon: float, half: float) -> tuple[np.ndarray, np.ndarray]:
    """Latitudes (rows, south to north) and longitudes (columns, west to east) of the places looked at."""
    n = SIZE * SUB
    off = ((np.arange(n) + 0.5) / n * 2.0 - 1.0) * half
    return lat + off / KM_PER_DEG, lon + off / (KM_PER_DEG * max(0.05, math.cos(math.radians(lat))))


def shares(classes: np.ndarray) -> np.ndarray:
    """Classes at SIZE*SUB square -> [4, SIZE, SIZE], how much of each cell is water, trees, bare, built (0..255)."""
    out = np.empty((4, SIZE, SIZE), np.uint8)
    for k in range(4):
        s = _SHARE[k][classes].reshape(SIZE, SUB, SIZE, SUB).mean(axis=(1, 3))
        out[k] = np.rint(s * 255.0)
    return out


def pack(maps: list[np.ndarray], head: dict) -> bytes:
    """For the browser: a JSON header, then each map, one kind after the other, each row less the one before it."""
    hjson = json.dumps({"v": 1, **head, "size": SIZE, "half": list(HALF_KM)}, separators=(",", ":")).encode()
    hjson += b" " * (-len(hjson) % 4)
    body = b"".join(np.diff(m, axis=2, prepend=np.uint8(0)).astype(np.uint8).tobytes() for m in maps)
    return gzip.compress(b"".join([MAGIC, len(hjson).to_bytes(4, "little"), hjson, body]), compresslevel=6, mtime=0)


def unpack(blob: bytes) -> tuple[dict, list[np.ndarray]]:
    raw = gzip.decompress(blob) if blob[:2] == b"\x1f\x8b" else blob
    if raw[:4] != MAGIC:
        raise ValueError("not a land cover map")
    n = int.from_bytes(raw[4:8], "little")
    head = json.loads(raw[8:8 + n])
    s = head["size"]
    a = np.frombuffer(raw, np.uint8, offset=8 + n).reshape(-1, 4, s, s)
    return head, [np.cumsum(m, axis=2, dtype=np.uint8) for m in a]


# ------------------------------------------------------------------ service

class LandCoverService:
    """Builds and keeps the maps, in the terrain's cache (which is kept under its cap and cleared with it)."""

    def __init__(self, root: Path, pool, enabled: bool = True):
        self.root = Path(root) / "cover"
        self.pool = pool
        self.enabled = enabled
        self._heads: OrderedDict = OrderedDict()       # tile name -> its directories, None where there is no file
        self._out: OrderedDict = OrderedDict()
        self._inflight: dict = {}
        self._build = asyncio.Semaphore(2)
        self.stats = {"maps": 0, "bytes_downloaded": 0}

    async def patch(self, lat: float, lon: float) -> bytes:
        if not self.enabled:
            raise NotAvailable("Land cover is turned off on this server")
        lat, lon = round(lat, 3), round(lon, 3)
        key = (lat, lon)
        if key in self._out:
            self._out.move_to_end(key)
            return self._out[key]
        path = self.root / f"{lat:+08.3f}_{lon:+09.3f}.mmc"
        blob = await asyncio.get_running_loop().run_in_executor(None, _read_touch, path)
        if blob is None or blob[:2] != b"\x1f\x8b":
            task = self._inflight.get(key)
            if task is None:
                task = self._inflight[key] = asyncio.create_task(self._make(lat, lon, path))
                task.add_done_callback(lambda t: (self._inflight.pop(key, None), t.cancelled() or t.exception()))
            blob = await asyncio.shield(task)
        self._out[key] = blob
        while len(self._out) > 6:
            self._out.popitem(last=False)
        return blob

    def clear(self) -> None:
        self._out.clear()
        self._heads.clear()

    # -- building -------------------------------------------------------------
    async def _head(self, name: str) -> list[dict] | None:
        if name in self._heads:
            self._heads.move_to_end(name)
            return self._heads[name]
        raw = await get_bytes(URL.format(tile=name), ok404=True, retries=2, timeout=30.0, headers={"Range": f"bytes=0-{HEADER - 1}"})
        try:
            levels = None if raw is None else parse_directories(raw)
        except (ValueError, struct.error) as exc:
            raise FetchError(f"unreadable land cover file {name}: {exc}") from exc
        self.stats["bytes_downloaded"] += len(raw or b"")
        self._heads[name] = levels
        while len(self._heads) > 64:
            self._heads.popitem(last=False)
        return levels

    async def _make(self, lat: float, lon: float, path: Path) -> bytes:
        async with self._build:
            t0, loop = time.time(), asyncio.get_running_loop()
            head = {"lat": lat, "lon": lon, "attribution": ATTRIBUTION}
            if not LAT_MIN < lat < 82.0:              # Antarctica and the far north aren't in it
                blob = pack([], {**head, "off": True, "attribution": ""})
            else:
                maps = await asyncio.gather(*(self._map(lat, lon, h) for h in HALF_KM))
                if treeless(lat, lon):
                    for m in maps:
                        m[TREES] = 0
                blob = await loop.run_in_executor(self.pool, pack, list(maps), head)
            await loop.run_in_executor(None, _write_atomic, path, blob)
            self.stats["maps"] += 1
            log.info("land cover %.3f,%.3f: %.0f kB, %.1f s", lat, lon, len(blob) / 1e3, time.time() - t0)
            return blob

    async def _map(self, lat: float, lon: float, half: float) -> np.ndarray:
        lats, lons = axes(lat, lon, half)
        rows, cols = np.floor(lats / STEP).astype(int), np.floor(lons / STEP).astype(int)
        classes = np.zeros((len(lats), len(lons)), np.uint8)
        loop = asyncio.get_running_loop()

        async def file(r: int, c: int) -> None:
            if not LAT_MIN <= r * STEP < LAT_MAX:
                return
            name = tile_name(r * STEP + 0.5, c * STEP + 0.5)
            levels = await self._head(name)
            if levels is None:
                return                       # (the open sea has no file)
            d = pick_level(levels, 2.0 * half / SIZE / KM_PER_DEG)
            jj, ii = np.nonzero(rows == r)[0], np.nonzero(cols == c)[0]
            # (rows run from the north in the file)
            y = np.clip(((r + 1) * STEP - lats[jj]) / STEP * d["h"], 0, d["h"] - 1).astype(int)
            x = np.clip((lons[ii] - c * STEP) / STEP * d["w"], 0, d["w"] - 1).astype(int)
            t, across = d["tile"], -(-d["w"] // d["tile"])
            ty, tx = np.unique(y // t), np.unique(x // t)
            ids = [int(a * across + b) for a in ty for b in tx]
            have = [k for k in ids if d["len"][k]]
            raw = await fetch_ranges(URL.format(tile=name), [(d["off"][k], d["off"][k] + d["len"][k] - 1) for k in have], gap=16 * 1024) if have else []
            self.stats["bytes_downloaded"] += sum(map(len, raw))

            def put() -> None:
                got = {}
                for k, b in zip(have, raw):
                    a = np.frombuffer(zlib.decompress(b), np.uint8)
                    if a.size != t * t:
                        raise ValueError("a short tile")
                    got[k] = a.reshape(t, t)
                for a in ty:
                    for b in tx:
                        cell = got.get(int(a * across + b))
                        if cell is None:
                            continue
                        r_, c_ = np.nonzero(y // t == a)[0], np.nonzero(x // t == b)[0]
                        classes[np.ix_(jj[r_], ii[c_])] = cell[np.ix_(y[r_] - a * t, x[c_] - b * t)]

            try:
                await loop.run_in_executor(self.pool, put)
            except (ValueError, zlib.error) as exc:
                raise FetchError(f"unreadable land cover file {name}: {exc}") from exc

        await asyncio.gather(*(file(int(r), int(c)) for r in np.unique(rows) for c in np.unique(cols)))
        return await loop.run_in_executor(self.pool, shares, classes)


# ------------------------------------------------------------------ made-up land (demo, tests)

def synth_patch(lat: float, lon: float, elevation) -> bytes:
    """Woods on the lower slopes, bare rock high up, a lake in the deepest hollow: goes with synth_elevation."""
    maps = []
    for half in HALF_KM:
        off = ((np.arange(SIZE) + 0.5) / SIZE * 2.0 - 1.0) * half
        z = elevation(lat + off / KM_PER_DEG, lon + off / (KM_PER_DEG * max(0.05, math.cos(math.radians(lat)))))
        la, lo = np.meshgrid(off, off, indexing="ij")
        patchy = np.sin(lo * 2.1 + np.sin(la * 1.3)) + np.sin(la * 2.7 + np.sin(lo * 0.9))
        woods = np.clip((patchy + 0.5) * 2.0, 0, 1) * np.clip((2600.0 - z) / 400.0, 0, 1)
        bare = np.clip((z - 2700.0) / 400.0, 0, 1)
        maps.append((np.stack([np.zeros_like(woods), woods, bare, np.zeros_like(woods)]) * 255).astype(np.uint8))
    return pack(maps, {"lat": round(lat, 3), "lon": round(lon, 3), "attribution": "Synthetic land (demo)"})
