"""The aurora, northern and southern lights, from NOAA's Space Weather Prediction Center (no key needed).

* OVATION: how likely the lights are over every degree of the Earth in the next half hour or so (0 to 100), renewed
  every five minutes. NOAA works it out from the solar wind measured a million miles sunward of us.
* The forecast of Kp, the planet-wide index of magnetic storms, for the next three days.

Both are fetched only while somebody looks, and at most every few minutes.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import math
import time
from datetime import datetime, timezone

import numpy as np

from .http import FetchError, get_json

log = logging.getLogger("mammatus.aurora")

OVATION = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"
KP = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"
ATTRIBUTION = "NOAA Space Weather Prediction Center"
FRESH, KP_FRESH = 15 * 60, 3600          # s between two looks
STALE = 3 * 3600                         # s: older than this, the last good one says nothing about now
POLE = (80.8, -72.7)                     # the northern geomagnetic pole (2025): the ovals are centred near it and its opposite


def magnetic_latitude(lat, lon):
    """Degrees from the magnetic equator, by the Earth's field taken as a simple bar magnet."""
    p, q = math.radians(POLE[0]), np.radians(np.asarray(lat, np.float64))
    s = math.sin(p) * np.sin(q) + math.cos(p) * np.cos(q) * np.cos(np.radians(np.asarray(lon, np.float64) - POLE[1]))
    return np.degrees(np.arcsin(np.clip(s, -1, 1)))


def oval_edge(kp: float) -> float:
    """The magnetic latitude the lights come down to at a given Kp."""
    return 66.5 - 2.0 * kp


def _time(s) -> float | None:
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def parse_ovation(data) -> tuple[np.ndarray, float, float]:
    """([181, 360] bytes, 0..100; south to north, east from Greenwich), when it was measured, when it is for."""
    rows = data.get("coordinates") if isinstance(data, dict) else None
    try:
        a = np.asarray(rows, np.float64)
    except (TypeError, ValueError):
        a = np.zeros(0)
    if a.ndim != 2 or a.shape[1] != 3 or len(a) < 60000 or not np.isfinite(a).all():
        raise FetchError("unreadable aurora data")
    grid = np.zeros((181, 360), np.uint8)
    j, i = np.rint(a[:, 1]).astype(int) + 90, np.rint(a[:, 0]).astype(int) % 360
    ok = (j >= 0) & (j <= 180)
    grid[j[ok], i[ok]] = np.clip(a[ok, 2], 0, 100).astype(np.uint8)
    t0 = _time(data.get("Observation Time")) or time.time()
    return grid, t0, _time(data.get("Forecast Time")) or t0


def parse_kp(data) -> list[dict]:
    """[{t, kp, kind}], three hours each: rows of objects, or (as NOAA served it for years) of lists under a header."""
    out = []
    if not isinstance(data, list):
        raise FetchError("unreadable Kp forecast")
    head = data[0] if data and isinstance(data[0], list) else None
    for r in data[1:] if head else data:
        if head and isinstance(r, list):
            r = dict(zip([str(h) for h in head], r))
        if not isinstance(r, dict):
            continue
        t = _time(r.get("time_tag"))
        try:
            kp = float(r.get("kp"))
        except (TypeError, ValueError):
            continue
        if t and 0 <= kp <= 9:
            out.append({"t": t, "kp": round(kp, 2), "kind": str(r.get("observed") or "")[:12]})
    if not out:
        raise FetchError("unreadable Kp forecast")
    return sorted(out, key=lambda r: r["t"])


class AuroraService:
    def __init__(self):
        self._grid = None           # (grid, measured, for, fetched)
        self._kp = None             # (rows, fetched)
        self._frame = None          # (the same as a map, the time it is for)
        self._tried = {"grid": 0.0, "kp": 0.0}
        self._lock = asyncio.Lock()
        self.errors = 0

    async def _load(self, what: str, url: str, parse, fresh: float):
        kept = self._grid if what == "grid" else self._kp
        async with self._lock:
            kept = self._grid if what == "grid" else self._kp
            now = time.time()
            if (kept and now - kept[-1] < fresh) or now - self._tried[what] < 60:
                return kept
            self._tried[what] = now
            try:
                kept = (*_tuple(parse(await get_json(url, retries=1, timeout=20))), now)
            except FetchError as exc:
                self.errors += 1
                log.warning("aurora: %s", exc)
                return kept
            if what == "grid":
                self._grid = kept
            else:
                self._kp = kept
            return kept

    async def now(self) -> tuple[np.ndarray, float, float] | None:
        """The lights as they are, or None when nobody can say."""
        g = await self._load("grid", OVATION, parse_ovation, FRESH)
        return None if not g or time.time() - g[2] > STALE else g[:3]

    async def forecast(self) -> list[dict]:
        k = await self._load("kp", KP, parse_kp, KP_FRESH)
        return k[0] if k and time.time() - k[-1] < 24 * 3600 else []

    async def packed(self) -> bytes:
        """For the browser, gzipped: one line of JSON, then 181 x 360 bytes."""
        g, kp = await asyncio.gather(self.now(), self.forecast())
        head = {"on": g is not None, "attribution": ATTRIBUTION, "kp": [[int(r["t"]), r["kp"]] for r in kp if r["t"] > time.time() - 6 * 3600]}
        if g is not None:
            head |= {"measured": int(g[1]), "for": int(g[2])}
        return gzip.compress(json.dumps(head, separators=(",", ":")).encode() + b"\n" + (g[0].tobytes() if g is not None else b""), 6)


    async def frame(self) -> tuple[bytes, float] | None:
        """The lights as a map of the whole Earth, in the format every map comes in, and the minute it is for. Fainter
        where the sky is too light to see them."""
        g = await self.now()
        if g is None:
            return None
        if self._frame is None or self._frame[1] != g[2]:
            self._frame = (await asyncio.to_thread(make_frame, g[0], g[2]), g[2])
        return self._frame


SCALE = 0.01


def make_frame(grid: np.ndarray, t: float) -> bytes:
    """Half-degree cells, smoothed (the original's whole degrees would show as squares), north to south like the others."""
    from .astro import sun
    from .frames import encode, quantize
    from .grib import register_grid

    a = grid.astype(np.float32)
    a[[0, 180]] = a[[0, 180]].mean(1, keepdims=True)               # (the poles are one place, not 360)
    j, i = np.linspace(0, 180, 361), np.arange(720) / 2.0
    j0, i0 = np.minimum(j.astype(int), 179), i.astype(int)
    fj, fi = (j - j0)[:, None].astype(np.float32), (i - i0)[None].astype(np.float32)
    i1 = (i0 + 1) % 360
    b = (a[j0][:, i0] * (1 - fi) + a[j0][:, i1] * fi) * (1 - fj) + (a[j0 + 1][:, i0] * (1 - fi) + a[j0 + 1][:, i1] * fi) * fj
    k = np.array([1, 4, 6, 4, 1], np.float32) / 16
    b = sum(w * np.roll(b, d, 1) for w, d in zip(k, range(-2, 3)))
    p = np.pad(b, ((2, 2), (0, 0)), "edge")
    b = sum(w * p[d:d + 361] for w, d in zip(k, range(5)))
    lat, lon = np.meshgrid(j - 90, i, indexing="ij")
    el = np.asarray(sun(t, lat, (lon + 180) % 360 - 180)[1], np.float32)
    dark = np.clip((-3.0 - el) / 7.0, 0, 1)
    v = (b * (0.25 + 0.75 * dark * dark * (3 - 2 * dark)))[::-1].astype(np.float32)
    spec = register_grid({"type": "latlon", "ni": 720, "nj": 361, "la1": 90.0, "lo1": 0.0, "dlat": -0.5, "dlon": 0.5})
    d = datetime.fromtimestamp(t, timezone.utc)
    head = {"v": 1, "model": "aurora", "run": d.strftime("%Y%m%d-%H%M%S"), "fhr": 0, "valid": d.strftime("%Y-%m-%dT%H:%M:%SZ"), "var": "aurora",
            "kind": "scalar", "comps": 1, "scale": SCALE, "offset": 0.0, "units": "", "src": ATTRIBUTION, "lod": 0, "w": 720, "h": 361,
            "grid": dict(spec.client(), id="aurora"), "min": float(v.min()), "max": float(v.max())}
    return encode(head, [quantize(v, SCALE, 0.0)])


def _tuple(x) -> tuple:
    return x if isinstance(x, tuple) else (x,)


def in_sight(grid: np.ndarray, lat, lon, km: float = 480.0) -> np.ndarray:
    """The strongest lights within so far of each place on the side of the nearer pole: what can stand in its sky."""
    lat, lon = np.atleast_1d(np.asarray(lat, np.float64)), np.atleast_1d(np.asarray(lon, np.float64))
    best = np.zeros(len(lat))
    pole = np.where(lat >= 0, 1.0, -1.0)
    for d in np.arange(0.0, km + 1, 110.0):
        for side in (-0.5, 0.0, 0.5) if d else (0.0,):
            la = np.clip(lat + pole * d / 111.2 * math.cos(side), -89, 89)
            lo = lon + d * math.sin(side) / (111.2 * np.maximum(np.cos(np.radians(la)), 0.05))
            best = np.maximum(best, grid[np.rint(la).astype(int) + 90, np.rint(lo).astype(int) % 360])
    return best
