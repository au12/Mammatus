"""The front end's own knowledge, run under Node: the words, the pictures, the sums and the astronomy."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from mammatus.data import sky
from mammatus.data.catalog import PRODUCTS

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "mammatus/static/js"


def run(tmp_path, code: str):
    """Runs a piece of JavaScript as a module; it answers with one line of JSON on stdout."""
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    script = tmp_path / "t.mjs"
    # (just enough of a browser for modules that look at it while they load)
    script.write_text("""
      const nop = () => {}, el = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "style" || k === "dataset" ? {} : el), apply: () => el, construct: () => el, set: () => true });
      globalThis.window ??= globalThis; globalThis.document ??= el; globalThis.matchMedia ??= () => ({ matches: false, addEventListener: nop });
      globalThis.localStorage ??= { getItem: () => null, setItem: nop, removeItem: nop }; globalThis.addEventListener ??= nop; globalThis.location ??= new URL("http://x/");
      const JS = %s;
      """ % json.dumps(JS.as_posix()) + code)
    out = subprocess.run([node, str(script)], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-3000:]
    return json.loads(out.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module")
def know(tmp_path_factory):
    return run(tmp_path_factory.mktemp("know"), """
      const k = await import(`${JS}/know.js`), l = await import(`${JS}/ui/learn.js`), a = await import(`${JS}/art.js`);
      console.log(JSON.stringify({ clouds: k.CLOUDS, maps: k.MAPS, groups: k.GROUPS, words: k.WORDS, topics: l.TOPICS, scenes: Object.keys(a.SCENES),
        art: Object.fromEntries(Object.keys(k.CLOUDS).map((g) => [g, a.cloudArt(g)])), pictures: Object.fromEntries(Object.keys(a.SCENES).map((s) => [s, a.sceneArt(s)])) }));
    """)


def test_every_map_is_explained_in_plain_words(know):
    ids = {p.id for p in PRODUCTS}
    assert ids <= set(know["maps"]), f"maps with no words: {ids - set(know['maps'])}"
    for key, m in know["maps"].items():
        assert m["name"] and m["short"] and len(m["read"]) > 30, key
        assert len(m["short"]) <= 48, f"{key}: {m['short']!r} is too long for a list"
    # and each of them can be found in the list of maps, once
    listed = [k for g in know["groups"] for k in g["maps"]]
    assert len(listed) == len(set(listed)) and ids <= set(listed), ids - set(listed)


def test_every_cloud_the_server_names_has_words_and_a_picture(know):
    assert set(sky.GENERA) == set(know["clouds"])
    for g, c in know["clouds"].items():
        assert c["name"] == sky.GENERA[g] and c["nick"] and c["what"] and c["day"] and c["fun"]
        assert "undefined" not in know["art"][g] and "NaN" not in know["art"][g]
        for name in (f"{g}.webp", f"{g}-s.webp"):
            f = ROOT / "mammatus/static/img/clouds" / name
            assert f.is_file() and f.read_bytes()[8:12] == b"WEBP", name
            assert f.stat().st_size < 260_000, f"{name} is heavy for a phone"


def test_lessons_lead_somewhere(know):
    topics = {t["id"]: t for t in know["topics"]}
    maps, pages = set(know["maps"]), set(topics) | {"atlas", "maps", "words", "game"} | {f"cloud:{g}" for g in know["clouds"]}
    assert len(topics) == len(know["topics"]) >= 12
    for t in know["topics"]:
        assert t["scene"] in know["scenes"] and len(t["body"]) >= 2, t["id"]
        for go in t.get("tryIt", []):
            assert go.get("map") in (None, "radar", *maps) or go["map"].startswith("sat:"), go
            assert go.get("page") in (None, *pages), go
    for key, m in know["maps"].items():
        assert m.get("learn") in (None, *pages), f"{key} points at a lesson that isn't there"
    for name, svg in know["pictures"].items():
        assert "undefined" not in svg and "NaN" not in svg, name
    words = [w for w, _ in know["words"]]
    assert len(words) == len(set(words)) >= 25


def test_sun_and_planets_are_where_they_should_be(tmp_path):
    """Against published times (US Naval Observatory, to the minute) and positions (JPL Horizons, to half a degree)."""
    r = run(tmp_path, """
      const A = await import(`${JS}/sky/astro.js`), at = (s) => Date.parse(s) / 1000, lat = 40.7128, lon = -74.006;
      const cross = (day, rising) => A.sunCrossing(at(day), lat, lon, -0.27, rising);
      const p = (s) => Object.fromEntries(A.planets(new Date(s), lat, lon).map((x) => [x.name, x]));
      console.log(JSON.stringify({
        rise: cross("2024-06-20T05:00:00Z", true) - at("2024-06-20T09:25:00Z"), set: cross("2024-06-20T14:00:00Z", false) - at("2024-06-21T00:31:00Z"),
        winterRise: cross("2024-12-21T06:00:00Z", true) - at("2024-12-21T12:17:00Z"), winterSet: cross("2024-12-21T15:00:00Z", false) - at("2024-12-21T21:32:00Z"),
        polar: A.sunCrossing(at("2024-06-20T00:00:00Z"), 78, 15, -0.27, true) ?? null,
        names: Object.keys(p("2024-12-07T03:00:00Z")), jup: p("2024-12-07T05:00:00Z").Jupiter }));
    """)
    for k in ("rise", "set", "winterRise", "winterSet"):
        assert abs(r[k]) < 150, (k, r[k])
    assert r["polar"] is None                       # the midnight sun doesn't rise
    assert {"Venus", "Mars", "Jupiter", "Saturn"} <= set(r["names"])
    # Jupiter at opposition on 7 December 2024 stands high in the south around midnight, as bright as it gets
    assert r["jup"]["el"] > 65 and 150 < r["jup"]["az"] < 215 and r["jup"]["mag"] < -2.4


def test_forecast_in_words(tmp_path):
    """One answer out of several models: how much falls, how sure it is, and what to say about it."""
    r = run(tmp_path, """
      const { digest, nextRain, nowIndex } = await import(`${JS}/forecast.js`);
      const { setTimeZone } = await import(`${JS}/time.js`);
      setTimeZone("UTC");
      const t0 = Math.floor(Date.now() / 86400000) * 86400, N = 240, time = Array.from({ length: N }, (_, k) => t0 + 3600 * k);
      const model = (rain, warm = 0, cut = N) => { const f = (g) => time.map((_, k) => (k < cut ? g(k) : null)); return { temperature_2m: f((k) => 10 + warm + 5 * Math.sin(k / 24 * 6.283)), precipitation: f(rain), snowfall: f(() => 0), weather_code: f((k) => (rain(k) >= 0.1 ? 61 : 1)), cloud_cover: f((k) => (rain(k) ? 95 : 20)), wind_speed_10m: f(() => 3), wind_direction_10m: f(() => 350), wind_gusts_10m: f(() => 6) }; };
      const f = (rains, warm = []) => digest({ time, models: Object.fromEntries(rains.map((x, i) => [`m${i}`, model(x, warm[i] || 0)])) });
      const noon = t0 + 12 * 3600, dry = () => 0, at = (d, h = 0, len = 6) => (k) => (k >= d * 24 + h && k < d * 24 + h + len ? 1 : 0);
      const say = (x) => nextRain(x, noon).text;
      const agree = f([dry, dry, dry, dry]), late = f([at(6), at(6), at(6), at(6)]), soon = f([at(0, 15), at(0, 15), at(0, 15), at(0, 16)]);
      const raining = f([at(0, 10, 8), at(0, 10, 8), at(0, 10, 8)]), scattered = f([at(2, 2, 2), at(2, 9, 2), at(2, 16, 2), at(2, 20, 2)]);
      const half = f([at(1, 6), at(1, 6), dry, dry], [0, 6, -4, 1]);
      console.log(JSON.stringify({ dry: say(agree), late: say(late), soon: nextRain(soon, noon), raining: say(raining), scattered: say(scattered), days: agree.days.length,
        sure: agree.days[1].sure, unsure: half.days[1].sure, chance: half.days[1].chance, all: soon.days[0].chance, none: agree.days[1].chance, rain: soon.days[0].rain, dir: agree.hourly.dir[0], now: nowIndex(agree.hourly, noon) }));
    """)
    assert r["dry"] == "Dry for the next 7 days"
    assert r["late"] == "Dry for the next 5 days", "rain in six days must not be called a dry week"
    assert r["soon"]["soon"] and r["soon"]["text"] == "Rain likely from about 3 PM"
    assert r["raining"] == "Rain until about 6 PM"
    assert r["scattered"].startswith("Rain likely on "), "every model has a wet day, each at another hour"
    assert r["days"] == 10 and r["now"] == 12
    assert r["sure"] == 3 and r["unsure"] == 1 and 40 <= r["chance"] <= 60 and r["all"] >= 90 and r["none"] <= 5
    assert abs(r["rain"] - 6) < 0.01 and abs(r["dir"] - 350) < 0.01


def test_best_forecast_joins_the_models(tmp_path):
    """The sharpest model near home for as long as it reaches, then the global ones, in one timeline without gaps or repeats."""
    r = run(tmp_path, """
      const { bestSteps } = await import(`${JS}/layers.js`);
      const now = Date.UTC(2026, 11, 25, 15), run = "2026122512", steps = (n, by = 1) => Array.from({ length: Math.floor(n / by) + 1 }, (_, k) => k * by);
      const app = (lat, lon, zoom) => ({ renderer: { camera: { lat, lon, zoom } }, catalog: { products: [{ id: "t2m", models: ["hrrr", "gfs", "ecmwf"] }, { id: "nope", models: [] }], models: [{ id: "hrrr" }, { id: "gfs" }, { id: "ecmwf" }] },
        model: (id) => ({ id }), runs: { hrrr: [{ run, steps: steps(18) }], gfs: [{ run, steps: steps(384, 3) }], ecmwf: [{ run, steps: steps(240, 3) }] } });
      const near = bestSteps(app(38, -90, 5), "t2m", now), far = bestSteps(app(48, 10, 5), "t2m", now), none = bestSteps(app(38, -90, 5), "nope", now);
      const t = near.map((s) => +s.time);
      console.log(JSON.stringify({ first: near[0]?.model, last: near.at(-1)?.model, order: t.every((x, i) => !i || x > t[i - 1]), days: (t.at(-1) - now) / 86400000, far: [...new Set(far.map((s) => s.model))], none: none.length, all: near.every((s) => s.run === run) }));
    """)
    assert r["first"] == "hrrr" and r["last"] in ("gfs", "ecmwf") and r["order"] and r["all"]
    assert 6 < r["days"] < 9 and "hrrr" not in r["far"] and r["far"] and r["none"] == 0


def test_atlas_skies_are_the_clouds_they_say():
    """tools/skies.py: the weather behind each atlas picture holds that cloud, by the server's own naming."""
    import sys

    sys.path.insert(0, str(ROOT / "tools"))
    try:
        import skies
    finally:
        sys.path.pop(0)
    assert set(skies.VIEWS) == set(sky.GENERA)
    for g in skies.VIEWS:
        head, _, _ = sky.unpack(sky.pack(skies.box(sky, f"atlas-{g}", 38.0, None, 250.0), {}))
        found = {ly["genus"] for ly in head["layers"]} | {c.get("genus", "Cb") for c in head["cells"]}
        # (the towers and the storm stand well away from the point, whose own column is what is named)
        assert g in found or g in ("TCu", "Cb"), (g, found)


def test_haze_has_no_seam_at_eye_level(tmp_path):
    """The air a level look goes through, against adding it up piece by piece: a shortcut for level rays once drew a stripe along the horizon."""
    r = run(tmp_path, r"""
      const { BG_FS } = await import(`${JS}/sky/shaders.js`);
      const body = BG_FS.match(/float airDepth\(vec3 ro, vec3 rd, float t, float H\) \{([\s\S]*?)\n\}/)[1].replace(/\/\/.*$/gm, "").replace(/\bfloat /g, "let ");
      const air = new Function("ro", "rd", "t", "H", "u_elev", "max", "abs", "exp", body);
      let worst = 0;
      for (const H of [8, 1.3]) for (const elev of [0, 1.6]) for (const t of [2, 20, 600]) for (let z = -0.0021; z <= 0.06; z += 0.0007) {
        let sum = 0;
        for (let i = 0; i < 4000; i++) sum += Math.exp(-Math.max(0.1 + elev + z * t * (i + 0.5) / 4000, 0) / H) * t / 4000;
        if (0.1 + elev + z * t < 0) continue;                      // (into the sea: the ground stops the ray there)
        worst = Math.max(worst, Math.abs(air({ z: 0.1 }, { z }, t, H, elev, Math.max, Math.abs, Math.exp) / sum - 1));
      }
      console.log(JSON.stringify(worst));
    """)
    assert r < 0.01


def test_rain_falls_only_under_its_cloud(tmp_path):
    r = run(tmp_path, """
      const { SkyView } = await import(`${JS}/sky/view.js`);
      const near = (up, layers, kind = "rain") => {
        const v = { cur: { head: { layers, precip: { kind, wc: 0.15 }, profile: { t: Array(40).fill(286), u: [0, 3], v: [0, 1] } } }, grounded: 1, appear: { v: 1 }, camZ: up, groundAt: () => 0 };
        let F; for (let i = 0; i < 200; i++) F = SkyView.prototype.falling.call(v, 1000 + i * 100);
        return F.rain + F.snow;
      };
      const deck = [{ genus: "St", cover: 0.95, base: 320, top: 1000, precip: "rain" }], plain = [{ genus: "Sc", cover: 0.9, base: 900, top: 1600 }];
      console.log(JSON.stringify({ ground: near(0, deck), over: near(1.35, deck), unmarked: near(0.2, plain), overPlain: near(1.7, plain), snow: near(0, deck, "snow") }));
    """)
    assert r["ground"] > 0.1 and r["snow"] > 0.1 and r["unmarked"] > 0.1
    assert r["over"] < 0.01 and r["overPlain"] < 0.01, "no rain out of a blue sky, over the cloud it falls from"
