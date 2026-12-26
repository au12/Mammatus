"""HTTP API: data (catalog, runs, frames, radar, satellite, alerts, points),
per-user resources (saved points, notification rules, push devices) and admin."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import __version__
from .alerts import DEFAULT_RULE_MODELS, METRICS, clean_rule_params, push_endpoint_allowed
from .auth import CurrentUser, require_admin, require_user
from .config import settings
from .data.aurora import ATTRIBUTION as AURORA_SOURCE
from .data.catalog import (
    COLORMAPS, METEOGRAM_MODELS, PRODUCT_INDEX, PRODUCTS, REGIONS, SOUNDING_MODELS, VARS, var_models,
)
from .data.derive import NotAvailable
from .data.http import FetchError
from .data import planet as PLANET
from .data import sky as SKY
from .data import terrain as TERRAIN
from .data.models import REGISTRY
from .data.openmeteo import RateLimited
from .data.satellite import ATTRIBUTION as SAT_ATTRIBUTION, PRODUCTS as SAT_PRODUCTS
from .db import get_db
from .security import RateLimiter, new_token, token_digest

log = logging.getLogger("mammatus.api")
router = APIRouter(prefix="/api")

# Ids are SQLite integers: anything outside this range is a bad request, not a server error.
Id = Annotated[int, Path(ge=1, le=2**62)]

IMMUTABLE = "private, max-age=31536000, immutable"


def svc(request: Request):
    return request.app.state.svc


def _frame_response(path, etag: str, request: Request) -> Response:
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": IMMUTABLE})
    return FileResponse(
        path, media_type="application/octet-stream",
        headers={"Content-Encoding": "gzip", "Cache-Control": IMMUTABLE, "ETag": etag, "Vary": "Cookie"},
    )


def _upstream_error(exc: Exception) -> HTTPException:
    if isinstance(exc, RateLimited):
        return HTTPException(429, str(exc))
    if isinstance(exc, NotAvailable):
        return HTTPException(404, str(exc))
    return HTTPException(502, f"Upstream data source error: {exc}")


# --------------------------------------------------------------------------- catalog & runs

@router.get("/catalog")
def catalog(request: Request, user: CurrentUser = Depends(require_user)):
    s = svc(request)
    enabled = tuple(m.id for m in s.runs.models)
    models = []
    for mid in enabled:
        m = REGISTRY[mid]
        models.append({"id": m.id, "name": m.name, "short": m.short, "desc": m.desc, "kind": m.kind,
                       "color": m.color, "cycleHours": m.cycle_hours, "attribution": m.attribution})
    products = [p.client(enabled) for p in PRODUCTS]
    return {
        "version": __version__,
        "models": models,
        "products": [p for p in products if p["models"]],
        "colormaps": COLORMAPS,
        "vars": {k: {"name": v.name, "units": v.units, "kind": v.kind, "method": v.method}
                 for k, v in VARS.items() if not v.internal},
        "regions": REGIONS,
        "meteogramModels": METEOGRAM_MODELS,
        "soundingModels": SOUNDING_MODELS,
        "satellite": [{"id": k, **v} for k, v in SAT_PRODUCTS.items()],
        "satAttribution": SAT_ATTRIBUTION,
        "metrics": {k: {"label": v["label"], "unit": v["unit"], "agg": v["agg"]} for k, v in METRICS.items()},
        "sky": {"models": [m for m in ("hrrr", "rrfs", "gfs") if m in enabled],
                "estimated": [{"id": k, "name": v} for k, v in SKY.ESTIMATED_MODELS.items()],
                "terrain": s.terrain.enabled, "planet": s.planet.enabled},
        "tz": settings.display_tz,
        "vapid": s.vapid.public_b64,
    }


@router.get("/runs")
def runs(request: Request, user: CurrentUser = Depends(require_user)):
    s = svc(request)
    return {"runs": s.runs.snapshot(), "now": time.time()}


@router.get("/frame/{model}/{run}/{var}/{fhr}")
async def frame(model: str, run: str, var: str, fhr: int, request: Request, lod: int = Query(0, ge=0, le=2),
                user: CurrentUser = Depends(require_user)):
    s = svc(request)
    if model not in REGISTRY or model not in s.models_enabled:
        raise HTTPException(404, "Unknown model")
    if var not in VARS or model not in var_models(var):
        raise HTTPException(404, "Variable not available for this model")
    if not re.fullmatch(r"\d{10}", run) or not (0 <= fhr <= 400) or lod not in (0, 1, 2):
        raise HTTPException(400, "Bad request")
    steps = s.runs.steps(model, run)
    if not steps:
        raise HTTPException(404, "Run not available")
    if fhr not in steps and not VARS[var].static:
        raise HTTPException(404, "Forecast hour not published yet")
    try:
        info = await s.frames.get(model, run, var, fhr, lod)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)
    return _frame_response(info.path, info.etag, request)


# --------------------------------------------------------------------------- observations

@router.get("/aurora/times")
async def aurora_times(request: Request, user: CurrentUser = Depends(require_user)):
    """The aurora as a map: one, for the next half hour or so."""
    f = await svc(request).aurora.frame()
    return {"times": [time.strftime("%Y%m%d-%H%M%S", time.gmtime(f[1]))] if f else [], "src": AURORA_SOURCE}


@router.get("/aurora/frame/{stamp}")
async def aurora_frame(stamp: str, request: Request, user: CurrentUser = Depends(require_user)):
    f = await svc(request).aurora.frame()
    if not f:
        raise HTTPException(503, "NOAA's aurora data isn't in right now")
    return Response(f[0], media_type="application/octet-stream", headers={"Content-Encoding": "gzip", "Cache-Control": "private, max-age=120", "Vary": "Accept-Encoding"})


@router.get("/radar/times")
async def radar_times(request: Request, hours: float = Query(2.0, ge=0.5, le=4), user: CurrentUser = Depends(require_user)):
    try:
        return {"times": await svc(request).radar.times(hours=hours), "src": "NOAA/NSSL MRMS"}
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/radar/frame/{stamp}")
async def radar_frame(stamp: str, request: Request, lod: int = Query(0, ge=0, le=2), user: CurrentUser = Depends(require_user)):
    if lod not in (0, 1, 2):
        raise HTTPException(400, "Bad lod")
    try:
        path = await svc(request).radar.frame(stamp, 0)
        path = svc(request).radar.path(stamp, lod)
    except ValueError:
        raise HTTPException(400, "Bad radar time")
    except FetchError as exc:
        raise _upstream_error(exc)
    st = path.stat()
    return _frame_response(path, f'"r{int(st.st_mtime)}-{st.st_size}"', request)


@router.get("/sat/{product}/times")
async def sat_times(product: str, request: Request, count: int = Query(12, ge=1, le=48),
                    user: CurrentUser = Depends(require_user)):
    try:
        return {"times": await svc(request).sat.times(product, count), "attribution": SAT_ATTRIBUTION}
    except ValueError:
        raise HTTPException(404, "Unknown product")
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/sat/{product}/{stamp}.webp")
async def sat_image(product: str, stamp: str, request: Request, user: CurrentUser = Depends(require_user)):
    try:
        path = await svc(request).sat.image(product, stamp)
    except ValueError:
        raise HTTPException(400, "Bad request")
    except FetchError as exc:
        raise _upstream_error(exc)
    return FileResponse(path, media_type="image/webp", headers={"Cache-Control": IMMUTABLE})


# The lightning routes are async on purpose: they wake the ingest loop (an asyncio.Event) and read state
# that loop changes, which is only safe on the event loop's own thread (a plain def runs on a worker thread).
@router.get("/lightning/status")
async def lightning_status(request: Request, user: CurrentUser = Depends(require_user)):
    s = svc(request).lightning
    if not s.enabled:
        return JSONResponse({"enabled": False}, headers={"Cache-Control": "no-store"})
    return JSONResponse(s.status(), headers={"Cache-Control": "no-store"})


@router.get("/lightning/chunk/{t0}")
async def lightning_chunk(t0: int, request: Request, after: float | None = Query(None),
                          user: CurrentUser = Depends(require_user)):
    s = svc(request).lightning
    if not s.enabled:
        raise HTTPException(404, "Lightning is turned off on this server")
    now = time.time()
    if t0 > now + 600 or t0 < now - 7 * 3600:
        raise HTTPException(404, "Outside the lightning history")
    try:
        blob, final = s.chunk(t0, after)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    headers = {"Content-Encoding": "gzip", "X-Final": "1" if final else "0",
               "Cache-Control": IMMUTABLE if final else "no-store"}
    return Response(blob, media_type="application/octet-stream", headers=headers)


@router.get("/fronts")
async def fronts(request: Request, user: CurrentUser = Depends(require_user)):
    try:
        data = await svc(request).fronts.sets()
    except FetchError as exc:
        raise _upstream_error(exc)
    return JSONResponse(data, headers={"Cache-Control": "private, max-age=300"})


@router.get("/alerts")
async def alerts(request: Request, user: CurrentUser = Depends(require_user)):
    try:
        items = await svc(request).nws.active()
    except FetchError as exc:
        raise _upstream_error(exc)
    return JSONResponse({"alerts": items, "updated": time.time()}, headers={"Cache-Control": "private, max-age=60"})


@router.get("/alerts/detail")
async def alert_detail(request: Request, id: str = Query(..., max_length=300), user: CurrentUser = Depends(require_user)):
    if not re.fullmatch(r"[A-Za-z0-9:._\-/]+", id):
        raise HTTPException(400, "Bad id")
    try:
        return await svc(request).nws.detail(id)
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/alerts/point")
async def alerts_point(request: Request, lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
                       user: CurrentUser = Depends(require_user)):
    try:
        return {"alerts": await svc(request).nws.at_point(lat, lon)}
    except FetchError as exc:
        raise _upstream_error(exc)


# --------------------------------------------------------------------------- point forecasts

def _model_ids(raw: str | None, allowed: list[dict]) -> list[str]:
    ids = [m["id"] for m in allowed]
    if not raw:
        return ids
    wanted = [m for m in raw.split(",") if m in ids]
    return wanted or ids


def _in_conus(lat: float, lon: float) -> bool:
    return 20 <= lat <= 54 and -135 <= lon <= -60


@router.get("/point/meteogram")
async def meteogram(request: Request, lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
                    elev: float | None = Query(None, ge=-500, le=9000), models: str | None = None,
                    user: CurrentUser = Depends(require_user)):
    allowed = [m for m in METEOGRAM_MODELS if not m.get("region") or _in_conus(lat, lon)]
    try:
        return await svc(request).om.meteogram(lat, lon, _model_ids(models, allowed), elevation=elev)
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/point/sounding")
async def sounding(request: Request, lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
                   model: str = "ncep_gfs025", user: CurrentUser = Depends(require_user)):
    ids = {m["id"]: m for m in SOUNDING_MODELS}
    if model not in ids:
        raise HTTPException(400, "Unknown sounding model")
    days = max(2, min(7, int(round(ids[model]["days"]))))
    try:
        return await svc(request).om.sounding(lat, lon, model, days=days)
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/point/terrain")
async def terrain(request: Request, lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180),
                  user: CurrentUser = Depends(require_user)):
    """Model terrain heights at a point vs. the real (90 m DEM) elevation."""
    s = svc(request)
    out: dict = {"dem": await s.om.elevation(lat, lon), "models": {}}
    for mid in ("hrrr", "rrfs", "gfs"):
        if mid not in s.models_enabled:
            continue
        info = s.runs.latest(mid)
        if not info:
            continue
        try:
            data, grid = await s.frames.values(mid, info.run, "orog", info.steps[0])
            val = sample_grid(data[0], grid, lat, lon)
            if val is not None:
                out["models"][mid] = round(val, 1)
        except Exception as exc:
            log.debug("terrain %s failed: %s", mid, exc)
    return out


def sample_grid(arr, grid, lat: float, lon: float) -> float | None:
    import numpy as np

    from .data.grib import lambert_forward

    s = grid.spec
    if s["type"] == "latlon":
        i = (((lon - s["lo1"]) % 360.0) / s["dlon"]) if s["dlon"] > 0 else (lon - s["lo1"]) / s["dlon"]
        j = (lat - s["la1"]) / s["dlat"]
    else:
        i, j = lambert_forward(lat, lon, s)
        i, j = float(i), float(j)
    ii, jj = int(round(i)), int(round(j))
    if 0 <= jj < arr.shape[0]:
        ii = ii % arr.shape[1] if s["type"] == "latlon" and abs(abs(s["dlon"]) * s["ni"] - 360) < 1e-6 else ii
        if 0 <= ii < arr.shape[1]:
            v = float(arr[jj, ii])
            return v if np.isfinite(v) else None
    return None


# --------------------------------------------------------------------------- sky view

def _sky_response(blob: bytes, max_age: int) -> Response:
    return Response(blob, media_type="application/octet-stream",
                    headers={"Content-Encoding": "gzip", "Cache-Control": f"private, max-age={max_age}", "Vary": "Cookie"})


@router.get("/sky/frame/{model}/{run}/{fhr}")
async def sky_frame(model: str, run: str, fhr: int, request: Request,
                    lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                    detail: int = Query(1, ge=0, le=1), user: CurrentUser = Depends(require_user)):
    """The box of atmosphere above a point for one model hour (cloud water, layers, wind, terrain)."""
    s = svc(request)
    # (gfs05: the same global forecast on a coarser grid, for the skies people are taken to; every third hour of it)
    listed = "gfs" if model == "gfs05" else model
    if model not in SKY.SKY_MODELS or listed not in s.models_enabled:
        raise HTTPException(404, "No sky data from this model")
    if not re.fullmatch(r"\d{10}", run) or not (0 <= fhr <= 400) or (model == "gfs05" and fhr % 3):
        raise HTTPException(400, "Bad request")
    steps = s.runs.steps(listed, run)
    if not steps:
        raise HTTPException(404, "Run not available")
    if fhr not in steps:
        raise HTTPException(404, "Forecast hour not published yet")
    try:
        blob = await s.sky.frame(model, run, fhr, lat, lon, detail)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)
    return _sky_response(blob, 3600)


@router.get("/sky/estimated")
async def sky_estimated(request: Request, lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                        t: float = Query(..., ge=0, le=4e9), model: str = "ecmwf_ifs025",
                        user: CurrentUser = Depends(require_user)):
    """The same box estimated from humidity-derived cloud cover (Open-Meteo), for models without cloud water."""
    if model not in SKY.ESTIMATED_MODELS:
        raise HTTPException(400, "Unknown model")
    try:
        blob = await svc(request).sky.estimated(model, t, lat, lon)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)
    return _sky_response(blob, 900)


# -- other skies: where a cloud stands right now, and trips to skies worth seeing (data/planet.py, data/trips.py)

SKY_KINDS = (*PLANET.KIND, "mammatus")


@router.get("/sky/planet")
async def sky_planet(request: Request, user: CurrentUser = Depends(require_user)):
    """Somebody is about to ask for one: has the world's clouds counted in the background."""
    s = svc(request)
    if s.planet.enabled:
        s.planet.wake()
    return {"on": s.planet.enabled}


@router.get("/sky/find/{kind}")
async def sky_find(kind: str, request: Request, ahead: bool = False, user: CurrentUser = Depends(require_user)):
    """Where a kind of cloud stands right now, or (ahead) the next time it does in daylight."""
    s = svc(request)
    if kind not in SKY_KINDS:
        raise HTTPException(404, "No such cloud")
    if not s.planet.enabled:
        raise HTTPException(404, "The global model (GFS) is turned off on this server")
    try:
        return {"next": await s.planet.ahead(kind)} if ahead else await s.planet.find(kind)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)


class SurpriseIn(BaseModel):
    want: Literal["stars", "sunset", "aurora"] | None = None


@router.post("/sky/surprise")
async def sky_surprise(body: SurpriseIn, request: Request, user: CurrentUser = Depends(require_user)):
    """The next trip from this person's deck, or the best one there is of a particular kind."""
    s = svc(request)
    if not s.planet.enabled:
        raise HTTPException(404, "The global model (GFS) is turned off on this server")
    try:
        return await (s.trips.pick(user.id, body.want) if body.want else s.trips.deal(user.id))
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)


@router.get("/sky/aurora")
async def sky_aurora(request: Request, user: CurrentUser = Depends(require_user)):
    """The aurora over the whole Earth, and the outlook for the next three days."""
    return _sky_response(await svc(request).aurora.packed(), 300)


@router.get("/sky/outlook")
async def sky_outlook(request: Request, lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                      user: CurrentUser = Depends(require_user)):
    """Tonight at a place: the odds of a colorful sunset, a stretch of clear dark sky, the aurora."""
    try:
        return await svc(request).skies.tonight(lat, lon)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)


@router.get("/sky/satellites")
async def sky_satellites(request: Request, user: CurrentUser = Depends(require_user)):
    """The orbits of the space station and the brightest satellites; the browser works out the rest."""
    return await svc(request).orbits.get()


@router.get("/sky/terrain")
async def sky_terrain(request: Request, lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                      size: int = Query(TERRAIN.SIZES[-1]), user: CurrentUser = Depends(require_user)):
    """The real ground around a point: three nested height grids (see data/terrain.py). It never changes."""
    if size not in TERRAIN.SIZES:
        raise HTTPException(400, "Unsupported terrain size")
    try:
        blob = await svc(request).terrain.patch(lat, lon, size)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)
    resp = _sky_response(blob, 30 * 86400)
    resp.headers["Cache-Control"] += ", immutable"
    return resp


@router.get("/sky/cover")
async def sky_cover(request: Request, lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                    user: CurrentUser = Depends(require_user)):
    """What the land around a point is covered with: water, trees, bare ground, buildings (see data/landcover.py)."""
    try:
        blob = await svc(request).cover.patch(lat, lon)
    except (NotAvailable, FetchError) as exc:
        raise _upstream_error(exc)
    resp = _sky_response(blob, 30 * 86400)
    resp.headers["Cache-Control"] += ", immutable"
    return resp


@router.get("/sky/observed")
async def sky_observed(request: Request, lat: float = Query(..., ge=-89, le=89), lon: float = Query(..., ge=-180, le=180),
                       user: CurrentUser = Depends(require_user)):
    """Cloud bases measured at the nearest airports, to check the model against."""
    try:
        return {"stations": await svc(request).sky.observed(lat, lon)}
    except FetchError as exc:
        raise _upstream_error(exc)


@router.get("/geocode")
async def geocode(request: Request, q: str = Query(..., min_length=2, max_length=80), user: CurrentUser = Depends(require_user)):
    try:
        return {"results": await svc(request).om.search(q)}
    except FetchError as exc:
        raise _upstream_error(exc)


# --------------------------------------------------------------------------- saved points

class PointIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    elev: float | None = Field(default=None, ge=-500, le=9000)


class PointPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    elev: float | None = Field(default=None, ge=-500, le=9000)
    sort: int | None = Field(default=None, ge=-1_000_000, le=1_000_000)


def _point_out(r: dict) -> dict:
    return {"id": r["id"], "name": r["name"], "lat": r["lat"], "lon": r["lon"], "elev": r["elev_m"], "sort": r["sort"]}


@router.get("/points")
def list_points(user: CurrentUser = Depends(require_user)):
    rows = get_db().all("SELECT * FROM points WHERE user_id=? ORDER BY sort, id", (user.id,))
    return [_point_out(r) for r in rows]


@router.post("/points")
async def add_point(body: PointIn, request: Request, user: CurrentUser = Depends(require_user)):
    db = get_db()
    count = db.one("SELECT COUNT(*) n FROM points WHERE user_id=?", (user.id,))["n"]
    if count >= 100:
        raise HTTPException(400, "You can save up to 100 points.")
    elev = body.elev
    if elev is None:
        elev = await svc(request).om.elevation(body.lat, body.lon)
    pid = db.insert(
        "INSERT INTO points(user_id, name, lat, lon, elev_m, sort, created_at) VALUES(?,?,?,?,?,?,?)",
        (user.id, body.name.strip(), round(body.lat, 5), round(body.lon, 5), elev, count, int(time.time())),
    )
    return _point_out(db.one("SELECT * FROM points WHERE id=?", (pid,)))


@router.patch("/points/{pid}")
def update_point(pid: Id, body: PointPatch, user: CurrentUser = Depends(require_user)):
    db = get_db()
    row = db.one("SELECT * FROM points WHERE id=? AND user_id=?", (pid, user.id))
    if not row:
        raise HTTPException(404, "Not found")
    if body.name is not None:
        db.execute("UPDATE points SET name=? WHERE id=?", (body.name.strip(), pid))
    if "elev" in body.model_fields_set:
        db.execute("UPDATE points SET elev_m=? WHERE id=?", (body.elev, pid))
    if body.sort is not None:
        db.execute("UPDATE points SET sort=? WHERE id=?", (body.sort, pid))
    return _point_out(db.one("SELECT * FROM points WHERE id=?", (pid,)))


@router.delete("/points/{pid}")
def delete_point(pid: Id, user: CurrentUser = Depends(require_user)):
    get_db().execute("DELETE FROM points WHERE id=? AND user_id=?", (pid, user.id))
    return {"ok": True}


# --------------------------------------------------------------------------- notification rules

RULE_KINDS = ("nws", "threshold", "precip_soon", "run", "good_skies")


class RuleIn(BaseModel):
    kind: str
    pointId: int | None = Field(default=None, ge=1, le=2**62)
    params: dict = Field(default_factory=dict)
    enabled: bool = True


def _validate_rule(body: RuleIn, user: CurrentUser) -> dict:
    if body.kind not in RULE_KINDS:
        raise HTTPException(400, "Unknown rule type")
    raw = body.params or {}
    try:
        if len(json.dumps(raw, allow_nan=False)) > 2000:
            raise HTTPException(400, "Rule too large")
    except (ValueError, TypeError):
        raise HTTPException(400, "Bad rule parameters")
    if body.kind in ("nws", "threshold", "precip_soon", "good_skies"):
        if not body.pointId or not get_db().one("SELECT 1 x FROM points WHERE id=? AND user_id=?", (body.pointId, user.id)):
            raise HTTPException(400, "Pick one of your saved points")
    try:
        return clean_rule_params(body.kind, raw)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.get("/rules")
def list_rules(user: CurrentUser = Depends(require_user)):
    rows = get_db().all("SELECT * FROM rules WHERE user_id=? ORDER BY id", (user.id,))
    return [{"id": r["id"], "kind": r["kind"], "pointId": r["point_id"], "params": json.loads(r["params"]),
             "enabled": bool(r["enabled"])} for r in rows]


@router.post("/rules")
def add_rule(body: RuleIn, user: CurrentUser = Depends(require_user)):
    p = _validate_rule(body, user)
    db = get_db()
    if db.one("SELECT COUNT(*) n FROM rules WHERE user_id=?", (user.id,))["n"] >= 50:
        raise HTTPException(400, "You can have up to 50 alerts.")
    rid = db.insert(
        "INSERT INTO rules(user_id, kind, point_id, params, enabled, created_at) VALUES(?,?,?,?,?,?)",
        (user.id, body.kind, body.pointId, json.dumps(p), int(body.enabled), int(time.time())),
    )
    return {"id": rid}


@router.put("/rules/{rid}")
def update_rule(rid: Id, body: RuleIn, user: CurrentUser = Depends(require_user)):
    p = _validate_rule(body, user)
    db = get_db()
    if not db.one("SELECT 1 x FROM rules WHERE id=? AND user_id=?", (rid, user.id)):
        raise HTTPException(404, "Not found")
    db.execute("UPDATE rules SET kind=?, point_id=?, params=?, enabled=?, state='{}' WHERE id=?",
               (body.kind, body.pointId, json.dumps(p), int(body.enabled), rid))
    return {"ok": True}


@router.delete("/rules/{rid}")
def delete_rule(rid: Id, user: CurrentUser = Depends(require_user)):
    get_db().execute("DELETE FROM rules WHERE id=? AND user_id=?", (rid, user.id))
    return {"ok": True}


@router.get("/notifications")
def notifications(user: CurrentUser = Depends(require_user), limit: int = Query(50, ge=1, le=200)):
    rows = get_db().all("SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT ?", (user.id, limit))
    return [{"id": r["id"], "at": r["created_at"], "kind": r["kind"], "title": r["title"], "body": r["body"],
             "data": json.loads(r["data"]), "read": bool(r["read"])} for r in rows]


@router.post("/notifications/read")
def notifications_read(user: CurrentUser = Depends(require_user)):
    get_db().execute("UPDATE notifications SET read=1 WHERE user_id=?", (user.id,))
    return {"ok": True}


# --------------------------------------------------------------------------- reminders

class ReminderIn(BaseModel):
    at: int = Field(ge=0, le=2**40)
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(default="", max_length=300)
    url: str | None = Field(default=None, max_length=300)
    key: str = Field(min_length=1, max_length=60)


@router.get("/reminders")
def list_reminders(user: CurrentUser = Depends(require_user)):
    rows = get_db().all("SELECT id, at, title, body, url, key FROM reminders WHERE user_id=? ORDER BY at", (user.id,))
    return rows


@router.post("/reminders")
def add_reminder(body: ReminderIn, user: CurrentUser = Depends(require_user)):
    """One message at one time ("the space station in ten minutes"); the same key again replaces it."""
    now = int(time.time())
    if not now - 60 < body.at < now + 20 * 86400:
        raise HTTPException(400, "That time has passed, or is too far off.")
    if body.url is not None and not re.fullmatch(r"/(#[\w=&.,:%+-]*)?", body.url):      # (within the app, and nowhere else)
        raise HTTPException(400, "Bad link")
    db = get_db()
    if db.one("SELECT COUNT(*) n FROM reminders WHERE user_id=?", (user.id,))["n"] >= 50:
        raise HTTPException(400, "You can have up to 50 reminders.")
    db.execute("INSERT INTO reminders(user_id, key, at, title, body, url, created_at) VALUES(?,?,?,?,?,?,?) "
               "ON CONFLICT(user_id, key) DO UPDATE SET at=excluded.at, title=excluded.title, body=excluded.body, url=excluded.url",
               (user.id, body.key, body.at, body.title, body.body, body.url, now))
    return {"ok": True}


@router.delete("/reminders/{rid}")
def delete_reminder(rid: Id, user: CurrentUser = Depends(require_user)):
    get_db().execute("DELETE FROM reminders WHERE id=? AND user_id=?", (rid, user.id))
    return {"ok": True}


# --------------------------------------------------------------------------- postcards

postcard_limiter = RateLimiter(40, 3600)
CardId = Annotated[str, Path(pattern=r"^[0-9a-f]{24}$")]


@router.get("/postcards")
def list_postcards(request: Request, user: CurrentUser = Depends(require_user)):
    return svc(request).postcards.all(user.id)


@router.post("/postcards")
async def add_postcard(request: Request, user: CurrentUser = Depends(require_user)):
    """A line of JSON (what is written on it), then the picture."""
    if not postcard_limiter.hit(f"u{user.id}"):
        raise HTTPException(429, "That's a lot of postcards. Try again in a while.", {"Retry-After": str(postcard_limiter.retry_after(f"u{user.id}"))})
    raw = await request.body()
    cut = raw.find(b"\n", 0, 8192)
    try:
        if cut < 0:
            raise ValueError("Not a postcard")
        info = json.loads(raw[:cut])
        return await asyncio.get_running_loop().run_in_executor(None, svc(request).postcards.add, user.id, info, raw[cut + 1:])
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(400, str(exc) if isinstance(exc, ValueError) and len(str(exc)) < 60 else "Unreadable postcard")


@router.get("/postcards/{cid}")
def postcard_picture(cid: CardId, request: Request, small: bool = False, user: CurrentUser = Depends(require_user)):
    f = svc(request).postcards.picture(user.id, cid, small)
    if f is None:
        raise HTTPException(404, "No such postcard")
    return FileResponse(f, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=2592000, immutable", "Vary": "Cookie"})


@router.delete("/postcards/{cid}")
def delete_postcard(cid: CardId, request: Request, user: CurrentUser = Depends(require_user)):
    if not svc(request).postcards.remove(user.id, cid):
        raise HTTPException(404, "No such postcard")
    return {"ok": True}


# --------------------------------------------------------------------------- push devices

class PushSub(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: dict
    label: str | None = Field(default=None, max_length=80)


@router.get("/push/key")
def push_key(request: Request, user: CurrentUser = Depends(require_user)):
    return {"key": svc(request).vapid.public_b64}


@router.post("/push/subscribe")
def push_subscribe(body: PushSub, user: CurrentUser = Depends(require_user)):
    if not push_endpoint_allowed(body.endpoint):
        raise HTTPException(400, "Unsupported push service")
    p256dh, auth = body.keys.get("p256dh"), body.keys.get("auth")
    if not isinstance(p256dh, str) or not isinstance(auth, str) or len(p256dh) > 200 or len(auth) > 64:
        raise HTTPException(400, "Bad subscription keys")
    db = get_db()
    db.execute(
        "INSERT INTO push_subs(user_id, endpoint, p256dh, auth, label, created_at) VALUES(?,?,?,?,?,?) "
        "ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, "
        "label=excluded.label, fail_count=0",
        (user.id, body.endpoint, p256dh, auth, (body.label or "")[:80], int(time.time())),
    )
    if db.one("SELECT COUNT(*) n FROM push_subs WHERE user_id=?", (user.id,))["n"] > 20:
        db.execute("DELETE FROM push_subs WHERE user_id=? AND id NOT IN (SELECT id FROM push_subs WHERE user_id=? "
                   "ORDER BY created_at DESC LIMIT 20)", (user.id, user.id))
    return {"ok": True}


@router.post("/push/unsubscribe")
def push_unsubscribe(body: dict, user: CurrentUser = Depends(require_user)):
    get_db().execute("DELETE FROM push_subs WHERE user_id=? AND endpoint=?", (user.id, str(body.get("endpoint", ""))))
    return {"ok": True}


@router.get("/push/devices")
def push_devices(user: CurrentUser = Depends(require_user)):
    rows = get_db().all("SELECT id, label, created_at, last_ok_at, endpoint FROM push_subs WHERE user_id=?", (user.id,))
    return [{"id": r["id"], "label": r["label"] or "Device", "created": r["created_at"], "lastOk": r["last_ok_at"],
             "service": re.sub(r"^https://([^/]+)/.*$", r"\1", r["endpoint"])} for r in rows]


@router.delete("/push/devices/{sid}")
def push_device_delete(sid: Id, user: CurrentUser = Depends(require_user)):
    get_db().execute("DELETE FROM push_subs WHERE id=? AND user_id=?", (sid, user.id))
    return {"ok": True}


@router.post("/push/test")
async def push_test(request: Request, user: CurrentUser = Depends(require_user)):
    sent = await svc(request).notifier.push_user(
        user.id, {"kind": "test", "title": "Mammatus is connected", "body": "Notifications will arrive here.",
                  "data": {"url": "/"}, "tag": "test"}, topic="test",
    )
    return {"sent": sent}


# --------------------------------------------------------------------------- live events

@router.get("/events")
async def events(request: Request, user: CurrentUser = Depends(require_user)):
    hub = svc(request).events

    async def stream():
        # subscribe here, not before the response starts: a client gone before the first byte never
        # runs this generator, and a queue subscribed outside it would stay in the hub for good
        q = hub.subscribe(user.id)
        try:
            yield "retry: 15000\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=45)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            hub.unsubscribe(user.id, q)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# --------------------------------------------------------------------------- admin

class InviteIn(BaseModel):
    role: str = "user"
    note: str | None = Field(default=None, max_length=80)
    days: int = Field(default=7, ge=1, le=30)


class UserPatch(BaseModel):
    role: str | None = None
    disabled: bool | None = None
    displayName: str | None = Field(default=None, max_length=60)


def _link(request: Request, path: str) -> str:
    base = settings.public_url
    if not base:
        from .security import request_host, request_scheme

        peer = request.client.host if request.client else None
        scheme = request_scheme(peer, request.headers, settings.trusted_proxies, request.url.scheme)
        base = f"{scheme}://{request_host(peer, request.headers, settings.trusted_proxies)}"
    return f"{base}{path}"


@router.get("/admin/users")
def admin_users(admin: CurrentUser = Depends(require_admin)):
    db = get_db()
    rows = db.all("SELECT * FROM users ORDER BY id")
    out = []
    for r in rows:
        sess = db.one("SELECT COUNT(*) n, MAX(last_seen_at) seen FROM sessions WHERE user_id=?", (r["id"],))
        out.append({"id": r["id"], "username": r["username"], "displayName": r["display_name"], "role": r["role"],
                    "disabled": bool(r["disabled"]), "totp": bool(r["totp_enabled"]), "created": r["created_at"],
                    "lastLogin": r["last_login_at"], "sessions": sess["n"], "lastSeen": sess["seen"]})
    return out


@router.patch("/admin/users/{uid}")
def admin_user_update(uid: Id, body: UserPatch, request: Request, admin: CurrentUser = Depends(require_admin)):
    db = get_db()
    row = db.one("SELECT * FROM users WHERE id=?", (uid,))
    if not row:
        raise HTTPException(404, "Not found")
    if uid == admin.id and (body.role == "user" or body.disabled):
        raise HTTPException(400, "You can't demote or disable yourself.")
    if body.role is not None:
        if body.role not in ("admin", "user"):
            raise HTTPException(400, "Bad role")
        db.execute("UPDATE users SET role=? WHERE id=?", (body.role, uid))
    if body.disabled is not None:
        db.execute("UPDATE users SET disabled=? WHERE id=?", (int(body.disabled), uid))
        if body.disabled:
            db.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
    if body.displayName is not None:
        db.execute("UPDATE users SET display_name=? WHERE id=?", (body.displayName, uid))
    db.audit("admin_user_update", user_id=admin.id, ip=request.state.client_ip, detail=f"{uid}: {body.model_dump(exclude_none=True)}")
    return {"ok": True}


@router.delete("/admin/users/{uid}")
def admin_user_delete(uid: Id, request: Request, admin: CurrentUser = Depends(require_admin)):
    if uid == admin.id:
        raise HTTPException(400, "You can't delete yourself.")
    get_db().execute("DELETE FROM users WHERE id=?", (uid,))
    svc(request).trips.forget(uid)
    svc(request).postcards.forget(uid)
    get_db().audit("admin_user_delete", user_id=admin.id, ip=request.state.client_ip, detail=str(uid))
    return {"ok": True}


@router.post("/admin/users/{uid}/reset")
def admin_user_reset(uid: Id, request: Request, admin: CurrentUser = Depends(require_admin)):
    db = get_db()
    if not db.one("SELECT 1 x FROM users WHERE id=?", (uid,)):
        raise HTTPException(404, "Not found")
    token = new_token(24)
    now = int(time.time())
    db.execute("INSERT INTO invites(id, kind, created_by, created_at, expires_at, target_user) VALUES(?,?,?,?,?,?)",
               (token_digest(token), "reset", admin.id, now, now + 2 * 86400, uid))
    db.audit("admin_reset_link", user_id=admin.id, ip=request.state.client_ip, detail=str(uid))
    return {"url": _link(request, f"/#reset={token}"), "expires": now + 2 * 86400}


@router.post("/admin/users/{uid}/signout")
def admin_user_signout(uid: Id, admin: CurrentUser = Depends(require_admin)):
    get_db().execute("DELETE FROM sessions WHERE user_id=?", (uid,))
    return {"ok": True}


@router.get("/admin/invites")
def admin_invites(admin: CurrentUser = Depends(require_admin)):
    rows = get_db().all("SELECT * FROM invites WHERE kind='invite' ORDER BY created_at DESC LIMIT 50")
    return [{"id": r["id"][:12], "role": r["role"], "note": r["note"], "created": r["created_at"],
             "expires": r["expires_at"], "used": bool(r["used_at"])} for r in rows]


@router.post("/admin/invites")
def admin_invite_create(body: InviteIn, request: Request, admin: CurrentUser = Depends(require_admin)):
    if body.role not in ("user", "admin"):
        raise HTTPException(400, "Bad role")
    token = new_token(24)
    now = int(time.time())
    get_db().execute(
        "INSERT INTO invites(id, kind, created_by, created_at, expires_at, role, note) VALUES(?,?,?,?,?,?,?)",
        (token_digest(token), "invite", admin.id, now, now + body.days * 86400, body.role, body.note),
    )
    get_db().audit("invite_created", user_id=admin.id, ip=request.state.client_ip, detail=body.note or "")
    return {"url": _link(request, f"/#invite={token}"), "expires": now + body.days * 86400}


@router.delete("/admin/invites/{iid}")
def admin_invite_delete(iid: str, admin: CurrentUser = Depends(require_admin)):
    if not re.fullmatch(r"[0-9a-f]{12}", iid):
        raise HTTPException(400, "Bad id")
    get_db().execute("DELETE FROM invites WHERE kind='invite' AND substr(id,1,12)=?", (iid,))
    return {"ok": True}


@router.get("/admin/system")
def admin_system(request: Request, admin: CurrentUser = Depends(require_admin)):
    s = svc(request)
    usage = shutil.disk_usage(settings.data_dir) if settings.data_dir.exists() else None
    return {
        "version": __version__,
        "uptime": time.time() - s.started,
        "cache": {"bytes": s.frames.cache.total, "cap": s.frames.cache.cap},
        "disk": {"total": usage.total, "free": usage.free} if usage else None,
        "stats": s.frames.stats,
        "sky": s.sky.stats,
        "planet": {**s.planet.stats, **s.trips.stats, "enabled": s.planet.enabled},
        "cover": s.cover.stats,
        "terrain": {**s.terrain.stats, "enabled": s.terrain.enabled, "bytes": s.terrain.usage(), "cap": s.terrain.cap},
        "openMeteoCalls": s.om.calls,
        "openMeteoUrl": s.om.base,
        "runs": {m: {"latest": (s.runs.latest(m).run if s.runs.latest(m) else None),
                     "polled": s.runs.last_poll.get(m), "error": s.runs.errors.get(m)} for m in s.models_enabled},
        "listeners": s.events.listeners,
        "publicUrl": settings.public_url,
        "users": get_db().one("SELECT COUNT(*) n FROM users")["n"],
    }


@router.post("/admin/cache/clear")
async def admin_cache_clear(request: Request, admin: CurrentUser = Depends(require_admin)):
    s = svc(request)
    root = s.frames.cache.root
    loop = asyncio.get_running_loop()
    # the in-memory caches belong to the event loop's thread; only the disk work goes to a worker
    s.sky._blocks.clear()
    s.sky._out.clear()
    s.terrain._out.clear()
    s.cover.clear()
    s.planet.clear()

    def wipe() -> None:
        for sub in ("frames", "radar", "sat"):
            shutil.rmtree(root / sub, ignore_errors=True)
        shutil.rmtree(s.sky.root, ignore_errors=True)
        shutil.rmtree(s.terrain.root, ignore_errors=True)
        s.frames.cache.scan()

    await loop.run_in_executor(None, wipe)
    get_db().audit("cache_cleared", user_id=admin.id, ip=request.state.client_ip)
    return {"ok": True}


@router.get("/admin/audit")
def admin_audit(admin: CurrentUser = Depends(require_admin), limit: int = Query(200, ge=1, le=1000)):
    rows = get_db().all(
        "SELECT a.*, u.username FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT ?", (limit,),
    )
    return [{"ts": r["ts"], "user": r["username"], "ip": r["ip"], "event": r["event"], "detail": r["detail"]} for r in rows]
