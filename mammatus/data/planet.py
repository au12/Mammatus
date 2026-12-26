"""The sky over the whole planet, in one small file.

NOAA puts the GFS out on a half-degree grid too: all the cloud, rain and wind the Sky view draws comes to 18 MB for one
forecast hour of the whole world. The two hours around now are kept on disk, unpacked and memory-mapped, and from them
come

* the census: what kind of cloud stands over every piece of land at the moment, and the best dozen places to see each;
* the weather over the viewpoints of data/places.json, scored for *Surprise me*;
* the skies people are taken to, with nothing left to download when they get there.

The browser draws a sky between two forecast hours, so everything here is judged on the same blend of the two. What is
promised is checked at the end: the very frame the browser will get is built, and has to name the cloud.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import astro
from . import sky as SKY
from .derive import NotAvailable
from .grib import W, register_grid, select
from .models import REGISTRY, parse_run

log = logging.getLogger("mammatus.planet")

MODEL = "gfs05"
HOUR = 3600
STEP = 3 * HOUR
WORLD = SKY.Region("world", 0, 0, np.arange(721) % 720, np.arange(361), 720, True)
KIND = ["Fg", "St", "Sc", "Cu", "TCu", "Cb", "Ns", "Ac", "As", "Ci", "Cs", "Cc"]
RUNS = 5                # cloud layers told apart in a column
KEEP = 8                # forecast hours kept (some 40 MB of disk each)
DOZEN = 12
AHEAD = (6, 12, 18, 24, 36, 48)          # hours on, where to look for a cloud there is none of now


@dataclass
class Step:
    """One forecast hour of the whole world."""

    run: str
    fhr: int
    block: SKY.Block
    land: np.ndarray     # [361, 721] bool

    @property
    def valid(self) -> int:
        return int(parse_run(self.run).timestamp()) + self.fhr * HOUR


@dataclass
class Census:
    a: Step
    b: Step
    mix: float
    at: float                                   # the moment it is for
    kinds: dict = field(default_factory=dict)   # genus -> candidates [(score, lat, lon, layer)], best first
    sea: list = field(default_factory=list)     # open sea: [(score, lat, lon, weather)]
    found: dict = field(default_factory=dict)   # genus -> what a check of the real frames left of them

    @property
    def main(self) -> Step:
        """The hour whose clouds the browser names."""
        return self.b if self.mix > 0.5 else self.a


def _world(blob: bytes) -> np.ndarray:
    from .frames import _decode_locked

    d = _decode_locked(blob)
    grid = register_grid(d.grid)
    if (grid.nj, grid.ni) != (361, 720):
        raise ValueError(f"not a half-degree grid: {grid.nj} x {grid.ni}")
    return grid, d.values.astype(np.float32)


def _wrap(a: np.ndarray) -> np.ndarray:
    """The first meridian once more at the end, so that a place just west of it has a neighbour on both sides."""
    return np.concatenate([a, a[..., :1]], axis=-1)


# --------------------------------------------------------------------------- reading columns

def pick(step: Step, lats, lons) -> tuple[dict, dict]:
    """The clouds and the surface fields over places anywhere: ([NZ, M] arrays, [M] arrays)."""
    fi, fj = SKY.grid_index(step.block.grid, np.asarray(lats), np.asarray(lons))
    ri, rj = (fi % 720.0).astype(np.float32), fj.astype(np.float32)
    f2 = {k: SKY.bilinear(a, ri, rj) for k, a in step.block.f2.items()}
    return _columns(step, f2, lambda a: SKY.bilinear(a, ri, rj)), f2


def _cells(step: Step, jj, ii) -> tuple[dict, dict]:
    f2 = {k: np.asarray(a[jj, ii], np.float32) for k, a in step.block.f2.items()}
    return _columns(step, f2, lambda a: np.asarray(a[:, jj, ii], np.float32)), f2


def _columns(step: Step, f2: dict, sample) -> dict:
    cape = np.nan_to_num(f2["cape"]) if "cape" in f2 else np.zeros_like(f2["orog"])
    lcc = np.zeros_like(f2["orog"])
    for k in ("lcc", "blcc"):
        if k in f2:
            lcc = np.maximum(lcc, np.clip(np.nan_to_num(f2[k]) / 100.0, 0.0, 1.0))
    return SKY.cloud_columns(step.block, sample, f2, f2["orog"], lcc, None, cape, sheet=False)


def survey(c: dict, f2: dict, cover: np.ndarray) -> dict:
    """The cloud layers of many columns at once, named by the rules of sky.classify (all but its rarest exceptions).

    ``cover`` [NZ, M]: how much of each level's sky the blend of the two hours covers. Returns arrays [RUNS, M]: ``kind``
    (an index into KIND, -1 none), base and top (m), cover (as drawn), and ``rain`` [M], what reaches the ground.
    """
    frac, liq, ice, cum, t = c["frac"], c["liq"], c["ice"], c["cum"], c["t"]
    fall = c["rain"] + c["snow"]
    nz, m = frac.shape
    mask = (frac > 0.06) & (liq + ice > 1e-4)
    n = np.zeros(m, np.int64)
    out = {k: np.zeros((RUNS, m), np.float32) for k in ("base", "top", "own", "cover", "w", "icew", "cumw", "tb", "tt", "topice")}
    prev = np.zeros(m, bool)
    for k in range(nz):
        here = mask[k]
        new = here & ~prev & (n < RUNS)
        idx = np.nonzero(new)[0]
        n[idx] += 1
        out["base"][n[idx] - 1, idx] = SKY.ZC[k] - SKY.DZ / 2
        out["tb"][n[idx] - 1, idx] = t[k, idx]
        idx = np.nonzero(here)[0]
        r = n[idx] - 1
        w = frac[k, idx] + 1e-6
        out["top"][r, idx] = SKY.ZC[k] + SKY.DZ / 2
        out["tt"][r, idx] = t[k, idx]
        out["topice"][r, idx] = ice[k, idx] / (ice[k, idx] + liq[k, idx] + 1e-9)
        out["own"][r, idx] = np.maximum(out["own"][r, idx], frac[k, idx])
        out["cover"][r, idx] = np.maximum(out["cover"][r, idx], cover[k, idx])
        out["w"][r, idx] += w
        out["icew"][r, idx] += w * (ice[k, idx] >= liq[k, idx])
        out["cumw"][r, idx] += w * cum[k, idx]
        prev = here
    has = np.arange(RUNS)[:, None] < n[None]
    base, top, own = out["base"], out["top"], out["own"]
    depth, w = top - base, np.maximum(out["w"], 1e-6)
    icef, conv = out["icew"] / w, out["cumw"] / w
    cape = np.nan_to_num(f2.get("cape", np.zeros(m)))[None]
    refc = np.nan_to_num(f2.get("refc", np.full(m, -99.0)), nan=-99.0)[None]
    ground = fall[0]
    # what falls from a layer: at the ground from the lowest one, else just under it
    ka = np.clip((base / SKY.DZ).astype(int), 0, nz - 1)
    cs = np.concatenate([np.zeros((1, m), np.float32), np.maximum.accumulate(fall, axis=0)])
    under = np.where(ka > 0, cs[ka, np.arange(m)[None]], ground[None])
    wet = has & (np.arange(RUNS)[:, None] == 0) & (ground[None] > 3e-3)
    virga = has & ~wet & (under > 3e-3) & (ka > 0)

    # storms the model counts but can't draw (sky.add_storms puts them in): how likely one is in sight
    storms = np.zeros(m, np.float32)
    if "cprat" in f2 and "cctop" in f2:
        rate, tops = np.nan_to_num(f2["cprat"]) * 3600.0, np.nan_to_num(f2["cctop"], nan=101325.0)
        storms = np.where((tops < 31000.0) & (tops > 5000.0) & (cape[0] > 250), np.clip(rate / 1.2, 0, 1), 0.0)
    deep = (depth >= 4500) & (base < 3000) & (top >= 6000)
    cb = deep & (((refc >= 45) & (conv > 0.4)) | ((conv > 0.6) & (cape > 800) & (out["tt"] < 243)))
    tcu = (base < 2500) & (depth >= 2500) & (conv >= 0.55)
    ns = (depth >= 2500) & (base < 3000) & ((own >= 0.8) | wet) & ((base < 2000) | wet) & (own >= 0.5)
    fg = (base < 70) & (top < 1500) & (depth <= 500)
    low = base < 2000
    high = (base >= 6000) | ((base >= 4500) & (icef > 0.6) & (out["tb"] < 248))
    K = {g: i for i, g in enumerate(KIND)}
    kind = np.select(
        [~has, cb, tcu, ns, fg,
         low & (conv >= 0.5) & (own < 0.7), low & (conv < 0.3) & (own >= 0.85), low,
         high & (own >= 0.8) & (depth >= 700), high & (conv >= 0.5) & (depth <= 1300), high,
         (own >= 0.8) & (conv < 0.5) & ((depth >= 450) | (icef > 0.5))],
        [-1, K["Cb"], K["TCu"], K["Ns"], K["Fg"], K["Cu"], K["St"], K["Sc"], K["Cs"], K["Cc"], K["Ci"], K["As"]], K["Ac"])
    return {"kind": kind, "base": base, "top": top, "cover": out["cover"], "own": own, "has": has, "rain": ground, "virga": virga, "storms": storms,
            "vis": SKY.sight(liq[0] * frac[0], c["rain"][0], c["snow"][0]), "cape": cape[0], "refc": refc[0]}


# how much of the sky a cloud should cover to be seen well: none, best from .. to, too much
BEST = {"Cu": (0.12, 0.28, 0.55, 0.72), "TCu": (0.12, 0.25, 0.6, 0.85), "Sc": (0.35, 0.55, 0.9, 1.01), "St": (0.7, 0.85, 1.01, 1.02),
        "Ns": (0.6, 0.85, 1.01, 1.02), "Fg": (0.6, 0.85, 1.01, 1.02), "Ac": (0.25, 0.4, 0.8, 0.95), "As": (0.6, 0.8, 1.01, 1.02),
        "Ci": (0.15, 0.3, 0.75, 0.95), "Cs": (0.6, 0.8, 1.01, 1.02), "Cc": (0.08, 0.25, 0.8, 1.0), "Cb": (0.2, 0.45, 1.01, 1.02)}


def _seen(kind: str, cover):
    a, b, c, d = BEST[kind]
    return np.clip(np.minimum((cover - a) / (b - a), (d - cover) / (d - c)), 0.0, 1.0)


def _apart(rows, km: float, most: int, wide: float = 0.0) -> list:
    """The best of some places, no two of them close together. rows: (score, lat, lon, ...), best first. ``wide``: first
    of all one in every region this many km across, so that they lie all over the world."""
    kept: list = []
    for gap in ([wide] if wide else []) + [km]:
        for r in rows:
            if len(kept) >= most:
                break
            if r not in kept and all(astro.distance(r[1], r[2], q[1], q[2]) >= gap for q in kept):
                kept.append(r)
    return kept


class PlanetService:
    def __init__(self, sky: SKY.SkyService, runs, cache_dir: Path):
        self.sky, self.runs = sky, runs
        self.root = Path(cache_dir) / "planet"
        self._steps: dict[tuple[str, int], Step] = {}
        self._once_: dict = {}
        self._census: Census | None = None
        self._sea: np.ndarray | None = None        # how far every cell is from land, km (up to 700)
        self._later: dict = {}                     # (kind, time) -> where a cloud stands next, or None
        self._future: dict[float, Census] = {}
        self.stats = {"steps": 0, "censuses": 0, "checked": 0}
        sky.planet = self

    @property
    def enabled(self) -> bool:
        return any(m.id == "gfs" for m in self.runs.models)

    # -- the two hours around a moment ----------------------------------------
    def around(self, t: float) -> tuple[str, int, int, float]:
        """(run, hour before, hour after, how far between them) for a moment, from the newest run that has both."""
        va = int(t // STEP) * STEP
        mix = (t - va) / STEP
        for r in self.runs.runs("gfs"):
            fa = (va - int(parse_run(r.run).timestamp())) // HOUR
            fb = fa + 3 if mix > 0.002 else fa
            # (the analysis itself, hour 0, lacks some of the fields)
            if fa >= 3 and fa in r.steps and fb in r.steps:
                return r.run, fa, fb, mix if fb != fa else 0.0
        raise NotAvailable("The global forecast isn't in yet")

    def mapped(self, run: str, fhr: int) -> SKY.Block | None:
        """That hour's block of the whole world, when it is at hand."""
        s = self._steps.get((run, fhr))
        return s.block if s else None

    async def _once(self, key, factory):
        task = self._once_.get(key)
        if task is None:
            task = self._once_[key] = asyncio.create_task(factory())
            task.add_done_callback(lambda t, k=key: (self._once_.pop(k, None), t.cancelled() or t.exception()))
        return await asyncio.shield(task)

    async def step(self, run: str, fhr: int) -> Step:
        s = self._steps.get((run, fhr))
        if s is None:
            s = await self._once((run, fhr), lambda: self._load(run, fhr))
            self._steps[(run, fhr)] = s
            while len(self._steps) > KEEP:
                self._steps.pop(next(iter(self._steps)))
        return s

    def near(self, run: str, fhr: int) -> bool:
        """An hour close to now, which every sky people are taken to shares: worth having the whole world of."""
        return self.enabled and abs(parse_run(run).timestamp() + fhr * HOUR - time.time()) < 8 * HOUR

    async def _load(self, run: str, fhr: int) -> Step:
        loop = asyncio.get_running_loop()
        path = self.root / f"{run}_{fhr:03d}"
        if not (path / "ok.json").exists():
            await self._fetch(run, fhr, path)
        return await loop.run_in_executor(None, _open, path, run, fhr)

    async def _fetch(self, run: str, fhr: int, path: Path) -> None:
        t0, sm, sky = time.perf_counter(), SKY.SKY_MODELS[MODEL], self.sky
        recs, urls = await sky.frames.records(REGISTRY[MODEL], SKY._default_product(MODEL), parse_run(run), fhr)
        by, _ = await sky._levels(sm, run, fhr)
        levels = sorted((lv for lv in by.get(sm.species["cw"], {}) if 100 <= lv <= 1000 and all(lv in by.get(sm.species[sp], {}) for sp in SKY.SPECIES) and lv in by.get(sm.frac3d, {})), reverse=True)
        if len(levels) < 8 or "TMP" not in by:
            raise NotAvailable("The global file has no cloud water in it")
        near = lambda want, have: sorted({min(have, key=lambda x: abs(x - w)) for w in want}, reverse=True)  # noqa: E731
        tlev, wlev = near(SKY.T_LEVELS, list(by["TMP"])), near(SKY.W_LEVELS, list(by["UGRD"]))
        want = [(f"q_{sp}", by[sm.species[sp]][lv]) for sp in SKY.SPECIES for lv in levels]
        want += [("frac3", by[sm.frac3d][lv]) for lv in levels] + [("t", by["TMP"][lv]) for lv in tlev]
        want += [("u", by["UGRD"][lv]) for lv in wlev] + [("v", by["VGRD"][lv]) for lv in wlev]
        flat = {**sm.fields2d, "land": W("LAND", "surface")}
        for name, sel in flat.items():
            rec = select(recs, sel, fhr)
            if rec is not None:
                want.append((f"2_{name}", rec))
            elif name in ("psfc", "orog", "t2m", "land"):
                raise NotAvailable(f"The global file has no {name} field")
        res = await sky._fetch_decode(urls, [r for _, r in want], _world)

        def save() -> None:
            tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
            shutil.rmtree(tmp, ignore_errors=True)
            tmp.mkdir(parents=True)
            for name in dict.fromkeys(n for n, _ in want):
                fields = [r[1] for (n, _), r in zip(want, res) if n == name]
                a = _wrap(np.stack(fields) if not name.startswith("2_") else fields[0])
                if name == "frac3":
                    a = a / 100.0
                np.save(tmp / f"{name}.npy", a if name.startswith("2_") else a.astype(np.float16))
            (tmp / "ok.json").write_text(json.dumps({"levels": levels, "tlev": tlev, "wlev": wlev, "grid": res[0][0].spec}))
            shutil.rmtree(path, ignore_errors=True)
            os.replace(tmp, path)

        await asyncio.get_running_loop().run_in_executor(None, save)
        await asyncio.get_running_loop().run_in_executor(None, self.cleanup, path.name)
        self.stats["steps"] += 1
        log.info("the planet's clouds, %s f%03d, in %.1f s", run, fhr, time.perf_counter() - t0)

    def cleanup(self, new: str = "") -> int:
        """Drops the hours nobody needs any more: those well past, and the oldest beyond the few that are kept."""
        if not self.root.is_dir():
            return 0
        rows, freed = [], 0
        for d in self.root.iterdir():
            try:
                if (d / "ok.json").exists() or time.time() - d.stat().st_mtime > HOUR:
                    run, _, fhr = d.name.partition("_")
                    rows.append((abs(parse_run(run).timestamp() + int(fhr) * HOUR - time.time()) if run.isdigit() else 1e9, d))
            except (OSError, ValueError):
                rows.append((1e9, d))
        rows.sort(key=lambda r: r[0])
        used = {new, *(f"{r}_{f:03d}" for r, f in list(self._steps))}
        for k, (off, d) in enumerate(rows):
            if d.name != new and (k >= KEEP or (off > 9 * HOUR and d.name not in used)):
                freed += sum(f.stat().st_size for f in d.glob("*") if f.is_file())
                shutil.rmtree(d, ignore_errors=True)
                for q in [q for q in self._steps if f"{q[0]}_{q[1]:03d}" == d.name]:
                    self._steps.pop(q, None)
        return freed

    def clear(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)
        self._steps.clear()
        self._later.clear()
        self._future.clear()
        self._census = None

    # -- the census -----------------------------------------------------------
    def wake(self) -> None:
        """Has it ready for a question that is likely to come."""
        async def go():
            try:
                await self.census()
            except Exception as exc:  # noqa: BLE001  (whoever asks for real gets the error)
                log.info("no census yet: %s", exc)

        if "wake" not in self._once_:
            asyncio.get_running_loop().create_task(self._once("wake", go))

    async def census(self, t: float | None = None) -> Census:
        """The clouds over all the world's land, counted once an hour while somebody asks."""
        t = time.time() if t is None else t
        run, fa, fb, mix = self.around(t)
        c = self._census
        if c and c.a.run == run and c.a.fhr == fa and abs(t - c.at) < 0.75 * HOUR and (mix > 0.5) == (c.mix > 0.5):
            return c
        return await self._once("census", lambda: self._take(t, run, fa, fb, mix))

    async def _take(self, t: float, run: str, fa: int, fb: int, mix: float, keep: bool = True) -> Census:
        a, b = await asyncio.gather(self.step(run, fa), self.step(run, fb))
        t0 = time.perf_counter()
        c = Census(a, b, mix, t)
        await asyncio.get_running_loop().run_in_executor(self.sky.pool, self._count, c)
        if keep:
            self._census = c
        self.stats["censuses"] += 1
        log.info("counted the planet's clouds in %.1f s", time.perf_counter() - t0)
        return c

    def shore(self, step: Step) -> np.ndarray:
        """How far each cell lies from land (km), up to 700: worked out once."""
        if self._sea is None:
            land = step.land[:, :720]
            far = np.full((361, 720), 700.0, np.float32)
            lats = 90.0 - 0.5 * np.arange(361) if step.block.grid.spec["dlat"] < 0 else -90.0 + 0.5 * np.arange(361)
            for dj in range(-13, 14):
                for di in range(0, 721):
                    dx = 55.6 * di * np.cos(np.radians(lats))
                    d = np.hypot(dx, 55.6 * dj)
                    if di > 13 and float(d[60:301].min()) > 700:
                        break
                    for s in (di, -di) if di else (0,):
                        there = np.roll(np.roll(land, dj, axis=0), s, axis=1)
                        far = np.where(there, np.minimum(far, d[:, None].astype(np.float32)), far)
            self._sea = far
        return self._sea

    def _count(self, c: Census) -> None:
        main, other = (c.b, c.a) if c.mix > 0.5 else (c.a, c.b)
        wm, wo = max(c.mix, 1 - c.mix), min(c.mix, 1 - c.mix)
        spec = main.block.grid.spec
        lats = spec["la1"] + spec["dlat"] * np.arange(361)
        lons = (spec["lo1"] + spec["dlon"] * np.arange(720) + 540.0) % 360.0 - 180.0
        # every piece of land once: fewer columns to a row the closer they crowd toward the poles; no ice caps
        thin = np.maximum(1, np.rint(1.0 / np.maximum(np.cos(np.radians(lats)), 0.05))).astype(int)
        jj, ii = np.nonzero(main.land[:, :720])
        ok = (lats[jj] < 75) & (lats[jj] > -57) & (ii % thin[jj] == 0)
        jj, ii = jj[ok], ii[ok]
        far = self.shore(main)
        sj, si = np.nonzero((far > 330.0) & (np.abs(lats)[:, None] < 62))
        ok = (sj % 2 == 0) & (si % (2 * thin[sj]) == 0)
        rows: dict[str, list] = {g: [] for g in KIND}
        for sea, J, I in ((False, jj, ii), (True, sj[ok], si[ok])):
            for q in range(0, len(J), 5000):
                j, i = J[q:q + 5000], I[q:q + 5000]
                cm, f2 = _cells(main, j, i)
                cover = cm["frac"] * wm
                if wo > 0.03 and other is not main:
                    cover = cover + _cells(other, j, i)[0]["frac"] * wo
                s = survey(cm, f2, cover)
                la, lo = lats[j], lons[i]
                el = astro.sun(c.at, la, lo)[1]
                if sea:
                    c.sea += _sea_rows(s, la, lo, el, c.at)
                    continue
                for g, r in _best_rows(s, la, lo, el, f2["orog"]).items():
                    rows[g] += r
        for g, r in rows.items():
            r.sort(key=lambda x: -x[0])
            day = _apart([x for x in r if x[4] > 3.0][:4000], 420.0, 36, 1700.0)
            night = _apart([x for x in r if x[4] <= 3.0][:2000], 900.0, 8)
            c.kinds[g] = day + night
        c.sea.sort(key=lambda x: -x[0])
        c.sea = _apart(c.sea, 900.0, 12)

    # -- a cloud to look at -----------------------------------------------------
    async def find(self, kind: str, t: float | None = None) -> dict:
        """Where a kind of cloud stands right now: up to a dozen places, each checked on the frame the browser will get.

        ``where``: "day" (they are in daylight), "night" (only the dark side has any), or "none".
        """
        t = time.time() if t is None else t
        c = await self.census(t)
        if kind not in c.found:
            await self._once(("find", kind, c.at), lambda: self._check(c, kind))
        spots = []
        for s in c.found.get(kind, []):
            az, el = astro.sun(t, s["lat"], s["lon"])
            spots.append({**s, "sunEl": round(float(el), 1)})
        day = [s for s in spots if s["sunEl"] > 2.0]
        return {"where": "day" if day else "night" if spots else "none", "spots": day or spots, "run": c.a.run, "at": c.at}

    async def ahead(self, kind: str, t: float | None = None) -> dict | None:
        """The next time and place a kind of cloud stands in daylight, within two days: for when there is none now."""
        t = time.time() if t is None else t
        for h in AHEAD:
            at = math.ceil((t + h * HOUR) / STEP) * STEP
            key = (kind, at)
            if key not in self._later:
                run, fa, fb, mix = self.around(at)
                self._later[key] = await self._once(("ahead", at, kind), lambda: self._glimpse(kind, at, run, fa, fb, mix))
                while len(self._later) > 60:
                    self._later.pop(next(iter(self._later)))
            if self._later[key]:
                return self._later[key]
        return None

    async def _glimpse(self, kind: str, at: float, run: str, fa: int, fb: int, mix: float) -> dict | None:
        c = self._future.get(at)
        if c is None or c.a.run != run:
            c = await self._take(at, run, fa, fb, mix, keep=False)
            self._future[at] = c
            while len(self._future) > 3:
                self._future.pop(next(iter(self._future)))
        base = "Cb" if kind == "mammatus" else kind
        for row in [r for r in c.kinds.get(base, []) if r[4] > 3.0][:6]:
            spot = await asyncio.get_running_loop().run_in_executor(self.sky.pool, self._look, c, kind, row)
            if spot:
                return {**spot, "t": at, "run": run, "sunEl": round(float(astro.sun(at, spot["lat"], spot["lon"])[1]), 1)}
        return None

    async def _check(self, c: Census, kind: str) -> None:
        loop, out = asyncio.get_running_loop(), []
        base = "Cb" if kind == "mammatus" else kind
        for row in c.kinds.get(base, []):
            spot = await loop.run_in_executor(self.sky.pool, self._look, c, kind, row)
            self.stats["checked"] += 1
            if spot:
                out.append(spot)
            if len(out) >= DOZEN or (len(out) >= 3 and row[4] <= 3.0):
                break
        # (the finest pouches first)
        c.found[kind] = sorted(out, key=lambda s: -s["mammatus"]) if kind == "mammatus" else out

    def _look(self, c: Census, kind: str, row) -> dict | None:
        """The frame at one of the candidates, as the browser will draw and name it."""
        _, lat, lon, _, _ = row
        lat, lon = float(lat), float(lon)
        if kind in ("Cb", "mammatus"):
            return self._stand_by(c, kind, lat, lon)
        head = self.head(c.main, lat, lon)
        ly = next((x for x in head["layers"] if x["genus"] == kind), None)
        if ly is None or _seen(kind, ly["cover"]) < 0.25 or (kind in ("Cu", "TCu", "Sc", "Ac") and ly["base"] < 300):
            return None
        return {"lat": lat, "lon": lon, "genus": kind, "base": ly["base"], "top": ly["top"], "cover": ly["cover"]}

    def _stand_by(self, c: Census, kind: str, lat: float, lon: float) -> dict | None:
        """For a thunderstorm: a place some twenty miles outside one, with the sun on the side that is seen."""
        rate = lambda s: (lambda x, y: float(SKY.bilinear(s.block.f2["cprat"], *_at(s, [_off(lat, lon, x, y)]))[0]) * 3600.0)  # noqa: E731
        sets = [SKY.storm_sites(lat, lon, s.valid // HOUR, rate(s), 110.0) for s in (c.main, c.b if c.main is c.a else c.a)]
        if 0.05 < c.mix < 0.95:          # (one that stands in both of the hours the sky is drawn between)
            sets[0] = [p for p in sets[0] if any(abs(p["x"] - q["x"]) + abs(p["y"] - q["y"]) < 0.5 for q in sets[1])]
        if not sets[0]:
            return None
        sun = float(astro.sun(c.at, lat, lon)[0])
        spots = []
        for q in sorted(sets[0], key=lambda q: -q["w"] - 0.1 * q["r"])[:6]:
            for a in range(0, 360, 30):
                for d in (26.0, 34.0):
                    x, y = q["x"] - d * math.sin(math.radians(a)), q["y"] - d * math.cos(math.radians(a))          # (from there the storm lies in direction a)
                    gap = min(math.hypot(p["x"] - x, p["y"] - y) for p in sets[0])
                    lit = 0.5 - 0.5 * math.cos(math.radians(a - sun))
                    spots.append((min(gap, 24.0) / 24.0 + 0.45 * lit + 0.2 * q["w"], x, y, d))
        spots.sort(key=lambda s: -s[0])
        for _, x, y, _ in spots[:8 if kind == "mammatus" else 3]:
            p = _off(lat, lon, x, y)
            if float(SKY.bilinear(c.main.land.astype(np.float32), *_at(c.main, [p]))[0]) < 0.5:
                continue
            head = self.head(c.main, *p)
            lid = 1.0
            for ly in head["layers"]:
                if ly["base"] < 6000 and ly["genus"] not in ("Cb", "TCu"):
                    lid *= 1.0 - ly["cover"]
            storms = [q for q in head["cells"] if 12.0 < math.hypot(q["x"], q["y"]) < 50.0 and q["w"] > 0.25]
            if not storms or lid < 0.3 or head["precip"]["kind"] != "none":
                continue
            q, mam = max(storms, key=lambda q: q["w"] - 0.012 * abs(math.hypot(q["x"], q["y"]) - 28.0)), head.get("mam")
            if kind == "mammatus":               # (only where the pouches can be seen, and facing them unless they are overhead)
                if not mam or mam["near"] < 0.35:
                    continue
                look = q if mam["over"] > 0.25 else mam
                return {"lat": round(p[0], 3), "lon": round(p[1], 3), "genus": "Cb", "base": q["base"], "top": q["top"], "cover": 1.0, "mammatus": round(mam["near"] + mam["over"], 2),
                        "face": round(math.degrees(math.atan2(look["x"], look["y"])) % 360.0), "km": round(math.hypot(q["x"], q["y"]), 1)}
            return {"lat": round(p[0], 3), "lon": round(p[1], 3), "genus": "Cb", "base": q["base"], "top": q["top"], "cover": 1.0,
                    "face": round(math.degrees(math.atan2(q["x"], q["y"])) % 360.0), "km": round(math.hypot(q["x"], q["y"]), 1), "mammatus": head["mammatus"]}
        return None

    def head(self, step: Step, lat: float, lon: float) -> dict:
        """What the browser will be told about the sky over a place at that hour."""
        blob = self.sky.world_frame(step, round(lat, 3), round(lon, 3))
        return SKY.unpack(blob)[0]


def _off(lat: float, lon: float, x: float, y: float) -> tuple[float, float]:
    """The place x km east and y km north of another."""
    return lat + y / 111.195, (lon + x / (111.195 * max(0.05, math.cos(math.radians(lat)))) + 540.0) % 360.0 - 180.0


def _at(step: Step, pts) -> tuple[np.ndarray, np.ndarray]:
    fi, fj = SKY.grid_index(step.block.grid, np.array([p[0] for p in pts]), np.array([p[1] for p in pts]))
    return (fi % 720.0).astype(np.float32), fj.astype(np.float32)


def _open(path: Path, run: str, fhr: int) -> Step:
    meta = json.loads((path / "ok.json").read_text())
    a = {f.stem: np.load(f, mmap_mode="r") for f in path.glob("*.npy")}
    f2 = {k[2:]: np.asarray(v) for k, v in a.items() if k.startswith("2_") and k != "2_land"}
    blk = SKY.Block(register_grid(meta["grid"]), WORLD, f2, levels=np.array(meta["levels"], np.int32), q={sp: a[f"q_{sp}"] for sp in SKY.SPECIES},
                    frac3=a["frac3"], tlev=np.array(meta["tlev"], np.int32), t=a["t"], wlev=np.array(meta["wlev"], np.int32), u=a["u"], v=a["v"])
    return Step(run, fhr, blk, np.asarray(a["2_land"]) > 0.5)


def _others(s: dict, r: int, below: bool) -> np.ndarray:
    """How much of the sky the other layers of each column cover: those below layer r, or those above it."""
    left = np.ones(s["kind"].shape[1], np.float32)
    for q in range(RUNS):
        if q == r:
            continue
        m = s["has"][q] & ((s["base"][q] < s["base"][r]) if below else (s["base"][q] > s["base"][r]))
        left = left * np.where(m, 1.0 - np.clip(s["cover"][q], 0, 1), 1.0)
    return 1.0 - left


def _best_rows(s: dict, lat, lon, el, orog) -> dict[str, list]:
    """The columns of a chunk that show each kind of cloud well: (score, lat, lon, layer, sun)."""
    out: dict[str, list] = {}
    light = np.interp(el, [-12, 0, 6, 18, 60], [0.25, 0.4, 0.95, 1.0, 0.85])
    hills = np.clip(orog / 1500.0, 0.0, 1.0) * 0.12
    for r in range(RUNS):
        if not s["has"][r].any():
            break
        under, over = _others(s, r, True), _others(s, r, False)
        for g, name in enumerate(KIND):
            m = s["kind"][r] == g
            if not m.any():
                continue
            see = _seen(name, s["cover"][r]) * np.clip(s["cover"][r] / np.maximum(s["own"][r], 0.01) - 0.4, 0, 0.6) / 0.6
            see = see * (1.0 - np.clip(under / 0.5, 0, 1) if name not in ("Cb", "TCu") else 1.0 - 0.6 * under)
            if name in ("Cu", "TCu", "Sc", "Ac"):
                see = see * np.interp(s["base"][r], [100, 600], [0.1, 1.0])        # (from below, not from inside)
            if name in ("Cu", "TCu", "Cb"):
                see = see * (1.0 - 0.7 * over)                       # (the sun should reach them)
            if name not in ("Ns", "Cb", "St", "Fg"):
                see = see * np.where(s["rain"] > 3e-3, 0.25, 1.0)
            score = np.where(m, see * light + hills * (see > 0.2), 0.0)
            idx = np.nonzero(score > 0.05)[0]
            if len(idx) > 150:
                idx = idx[np.argpartition(-score[idx], 150)[:150]]
            out.setdefault(name, []).extend((float(score[k]), float(lat[k]), float(lon[k]), r, float(el[k])) for k in idx)
    # thunderstorms: where the model counts them, under as little other cloud as may be
    lid = 1.0 - np.prod(np.where(s["has"] & (s["base"] < 6500), 1.0 - np.clip(s["cover"], 0, 1), 1.0), axis=0)
    score = s["storms"] * (1.0 - 0.8 * np.clip((lid - 0.3) / 0.6, 0, 1)) * light + hills * (s["storms"] > 0.2)
    idx = np.nonzero(score > 0.15)[0]
    out["Cb"] = [(float(score[k]), float(lat[k]), float(lon[k]), -1, float(el[k])) for k in idx]
    return out


def _sea_rows(s: dict, lat, lon, el, t) -> list:
    w = weather(s, t, lat, lon, el)
    return [(float(w["score"][k]), float(lat[k]), float(lon[k]), str(w["what"][k]), float(el[k])) for k in np.nonzero(w["score"] > 0.5)[0]]


# --------------------------------------------------------------------------- is this sky worth a trip?

def weather(s: dict, t: float, lat, lon, el, up=0.0) -> dict:
    """How good each sky is to stand under (0..1, weather and light together), and what is good about it.

    ``up``: how high above the ground one will arrive, m. Clouds are judged from there: a deck below is a sea of
    clouds, one above is a gray lid.
    """
    m = s["kind"].shape[1]
    lat, lon, el, up = (np.broadcast_to(np.asarray(x, np.float64), (m,)) for x in (lat, lon, el, up))
    kind = {g: (s["kind"] == i) & s["has"] for i, g in enumerate(KIND)}
    cov = lambda names, cond=True: 1.0 - np.prod(np.where(np.any([kind[g] for g in names], axis=0) & cond, 1.0 - np.clip(s["cover"], 0, 1), 1.0), axis=0)  # noqa: E731
    above = s["top"] > up[None] + 80.0               # (or all around one: cloud lying on the ground counts)
    deck = cov([g for g in KIND if g not in ("Ci", "Cs", "Cc")], above & (s["base"] < 6500))        # low and middle cloud overhead
    low = cov(["Fg", "St", "Sc", "Cu", "TCu", "Ns", "Cb"], above)
    high, cirro = cov(["Ci", "Cs", "Cc"]), cov(["Cc", "Ac"])
    under = cov(["Fg", "St", "Sc"], ~above)
    _, mel, lit, _ = astro.moon(t, lat, lon)
    dark, moonlit = el < -13, (mel > 0) & (lit > 0.25)
    wet, sight = s["rain"] > 3e-3, s["vis"]
    all_ = cov(KIND, above)
    rows = [
        ("storm", 1.0, np.any(kind["Cb"], axis=0) & (el > -6)),
        ("over", 0.9, (under > 0.8) & (deck < 0.3) & (up > 50)),
        ("showers", 0.85, wet & (deck < 0.75) & (el > 0) & (sight > 5000)),
        ("mackerel", 0.85, (cirro > 0.3) & (cirro < 0.9) & (low < 0.25) & (el > -5)),
        ("tails", 0.85, (cov(["Ci"]) > 0.2) & (cov(["Ci"]) < 0.9) & (low < 0.25) & (el > -5)),
        ("towers", 0.8, (cov(["TCu"]) > 0.12) & (el > -2)),
        ("stars", 0.75, dark & (all_ < 0.15) & ~moonlit),
        ("puffs", 0.7, (cov(["Cu", "Sc"], above) > 0.12) & (deck < 0.75) & (el > -2)),
        ("snow", 0.7, wet & (deck > 0.5) & (el > 2) & (sight > 5000) & (s.get("snowing", np.zeros(m)) > 0)),
        ("moonlight", 0.45, dark & (all_ < 0.4) & moonlit),
        ("clear", 0.25, el > -13),
    ]
    good, what = np.zeros(m), np.full(m, "", dtype=object)
    for name, v, ok in rows:
        ok = ok & (v > good)
        good, what = np.where(ok, v, good), np.where(ok, name, what)
    light = np.select([(el >= -4) & (el <= 10), dark & ~moonlit, (el > 10) & (el <= 25), el > 25, dark], [1.0, 0.8, 0.7, 0.4, 0.4], 0.75)
    # never: a solid lid overhead, a clouded night, or nothing to be seen for murk
    veto = ((deck > 0.82) & (what != "snow")) | (dark & (all_ > 0.4)) | ((sight < 3200) & (up < 50))
    score = np.where(veto, 0.0, 0.45 * good + 0.35 * light)
    return {"score": score, "weather": good, "light": light, "what": what, "deck": deck, "low": low, "high": high, "under": under, "veto": veto}

