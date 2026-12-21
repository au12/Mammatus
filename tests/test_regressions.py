"""Regression tests for bugs found by fuzzing (1.6.4): each one failed before its fix."""
import asyncio
import json
import tempfile
import threading
import time
from pathlib import Path

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from mammatus import security
from mammatus.data import catalog, derive, frames, grib, http

H = {"X-Mammatus": "1"}


def _admin(client, db, username="adam"):
    code = db.get_meta("setup_token")
    r = client.post("/api/auth/setup", json={"code": code, "username": username, "password": "a fine long passphrase"},
                    headers=H)
    assert r.status_code == 200, r.text


# --------------------------------------------------------------------------- frames


def test_running_totals_never_deadlock_the_frame_service():
    """Snowfall totals waited on their increments while holding a compute permit: as many totals at once as
    there are permits (6 by default; 2 with one decode worker) wedged frame computation for good."""
    grid = grib.register_grid({"type": "latlon", "ni": 8, "nj": 6, "la1": 40.0, "lo1": -100.0, "dlon": 1.0, "dlat": -1.0})
    busy = {"now": 0, "max": 0}

    class Leaf(derive.Recipe):
        async def compute(self, ctx, fhr):
            busy["now"] += 1
            busy["max"] = max(busy["max"], busy["now"])
            await asyncio.sleep(0.01)
            busy["now"] -= 1
            return derive.Result("scalar", [np.ones((6, 8), np.float32)], grid)

    catalog.VARS["t_inc"] = catalog.Var("t_inc", "inc", "mm", "scalar", 0.05, 0.0, {"gfs": Leaf()}, internal=True)
    catalog.VARS["t_cum"] = catalog.Var("t_cum", "cum", "mm", "scalar", 0.2, 0.0, {"gfs": derive.Cumulative("t_inc", "t")})

    class Runs:
        def steps(self, model, run):
            return list(range(0, 49))

    async def go(workers: int, n: int):
        svc = frames.FrameService(Path(tempfile.mkdtemp()), 1 << 30, workers)
        svc.runs = Runs()
        permits = svc.compute_sem._value
        try:
            infos = await asyncio.wait_for(
                asyncio.gather(*(svc.get("gfs", "2026121812", "t_cum", 10 + k) for k in range(n))), 20)
        finally:
            svc.close()
        assert len(infos) == n
        assert busy["max"] <= permits, "leaf computations must still be bounded by the permits"

    try:
        asyncio.run(go(1, 4))      # 2 permits, 4 totals at once
        asyncio.run(go(3, 12))     # 6 permits, 12 totals at once
    finally:
        catalog.VARS.pop("t_inc", None)
        catalog.VARS.pop("t_cum", None)


def _grib_message() -> bytes:
    import eccodes

    h = eccodes.codes_grib_new_from_samples("regular_ll_sfc_grib2")
    for k, v in [("Ni", 36), ("Nj", 19), ("latitudeOfFirstGridPointInDegrees", 90.0),
                 ("longitudeOfFirstGridPointInDegrees", 0.0), ("latitudeOfLastGridPointInDegrees", -90.0),
                 ("longitudeOfLastGridPointInDegrees", 350.0), ("iDirectionIncrementInDegrees", 10.0),
                 ("jDirectionIncrementInDegrees", 10.0)]:
        eccodes.codes_set(h, k, v)
    eccodes.codes_set_values(h, np.random.default_rng(1).normal(280, 5, 36 * 19))
    msg = eccodes.codes_get_message(h)
    eccodes.codes_release(h)
    return msg


def test_cut_off_grib_messages_are_refused_before_eccodes_sees_them():
    """Some truncated messages (e.g. cut at 8-15 or 37-40 bytes) segfault ecCodes: the whole server died."""
    msg = _grib_message()
    assert grib.decode_message(msg).values.shape == (19, 36)
    assert grib.check_grib2(msg + b"trailing junk") == msg
    for k in range(len(msg)):
        with pytest.raises(grib.BadMessage):
            grib.check_grib2(msg[:k])
    bad_section = bytearray(msg)
    bad_section[16 + 4] = 9   # section number out of range
    with pytest.raises(grib.BadMessage):
        grib.check_grib2(bytes(bad_section))


def test_unreadable_grib_tries_the_next_mirror_then_is_an_upstream_error(monkeypatch):
    msg = _grib_message()
    served = {"a.example": msg[:500], "b.example": msg}

    async def fake_ranges(url, ranges, gap=0):
        return [served[url.split("/")[2]] for _ in ranges]

    monkeypatch.setattr(frames, "fetch_ranges", fake_ranges)
    svc = frames.FrameService(Path(tempfile.mkdtemp()), 1 << 30, 1)
    rec = grib.Record(0, len(msg) - 1)
    try:
        out = asyncio.run(svc.fetch_decode(["https://a.example/f", "https://b.example/f"], [rec]))
        assert out[0].values.shape == (19, 36)
        served["b.example"] = b"<html>busy</html>"
        with pytest.raises(frames.Unreadable):
            asyncio.run(svc.fetch_decode(["https://a.example/f", "https://b.example/f"], [rec]))
    finally:
        svc.close()


# --------------------------------------------------------------------------- upstream answers


def _respond(body: bytes, status: int = 200):
    async def fake(method, url, **kw):
        return httpx.Response(status, content=body, request=httpx.Request(method, url))
    return fake


@pytest.mark.parametrize("body", [b"", b"<html><body>Service Unavailable</body></html>", b'{"a": [1, 2', b"\xff\xfe\x00{"])
def test_unreadable_json_is_an_upstream_error(monkeypatch, body):
    """An HTML error page or a cut-off body from any JSON API was a 500 on every route that used it."""
    monkeypatch.setattr(http, "request", _respond(body))
    with pytest.raises(http.FetchError):
        asyncio.run(http.get_json("https://api.weather.gov/alerts/active"))


@pytest.mark.parametrize("body", [b"<ListBucketResult><Contents><Key>x", b'<?xml version="1.0" encoding="UTFF8"?><a/>', b"{}"])
def test_unreadable_bucket_listing_is_an_upstream_error(monkeypatch, body):
    monkeypatch.setattr(http, "request", _respond(body))
    with pytest.raises(http.FetchError):
        asyncio.run(http.list_s3("https://noaa-hrrr-bdp-pds.s3.amazonaws.com", "hrrr."))


@pytest.mark.parametrize("payload", [[1, 2], {"elevation": None}, {"elevation": "x"}, {"elevation": [[1]]},
                                     {"elevation": [float("nan")]}, {"elevation": [1e9]}, {"results": 3},
                                     {"results": [None, {"name": 3, "latitude": "x"}, {"latitude": 1, "longitude": 2}]},
                                     {"hourly": [1]}, {"hourly": {"time": "x", "temperature_1000hPa": {"a": 1}}}])
def test_open_meteo_answers_of_the_wrong_shape(monkeypatch, payload):
    from mammatus.data.openmeteo import OpenMeteo

    async def fake_json(url, **kw):
        return payload

    monkeypatch.setattr("mammatus.data.openmeteo.get_json", fake_json)
    om = OpenMeteo("https://api.open-meteo.com", "https://geocoding-api.open-meteo.com")

    async def all_calls():
        elev = await om.elevation(35.6, -82.5)
        assert elev is None or (isinstance(elev, float) and -500 <= elev <= 9000)
        try:
            for r in await om.search("Asheville"):
                assert isinstance(r["lat"], float) and isinstance(r["lon"], float) and isinstance(r["name"], str)
            snd = await om.sounding(35.6, -82.5, "ncep_gfs025")
            json.dumps(snd, allow_nan=False)
            assert all(isinstance(t, (float, int)) or t is None for t in snd["time"])
            json.dumps(await om.sky(35.6, -82.5, "gem_seamless"), allow_nan=False)
        except http.FetchError:
            pass

    asyncio.run(all_calls())


def test_fronts_listing_skips_entries_it_cannot_use():
    from mammatus.data.fronts import FrontsService

    good = {"id": "abc-123", "issuanceTime": "2026-12-19T12:00:00+00:00", "wmoCollectiveId": "ASUS02"}
    data = {"@graph": [good, None, 3, {"id": "x"}, {"id": "y", "issuanceTime": "garbage"}, {"id": ["z"], "issuanceTime": 1},
                       {"id": "../../points", "issuanceTime": "2026-12-19T12:00:00+00:00"},
                       {"id": "naive", "issuanceTime": "2026-12-19T11:00:00"}]}
    out = FrontsService._listing(data)
    assert [p["id"] for p in out] == ["abc-123", "naive"]
    assert all(p["issued"].tzinfo is not None for p in out)
    assert FrontsService._listing({"@graph": "x"}) == [] and FrontsService._listing(None) == []


def test_metar_answers_of_the_wrong_shape(monkeypatch):
    from mammatus.data import sky

    async def fake_json(url, **kw):
        return [None, 3, {"lat": "NaN", "lon": 1}, {"lat": float("nan"), "lon": -82.5},
                {"lat": 35.5, "lon": -82.5, "name": 7, "clouds": [None, {"cover": ["BKN"], "base": 1}, {"cover": "BKN", "base": 3500}]},
                {"lat": 35.6, "lon": -82.6, "clouds": 5, "elev": "high", "rawOb": {"x": 1}}]

    monkeypatch.setattr("mammatus.data.http.get_json", fake_json)
    sky._metar_cache.clear()
    out = asyncio.run(sky.metar_near(35.6, -82.5))
    json.dumps(out, allow_nan=False)
    assert len(out) == 2 and out[0]["layers"] == [{"cover": "BKN", "frac": 0.75, "base": 1067}] or out[1]["layers"]


def test_precip_soon_survives_odd_data():
    from mammatus.alerts import _quarter_hours

    now = time.time()
    good = {"minutely_15": {"time": [now + 900 * k for k in range(4)], "precipitation": [0, 0.3, None, "x"],
                            "snowfall": [0, 0.1]}}
    assert [s[1:] for s in _quarter_hours(good, now)] == [(0, 0), (0.3, 0.1), (0, 0), (0, 0)]
    for junk in (None, [], {"minutely_15": []}, {"minutely_15": {"time": "x"}}, {"minutely_15": {"time": [None, "a", now]}}):
        assert _quarter_hours(junk, now) == []


# --------------------------------------------------------------------------- push


def test_a_push_service_outage_never_unsubscribes_devices(fresh_db, monkeypatch):
    from mammatus import alerts, webpush
    from mammatus.events import EventHub

    db = fresh_db
    db.execute("INSERT INTO users(id, username, pw_hash, created_at) VALUES(1, 'a', 'x', 0)")
    db.execute("INSERT INTO push_subs(user_id, endpoint, p256dh, auth, created_at) VALUES(1, 'https://fcm.googleapis.com/x', 'k', 'a', 0)")
    outcome = {"exc": webpush.PushUnavailable("503")}

    async def fake_send(*a, **k):
        raise outcome["exc"]

    monkeypatch.setattr(alerts, "send_push", fake_send)
    note = alerts.Notifier(webpush.load_or_create_vapid(Path(tempfile.mkdtemp())), "mailto:x@example.com", EventHub(), "UTC")
    for exc in (webpush.PushUnavailable("503"), httpx.ConnectError("down")):
        outcome["exc"] = exc
        for _ in range(12):
            asyncio.run(note.push_user(1, {"title": "t"}))
        assert db.one("SELECT fail_count FROM push_subs")["fail_count"] == 0
    outcome["exc"] = RuntimeError("push service returned 400")   # a broken subscription still goes
    for _ in range(10):
        asyncio.run(note.push_user(1, {"title": "t"}))
    assert db.one("SELECT COUNT(*) n FROM push_subs")["n"] == 0


# --------------------------------------------------------------------------- accounts


def test_an_invite_makes_one_account_however_many_sign_ups_race(fresh_db, no_limits):
    from mammatus.app import create_app

    app = create_app()
    with TestClient(app) as admin:
        _admin(admin, fresh_db)
        for same_name in (False, True):
            token = admin.post("/api/admin/invites", json={"days": 1}, headers=H).json()["url"].split("#invite=")[1]
            codes, barrier = [], threading.Barrier(4)

            def sign_up(k):
                with TestClient(app) as c:
                    barrier.wait()
                    r = c.post("/api/auth/register", headers=H, json={
                        "token": token, "username": "bro" if same_name else f"bro{k}", "password": "another long passphrase"})
                    codes.append(r.status_code)

            threads = [threading.Thread(target=sign_up, args=(k,)) for k in range(4)]
            [t.start() for t in threads]
            [t.join() for t in threads]
            assert sorted(codes) == [200, 404, 404, 404], codes
        assert fresh_db.one("SELECT COUNT(*) n FROM users")["n"] == 3   # adam + one per invite


def test_a_taken_username_is_a_conflict_not_a_crash(fresh_db, no_limits, monkeypatch):
    """Two sign-ups for one name both passed the 'is it taken' check; the second insert was a 500."""
    from mammatus import auth
    from mammatus.app import create_app

    with TestClient(create_app()) as c:
        _admin(c, fresh_db)
        token = c.post("/api/admin/invites", json={"days": 1}, headers=H).json()["url"].split("#invite=")[1]
        real_one = fresh_db.one
        # the name gets taken between the check and the insert
        monkeypatch.setattr(fresh_db, "one", lambda sql, p=(): None if sql.startswith("SELECT 1 x FROM users") else real_one(sql, p))
        r = c.post("/api/auth/register", headers=H, json={"token": token, "username": "adam", "password": "another long passphrase"})
        assert r.status_code == 409
        monkeypatch.setattr(fresh_db, "one", real_one)
        # and the invite is still good for the real sign-up
        assert auth._invite(token, "invite") is not None


def test_setup_code_with_non_ascii_characters(fresh_db, no_limits):
    from mammatus.app import create_app

    with TestClient(create_app()) as c:
        r = c.post("/api/auth/setup", json={"code": "éé-ﬁ-２", "username": "adam", "password": "a fine long passphrase"}, headers=H)
        assert r.status_code == 403


def test_totp_codes_typed_with_other_digits():
    secret = security.totp_new_secret()
    code = security.totp_code(secret)
    full_width = "".join(chr(0xFF10 + int(d)) for d in code)
    assert security.totp_verify(secret, full_width) is not None           # a phone's full-width keyboard
    assert security.totp_verify(secret, f" {code[:3]} {code[3:]} ") is not None
    for odd in ("²²²²²²", "①②③④⑤⑥", "٣" * 6 + "x", "\u0000" * 6):
        security.totp_verify(secret, odd)                                  # never raises
    assert security.totp_verify("", "123456") is None


def test_totp_routes_with_odd_digits_and_without_setup(fresh_db, no_limits):
    from mammatus.app import create_app

    with TestClient(create_app()) as c:
        _admin(c, fresh_db)
        # turning it on before setting it up accepted the code for an empty key (anyone can compute it)
        empty_key_code = security._hotp("", int(time.time() // 30))
        assert c.post("/api/auth/totp/enable", json={"code": empty_key_code}, headers=H).status_code == 409
        assert c.get("/api/auth/me").json()["totp"] is False
        assert c.post("/api/auth/totp/setup", headers=H).status_code == 200
        for odd in ("²²²²²²", "１２３４５６"):
            assert c.post("/api/auth/totp/enable", json={"code": odd}, headers=H).status_code == 400


def test_prefs_that_cannot_be_served_back_are_refused(fresh_db, no_limits):
    """NaN, or nesting ~1000 deep (2 KB), was stored and made /api/auth/me and /state 500 for good."""
    from mammatus.app import create_app

    with TestClient(create_app()) as c:
        _admin(c, fresh_db)
        hj = {**H, "Content-Type": "application/json"}
        assert c.patch("/api/auth/me", content='{"prefs": {"opacity": NaN}}', headers=hj).status_code == 400
        deep = '{"prefs": {"a": ' + "[" * 1200 + "]" * 1200 + "}}"
        assert c.patch("/api/auth/me", content=deep, headers=hj).status_code == 400
        assert c.patch("/api/auth/me", json={"prefs": {"units": {"temp": "C"}, "mgHidden": ["a"]}}, headers=H).status_code == 200
        assert c.get("/api/auth/me").json()["prefs"]["units"] == {"temp": "C"}
        # anything stored before the fix reads back as no preferences instead of a server error
        for bad in ('{"a": NaN}', '{"a": ' + "[" * 1500 + "]" * 1500 + "}", "[1]", "not json"):
            fresh_db.execute("UPDATE users SET prefs=?", (bad,))
            r = c.get("/api/auth/me")
            assert r.status_code == 200 and r.json()["prefs"] == {}
            assert c.get("/api/auth/state").status_code == 200


def test_password_checks_behind_a_session_are_throttled(fresh_db, no_limits, monkeypatch):
    from mammatus import auth
    from mammatus.app import create_app
    from mammatus.security import RateLimiter

    monkeypatch.setattr(auth, "reauth_limiter", RateLimiter(10, 900))
    with TestClient(create_app()) as c:
        _admin(c, fresh_db)
        codes = [c.post("/api/auth/password", json={"current": f"guess {k} xxxxx", "new": "a newer long passphrase"},
                        headers=H).status_code for k in range(12)]
        assert codes[:10] == [400] * 10 and codes[10:] == [429, 429]
        assert c.post("/api/auth/totp/disable", json={"code": "123456", "password": "x"}, headers=H).status_code == 429


def test_body_limit_holds_for_chunked_requests(fresh_db, no_limits):
    """MAX_BODY was only checked against Content-Length: a chunked body of any size was read into memory."""
    from mammatus.app import MAX_BODY, create_app

    big = b'{"username": "' + b"a" * (MAX_BODY + 10) + b'", "password": "x"}'

    def chunks():
        for i in range(0, len(big), 65536):
            yield big[i:i + 65536]

    with TestClient(create_app()) as c:
        r = c.post("/api/auth/login", content=chunks(), headers={**H, "Content-Type": "application/json"})
        assert r.status_code == 413
        small = c.post("/api/auth/login", headers={**H, "Content-Type": "application/json"},
                       content=(x for x in [b'{"username": "nobody", ', b'"password": "x"}']))
        assert small.status_code == 401   # a small chunked body still reaches the route


def test_lightning_routes_run_on_the_event_loop():
    """They set an asyncio.Event and read the ingest loop's state: not safe from a worker thread."""
    import inspect

    from mammatus import api

    assert inspect.iscoroutinefunction(api.lightning_status) and inspect.iscoroutinefunction(api.lightning_chunk)


def test_frame_cache_cap_counts_only_the_frame_cache(tmp_path):
    """The frame cache measured everything under the cache folder, the Sky view's and terrain's own caches
    included, and deleted older model runs to make room for them."""
    import os

    cache = frames.DiskCache(tmp_path, cap_bytes=10_000_000)
    now = time.time()
    for k, run in enumerate(("2026121800", "2026121806", "2026121812")):
        p = tmp_path / "frames" / "gfs" / run / "t2m" / "000.0.mmf"
        cache.write(p, b"x" * 1_000_000)
        os.utime(p.parent.parent, (now - 3600 * (3 - k),) * 2)
    for sub in ("sky", "terrain", "lightning"):
        (tmp_path / sub).mkdir()
        (tmp_path / sub / "big.bin").write_bytes(b"y" * 6_000_000)
    assert cache.scan() == 3_000_000
    assert cache.cleanup({tmp_path / "frames" / "gfs" / "2026121812"}, retention_hours=10**6) == 0
    assert len(list((tmp_path / "frames" / "gfs").iterdir())) == 3


JS_CUT = r"""
import { Camera } from "%(module)s";
const cam = new Camera();
cam.setViewport(1200, 800, 1);
cam.mode = "auto";
cam.lat = 70; cam.lon = 135.7; cam.zoom = 2.85;
const d = cam.derived();
// the morph mesh is centred on 136 (even degrees), so its far edge is the meridian -44
const east = cam.project(136 + 179.8, 75, d), west = cam.project(136 - 179.8, 75, d);
cam.mode = "globe";
const g = cam.derived();
console.log(JSON.stringify({ t: d.t, cut: d.cut, east: east.x - 600, west: west.x - 600, globeCut: g.cut }));
"""


def test_overlays_wrap_where_the_morphing_globe_splits(tmp_path):
    # While the globe morphs to the flat map the world splits along the morph mesh's far edge,
    # which sits up to a degree off the view centre. Overlays used to wrap at the view centre's
    # antimeridian instead, so a sliver landed on the wrong side of the gap and lines spanning the
    # split were drawn straight across it (the shaders now cut them with crossesCut()).
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    module = (Path(__file__).resolve().parents[1] / "mammatus/static/js/engine/camera.js").as_posix()
    script = tmp_path / "cut.mjs"
    script.write_text(JS_CUT % {"module": module})
    run = subprocess.run([node, str(script)], capture_output=True, text=True, timeout=60)
    assert run.returncode == 0, run.stderr[-2000:]
    out = json.loads(run.stdout)
    assert 0.001 < out["t"] < 0.999
    assert out["cut"] == pytest.approx(0.3 * np.pi / 180, abs=1e-9)
    assert out["east"] > 0 and out["west"] < 0   # each side of the split keeps its own overlays
    assert out["globeCut"] == 0
    shaders = (Path(__file__).resolve().parents[1] / "mammatus/static/js/engine/shaders.js").read_text()
    for vs in ("LINE_VS", "PARTICLE_DRAW_VS", "FRONTSYM_VS"):
        body = shaders.split(f"export const {vs}")[1].split("export const")[0]
        assert "crossesCut(" in body, vs
    fill = shaders.split("export const FILL_FS")[1].split("export const")[0]
    assert "v_cut" in fill
