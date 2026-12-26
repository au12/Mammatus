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
      const w = await import(`${JS}/where.js`);
      console.log(JSON.stringify({ clouds: k.CLOUDS, mammatus: k.MAMMATUS, families: k.FAMILIES.map((f) => f.maps.map((m) => m[0])), where: w.WHERE, pointed: Object.fromEntries(Object.keys(k.MAPS).map((m) => [m, w.whereOn(m)])), said: k.WORDS.map(([x]) => w.whereOfWord(x)).filter(Boolean), maps: k.MAPS, groups: k.GROUPS, words: k.WORDS, topics: l.TOPICS, scenes: Object.keys(a.SCENES),
        art: Object.fromEntries(Object.keys(k.CLOUDS).map((g) => [g, a.cloudArt(g)])), pictures: Object.fromEntries(Object.keys(a.SCENES).map((s) => [s, a.sceneArt(s)])) }));
    """)


def test_every_map_is_explained_in_plain_words(know):
    ids = {p.id for p in PRODUCTS}
    assert ids <= set(know["maps"]), f"maps with no words: {ids - set(know['maps'])}"
    for key, m in know["maps"].items():
        assert m["name"] and m["short"] and len(m["read"]) > 30, key
        assert len(m["short"]) <= 48, f"{key}: {m['short']!r} is too long for a list"
    # and each of them can be found in the list of maps, once: by itself, or in the choice of a near-twin's legend
    twins = {f[0]: f[1:] for f in know["families"]}
    listed = [k for g in know["groups"] for m in g["maps"] for k in (m, *twins.get(m, []))]
    assert len(listed) == len(set(listed)) and ids <= set(listed), ids - set(listed)


def test_every_cloud_the_server_names_has_words_and_a_picture(know):
    assert set(sky.GENERA) == set(know["clouds"])
    for g, c in {**know["clouds"], "mammatus": know["mammatus"]}.items():
        assert c["name"] == sky.GENERA.get(g, "Mammatus") and c["like"] and c["what"] and c["day"] and c["fun"]
        assert len(c["like"]) <= 40, f"{g}: {c['like']!r} is too long for a card"
        assert "undefined" not in know["art"].get(g, "") and "NaN" not in know["art"].get(g, "")
        for name in (f"{g}.webp", f"{g}-s.webp"):
            f = ROOT / "mammatus/static/img/clouds" / name
            assert f.is_file() and f.read_bytes()[8:12] == b"WEBP", name
            assert f.stat().st_size < 260_000, f"{name} is heavy for a phone"


def test_the_sky_calls_clouds_by_their_names(tmp_path):
    """The sentence about the sky says which cloud it is, whatever there is of it, by day and by night."""
    said = run(tmp_path, """
      const { skyWords } = await import(`${JS}/sky/words.js`), { CLOUDS, fullName } = await import(`${JS}/know.js`);
      const L = (genus, cover, base = 1500, precip = "none") => ({ genus, cover, base, top: base + 900, precip });
      const out = [];
      for (const g of Object.keys(CLOUDS)) for (const c of [0.1, 0.4, 0.7, 0.95]) for (const sun of [40, -30]) out.push([CLOUDS[g].name, skyWords({ layers: [L(g, c)] }, sun)]);
      out.push(["Cirrostratus", skyWords({ layers: [L("Cu", 0.3), L("Cs", 0.6, 8000), L("Ci", 0.2, 9000)] }, 40)]);
      out.push(["Stratocumulus", skyWords({ layers: [L("Sc", 0.9, 700, "snow")], precip: { kind: "snow" } }, 20)]);
      out.push(["Virga", skyWords({ layers: [L("Ac", 0.6, 3000, "virga")], precip: { kind: "virga" } }, 20)]);
      const anvil = { ...L("Cs", 1, 8000), anvil: true }, mam = { over: 0.6, near: 0.7, az: 90, d: 10, base: 8000 }, storm = { az: 90, d: 27, base: 1000, top: 13000 };
      out.push(["Mammatus overhead, under the anvil of a cumulonimbus", skyWords({ layers: [anvil] }, 4, null, { mam })]);
      out.push(["Mammatus in the east", skyWords({ layers: [L("Cu", 0.2)] }, 4, null, { mam: { ...mam, over: 0.05 } })]);
      out.push(["anvil of a cumulonimbus", skyWords({ layers: [anvil] }, 30)]);
      out.push(["Scattered cumulus, with the anvil of a cumulonimbus", skyWords({ layers: [L("Cu", 0.3), anvil] }, 30)]);
      for (const layers of [[L("Cu", 0.3)], []]) out.push(["A cumulonimbus stands 15 miles to the east", skyWords({ layers }, 30, null, { storm })]);
      const up = (m, ...layers) => skyWords({ layers, precip: { kind: "rain" } }, 30, null, { up: m }), St = L("St", 1, 320, "rain"), Cs = L("Cs", 0.9, 8000);
      out.push(["Drizzle falling from stratus", skyWords({ layers: [St], precip: { kind: "rain" } }, 30)], ["Over a sea of stratus.", up(1500, St)], ["Over a sea of stratus, under cirrostratus.", up(1500, St, Cs)]);
      out.push(["Inside the stratus.", up(700, St, Cs)], ["Over scattered cumulus.", up(3000, L("Cu", 0.3))], ["Drizzle falling from stratus", up(280, St)]);
      out.push(["Aurora borealis: strong, low in the east. Clear and dark.", skyWords({ layers: [] }, -30, null, { aurora: { name: "Aurora borealis", say: "Strong, low in the east · estimated" } })]);
      if (/not a cloud/i.test(skyWords({ layers: [] }, 30, null, { storm }))) throw new Error("a storm in a sky without a cloud");
      console.log(JSON.stringify({ out, full: [fullName({ genus: "Cu", species: "humilis" }), fullName({ genus: "TCu", species: "congestus" }), fullName({ genus: "Cb", species: "capillatus incus" }), fullName({ genus: "St", species: null })] }));
    """)
    for name, s in said["out"]:
        assert name.lower() in s.lower() and "undefined" not in s, (name, s)
    assert said["full"] == ["Cumulus humilis", "Cumulus congestus", "Cumulonimbus capillatus incus", "Stratus"]


def test_lessons_lead_somewhere(know):
    topics = {t["id"]: t for t in know["topics"]}
    maps, pages = set(know["maps"]), set(topics) | {"atlas", "maps", "words", "game"} | {f"cloud:{g}" for g in (*know["clouds"], "mammatus")}
    assert len(topics) == len(know["topics"]) >= 12
    for t in know["topics"]:
        assert t["scene"] in know["scenes"] and len(t["body"]) >= 2, t["id"]
        for go in t.get("tryIt", []):
            assert go.get("map") in (None, "radar", *maps) or go["map"].startswith("sat:"), go
            assert go.get("page") in (None, *pages), go
            assert go.get("where") in (None, *know["where"]) and go.get("find") in (None, "mammatus", *know["clouds"]) and go.get("want") in (None, "sunset", "stars", "aurora"), go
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
    assert set(skies.VIEWS) == {*sky.GENERA, "mammatus"}
    for g in skies.VIEWS:
        head, _, _ = sky.unpack(sky.pack(skies.box(sky, f"atlas-{g}", 38.0, None, 250.0), {}))
        found = {ly["genus"] for ly in head["layers"]} | {c.get("genus", "Cb") for c in head["cells"]}
        # (the towers and the storm stand well away from the point, whose own column is what is named)
        assert head["mammatus"] > 0.5 if g == "mammatus" else g in found or g in ("TCu", "Cb"), (g, found)
        # (and the ice a storm has spread out overhead is its anvil, not a cirrostratus)
        assert any(ly.get("anvil") for ly in head["layers"]) == (g == "mammatus"), (g, head["layers"])


def test_haze_has_no_seam_at_eye_level(tmp_path):
    """The air a level look goes through, against adding it up piece by piece: a shortcut for level rays once drew a stripe along the horizon."""
    r = run(tmp_path, r"""
      const { COMMON } = await import(`${JS}/sky/shaders.js`);
      const body = COMMON.match(/float airDepth\(vec3 ro, vec3 rd, float t, float H\) \{([\s\S]*?)\n\}/)[1].replace(/\/\/.*$/gm, "").replace(/\bfloat /g, "let ");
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


# ------------------------------------------------------------------ "Show me where"

def test_what_can_be_pointed_at_is_on_a_map(know):
    maps, ids = set(know["maps"]), {p.id for p in PRODUCTS} | {"radar", "aurora"}
    for name, w in know["where"].items():
        assert w["map"] in maps & ids and w["none"] and (w.get("title") or w.get("front")), name
        assert sum(k in w for k in ("front", "hilo", "least", "most", "strikes")) == 1, name
    assert set(filter(None, know["pointed"].values())) <= set(know["where"]) and set(know["said"]) <= set(know["where"])
    assert know["pointed"]["ptype"] and know["pointed"]["t2m"] is None, "nobody needs showing where temperature is"


def test_the_strongest_places_on_a_grid(tmp_path):
    r = run(tmp_path, """
      const { peaks } = await import(`${JS}/where.js`);
      // a map of the whole Earth in whole degrees with three humps, two of them close together, one across the date line
      const w = 360, h = 181, q = new Uint16Array(w * h).fill(1), put = (lat, lon, v) => { for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const jj = 90 - lat + j, ii = ((lon + i) % 360 + 360) % 360, x = v * Math.exp(-(i * i + j * j) / 8); q[jj * w + ii] = Math.max(q[jj * w + ii], Math.round(x / 10) + 1); } };
      put(35, -90, 3000); put(36, -87, 2500); put(-30, 179, 4000);
      const entry = { header: { w, h, kind: "scalar", scale: 10, offset: 0, grid: { type: "latlon", ni: w, nj: h, la1: 90, lo1: 0, dlat: -1, dlon: 1, wrap: true } }, comps: [q] };
      const all = peaks(entry, { least: 1000 }, [-60, 60, -180, 180], 1), low = peaks(entry, { most: 0 }, [-60, 60, -180, 180], 5), none = peaks(entry, { least: 9000 }, [-60, 60, -180, 180], 1);
      console.log(JSON.stringify({ all: all.map((p) => [p.lat, p.lon, Math.round(p.strength)]), low: low.length, none: none.length }));
    """)
    near = lambda p, lat, lon: abs(p[0] - lat) < 0.7 and abs(p[1] - lon) < 0.7  # noqa: E731
    assert near(r["all"][0], -30, 179) and near(r["all"][1], 35, -90) and len(r["all"]) <= 3
    assert r["all"][0][2] > 3700 and r["low"] > 20 and r["none"] == 0


def test_never_a_sun_over_likely_rain(tmp_path):
    r = run(tmp_path, """
      const { digest } = await import(`${JS}/forecast.js`), { setTimeZone } = await import(`${JS}/time.js`);
      setTimeZone("UTC");
      // three models that each have a shower at another hour of tomorrow, and call the sky mostly clear
      const t0 = Math.floor(Date.now() / 86400000) * 86400, time = Array.from({ length: 96 }, (_, k) => t0 + 3600 * k);
      const m = (at, cold) => ({ temperature_2m: time.map(() => (cold ? -4 : 12)), precipitation: time.map((_, k) => (k === at ? 1.2 : 0)), snowfall: time.map((_, k) => (cold && k === at ? 1.2 : 0)), weather_code: time.map(() => 1), cloud_cover: time.map(() => 15) });
      const d = (cold) => digest({ time, models: { a: m(30, cold), b: m(33, cold), c: m(36, cold) } }).days[1], same = digest({ time, models: { a: m(30), b: m(30), c: m(30) } });
      console.log(JSON.stringify({ wet: d(false), snow: d(true), hour: [same.hourly.code[30], same.hourly.chance[30]], dry: same.days[2].code }));
    """)
    assert r["wet"]["chance"] >= 60 and r["wet"]["code"] == 61 and r["snow"]["code"] == 73
    assert r["hour"][1] >= 60 and r["hour"][0] == 61 and r["dry"] < 45
