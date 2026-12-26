"""Good skies, reminders and postcards: when something is said, to whom, and what is kept."""

from __future__ import annotations

import asyncio
import io
import json
import time
from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from mammatus.alerts import RulesEngine
from mammatus.app import create_app
from mammatus.data import goodsky as G, postcards as PC
from mammatus.db import get_db

H = {"X-Mammatus": "1", "Origin": "http://testserver"}
NY = ZoneInfo("America/New_York")
LAT, LON = 35.595, -82.551


# ------------------------------------------------------------------ what makes a good sky

def test_what_colors_a_sunset():
    sky = lambda **k: {"low": 0.0, "mid": 0.0, "high": 0.0, "rain": 0.0, **k}  # noqa: E731
    clear, far = [sky()] * 3, [sky(), sky(low=90.0), sky(low=95.0)]
    good = G.sunset_odds(sky(high=60.0), clear)
    assert good >= G.COLORFUL, "high cloud, and nothing in the way of the light"
    assert G.sunset_odds(sky(), clear) < 0.05, "nothing to paint on"
    assert G.sunset_odds(sky(high=60.0, low=95.0), clear) < 0.1, "a lid hides it"
    assert G.sunset_odds(sky(high=60.0), far) < G.COLORFUL < good, "a clear horizon at home is not enough: the light comes from 200 miles off"
    assert G.sunset_odds(sky(mid=100.0, high=100.0), clear) < G.COLORFUL and G.sunset_odds(sky(high=60.0, rain=1.0), clear) < 0.35
    # some of everything never leaves 0..1
    for lo in (0, 40, 100):
        for mi in (0, 50, 100):
            for hi in (0, 50, 100):
                assert 0 <= G.sunset_odds(sky(low=lo, mid=mi, high=hi), [sky(low=lo)] * 3) <= 1


def series(cloud, start, hours=40):
    ts = [start + 3600 * k for k in range(hours)]
    return {"time": ts, "cloud": [cloud(t) for t in ts], "low": [0.0] * hours, "mid": [0.0] * hours, "high": [0.0] * hours, "rain": [0.0] * hours}


def test_a_night_for_stars():
    noon = datetime(2026, 12, 9, 12, tzinfo=NY).timestamp()                       # (new moon)
    clear = G.dark_window(series(lambda t: 5.0, noon), LAT, LON, noon)
    assert clear and 17.5 < datetime.fromtimestamp(clear[0], NY).hour + 0.5 < 20 and clear[1] - clear[0] > 6 * 3600
    assert G.dark_window(series(lambda t: 60.0, noon), LAT, LON, noon) is None
    full = datetime(2026, 12, 23, 12, tzinfo=NY).timestamp()
    w = G.dark_window(series(lambda t: 5.0, full), LAT, LON, full)
    assert w is None or w[1] - w[0] < 4 * 3600, "a full moon is up all night"
    late = G.dark_window(series(lambda t: 5.0 if t > noon + 13 * 3600 else 90.0, noon), LAT, LON, noon)
    assert late and late[0] >= noon + 13 * 3600


# ------------------------------------------------------------------ the rule

class Skies:
    def __init__(self, **o):
        self.o, self.asked = o, []

    async def tonight(self, lat, lon, now, want):
        self.asked.append(want)
        return {"at": int(now), "tz": "America/New_York", **{k: (v(now) if callable(v) else v) for k, v in self.o.items()}}


@pytest.fixture
def engine(fresh_db):
    db = get_db()
    uid = db.insert("INSERT INTO users(username, pw_hash, role, created_at) VALUES('ann','x','user',0)")
    pid = db.insert("INSERT INTO points(user_id, name, lat, lon, created_at) VALUES(?,?,?,?,0)", (uid, "Asheville", LAT, LON))
    rid = db.insert("INSERT INTO rules(user_id, kind, point_id, params, enabled, state, created_at) VALUES(?,?,?,?,1,'{}',0)",
                    (uid, "good_skies", pid, json.dumps({"sunset": True, "dark": True, "aurora": True, "tz": "America/New_York"})))
    said = []

    async def notify(user_id, kind, title, body, data=None, urgency="normal", tag=None):
        said.append({"user": user_id, "kind": kind, "title": title, "body": body, "data": data or {}})

    e = RulesEngine(SimpleNamespace(notify=notify, tz="UTC"), None, None, SimpleNamespace(on_update=lambda f: None))
    e.said, e.uid, e.rid = said, uid, rid
    return e


def day(e, d, hours=range(24)):
    """Lives through a day, looking every ten minutes, as the server does."""
    for h in hours:
        for m in range(0, 60, 10):
            asyncio.run(e.check_good_skies(datetime(2026, 12, d, h, m, tzinfo=NY).timestamp()))


def test_a_colorful_sunset_is_announced_once_and_in_time(engine):
    engine.skies = Skies(sunset=lambda now: {"t": int(G.astro.crossing(now, LAT, LON, -0.27, False)), "az": 242, "odds": 0.8, "low": 5, "mid": 10, "high": 60, "way": 0})
    day(engine, 10)
    assert len(engine.said) == 1
    s = engine.said[0]
    assert s["user"] == engine.uid and "colorful sunset" in s["title"] and "5:" in s["title"] and "southwest" in s["body"]
    assert s["data"]["url"].startswith("/#sky=35.595,-82.551&at=") and "&look=242" in s["data"]["url"]
    day(engine, 11)
    assert len(engine.said) == 2, "the next evening is another one"


def test_nothing_is_said_of_a_gray_evening_or_at_night(engine):
    engine.skies = Skies(sunset=lambda now: {"t": int(now + 4000), "az": 242, "odds": 0.4, "low": 50, "mid": 0, "high": 40, "way": 80})
    day(engine, 10)
    assert engine.said == []
    engine.skies = Skies(aurora=lambda now: {"t": int(now + 7200), "kp": 7.0, "over": False, "way": "north"})
    day(engine, 11, range(0, 8))
    assert engine.said == [], "not before eight in the morning"
    day(engine, 11, range(8, 24))
    assert len(engine.said) == 1 and engine.said[0]["title"] == "Aurora borealis possible over Asheville tonight" and "northern lights" in engine.said[0]["body"] and "Look north" in engine.said[0]["body"]


def test_clear_nights_are_news_only_after_cloudy_ones(engine):
    dark = lambda now: {"from": int(now + 7200), "to": int(now + 30000)}  # noqa: E731
    engine.skies = Skies(dark=dark)
    for d in range(4, 10):
        day(engine, d, range(16, 19))
    assert len(engine.said) == 1, "six clear nights running: one message"
    engine.skies = Skies()
    for d in range(10, 16):
        day(engine, d, range(16, 19))
    engine.skies = Skies(dark=dark)
    day(engine, 16, range(16, 19))
    assert len(engine.said) == 2 and "clear, dark night" in engine.said[1]["title"]


def test_what_is_unticked_isnt_looked_for(engine):
    get_db().execute("UPDATE rules SET params=? WHERE id=?", (json.dumps({"sunset": False, "dark": False, "aurora": True}), engine.rid))
    engine.skies = Skies(sunset=lambda now: {"t": int(now + 4000), "az": 242, "odds": 1.0, "low": 0, "mid": 0, "high": 60, "way": 0})
    day(engine, 10)
    assert engine.said == [] and all(w == ("aurora",) for w in engine.skies.asked)


def test_reminders_come_once_and_never_late(engine):
    db, now = get_db(), int(time.time())
    for key, at in (("due", now - 5), ("old", now - 7200), ("later", now + 600)):
        db.execute("INSERT INTO reminders(user_id, key, at, title, body, url, created_at) VALUES(?,?,?,?,?,?,?)", (engine.uid, key, at, f"It is {key}", "", "/#sky=1,2", now))
    asyncio.run(engine.check_reminders())
    asyncio.run(engine.check_reminders())
    assert [s["title"] for s in engine.said] == ["It is due"] and engine.said[0]["data"]["url"] == "/#sky=1,2"
    assert [r["key"] for r in db.all("SELECT key FROM reminders")] == ["later"]


# ------------------------------------------------------------------ over HTTP

@pytest.fixture
def client(fresh_db, no_limits):
    with TestClient(create_app()) as c:
        r = c.post("/api/auth/setup", json={"code": get_db().get_meta("setup_token"), "username": "adam", "password": "a fine long passphrase"}, headers=H)
        assert r.status_code == 200
        yield c


def second(c, name="bro"):
    """Another person's session."""
    token = c.post("/api/admin/invites", json={"note": name, "days": 2}, headers=H).json()["url"].split("#invite=")[1]
    d = TestClient(c.app)
    assert d.post("/api/auth/register", json={"token": token, "username": name, "password": "another long passphrase"}, headers=H).status_code == 200
    return d


def test_reminders_over_http(client):
    now = int(time.time())
    good = {"at": now + 600, "title": "Space station at 6:12 PM", "body": "Look southwest.", "url": "/#sky=35.595,-82.551&at=123&look=220", "key": "iss:1"}
    assert client.post("/api/reminders", json=good, headers=H).status_code == 200
    assert client.post("/api/reminders", json={**good, "title": "Changed"}, headers=H).status_code == 200
    rows = client.get("/api/reminders").json()
    assert [r["title"] for r in rows] == ["Changed"], "the same one again replaces it"
    for bad in ({"at": now - 3600}, {"at": now + 90 * 86400}, {"url": "https://evil.example/"}, {"url": "//evil.example"}, {"url": "/#x=<script>"}, {"title": ""}, {"key": ""}):
        assert client.post("/api/reminders", json={**good, **bad}, headers=H).status_code in (400, 422), bad
    d = second(client)
    assert d.get("/api/reminders").json() == []
    d.delete(f"/api/reminders/{rows[0]['id']}", headers=H)
    assert len(client.get("/api/reminders").json()) == 1, "only your own"
    client.delete(f"/api/reminders/{rows[0]['id']}", headers=H)
    assert client.get("/api/reminders").json() == []
    for k in range(50):
        assert client.post("/api/reminders", json={**good, "key": f"k{k}"}, headers=H).status_code == 200
    assert client.post("/api/reminders", json={**good, "key": "one too many"}, headers=H).status_code == 400


def picture(w=600, h=400, fmt="JPEG", **kw) -> bytes:
    b = io.BytesIO()
    Image.new("RGB", (w, h), (90, 130, 200)).save(b, fmt, **kw)
    return b.getvalue()


def card(info=None, data=None) -> bytes:
    return json.dumps({"name": "Vík", "where": "Iceland", "line": "Friday", "lat": 63.42, "lon": -19.0, "at": 1798221600, "look": "240,9", **(info or {})}).encode() + b"\n" + (data if data is not None else picture())


BIN = {**H, "Content-Type": "application/octet-stream"}


def test_postcards_are_kept_for_their_owner(client):
    r = client.post("/api/postcards", content=card({"note": "x", "alt": True}), headers=BIN)
    assert r.status_code == 200, r.text
    c = r.json()
    assert c["w"] == 600 and "note" not in c and "alt" not in c
    shelf = client.get("/api/postcards").json()
    assert len(shelf) == 1 and shelf[0]["name"] == "Vík" and shelf[0]["at"] == 1798221600
    big, small = client.get(f"/api/postcards/{c['id']}"), client.get(f"/api/postcards/{c['id']}?small=true")
    assert big.headers["content-type"] == "image/jpeg" and Image.open(io.BytesIO(small.content)).width == 480
    assert "private" in big.headers.get("cache-control", "")
    d = second(client)
    assert d.get("/api/postcards").json() == [] and d.get(f"/api/postcards/{c['id']}").status_code == 404
    assert d.delete(f"/api/postcards/{c['id']}", headers=H).status_code in (200, 404)
    assert client.get(f"/api/postcards/{c['id']}").status_code == 200
    assert client.delete(f"/api/postcards/{c['id']}", headers=H).status_code == 200
    assert client.get(f"/api/postcards/{c['id']}").status_code == 404 and client.get("/api/postcards").json() == []
    assert TestClient(client.app).get("/api/postcards").status_code == 401


def test_only_real_pictures_of_a_fair_size(client):
    gps = Image.Exif()
    gps[0x010F] = "SECRET-CAMERA"
    r = client.post("/api/postcards", content=card(data=picture(exif=gps)), headers=BIN)
    assert b"SECRET-CAMERA" not in client.get(f"/api/postcards/{r.json()['id']}").content, "drawn again: nothing rides along"
    for bad in (b"", b"no line of json", card(data=b"not a picture"), card(data=picture()[:300]), card(data=picture(20, 20)), card({"lat": 200}), card(data=picture(fmt="GIF")), b"[1]\n" + picture(), b"\xff\xfe\n" + picture()):
        assert client.post("/api/postcards", content=bad, headers=BIN).status_code == 400, bad[:40]
    huge = client.post("/api/postcards", content=card(data=picture() + b"\0" * (6 * 1024 * 1024 + 9)), headers=BIN)
    assert huge.status_code == 413
    # and only this one door is that wide
    assert client.post("/api/points", content=b"x" * 400_000, headers={**H, "Content-Type": "application/json"}).status_code == 413
    big = client.post("/api/postcards", content=card(data=picture(3600, 2400)), headers=BIN).json()
    assert big["w"] == PC.MAX_SIDE


def test_the_shelf_holds_the_newest_hundred(fresh_db, tmp_path, monkeypatch):
    monkeypatch.setattr(PC, "MOST", 4)
    db = get_db()
    uid = db.insert("INSERT INTO users(username, pw_hash, role, created_at) VALUES('ann','x','user',0)")
    p = PC.Postcards(tmp_path)
    ids = [p.add(uid, {"name": f"n{k}", "lat": 1, "lon": 2}, picture(100, 80))["id"] for k in range(7)]
    left = {c["id"] for c in p.all(uid)}
    assert left == set(ids[-4:]) and len(list((tmp_path / "postcards" / str(uid)).iterdir())) == 8
    assert p.picture(uid + 1, ids[-1]) is None and p.usage() > 0
    p.forget(uid)
    assert not (tmp_path / "postcards" / str(uid)).exists()


def test_the_outlook_over_http(client, monkeypatch):
    svc = client.app.state.svc

    async def tonight(lat, lon, now=None, want=()):
        return {"at": 1, "tz": "America/New_York", "sunset": {"t": 2, "az": 240, "odds": 0.7, "low": 0, "mid": 0, "high": 50, "way": 0}}

    monkeypatch.setattr(svc.skies, "tonight", tonight)
    assert client.get("/api/sky/outlook?lat=35.6&lon=-82.5").json()["sunset"]["odds"] == 0.7
    assert client.get("/api/sky/outlook?lat=95&lon=0").status_code == 422


def test_good_skies_rule_over_http(client):
    p = client.post("/api/points", json={"name": "Home", "lat": LAT, "lon": LON}, headers=H).json()
    ok = {"kind": "good_skies", "pointId": p["id"], "params": {"sunset": True, "dark": False, "aurora": True, "tz": "America/New_York"}, "enabled": True}
    r = client.post("/api/rules", json=ok, headers=H)
    assert r.status_code == 200, r.text
    rule = next(x for x in client.get("/api/rules").json() if x["kind"] == "good_skies")
    assert rule["params"]["dark"] is False and rule["params"]["sunset"] is True
    assert client.post("/api/rules", json={**ok, "params": {**ok["params"], "tz": "Mars/Olympus"}}, headers=H).status_code in (200, 400)
    assert client.post("/api/rules", json={**ok, "pointId": None}, headers=H).status_code in (400, 422)
