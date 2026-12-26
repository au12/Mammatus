"""The orbits of the space station and the brightest satellites, for the Sky's night.

From CelesTrak (celestrak.org), who ask that nobody fetches the same list more often than it changes: twice a day at most,
and not again for hours after an error. The last good answer is kept on disk. When CelesTrak can't be had, the three with
names are asked for at a mirror. Working out where they are, and when they pass, is the browser's job (sky/orbits.js).
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import math
import os
import time
from datetime import datetime, timezone
from pathlib import Path

from .http import FetchError, get_json, get_text

log = logging.getLogger("mammatus.orbits")

LISTS = "https://celestrak.org/NORAD/elements/gp.php?GROUP={}&FORMAT=csv"
MIRROR = "https://tle.ivanstanojevic.me/api/tle/{}"
FRESH, WAIT, OLD = 12 * 3600, 3 * 3600, 7 * 86400        # s: good for; before trying again after an error; too old to go by
NAMED = {25544: "Space station", 48274: "Tiangong", 20580: "Hubble"}
# How bright each is at 1,000 km and half lit (magnitude). The lists don't say; these are from observers' tables.
BRIGHT = {25544: -1.8, 48274: 0.2, 20580: 1.9}
KINDS = (("SL-16", 2.8), ("BLUEBIRD", 2.2), ("BLUEWALKER", 2.2), ("LACROSSE", 2.8), ("ENVISAT", 3.2), ("ACS3", 2.6), ("CZ-2F", 3.0),
         ("CENTAUR", 3.4), ("ARIANE", 3.6), ("H-2A", 3.2), ("DELTA", 3.8), ("SL-3", 3.8), ("SL-14", 4.0), ("SL-8", 4.2), ("CZ-", 3.7))
DEFAULT = 4.0


def _bright(num: int, name: str) -> float:
    return BRIGHT.get(num) if num in BRIGHT else next((m for k, m in KINDS if k in name.upper()), DEFAULT)


def _epoch(s: str) -> float:
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()


def _row(name: str, num: int, launched: int, t: float, n: float, e: float, i: float, node: float, peri: float, m: float, b: float) -> dict | None:
    ok = all(math.isfinite(x) for x in (t, n, e, i, node, peri, m, b)) and 6.5 < n < 18 and 0 <= e < 0.6 and 0 <= i <= 180 and abs(b) < 1
    return {"name": NAMED.get(num) or name.strip()[:40], "id": num, "year": launched, "t": round(t, 3), "n": n, "e": e, "i": i, "node": node, "peri": peri,
            "m": m, "b": b, "m0": _bright(num, name), "named": num in NAMED} if ok else None


def parse_csv(text: str) -> list[dict]:
    """CelesTrak's CSV: one object a line, its elements under their standard names."""
    out = []
    for r in csv.DictReader(io.StringIO(text or "")):
        try:
            num = int(r["NORAD_CAT_ID"])
            row = _row(r["OBJECT_NAME"], num, int(str(r["OBJECT_ID"])[:4]), _epoch(r["EPOCH"]), float(r["MEAN_MOTION"]), float(r["ECCENTRICITY"]), float(r["INCLINATION"]),
                       float(r["RA_OF_ASC_NODE"]), float(r["ARG_OF_PERICENTER"]), float(r["MEAN_ANOMALY"]), float(r["BSTAR"]))
        except (KeyError, TypeError, ValueError):
            continue
        if row:
            out.append(row)
    return out


def parse_tle(name: str, a: str, b: str) -> dict | None:
    """The same out of a pair of element lines."""
    try:
        yy, day = int(a[18:20]), float(a[20:32])
        t = datetime(2000 + yy if yy < 57 else 1900 + yy, 1, 1, tzinfo=timezone.utc).timestamp() + (day - 1) * 86400
        drag = float(f"{a[53:54].strip()}.{a[54:59].strip()}e{a[59:61].strip()}") if a[54:59].strip() else 0.0
        launched = int(a[9:11])
        return _row(name, int(a[2:7]), (2000 if launched < 57 else 1900) + launched, t, float(b[52:63]), float("0." + b[26:33].strip()), float(b[8:16]), float(b[17:25]),
                    float(b[34:42]), float(b[43:51]), drag)
    except (ValueError, IndexError):
        return None


class OrbitService:
    def __init__(self, cache_dir: Path):
        self.path = Path(cache_dir) / "orbits.json"
        self._data: dict | None = None        # {"at": when it was fetched, "sats": [...]}
        self._tried = 0.0
        self._lock = asyncio.Lock()

    def _kept(self) -> dict | None:
        if self._data is None:
            try:
                d = json.loads(self.path.read_text())
                self._data = d if isinstance(d, dict) and isinstance(d.get("sats"), list) and d.get("at") else None
                self._tried = float(d.get("tried") or 0.0) if isinstance(d, dict) else 0.0
            except (OSError, ValueError):
                self._data = None
        return self._data

    async def get(self) -> dict:
        async with self._lock:
            d, now = self._kept(), time.time()
            if (d is None or now - d["at"] > FRESH) and now - self._tried > (WAIT if d else 900):
                self._tried = now
                sats = await self._fetch()
                if sats:
                    d = self._data = {"at": now, "tried": now, "sats": sats}
                    await asyncio.get_running_loop().run_in_executor(None, self._save, d)
        if d is None or now - d["at"] > OLD:
            return {"at": None, "sats": []}
        return {"at": int(d["at"]), "sats": d["sats"]}

    def _save(self, d: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps(d))
        os.replace(tmp, self.path)

    async def _fetch(self) -> list[dict]:
        by: dict[int, dict] = {}
        try:
            # (one after the other, once each: they block whoever hammers them)
            for r in parse_csv(await get_text(LISTS.format("visual"), retries=0, timeout=20)):
                by[r["id"]] = r
            for r in parse_csv(await get_text(LISTS.format("stations"), retries=0, timeout=20)):
                if r["id"] in NAMED:
                    by[r["id"]] = r
        except FetchError as exc:
            log.info("CelesTrak: %s", exc)
        for num in NAMED:
            if num not in by:
                try:
                    d = await get_json(MIRROR.format(num), retries=0, timeout=15)
                    r = parse_tle(str(d["name"]), str(d["line1"]), str(d["line2"])) if isinstance(d, dict) else None
                except (FetchError, KeyError) as exc:
                    log.info("orbit mirror: %s", exc)
                    continue
                if r:
                    by[num] = r
        # what is docked to a station is not a second light beside it
        home = [by[n] for n in (25544, 48274) if n in by]
        return [r for r in by.values() if r["id"] in NAMED or not any(abs(r["n"] - h["n"]) < 0.02 and abs(r["i"] - h["i"]) < 0.05 and abs(r["node"] - h["node"]) < 1.5 for h in home)]
