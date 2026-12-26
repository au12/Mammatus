// Sky view: the atmosphere above a point in 3D. Opened from the Sky tab, the point card, the S key or a #sky=
// link. It keeps its own time, to the minute.
//
// You stand at the treetops looking round, or hang under your balloon among the clouds, or see it all from the side: a
// slice at true scale with the ground at the bottom, the altitude ruler exact on the point's vertical plane. This file
// is the loop, the time, the light and the data; camera.js moves the eye, hud.js is the controls, cards.js the answers,
// night.js everything after dark, trip.js the way to other skies, render.js and the shaders draw.
import { h, clamp, reducedMotion, isMobile } from "../util.js";
import * as API from "../api.js";
import { toast, toastError } from "../ui/toast.js";
import { decodeStars } from "../data/basemap.js";
import { loadMilkyWay, withFaintStars } from "../milkyway.js";
import { SkyRenderer, M4 } from "./render.js";
import { tilesFor } from "./clouds.js";
import { Loader, plan, frameIds, mergeBands, flow, inConus, N, NZ, ZTOP } from "./data.js";
import { fetchTerrain, modelTerrain } from "./terrain.js";
import { Land } from "./land.js";
import * as A from "./astro.js";
import { Storm } from "./bolts.js";
import { Ambience } from "./audio.js";
import { onBattery, powerKnown } from "../power.js";
import { Pace, LEVELS, kept as keptPace, keep as keepPace } from "./pace.js";
import { Cam, DEG, EYE, lerp, smooth, glide, wrapDeg } from "./camera.js";
import { zoomFrom, heightFrom } from "./lazy.js";
import { Hud } from "./hud.js";
import { Cards } from "./cards.js";
import { Night } from "./night.js";
import { Aurora } from "./aurora.js";
import { Trip } from "./trip.js";
import { Postcard } from "./postcard.js";
import { heightOne, ICY } from "./words.js";

const WRAP = 25.6 * 4096;  // km: the drift offsets start over here (days away), on a multiple of the noise's tiles
const EXPOSURE = 4.2;      // daylight exposure: a sunlit cloud top just reaches white
const DAY_SKY = 0.060;     // the low sky's radiance (per unit of sunlight) under a high sun, which that exposure is for
const DUSK_SKY = 0.0004;   // ... and with the sun some 4 degrees down
const OPENS = 0.72;        // how far the exposure keeps pace with a fading sky (1: all the way, and dusk would look like day)
const MOONLIGHT = 0.004;   // the full moon against the sun (really 400 times less again: this is a night you can see)
// white balance: the light of the sun 35 degrees up in clear air shows as (nearly) white
const WHITE = (() => { const c = A.sunlight(35, 0, 9), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; return c.map((x) => Math.pow(l / x, 0.85)); })();
const wrap = (v) => v - WRAP * Math.round(v / WRAP);
const hermite = (t) => t * t * (3 - 2 * t);
const EVOLVE = 90;         // times: however fast time is run, its clouds are carried along no faster than this (they would strobe)

export class SkyView {
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.loader = new Loader();
    this.storm = new Storm();
    this.sound = new Ambience();
    this.view = { mode: "ground", heading: 0, sideHeading: 0, zoom: 0, pitchU: 0, look: 22, fov: 74 };
    this.slice = 0;             // 0 where you stand .. 1 the side view (camera.js)
    this.display = { A: null, B: null, mix: 0, morph: null };
    this.frames = new Map();    // key -> decoded frame
    this.blocked = new Set();
    this.bandDrift = [];        // how far each height band's clouds have drifted
    this.along = 0;             // seconds of wind that have gone by over it: what drifts, grows and falls goes by this clock
    this.clock = 0;             // seconds the view has been drawing (it stands while the view does)
    this.flows = new Map();     // "A|B|bands" -> how far each band's clouds move between the two frames
    this.waiters = [];
    this.free = null;           // the time shown, to the second (null: the map's)
    this.alt = 0;               // how high over the ground you are going to be (km), and are now
    this.altNow = 0;
    this.storm.edge = (x, y, dx, dy) => this.rainEdge(x, y, dx, dy);
    // thunder: each flash's own, heard at the point
    this.storm.onFlash = (f) => {
      if (!this.sound.on || !this.isOpen) return;
      const hd = this.lastCam ? Math.atan2(this.lastCam.fwd[0], this.lastCam.fwd[1]) : 0;
      this.sound.thunder(f, [0, 0, this.groundAt(0, 0) + 0.002], { heading: hd, delay: f.strike || 0 });
    };
  }

  // Fetch the sky for a point before it is opened (the pointer is on the Sky button): by the time the camera
  // has swooped in, the clouds are usually there.
  prewarm(p) {
    if (this.isOpen || !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
    try {
      const lat = +p.lat.toFixed(3), lon = +p.lon.toFixed(3);
      const pl = plan(this.app, (this.app.chosenTime() ?? Date.now()) / 1000, lat, lon, { source: this.app.prefs.skySource || "auto" });
      for (const id of new Set(frameIds(pl, lat, lon))) this.loader.get(id).catch(() => {});
    } catch { /* not ready yet */ }
  }

  // ---------------------------------------------------------------- open / close
  // Comes in from the map, which has begun to move in on the place: straight down on the same spot at the same scale, then
  // down through the clouds (camera.js arrive). heading, alt: where to end up; at: the hour (s since 1970);
  // notBefore: when the map will have got there.
  // trip: a sky to be taken to, or the promise of one; it begins over the globe (trip.js flyIn).
  async enter(p, { heading = null, alt = null, at = null, notBefore = 0, trip = null, quest = null } = {}) {
    if (!trip && (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon))) return;
    const app = this.app;
    if (this.isOpen) { if (trip) this.goTrip(trip, { quest }); else this.travel(p, { heading, alt, at }); return; }
    try {
      if (!this.r) {
        this.canvas = h("canvas", { id: "skycanvas", tabindex: "0", "aria-label": "The sky. Drag to look around, pinch or scroll to zoom, tap anything to learn what it is." });
        document.body.insertBefore(this.canvas, document.getElementById("ui"));
        this.fit = new Pace(keptPace(app.renderer.lowPower ? 3 : 4), app.renderer.lowPower ? 4 : 5);
        this.fit.ask = () => { this._probe = { n: 0, min: 1e9, last: 0 }; };
        this.r = new SkyRenderer(this.canvas, { lowPower: app.renderer.lowPower, detail: LEVELS[this.fit.level].d });
        this.r.setLevel(LEVELS[this.fit.level]);
        this.r.onLost = () => this.lostGraphics();
        this.r.loadEarth(!app.renderer.lowPower);
        const r = this.r;
        const catalog = fetch("/data/stars.bin").then((x) => x.arrayBuffer()).then(decodeStars);
        catalog.then((st) => r.setStars(st)).catch(() => {});
        // the same Milky Way as the globe's (shared, so it's fetched and scattered with stars only once)
        loadMilkyWay(r.gl, app.renderer.lowPower).then((mw) => {
          if (r.lost) return;
          r.setMilkyWay(mw);
          catalog.then((st) => r.setStars(withFaintStars(st, mw.faint))).catch(() => {});
        }).catch(() => {});
      }
    } catch (err) {
      toastError(err, "Sky view isn't available");
      return;
    }
    this.isOpen = true;
    clearTimeout(this._shrinkT);
    this.prefs = app.prefs;
    this.view.mode = "ground"; this.slice = 0;
    this.view.zoom = 0; this.view.pitchU = 0;
    // the hour asked for, or the map's, when that is one the sky can be shown at; else now
    this.free = Date.now() / 1000;
    const picked = app.chosenTime(), want = at ?? (picked && picked / 1000);
    if (want != null) { const [lo, hi] = this.timeRange(); if (want > lo + 1800 && want < hi) this.free = want; }
    this.lapse = this.film = this.spin = this.closer = this._scopeHome = null; this.nightStrip = undefined; this.asideT = 0; this.arc = 0;
    this.moment = Math.abs(this.free - Date.now() / 1000) < 120 ? "now" : null;
    this._dayDrawn = this._modeShown = this._mkKey = this._timeShown = this._dark = null; this._hush = 0;
    this.source = app.prefs.skySource || "auto";
    this.visit = null; this.trail = []; this.quest = quest; this.arrivedByTrip = false; this.offset = null;
    this.base = trip && p ? { p, alt: 0 } : null;
    app.card?.close(false);
    if (app.drawer?.isOpen()) app.drawer.close();
    app.stopPlay?.();
    document.body.classList.add("sky-open");
    this.buildUI();
    this.hush(2);
    this.r.resize();
    this.r.makeNoise();
    this.relief = 0;            // the ground rises out of a level plain once its terrain is in
    this.reliefAnim = null;
    this.visible = false;       // (the map stands in until there is a sky to show: see reveal)
    if (trip) { this.p = null; this.flyIn(trip.then ? { trip: true, wait: trip } : { ...trip, trip: true }, {}); }
    else { this.setPoint(p, true); this.arrive({ heading, alt }); }
    this._openedAt = performance.now();
    this._notBefore = reducedMotion() ? 0 : notBefore;
    this._onResize = () => { this.r.resize(); this.closeDays(); this.dirty = true; this.kick(); };
    window.addEventListener("resize", this._onResize);
    // (Back steps out of one thing at a time; with nothing left to step out of, to the map)
    this._onPop = () => { if (!this.isOpen || this.leaving) return; if (this.stepOut()) history.pushState({ sky: 1 }, ""); else this.exit(true); };
    history.pushState({ sky: 1 }, "");
    window.addEventListener("popstate", this._onPop);
    this._onVis = () => {
      if (document.hidden) { this.sound.stop(); return; }
      if (this.prefs.skySound) this.sound.start().catch(() => {});
      // (out of the pocket an hour later: "now" is this minute, not the one it was put away at)
      this.lastInteract = performance.now(); this.lastNow = 0; this._driftAt = 0;
      if (this.moment === "now" && this.p && Math.abs(Date.now() / 1000 - (this.tDisp ?? 0)) > 60) { this.free = Date.now() / 1000; this.tDisp = null; this.onTime(); }
      if (this.failed) this.again?.();
      this.kick();
    };
    document.addEventListener("visibilitychange", this._onVis);
    if (app.prefs.skySound) this.sound.start().catch(() => {});
    // (Safari lets sound begin only under a finger)
    this._onUp = () => { if (this.prefs.skySound && !this.sound.on && !document.hidden) this.sound.start().catch(() => {}); };
    document.addEventListener("pointerup", this._onUp);
    this.lastInteract = performance.now();
    this.kick();
    app.updateHash?.();
    app.onSky?.(true);
  }

  // The graphics were taken away (a phone short of memory, an app long in the background): everything is made again, and
  // the sky opens where it was. If that happens over and over, it is the map's turn.
  lostGraphics() {
    const old = this.canvas, p = this.p, open = this.isOpen && !this.leaving, at = this.moment === "now" ? null : this.free, alt = this.alt, heading = this.headingSet ? this.view.heading : null;
    const again = open && p && !this.app.renderer.lost && performance.now() - (this._lostAt || -1e9) > 60000;
    this._lostAt = performance.now();
    if (open) { this.visible = false; this.exit(); }       // (there is nothing to fly out with)
    const gone = () => {
      if (this.isOpen) { setTimeout(gone, 60); return; }
      clearTimeout(this._shrinkT);
      this.r = null; this.scope = null; this._figs = null; this.landKey = null; this.dem = null; this._demKey = null; this.sown = null;
      this.frames.clear(); this.lastCam = null; this.lastState = null;
      old.remove();
      if (!again) { if (open) toast("The Sky view had to close", { body: "This device ran out of room for its graphics.", type: "error" }); return; }
      // (put away, the app waits until it is looked at again)
      const go = () => { if (document.hidden) return; document.removeEventListener("visibilitychange", go); if (!this.isOpen) this.enter(p, { at, alt, heading }); };
      document.addEventListener("visibilitychange", go);
      go();
    };
    gone();
  }

  // The sky takes the map's place once there is something of this place to show, or after three seconds at most
  reveal() {
    if (this.visible || !this.isOpen || this.leaving || (this.trip?.on && !this.trip.landing)) return;
    const now = performance.now(), land = this.r.land.in.reduce((n, x) => n + x, 0);
    if (!this.r.ready || now < this._notBefore || (now - this._openedAt < 3000 && !(land >= 3 && this.groundHere() && !this.reliefAnim))) return;
    // (at whatever scale the map has reached by now)
    if (this.arrival) this.altNow = this.arrival.high = clamp(heightFrom(this.app.renderer.camera), 40, 90);
    this.show();
  }
  // this very view, for the address bar: the place, the hour when it isn't now, which way, and from how high
  shot() {
    const v = this.view, o = { sky: `${this.p.lat.toFixed(3)},${this.p.lon.toFixed(3)}` };
    if (this.moment !== "now" && this.free) o.at = Math.round(this.free / 60) * 60;
    if (v.mode === "ground" && !this.closer && !this.arrival && this.headingSet) o.look = `${Math.round((v.heading % 360 + 360) % 360)},${Math.round(clamp(v.look, -60, 88))}`;
    if (this.alt > 0.05) o.alt = +this.alt.toFixed(2);
    return o;
  }
  // is the ground that is loaded this place's?
  groundHere() { return this.demFailed || !!this.dem?.key?.endsWith(`@${this.p?.lat},${this.p?.lon}`); }
  show() {
    this.visible = true;
    this.draw(performance.now(), { moving: true, dataChanged: true, flashes: [], bolts: [] });
    this.canvas.classList.add("in");
    // the map stops drawing underneath (once it has drawn at all: the app's start-up waits on that)
    this.tripShown();
    const app = this.app, pause = () => { if (!this.isOpen || this.leaving || !this.visible) return; if (app.renderer.frames > 0) app.renderer.paused = true; else setTimeout(pause, 300); };
    setTimeout(pause, 700);
  }

  exit(fromHistory = false) {
    if (!this.isOpen || this.leaving) return;
    const app = this.app;
    this.leaving = true;
    this.lapse = this.film = this.spin = null;
    this.closeCard();
    this.closeMenu();
    this.closeDays();
    if (document.body.classList.contains("sky-bare")) this.bare(false);
    this.endNight?.();
    this.cutFilm();
    clearTimeout(this._stockT); clearTimeout(this._foldT);
    this.globeLook(false);
    const visiting = this.arrivedByTrip || this.trail?.length ? this.p : null;
    this.hush(2);
    this.sound.stop();
    // up and away, and out over the same spot on the map
    const cam = app.renderer.camera, up = this.visible && this.slice < 0.02 && !reducedMotion(), ms = up ? 1150 : 250;
    if (up) this.depart(1.15);
    if (this.visible && this.p) { cam.cancelAnimation(); cam.close = true; cam.setCenter(this.p.lon, this.p.lat); cam.zoom = cam.clampZoom(zoomFrom(cam, this.p.lat)); cam.changed(); }
    app.renderer.paused = false;
    app.renderer.poke();
    for (const w of this.waiters) { clearTimeout(w.timer); w.resolve(); }      // (the timeline's play loop may be waiting on this sky)
    this.waiters = [];
    // the map comes along to the hour you were looking at, when it has one near it
    if (app.state.source?.type === "model" && this.free != null) app.nearTime?.(this.free * 1000);
    app.onSky?.(false);
    if (!fromHistory && history.state?.sky) { app.ownBack(); history.back(); }
    window.removeEventListener("popstate", this._onPop);
    window.removeEventListener("resize", this._onResize);
    document.removeEventListener("visibilitychange", this._onVis);
    document.removeEventListener("pointerup", this._onUp);
    setTimeout(() => { this.canvas.classList.remove("in"); document.body.classList.remove("sky-open"); cam.close = false; if (this.p) { cam.flyTo({ lon: this.p.lon, lat: this.p.lat, zoom: clamp(app.mapWas ?? 6.4, 3.5, 7.6) }, 1100); app.renderer.poke(); } }, ms * 0.7);
    setTimeout(() => {
      this.isOpen = this.leaving = false;
      this.departure = this.arrival = null;
      clearTimeout(this._shrinkT);
      this._shrinkT = setTimeout(() => { if (!this.isOpen) this.r?.shrink(); }, 60000);
      cancelAnimationFrame(this.raf); clearTimeout(this.nap);
      this.raf = this.nap = 0;
      this.ui?.remove();
      this.ui = this.dockEl = this.placeEl = null;
      this.onGone?.();
      // (out over a place you were taken to: its own card, the way to its forecast)
      if (visiting && !app.stayQuiet) app.card.show(visiting); else if (app.selected && !app.stayQuiet) app.card.show(app.selected);
      app.updateAttribution?.();
      app.updateHash?.();
    }, ms * 0.7 + 480);
  }

  // the camera has come down: the controls come up
  onLanded() {
    this.tripLanded();
    this.hush(0);
    this.lastInteract = performance.now();
    this.renderDay();
    this.renderTitle();         // (it was last written from miles up)
    if (this.onArrive) { const f = this.onArrive; this.onArrive = null; f(); }
    clearTimeout(this._stockT);
    this._stockT = setTimeout(() => this.stockTrips(), 2600);
    this.renderWhyIfStale();
    // (once: what one is looking at)
    if (!this.prefs.skyTold && !this.arrivedByTrip && !this.onArrive && this.cur?.head.layers?.length && !reducedMotion()) { this.app.savePref("skyTold", true); this.say("The clouds drift at their true speed. Press play to see a minute in a second.", 9000); }
    // (once: the balloon hops and says what it is for)
    if (!this.arrivedByTrip && !this.prefs.skyFlown && !this._hopped) { this._hopped = true; setTimeout(() => { if (this.isOpen && !this.alt) this.altEl.classList.add("hint"); setTimeout(() => this.altEl?.classList.remove("hint"), 7000); }, 1200); }
  }
  // Esc and Back: out of one thing at a time. True when there was something.
  stepOut() {
    if (document.body.classList.contains("sky-bare")) { this.bare(false); return true; }
    if (this.closePostcard?.()) return true;
    if (this.lapse || this.film) { this.stopLapse(); this.film = null; return true; }
    if (this.closeDays() || this.closeMenu() || this.closeCard()) return true;
    if (this.leaveCloser?.()) return true;
    if (this.starry) { this.starMap(false); return true; }
    if (isMobile() && this.listOpen()) { this.openList(false); return true; }
    if (this.view.mode === "side") { this.setMode("ground"); return true; }
    return !!this.tripBack?.();
  }

  setPoint(p, first = false) {
    const lat = +p.lat.toFixed(3), lon = +p.lon.toFixed(3);
    const moved = !this.p || this.p.lat !== lat || this.p.lon !== lon;
    this.p = { ...p, lat, lon };
    this.setZone();
    this.blocked.clear();
    // another place's clouds don't linger while this one's load: they evaporate at once, and everything said
    // about them (layer names, winds, the freezing level, storms) goes with them
    if (!first && this.display.A && moved) this.vanish = { t0: performance.now(), dur: reducedMotion() ? 1 : 240, D: { ...this.display, morph: null } };
    if (moved || first) {
      this.display = { A: null, B: null, mix: 0, morph: null };
      this.appear = { v: 0, t0: null };
      this.cur = null;
      this.storm.setCells([], 12);
      this.loader.drop((id) => id.endsWith(`@${lat.toFixed(3)},${lon.toFixed(3)}`));
    }
    this.obs = null;
    this.failed = false; this.tries = 0; clearTimeout(this._againT);
    this.heightOf = null;
    this.headingSet = false;
    this.cityGlow = null;
    this._hazeAt = 0;
    this.tDisp = null;
    this.closeCard();
    this.renderTitle();
    this.renderLayers();
    this.loadTerrain();
    this.loadLand();
    this.onTime();
    this.fc = this.fcDays = null; this._dayDrawn = this._timeShown = this._mkKey = null; this._listAll = false;
    this.newNight?.();
    this.renderDay();
    this.loadForecast();
    this.loadObserved();
    this.measureCityGlow();
    if (!first) this.kick();
  }

  // ---------------------------------------------------------------- the ground
  // Real terrain around the point (terrain.js). Until it arrives the ground is a level plain; when it does,
  // the land rises into place. If the server has none (turned off, or the tiles can't be reached), the
  // weather model's own coarse terrain stands in, as before.
  loadTerrain() {
    const token = (this._demToken = (this._demToken || 0) + 1);
    this._demAbort?.abort();
    this._demAbort = null;
    this._demKey = null;
    this.demFailed = false;
    const key = `real@${this.p.lat},${this.p.lon}`;
    if (this.dem?.key === key) { this.reliefTo(1, 900); return; }      // the same place again: its ground is still loaded
    if (this.relief > 0) this.reliefTo(0, 320);                         // another place's ground sinks away
    if (this.app.catalog?.sky?.terrain === false) { this.demFailed = true; return; }
    const ac = (this._demAbort = new AbortController());
    fetchTerrain(this.p.lat, this.p.lon, this.r.lowPower ? 512 : 1024, ac.signal).then((t) => this.showTerrain(t, token), (err) => {
      if (err?.name === "AbortError" || token !== this._demToken || !this.isOpen) return;
      this.demFailed = true;
      const f = this.cur || [...this.frames.values()].reverse().find((x) => this.isHere(x));
      if (f && this.isHere(f)) this.useModelTerrain(f);
    });
  }

  // What the land looks like: satellite pictures of it (land.js), whatever lies under the map's weather
  loadLand() {
    const key = `${this.p.lat},${this.p.lon}`;
    if (this.landKey === key) return;
    this._landAbort?.abort();
    this.landKey = key;
    this.land = null;
    this.r.setLand(null);
    this.r.ground.clear();
    this.sown = null;
    const ac = (this._landAbort = new AbortController());
    this.landLoader ||= new Land({ lowPower: this.r.lowPower });
    this.landLoader.load(this.p.lat, this.p.lon, ac.signal, (k, pic, gain) => {
      if (ac.signal.aborted || !this.r) return;
      this.r.setLand(k, pic, gain);
      this.fresh = true;
      this.kick();
    }).then((set) => { if (set && !ac.signal.aborted) { this.land = set; this.fresh = true; this.sowWoods(); this.kick(); this.renderTitle(); } }, () => {});
  }

  // The trees: planted once for a place, when its pictures and its ground are both in. Conifers where it is cold (far
  // north, or high up), palms by a warm sea, and a mixture in between.
  sowWoods() {
    if (!this.land || !this.dem?.real || this.sown === this.landKey) return;
    this.sown = this.landKey;
    if (!this.dem.cover && Math.abs(this.p.lat) > 58) return;      // (nothing grows where the map of the land ends)
    const cold = Math.abs(this.p.lat) + (this.dem.elev || 0) / 110;
    const cone = smooth(36, 54, cold) * 0.96 + 0.04, warm = 1 - smooth(20, 29, cold);
    this.r.ground.sow(this.land.pics, this.land.gain, { lat: this.p.lat, cone, palms: warm * (this.coastKm != null && this.coastKm < 6 ? 0.55 : 0.12), terrain: this.dem, cover: this.dem.cover });
  }

  isHere(f) { return !!this.p && Math.abs(f.head.lat - this.p.lat) < 1e-3 && Math.abs(f.head.lon - this.p.lon) < 1e-3; }

  useModelTerrain(f) {
    const key = `model:${f.head.model}@${this.p.lat},${this.p.lon}`;
    if (this.dem?.key === key || this._demKey === key) return;
    this._demKey = key;
    this.showTerrain(modelTerrain(f.terrain, N, { elev: f.head.elev, key }), this._demToken);
  }

  async showTerrain(t, token) {
    const pyr = await t.pyramidsLater();
    if (token !== this._demToken || !this.isOpen) return;
    const swap = () => {
      if (token !== this._demToken || !this.isOpen) return;
      this.r.setDem(t, pyr);
      this.r.setCover(t.cover);
      this.dem = t;
      this.coastKm = this.coastFrom(t);
      this.r.ground.clear();
      this.sown = null;
      this.sowWoods();
      this.updateSound();
      this._demKey = t.key;
      this.reliefTo(1, 1150);
      this.renderTitle();
    };
    // whatever ground is showing sinks first, then the new one rises
    if (this.relief > 0.001) this.reliefTo(0, 320 * this.relief, swap); else swap();
  }

  reliefTo(v, dur, then) {
    this.reliefAnim = { from: this.relief, to: v, t0: performance.now(), dur: reducedMotion() ? 1 : Math.max(1, dur), then };
    this.kick();
  }

  stepRelief(now) {
    const a = this.reliefAnim;
    if (!a) return false;
    const u = clamp((now - a.t0) / a.dur, 0, 1);
    this.relief = lerp(a.from, a.to, glide(u));
    if (u >= 1) {
      this.reliefAnim = null;
      a.then?.();
    }
    return true;
  }

  // ---------------------------------------------------------------- time and data
  // the model hours around a moment, for here or another place (visit: see plan)
  planAt(t, p = this.p, visit = this.visit) { return plan(this.app, t, p.lat, p.lon, { source: this.source, blocked: this.blocked, visit }); }
  currentTime() { return this.free ?? Date.now() / 1000; }

  // At "now" the sky keeps up with the clock, and at any other hour time runs on from there while somebody watches (only
  // a sunset or a sunrise stays where it is best). The sun and the stars move on with every picture, the weather every
  // few seconds, and between two pictures of the clouds nobody sees it do so (rest.js).
  creep(now) {
    const live = this.moment === "now", was = this._ran;
    this._ran = now;
    if (this.lapse || this.spin || this.tAnim || this.dragging || this.film || !this.p || this.arrival || this.trip?.on) return;
    if (!live && (this.moment === "set" || this.moment === "rise" || !this._motion || this.loading || this.display.morph || !this.visible || this.free == null)) return;
    const t = live ? Date.now() / 1000 : this.free + clamp((now - (was || now)) / 1000, 0, 3);
    if (!live && t > this.timeRange()[1]) return;
    if (Math.abs(t - (this.tDisp ?? t)) > 400) { this.free = t; this.onTime({ creep: true }); return; }      // (back after a while)
    this.free = this.tDisp = t;
    if (now - (this._crept || 0) < 4000) return;
    this._crept = now;
    const pl = this.planAt(t), [a, b] = frameIds(pl, this.p.lat, this.p.lon);
    if (this.want?.a !== a || this.want?.b !== b || t - (this.t ?? 0) > 60) { this.onTime({ creep: true }); return; }
    this.plan = pl; this.want.mix = pl.mix; this._creeping = true;
  }

  // sweep: a jump someone asked for by name (sunset, tomorrow): the sun races across the sky to it
  onTime({ sweep = false, creep = false } = {}) {
    if (!this.isOpen || !this.p) return;
    this._creeping = creep;
    if (!creep) this.lastInteract = Math.max(this.lastInteract || 0, performance.now() - 60000 * 4);   // a new hour wakes a settled sky for a while
    const t = this.currentTime();
    const now = performance.now();
    // the sun and moon move to the new time along with the clouds (a jump of many hours just jumps)
    if (sweep && !reducedMotion()) this.sweepTo = now + clamp(900 + 900 * Math.log2(1 + Math.abs(t - (this.tDisp ?? t)) / 3600) / 2, 900, 2600);
    const dur = this.morphMs(), gap = this.tDisp == null ? 0 : t - this.tDisp;
    if (this.tDisp == null || this.spin || (Math.abs(gap) > 6.5 * 3600 && !sweep) || reducedMotion() || (creep && Math.abs(gap) < 400)) { this.tDisp = t; this.tAnim = null; }
    else if (this.dragging) this.tAnim = { to: t, chase: true };
    else if (t !== this.t) this.tAnim = { from: Math.abs(gap) > 86400 ? t - Math.sign(gap) * (Math.abs(gap) % 86400) : this.tDisp, to: t, t0: now, dur };
    if (t !== this.t) { this.t = t; this.renderTitle(); if (!this.dragging) this.renderList(); }
    const pl = this.planAt(t);
    this.plan = pl;
    const [ida, idb] = frameIds(pl, this.p.lat, this.p.lon);
    this.want = { a: ida, b: idb, mix: pl.mix };
    // a change already under way hurries up when something else is wanted now
    const m = this.display.morph;
    if (m && !sweep) m.dur = Math.min(m.dur, now - m.t0 + 180);
    const load = (id) => (this.frames.has(id) ? Promise.resolve() : this.loader.get(id).then((f) => this.got(f)));
    this.loading = !(this.frames.has(ida) && this.frames.has(idb));
    // (hours that race by under a spinning wheel are not worth asking for: the sky's clouds join in when it slows)
    if (this.loading && this.spin && Math.abs(this.spin.v) > 2400) { this.kick(); return; }
    this.renderStatus();
    Promise.all([load(ida), idb !== ida ? load(idb) : null]).then(() => {
      if (this.want?.a === ida && this.want?.b === idb) { this.loading = false; this.tries = 0; if (this.failed) { this.failed = false; this.hushSay(); this.renderTitle(); } else this.renderStatus(); }
      this.prefetch();
    }, (err) => {
      if (this.want?.a !== ida || err.status === -1) return;
      this.loading = false;
      // that model can't do this point (outside its domain, not published, upstream trouble): fall back
      if (pl.kind === "model" && this.source === "auto" && [404, 502, 503].includes(err.status ?? 0)) {
        this.blocked.add(pl.model);
        this.onTime();
        return;
      }
      if (pl.kind === "model" && this.source !== "auto" && err.status === 404) {
        toast(`${pl.model.toUpperCase()} has no sky here`, { body: err.message });
        this.source = "auto";
        this.onTime();
        return;
      }
      this.lostSky(err);
    });
    this.kick();
  }

  // The clouds couldn't be fetched. A blue sky would be a lie: it says so, offers to try again, and does by itself in a while.
  lostSky(err) {
    this.failed = true;
    this.renderTitle();
    const again = this.again = () => { this.failed = false; this.tries = (this.tries || 0) + 1; this.blocked.clear(); this.hushSay(); this.renderTitle(); this.onTime(); };
    this.say(navigator.onLine === false ? "You're offline, so the clouds couldn't be fetched." : "Couldn't get the clouds for this hour.", 3600000, { label: "Try again", fn: again });
    this.statusEl?.classList.add("err");
    clearTimeout(this._againT);
    const wait = [5000, 15000, 45000][this.tries || 0];
    if (wait) this._againT = setTimeout(() => { if (this.isOpen && this.failed && !document.hidden) again(); }, wait);
    if (!this._online) window.addEventListener("online", (this._online = () => { if (this.isOpen && this.failed) again(); }));
    if (err) console.warn("Mammatus: no sky", err.message || err);
  }

  // how long a change of hour takes on screen: the timeline's own pace while it plays, and quick enough to keep
  // up with a finger dragging it (each move only goes a minute or two, so the sky still glides)
  morphMs() {
    if (reducedMotion()) return 1;
    const left = (this.sweepTo || 0) - performance.now();
    if (left > 0) return left;
    return this.dragging || this.spin ? 140 : 650;
  }

  // the hours either side of this one (further ahead while the day plays), fetched before they are asked for
  prefetch() {
    if (!this.p || this.t == null || (this.spin && Math.abs(this.spin.v) > 2400)) return;
    const base = this.lapse ? this.free : this.t;
    for (const d of this.lapse ? [1, 2, 3, 4, 5, 6] : [1, -1, 2, -2]) {
      const pl = this.planAt(base + d * 3600);
      for (const id of new Set(frameIds(pl, this.p.lat, this.p.lon))) if (!this.frames.has(id)) this.loader.get(id, false).then((f) => this.got(f), () => {});
    }
  }

  // playing the day: the time runs on at so many seconds a second, clouds and light with it, and waits where the
  // next hour's clouds aren't in yet
  stepLapse(now, dt) {
    const L = this.lapse;
    if (!L) return false;
    // (nobody has touched it for a while: the day stands still, and the device gets its rest)
    if (!L.film && now - this.lastInteract > (L.rate > 600 ? 6 : 3) * 60000) { this.stopLapse(); return false; }
    L.hi ??= Math.min(L.until ?? Infinity, this.timeRange()[1]);
    const t = Math.min(this.free + Math.min(dt, 0.1) * L.rate, L.hi);
    const pl = this.planAt(t);
    const [a, b] = frameIds(pl, this.p.lat, this.p.lon);
    if (!this.frames.has(a) || !this.frames.has(b)) {
      if (!L.wait) { L.wait = now; this.playBtn.classList.add("buffering"); for (const id of new Set([a, b])) if (!this.frames.has(id)) this.loader.get(id).then((f) => this.got(f), () => { if (this.lapse === L) this.stopLapse(); }); }
      if (now - L.wait > 20000) this.stopLapse();
      return true;
    }
    if (L.wait) { L.wait = 0; this.playBtn.classList.remove("buffering"); }
    if (Math.floor(t / 3600) !== Math.floor(this.free / 3600)) this.prefetch();
    this.free = this.t = this.tDisp = t;
    this.tAnim = null; this.vanish = null; this.loading = false;
    this.plan = pl;
    this.want = { a, b, mix: pl.mix };
    const D = this.display;
    D.A = a; D.B = b; D.mix = a === b ? 0 : pl.mix; D.morph = null;
    this.onShown(false);
    if (t >= L.hi) { this.stopLapse(); L.done?.(); }
    return true;
  }

  // For the timeline's play loop: resolves when the sky for that time is loaded (or can't be) ...
  async ensure(date) {
    if (!this.isOpen || !this.p) return;
    const pl = this.planAt(date.getTime() / 1000);
    const ids = [...new Set(frameIds(pl, this.p.lat, this.p.lon))].filter((id) => !this.frames.has(id));
    if (!ids.length) return;
    await Promise.race([
      Promise.all(ids.map((id) => this.loader.get(id).then((f) => this.got(f), () => {}))),
      new Promise((r) => setTimeout(r, 20000)),
    ]);
  }

  // ... and when the change to the current time has finished on screen
  shown() {
    if (!this.isOpen) return Promise.resolve();
    return new Promise((resolve) => {
      const w = { resolve, timer: setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); resolve(); }, 5000) };
      this.waiters.push(w);
      this.kick();
    });
  }

  atTarget() {
    const D = this.display, W = this.want;
    if (!W || D.morph || this.vanish || !D.A) return false;
    if (W.b === W.a || W.mix < 0.002) return D.A === W.a && D.mix < 0.002;
    return D.A === W.a && D.B === W.b && Math.abs(D.mix - W.mix) < 0.004;
  }

  got(f) {
    if (!this.isOpen) return;
    const cap = this.r.lowPower ? 24 : 48;
    this.frames.delete(f.key);
    this.frames.set(f.key, f);
    for (const k of this.frames.keys()) {
      if (this.frames.size <= cap) break;
      if (k !== this.display.A && k !== this.display.B && k !== this.want?.a && k !== this.want?.b) this.frames.delete(k);
    }
    this.r.frame(f.key, f);
    if (this.demFailed && this.isHere(f)) this.useModelTerrain(f);
    this.kick();
  }

  best(id) { return id && this.frames.has(id) ? id : null; }

  // Move what's displayed toward what's wanted. Between two hours the clouds are carried along (each band by
  // how far its clouds really moved between the two) while one hour's cover turns into the other's, so they
  // travel, grow and thin instead of one picture fading out and another in.
  updateDisplay(now) {
    const D = this.display;
    if (this.vanish) {
      if (now - this.vanish.t0 < this.vanish.dur) return true;
      this.vanish = null;
    }
    if (D.morph) {
      const m = D.morph;
      const u = clamp((now - m.t0) / m.dur, 0, 1);
      D.mix = lerp(m.from, m.to, hermite(u));
      if (u < 1) return true;
      D.morph = null;
      if (D.mix > 0.998) { D.A = D.B; D.mix = 0; }         // arrived: showing just that hour now
      else if (D.mix < 0.002) { D.B = D.A; D.mix = 0; }
    }
    const W = this.want;
    if (!W) return false;
    const pair = W.b !== W.a && W.mix > 0.002;
    const ta = this.best(W.a), tb = pair ? this.best(W.b) : ta;
    if (!ta || !tb) return false;
    const go = (from, to, dur = this.morphMs()) => { D.morph = { t0: now, dur: Math.max(1, dur * Math.max(0.4, Math.abs(to - from))), from, to }; };
    if (!D.A) {
      D.A = ta; D.B = tb; D.mix = pair ? W.mix : 0;
      this.onShown(true);
      return true;
    }
    if (!pair) {
      if (D.A === ta && D.mix < 0.002) return false;
      if (D.A === ta) go(D.mix, 0);
      else if (D.B === ta && D.mix > 0.002) go(D.mix, 1);
      else {
        // from whichever of the two showing is the nearer
        if (D.mix > 0.5) D.A = D.B;
        D.B = ta; D.mix = 0;
        go(0, 1);
      }
    } else if (D.A === ta && D.B === tb) {
      if (this._creeping && Math.abs(D.mix - W.mix) < 0.05) { D.mix = W.mix; return false; }       // (the next picture of the clouds takes it up)
      if (Math.abs(D.mix - W.mix) < 0.004) return false;
      go(D.mix, W.mix);
    } else if (D.A === tb && D.B === ta && D.mix > 0.002) {
      D.A = ta; D.B = tb; D.mix = 1 - D.mix;
      go(D.mix, W.mix);
    } else {
      const from = D.mix > 0.5 ? D.B : D.A;
      if (from === ta && this._creeping && W.mix < 0.05) { D.A = ta; D.B = tb; D.mix = W.mix; this.onShown(false); return false; }
      if (from === ta) { D.A = ta; D.B = tb; D.mix = 0; go(0, W.mix); }
      else if (from === tb) { D.A = ta; D.B = tb; D.mix = 1; go(1, W.mix); }
      else { D.A = from; D.B = W.mix < 0.5 ? ta : tb; D.mix = 0; go(0, 1); }      // to the nearer of the pair, then between them
    }
    this.onShown(false);
    return true;
  }

  // the frame that dominates the display changed: labels, storm cells, sounds
  onShown(first) {
    const D = this.display;
    const key = D.morph ? (D.morph.to > 0.5 ? D.B : D.A) : (D.mix > 0.5 ? D.B : D.A);
    const f = this.frames.get(key);
    if (!f || f === this.cur) return;
    this.cur = f;
    const hd = f.head;
    // the clouds condense in (at once while the camera is still on its way down: it falls through them)
    if (first && !this.appear.t0) { this.appear.t0 = performance.now(); this.appear.dur = this.arrival || !this.visible ? 350 : 950; }
    const anvilTop = Math.max(0, ...hd.layers.filter((l) => l.genus === "Cb").map((l) => l.top / 1000));
    // (the anvil streams with the wind near its height)
    const ka = Math.min(NZ - 1, Math.round((anvilTop || 11) / 0.25) - 4);
    this.storm.setCells(hd.cells, anvilTop || 12, [hd.profile.u[ka] || 10, hd.profile.v[ka] || 0], this.zOff(), f.anvilBase || 0);
    this.renderLayers();
    this.renderTitle();
    this.renderStatus();
    this.updateSound();
    // (landed before there was a sky to face: the good side of it, gently)
    if (!this.headingSet && !this.arrival) { this.headingSet = true; if (this.modeNow() === "ground" && performance.now() - (this._touched || 0) > 2500) { const hd = this.defaultHeading(); this.turnTo(hd, this.lookFor(this.view.fov, hd), null, 1600); } }
  }

  // How far each band's clouds move between two frames (see flow() in data.js), with the wind there as the
  // first guess. Only for neighbouring hours of the same model: across a longer gap the clouds just change.
  flowFor(fa, fb, bands) {
    const key = `${fa.key}|${fb.key}|${bands.map((b) => b.join("-"))}`;
    let v = this.flows.get(key);
    if (v) return v;
    const ta = Date.parse(fa.head.valid), tb = Date.parse(fb.head.valid);
    const dt = Number.isFinite(ta) && Number.isFinite(tb) ? (tb - ta) / 1000 : 0;
    if (fa.head.model !== fb.head.model || !dt || Math.abs(dt) > 3.2 * 3600) v = bands.map(() => [0, 0]);
    else {
      const guess = bands.map((b) => { const w = bandWind(fa, b), q = bandWind(fb, b); return [(w[0] + q[0]) / 2 * dt / 1000, (w[1] + q[1]) / 2 * dt / 1000]; });
      v = flow(fa, fb, bands, guess);
    }
    this.flows.set(key, v);
    while (this.flows.size > 60) this.flows.delete(this.flows.keys().next().value);
    return v;
  }

  // How far the earlier hour's cover has come and how far the later's still has to go, band by band (km). Cover and
  // outlines travel together: `k` is the share of the true way that is shown, less than all of it only when time is run
  // faster than a cloud can be followed. What that leaves undone, the one hour's cover makes up by turning into the
  // other's where it is.
  carry(key, adv, mix, k) {
    let c = this.carried;
    if (c?.key !== key) c = this.carried = { key, mix, a: adv.map((v) => v.map((x) => x * k * mix)), b: adv.map((v) => v.map((x) => x * k * (1 - mix))) };
    const d = mix - c.mix;
    if (d) {
      adv.forEach((v, i) => v.forEach((x, q) => {
        if (d > 0) { c.a[i][q] += x * k * d; c.b[i][q] *= (1 - mix) / Math.max(1 - c.mix, 1e-6); }
        else { c.b[i][q] -= x * k * d; c.a[i][q] *= mix / Math.max(c.mix, 1e-6); }
      }));
      c.mix = mix;
    }
    return c;
  }

  // Each height band's clouds drift with the wind there, as one body (a tower isn't sheared apart by the
  // wind changing with height inside it). A band keeps its drift when the bands around it change. `flown`: how the
  // cover really moves from hour to hour (km/s), for when hours go by in seconds.
  stepDrift(dt, bands, fa, fb, mix, flown = null) {
    const prev = this.bandDrift;
    const next = bands.map((b, i) => {
      // the old band this one mostly is
      let from = null, ov = 0;
      for (const d of prev) {
        const o = Math.min(b[1], d.z1) - Math.max(b[0], d.z0);
        if (o > ov) { ov = o; from = d; }
      }
      if (!from && prev.length) from = prev.reduce((m, d) => (Math.abs((d.z0 + d.z1) - (b[0] + b[1])) < Math.abs((m.z0 + m.z1) - (b[0] + b[1])) ? d : m));
      const d = from ? { ...from } : { x: 0, y: 0, run: 0, dx: 1, dy: 0 };
      d.z0 = b[0]; d.z1 = b[1];
      d.tiles ||= tilesFor(b);        // (a cloud keeps the pattern it came with, however its layer thickens)
      let w = fa ? bandWind(fa, b) : [0, 0];
      if (fb && fb !== fa && mix > 0.002) { const w2 = bandWind(fb, b); w = [lerp(w[0], w2[0], mix), lerp(w[1], w2[1], mix)]; }
      if (flown && (flown[i][0] || flown[i][1])) w = flown[i].map((x) => x * 1000);
      const sp = Math.hypot(w[0], w[1]);
      d.sx = w[0] / 1000; d.sy = w[1] / 1000; d.sr = sp / 1000;      // km a second: the wind's own speed
      d.vx = d.sx * dt; d.vy = d.sy * dt;
      // (kept near nothing, either way from it: a hundred thousand kilometres off, the graphics' numbers are eight metres
      // apart, and clouds blown west or south would stand and jump)
      d.x = wrap(d.x + d.vx); d.y = wrap(d.y + d.vy);
      d.run = wrap(d.run + sp * dt / 1000);
      // the way the wind blows (cirrus is combed along it), turning gradually
      if (sp > 0.5) {
        const k = from ? 1 - Math.exp(-Math.abs(dt) / 2.5) : 1;
        const nx = lerp(d.dx, w[0] / sp, k), ny = lerp(d.dy, w[1] / sp, k), nl = Math.hypot(nx, ny) || 1;
        d.dx = nx / nl; d.dy = ny / nl;
      }
      return d;
    });
    this.bandDrift = next;
    return next;
  }

  // the wind that carries the shadows (km/s): that of the clouds that cast most of them
  shadeWind(bands, drift) {
    let x = 0, y = 0, n = 0;
    for (const L of this.cur?.head.layers || []) {
      const z = (L.base + Math.min(L.top, L.base + 1500)) / 2000, i = this.r._bandAt(z, bands), d = drift[i], w = L.cover * (ICY.has(L.genus) ? 0.1 : 1);
      if (d) { x += (d.sx || 0) * w; y += (d.sy || 0) * w; n += w; }
    }
    return n > 0.01 ? [x / n, y / n] : [0, 0];
  }

  // ---------------------------------------------------------------- environment (sun, moon, light)
  env(cam = this.lastCam) {
    const t = new Date((this.tDisp ?? this.t) * 1000);
    const { lat, lon } = this.p;
    // (the star map and the telescope set the daylight aside: the sun goes under, whatever the hour)
    const aside = smooth(0, 1, this.asideT || 0), sunT = A.sun(t, lat, lon), moon = A.moon(t, lat, lon);
    const sun = aside > 0 ? { ...sunT, el: lerp(sunT.el, Math.min(sunT.el, -19), aside) } : sunT;
    const sunDir = A.dirOf(sun.az, sun.el), moonDir = A.dirOf(moon.az, moon.el);
    const day = A.daylight(sun.el);
    const night = 1 - smooth(-14, -4, sun.el);
    const elev = (this.cur?.head.elev || 0) / 1000;
    const moonUp = smooth(-1, 3, moon.el) * (0.15 + 0.85 * moon.illum);
    // the sun lights the clouds until its last light has left even the highest of them; then the moon fades in
    const useSun = sun.el > -7.5 || moonUp < 0.02;
    const lightEl = useSun ? sun.el : moon.el;
    const tint = useSun ? [1, 1, 1] : [0.74, 0.84, 1.0];
    const lightI = useSun ? 1 : MOONLIGHT * moonUp * smooth(-7.5, -10.5, sun.el);
    const sfc = this.cur?.head.sfc || {};
    // How far you can see along the ground follows the humidity there: about 180 km in dry air, 60 km at
    // 70 %, under 20 km when it is nearly saturated. (Real ranges on the horizon deserve honest air.)
    let hazeLow = 0.6;
    if (sfc.t2m != null && sfc.d2m != null) {
      const es = (k) => Math.exp(17.625 * (k - 273.15) / (k - 30.11));
      const rh = clamp(es(sfc.d2m) / es(sfc.t2m), 0, 1);
      hazeLow = 0.22 + 0.55 * smooth(0.3, 0.75, rh) + 1.6 * smooth(0.75, 0.98, rh);
    }
    // eased, so stepping through the hours doesn't make the horizon jump
    const nowMs = performance.now();
    const dtH = Math.min(1, (nowMs - (this._hazeAt || 0)) / 600);
    this._haze = this._haze == null || !this._hazeAt ? hazeLow : lerp(this._haze, hazeLow, dtH);
    this._hazeAt = nowMs;
    // (the same haze seen looking up: it is what makes a real sky glow instead of going navy, whitens the
    // horizon and reddens the setting sun)
    const mie = Math.round(clamp(3 + 12 * this._haze, 4, 26) * 2) / 2;
    const lut = new Float32Array(64 * 4);
    for (let i = 0; i < 64; i++) {
      const c = A.sunlight(lightEl, (i / 63) * 20, mie);
      lut.set([c[0] * tint[0], c[1] * tint[1], c[2] * tint[2], 1], i * 4);
    }
    const sunCol = A.sunlight(sun.el, elev + (this.camZ || 0), mie);
    const golden = smooth(-6, 1, sun.el) * (1 - smooth(4, 16, sun.el));
    const glow = this.cityGlow ?? 0.2;
    const moonK = MOONLIGHT * moonUp * night * (1 - 0.8 * aside);         // (its light on the air)
    // how faint a star can be and still be seen: it depends on the moon, and on the lights of a town
    this._limit = lerp(6.2 - Math.max(1.7 * moonUp, 2.7 * glow), 6.7, aside);
    // airglow, and a town's light in the air above it
    const nightAir = [0.55e-5, 1.15e-5, 2.1e-5].map((x, i) => (x + [8e-5, 4.4e-5, 2.0e-5][i] * glow) * night);
    // Exposure, the way an eye or a camera sets it: by how bright the sky is. Set for a sunlit cloud top to
    // just reach white by day, it opens up as the light goes (not quite keeping pace: dusk looks like dusk)
    // so that the afterglow, a moonlit night and a starry one are all seen, each darker than the last.
    const hEye = (this.camZ || 0) + elev;
    const sky = this.r.skyBrightness(mie, hEye < 0.25 ? 0.02 : Math.min(12, 2 ** Math.round(Math.log2(hEye))));
    const lum = sky(sun.el) + moonK * sky(moon.el) + 0.2126 * nightAir[0] + 0.7152 * nightAir[1] + 0.0722 * nightAir[2];
    // (down to deep twilight it nearly keeps pace; below that it gives ground, and night is dark)
    const open = lum > DUSK_SKY ? Math.pow(DAY_SKY / lum, OPENS) : Math.pow(DAY_SKY / DUSK_SKY, OPENS) * Math.pow(DUSK_SKY / lum, 0.25);
    // Under cloud, from the ground, there is no sky to go by: the eye adapts to the cloud base itself, which
    // is what the cloud lets through of the sun and of the sky above it. A stratus deck then shows light
    // grey, a deep rain cloud a darker one, the belly of a storm darker still, but none of them black.
    const snowing = this.cur?.head.precip?.kind === "snow";
    const snow = lat < -60 ? 0.96 : (sfc.t2m != null && sfc.t2m < 272.5 && (snowing || Math.abs(lat) > 40)) ? (snowing ? 0.75 : 0.35) : 0;   // (Antarctica is white)
    const oc = this.overcast();
    const lightLum = (0.2126 * lut[0] + 0.7152 * lut[1] + 0.0722 * lut[2]) * lightI;
    const falling = lightLum * Math.max(Math.sin(lightEl * DEG), 0.03) + Math.PI * lum / 3.8;      // on the cloud tops (the dome is about a quarter as bright as the low sky that lum measures)
    // (and a sun near the horizon shines in under a deck and lights it from below)
    const deckLum = Math.max(falling * oc.deck / Math.PI + lightLum * 0.12 * (1 - smooth(3, 14, lightEl)) * smooth(-6, 0.5, lightEl), 1e-9);
    // how bright that base should come out (over snow, which throws the light back up, brighter)
    const shown = clamp(0.29 * Math.pow(oc.deck / 0.3, 0.16), 0.12, 0.33) * (1 + 0.55 * snow);
    let dull = clamp(Math.pow(shown / deckLum / (EXPOSURE * Math.pow(DAY_SKY / lum, OPENS)), (1 - oc.open) * (this.grounded || 0)), 1, 40);
    // (by day and through dusk; a clouded night stays a dark one)
    dull = Math.min(dull, lerp(3, 40, clamp(Math.log10(lum / DUSK_SKY), 0, 1)));
    // (looking away from a sun that is well up, an eye opens a little more: that half of the sky is the deeper blue)
    const off = cam?.fwd ? Math.acos(clamp(cam.fwd[0] * sunDir[0] + cam.fwd[1] * sunDir[1] + cam.fwd[2] * sunDir[2], -1, 1)) / DEG : 0;
    const away = 1 + 0.28 * smooth(55, 140, off) * smooth(3, 14, sun.el) * oc.open * (this.grounded || 0);
    // (and looking at a low sun through a narrow window, a phone held upright, it stops down: a wide view has blue
    // sky in it to go by, a narrow one is mostly glare)
    const wide = cam?.proj ? 2 * Math.atan(1 / cam.proj[0]) / DEG : 90;
    const glare = 1 - 0.36 * (1 - smooth(34, 72, wide)) * (1 - smooth(14, 44, off)) * smooth(-1, 5, sun.el) * (1 - smooth(20, 40, sun.el)) * oc.open * (this.grounded || 0);
    // Clouds that catch a low sun, or thin ones that glow in any, are the brightest things in view: never so open that
    // they burn out. (What is lit up there is lit by the sun as it is at their height, a good deal brighter than here.)
    let cap = 400;
    for (const L of this.cur?.head.layers || []) {
      const i = Math.min(63, Math.round(Math.min(20, (L.base + L.top) / 2000) / 20 * 63)) * 4;
      const l = (0.2126 * lut[i] + 0.7152 * lut[i + 1] + 0.0722 * lut[i + 2]) * lightI, low = 1 - smooth(4, 14, lightEl);
      const w = smooth(0.08, 0.4, L.cover) * Math.max(low, (L.top - L.base) < 1500 && L.base > 1800 ? 0.6 : 0);
      if (w > 0 && l > 0) cap = Math.min(cap, lerp(400, EXPOSURE * 1.25 / l, w));
    }
    this._cap = this._cap == null || !this._capAt ? cap : lerp(this._cap, cap, Math.min(1, (nowMs - this._capAt) / 600));
    this._capAt = nowMs;
    let exposure = Math.min((this.tune?.exposure ?? EXPOSURE) * open * dull * away * glare, this._cap);
    // From above, the sky overhead goes dark while what lies below stands in full sun: an eye up there goes by the cloud
    // tops (and, high up, by the land), or they would burn out to a blank white. Tops under more cloud get less light.
    const up = this.altNow || 0;
    let clearBelow = 1, clearAbove = 1, topAt = 0;
    for (const L of this.cur?.head.layers || []) {
      const over = smooth(-0.1, 0.5, up - L.top / 1000);
      clearBelow *= 1 - L.cover * over; clearAbove *= 1 - L.cover * (1 - over);
      if (over > 0) topAt = Math.max(topAt, L.top / 1000);
    }
    const byBelow = Math.max(smooth(0.1, 0.5, 1 - clearBelow), smooth(2, 7, up)), iT = Math.min(63, Math.round(Math.min(20, topAt + elev) / 20 * 63)) * 4;
    const topLight = (0.2126 * lut[iT] + 0.7152 * lut[iT + 1] + 0.0722 * lut[iT + 2]) * lightI * (1 - 0.25 * (1 - clearAbove));
    if (byBelow > 0 && topLight > 0) exposure = lerp(exposure, Math.min(exposure, EXPOSURE * 1.15 / topLight), byBelow);
    // the lowest deck that closes the sky, as it is seen where the weather's box ends
    const deckL = (this.cur?.head.layers || []).find((l) => l.cover > 0.85 && l.base / 1000 > (this.altNow || 0) + 0.1);
    const lid = deckL && this.grounded > 0.98 ? [smooth(0.86, 0.96, deckL.cover) * (1 - smooth(0.6, 0.85, oc.deck)) * smooth(0, 6, sun.el), (deckL.base / 1000 - (this.altNow || 0)) / 250, 0] : null;
    // (and under cloud a white balance for cloud: its light is grey to the eye, not blue)
    const grey = (1 - oc.open) * (this.grounded || 0);
    const wb = WHITE.map((x, i) => x * lerp(1, [1.07, 1.0, 0.89][i], grey));
    const clear = this.sunClear(sun);
    // equatorial -> local sky, for the stars (and back, for the Milky Way)
    const d = t.getTime() / 86400000 + 2440587.5 - 2451545.0;
    const lst = (((280.46061837 + 360.98564736629 * d) % 360) + lon) * DEG;
    const ph = lat * DEG;
    const cl = Math.cos(lst), sl = Math.sin(lst), cp = Math.cos(ph), sp = Math.sin(ph);
    // columns: images of the equatorial x, y, z axes in (east, north, up)
    const eq = new Float32Array([-sl, -sp * cl, cp * cl, cl, -sp * sl, cp * sl, 0, cp, sp]);
    const eqInv = new Float32Array([eq[0], eq[3], eq[6], eq[1], eq[4], eq[7], eq[2], eq[5], eq[8]]);
    // the side view's backdrop, redrawn when the sun has moved
    const moonF = moon.illum * smooth(-2, 15, moon.el);
    const rampKey = `${sun.el.toFixed(2)}|${moonF.toFixed(2)}|${glow.toFixed(2)}`;
    if (rampKey !== this._rampKey) {
      this._rampKey = rampKey;
      this._ramp = backdropRamp(sun.el, moonF, glow);
      // the backdrop's own light on the clouds in front of it: its colour through the troposphere, and near the ground
      const mean = (z0, z1) => {
        const c = [0, 0, 0];
        let n = 0;
        for (let i = Math.round(z0 / 18 * 255); i <= Math.round(z1 / 18 * 255); i++, n += 2) for (let k = 0; k < 3; k++) c[k] += this._ramp[i * 4 + k] + this._ramp[(256 + i) * 4 + k];
        return c.map((x) => x / n * 0.35);
      };
      this._stDome = mean(1.5, 13);
      this._stRim = mean(0, 4);
    }
    this._eq = eq;
    // through a telescope the sky itself goes dark: what is looked at has it to itself
    const dark = this.closer ? 1 - 0.93 * aside * smooth(30, 4, this.view.fov) : 1;
    const out = {
      light: useSun ? sunDir : moonDir, lightI, sunDir, sunCol, moonDir,
      // (display colours: the picture's white balance is taken back out of them)
      moonCol: [0.96, 0.94, 0.9].map((x, i) => x * 1.25 / exposure / WHITE[i]), moonIllum: moon.illum, moonK: moonK * dark, night, nightAir: nightAir.map((x) => x * dark), milky: dark,
      cityCol: [1.0, 0.56, 0.24].map((x, i) => x * glow * 0.2 * night / exposure / WHITE[i]),
      // (lightning is the same flash by day and by night, but an eye adapted to the dark sees it far brighter)
      flashCol: [0.8, 0.84, 1.0].map((x, i) => x / WHITE[i] * 22 * Math.pow(exposure / EXPOSURE, 0.22) / exposure),
      exposure, starGain: 4.2 / exposure, lut, elev, lat, lon, snow, cityGlow: glow, groundAlb: 0.16 + 0.5 * snow,
      starVis: Math.pow(night, 2) * (1 - 0.5 * moonUp * (1 - aside)), limit: this._limit, rays: day * 0.9 * clear, clear, eq, eqInv, sun, moon, hazeLow: this._haze,
      mie, fill: this.openSky(), stDome: this._stDome, stRim: this._stRim,
      lift: 1.45 + 1.9 * (1 - smooth(1, 15, sun.el)), bounce: 2.0 * oc.open * oc.open * (1 - oc.open),
      // (the air under a deck glows with what comes down through it, whatever sort of deck it is)
      leak: lerp(clamp(0.8 * deckLum / Math.max(lum, 1e-9), 0.015, 0.8), 0.32, oc.gap), lid, sunAbove: smooth(-2.5, 2.5, lightEl), ramp: this._ramp, rampKey, grade: 1 + 1.7 * golden, golden, wb,
      planets: this.planetsAt(t), figures: this.figuresOn(),
    };
    return Object.assign(out, this.nightEnv(t, out));
  }

  // 1 while the sun stands clear of the land's skyline as seen from here, 0 once a mountain is in front of it: the air
  // on this side is in that mountain's shade
  sunClear(sun) {
    const key = `${sun.az.toFixed(1)}|${this.camZ?.toFixed(2)}|${this.relief?.toFixed(2)}|${this._demKey}`;
    if (this._clearKey !== key) {
      this._clearKey = key;
      const a = sun.az * DEG, dx = Math.sin(a), dy = Math.cos(a), z = this.camZ || 0;
      let top = -90;
      for (let d = 0.08; d < 90; d *= 1.18) top = Math.max(top, Math.atan((this.groundAt(dx * d, dy * d) - z) / d) / DEG);
      this._skyline = top;
    }
    return smooth(-0.4, 0.6, sun.el - this._skyline);
  }

  // the planets, worked out again when the time has moved by a minute
  planetsAt(t) {
    const key = `${Math.round(t.getTime() / 60000)}|${this.p.lat}|${this.p.lon}`;
    if (this._plKey !== key) { this._plKey = key; this._planets = A.planets(t, this.p.lat, this.p.lon); }
    return this._planets;
  }

  // how far the constellation figures have faded in
  figuresOn() {
    const want = this.starry ? 1 : 0, now = performance.now();
    this._fig ??= want;
    if (want && !this.r.figures) this.loadFigures();
    if (this._fig !== want) {
      const d = Math.min(0.1, (now - (this._figAt || now)) / 700);
      this._fig = want > this._fig ? Math.min(1, this._fig + d) : Math.max(0, this._fig - d);
      this.dirty = true;
    }
    this._figAt = now;
    return this._fig;
  }

  async loadFigures() {
    this._figs ||= fetch("/data/constellations.json").then((x) => x.json()).then((d) => {
      const out = [];
      for (const l of d.lines) for (let i = 0; i + 3 < l.length; i += 2) {
        const a = A.equatorial(l[i] / 10, l[i + 1] / 10), b = A.equatorial(l[i + 2] / 10, l[i + 3] / 10);
        // (the line stops short of its stars, so that they stay whole)
        const w = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), k = Math.min(0.3, 0.9 * DEG / Math.max(w, 1e-4)), on = (u) => { const p = Math.sin((1 - u) * w) / Math.sin(w), q = Math.sin(u * w) / Math.sin(w); return a.map((x, n) => x * p + b[n] * q); };
        if (w > 1e-3) out.push(...on(k), 0, ...on(1 - k), 1);
      }
      this.figureNames = d.names.map(([name, en, ra, dec, rank]) => ({ name, en, ra: ra / 10, dec: dec / 10, rank }));
      this.r.setFigures(new Float32Array(out));
      this.dirty = true;
    }).catch(() => { this._figs = null; });
    return this._figs;
  }

  // Rain and snow round the viewer: what the weather says is reaching the ground here (or falling past this
  // height, from below the cloud), as the share of places in the air that hold a drop or a flake
  falling(now) {
    const hd = this.cur?.head, F = this._falling ||= { rain: 0, snow: 0, wind: [0, 0], t: 0 };
    const dt = Math.min(0.1, (now - (this._fallAt || now)) / 1000);
    this._fallAt = now;
    let rain = 0, snow = 0;
    if (hd && this.grounded > 0.98 && !this.vanish && this.appear.v > 0.5) {
      const wc = hd.precip?.wc || 0, kind = hd.precip?.kind;
      const up = (this.camZ || 0) - this.groundAt(0, 0);
      const solid = (hd.layers || []).filter((L) => L.cover > 0.3), wet = solid.filter((L) => L.precip || L.genus === "Ns" || L.genus === "Cb");
      const base = Math.min(2.5, ...(wet.length ? wet : solid).map((L) => L.base / 1000));
      const below = 1 - smooth(base - 0.2, base + 0.5, up);
      const mm = wc > 0 ? (kind === "snow" ? wc * 3.6 : Math.pow(wc / 0.072, 1 / 0.88)) : 0;
      const k = mm > 0.02 ? clamp(0.10 + 0.17 * Math.log2(1 + mm * 1.6), 0.08, 0.85) * below : 0;
      const T = (hd.profile?.t?.[Math.max(0, Math.round(up / 0.4))] ?? 280) - 273.15;
      const frozen = kind === "snow" ? 1 : up > 0.1 ? 1 - smooth(-1, 2, T) : 0;
      if (kind === "snow" || kind === "rain") { rain = k * (1 - frozen); snow = Math.min(1, k * 1.15) * frozen; }
    }
    const e = 1 - Math.exp(-dt / 0.8);
    F.rain = lerp(F.rain, rain, e); F.snow = lerp(F.snow, snow, e);
    if (F.rain < 0.004 && !rain) F.rain = 0;
    if (F.snow < 0.004 && !snow) F.snow = 0;
    F.wind = [(hd?.profile?.u?.[1] || 0) * 0.7, (hd?.profile?.v?.[1] || 0) * 0.7];
    if (this._motion) F.t = (F.t + dt) % 3600;
    return F;
  }

  // how much of the sky is open (not under cloud) around the point: 1 clear, 0 under an overcast
  openSky() {
    let open = 1;
    for (const L of this.cur?.head.layers || []) open *= 1 - clamp(L.cover, 0, 1) * (L.genus === "Ci" || L.genus === "Cs" || L.genus === "Cc" ? 0.3 : 1);
    this._open = this._open == null ? open : lerp(this._open, open, this._ease ?? 0.05);
    return clamp(this._open * 1.15, 0, 1);
  }

  // the cloud over the point as the light meets it: how much of the sky there is open, and how much of the
  // daylight the rest lets through (data.js works both out for each frame; eased, so they never jump)
  overcast() {
    const D = this.vanish ? this.vanish.D : this.display;
    const a = this.frames.get(D?.A)?.overhead, b = this.frames.get(D?.B)?.overhead || a;
    const m = b && b !== a ? D.mix || 0 : 0;
    const t = a ? { open: lerp(a.open, b.open, m), deck: lerp(a.deck, b.deck, m) } : { open: 1, deck: 1 };
    t.gap = t.open;
    // (a veil of high cloud is part of a bright sky, not a lid on it)
    t.open = 1 - (1 - t.open) * (1 - smooth(0.30, 0.62, t.deck));
    // (from above a cloud, it is not overhead)
    const up = this.altNow || 0;
    if (up > 0.05) {
      const L = this.cur?.head.layers || [], lo = Math.min(20, ...L.map((l) => l.base / 1000)), hi = Math.max(0, ...L.filter((l) => l.cover > 0.4).map((l) => l.top / 1000));
      const above = smooth(lo, Math.max(hi, lo + 0.3), up);
      t.open = lerp(t.open, 1, above); t.gap = lerp(t.gap, 1, above);
    }
    const o = this._over ||= { ...t };
    for (const k of ["open", "gap", "deck"]) o[k] = lerp(o[k], t[k], this._ease ?? 0.05);
    return { open: clamp(o.open, 0, 1), gap: clamp(o.gap, 0, 1), deck: clamp(o.deck, 0.004, 1) };
  }

  // ---------------------------------------------------------------- where the ground and the weather stand
  // the ground as drawn (km, relative to the point): the terrain at its current relief, less the earth's curve
  groundAt(x, y) {
    const h = this.dem && this.relief > 0 ? this.dem.heightAt(x, y) * this.relief : 0;
    return h - (this.curve || 0) * (x * x + y * y);
  }

  // How far from (x, y) along (dx, dy) the heavy rain under a storm reaches (km), from the model's own rain
  // in the lowest few kilometres: the strikes that are seen come down near that edge, not in the downpour.
  rainEdge(x, y, dx, dy) {
    const f = this.cur;
    if (!f) return 4;
    for (let d = 0; d < 40; d += 0.75) {
      const i = Math.floor((x + dx * d + 60) / 3), j = Math.floor((y + dy * d + 60) / 3);
      if (i < 0 || j < 0 || i >= N || j >= N) return d;
      let wet = 0;
      for (let k = 1; k < 10; k++) { const o = ((k * N + j) * N + i) * 4; wet = Math.max(wet, f.vol[o + 2], f.vol[o + 3]); }
      if (wet < 180) return d;            // (under about 0.15 g/m3: 3 mm/h)
    }
    return 40;
  }

  // How much higher the weather stands in the scene than its own heights say (km). The model's heights are
  // above its ground at the point, a mean over its 3 km cells; the scene's are above the surveyed ground there.
  // In a valley the model's ground is higher than the real one, on a summit lower: without this, cloud the
  // model lays on the ground hovers over the valley floor, or sinks into the summit.
  zOff() {
    const me = this.cur?.head.elev;
    if (me == null || !this.dem?.real || this.dem.key !== `real@${this.p?.lat},${this.p?.lon}`) return 0;
    return clamp((me - this.dem.elev) / 1000, -1.5, 1.5) * (this.relief ?? 1);
  }

  // ---------------------------------------------------------------- loop
  kick() {
    if (!this.isOpen) return;
    clearTimeout(this.nap); this.nap = 0;
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.frame(t));
  }
  // behind a page or a dialog that hides it, nothing is drawn, only looked now and then whether it has gone
  covered() { return this.visible && !this.leaving && this.r.ready && this.appear.v >= 1 && !this.trip?.on && (document.body.classList.contains("learn-open") || !!document.querySelector(".modal-back.open, .welcome.open")); }
  // Sleeps until the next picture is due. (Asking for every frame of the screen only to find that none is wanted keeps
  // a phone awake sixty times a second.)
  rest(ms) {
    if (this.raf || this.nap) return;
    if (ms < 12) this.kick(); else this.nap = setTimeout(() => { this.nap = 0; this.kick(); }, ms);
  }

  // How often a picture is needed while only the wind moves anything: so that nothing goes further than a third of a
  // pixel from one to the next, which looks the same as sixty a second. (Clouds go by at a pixel or five a second.)
  // More for what falls close by; fewer when nobody has touched it for a while.
  calmRate(idleMin) {
    const c = this.lastCam, w = this.lastState?.weather, low = this.r.lowPower, saving = low || onBattery() || !powerKnown();
    const F = this._falling, most = saving ? 24 : 30, least = saving ? (idleMin > 2 ? 8 : 12) : idleMin > 10 ? 10 : 15;
    if (!c?.fov || !w) return most;
    let px = 0, near = 60;
    const k = this.r.H / c.fov, el = Math.asin(clamp(c.fwd[2], -1, 1)), eye = c.pos[2] - this.zOff();
    const hi = Math.sin(Math.min(el + c.fov / 2, Math.PI / 2)), lo = Math.sin(Math.max(el - c.fov / 2, -Math.PI / 2));
    w.bands.forEach(([z0, z1], i) => {
      const d = w.drift[i], v = d ? Math.hypot(d.sx || 0, d.sy || 0) : 0;
      const off = eye < z0 ? (hi > 0.01 ? (z0 - eye) / hi : 1e9) : eye > z1 ? (lo < -0.01 ? (z1 - eye) / lo : 1e9) : 0.5;
      px = Math.max(px, v / Math.max(off, 0.15) * k);
      near = Math.min(near, off);
    });
    this._near = Math.max(near, 0.15);      // (km to the nearest height with cloud in it that is in view)
    if (this.passing?.length || (F && (F.rain > 0 || F.snow > 0))) return 30;
    if (px > 12 && idleMin < 2) return saving ? 40 : 60;         // (low stratus in a gale)
    if (!w.bands.length && !(this._starry > 0.1) && !this.lastState.env.aurora) return 0.5;        // (a blue sky: only the light goes on)
    if (this._starry > 0.1) return clamp(px * 3, Math.max(least, 12), most);      // (stars twinkle)
    return px < 0.05 ? 6 : clamp(px * 3, least, most);
  }

  frame(now) {
    this.raf = 0;
    if (!this.isOpen || document.hidden) return;
    if (this.covered()) { this.lastNow = 0; this._driftAt = 0; clearTimeout(this.nap); this.nap = setTimeout(() => { this.nap = 0; this.lastInteract = performance.now(); this.kick(); }, 400); return; }
    // the clouds drift and billow while someone is looking; left alone for long enough (Just the sky aside)
    // the picture settles and the loop stops until the next touch, key or change of hour
    const bare = document.body.classList.contains("sky-bare"), idleMin = (now - this.lastInteract) / 60000;
    // (a laptop whose browser doesn't say whether it is plugged in, Firefox and Safari, is taken to be neither quite)
    const motion = !reducedMotion() && (bare || idleMin < (this.r.lowPower ? 5 : onBattery() ? 10 : powerKnown() ? 30 : 15));
    this._motion = motion;
    const dt = this.lastNow ? clamp((now - this.lastNow) / 1000, 0, 0.25) : 0;
    // (is it the screen that shows thirty a second, or the drawing that takes so long? Five frames with nothing drawn tell)
    if (this._probe) {
      const q = this._probe;
      if (q.last) q.min = Math.min(q.min, now - q.last);
      q.last = now;
      if (++q.n < 6) { this.kick(); return; }
      this._probe = null; this.beat = q.min; this.lastNow = 0;
    }
    // (how fast this screen goes: the shortest time between two frames that came one after the other)
    if (this.lastNow && now - this.lastNow > 3 && now - this.lastNow < 40) this.beat = Math.min(now - this.lastNow, (this.beat || 17) * 1.0005);
    this.lastNow = now;
    this.creep(now);
    let busy = !this.r.ready || !this.visible;
    // (behind the map nothing is drawn but the picture it hands over to)
    if (!this.r.ready) this.r.prepare();
    if (this.trip?.on && this.stepTrip(dt)) busy = true;
    if (!this.visible) this.reveal();
    // (with motion off there is no film to end: it has landed as soon as there is a sky)
    if (this._quiet && this.visible) { if (this.display.A || now - this._quiet > 3200) { this._quiet = 0; this.onLanded(); } else busy = true; }
    const filming = this.visible && this.stepFilms(dt), rising = this.stepRelief(now);
    if (filming || rising) busy = true;
    if (this.stepLapse(now, dt)) busy = true;
    if (this.stepSpin(dt)) busy = true;
    if (this.stepNight(dt)) busy = true;
    const landing = this.r.stepLand(reducedMotion() ? 9 : dt), growing = this.r.ground.step(reducedMotion() ? 9 : dt);          // (the pictures of the land fading in, and its trees)
    if (growing) busy = true;
    const changed = this.updateDisplay(now) || this.fresh || landing;
    this.fresh = false;
    if (changed || this.display.morph || this.vanish) busy = true;
    if (this.tAnim) {
      const a = this.tAnim, u = clamp((now - a.t0) / a.dur, 0, 1);
      // (under a finger the sun follows it closely; a jump to another hour starts and ends gently)
      this.tDisp = a.chase ? lerp(this.tDisp, a.to, 1 - Math.exp(-dt / 0.055)) : lerp(a.from, a.to, hermite(u));
      if (a.chase ? Math.abs(this.tDisp - a.to) < 4 : u >= 1) { this.tDisp = a.to; this.tAnim = null; }
      busy = true;
    }
    if (this.appear.t0) {
      const a = clamp((now - this.appear.t0) / (reducedMotion() ? 1 : this.appear.dur || 950), 0, 1);
      if (a < 1 || this.appear.v < 1) busy = true;
      this.appear.v = a;
    }
    if (this.waiters.length && this.atTarget()) {
      for (const w of this.waiters) { clearTimeout(w.timer); w.resolve(); }
      this.waiters = [];
    }
    const interacting = now - this.lastInteract < 180 || this.fling;
    if (this.fling) this.stepFling(dt);
    if (this.stepZoom(dt)) busy = true;
    this.storm.zOff = this.zOff();
    if (this.lastCam) {
      // (where the flashes are watched from: the point, or in the side view the camera's side of the storm)
      const c = this.lastCam;
      this.storm.across = [c.right[0], c.right[1]];
      this.storm.eye = this.slice >= 1 ? [-c.fwd[0] * 1e3, -c.fwd[1] * 1e3] : [0, 0];
    }
    this.storm.update(now, dt, (x, y) => this.groundAt(x, y));
    this.pullRealLightning();
    const fl = this.storm.frame(now);
    if (reducedMotion()) {
      // (one soft swell to a flash: no flicker)
      const was = this._glow ||= new Map();
      for (const l of fl.lights) { const k = l.id ?? fl.lights.indexOf(l), h = Math.max(l.i * 0.3, (was.get(k) || 0) * Math.exp(-dt / 0.35)); was.set(k, h); l.i = h; }
      if (!fl.lights.length) was.clear();
      fl.bolts = [];
    }
    const flash = !!fl.active;             // (thirty a second do for lightning, and the device isn't judged by it)
    this.hush(this.wantHush(now));
    // Left to itself the picture is drawn only as often as it takes to look smooth. Moving, it keeps to about sixty a second,
    // evenly, however fast the screen is: a hundred and twenty would cost twice as much and come out uneven.
    const flowing = busy || interacting || this.r.hurry, since = now - (this.lastDraw || 0), beat = this.beat || 16.7;
    const gap = flowing || this.dirty ? beat * Math.max(1, Math.floor(1000 / beat / 60 + 0.15)) : flash ? 33 : 1000 / this.calmRate(idleMin);
    // with motion off, the picture is drawn out to its finest (the renderer says when) and then nothing
    const wanted = flowing || this.dirty || flash || motion || !this.r.settled, due = this.visible && wanted && since >= gap - Math.min(4, beat * 0.4);
    if (due) {
      this.dirty = false;
      // (a change of detail empties the picture: made just before the next is drawn, nobody sees it empty)
      if (this._level != null) { this.r.setLevel(LEVELS[this._level]); keepPace(this._level); this._level = null; }
      try {
        this.draw(now, {
          // (a finger that rests on the glass moves nothing: the renderer sees for itself whether the eye has turned)
          moving: filming || rising || !!this.fling, growing,
          // (lightning isn't a change to the picture being built up: its light is added on top, frame by frame,
          // so a flash no longer jolts the build-up into following every frame, with the grain that brought)
          dataChanged: !!this.display.morph || changed || !!this.vanish || (this.appear.t0 && this.appear.v < 1) || !!this.tAnim || !!this.lapse || !!this.spin,
          flashes: fl.lights, bolts: fl.bolts,
        });
        this.fails = 0;
      } catch (err) {
        if (!this.fails) console.error("Mammatus: sky view failed to draw", err);
        this.fails = (this.fails || 0) + 1;
        if (this.fails > 30) { toastError(err, "The Sky view can't draw on this device"); this.exit(); return; }
      }
      if (this.display.A) this.adapt(now, busy || interacting);
      // (kept to the screen's own beat, so a frame that comes a little late doesn't put off the next)
      this.lastDraw = since < 2 * gap ? now - Math.min(since - gap, beat * 0.5) * (flowing ? 0 : 1) : now;
    }
    this.renderTime();
    // (come to rest: the address bar says where, when and which way)
    const at = `${busy || interacting ? 1 : 0}`;
    if (at === "0" && this._restless === "1") this.app.updateHash?.();
    this._restless = at;
    const still = !motion && !busy && !interacting && !this.dirty && !flash && this.r.settled;
    // (at rest for good, but the clock goes on: one picture a minute)
    if (still) { if (this.moment === "now" && !this.nap) this.nap = setTimeout(() => { this.nap = 0; this.dirty = true; this.kick(); }, 60000); return; }
    if (flowing || this.dirty || !this.visible) this.kick(); else this.rest(gap - (performance.now() - this.lastDraw) - beat);
  }

  // How much of the controls to put away: 2, all of them (on the way in, out and across); 1, all but the dock (while the
  // view moves by itself or the day plays, and under a finger dragging the sky on a phone); 0, none
  wantHush(now) {
    if (this.arrival || this.departure || this.leaving || !this.visible || this.trip?.on) return 2;
    if (this.card || this.menu || this.daysPop || this.cardOut) return 0;
    if (this.slicing || (this.altFilm && this.altFilm.dur > 1.3) || (this.turn && this.turn.dur > 1.9)) return 1;
    if (this.film && this.lapse) return 1;
    if (this.lapse && now - (this._peek || 0) > 2600) return 1;
    return this._gazing && now - this._gazing > 250 ? 1 : 0;
  }

  draw(now, { moving, dataChanged, flashes, bolts, growing = false }) {
    // opened from a link while the app was still starting: the sky is what shows, so lift the splash
    if (!this.splashGone) { this.splashGone = true; const sp = document.getElementById("splash"); if (sp && !sp.classList.contains("gone")) { sp.classList.add("gone"); setTimeout(() => sp.remove(), 1400); } }
    const cam = this.camera(now);
    this._ease = 1 - Math.exp(-clamp((now - (this._easeAt || now)) / 1000, 0, 2) / 0.33); this._easeAt = now;
    const e = this.env(cam);
    e.starVis *= cam.starFade;
    this._starry = e.starVis;
    this.r.setSunLUT(e.lut);
    // what is showing: this place's clouds, or the last place's on their way out
    const V = this.vanish;
    const D = V ? V.D : this.display;
    const fa = this.frames.get(D.A), fb = this.frames.get(D.B);
    if (fa) this.r.frame(D.A, fa);
    if (fb && fb !== fa) this.r.frame(D.B, fb);
    const two = !!fb && fb !== fa && (D.mix > 0.002 || !!D.morph);
    const bands = mergeBands([...(fa?.bands || []), ...(two ? fb.bands : [])]);
    const mam = Math.max(fa?.head.mammatus || 0, two ? fb.head.mammatus || 0 : 0);
    const occ = new Uint8Array(NZ);
    if (fa) for (let k = 0; k < NZ; k++) occ[k] = fa.filled[k] | (two ? fb.filled[k] : 0);
    // At rest the clouds go at the wind's own speed, no faster. When time is run (played, spun, dragged, stepped to another
    // hour) they are carried along with it, forward or back, as fast as the eye can follow, and glide to a halt after it.
    const flown = two ? this.flowFor(fa, fb, bands) : null, hours = two ? (Date.parse(fb.head.valid) - Date.parse(fa.head.valid)) / 1000 || 0 : 0;
    const step = this._driftAt ? Math.min(this.lapse ? 0.12 : 0.35, (now - this._driftAt) / 1000) : 0;
    const drifting = !!this._motion && !this.held, run = !V && !!(this.lapse || D.morph || this.dragging || this.spin);
    const tw = fa ? Date.parse(fa.head.valid) / 1000 + (two ? D.mix * hours : 0) : null, gone = tw != null && this._tw != null && Math.abs(tw - this._tw) < 4 * 3600 ? tw - this._tw : 0;
    this._tw = tw;
    const want = run && step > 0 && gone ? clamp(gone / step, -EVOLVE, EVOLVE) : 1;
    if (drifting) this.push = lerp(this.push ?? 1, want, 1 - Math.exp(-step / (run ? 0.10 : 0.28)));
    if (!run && Math.abs(this.push - 1) < 0.05) this.push = 1;
    const dt = drifting ? step * this.push : 0;
    const adv = two ? this.carry(`${D.A}|${D.B}|${bands.length}`, flown, D.mix, run && gone ? clamp(dt / gone, 0, 1) : 1) : null;
    // (where the storms of the hour on show have got to: with their cover)
    const way = (km) => { const i = adv && bands.length ? this.r._bandAt(km, bands) : -1; return i < 0 ? [0, 0] : two && D.mix > 0.5 ? adv.b[i].map((x) => -x) : adv.a[i]; };
    this.stormAt = way(6); this.anvilAt = way(this.cur?.head.mam ? this.cur.head.mam.base / 1000 : 10);
    this.storm.off = this.stormAt;
    this.clock += step;
    this.along += dt;
    this._driftAt = now;
    const drift = this.stepDrift(dt, bands, fa, two ? fb : null, D.mix, run && hours ? flown.map((v) => v.map((x) => x / hours)) : null);
    const appear = V ? 1 - hermite(clamp((now - V.t0) / V.dur, 0, 1)) : this.appear.v;
    // side view: a storm cell standing in the cut-away part still flashes, on the face of the cut (each flash
    // as a whole, its channel and its light together)
    if (cam.cut[3] > 0.5 && (flashes?.length || bolts?.length)) {
      const [nx, ny, cz] = cam.cut;
      const shiftOf = (r) => Math.max(0, cz + 0.4 - (r[0] * nx + r[1] * ny));
      flashes = (flashes || []).map((f) => { const d = shiftOf(f.ref || [f.x, f.y]); return d ? { ...f, x: f.x + nx * d, y: f.y + ny * d } : f; });
      bolts = (bolts || []).map((b) => {
        const d = shiftOf(b.f.ground || b.f.top);
        return d ? { ...b, push: [nx * d, ny * d] } : b;
      });
    }
    this.lastCam = cam;
    const s = {
      cam, env: e, moving, dataChanged, growing, trees: cam.stylize < 0.5, zOff: this.zOff(), clock: this.clock,
      weather: {
        a: D.A, b: D.B || D.A, mix: two ? D.mix : 0, adv, occ, appear, mammatus: mam, anvilAt: this.anvilAt, bands, drift,
        ext: this.tune?.ext ?? 1, morphing: !!D.morph, at: this.along, under: this.shadeWind(bands, drift),
      },
      going: drifting && this.push === 1, gliding: drifting, near: this._near,
      // the same some seconds from now, as the wind will have it
      ahead(sec) {
        const w = this.weather;
        return { ...this, weather: { ...w, at: w.at + sec, drift: w.drift.map((d) => ({ ...d, x: d.x + (d.sx || 0) * sec, y: d.y + (d.sy || 0) * sec, run: d.run + (d.sr || 0) * sec })) } };
      },
      ground: { relief: this.relief, curve: this.curve || 0 },
      aside: this.closer || this.watching?.aside ? smooth(0, 1, this.asideT || 0) : 0.88 * smooth(0, 1, this.asideT || 0),
      flashes, bolts, fall: this.falling(now), easy: now - this.lastInteract > 20000 || this.r.lowPower || onBattery(),
    };
    this.lastState = s;
    this.r.render(s, now);
    // (there is a sky to look at: now its clouds may begin to live)
    if (this.visible && !this.arrival && this.r.ready && this.appear.v >= 1) this.r.clouds.live(() => this.along);
    this.placeOverlay(cam);
    this.placeMarks(cam);
  }

  // this moment drawn out in full right now, the clouds held where they are
  settle(rays = 32) {
    this.held = true;
    this.r.stepLand(9);
    while (this.r.ground.step(9, 1e9));
    this._over = this._open = this._haze = this._cap = null;          // (what an eye would take a moment to get used to)
    this._driftAt = performance.now();
    this.draw(performance.now(), { moving: false, dataChanged: false, flashes: [], bolts: [] });
    this.r.still(this.lastState, rays);
    this.held = false;
  }

  // As much detail as this device can draw smoothly (pace.js). The picture so far is carried over at each change.
  adapt(now, flowing) {
    const v = this.fit.frame(now, flowing && !document.hidden, this.r.gpuTime(), this.beat);
    if (v == null) return;
    this._level = v;
  }

  // ---------------------------------------------------------------- interaction
  bindInput() {
    const el = this.canvas;
    if (el._bound) return;
    el._bound = true;
    const pts = new Map();
    let ended = false;
    let last = null, pinch = null, vel = [0, 0], lastT = 0, downAt = null, far = 0;
    const pos = (e) => [e.clientX, e.clientY];
    const touched = () => { this.lastInteract = this._touched = performance.now(); this.kick(); };
    el.addEventListener("pointerdown", (e) => {
      if (!this.isOpen) return;
      // (a first finger means that every earlier one has gone, whether or not anybody said so)
      if (e.isPrimary && pts.size) { pts.clear(); pinch = null; }
      try { el.setPointerCapture?.(e.pointerId); } catch { /* it is gone already */ }
      pts.set(e.pointerId, pos(e));
      clearTimeout(this._gazeT);
      // (a touch that stops something, or puts something away, is not a question about what lies under it)
      if (pts.size === 1) ended = !!((this.fling && Math.hypot(this.fling.vx, this.fling.vy) > 60) || this.spin || this.menu || this.daysPop || performance.now() - (this._putAway || 0) < 300);
      this.fling = null; this.spin = null;
      if (pts.size === 1) { last = pos(e); downAt = { p: pos(e), t: performance.now() }; vel = [0, 0]; lastT = performance.now(); far = 0; }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: this.view.zoom, fov: this.view.fov, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; downAt = null; this.zoomAim = null; this.takeOver(); }
      touched();
    });
    el.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) { if (e.pointerType === "mouse" && this.lapse) this._peek = performance.now(); return; }
      pts.set(e.pointerId, pos(e));
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        this.dragBy(mid[0] - pinch.at[0], mid[1] - pinch.at[1], pinch.at, mid);
        pinch.at = mid;
        this.zoomTo(pinch, Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, mid);
      } else if (pts.size === 1 && last) {
        const p = pos(e), now = performance.now(), dx = p[0] - last[0], dy = p[1] - last[1];
        far += Math.hypot(dx, dy);
        if (far > 3) this.dragBy(dx, dy, last, p);
        if (far > 12 && e.pointerType === "touch") this._gazing ||= now;
        const dtm = Math.max(1, now - lastT);
        vel = [lerp(vel[0], dx / dtm, 0.4), lerp(vel[1], dy / dtm, 0.4)];
        last = p; lastT = now;
      }
      touched();
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0) {
        const touch = e.pointerType === "touch";
        if (e.type === "pointerup" && downAt && performance.now() - downAt.t < (touch ? 500 : 350) && Math.hypot(e.clientX - downAt.p[0], e.clientY - downAt.p[1]) < (touch ? 10 : 8)) { if (!ended) this.onTap(e); }
        else if (e.type === "pointerup" && performance.now() - lastT < 80 && Math.hypot(vel[0], vel[1]) > 0.15) this.fling = { vx: vel[0] * 1000, vy: vel[1] * 1000 };
        last = null;
        if (this._gazing) { const g = this._gazing; this._gazeT = setTimeout(() => { if (this._gazing === g) this._gazing = null; }, 900); }
      } else last = [...pts.values()][0];
      touched();
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
    const drop = () => { pts.clear(); pinch = last = downAt = null; this._gazing = null; };
    window.addEventListener("blur", drop);
    document.addEventListener("visibilitychange", () => { if (document.hidden) drop(); });
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018));
      this.takeOver();
      this.zoomBy(f, [e.clientX, e.clientY]);
      touched();
    }, { passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  // A tap asks what that is. On the thing whose card is open already, it puts the card away.
  onTap(e) {
    if (document.body.classList.contains("sky-bare")) { this.bare(false); return; }
    if (this.trip?.on) { this.trip.skip?.(); return; }
    if (this.arrival && this.visible) { this.arrival.rate = 3; return; }          // (on with it)
    if (!this.visible || this.arrival || this.departure || this.leaving) return;
    if (this.lapse || this.film) { this.stopLapse(); this.film = null; return; }          // (the day stands still first: what is asked about would be gone)
    if (this.closePostcard?.() || this.closeDays() || this.closeMenu()) return;
    if (isMobile() && this.listOpen()) { this.openList(false); return; }
    this._asked = this.card?.dataset.about || null;
    this.identify(e.clientX, e.clientY);
  }

  // the sky follows the finger; from up high you can look down as well
  dragBy(dx, dy, from = null, to = null) {
    const c = this.closer;
    if (c && !c.out) { const H = this.r.H / this.r.dpr; c.off = [clamp(c.off[0] - dx / H, -0.55, 0.55), clamp(c.off[1] + dy / H, -0.55, 0.55)]; this.kick(); return; }
    this.endWatch();
    const v = this.view, side = v.mode === "side", perPx = (side ? lerp(14, 46, v.zoom) : v.fov) / (this.r.H / this.r.dpr);
    this.takeOver();
    this.headingSet = true;
    if (side) {
      v.sideHeading = (v.sideHeading ?? v.heading) - dx * perPx * 1.6;
      v.pitchU = clamp(v.pitchU + dy * perPx * 0.9, -2, 45);
    } else {
      // (a step sideways turns further the higher you look, as far as the hand moved: never a pirouette at the zenith)
      let turn = -dx * perPx / Math.max(0.35, Math.cos(v.look * DEG)), tilt = dy * perPx;
      if (from && this.lastCam) {
        // what the finger took hold of stays under it, at the edge of a wide picture, too
        const a = this.rayAt(...from), b = this.rayAt(...to), el = (d) => Math.asin(clamp(d[2], -1, 1)) / DEG;
        if (Math.max(Math.abs(a[2]), Math.abs(b[2])) < 0.94) { turn = wrapDeg((Math.atan2(a[0], a[1]) - Math.atan2(b[0], b[1])) / DEG); tilt = el(a) - el(b); }
      }
      v.heading += turn;
      v.look = clamp(v.look + tilt, lerp(-10, -80, smooth(0.05, 0.6, this.altNow || 0)), 88);
    }
    this.dirty = true;
  }

  stepFling(dt) {
    const f = this.fling;
    this.dragBy(f.vx * dt, f.vy * dt);
    const k = Math.exp(-dt * 4);
    f.vx *= k; f.vy *= k;
    if (Math.hypot(f.vx, f.vy) < 8) this.fling = null;
  }

  zoomTo(start, factor, at = null) {
    if (this.view.mode === "side") this.view.zoom = clamp(start.zoom - Math.log(factor) * 0.55, 0, 1);
    else if (!this.nightZoom?.(start, factor, at)) {
      const v = this.view, was = Math.tan(v.fov / 2 * DEG);
      v.fov = clamp(start.fov / factor, (this._starry || 0) > 0.5 ? 4 : 16, 100);
      if (at) {
        // (what is under the fingers, or the pointer, stays there: twice, because turning the eye bends the picture a little)
        const is = Math.tan(v.fov / 2 * DEG), H = window.innerHeight, x = (at[0] - window.innerWidth / 2) / (H / 2), y = 1 - at[1] / (H / 2);
        const low = lerp(-10, -80, smooth(0.05, 0.6, this.altNow || 0)), a = through(v.heading, v.look, x * was, y * was);
        for (let n = 0; n < 2; n++) {
          const b = through(v.heading, v.look, x * is, y * is);
          v.look = clamp(v.look + a[1] - b[1], low, 88);
          if (Math.max(Math.abs(a[1]), Math.abs(b[1])) < 80) v.heading += wrapDeg(a[0] - b[0]);
        }
        this.headingSet = true;
      }
    }
    this.dirty = true;
  }
  // a notch of the wheel, or a key: the lens glides there
  zoomBy(factor, at = null) {
    if (reducedMotion() || this.closer) { this.zoomTo({ zoom: this.view.zoom, fov: this.view.fov }, factor, at); return; }
    this.zoomAim = { left: Math.log(factor) + (this.zoomAim?.left || 0), at };
    this.kick();
  }
  stepZoom(dt) {
    const z = this.zoomAim;
    if (!z) return false;
    const go = Math.abs(z.left) < 0.004 ? z.left : z.left * (1 - Math.exp(-dt / 0.09));
    z.left -= go;
    this.zoomTo({ zoom: this.view.zoom, fov: this.view.fov }, Math.exp(go), z.at);
    if (!z.left) this.zoomAim = null;
    return true;
  }

  // ---------------------------------------------------------------- the side view's drawing
  // The ruler, the layers' names, the winds and your balloon, each beside its height in the picture. They grow from the
  // ground up as the view opens into the slice, and go before it closes.
  placeOverlay(cam) {
    if (!this.ui) return;
    const W = this.r.W / this.r.dpr, H = this.r.H / this.r.dpr, v = this.slice;
    const proj = (z) => {
      const q = M4.project(cam.vp, [0, 0, z]);
      return { x: (q[0] * 0.5 + 0.5) * W, y: (1 - (q[1] * 0.5 + 0.5)) * H, w: q[2] };
    };
    // your balloon: it stays behind as you back away from it, and marks your height in the slice
    const mine = v > 0.004 && !this.leaving, me = this.meEl;
    me.classList.toggle("on", mine);
    if (mine) {
      const p = proj(this.groundAt(0, 0) + EYE + (this.altNow || 0) - 0.006), true_ = 0.030 * cam.proj[5] / Math.max(p.w, 1e-3) * H / 2;
      const px = Math.max(30, true_);
      me.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${(px / 100).toFixed(4)})`;
      me.style.opacity = p.w > 0.012 ? String(smooth(0.004, 0.05, v)) : "0";
    }
    const grown = v >= 1 ? 1 : this.view.mode === "side" ? smooth(0.66, 1, v) : smooth(0.88, 1, v);
    const show = grown > 0 && this.view.pitchU < 12 && this.view.zoom < 0.6;
    this.ui.classList.toggle("noruler", !show);
    if (!show) { this._ovSig = null; return; }
    const sig = `${cam.vp.slice(0, 16).map((x) => x.toFixed(5))}|${W}|${H}|${this.cur?.key}|${this.obs?.length}|${grown.toFixed(3)}`;
    if (sig === this._ovSig) return;
    this._ovSig = sig;
    const area = this.freeArea(), yTop = area.top * H, yBot = area.bottom * H, c0 = proj(0), c1 = proj(ZTOP);
    // (how much of the drawing has grown up to a height on the screen: 0 not yet .. 1)
    const up = (y, late = 0) => clamp((grown * 1.35 - late - (c0.y - y) / Math.max(1, c0.y - yTop)) / 0.18, 0, 1);
    const fy = this.frz != null ? proj(this.frz).y : -1e4;
    for (const t of this.ticks) {
      const p = proj(t.z);
      t.el.style.transform = `translateY(${p.y.toFixed(1)}px)`;
      t.el.style.opacity = p.w > 0 && p.y > yTop && p.y < yBot ? up(p.y).toFixed(2) : "0";
      if (t.el.firstChild) t.el.firstChild.style.opacity = Math.abs(p.y - fy) < 8 ? "0" : "";      // (its line would strike the number through)
    }
    // boxes [x0, x1, y0, y1] already taken by a label beside the ruler: the freezing level's and the layer
    // tags', which the observed bases' labels then keep clear of (on a phone they all share one narrow strip)
    const taken = [];
    this.colEl.style.transform = `translate(${c0.x.toFixed(1)}px, ${c1.y.toFixed(1)}px)`;
    this.colEl.style.height = `${Math.max(0, c0.y - c1.y).toFixed(1)}px`;
    this.colEl.style.opacity = grown.toFixed(2);
    // layer tags beside their heights; they nudge apart instead of overlapping, and land one after the other
    const placed = [], zo = this.zOff();
    (this.layerTags || []).forEach(({ el, L }, i) => {
      const pb = proj(L.base / 1000 + zo), pt = proj(L.top / 1000 + zo);
      let y = clamp((pb.y + pt.y) / 2, yTop + 18, yBot - 18);
      for (const q of placed) if (Math.abs(q - y) < 40) y = q - 40;
      placed.push(y);
      // (a tag only moves up and down, so its left and right edges are read once per width)
      if (el._box?.W !== W) { const r = el.getBoundingClientRect(); el._box = { W, x0: r.left, x1: r.right }; }
      taken.push([el._box.x0, el._box.x1, y - 18, y + 18]);
      const u = clamp((grown - 0.3 - i * 0.05) / 0.35, 0, 1);
      el.style.transform = `translate(${(-14 * (1 - u)).toFixed(1)}px, ${(y - 18).toFixed(1)}px)`;
      el.style.opacity = u.toFixed(2);
      el.style.setProperty("--span", `${Math.max(4, pb.y - pt.y).toFixed(1)}px`);
      el.style.setProperty("--off", `${(pt.y - (y - 18)).toFixed(1)}px`);
    });
    // the freezing level, its label beside its line or beyond a tag that stands in the way
    this.frzEl.style.display = this.frz != null ? "" : "none";
    if (this.frz != null) {
      const lab = this.frzEl.firstChild, txt = lab.textContent;
      this.frzEl.style.transform = `translateY(${fy.toFixed(1)}px)`;
      this.frzEl.style.clipPath = `inset(-60px ${(-320 + 420 * (1 - clamp((grown - 0.35) / 0.5, 0, 1))).toFixed(0)}px -60px 0)`;
      if (lab._box?.W !== W) { lab.style.left = ""; lab._box = { W, at: this.frzEl.getBoundingClientRect().left, x: lab.offsetLeft }; }
      const { at, x } = lab._box, left = taken.reduce((m, b) => (b[2] < fy + 9 && b[3] > fy - 9 ? Math.max(m, b[1] - at + 10) : m), x);
      // (no room beyond it, on a phone: under it, then, or over it)
      const wide = txt.length * 6.3, tag = left > x && at + left + wide > W - 66 ? taken.find((b) => b[2] < fy + 9 && b[3] > fy - 9) : null;
      const dx = tag ? tag[0] - at + 16 : left, dy = !tag ? 0 : tag[3] - fy < fy - tag[2] ? tag[3] + 18 - fy : tag[2] - 14 - fy;
      lab.style.left = `${dx.toFixed(0)}px`; lab.style.top = `${(dy - 10).toFixed(0)}px`;
      if (txt) taken.push([at + dx, at + dx + wide, fy + dy - 7, fy + dy + 6]);
    }
    // wind: arrows turned to how the wind blows across this view (up = away from you)
    const hd = (this.view.sideHeading ?? this.view.heading) * DEG;
    for (const w of this.winds || []) {
      const p = proj(w.z);
      const across = w.u * Math.cos(hd) - w.v * Math.sin(hd), away = w.u * Math.sin(hd) + w.v * Math.cos(hd);
      w.el.style.transform = `translateY(${p.y.toFixed(1)}px)`;
      w.el.firstChild.style.transform = `rotate(${(Math.atan2(across, away) / DEG).toFixed(0)}deg)`;
      w.el.style.opacity = w.spd < 0.5 || p.y < yTop || p.y > yBot ? "0" : up(p.y, 0.35).toFixed(2);
    }
    // observed bases from the nearest airport
    if (this.obs?.length && this.obsShown() && !isMobile()) {
      const s = this.obs[0];
      // A label sits on the end of its line. Where another label is already there it steps under the
      // line, then further out either way, until it is clear (its text carries the height it stands for).
      const free = (b) => taken.every((q) => b[1] <= q[0] || b[0] >= q[1] || b[3] <= q[2] || b[2] >= q[3]);
      const rows = s.layers.map((l) => ({ l, p: proj((l.base - (this.cur?.head.elev || 0) + (s.elev || 0)) / 1000) })).sort((a, b) => a.p.y - b.p.y);
      this.obsEl.style.opacity = clamp((grown - 0.7) / 0.3, 0, 1).toFixed(2);
      this.obsEl.replaceChildren(...rows.map(({ l, p }) => {
        const txt = `Measured: ${heightOne(l.base)}`;
        const end = 20 + Math.max(60, p.x - 20), lw = txt.length * 5.9 + 6;
        const box = (off) => [end - lw, end, p.y + off - 6.5, p.y + off + 6.5];
        const off = [-9, 12, -22, 25, -35, 38].find((o) => free(box(o))) ?? -9;
        taken.push(box(off));
        return h("div", { class: "ob", style: { transform: `translateY(${p.y.toFixed(1)}px)`, width: `${(end - 20).toFixed(0)}px` } },
          h("i", {}), h("span", { style: { top: `${off - 7}px` } }, txt));
      }));
    } else this.obsEl.replaceChildren();
  }

  // ---------------------------------------------------------------- extras
  async loadObserved() {
    const p = this.p;
    try {
      const { stations } = await API.get(`/sky/observed?lat=${p.lat}&lon=${p.lon}`, { quiet: true });
      if (this.p === p) { this.obs = stations.filter((s) => s.layers?.length); this._ovSig = null; this.dirty = true; this.kick(); }
    } catch { /* optional */ }
  }

  obsShown() { return Math.abs(this.t - Date.now() / 1000) < 5400; }

  // how much the ground glows with city lights at night, from the night-lights image around the point
  async measureCityGlow() {
    const p = this.p;
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = "img/earth-night-2k.jpg"; });
      const c = document.createElement("canvas");
      const W = 2048, H = 1024, x = Math.round((p.lon + 180) / 360 * W), y = Math.round((90 - p.lat) / 180 * H);
      c.width = 9; c.height = 9;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, x - 4, y - 4, 9, 9, 0, 0, 9, 9);
      const d = g.getImageData(0, 0, 9, 9).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 765;
      if (this.p === p) this.cityGlow = clamp(Math.pow(s / 81, 0.6) * 1.6, 0.03, 1);
    } catch { /* default */ }
  }

  updateSound() {
    if (!this.cur || !this.p) return;
    const hd = this.cur.head;
    const wc = hd.precip?.wc || 0, kind = hd.precip?.kind || "none";
    // rain falls at several m/s, snow at about one: the same water in the air is a tenth of the snowfall rate
    const rain = kind === "rain" ? Math.pow(wc / 0.072, 1 / 0.88) : 0;
    const snow = kind === "snow" ? wc * 3.6 : 0;
    const t2 = hd.sfc?.t2m;
    const tempC = Number.isFinite(t2) ? t2 - 273.15 : (hd.profile.t?.[0] ?? 288) - 273.15;
    const sun = A.sun(new Date((this.t || Date.now() / 1000) * 1000), this.p.lat, this.p.lon);
    // the surf: loud on the beach, gone a few km inland or atop a high cliff
    const surf = (1 - smooth(0.25, 3, this.coastKm ?? Infinity)) * (1 - smooth(30, 160, this.dem?.elev ?? 0));
    this.sound.set({
      rain, snow, tempC, surf,
      wind: Math.hypot(hd.profile.u[1], hd.profile.v[1]) * 0.7,
      storm: (hd.cells || []).length > 0,
      night: 1 - smooth(-12, -3, sun.el),
    });
  }

  // How far the open sea is (km), from the real ground (the elevation tiles hold the sea at sea level):
  // Infinity inland, or when only a few low fields lie at sea level
  coastFrom(t) {
    if (!t?.real) return Infinity;
    const S = t.size, a = t.layers[0], H = t.half[0], px = 2 * H / S, sea = t.sea + 0.0006;
    const step = Math.max(1, S >> 9);
    let best = Infinity, n = 0, all = 0;
    for (let j = 0; j < S; j += step) {
      for (let i = 0; i < S; i += step) {
        all++;
        if (a[j * S + i] > sea) continue;
        n++;
        const d = Math.hypot((i + 0.5) * px - H, (j + 0.5) * px - H);
        if (d < best) best = d;
      }
    }
    return n / all > 0.04 ? best : Infinity;
  }

  // real strikes from the GOES lightning mapper inside the box, when looking at "now"
  pullRealLightning() {
    const L = this.app.lightning;
    if (!this.p || !L?.enabled || L.mode !== "live" || !L.n || Math.abs(this.t - Date.now() / 1000) > 3600) return;
    const end = L.playNow();
    const from = Math.max(this._ltT || end - 2, end - 5);
    this._ltT = end;
    const kx = 111.32 * Math.cos(this.p.lat * DEG), ky = 110.57;
    const out = [];
    for (let i = L.n - 1; i >= 0 && L.times[i] > from; i--) {
      if (L.times[i] > end) continue;
      const x = (L.data[i * 5] - this.p.lon) * kx, y = (L.data[i * 5 + 1] - this.p.lat) * ky;
      if (Math.abs(x) < 60 && Math.abs(y) < 60) out.push({ x, y, t: L.times[i] });
    }
    if (out.length) this.storm.addReal(out.slice(0, 4));
  }

  // keyboard, while open (called by the app before its own handling); returns true when used
  key(e) {
    if (!this.isOpen || this.leaving) return false;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, up = this.alt || 0;
    this.lastInteract = performance.now();
    this.kick();
    if (k === "Escape") { if (this.trip?.on) this.trip.skip?.(); else if (!this.stepOut()) this.exit(); return true; }
    if (this.arrival || this.trip?.on) return ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", " "].includes(k);
    const act = {
      ArrowRight: () => this.nudge(e.shiftKey ? 5 : 60), ArrowLeft: () => this.nudge(e.shiftKey ? -5 : -60),
      // (held down, the balloon goes along with it and stops with it)
      ArrowUp: () => (e.repeat ? this.flyTo((this.altNow || 0) + Math.max(0.03, (this.altNow || 0) * 0.12), { quick: true }) : this.flyTo(up + Math.max(0.15, up * 0.25))),
      ArrowDown: () => (e.repeat ? this.flyTo((this.altNow || 0) < 0.05 ? 0 : (this.altNow || 0) - Math.max(0.03, (this.altNow || 0) * 0.11), { quick: true }) : this.flyTo(up < 0.2 ? 0 : up - Math.max(0.15, up * 0.2))),
      " ": () => this.toggleLapse(), n: () => this.goMoment("now"), r: () => this.surprise(), p: () => this.postcard(),
      f: () => (up > 0.05 ? this.flyTo(0) : this.flyUp()), g: () => this.setMode(this.view.mode === "side" ? "ground" : "side"),
      c: () => this.starMap(), h: () => this.bare(!document.body.classList.contains("sky-bare")), s: () => this.exit(),
      "+": () => this.zoomBy(1.25), "=": () => this.zoomBy(1.25),
      "-": () => this.zoomBy(0.8),
    }[k];
    if (!act) return false;
    if (k.startsWith("Arrow") && (k === "ArrowUp" || k === "ArrowDown")) this.takeOver();
    act();
    return true;
  }
}

// (the camera's films, the controls and the rest are methods of this class, kept in files of their own)
for (const part of [Cam, Hud, Cards, Night, Aurora, Trip, Postcard]) Object.defineProperties(SkyView.prototype, Object.getOwnPropertyDescriptors(part));

// which way (azimuth, height, degrees) a ray goes that leaves the eye so far right of and above the middle
function through(heading, look, x, y) {
  const s = Math.sin(look * DEG), c = Math.cos(look * DEG), f = c - y * s, z = s + y * c;
  return [heading + Math.atan2(x, f) / DEG, Math.atan2(z, Math.hypot(f, x)) / DEG];
}

// The wind (m/s east, north) that carries the clouds of a height band: each level's counts by how much cloud there is in
// it within some 24 km, not by the empty air above and below.
function bandWind(f, [z0, z1]) {
  const key = `${z0}|${z1}`, had = (f.winds ||= new Map()).get(key);
  if (had) return had;
  const u = f.head.profile.u, v = f.head.profile.v;
  const k0 = clamp(Math.floor(z0 / 0.25), 0, NZ - 1), k1 = clamp(Math.ceil(z1 / 0.25) - 1, k0, NZ - 1);
  let su = 0, sv = 0, sw = 0;
  for (let k = k0; k <= k1; k++) {
    let w = 0.5;
    if (f.aux) for (let j = N / 2 - 8; j < N / 2 + 8; j++) for (let i = N / 2 - 8; i < N / 2 + 8; i++) w += f.aux[((k * N + j) * N + i) * 4] / 255;
    su += (u[k] || 0) * w; sv += (v[k] || 0) * w; sw += w;
  }
  const out = [su / sw, sv / sw];
  f.winds.set(key, out);
  return out;
}

// The side view's backdrop: the colours of the atmosphere by altitude (0 to 18 km), for the half of the sky
// away from the sun and the half toward it. By day pale blue near the ground deepening through blue and
// violet to the black of space; at sunrise and sunset fire and rose toward the sun under a violet sky, the
// Belt of Venus and the earth's blue shadow opposite it; indigo with a last ember on the horizon in twilight;
// navy at night. Written as display colours (what the screen should show; the renderer divides by its exposure),
// blended and interpolated in that space with a curve that has no flat spots, so there are no bands where one
// stop hands over to the next.
const RAMP_Z = [0, 1.5, 3.5, 6, 9, 12, 15, 18];
const RAMPS = {
  day: [[0.50, 0.66, 0.82], [0.40, 0.60, 0.84], [0.26, 0.49, 0.82], [0.13, 0.34, 0.74], [0.045, 0.17, 0.60], [0.022, 0.05, 0.36], [0.018, 0.012, 0.16], [0.002, 0.001, 0.012]],
  goldTo: [[1.0, 0.50, 0.14], [0.92, 0.36, 0.14], [0.70, 0.24, 0.22], [0.40, 0.17, 0.36], [0.16, 0.11, 0.42], [0.05, 0.05, 0.28], [0.014, 0.010, 0.11], [0.0015, 0.001, 0.008]],
  goldAway: [[0.40, 0.40, 0.54], [0.52, 0.37, 0.46], [0.43, 0.33, 0.52], [0.24, 0.26, 0.56], [0.10, 0.14, 0.50], [0.035, 0.05, 0.30], [0.012, 0.010, 0.12], [0.0015, 0.001, 0.008]],
  twiTo: [[0.62, 0.21, 0.07], [0.37, 0.12, 0.10], [0.16, 0.07, 0.15], [0.07, 0.05, 0.17], [0.03, 0.035, 0.14], [0.013, 0.014, 0.08], [0.005, 0.004, 0.035], [0.001, 0.0008, 0.004]],
  twiAway: [[0.07, 0.08, 0.17], [0.11, 0.08, 0.18], [0.08, 0.07, 0.19], [0.05, 0.05, 0.17], [0.028, 0.03, 0.13], [0.012, 0.013, 0.075], [0.005, 0.004, 0.035], [0.001, 0.0008, 0.004]],
  night: [[0.0042, 0.0054, 0.0102], [0.0036, 0.0046, 0.0096], [0.003, 0.0039, 0.0084], [0.0023, 0.0029, 0.0068], [0.0016, 0.0019, 0.0048], [0.001, 0.001, 0.003], [0.0005, 0.0005, 0.0016], [0.00016, 0.00016, 0.0006]],
};
function backdropRamp(sunEl, moonF, glow) {
  const wd = smooth(3, 14, sunEl);
  const up = smooth(-4, 1.5, sunEl);
  const wg = up * (1 - wd);
  const wt = smooth(-12, -5, sunEl) * (1 - up);
  const wn = Math.max(0, 1 - wd - wg - wt);
  // what the old, fixed exposure made of these numbers
  const golden = smooth(-6, 2, sunEl) * (1 - smooth(4, 18, sunEl));
  const shown = lerp(1, 4.2, 1 - smooth(-14, -3, sunEl)) * lerp(1, 1.2, golden);
  const g = (x) => Math.pow(Math.max(x, 0), 1 / 2.2);
  const out = new Float32Array(256 * 2 * 4);
  for (let side = 0; side < 2; side++) {
    const gold = side ? RAMPS.goldTo : RAMPS.goldAway, twi = side ? RAMPS.twiTo : RAMPS.twiAway;
    // the stops for this sun, in display space
    const stops = RAMP_Z.map((z, i) => [0, 1, 2].map((c) => {
      const nite = RAMPS.night[i][c] * (1 + 1.1 * moonF) + [0.030, 0.017, 0.008][c] * glow * 0.32 * (1 - smooth(0, 4, z));
      const day = RAMPS.day[i][c] * (side ? 1.04 : 0.97);
      return g(day) * wd + g(gold[i][c]) * wg + g(twi[i][c]) * wt + g(nite) * wn;
    }));
    for (let c = 0; c < 3; c++) {
      const y = stops.map((s) => s[c]);
      const f = pchip(RAMP_Z, y);
      for (let i = 0; i < 256; i++) {
        const v = Math.pow(Math.max(f((i / 255) * 18), 0), 2.2);
        out[(side * 256 + i) * 4 + c] = v * shown / WHITE[c];      // (display colours, as the renderer's white balance will meet them)
      }
    }
    for (let i = 0; i < 256; i++) out[(side * 256 + i) * 4 + 3] = 1;
  }
  return out;
}
// a smooth curve through points that never overshoots them (Fritsch and Carlson)
function pchip(x, y) {
  const n = x.length, h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h[i] = x[i + 1] - x[i]; d[i] = (y[i + 1] - y[i]) / h[i]; }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > x[i + 1]) i++;
    const s = clamp((t - x[i]) / h[i], 0, 1), s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h[i] * m[i] + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * h[i] * m[i + 1];
  };
}

export { inConus };
