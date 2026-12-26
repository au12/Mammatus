// The way to other skies: up through your own clouds, over the globe, and down through theirs, five seconds or so. The
// same film for *Surprise me*, for a cloud that stands somewhere right now, and for any place far enough away. A place
// nearby is a low glide across the country instead. What the new place needs is fetched while the film runs, and for
// *Surprise me* before anybody asks, so the film is the wait. Methods of SkyView.
import { h, clamp, haversineKm, reducedMotion, isMobile } from "../util.js";
import { icon } from "../ui/icons.js";
import { clock, zoneOf, seaZone } from "../time.js";
import { forecastFor } from "../forecast.js";
import { cloudName } from "../know.js";
import { milesWords, bearing } from "../skies.js";
import * as A from "./astro.js";
import { DEG, lerp, smooth, glide, wrapDeg } from "./camera.js";
import { zoomFrom } from "./lazy.js";
import { frameIds } from "./data.js";
import { fetchTerrain } from "./terrain.js";
import { dirWord, cloudWord } from "./words.js";

const NEAR = 240;                       // km: closer than this the balloon drifts over, low
const UP = 1.0, DIVE = 1.05;            // s: through your own clouds; from the far globe down to where the Sky takes over
const PATIENCE = 8;                     // s over the pin before it says that this is taking a while
const PIN = '<svg viewBox="0 0 40 52" width="40" height="52" aria-hidden="true"><ellipse cx="20" cy="49" rx="7" ry="2.4" fill="rgba(4,8,18,.45)"/><path d="M20 47C20 47 36 30.5 36 17.5A16 16 0 0 0 4 17.5C4 30.5 20 47 20 47Z" fill="#ff9d4c" stroke="#fff" stroke-width="2.4"/><circle cx="20" cy="17.6" r="6" fill="#fff"/></svg>';

// ------------------------------------------------------------------ what to say about it
const WHERE = { mountain: "in the mountains", coast: "by the water", island: "on an island", plain: "in wide open country", ocean: "out at sea" };
const rising = (t, lat, lon) => A.sun(new Date((t + 600) * 1000), lat, lon).el > A.sun(new Date((t - 600) * 1000), lat, lon).el;
// before it is said where: what kind of sky it goes to
function tease(p, t) {
  if (p.say) return p.say;
  if (p.found) return `To ${{ Cb: "a cumulonimbus, a thunderstorm", mammatus: "a sky with mammatus", Fg: "fog on the ground", St: "a gray layer of stratus" }[p.find || p.genus] || (p.genus ? `a sky of ${cloudWord(p.genus)}` : "another sky")}`;
  const el = A.sun(new Date(t * 1000), p.lat, p.lon).el, up = rising(t, p.lat, p.lon), at = WHERE[p.kind] || "";
  if (p.what === "aurora") return p.lat < 0 ? "To the aurora australis" : "To the aurora borealis";
  if (p.what === "storm") return "To a thunderstorm";
  if (p.what === "over") return `To a sea of ${p.cloud ? cloudWord(p.cloud) : "clouds"}`;
  if (el > -4 && el < 10) return `To a ${up ? "sunrise" : "sunset"} ${at}`;
  const w = { stars: "a starry night", moonlight: "a moonlit night", snow: "falling snow", showers: "passing showers", mackerel: `a sky of ${cloudWord(p.cloud || "Ac")}`, tails: "wisps of cirrus", towers: "growing cumulus congestus", puffs: `scattered ${cloudWord(p.cloud || "Cu")}` }[p.what];
  return w ? `To ${w} ${at}` : el < -13 ? `To the night ${at}` : el < -4 ? `To the ${up ? "dawn" : "dusk"} ${at}` : `To a clear day ${at}`;
}
// why this place, now: worked out from the sky and the land as they are, so it is always true
function whyHere(p, t, head) {
  const { el } = A.sun(new Date(t * 1000), p.lat, p.lon), up = rising(t, p.lat, p.lon), moon = A.moon(new Date(t * 1000), p.lat, p.lon);
  const L = head?.layers || [], cover = 1 - L.reduce((a, l) => a * (1 - l.cover), 1), storm = (head?.cells || []).map((c) => ({ d: Math.hypot(c.x, c.y), az: Math.atan2(c.x, c.y) / DEG })).sort((a, b) => a.d - b.d)[0];
  const sun = el > -0.9 && el < 4 ? `The sun is ${up ? "rising" : "setting"}` : el >= 4 && el < 11 ? "The sun is low" : el <= -0.9 && el > -5 ? (up ? "The sun is about to rise" : "The sun has just set") : el <= -5 && el > -13 ? (up ? "Dawn is breaking" : "Dusk is falling") : null;
  // (the clouds by their names; where the server sent none, the usual one for that kind of sky)
  const n = cloudWord(p.cloud || { mackerel: "Ac", tails: "Ci", puffs: "Cu", towers: "TCu", over: "Sc" }[p.what]), N = n[0].toUpperCase() + n.slice(1);
  const under = { mackerel: `under ${n}`, tails: "under wisps of cirrus", puffs: `among scattered ${n}`, towers: `among growing ${n}`, showers: "between showers", snow: "through light snow", over: `over a sea of ${n}` }[p.what];
  const alone = { mackerel: `${N} overhead`, tails: "Wisps of cirrus overhead", puffs: `Scattered ${n} drifting by`, towers: `${N} growing tall`, showers: "Passing showers", snow: "Light snow falling", over: `A sea of ${n} below you` }[p.what];
  let s;
  if (p.what === "aurora") s = `The aurora ${p.lat < 0 ? "australis is out to the south" : "borealis is out to the north"}`;
  else if (p.what === "storm" && storm) s = `${sun ? `${sun}, and a` : "A"} thunderstorm stands ${milesWords(storm.d)} to the ${dirWord(storm.az)}`;
  else if (sun) s = under ? `${sun} ${under}` : cover < 0.12 ? `${sun} in a clear sky` : sun;
  else if (el <= -13) s = moon.el > 0 && moon.illum > 0.25 ? (cover < 0.3 ? "A clear night, lit by the moon" : "A night with the moon between the clouds") : cover < 0.2 ? "A clear, dark night" : "A night of stars between the clouds";
  else s = alone || (cover < 0.12 ? "Not a cloud in the sky" : "A fine day");
  return `${s}${p.view ? `, ${p.view}` : ""}.`;
}

// ------------------------------------------------------------------ the globe's part
const vec = (lat, lon) => { const a = lat * DEG, b = lon * DEG; return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]; };
function along(a, b, u) {
  const w = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
  if (w < 1e-6) return b;
  const s = Math.sin(w), p = Math.sin((1 - u) * w) / s, q = Math.sin(u * w) / s;
  return [0, 1, 2].map((k) => a[k] * p + b[k] * q);
}
const lonLat = (v) => ({ lat: Math.asin(clamp(v[2], -1, 1)) / DEG, lon: Math.atan2(v[1], v[0]) / DEG });

export const Trip = {
  // To another place. how: heading, alt, at (the hour), run (take the sky from the planet's file of that run),
  // keep (a trip of the Sky's own: the rest of the app stays where it is, and Back comes back here)
  travel(p, how = {}) {
    if (!this.isOpen || this.leaving) return;
    if (this.trip?.on) this.cutFilm();
    if (!how.keep && !how.back) { this.trail = []; this.quest = null; this.base = null; this.arrivedByTrip = false; }
    this.stopLapse(); this.film = this.spin = null;
    this.closeCard(); this.closeMenu(); this.closeDays(); this.hushSay();
    this.leaveCloser?.();
    if (this.starry) this.starMap(false);
    const d = p.wait ? 1e4 : haversineKm(this.p.lat, this.p.lon, p.lat, p.lon);
    if (d < 0.15) { this.p = { ...this.p, ...p, lat: this.p.lat, lon: this.p.lon }; this.renderTitle(); if (how.at) this.setTime(how.at, { sweep: true }); return; }
    if (reducedMotion()) this.hop(p, how);
    else if (d < NEAR && !p.trip) this.glideOver(p, how);
    else this.flyOver(p, how);
  },
  flyAcross(p) {
    const name = p.name || this.app.nearestCity(p.lat, p.lon, 25)?.name || null;
    this.trail = [...(this.trail || []), this.whereIAm()];
    this.base ||= this.trail[0];
    this.travel({ lat: p.lat, lon: p.lon, name }, { keep: true, alt: this.altNow > 0.05 ? this.altNow : null, heading: this.view.heading });
  },

  // what it takes to come back to this very view
  whereIAm() { const v = this.view; return { p: this.p, visit: this.visit, heading: v.mode === "side" ? v.sideHeading ?? v.heading : v.heading, alt: this.alt || 0, quest: this.quest }; },
  // Back: to the place before this one. True when there is one
  tripBack() {
    const b = this.trail?.pop();
    if (!b) return false;
    this.quest = b.quest || null;
    if (!this.trail.length) this.base = null;
    this.travel({ ...b.p, say: `Back to ${b.p.name || "where you were"}` }, { back: true, run: b.visit?.run, heading: b.heading, alt: b.alt, trip: !!this.trail.length });
    return true;
  },
  // out of all the trips, to your own place
  goHome() {
    const b = this.base;
    if (!b?.p) return false;
    this.trail = []; this.base = null; this.quest = null;
    this.travel({ ...b.p, say: `Back to ${b.p.name || "your sky"}` }, { back: true, run: b.visit?.run });
    return true;
  },

  // ---------------------------------------------------------------- surprise me
  surprise() {
    if (!this.isOpen || this.leaving || this.trip?.on) return;
    if (!this.app.skies.on) { this.say("This needs the global model (GFS), which is turned off on this server."); return; }
    this.dieBtn.classList.add("roll");
    setTimeout(() => this.dieBtn?.classList.remove("roll"), 420);
    this.goTrip(this.app.skies.next().then((t) => ({ ...t, trip: true })));
  },
  // off to a sky that is still being looked for (a promise) or known already
  goTrip(want, { quest = null } = {}) {
    if (this.p && !this.arrivedByTrip) this.base = this.whereIAm();
    this.trail = [...(this.trail || []), this.whereIAm()].slice(-20);
    this.quest = quest;
    this.travel({ trip: true, wait: Promise.resolve(want) }, { keep: true });
  },
  // a cloud that stands somewhere right now: the i-th of the places where it does
  seek(kind, spots, i = 0, back = null) {
    const s = spots[i % spots.length];
    const quest = { kind, spots, i: i % spots.length, back };
    if (this.quest?.kind === kind) this.trail = (this.trail || []).slice(0, -1);        // (Back leaves the search, it doesn't walk through it)
    this.goTrip({ ...s, trip: true, find: kind, what: "" }, { quest });
  },

  // the next trips, and what their skies are made of, while this one is being looked at
  stockTrips() {
    if (!this.isOpen || this.leaving || this.trip?.on || !this.app.skies.on || document.hidden || navigator.connection?.saveData) return;
    if (this._warm !== this.landKey) { this._warm = this.landKey; this.app.renderer.tiles.climb(this.p.lat, this.p.lon, { warm: true }); }          // (what will be under you on the way up)
    this.app.skies.stock(2).forEach((q, i) => q.then((t) => { if (this.isOpen && !this.trip?.on) this.fetchAhead(t, i === 0); }, () => {}));
    // (what was dealt goes stale: dealt again while the Sky stays open)
    clearTimeout(this._stockT);
    // (only while somebody is there who might want one)
    const later = () => { this._stockT = setTimeout(() => { if (performance.now() - this.lastInteract < 120000 && !document.hidden && !document.body.classList.contains("sky-bare")) this.stockTrips(); else later(); }, 6 * 60000); };
    later();
  },
  fetchAhead(p, all = true) {
    if (p._had) return;
    p._had = true;
    for (const id of new Set(frameIds(this.planAt(Date.now() / 1000, p, { run: p.run }), +p.lat.toFixed(3), +p.lon.toFixed(3)))) this.loader.get(id, false).catch(() => {});
    if (!p.tz && !p.sea) forecastFor(this.app, p).catch(() => {});
    const lat = +p.lat.toFixed(3), lon = +p.lon.toFixed(3);
    if (this.app.catalog?.sky?.terrain !== false) fetchTerrain(lat, lon, this.r.lowPower ? 512 : 1024).catch(() => {});
    if (all && this.landLoader) this.landLoader.load(lat, lon, null, () => {}).catch(() => {});
    if (all) this.app.renderer.tiles.climb(lat, lon, { from: 9, warm: true });
  },

  // ---------------------------------------------------------------- the film
  flyOver(p, how) {
    const T = (this.trip = { on: true, t: 0, phase: "up", from: { ...this.p }, p: null, how, up: UP, wait: 0, rate: 1 });
    T.skip = () => { T.rate = 5; };
    this.hush(2);
    this.ui.classList.add("tripping");
    // (the globe is dressed while it still can't be seen)
    this.globeLook(true);
    this.app.renderer.tiles.climb(T.from.lat, T.from.lon);
    const dest = (q) => { if (this.trip === T) { T.p = q; this.setLine(T); } };
    if (p.wait) p.wait.then(dest, (err) => { if (this.trip === T) this.lostTrip(T, err); }); else dest(p);
    if (!T.p) T.asked = setTimeout(() => { if (this.trip === T && !T.p) this.caption("", p.say || "Looking for a sky worth seeing"); }, 350);
    // up through your own clouds, looking down; out of the slice there is no way up, the picture just turns into the globe
    if (this.visible && this.slice < 0.02) this.depart(UP + 0.3); else T.up = 0.05;
    this.kick();
  },
  // the same film for somebody who comes from the map: it begins over the globe (view.js enter)
  flyIn(p, how) {
    const cam = this.app.renderer.camera, T = (this.trip = { on: true, t: 0, phase: "globe", from: { lat: cam.lat, lon: cam.lon }, p: null, how, up: 0, wait: 0, rate: 1, g: 0, came: true });
    T.skip = () => { T.rate = 5; };
    this.pinDown(false);
    this.ui.classList.add("tripping");
    this.openGlobe(T, false);
    const dest = (q) => { if (this.trip === T) { T.p = q; this.setLine(T); this.beginAt(T); } };
    if (p.wait) p.wait.then(dest, (err) => { if (this.trip === T) this.lostTrip(T, err); }); else dest(p);
    this.kick();
  },
  setLine(T) { clearTimeout(T.asked); this.caption("", tease(T.p, Date.now() / 1000)); },
  caption(big, small, buttons = null) {
    this.titleCard.replaceChildren(...[big ? h("b", {}, big) : null, small ? h("span", { class: "num" }, small) : null, buttons ? h("div", { class: "btns" }, ...buttons) : null].filter(Boolean));
    this.titleCard.classList.toggle("on", !!(big || small));
  },
  pinDown(on, x = 0, y = 0) {
    if (!on) { this.pinEl?.remove(); this.pinEl = null; return; }
    if (!this.pinEl) { this.pinEl = h("div", { class: "sky-pin", "aria-hidden": "true" }, h("i", { html: PIN })); this.ui.append(this.pinEl); }
    this.pinEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  },

  // the globe takes the Sky's place: the same spot, the same scale, north up, and nothing on it but the Earth as it is
  openGlobe(T, match = true) {
    const app = this.app, R = app.renderer, cam = R.camera;
    T.open = true;
    clearTimeout(app._creepT);
    R.paused = false;
    cam.cancelAnimation();
    cam.close = true;
    if (match) { this.matchGlobe(T); R.plain = 1; }
    this.globeLook(true);
    if (match) { this.canvas.classList.add("swift"); this.canvas.classList.remove("in"); }
    R.poke();
  },
  // (while the one turns into the other they rise together)
  matchGlobe(T) { const cam = this.app.renderer.camera; cam.setCenter(T.from.lon, T.from.lat); cam.zoom = Math.min(13, zoomFrom(cam, T.from.lat, Math.max(4, this.altNow || 60))); cam.changed(); this.app.renderer.poke(); },
  globeLook(on) {
    const app = this.app, R = app.renderer;
    if (on) {
      if (this._map) return;
      this._map = { time: R.time, clouds: !!R.tex.clouds };
      // (the pictures the Sky's own land is made of: the same colors above and below, and already on their way)
      R.setBasemap("s2");
      R.camera.maxZoom = 13;
      R.setTime(new Date());
      app.loadLiveClouds();
    } else if (this._map) {
      const m = this._map;
      this._map = null;
      R.plain = 0; R.tilesHeld = false;
      app.applyBasemap(app.basemapId());
      if (!m.clouds && app.prefs.liveClouds === false) app.clearLiveClouds();
      R.setTime(m.time);
    }
  },

  // the new place, set up behind the globe while it turns
  beginAt(T) {
    const how = T.how, p = T.p;
    const at = how.at ?? (p.found ? p.at : null);        // (one that is still to come is visited at its hour)
    this.visit = how.run || p.run ? { run: how.run || p.run } : null;
    this.free = at ?? Date.now() / 1000;
    this.moment = at ? null : "now";
    this.view.mode = "ground"; this.slice = 0; this.view.zoom = this.view.pitchU = 0; this._modeShown = null;
    this.relief = 0; this.reliefAnim = null; this.vanish = null;
    this.departure = null;
    this.setPoint(p, true);
    this.arrive({ heading: how.heading ?? p.face ?? null, alt: how.alt ?? (p.alt || null) });
    const cam = this.app.renderer.camera, b = p, km = haversineKm(cam.lat, cam.lon, b.lat, b.lon), deg = km / 111.2;
    const size = Math.min(cam.w, cam.h), whole = Math.log2(0.40 * size * 2 * Math.PI / 512), both = Math.log2(0.62 * size / Math.max(3, deg) / DEG * 2 * Math.PI / 512);
    T.a = vec(cam.lat, cam.lon); T.b = vec(b.lat, b.lon);
    T.z0 = cam.zoom; T.far = clamp(Math.max(whole, both), cam.minZoom, 7.5);
    T.dur = 1.55 + Math.min(0.75, km / 9000);
    T.g = 0; T.dive = null;
  },

  // one step of the film; true while it runs
  stepTrip(dt) {
    const T = this.trip;
    if (!T?.on) return false;
    const d = Math.min(dt, 0.05) * T.rate, R = this.app.renderer, cam = R.camera;
    T.t += d;
    if (T.phase === "glide") return this.stepGlide(T, d);
    if (T.phase === "up") {
      if (T.t >= T.up && !T.open) this.openGlobe(T);
      if (T.open) this.matchGlobe(T);
      if (T.t < T.up + 0.3) return true;
      // (the globe is all there is to see now: the Sky moves house behind it)
      this.visible = false; this.departure = null;
      T.phase = "globe"; T.g = 0; T.z0 = cam.zoom;
      if (T.p) this.beginAt(T);
      return true;
    }
    if (T.phase !== "globe") return true;
    R.plain = Math.min(1, (R.plain || 0) + dt / 0.35);
    T.g += d;
    // (the pictures of where it began are at hand, the Sky's own land is made of them; what flies by after is let go)
    if (!T.told && T.open && T.g > 0.1) R.tilesHeld = true;
    if (T.p && T.g > 0.35 && !T.cone) { T.cone = true; R.tiles.climb(T.p.lat, T.p.lon, { from: 9 }); }
    if (!T.a) {
      // nobody has said where yet: back off, and turn slowly with the Earth
      const u = 1 - (1 - clamp(T.g / 1.4, 0, 1)) ** 2.4;
      cam.zoom = lerp(T.z0, clamp(Math.log2(0.40 * Math.min(cam.w, cam.h) * 2 * Math.PI / 512), cam.minZoom, 7), u);
      cam.setCenter(cam.lon + 7 * dt * u, cam.lat * Math.exp(-0.12 * dt * u));
      if (T.p) this.beginAt(T);
      R.poke();
      return true;
    }
    const u = glide(clamp(T.g / T.dur, 0, 1)), at = lonLat(along(T.a, T.b, u));
    // (backing off with the way it has from the climb, and coming to rest)
    let z = lerp(T.z0, T.far, 1 - (1 - clamp(T.g / (T.dur * 0.66), 0, 1)) ** 2.4);
    // the pin, just before the globe comes to rest, and with it where this is
    if (T.g > T.dur - 0.55 && !T.told) {
      T.told = true;
      R.tilesHeld = false;
      const p = T.p, tz = p.tz || zoneOf(p) || (p.sea ? seaZone(p.lon) : null), there = () => (tz || zoneOf(p) ? `${clock(new Date((this.free ?? Date.now() / 1000) * 1000), tz || zoneOf(p))} there` : "");
      this.caption(p.name || "This spot", [p.country, there()].filter(Boolean).join(" · "));
    }
    const ready = this.display.A && this.groundHere();
    if (T.g >= T.dur - 0.1 && !T.dive) {
      if (ready || T.anyway) { T.dive = { t: 0, z }; this._openedAt = performance.now(); }
      else {
        T.wait += dt;
        at.lon += 3 * smooth(0, 1.5, T.wait) * Math.sin(T.wait * 0.5);           // (it rocks gently over the pin meanwhile)
        if (T.wait > PATIENCE && !T.asking) {
          T.asking = true;
          this.caption(T.p.name || "", "This sky is taking its time.", [h("button", { class: "btn", onclick: () => { T.anyway = true; } }, "Go anyway"), h("button", { class: "btn", onclick: () => { if (!this.tripBack()) T.anyway = true; } }, "Back")]);
        }
      }
    }
    if (T.dive) {
      T.dive.t = Math.min(1, T.dive.t + d / DIVE);
      z = lerp(T.dive.z, zoomFrom(cam, T.p.lat, 72), glide(T.dive.t));
      if (T.dive.t > 0.72 && T.phase === "globe" && this.r.ready) { T.landing = true; }          // (from here on the Sky may show itself: view.js reveal)
      if (T.dive.t >= 1) { T.creep = (T.creep || 0) + dt; z = lerp(z, zoomFrom(cam, T.p.lat, 52), 1 - Math.exp(-T.creep / 5)); }
    }
    cam.setCenter(at.lon, at.lat);
    cam.zoom = Math.max(0.5, Math.min(cam.maxZoom, z));
    cam.changed();
    if (T.told) { const q = cam.project(T.p.lon, T.p.lat); this.pinDown(!(T.dive?.t > 0.6) && q.vis > 0, q.x, q.y); }
    R.poke();
    return true;
  },
  // the Sky has shown itself (view.js show): the rest is the fall through their clouds
  tripShown() {
    const T = this.trip;
    if (!T?.on) return;
    T.phase = "fall";
    this.pinDown(false);
    if (this.arrival && T.rate > 1) this.arrival.rate = 2.5;
    setTimeout(() => { if (this.trip === T) this.caption("", ""); }, 900);
    setTimeout(() => this.canvas.classList.remove("swift"), 600);
  },
  // down: say why here, and what next (view.js onLanded)
  tripLanded() {
    const T = this.trip;
    if (!T?.on) return;
    T.on = false;
    this.ui.classList.remove("tripping");
    this.caption("", "");
    this.pinDown(false);
    this.globeLook(false);
    this.arrivedByTrip = !!(T.p.trip && (this.trail?.length || T.came));
    this.dieBtn.querySelector(".lb").textContent = this.arrivedByTrip ? "Another" : "Surprise me";
    if (this.arrivedByTrip && T.p.trip && !this.quest) { this.dieBtn.classList.add("pulse"); setTimeout(() => this.dieBtn?.classList.remove("pulse"), 2000); }
    this.renderWhy(true);
    if (this.quest?.spots) this.showFound();
    else if (T.p.what === "aurora") setTimeout(() => { if (this.isOpen && !this.trip?.on && !this.card) this.showAurora(); }, 1400);
  },
  // stopped half way, for another film or because the Sky closes
  cutFilm() {
    const T = this.trip;
    if (!T?.on) return;
    T.on = false;
    this.ui?.classList.remove("tripping");
    this.caption("", "");
    this.pinDown(false);
    this.offset = null;
    this.uncover();
    if (T.phase !== "fall") this.visible = false;
  },
  lostTrip(T, err) {
    // no sky to show: down again where you were
    T.on = false;
    this.trail?.pop();
    this.caption("", "");
    if (T.came) { this.exit(); this.app.notFound?.(err); return; }
    this.say(err?.message || "Couldn't find a sky to show.", 6000);
    const b = T.from;
    this.trip = { on: true, t: 0, phase: "globe", from: b, p: b, how: { back: true, run: this.visit?.run }, up: 0, wait: 0, rate: 1, g: 0, skip() {} };
    if (!T.open) { this.trip.phase = "up"; this.trip.up = 0.05; } else this.beginAt(this.trip);
  },

  // ---------------------------------------------------------------- why here
  // (somewhere that nobody was taken to has no reason to give, only perhaps a way back)
  renderWhyIfStale() { if (!this.arrivedByTrip) this.renderWhy(); this.dieBtn.querySelector(".lb").textContent = this.arrivedByTrip ? "Another" : "Surprise me"; },
  renderWhy(fresh = false) {
    if (!this.placeEl) return;
    const p = this.p, q = this.quest, b = this.arrivedByTrip || this.trail?.length ? this.base : null, kids = [];
    if (this.arrivedByTrip && (p.trip || q)) {
      if (q?.spots) kids.push(h("p", {}, `${cloudName(q.kind, "Mammatus")} ${Math.abs((this.free ?? 0) - Date.now() / 1000) < 5400 ? "here right now" : "here at this hour"}. ${q.spots.length > 1 ? `One of ${q.spots.length} places that show it well.` : "The only place on Earth that shows it well just now."}`));
      else kids.push(h("p", {}, whyHere(p, this.free ?? Date.now() / 1000, this.cur?.head)));
    }
    const btns = [];
    if (q?.spots?.length > 1) btns.push(h("button", { class: "btn sm primary", onclick: () => this.seek(q.kind, q.spots, q.i + 1, q.back) }, `Next one · ${q.i + 1} of ${q.spots.length}`));
    if (q?.back) btns.push(h("button", { class: "btn sm", onclick: () => { const f = q.back; f(); } }, "Back to the lesson"));
    if (b?.p) btns.push(h("button", { class: "btn sm", onclick: () => this.goHome() }, `Back to ${b.p.name || "where you were"}`));
    if (btns.length) kids.push(h("div", { class: "btns" }, ...btns));
    this.whyEl.replaceChildren(...kids);
    clearTimeout(this._foldT);
    this.placeEl.classList.toggle("told", fresh && !!kids.length);
    if (fresh && kids.length) this._foldT = setTimeout(() => this.placeEl?.classList.remove("told"), 9000);
    this.placeEl.classList.toggle("away", !!b?.p);        // (the way back stays)
  },
  // the cloud somebody asked for: faced, ringed and named
  showFound() {
    const q = this.quest;
    setTimeout(() => {
      if (!this.isOpen || this.quest !== q || this.trip?.on || !this.cur) return;
      const L = this.cur.head.layers.find((l) => l.genus === q.kind && !l.anvil), out = this.standsOut(true);
      // (you are taken to within sight of a storm, not under it: it is no layer overhead)
      const far = q.kind === "mammatus" ? out.mam || out.storm : q.kind === "Cb" && !L ? out.storm : null, up = this.altNow || 0;
      const high = far && (far === out.mam ? far.base / 1000 : far.top / 1000 * 0.5) - up;
      const spot = L ? this.spotOf(L) : far ? this.onScreen(far.az, Math.atan2(high, Math.max(far.d, 5)) / DEG) : null;
      if (spot) { this.markEl?.remove(); this.markEl = h("div", { class: "sky-mark found", style: { left: `${spot[0]}px`, top: `${spot[1]}px` } }); this.ui.append(this.markEl); }
      const turn = this.turn;
      if (q.kind === "mammatus" && out.mam) this.showMammatus(); else if (far) this.showStorm(far); else if (L) this.showLayer(L); else return;
      if (q.kind !== "mammatus") this.turn = turn;       // (the trip has faced it already; to pouches overhead one looks up)
      const m = this.markEl;
      setTimeout(() => m?.remove(), 2600);
    }, 500);
  },
  // where on the screen a direction is: [x, y], or null when it is out of the picture
  onScreen(az, el) {
    const cam = this.lastCam, v = A.dirOf(az, el), P = cam.vp, [x, y, z] = [0, 1, 2].map((k) => cam.pos[k] + v[k] * 500), w = P[3] * x + P[7] * y + P[11] * z + P[15];
    const sx = ((P[0] * x + P[4] * y + P[8] * z + P[12]) / w * 0.5 + 0.5) * window.innerWidth, sy = (0.5 - (P[1] * x + P[5] * y + P[9] * z + P[13]) / w * 0.5) * window.innerHeight;
    return w > 0 && sx > 30 && sx < window.innerWidth - 30 && sy > 60 && sy < window.innerHeight - 120 ? [sx, sy] : null;
  },
  // where on the screen a layer is best seen: [x, y]
  spotOf(L) {
    const W = window.innerWidth, H = window.innerHeight, f = this.freeArea(), cam = this.lastCam, zo = this.zOff() * 1000;
    let best = null, bs = 0;
    for (let j = 0; j < 5; j++) for (let i = 0; i < 7; i++) {
      const x = lerp(0.14, 0.8, i / 6), y = lerp(f.top + 0.05, f.top + (f.bottom - f.top) * 0.62, j / 4), pk = this.r.pick(x, y);
      if (!pk || pk.land || pk.T > 0.75 || !(pk.cloud < 300)) continue;
      const rd = this.rayAt(x * W, y * H), z = (cam.pos[2] + rd[2] * pk.cloud) * 1000 - zo;
      if (z < L.base - 250 || z > L.top + 250) continue;
      const s = (1 - pk.T) * (1 - 0.6 * Math.abs(x - 0.45) - 0.3 * Math.abs(j - 2) / 2);
      if (s > bs) { bs = s; best = [x * W, y * H]; }
    }
    return best;
  },

  // ---------------------------------------------------------------- near by, and with motion turned off
  // the picture as it is, held over the canvas while the world behind it is changed
  cover() {
    this.uncover();
    const c = h("canvas", { class: "sky-cover", "aria-hidden": "true" });
    c.width = this.r.W; c.height = this.r.H;
    this.draw(performance.now(), { moving: true, dataChanged: false, flashes: [], bolts: [] });
    c.getContext("2d").drawImage(this.r.canvas, 0, 0);
    document.body.insertBefore(c, document.getElementById("ui"));
    this.coverEl = c;
  },
  uncover(ms = 0) {
    const c = this.coverEl;
    this.coverEl = null;
    if (!c) return;
    if (!ms) { c.remove(); return; }
    c.style.transitionDuration = `${ms}ms`;
    requestAnimationFrame(() => { c.style.opacity = "0"; });
    setTimeout(() => c.remove(), ms + 60);
  },
  moveHouse(p, how) {
    const at = how.at ?? (p.found ? p.at : null);
    this.visit = how.run || p.run ? { run: how.run || p.run } : null;
    this.free = at ?? Date.now() / 1000;
    this.moment = at ? null : "now";
    this.setPoint(p, true);
  },
  hop(p, how) {
    const go = (q) => {
      this.cover();
      this.moveHouse(q, how);
      const T = (this.trip = { on: true, phase: "hop", p: q, how, t: 0, rate: 1, skip() {} }), t0 = performance.now();
      const wait = () => {
        if (this.trip !== T || !T.on) return;
        if (!(this.display.A && this.groundHere()) && performance.now() - t0 < 9000) { setTimeout(wait, 80); return; }
        this.arrive({ heading: how.heading ?? q.face ?? null, alt: how.alt ?? (q.alt || null) });
        this.dirty = true; this.kick();
        setTimeout(() => { this.uncover(250); this.tripLanded(); this.hush(0); }, 120);
      };
      wait();
    };
    if (p.wait) p.wait.then(go, (err) => { this.trail?.pop(); this.say(err?.message || "Couldn't find a sky to show."); }); else go(p);
  },
  // Low over the country to a place near by: off toward it, the world changed around you on the way, and down there.
  glideOver(p, how) {
    const d = haversineKm(this.p.lat, this.p.lon, p.lat, p.lon), az = bearing(this.p.lat, this.p.lon, p.lat, p.lon) * DEG;
    const T = (this.trip = { on: true, phase: "glide", p, how, t: 0, rate: 1, wait: 0, d, dir: [Math.sin(az), Math.cos(az)], reach: Math.min(d / 2, 32), from: { ...this.p }, half: 0, u: 0 });
    T.skip = () => { T.rate = 4; };
    this.hush(2);
    this.ui.classList.add("tripping");
    if (this.slice > 0) { this.view.mode = "ground"; this.slice = 0; this.syncMode(); }
    this.arrival = this.altFilm = this.departure = null;
    // over whatever stands in the way
    const peak = (sign) => { let top = -9; for (let k = 0; k <= 30; k++) { const s = sign * T.reach * k / 30; top = Math.max(top, this.groundAt(T.dir[0] * s, T.dir[1] * s)); } return top; };
    T.peak = peak; T.z0 = this.groundAt(0, 0) + 0.022 + (this.altNow || 0);
    T.high = Math.max(T.z0, peak(1) + 0.25 + 0.03 * T.reach);
    this.turnTo(az / DEG, -7, 74, 1300);
    // what the new place needs, before the change
    const q = { ...p, lat: +p.lat.toFixed(3), lon: +p.lon.toFixed(3) };
    T.need = Promise.allSettled([
      ...new Set(frameIds(this.planAt(how.at ?? Date.now() / 1000, q, null), q.lat, q.lon))].map((id) => this.loader.get(id)).concat([
      this.app.catalog?.sky?.terrain === false ? null : fetchTerrain(q.lat, q.lon, this.r.lowPower ? 512 : 1024),
      this.landLoader ? this.landLoader.load(q.lat, q.lon, null, () => {}) : null])).then(() => { T.have = true; });
    this.kick();
  },
  stepGlide(T, d) {
    if (T.half === 0) {
      // the first half: gathering way, and slower and slower while the new country isn't in
      T.u = Math.min(1, T.u + d / 1.5);
      const u = T.have || T.u < 0.7 ? T.u : 0.7;
      T.s = T.s == null ? 0 : lerp(T.s, u * u * (1.5 - 0.5 * u), 1 - Math.exp(-d / 0.18));
      this.offset = [T.dir[0] * T.reach * T.s, T.dir[1] * T.reach * T.s, lerp(T.z0, T.high, smooth(0, 0.7, T.u))];
      this.dirty = true;
      T.wait += d;
      if ((T.have && T.s > 0.93) || T.wait > 14) {
        T.half = 1; T.u = 0;
        this.cover();
        const look = this.view.look, alt = T.how.alt ?? null;
        this.moveHouse(T.p, T.how);
        this.relief = 1;
        T.end = { alt, look };
        this.offset = [-T.dir[0] * T.reach, -T.dir[1] * T.reach, T.high];
        this.headingSet = true;
      }
      return true;
    }
    const here = this.display.A && this.groundHere() && !this.reliefAnim;
    if (!T.shown) {
      T.wait2 = (T.wait2 || 0) + d;
      if (!here && T.wait2 < 6) return true;
      T.shown = true;
      T.alt = T.end.alt ?? this.defaultHeight();
      T.z1 = this.groundAt(0, 0) + 0.022 + T.alt;
      T.high2 = Math.max(T.z1, T.peak(-1) + 0.25 + 0.03 * T.reach);
      this.alt = this.altNow = T.alt;
      this.appear = { v: 1, t0: null };
      this.offset = [-T.dir[0] * T.reach, -T.dir[1] * T.reach, T.high2];
      const hd = T.how.heading ?? this.defaultHeading();
      T.turn = { h0: this.view.heading, dh: wrapDeg(hd - this.view.heading), l0: this.view.look, l1: T.alt > 0.05 ? -5 : this.lookFor(74, hd) };
      this.dirty = true;
      this.uncover(380);
    }
    T.u = Math.min(1, T.u + d / 2.0);
    const e = 1 - Math.pow(1 - T.u, 3), g = glide(clamp((T.u - 0.25) / 0.75, 0, 1));
    this.offset = [-T.dir[0] * T.reach * (1 - e), -T.dir[1] * T.reach * (1 - e), lerp(T.high2, T.z1, smooth(0.25, 1, T.u))];
    this.view.heading = T.turn.h0 + T.turn.dh * g;
    this.view.look = lerp(T.turn.l0, T.turn.l1, g);
    this.dirty = true;
    if (T.u >= 1) { this.offset = null; this.tripLanded(); this.onLanded(); }
    return true;
  },
};
