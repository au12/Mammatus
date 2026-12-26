"""*Surprise me*, *Find one now*, and the planet's file behind them: the places, the deck, and the sums, without a network."""

from __future__ import annotations

import asyncio
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import numpy as np
import pytest

from mammatus.data import planet as PL, sky as SKY, trips as TR
from mammatus.db import get_db

PLACES = json.loads((Path(TR.__file__).parent / "places.json").read_text(encoding="utf-8"))
T0 = 1798221600.0          # 2026-12-25 18:00 UTC


def test_the_viewpoints_are_sound():
    assert len(PLACES) >= 150 and len({p["id"] for p in PLACES}) == len(PLACES) and len({p["name"] for p in PLACES}) == len(PLACES)
    kinds = Counter(p["kind"] for p in PLACES)
    assert set(kinds) == {"mountain", "coast", "island", "plain"} and min(kinds.values()) >= 18, kinds
    for p in PLACES:
        assert -85 < p["lat"] < 85 and -180 <= p["lon"] <= 180 and 0 <= p["face"] < 360 and 0 <= p["score"] <= 1, p["id"]
        # (one lies where two countries both say it is theirs: it names neither)
        assert (p["country"] or p["id"] == "concordia") and p["region"] and p["view"] and len(p["view"]) <= 90 and not p["view"].endswith("."), p["id"]
        # its clock is one that could be on the wall there
        off = ZoneInfo(p["tz"]).utcoffset(__import__("datetime").datetime(2026, 12, 25)).total_seconds() / 3600
        assert abs((off - p["lon"] / 15 + 12) % 24 - 12) < 3.6, (p["id"], p["tz"])


class Planet:
    """Just enough of the planet's file for the deck."""

    def __init__(self):
        self.enabled = True
        self.sky = SimpleNamespace(pool=ThreadPoolExecutor(1))
        a = SimpleNamespace(run="2026122512")
        self.c = SimpleNamespace(main=a, a=a, b=a, mix=0.0, sea=[(0.8, -20.0 + 4 * k, -120.0 + 9 * k, "towers", float(PL.astro.sun(T0, -20.0 + 4 * k, -120.0 + 9 * k)[1])) for k in range(12)])

    async def census(self, t=None):
        return self.c

    def head(self, step, lat, lon):
        return {"layers": [{"genus": "Cu", "cover": 0.3, "base": 1200, "top": 2400}], "cells": []}


@pytest.fixture
def dealer(fresh_db, monkeypatch):
    s = TR.TripService(Planet(), None, get_db())
    s.random.seed(4)
    rnd = np.random.default_rng(3)
    base = rnd.uniform(0.3, 1.0, len(PLACES))
    # (a real sky: how high the sun is where; the weather a throw for each place)
    async def rate(t):
        out = []
        for i, p in enumerate(PLACES):
            el = float(PL.astro.sun(t, p["lat"], p["lon"])[1])
            out.append({"i": i, "score": float(base[i]), "el": el, "what": "stars" if el < -13 else "puffs", "face": p["face"], "alt": 0.0, "lights": 0})
        return out

    monkeypatch.setattr(s, "rate", rate)
    monkeypatch.setattr(PL.astro, "sun", PL.astro.sun)
    return s


def test_trips_are_dealt_not_rolled(dealer):
    """In every twenty one ocean, seven mountains; nothing twice in fifty; few nights; never the same continent twice running."""
    trips = [asyncio.run(dealer.deal(1, T0 + 60 * k)) for k in range(120)]
    kinds = Counter(q["kind"] for q in trips)
    assert 4 <= kinds["ocean"] <= 6 and 36 <= kinds["mountain"] <= 48 and kinds["island"] >= 18 and kinds["plain"] >= 12, kinds
    ids = [q["id"] for q in trips]
    for k in range(len(ids)):
        assert ids[k] not in ids[max(0, k - TR.MEMORY + 1):k], "a place comes up again too soon"
    lights = [TR.light_of(q["sunEl"]) for q in trips]
    for k in range(len(lights) - 7):
        assert lights[k:k + 8].count("night") <= 3
    # and each says which cloud it is about, as the frame that will be drawn has it
    assert all(q.get("cloud") == ("Cu" if q["what"] == "puffs" else None) for q in trips)
    regions = [q.get("region") for q in trips]
    assert sum(bool(a) and a == b for a, b in zip(regions, regions[1:])) <= 12
    # another person has a deck of their own
    assert asyncio.run(dealer.deal(2, T0))["id"] in set(ids) | {p["id"] for p in PLACES}
    dealer.forget(1)
    assert get_db().get_meta("trips:1") is None


def test_a_wish_is_met_or_refused(dealer):
    q = asyncio.run(dealer.pick(1, "stars", T0))
    assert TR.light_of(q["sunEl"]) == "night"
    q = asyncio.run(dealer.pick(1, "sunset", T0))
    assert -4 < q["sunEl"] < 6
    with pytest.raises(SKY.NotAvailable):
        asyncio.run(dealer.pick(1, "aurora", T0))


def test_no_gray_walls(dealer, monkeypatch):
    monkeypatch.setattr(dealer.planet, "head", lambda *a: {"layers": [{"genus": "Ns", "cover": 1.0, "base": 300, "top": 6000}], "cells": []})
    with pytest.raises(SKY.NotAvailable):
        asyncio.run(dealer.deal(1, T0))


def test_time_is_made_of_two_forecast_hours():
    """The planet's file comes every three hours: a moment is a blend of the two around it, from the newest run that has both."""
    s = PL.PlanetService.__new__(PL.PlanetService)
    late, early = SimpleNamespace(run="2026122518", steps=[0, 3]), SimpleNamespace(run="2026122512", steps=list(range(0, 121, 3)))
    s.runs = SimpleNamespace(runs=lambda m: [late, early])
    assert PL.PlanetService.around(s, T0 + 1.5 * 3600) == ("2026122512", 6, 9, 0.5), "hour 0 of the newest lacks fields: the one before it"
    assert PL.PlanetService.around(s, T0) == ("2026122512", 6, 6, 0.0)
    assert PL.PlanetService.around(s, T0 + 3 * 3600)[:3] == ("2026122518", 3, 3)
    with pytest.raises(SKY.NotAvailable):
        PL.PlanetService.around(s, T0 + 40 * 86400)


def test_find_and_trips_over_http(fresh_db, no_limits, monkeypatch):
    from fastapi.testclient import TestClient
    from mammatus.app import create_app

    H = {"X-Mammatus": "1", "Origin": "http://testserver"}
    with TestClient(create_app()) as c:
        assert c.get("/api/sky/find/Cb").status_code == 401 and c.post("/api/sky/surprise", headers=H).status_code == 401
        assert c.post("/api/auth/setup", json={"code": get_db().get_meta("setup_token"), "username": "adam", "password": "a fine long passphrase"}, headers=H).status_code == 200
        assert c.get("/api/sky/find/Zz").status_code in (400, 404, 422)
        assert c.get("/api/sky/find/../../etc").status_code in (404, 422)
        svc = c.app.state.svc

        async def find(kind, t=None):
            return {"kind": kind, "spots": [{"lat": 1.0, "lon": 2.0}]}

        monkeypatch.setattr(svc.planet, "find", find)
        r = c.get("/api/sky/find/Cb")
        assert r.status_code == 200 and r.json()["spots"]


def test_names_and_bearings_in_the_browser(tmp_path):
    from test_frontend import run

    r = run(tmp_path, """
      const S = await import(`${JS}/skies.js`);
      const cities = [{ name: "Alice Springs", adm: "Northern Territory", cc: "AU", lat: -23.7, lon: 133.88, pop: 25000, rank: 1 }, { name: "Reykjavik", adm: "", cc: "IS", lat: 64.15, lon: -21.94, pop: 130000, rank: 0 }];
      console.log(JSON.stringify({ west: S.nameSpot(cities, -23.7, 133.2), sea: S.nameSpot(cities, 60, -28, { sea: true }), miles: S.milesWords(64), b: S.bearing(0, 0, 0, 10) }));
    """)
    assert "Alice Springs" in json.dumps(r["west"]) and "west" in json.dumps(r["west"])
    assert "Reykjavik" in json.dumps(r["sea"]) and "southwest" in json.dumps(r["sea"])
    assert "40 miles" in r["miles"] and abs(r["b"] - 90) < 1
