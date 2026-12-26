"""Will it be a sky worth going outside for? A colorful sunset, a clear dark night, the aurora.

One set of rules for the sentence the Sky view says after *Sunset* and for the nudge people can switch on, so the two never
disagree. The light that paints a cloud from below has skimmed the ground a long way off: about 210 miles for cloud at
30,000 feet, 150 for 15,000. So the rule looks there, along the way to the sunset, and not only up.
"""

from __future__ import annotations

import math
import time

from . import astro
from .aurora import magnetic_latitude, oval_edge

HOUR = 3600.0
PATH_KM = (160.0, 280.0, 400.0)        # 100, 175 and 250 miles toward the sunset
COLORFUL, SOME = 0.6, 0.35             # the odds at which it is called a colorful one, and at which some color is likely
FAINT = 4.3                            # degrees of latitude the lights can stand off and still show over the horizon
SIDES = ("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")


def smooth(a: float, b: float, x: float) -> float:
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def side(azimuth: float) -> str:
    return SIDES[int(round((azimuth % 360.0) / 45.0)) % 8]


def _at(series: dict | None, name: str, t: float) -> float | None:
    """An hourly value at a moment, between its two hours."""
    if not series:
        return None
    ts, v = series.get("time") or [], series.get(name) or []
    for i in range(len(ts) - 1):
        if ts[i] <= t < ts[i + 1] and i + 1 < len(v) and v[i] is not None and v[i + 1] is not None:
            return v[i] + (v[i + 1] - v[i]) * (t - ts[i]) / (ts[i + 1] - ts[i])
    return None


def sunset_odds(home: dict, path: list[dict]) -> float:
    """0..1 that a sunset has strong color. home and each spot of the path: cloud in percent at low, mid, high; rain in mm."""
    mid, high = home.get("mid") or 0.0, home.get("high") or 0.0
    canvas = 100.0 * (1.0 - (1.0 - 0.8 * mid / 100.0) * (1.0 - high / 100.0))
    k = smooth(14.0, 32.0, canvas) * (1.0 - 0.45 * smooth(82.0, 100.0, canvas)) * (1.0 - 0.7 * smooth(85.0, 100.0, mid))
    k *= (1.0 - smooth(35.0, 75.0, home.get("low") or 0.0)) * (0.3 if (home.get("rain") or 0.0) > 0.1 else 1.0)
    ways = [(1.0 - smooth(25.0, 60.0, p.get("low") or 0.0)) * (1.0 - 0.6 * smooth(60.0, 95.0, p.get("mid") or 0.0)) for p in path]
    return k * (sum(ways) / len(ways) if ways else 0.7)


def dark_window(series: dict, lat: float, lon: float, now: float) -> tuple[float, float] | None:
    """The first stretch of three hours or more tonight that is clear, dark and without a bright moon."""
    ts, cloud = series.get("time") or [], series.get("cloud") or []
    start = None
    for i, t in enumerate(ts):
        if t < now - 1800 or t > now + 20 * HOUR:
            continue
        ok = i < len(cloud) and cloud[i] is not None and cloud[i] < 15.0 and float(astro.sun(t, lat, lon)[1]) < -14.0
        if ok:
            m = astro.moon(t, lat, lon)
            ok = float(m[1]) < 0.0 or float(m[2]) < 0.25
        if ok and start is None:
            start = t
        if not ok and start is not None:
            if t - start >= 3 * HOUR:
                return start, t - HOUR
            start = None
    return (start, ts[-1]) if start is not None and ts and ts[-1] - start >= 3 * HOUR else None


class GoodSkies:
    """The outlook for tonight at a place, from Open-Meteo's cloud at three heights there and along the way to the sunset."""

    def __init__(self, om, aurora):
        self.om = om
        self.aurora = aurora

    async def clouds(self, lat: float, lon: float, sunset: float | None) -> tuple[list[dict], str | None]:
        spots = [(lat, lon)]
        if sunset is not None:
            az = float(astro.sun(sunset, lat, lon)[0])
            spots += [astro.ahead(lat, lon, az, km) for km in PATH_KM]
        return await self.om.cloud_layers(spots)

    async def tonight(self, lat: float, lon: float, now: float | None = None, want=("sunset", "dark", "aurora")) -> dict:
        now = time.time() if now is None else now
        out: dict = {"at": int(now)}
        sunset = astro.crossing(now - 1200, lat, lon, -0.27, False)
        if sunset is not None and sunset - now > 23 * HOUR:
            sunset = None
        series, tz = await self.clouds(lat, lon, sunset if "sunset" in want else None)
        out["tz"] = tz
        home = series[0]
        if "sunset" in want and sunset is not None:
            read = lambda s: {k: _at(s, k, sunset + 300) for k in ("low", "mid", "high", "rain")}  # noqa: E731
            h, path = read(home), [read(s) for s in series[1:]]
            if h["high"] is not None:
                out["sunset"] = {"t": int(sunset), "az": round(float(astro.sun(sunset, lat, lon)[0])), "odds": round(sunset_odds(h, path), 2),
                                 "low": round(h["low"] or 0), "mid": round(h["mid"] or 0), "high": round(h["high"] or 0),
                                 "way": round(max((p["low"] or 0) for p in path)) if path else None}
        if "dark" in want:
            w = dark_window(home, lat, lon, now)
            if w:
                out["dark"] = {"from": int(w[0]), "to": int(w[1])}
        if "aurora" in want:
            a = await self._lights(lat, lon, home, now)
            if a:
                out["aurora"] = a
        return out

    async def _lights(self, lat: float, lon: float, home: dict, now: float) -> dict | None:
        ml = abs(float(magnetic_latitude(lat, lon)))
        if ml < 44.0:                                    # (even the greatest storms leave these out)
            return None
        best = None
        for r in await self.aurora.forecast():
            for t in (r["t"], r["t"] + 5400):
                if not now - 1800 < t < now + 18 * HOUR or float(astro.sun(t, lat, lon)[1]) > -10.0:
                    continue
                gap, cloud = oval_edge(r["kp"]) - ml, _at(home, "cloud", t)
                if gap > FAINT or cloud is None or cloud > 40.0:
                    continue
                k = r["kp"] - 0.02 * cloud
                if best is None or k > best["k"]:
                    best = {"k": k, "t": int(t), "kp": round(r["kp"], 1), "over": gap < 0.5, "way": "south" if lat < 0 else "north"}
        if best:
            best.pop("k")
        return best


def _clean(v) -> list:
    return [float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None for x in v] if isinstance(v, list) else []


def layers_of(data) -> tuple[list[dict], str | None]:
    """Open-Meteo's answer for several places at once, as [{time, low, mid, high, cloud, rain}], and the first one's zone."""
    rows = data if isinstance(data, list) else [data]
    names = {"low": "cloud_cover_low", "mid": "cloud_cover_mid", "high": "cloud_cover_high", "cloud": "cloud_cover", "rain": "precipitation"}
    out = []
    for r in rows:
        h = r.get("hourly") if isinstance(r, dict) else None
        h = h if isinstance(h, dict) else {}
        ts = [int(t) for t in h.get("time") or [] if isinstance(t, (int, float))]
        out.append({"time": ts, **{k: _clean(h.get(v)) for k, v in names.items()}})
    tz = rows[0].get("timezone") if rows and isinstance(rows[0], dict) else None
    return out, tz if isinstance(tz, str) else None

