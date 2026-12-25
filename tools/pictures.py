"""Take the pictures that ship with Mammatus: the clouds of the Learn pages, and the README's screenshots.

    python tools/pictures.py clouds              # all twelve -> mammatus/static/img/clouds (20 minutes without a GPU)
    python tools/pictures.py clouds Cu Cb        # just these
    python tools/pictures.py shots               # -> docs/screenshots, from the demo server
    python tools/pictures.py shots sky wind      # just these
    MAMMATUS_PASSWORD=... python tools/pictures.py shots wind --base http://10.0.0.5:8080 --user me    # real weather

It starts a demo server of its own (tools/demo_server.py) unless --base names a running one. Needs playwright
with Chrome, Pillow, and the network: the land under the Sky view is satellite photos and elevation tiles.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

import skies

ROOT = Path(__file__).resolve().parents[1]
CLOUDS, SHOTS = ROOT / "mammatus/static/img/clouds", ROOT / "docs/screenshots"
PORT = 8097
ARGS = ["--ignore-gpu-blocklist"] + ([] if os.environ.get("GPU") else ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
DESKTOP = dict(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
PHONE = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
             user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
def there(zone):
    """A desktop whose clock is the place's own: sunset in Zermatt is not at 10:48 AM to anyone standing there."""
    return dict(DESKTOP, timezone_id=zone)


# the middle of the small square picture of each cloud, as shares of the big one
MIDDLE = {"TCu": (0.56, 0.46), "Cb": (0.44, 0.44), "Cs": (0.50, 0.42), "Fg": (0.36, 0.52), "As": (0.5, 0.45)}

# Puts the Sky view at a place and a moment, and holds it there: the sun `sun` degrees up (going down, or coming up).
SKY = """async (o) => {
  const app = mammatus, S = await app.sky.load(), A = await import('/js/sky/astro.js');
  if (S.isOpen) { S.exit(); await new Promise((r) => setTimeout(r, 1300)); }
  window.S = S;
  S.zOff = () => 0;                                             // (made-up weather over real ground: their heights agree)
  S.adapt = () => {};                                           // (coarse while things arrive, whatever draws it; HOLD asks for all of it)
  let t = Math.floor((o.after || Date.now() / 1000) / 60) * 60 + 3600, was = null;
  if (o.sun != null) for (let k = 0; k < 2880; k++, t += 60) {
    const el = A.sun(new Date(t * 1000), o.lat, o.lon).el;
    if (was != null && (o.down ? was >= o.sun && el <= o.sun && el < was : was <= o.sun && el >= o.sun && el > was)) break;
    was = el;
  }
  S.timeRange = () => [t - 5 * 86400, t + 5 * 86400];
  app.prefs.skyFrom = o.mode || 'ground'; app.prefs.skyFigures = !!o.figures; app.prefs.liveClouds = false;
  await S.enter({ lat: o.lat, lon: o.lon, name: o.name || null });
  S.r.setDetail(0); S.r.setScale(0.34);
  S.intro = null; S.alt = S.altNow = o.up || 0; S.altAnim = null;
  S.setTime(t); S.tAnim = null; S.tDisp = t;
  const sun = A.sun(new Date(t * 1000), o.lat, o.lon);
  Object.assign(S.view, { heading: o.to ?? sun.az + (o.off || 0), look: o.look ?? 16, fov: o.fov ?? 70 });
  if (o.zoom != null) S.view.zoom = o.zoom;
  if (o.pitch != null) S.view.pitchU = o.pitch;
  window.__sky = { t, view: { ...S.view } };
}"""
READY = "S.r && S.r.ready && S.display.A && !S.loading && !S.display.morph && S.dem && !S.reliefAnim && S.appear.v >= 1 && (S.land || !S.landKey || S.landKey.startsWith('null'))"
HOLD = "() => { cancelAnimationFrame(S.raf); S.raf = 0; S.kick = () => {}; S.r.setDetail(2); S.r.setScale(0.5); S.tAnim = null; S.tDisp = __sky.t; Object.assign(S.view, __sky.view); S.turn = null; S.syncMode?.(); S.placeKnob?.(); S.renderTime?.(); }"


class Shoot:
    signed_in = None                                            # one sign-in for the whole run: the server limits them

    def __init__(self, pw, base, user, password, device, data_dir=None):
        self.base, self.data_dir = base, data_dir
        self.browser = pw.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), headless=True, args=ARGS,
                                          proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1"} if os.environ.get("HTTPS_PROXY") else None)
        self.ctx = self.browser.new_context(**device, service_workers="block", bypass_csp=True, storage_state=Shoot.signed_in)
        head = {"X-Mammatus": "1", "Content-Type": "application/json"}
        if not Shoot.signed_in:
            r = self.ctx.request.post(f"{base}/api/auth/login", data=json.dumps({"username": user, "password": password}), headers=head)
            if not r.ok:
                sys.exit(f"sign-in failed: {r.text()}")
            Shoot.signed_in = {"cookies": self.ctx.storage_state()["cookies"], "origins": []}
        self.ctx.request.patch(f"{base}/api/auth/me", data=json.dumps({"prefs": {"seen": "1.7", "lightning": False, "fronts": False, "tz": device.get("timezone_id", "America/New_York")}}), headers=head)
        self.page = self.ctx.new_page()
        self.page.on("pageerror", lambda e: print("   page error:", e))
        self.page.set_default_timeout(240000)

    def boot(self, hash_=""):
        self.page.goto("about:blank")
        self.page.goto(f"{self.base}/{hash_}")
        self.page.wait_for_function("window.mammatus && mammatus.layers && mammatus.layers.current && !document.getElementById('splash')")
        self.page.wait_for_timeout(2500)

    def sky(self, scene, rays=36, basemap="esri", **o):
        """Open a sky and draw it out. at, sun, down, off or to, look, fov, up, mode, zoom, pitch, name: see SKY."""
        if self.data_dir:
            Path(self.data_dir, "sky_scene").write_text(scene or "")
        o["lat"], o["lon"] = o.pop("at")
        self.boot(f"#m=best&p=t2m&ll={o['lat']},{o['lon']},6")
        self.page.evaluate("(b) => { mammatus.prefs.basemap = b; }", basemap)
        self.page.evaluate(SKY, o)
        self.page.wait_for_function(READY, polling=300)
        self.page.wait_for_timeout(600)
        self.page.evaluate(HOLD)
        self.page.evaluate("(n) => { S.settle(1); S.settle(n); }", rays)

    def canvas(self):
        """The Sky view's own picture, without the controls."""
        d = self.page.evaluate("""() => { S.held = true; S.draw(performance.now(), { moving: false, dataChanged: false, flashes: [], bolts: [] }); const c = document.createElement('canvas'); c.width = S.r.W; c.height = S.r.H;
          c.getContext('2d').drawImage(S.r.canvas, 0, 0); return c.toDataURL('image/png'); }""")
        return Image.open(io.BytesIO(base64.b64decode(d.split(",")[1]))).convert("RGB")

    def save(self, name, quality=90):
        self.page.wait_for_timeout(1600)                                          # (names fade in and out)
        im = Image.open(io.BytesIO(self.page.screenshot(timeout=240000))).convert("RGB")
        SHOTS.mkdir(parents=True, exist_ok=True)
        im.save(SHOTS / f"{name}.jpg", quality=quality, subsampling=0, optimize=True, progressive=True)      # (night skies fall into blocks otherwise)
        print(f"   docs/screenshots/{name}.jpg", flush=True)

    def close(self):
        self.browser.close()


# ------------------------------------------------------------------ the clouds of the Learn pages
def clouds(pw, args, data_dir):
    s = Shoot(pw, args.base, args.user, args.password, dict(viewport={"width": 1120, "height": 630}, device_scale_factor=1), data_dir)
    # (of the photo layers, the 2016 Sentinel-2 mosaic is the one whose licence lets pictures of it be passed on: CC BY 4.0)
    s.ctx.route("**/s2cloudless-2024_3857/**", lambda r: r.continue_(url=r.request.url.replace("s2cloudless-2024_3857", "s2cloudless_3857")))
    CLOUDS.mkdir(parents=True, exist_ok=True)
    june = time.mktime((time.gmtime().tm_year + 1, 6, 20, 4, 0, 0, 0, 0, 0))
    for g in args.names or skies.VIEWS:
        t0 = time.time()
        s.sky(f"atlas-{g}", args.rays, "s2", after=june, **skies.VIEWS[g])
        keep(g, s.canvas())
        print(f"   {g} ({time.time() - t0:.0f} s)", flush=True)
    s.close()


def keep(g, im):
    im.save(CLOUDS / f"{g}.webp", quality=80, method=6)
    w, h = im.size
    side = round(h * 0.72)
    cx, cy = MIDDLE.get(g, (0.5, 0.38))
    x, y = min(max(round(w * cx - side / 2), 0), w - side), min(max(round(h * cy - side / 2), 0), h - side)
    im.crop((x, y, x + side, y + side)).resize((264, 264), Image.LANCZOS).save(CLOUDS / f"{g}-s.webp", quality=80, method=6)


# ------------------------------------------------------------------ the README's screenshots
AVL, DENVER, ZERMATT, PUGET = (35.6, -82.55), (39.75, -104.99), (46.021, 7.749), (47.61, -122.33)


def on_map(where, then=None, wait=3500):
    def take(s):
        s.boot(where)
        if then:
            s.page.evaluate(then)
        s.page.wait_for_timeout(wait)
    return take


def on_sky(scene, then=None, **o):
    def take(s):
        s.sky(scene, **o)
        if then:
            s.page.evaluate(then)
            s.page.wait_for_timeout(400)
    return take


PLACE = "mammatus.selected = { lat: 35.595, lon: -82.551, name: 'Asheville' }; "
LIGHTNING = "mammatus.showMap('sat:globalir').then(() => mammatus.setLightning(true))"
FRONTS = "mammatus.setFronts(true)"
CARD = "mammatus.selectPoint({ lat: 36.85, lon: -76.29, name: 'Norfolk' }, { card: true })"
# turns the globe until the middle of the Milky Way (right ascension 266.4) stands just to the right of it
CORE = """() => {
  const r = mammatus.renderer, lon = 266.4 - r.timeInfo.gmst * 180 / Math.PI - 180 + 25;
  r.camera.flyTo({ lat: 17, lon: ((lon + 900) % 360) - 180, zoom: 0.8 }, 10); r.poke();
}"""
# the brightest moment of a stroke, over the finished picture
FLASH = """() => {
  S.held = true;
  let t = performance.now(), best = null;
  for (let i = 0; i < 20000; i++) {
    t += 16;
    S.storm.update(t, 0.016, (x, y) => S.groundAt(x, y));
    const f = S.storm.frame(t), l = f.bolts?.length ? Math.max(0, ...(f.lights || []).map((q) => q.i)) : 0;
    if (l > (best?.l || 0)) best = { l, t, f: { lights: structuredClone(f.lights), bolts: f.bolts.map((b) => ({ ...b, bright: [...b.bright], reveal: [...b.reveal] })) } };
    if (best && i > 6000) break;
  }
  // (drawn at the present moment: minutes on, the finished picture would be out of date and begun again)
  if (best) for (let i = 0; i < 3; i++) S.draw(performance.now(), { moving: false, dataChanged: false, flashes: best.f.lights, bolts: best.f.bolts });
  return best?.l;
}"""
# name: (desktop or phone, how to get there). The ones on a map want --base and real weather.
PICTURES = {
    "desktop-globe": (DESKTOP, on_map("#m=ecmwf&p=t2m&ll=26,-68,2.05", wait=7000)),
    "desktop-mslp": (DESKTOP, on_map("#m=gfs&p=mslp&ll=42,-93,3.6")),
    "desktop-wind": (DESKTOP, on_map("#m=hrrr&p=wind10&ll=39.5,-97,4.5", wait=6000)),
    "desktop-lightning": (DESKTOP, on_map("#ll=1,-76,3.3", LIGHTNING, 20000)),
    "desktop-fronts": (DESKTOP, on_map("#m=gfs&p=mslp&ll=41,-92,3.7", FRONTS, 6000)),
    "desktop-regional": (DESKTOP, on_map("#m=hrrr&p=refc&ll=36.6,-76.9,6.8", CARD, 7000)),
    "desktop-milkyway-globe": (DESKTOP, on_map("#m=ecmwf&p=t2m&ll=20,-120,0.8", CORE, 8000)),
    "desktop-sounding": (DESKTOP, on_map("#m=best&p=t2m&ll=35.6,-82.5,6", PLACE + "mammatus.openForecast('sounding')", 6000)),
    "desktop-sky": (there("America/Denver"), on_sky("storm", at=DENVER, sun=14, down=True, to=345, mode="side", name="Denver")),
    "desktop-sky-night": (there("America/Denver"), on_sky("storm", FLASH, at=DENVER, sun=-22, down=True, to=345, mode="side", name="Denver")),
    "desktop-sky-terrain": (DESKTOP, on_sky("fair", at=AVL, sun=24, down=True, off=100, mode="side", name="Asheville")),
    "desktop-sky-islands": (DESKTOP, on_sky("stratus", at=AVL, sun=13, to=46, look=-3, fov=33, up=1.3, name="Asheville")),
    "desktop-sky-ground": (there("Europe/Zurich"), on_sky("fair", at=ZERMATT, sun=9, down=True, to=228, look=13, fov=62, up=0.1, name="Zermatt")),
    "desktop-sky-above": (there("America/Denver"), on_sky("towers", at=DENVER, sun=25, to=262, mode="side", zoom=0.66, pitch=-2, name="Denver")),
    "desktop-sky-sunset": (DESKTOP, on_sky("fair", at=AVL, sun=1.0, down=True, off=7, look=15, fov=74, name="Asheville")),
    "desktop-sky-dusk": (DESKTOP, on_sky("decks", at=AVL, sun=-1.5, down=True, off=4, mode="side", name="Asheville")),
    "desktop-sky-overcast": (there("America/Los_Angeles"), on_sky("stratus", at=PUGET, sun=9, down=True, off=30, look=13, fov=72, name="Seattle")),
    "desktop-sky-rain": (DESKTOP, on_sky("front", at=AVL, sun=22, down=True, off=100, look=24, fov=74, name="Asheville")),
    "desktop-milkyway-sky": (DESKTOP, on_sky("clear", at=AVL, sun=-24, down=True, to=308, look=34, fov=82, name="Asheville")),
    "mobile-map": (PHONE, on_map("#m=best&p=refc&ll=40.3,-73.8,4.7", wait=6000)),
    "mobile-picker": (PHONE, on_map("#m=best&p=t2m&ll=36,-88,4.4", "mammatus.picker.toggle(true)", 1500)),
    "mobile-fronts": (PHONE, on_map("#m=gfs&p=mslp&ll=41,-74,3.7", FRONTS, 6000)),
    "mobile-globe": (PHONE, on_map("#m=ecmwf&p=t2m&ll=24,-70,0.95", wait=6000)),
    "mobile-forecast": (PHONE, on_map("#m=best&p=t2m&ll=35.6,-82.5,6", PLACE + "mammatus.openForecast('forecast')", 6000)),
    "mobile-sky": (PHONE, on_sky("fair", at=AVL, sun=7, down=True, off=14, look=14, fov=62, rays=28, name="Asheville")),
}


def shots(pw, args, data_dir):
    for name in args.names or PICTURES:
        device, take = PICTURES[name if name in PICTURES else f"desktop-{name}"]
        s = Shoot(pw, args.base, args.user, args.password, device, data_dir)
        try:
            take(s)
            s.save(name if name in PICTURES else f"desktop-{name}")
        finally:
            s.close()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["clouds", "shots"])
    ap.add_argument("names", nargs="*", help="only these")
    ap.add_argument("--rays", type=int, default=36, help="how finely the clouds are drawn out")
    ap.add_argument("--base", help="a running server, instead of a demo server of its own")
    ap.add_argument("--user", default="demo")
    args = ap.parse_args()
    args.password = os.environ.get("MAMMATUS_PASSWORD", "synthetic-weather-42")
    server = data = None
    if not args.base:
        data = tempfile.mkdtemp(prefix="mammatus-pictures-")
        args.base = f"http://127.0.0.1:{PORT}"
        server = subprocess.Popen([sys.executable, str(ROOT / "tools/demo_server.py"), "--port", str(PORT)],
                                  env={**os.environ, "MAMMATUS_DATA_DIR": data, "MAMMATUS_DEMO_TERRAIN": "real", "MAMMATUS_DEMO_DRIFT": "2"})
        for _ in range(60):
            try:
                urllib.request.urlopen(args.base, timeout=2)
                break
            except OSError:
                time.sleep(0.5)
    try:
        with sync_playwright() as pw:
            {"clouds": clouds, "shots": shots}[args.what](pw, args, data)
    finally:
        if server:
            server.terminate()


if __name__ == "__main__":
    main()
