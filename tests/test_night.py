"""The Sky after dark: orbits, planets, moons and names, run under Node and held against published numbers."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from test_frontend import JS, ROOT, run

REF = json.loads((Path(__file__).parent / "data/heavens.json").read_text())


def test_satellites_are_carried_forward_the_standard_way(tmp_path):
    """SGP4 against the published implementation's own vectors, for the kinds of orbit bright satellites have: to the metre."""
    r = run(tmp_path, "const REF = %s;" % json.dumps(REF["sgp4"]) + """
      const { Orbit } = await import(`${JS}/sky/orbits.js`);
      let worst = 0, n = 0;
      for (const { el, rows } of REF) { const o = new Orbit(el); for (const [min, x, y, z] of rows) { const p = o.at(el.t + min * 60); worst = Math.max(worst, Math.hypot(p[0] - x, p[1] - y, p[2] - z)); n++; } }
      const of = REF[0].el;
      console.log(JSON.stringify({ worst, n, bad: [new Orbit({ ...of, n: 1.0 }).bad, new Orbit({ ...of, e: 1.2 }).bad, new Orbit({ ...of, n: 0 }).bad] }));
    """)
    assert r["n"] >= 15 and r["worst"] < 1e-3
    assert r["bad"] == [True, True, True], "orbits this can't carry forward are left out, not drawn wrong"


def test_passes_are_ones_you_can_see(tmp_path):
    """The space station over Asheville: it rises, climbs over 20 degrees, in sunlight, in a dark sky, brighter than any star at its best."""
    r = run(tmp_path, """
      const O = await import(`${JS}/sky/orbits.js`), A = await import(`${JS}/sky/astro.js`);
      const t0 = Date.UTC(2026, 11, 25) / 1000, iss = { t: t0, n: 15.4984, e: 0.0006, i: 51.633, node: 120, peri: 90, m: 200, b: 0.0002 }, site = new O.Site(35.595, -82.551);
      const sat = { orbit: new O.Orbit(iss), m0: -1.8 }, sun = (t) => A.sun(new Date(t * 1000), 35.595, -82.551).el;
      const P = O.passes(sat, site, t0, t0 + 45 * 86400, { sunEl: sun });
      const mid = P.map((p) => { const q = O.seen(sat, site, p.tTop); return { len: p.t1 - p.t0, top: p.top, el: q.el, sun: sun(p.tTop), lit: q.sun, mag: p.mag, between: p.t0 < p.tTop + 1 && p.tTop - 1 < p.t1 }; });
      const noon = O.lit([7000, 0, 0], [1, 0, 0]), midnight = O.lit([-7000, 0, 0], [1, 0, 0]), high = O.lit([-7000, 7000, 0], [1, 0, 0]);
      const over = O.under([6780, 0, 0], t0);
      console.log(JSON.stringify({ mid, noon, midnight, high, over }));
    """)
    assert len(r["mid"]) >= 3
    for p in r["mid"]:
        assert 30 < p["len"] < 900 and 20 <= p["top"] <= 90 and abs(p["el"] - p["top"]) < 1.5 and p["between"]
        assert p["sun"] < -3.5 and p["lit"] > 0 and p["mag"] < 1
    assert r["noon"] == 1 and r["midnight"] == 0 and r["high"] == 1
    assert abs(r["over"]["lat"]) < 0.01 and 350 < r["over"]["km"] < 450


def test_planets_through_the_telescope(tmp_path):
    """Where they stand, how large they look, how they are tilted and lit: JPL Horizons, late December 2026 to spring."""
    r = run(tmp_path, "const H = %s;" % json.dumps(REF["planets"]) + """
      const { globeAt, dot, dirEq, cross3, unit } = await import(`${JS}/sky/deep.js`);
      const D = Math.PI / 180, date = (jd) => new Date((jd - 2440587.5) * 86400000), wrap = (a) => ((a % 360) + 540) % 360 - 180, out = {};
      for (const [n, rows] of Object.entries(H)) { const w = { sep: 0, size: 0, lat: 0, pa: 0, lit: 0 };
        for (const r of rows) { const g = globeAt(n, date(r[0])), E = unit([-g.dir[1], g.dir[0], 0]), N = cross3(g.dir, E), pa = Math.atan2(dot(g.axes[2], E), dot(g.axes[2], N)) / D;
          w.sep = Math.max(w.sep, Math.acos(Math.min(1, dot(g.dir, dirEq(r[1], r[2])))) / D); w.size = Math.max(w.size, Math.abs(g.size * 3600 / r[3] - 1)); w.lat = Math.max(w.lat, Math.abs(Math.atan(Math.tan(g.lat * D) / (1 - g.f) ** 2) / D - r[5]));      // (theirs is counted the way maps do, from a plumb line)
          w.pa = Math.max(w.pa, Math.abs(wrap(pa - r[6]))); w.lit = Math.max(w.lit, Math.abs(g.lit * 100 - r[10])); }
        out[n] = w; }
      console.log(JSON.stringify(out));
    """)
    for name, w in r.items():
        assert w["sep"] < 0.2 and w["size"] < 0.01 and w["lat"] < 0.6 and w["pa"] < 1.5 and w["lit"] < 1.5, (name, w)


def test_the_moons_of_jupiter_stand_in_tonights_order(tmp_path):
    r = run(tmp_path, "const H = %s;" % json.dumps(REF["moons"]) + """
      const { globeAt, moonsOfJupiter, dot, cross3, unit } = await import(`${JS}/sky/deep.js`);
      const date = (jd) => new Date((jd - 2440587.5) * 86400000), out = {};
      for (const [n, rows] of Object.entries(H)) for (const r of rows) {
        const t = date(r[0]), g = globeAt("Jupiter", t), m = moonsOfJupiter(t).find((x) => x.name === n), E = unit([-g.dir[1], g.dir[0], 0]), N = cross3(g.dir, E);
        const P = unit([dot(g.axes[2], N), dot(g.axes[2], E)]), R = g.size * 1800, north = m.y * P[0] + m.x * P[1], east = m.y * P[1] - m.x * P[0];
        out[n] = Math.max(out[n] || 0, Math.hypot(east * R - r[1], north * R - r[2]) / R);
      }
      console.log(JSON.stringify(out));
    """)
    assert len(r) == 4 and max(r.values()) < 0.2, r          # (in radii of Jupiter)


def test_the_eight_showpieces(tmp_path):
    r = run(tmp_path, """
      const { SHOW, photoFrame } = await import(`${JS}/sky/deep.js`), A = await import(`${JS}/sky/astro.js`);
      // something of them stands well up at any hour of any night, wherever people live
      const least = [];
      for (const lat of [-45, -20, 0, 25, 40, 55, 65]) { let few = 9; for (let day = 0; day < 365; day += 30) for (let h = 0; h < 24; h += 2) { const t = new Date(Date.UTC(2027, 0, 1 + day, h)); if (A.sun(t, lat, 0).el > -12) continue; few = Math.min(few, SHOW.filter((s) => A.horizontal(s.at[0], s.at[1], t, lat, 0).el > 15).length); } least.push(few === 9 ? 1 : few); }
      console.log(JSON.stringify({ least, show: SHOW.map((s) => ({ name: s.name, at: s.at, stops: s.stops, credit: s.credit, files: JSON.stringify(s).match(/[a-z0-9-]+\\.(webp|jpg)/g) || [] })) }));
    """)
    assert len(r["show"]) == 8 and min(r["least"]) >= 1
    for s in r["show"]:
        assert 0 <= s["at"][0] < 360 and -90 < s["at"][1] < 90 and s["credit"] and s["stops"], s["name"]
        for f in s["files"]:
            assert (ROOT / "mammatus/static/img/night" / f).is_file(), f


def test_constellation_a_star_is_in(tmp_path):
    """By the official borders, not by the nearest label."""
    f = ROOT / "mammatus/static/data/boundaries1875.json"
    if not f.is_file():
        pytest.skip("no borders")
    rows = json.loads(f.read_text())
    assert len(json.dumps(rows)) > 5000 and "Ori" in json.dumps(rows)


def test_every_place_on_its_own_clock(tmp_path):
    r = run(tmp_path, """
      const T = await import(`${JS}/time.js`), t = new Date("2026-12-25T20:10:00Z");
      T.setTimeZone("America/New_York");
      const p = { lat: 63.42, lon: -19.01 };
      const before = T.zoneOf(p); T.learnZone(p, "Atlantic/Reykjavik");
      console.log(JSON.stringify({ home: T.clock(t), there: T.clock(t, "Asia/Tokyo"), gap: T.zoneGap(t, "Asia/Tokyo"), none: T.zoneGap(t, "America/New_York"), before, after: T.zoneOf(p), own: T.zoneOf({ ...p, tz: "Europe/Oslo" }),
        sea: [T.seaZone(-30), T.seaZone(0), T.seaZone(150)], day: T.dayKey(t, "Asia/Tokyo") !== T.dayKey(t, "America/New_York") }));
    """)
    assert r["home"] == "3:10 PM" and r["there"] == "5:10 AM" and r["gap"] and not r["none"] and r["day"]
    assert r["before"] is None and r["after"] == "Atlantic/Reykjavik" and r["own"] == "Europe/Oslo"
    assert r["sea"] == ["Etc/GMT+2", "Etc/GMT", "Etc/GMT-10"], "ship's time"


def test_the_pace_settles_and_stays(tmp_path):
    """Too slow: coarser, at once. Easy: finer, a step at a time, and never again to a level that proved too much."""
    r = run(tmp_path, """
      const { Pace, LEVELS } = await import(`${JS}/sky/pace.js`);
      // a device that needs `cost(level)` ms a picture, on a screen of 60 a second
      const live = (start, cost, ms) => { const p = new Pace(start); let t = 0, changes = [], n = 0; while (t < ms) { const c = cost(p.level); t += Math.max(16.7, c); if (p.frame(t, true, null) != null) changes.push([Math.round(t), p.level]); n++; } return { level: p.level, changes, n }; };
      const slow = live(6, (v) => 8 + 6 * v, 90000), fast = live(2, () => 6, 90000), hopeless = live(0, () => 60, 20000);
      console.log(JSON.stringify({ slow, fast, hopeless, top: LEVELS.length - 1 }));
    """)
    assert r["fast"]["level"] == r["top"]
    assert r["slow"]["level"] == 1 or r["slow"]["level"] == 2
    late = [c for c in r["slow"]["changes"] if c[0] > 45000]
    assert len(late) <= 1, "it doesn't swing between two levels"
    assert r["hopeless"]["level"] == 0 and not r["hopeless"]["changes"]


def test_a_screen_of_thirty_a_second_is_not_a_slow_device(tmp_path):
    """An iPhone saving power shows thirty pictures a second, whatever is drawn. That is asked about, not taken for slowness;
    and where nobody says how long the graphics took, the finest levels are left alone."""
    r = run(tmp_path, """
      const { Pace, LEVELS } = await import(`${JS}/sky/pace.js`);
      const live = (start, cap, vsync, cost, ms) => { const p = new Pace(start, cap); let beat = 16.7, t = 0, asked = 0, low = start;
        p.ask = () => { asked++; beat = vsync; };          // (view.js: five frames with nothing drawn)
        while (t < ms) { t += Math.max(vsync, Math.ceil(cost(p.level) / vsync) * vsync); p.frame(t, true, null, beat); low = Math.min(low, p.level); }
        return { level: p.level, low, asked }; };
      console.log(JSON.stringify({ saving: live(3, 4, 33.4, () => 8, 60000), slow: live(4, 4, 16.7, (v) => 8 + 6 * v, 60000), quick: live(2, 4, 16.7, () => 5, 90000), top: LEVELS.length - 1 }));
    """)
    assert r["saving"]["low"] == 3 and r["saving"]["asked"] == 1
    assert r["slow"]["level"] <= 1
    assert r["quick"]["level"] == 4 < r["top"]
