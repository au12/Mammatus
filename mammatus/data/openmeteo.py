"""Point forecasts from Open-Meteo: multi-model meteograms, soundings,
15-minute precipitation, elevation and place search.

The base URL is configurable so a self-hosted Open-Meteo container can be used.
Responses are cached briefly to stay well inside the free API's fair-use limits.
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from typing import Any

from .http import FetchError, get_json

log = logging.getLogger("mammatus.openmeteo")

METEOGRAM_VARS = [
    "temperature_2m", "dew_point_2m", "apparent_temperature", "relative_humidity_2m",
    "precipitation", "rain", "showers", "snowfall", "weather_code", "cloud_cover",
    "pressure_msl", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
    "freezing_level_height", "cape", "visibility",
]
LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 650, 600, 550,
          500, 450, 400, 350, 300, 250, 200, 150, 100]
LEVEL_VARS = ["temperature", "dew_point", "relative_humidity", "wind_speed", "wind_direction", "geopotential_height"]
SKY_LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150, 100]
SKY_LEVEL_VARS = ["cloud_cover", "temperature", "geopotential_height", "wind_speed", "wind_direction"]
SKY_SURFACE_VARS = ["temperature_2m", "dew_point_2m", "surface_pressure", "cape", "cloud_cover", "cloud_cover_low",
                    "cloud_cover_mid", "cloud_cover_high", "rain", "showers", "snowfall", "visibility"]
SURFACE_VARS = ["temperature_2m", "dew_point_2m", "surface_pressure", "wind_speed_10m",
                "wind_direction_10m", "cape", "convective_inhibition", "freezing_level_height"]


class RateLimited(FetchError):
    pass


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _num(v) -> float | None:
    """A finite number from upstream JSON, or None."""
    return float(v) if _is_num(v) else None


def _hourly(data) -> dict:
    h = data.get("hourly") if isinstance(data, dict) else None
    return h if isinstance(h, dict) else {}


def _series(h: dict, name: str, model: str) -> list:
    """One hourly column (plain or model-suffixed); anything but a finite number becomes None."""
    arr = h.get(name)
    if not isinstance(arr, list) or not arr:
        arr = h.get(f"{name}_{model}")
    if not isinstance(arr, list):
        return []
    return [x if _is_num(x) else None for x in arr]


class OpenMeteo:
    def __init__(self, base: str, geocode_base: str, api_key: str | None = None):
        self.base = base.rstrip("/")
        self.geocode_base = geocode_base.rstrip("/")
        self.key = api_key
        self._cache: dict[tuple, tuple[float, Any]] = {}
        self._locks: dict[tuple, asyncio.Lock] = {}
        self.calls = 0

    def configure(self, base: str | None = None, geocode_base: str | None = None, api_key: str | None = None):
        if base:
            self.base = base.rstrip("/")
        if geocode_base:
            self.geocode_base = geocode_base.rstrip("/")
        self.key = api_key or self.key

    async def _get(self, path: str, params: dict, ttl: float, base: str | None = None) -> Any:
        key = (base or self.base, path, tuple(sorted(params.items())))
        hit = self._cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            hit = self._cache.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
            q = dict(params)
            if self.key:
                q["apikey"] = self.key
            try:
                data = await get_json(f"{base or self.base}{path}", params=q, retries=1, timeout=30)
            except FetchError as exc:
                if exc.status == 429:
                    raise RateLimited("Open-Meteo rate limit reached. Try again later, or point Mammatus at a self-hosted Open-Meteo.", 429) from exc
                raise
            self.calls += 1
            if isinstance(data, list) and "," in str(params.get("latitude", "")):      # (several places at once)
                data = {"places": data}
            if not isinstance(data, dict):
                raise FetchError("unexpected response from Open-Meteo", 502)
            if data.get("error"):
                reason = data.get("reason")
                raise FetchError(reason if isinstance(reason, str) and reason else "Open-Meteo error", 400)
            self._cache[key] = (time.time(), data)
            if len(self._cache) > 600:
                for k, _ in sorted(self._cache.items(), key=lambda kv: kv[1][0])[:300]:
                    self._cache.pop(k, None)
            self._locks.pop(key, None)
            return data

    async def meteogram(self, lat: float, lon: float, models: list[str], elevation: float | None = None,
                        days: int = 16) -> dict:
        params = {
            "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "hourly": ",".join(METEOGRAM_VARS),
            # (unix times are the same in any zone: "auto" only makes the answer name the place's own)
            "models": ",".join(models), "timeformat": "unixtime", "timezone": "auto",
            "forecast_days": str(days), "past_hours": "6", "wind_speed_unit": "ms",
        }
        if elevation is not None:
            params["elevation"] = f"{elevation:.0f}"
        data = await self._get("/v1/forecast", params, ttl=900)
        return normalize_multi(data, models, METEOGRAM_VARS)

    async def sounding(self, lat: float, lon: float, model: str, days: int = 4) -> dict:
        hourly = [f"{v}_{p}hPa" for v in LEVEL_VARS for p in LEVELS] + SURFACE_VARS
        params = {
            "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "hourly": ",".join(hourly),
            "models": model, "timeformat": "unixtime", "timezone": "GMT",
            "forecast_days": str(days), "past_hours": "3", "wind_speed_unit": "ms",
        }
        data = await self._get("/v1/forecast", params, ttl=900)
        h = _hourly(data)

        def col(name: str) -> list:
            return _series(h, name, model)

        levels = {}
        for p in LEVELS:
            levels[str(p)] = {v: col(f"{v}_{p}hPa") for v in LEVEL_VARS}
        return {
            "lat": _num(data.get("latitude")), "lon": _num(data.get("longitude")), "elevation": _num(data.get("elevation")),
            "model": model, "time": col("time"), "levels": levels,
            "surface": {v: col(v) for v in SURFACE_VARS},
        }

    async def sky(self, lat: float, lon: float, model: str, days: int = 7) -> dict:
        """Cloud cover, temperature and wind by height for the Sky view fallback.

        Open-Meteo derives pressure-level cloud cover from relative humidity, so this is an
        estimate of where cloud is, not the model's own cloud water.
        """
        hourly = [f"{v}_{p}hPa" for v in SKY_LEVEL_VARS for p in SKY_LEVELS] + SKY_SURFACE_VARS
        params = {
            "latitude": f"{lat:.3f}", "longitude": f"{lon:.3f}", "hourly": ",".join(hourly),
            "models": model, "timeformat": "unixtime", "timezone": "GMT",
            "forecast_days": str(days), "past_hours": "6", "wind_speed_unit": "ms",
        }
        data = await self._get("/v1/forecast", params, ttl=1800)
        h = _hourly(data)

        def col(name: str) -> list:
            return _series(h, name, model)

        return {
            "lat": _num(data.get("latitude")), "lon": _num(data.get("longitude")), "elevation": _num(data.get("elevation")),
            "model": model, "time": col("time"), "plevels": [str(p) for p in SKY_LEVELS],
            "levels": {str(p): {v: col(f"{v}_{p}hPa") for v in SKY_LEVEL_VARS} for p in SKY_LEVELS},
            "surface": {v: col(v) for v in SKY_SURFACE_VARS},
        }

    async def cloud_layers(self, spots: list[tuple[float, float]]) -> tuple[list[dict], str | None]:
        """Cloud at three heights and rain, hour by hour for two days, at several places at once (see data/goodsky.py)."""
        from .goodsky import layers_of

        params = {
            "latitude": ",".join(f"{a:.2f}" for a, _ in spots), "longitude": ",".join(f"{b:.2f}" for _, b in spots),
            "hourly": "cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation",
            "forecast_days": "3", "timeformat": "unixtime", "timezone": "auto",
        }
        data = await self._get("/v1/forecast", params, ttl=1200)
        rows, tz = layers_of(data.get("places", data))
        if len(rows) != len(spots) or not rows[0]["time"]:
            raise FetchError("unexpected response from Open-Meteo", 502)
        return rows, tz

    async def minutely(self, lat: float, lon: float) -> dict:
        params = {
            "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "minutely_15": "precipitation,snowfall,weather_code",
            "forecast_minutely_15": "16", "timeformat": "unixtime", "timezone": "GMT",
        }
        return await self._get("/v1/forecast", params, ttl=600)

    async def elevation(self, lat: float, lon: float) -> float | None:
        try:
            data = await self._get("/v1/elevation", {"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}"}, ttl=86400)
        except FetchError:
            return None
        vals = data.get("elevation")
        v = vals[0] if isinstance(vals, list) and vals else None
        return _num(v) if _num(v) is not None and -500 <= v <= 9000 else None

    async def search(self, name: str, count: int = 8) -> list[dict]:
        data = await self._get("/v1/search", {"name": name, "count": str(count), "language": "en", "format": "json"},
                               ttl=3600, base=self.geocode_base)
        results = data.get("results")
        text = lambda v: v if isinstance(v, str) else None  # noqa: E731
        out = []
        for r in results if isinstance(results, list) else ():
            if not isinstance(r, dict):
                continue
            lat, lon = _num(r.get("latitude")), _num(r.get("longitude"))
            if lat is None or lon is None or abs(lat) > 90 or abs(lon) > 180:
                continue  # a result the map can't fly to
            out.append({
                "name": text(r.get("name")) or f"{lat:.2f}, {lon:.2f}", "admin1": text(r.get("admin1")),
                "country": text(r.get("country_code")), "lat": lat, "lon": lon, "elevation": _num(r.get("elevation")),
                "population": _num(r.get("population")), "tz": text(r.get("timezone")),
            })
        return out


def normalize_multi(data: dict, models: list[str], variables: list[str]) -> dict:
    """Split Open-Meteo's suffixed multi-model keys into {model: {var: [...]}}.

    Only list-valued series are kept, so an unexpected response shape degrades to fewer models."""
    data = data if isinstance(data, dict) else {}
    h = data.get("hourly")
    h = h if isinstance(h, dict) else {}
    out_models: dict[str, dict] = {}
    for m in models:
        series = {}
        for v in variables:
            arr = h.get(f"{v}_{m}")
            if arr is None and len(models) == 1:
                arr = h.get(v)
            if isinstance(arr, list):
                series[v] = [x if _is_num(x) else None for x in arr]
        if any(any(x is not None for x in arr) for arr in series.values()):
            out_models[m] = series
    times = h.get("time")
    tz = data.get("timezone")
    return {
        "tz": tz if isinstance(tz, str) and len(tz) < 64 else None,
        "lat": _num(data.get("latitude")), "lon": _num(data.get("longitude")), "elevation": _num(data.get("elevation")),
        "time": [t if _is_num(t) else None for t in times] if isinstance(times, list) else [], "models": out_models,
    }
