// The Sky view's camera: one place, one eye. You stand at the treetops or hang under your balloon and look round;
// the side view is the same eye drawn back a long way with a long lens. Everything that moves it by itself is a short
// film that a finger can take over at any moment, and none of them forgets where you were: height, heading and lens
// come back as they were. (Methods of SkyView, which mixes them in.)
import { clamp, reducedMotion } from "../util.js";
import { M4, norm, cross } from "./render.js";
import { EARTH_R } from "./terrain.js";
import * as A from "./astro.js";
import { OVERHEAD } from "./lazy.js";

export const DEG = Math.PI / 180;
export const EYE = 0.022;          // km: "from the ground" is from just above the treetops
export const ALT_MAX = 13;         // km: as high as you can fly
const SLOWEST = 0.05;              // s: no picture moves a film on by more than this. A slow device gets a slower film, never a cut

export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrapDeg = (a) => ((a % 360) + 540) % 360 - 180;
// starts and ends without speed and without a jerk
export const glide = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
// Up for a camera looking along `fwd` at heading `hd` (radians): square to the view and turning smoothly
// with it through the zenith and the nadir, where world up and the view direction meet.
const camUp = (fwd, hd) => cross([Math.cos(hd), -Math.sin(hd), 0], fwd);
// heights go by in even steps of their logarithm: the same time from the treetops to a mile as from a mile to thirty
const HL = 0.05, logH = (z) => Math.log(Math.max(z, 0) + HL), unlogH = (l) => Math.max(0, Math.exp(l) - HL);

export const Cam = {
  // ---------------------------------------------------------------- the part of the screen that is free
  // top and bottom of what the header and the dock leave, as shares of the height
  freeArea() {
    const H = this.r.H / this.r.dpr;
    if (!this.dockEl || document.body.classList.contains("sky-bare")) return { top: 0.02, bottom: 0.98 };
    const head = this.placeEl?.getBoundingClientRect(), dock = this.dockEl.getBoundingClientRect();
    return { top: clamp(((head?.top ?? 8) + Math.min(56, head?.height || 52) + 8) / H, 0, 0.4), bottom: clamp((dock.top - 6) / H, 0.5, 1) };
  },
  // how high to look, so that the horizon stands at 30 % of the free height (or lower, for a skyline to fit in)
  lookFor(fov, heading = null) {
    const f = this.freeArea(), t = Math.tan(fov / 2 * DEG);
    const at = (y) => Math.atan((2 * y - 1) * t) / DEG;              // the look that puts the horizon at y (0 top .. 1 bottom)
    let look = at(lerp(f.top, f.bottom, 0.70));
    if (heading != null) {
      // (the top of the mountains under the header, as long as some ground still shows)
      const half = Math.min(Math.atan(t * this.r.W / this.r.H) / DEG * 0.8, 40), step = Math.max(2, half / 9);
      let top = 0;
      for (let a = -half; a <= half; a += step) top = Math.max(top, this.skyline(heading + a));
      const roof = look + Math.atan((1 - 2 * (f.top + 0.03)) * t) / DEG;          // (as high as the picture reaches under the header)
      if (top + 2 > roof) look = Math.min(look + top + 2 - roof, at(lerp(f.top, f.bottom, 0.86)));
    }
    return clamp(look, -6, 50);
  },
  // how high the land stands in a direction, seen from here, or from `up` km above the ground (degrees)
  skyline(az, up = null) {
    const a = az * DEG, dx = Math.sin(a), dy = Math.cos(a), z = up == null && this.camZ != null ? this.camZ : this.groundAt(0, 0) + EYE + (up || 0);
    let top = -4;
    for (let d = 0.12; d < 70; d *= 1.22) top = Math.max(top, Math.atan((this.groundAt(dx * d, dy * d) - z) / d) / DEG);
    return top;
  },
  // how far up to go to see over the hills to something that stands `el` degrees high; where one is, if that will do
  heightToSee(az, el) {
    const at = this.alt || 0;
    return [at, 0.15, 0.3, 0.6, 1, 1.5, 2.2, 3.2, 4.5].find((z) => z >= at && this.skyline(az, z) < el - 0.8) ?? at;
  },

  // Which way to look: a low sun a third of the way in from the edge, a storm, the tallest mountains, water with land
  // behind it; and never into a hillside. (A listed viewpoint knows its own.)
  defaultHeading() {
    if (this.p?.face != null) return this.p.face;
    const t = new Date(this.t * 1000), { lat, lon } = this.p, sun = A.sun(t, lat, lon), moon = A.moon(t, lat, lon);
    const aspect = this.r.W / this.r.H, half = Math.atan(Math.tan(37 * DEG) * aspect) / DEG, third = Math.min(half / 3, 16);
    const low = sun.el > -7 && sun.el < 15, dark = sun.el <= -7, sea = (this.dem?.sea ?? -99) + 0.0008;
    const cells = (this.cur?.head.cells || []).map((c) => ({ az: Math.atan2(c.x, c.y) / DEG, d: Math.hypot(c.x, c.y) })).filter((c) => c.d > 6 && c.d < 55);
    let best = 0, top = -1e9;
    for (let k = 0; k < 24; k++) {
      const h = k * 15, sky = [-20, -10, 0, 10, 20].map((o) => this.skyline(h + o)), mean = sky.reduce((a, b) => a + b) / 5;
      let s = clamp((Math.max(...sky) - 1.5) / 12, 0, 1) * 0.75 - 1.4 * smooth(16, 32, mean);
      if (low) for (const side of [-1, 1]) s += 1.0 * Math.exp(-((wrapDeg(sun.az - h - side * third) / 13) ** 2));
      else if (!dark) s += 0.42 * Math.exp(-(((Math.abs(wrapDeg(sun.az - h)) - 105) / 38) ** 2));
      else if (moon.el > 2 && moon.el < 34) s += 0.5 * Math.exp(-((wrapDeg(moon.az - h) / 22) ** 2));
      for (const c of cells) s += 0.95 * Math.exp(-((wrapDeg(c.az - h) / 16) ** 2));
      if (this.dem?.real && this.relief > 0.5) {
        // water in the middle distance
        const a = h * DEG;
        let wet = 0;
        for (const d of [0.8, 1.6, 3, 6, 11]) if (this.dem.heightAt(Math.sin(a) * d, Math.cos(a) * d) < sea) wet++;
        s += 0.13 * wet;
      }
      if (s > top) { top = s; best = h; }
    }
    if (low) { const side = [-1, 1].sort((a, b) => Math.abs(wrapDeg(sun.az - a * third - best)) - Math.abs(wrapDeg(sun.az - b * third - best)))[0], want = sun.az - side * third; if (Math.abs(wrapDeg(want - best)) < 15) best = want; }
    else if (!dark && !cells.length && top < 0.55) best = sun.az + 105;
    return ((best % 360) + 360) % 360;
  },
  // how high to arrive: the treetops, unless fog or a low deck lies close overhead with clear air above it
  defaultHeight() {
    const L = (this.cur?.head.layers || []).filter((l) => l.cover > 0.8), zo = this.zOff() * 1000;
    const low = L.find((l) => l.base + zo < 250 && l.top + zo < 950), above = L.some((l) => l !== low && l.base > (low?.top ?? 0) && l.base < 9000);
    return low && !above ? (low.top + zo) / 1000 + 0.15 : 0;
  },

  // ---------------------------------------------------------------- films
  filmStep(dt) { return Math.min(dt, SLOWEST); },
  // is something moving the camera by itself?
  get filming() { return !!(this.arrival || this.departure || this.altFilm || this.turn || this.slicing); },
  get slicing() { return this.slice > 0 && this.slice < 1; },
  // one step of whatever is under way; true while anything is
  stepFilms(dt) {
    const d = this.filmStep(dt);
    const a = this.stepArrival(d), b = this.stepTurn(d), c = this.stepAlt(d, dt), e = this.stepSlice(d);
    return a || b || c || e;
  },

  // The way in from the map: straight down on the same spot, at the map's own scale and north up, then down through the
  // clouds to the treetops while the gaze lifts to the horizon. What is not in yet is waited for up here, three seconds
  // at most. heading, alt: where to end up (null: the best side, the best height); high: from how far up.
  arrive({ heading = null, alt = null, high = OVERHEAD.km } = {}) {
    this.altFilm = this.turn = this.departure = null;
    this.view.mode = "ground"; this.slice = 0;
    this.alt = alt ?? 0;
    if (reducedMotion()) {
      this.arrival = null; this.altNow = this.alt;
      this.view.fov = this.p?.fov ?? 74; this.view.heading = heading ?? this.defaultHeading(); this.view.look = this.alt > 0.05 ? -5 : this.lookFor(this.view.fov, this.view.heading);
      this.headingSet = heading != null || !!this.cur;
      this.syncMode?.();
      this._quiet = performance.now();       // (view.js frame: onLanded as soon as there is something to see)
      this.kick();
      return;
    }
    this.arrival = { t: 0, wait: 0, heading, alt, high, gaze: true };
    this.altNow = high;
    this.view.look = -90; this.view.heading = 0; this.view.fov = OVERHEAD.fov;
    this.kick();
  },
  stepArrival(d) {
    const a = this.arrival;
    if (this.departure) return this.stepDeparture(d);
    if (!a) return false;
    d *= a.rate || 1;
    a.wait += d;
    const ready = this.display.A && this.groundHere() && !this.reliefAnim && (this.land || this.r.land.in.reduce((n, x) => n + x, 0) >= 3);
    const hang = 0.16;                 // (as far as it goes before everything is here: a slow drift downward)
    a.t += !ready && a.wait < 3.2 && a.t >= hang ? 0.02 * d : d / 2.0;
    const u = glide(a.t), g = glide(clamp((a.t - 0.22) / 0.78, 0, 1));
    if (a.to == null && (a.t > 0.2 || ready)) {
      // where it ends: found once what is there to look at is known, and settled before the gaze begins to move
      const alt = a.alt ?? this.defaultHeight(), fov = this.p?.fov ?? 74;
      a.to = { alt, heading: a.heading ?? (this.cur ? this.defaultHeading() : 0), fov };
      a.to.look = alt > 0.05 ? -5 : this.lookFor(fov, a.to.heading);
      this.alt = alt; this.headingSet = !!this.cur;
      this.syncMode?.();
    }
    this.altNow = unlogH(lerp(logH(a.high), logH(a.to?.alt ?? 0), u));
    if (a.to && a.gaze) {
      this.view.look = lerp(-90, a.to.look, g);
      this.view.heading = wrapDeg(a.to.heading) * g;
      this.view.fov = lerp(OVERHEAD.fov, a.to.fov, g);
    }
    if (a.t >= 1) {
      this.arrival = null;
      this.altNow = this.alt = a.to?.alt ?? 0;
      this.syncMode?.();
      this.onLanded?.();
    }
    return true;
  },
  // ... and out again
  depart(dur = 1.2) {
    this.arrival = this.altFilm = this.turn = null;
    this.departure = reducedMotion() ? null : { t: 0, dur, from: logH(this.altNow || 0), look: this.view.look, heading: wrapDeg(this.view.heading), fov: this.view.fov };
    this.kick();
  },
  stepDeparture(d) {
    const a = this.departure;
    a.t = Math.min(1, a.t + d / a.dur);
    const u = a.t * a.t * (2 - a.t), g = glide(a.t);           // (already on its way up when the map takes over)
    this.altNow = unlogH(lerp(a.from, logH(OVERHEAD.km), u));
    this.view.look = lerp(a.look, -90, g);
    this.view.heading = a.heading * (1 - g);
    this.view.fov = lerp(a.fov, OVERHEAD.fov, g);
    return true;
  },

  // ---------------------------------------------------------------- up and down
  // go to a height over the ground (km), the way a balloon does; `quick`: under a finger, at once
  flyTo(z, { quick = false, look = null } = {}) {
    z = clamp(z, 0, ALT_MAX);
    this.arrival = null;
    this.leaveCloser();
    this.alt = z;
    const from = this.altNow || 0, far = Math.abs(logH(z) - logH(from));
    this.altFilm = quick || reducedMotion() ? null : { t: 0, dur: clamp((z > from ? 0.75 : 0.6) * far, 0.7, z > from ? 3.4 : 2.3), from: logH(from), to: logH(z) };
    if (reducedMotion()) { this.altNow = z; this.sayAir(); }
    if (look != null) this.turnTo(null, look, null, this.altFilm ? this.altFilm.dur * 1000 : 900);
    else if (z === 0 && this.view.look < 4) this.turnTo(null, this.lookFor(this.view.fov), null, this.altFilm ? this.altFilm.dur * 1000 : 1200);
    this.lastInteract = performance.now();
    if (z > 0.3 && !this.prefs.skyFlown) { this.prefs.skyFlown = true; this.app.savePref("skyFlown", true); this.altEl?.classList.remove("hint"); }      // (no more hints about the balloon)
    this.syncMode();
    this.placeKnob();
    this.dirty = true;
    this.kick();
  },
  // the same while something else has the say about where to look
  glideTo(z, dur = 1.7) {
    this.alt = z;
    this.altFilm = reducedMotion() ? null : { t: 0, dur, from: logH(this.altNow || 0), to: logH(z) };
    if (reducedMotion()) { this.altNow = z; this.sayAir(); }
    this.syncMode();
    this.placeKnob();
    this.kick();
  },
  stepAlt(d, dt) {
    if (this.arrival || this.departure) return false;
    const a = this.altFilm, was = this.altNow || 0;
    if (a) {
      a.t = Math.min(1, a.t + d / a.dur);
      this.altNow = unlogH(lerp(a.from, a.to, glide(a.t)));
      if (a.t >= 1) { this.altNow = this.alt; this.altFilm = null; }
    } else if ((this.alt || 0) !== was) {
      this.altNow = lerp(was, this.alt || 0, 1 - Math.exp(-dt / 0.12));
      if (Math.abs(this.altNow - (this.alt || 0)) < 0.0015) this.altNow = this.alt || 0;
    }
    if (this.altNow === was) return false;
    this.sayAir();
    // (looking down is for up there: near the ground the view comes back up to the horizon)
    const lo = -10 - 70 * clamp((this.altNow - 0.05) / 0.55, 0, 1);
    if (this.view.look < lo) this.view.look = lo;
    this.syncMode();
    return true;
  },

  // what is said about the sky goes along with the eye: over this cloud, inside that one
  sayAir() {
    const m = (this.altNow || 0) * 1000, air = (this.cur?.head.layers || []).reduce((s, l) => s + (m >= l.top ? 2 : m >= l.base ? 1 : 0), m > 250 ? "u" : "g");
    if (air !== this._air) { this._air = air; this.renderTitle(); }
  },

  // swing the view round (degrees; null leaves that one alone)
  turnTo(heading, look, fov, dur = 1100) {
    const v = this.view;
    this.fling = null;
    if (this.view.mode === "side" && heading != null) { v.sideHeading = heading; heading = null; }
    this.turn = { t: 0, dur: reducedMotion() ? 0.001 : dur / 1000, h0: v.heading, dh: heading == null ? 0 : wrapDeg(heading - v.heading), l0: v.look, l1: look ?? v.look, f0: v.fov, f1: fov ?? v.fov };
    if (this.arrival) this.arrival.gaze = false;
    this.kick();
  },
  stepTurn(d) {
    const a = this.turn;
    if (!a) return false;
    a.t = Math.min(1, a.t + d / a.dur);
    const e = glide(a.t);
    this.view.heading = a.h0 + a.dh * e;
    this.view.look = lerp(a.l0, a.l1, e);
    // (a lens opens and closes in even steps of its logarithm)
    this.view.fov = Math.exp(lerp(Math.log(a.f0), Math.log(a.f1), e));
    if (a.t >= 1) this.turn = null;
    return true;
  },
  // put the camera somewhere at once, whatever film was under way over
  pose({ heading = null, look = null, fov = null, alt = null, mode = "ground", zoom = 0, pitch = 0 } = {}) {
    const v = this.view;
    this.arrival = this.departure = this.altFilm = this.turn = this.fling = null;
    if (alt != null) { this.alt = this.altNow = clamp(alt, 0, ALT_MAX); this.sayAir(); }
    if (heading != null) { v.heading = v.sideHeading = heading; this.headingSet = true; }
    if (fov != null) v.fov = fov;
    v.look = look ?? ((this.alt || 0) > 0.05 ? -5 : this.lookFor(v.fov, v.heading));
    v.mode = mode; v.zoom = zoom; v.pitchU = pitch;
    this.slice = mode === "side" ? 1 : 0;
    this.sideTop = null;
    this.syncMode();
    this.dirty = true;
    this.kick();
  },
  // a finger takes over
  takeOver() {
    this.turn = null;
    if (this.arrival) { if (this.arrival.to) this.arrival.gaze = false; }
  },

  // ---------------------------------------------------------------- the side view
  // mode "side" or "ground": the eye draws back along its line of sight while the lens narrows, so the clouds before you
  // keep their size and flatten into a drawing of themselves; or it comes back in to exactly where it was
  setMode(mode) {
    if (mode === this.view.mode) return;
    if (this.closer) { this.view.fov = this.closer.from.fov; this.view.look = this.closer.from.look; this.closer = this._scopeHome = null; this.renderPill(); }
    this.view.mode = mode;
    if (mode === "side") { if (!this.slicing) { this.view.sideHeading = this.view.heading; this.view.zoom = 0; this.view.pitchU = 0; } }
    this.arrival = this.turn = null; this.fling = null;
    if (reducedMotion()) this.slice = mode === "side" ? 1 : 0;
    this.closeCard();
    this.syncMode();
    this.kick();
  },
  stepSlice(d) {
    const want = this.view.mode === "side" ? 1 : 0;
    this.slice ??= want;
    if (this.slice === want) return false;
    this.slice = want ? Math.min(1, this.slice + d / 2.3) : Math.max(0, this.slice - d / 1.8);
    return true;
  },

  // How high the side view reaches: to a little over the tallest cloud anywhere in it, so a sky of low cumulus
  // fills the frame as well as a thunderstorm does (52,000 ft at most). It glides when the weather changes.
  stepSideTop(now) {
    const f = this.cur;
    let want = this.sideTop ?? 16.25;
    if (f?.bands) { const top = Math.max(2.4, (this.altNow || 0) * 0.9, ...f.bands.map((b) => b[1])); want = clamp(top * 1.22 + 1.1, 5.6, 16.25); }
    const dt = Math.min(0.1, (now - (this._topAt || now)) / 1000);
    this._topAt = now;
    if (this.sideTop == null || reducedMotion() || !(this.slice > 0)) this.sideTop = want;
    else if (Math.abs(want - this.sideTop) > 0.01) { this.sideTop = lerp(this.sideTop, want, 1 - Math.exp(-dt / 0.45)); this.dirty = true; }
  },

  // Side view framing. At true scale the ground sits just above the dock and the top of the weather just
  // under the header: the whole screen spans a little more than that, centred so those two land there.
  sideParams(k) {
    const W = this.r.W / this.r.dpr, Hh = this.r.H / this.r.dpr;
    const aspect = W / Hh, f = this.freeArea();
    const top = f.top + 0.01, bot = 1 - f.bottom + 0.035;
    const z0 = -0.12, z1 = this.sideTop ?? 16.25;
    const Hfull = (z1 - z0) / Math.max(0.3, 1 - top - bot);
    const W0 = Hfull * aspect;
    const Wt = W0 * Math.pow(Math.max(100 / W0, 1.0), k);
    const Hp = Wt / aspect;
    // far back with a long lens at true scale (nearly orthographic, so heights read true across the slab),
    // closer with a wide lens when pulled out
    const D1 = (100 / aspect) / 2 / Math.tan(23 * DEG);
    const D = Math.exp(lerp(Math.log(180), Math.log(Math.max(D1, 30)), smooth(0, 1, k)));
    const fov = 2 * Math.atan(Hp / 2 / D);
    const pitch = clamp(this.view.pitchU + lerp(0, 26, smooth(0.12, 1, k)), -3, 70) * DEG;
    const zMid = z0 + Hfull * (0.5 - bot);
    const zT = lerp(zMid, 1.6, smooth(0, 1, k));
    // lens shift: the camera sits about a kilometre up (the horizon near the bottom) and the frame slides up
    const s = lerp(clamp((zMid - 1.0) / (Hfull / 2), 0, 0.97), 0, smooth(0, 0.55, k));
    return { heading: (this.view.sideHeading ?? this.view.heading) * DEG, pitch, D, fov, zT, s, Hp, aspect };
  },

  sideCamera(q, aspect, cut) {
    const { heading: hd, pitch } = q;
    const fwd = [Math.sin(hd) * Math.cos(pitch), Math.cos(hd) * Math.cos(pitch), -Math.sin(pitch)];
    const over = smooth(60 * DEG, 88 * DEG, pitch), hint = norm([Math.sin(hd) * over, Math.cos(hd) * over, lerp(1, 0.02, over)]);
    const right = norm(cross(fwd, hint)), up = cross(right, fwd);
    const half = Math.tan(q.fov / 2) * q.D;
    let s = q.s;
    const pos = [-up[0] * s * half - fwd[0] * q.D, -up[1] * s * half - fwd[1] * q.D, q.zT - up[2] * s * half - fwd[2] * q.D];
    // never under the ground: lift the camera and shift the lens back so the point stays framed. (Not when
    // the camera stands in the part of the world the side view has cut away: real mountains out there, a
    // hundred kilometres in front of the point, are not drawn and must not change the framing.)
    const cutAway = cut && cut[3] > 0.5 && pos[0] * cut[0] + pos[1] * cut[1] < cut[2];
    const g = this.groundAt(pos[0], pos[1]) + 0.12;
    if (!cutAway && pos[2] < g) { const dz = g - pos[2]; pos[2] = g; s -= dz / Math.max(up[2], 0.2) / half; }
    return { pos, fwd, right, up, view: M4.lookDir(pos, fwd, hint), proj: M4.persp(q.fov, aspect, 0.01, 900, s), fov: q.fov, s };
  },

  // ---------------------------------------------------------------- the picture's camera
  camera(now) {
    const aspect = this.r.W / this.r.H, v = this.slice ?? (this.view.mode === "side" ? 1 : 0), w = glide(v);
    this.stepSideTop(now);
    let c, cut = [0, 1, -1e4, 0], stylize = 0, refDist = 30, slab = [1e4, 1];
    // From the ground the earth curves away under distant country (a range 200 km off stands 2.7 km lower
    // against the horizon). The side view is a diagram at true scale, so there the ground stays level.
    this.grounded = 1 - smooth(0.15, 0.6, v);
    this.curve = this.grounded / (2 * EARTH_R);
    const g = v < 1 ? this.eyeCamera(aspect) : null;
    if (v > 0) {
      const k = this.view.zoom, q = this.sideParams(k), hs = q.heading;
      const fh = [Math.sin(hs), Math.cos(hs)];
      cut = [fh[0], fh[1], -(6 + 140 * smooth(0.15, 0.8, k)), 1];
      slab = [9 + 170 * smooth(0.1, 0.6, k), 5 + 20 * smooth(0.1, 0.6, k)];
      stylize = 1 - smooth(0.3, 0.9, k);
      refDist = q.D * Math.cos(q.pitch);
      c = this.sideCamera(q, aspect, cut);
      if (v < 1) {
        // Between the two: so far back (in even steps of the logarithm), looking at a plane that begins some miles ahead
        // of you and ends at the point itself; the lens follows from how tall a piece of that plane fills the frame.
        const back = 0.06 * Math.pow(q.D / 0.06, w) - 0.06 * (1 - w), ahead = 8 * (1 - w), dist = back + ahead;
        const L = Math.min(this.view.look, 60) * DEG, z0 = g.pos[2], zg = z0 + 8 * Math.tan(L), zs = c.pos[2] + q.D * Math.tan(-q.pitch) + c.s * q.Hp / 2;
        const tall = Math.exp(lerp(Math.log(16 * Math.tan(g.fov / 2)), Math.log(q.Hp), w)), mid = lerp(zg, zs, w);
        const hd = (this.view.heading + wrapDeg(hs / DEG - this.view.heading) * w) * DEG, fx = Math.sin(hd), fy = Math.cos(hd);
        // over whatever stands behind you, until the near half of the land has slid away
        const near = 1 - smooth(0.55, 0.78, v);
        let ridge = z0;
        if (near > 0) for (let s = 0.1; s < Math.min(back * 1.7 + 0.1, 40); s *= 1.3) ridge = Math.max(ridge, this.groundAt(-fx * s, -fy * s) + 0.1 + s * 0.02);
        const z = Math.max(lerp(z0, c.pos[2], w), lerp(z0, ridge, near * smooth(0, 0.36, v)));
        const pt = lerp(L, -q.pitch, smooth(0, 0.5, v)), shift = (mid - z - dist * Math.tan(pt)) / (tall / 2);
        const fwd = [fx * Math.cos(pt), fy * Math.cos(pt), Math.sin(pt)], hint = camUp(fwd, hd), pos = [-fx * back, -fy * back, z], fov = 2 * Math.atan(tall / 2 / dist);
        c = { pos, fwd, right: norm(cross(fwd, hint)), up: [0, 0, 1], view: M4.lookDir(pos, fwd, hint), proj: M4.persp(fov, aspect, 0.001, 900, clamp(shift, -2.5, 2.5)), fov };
        // the near half of the land goes like a curtain, then the country behind
        const open = smooth(0.46, 0.74, v);
        cut = [fx, fy, lerp(-(back + 1), cut[2], open), v > 0.46 ? 1 : 0];
        slab = [lerp(260, slab[0], smooth(0.5, 0.92, v)), slab[1]];
        stylize *= smooth(0.55, 0.97, v);
        refDist = Math.max(back, 1);
      }
    } else c = g;
    c.vp = M4.mul(c.proj, c.view);
    c.invVP = M4.inv(c.vp);
    c.cut = cut;
    c.stylize = stylize;
    c.hazeK = lerp(1, 0.18, stylize);
    c.slab = slab;
    c.refDist = refDist;
    c.far = 880;
    this.camZ = c.pos[2];
    // The side view's lens is far too long to show the night sky (a few degrees of it, at the horizon), so
    // there the stars are seen through a wide one looking up the same way.
    const sh = Math.atan2(c.fwd[0], c.fwd[1]), sa = 34 * DEG;
    const sf = [Math.sin(sh) * Math.cos(sa), Math.cos(sh) * Math.cos(sa), Math.sin(sa)];
    const sr = [Math.cos(sh), -Math.sin(sh), 0], su = cross(sr, sf);
    c.starCam = new Float32Array([...sr, ...su, ...sf]);
    c.starVP = stylize > 0.5 ? M4.mul(M4.persp(2 * Math.atan(0.55), aspect, 0.5, 6000, 0), M4.lookDir([0, 0, 0], sf, [0, 0, 1])) : null;
    // (the two skies swap half way through a zoom or a change of view: the stars dim across the swap)
    c.starFade = v > 0 && v < 1 ? Math.max(1 - smooth(0.05, 0.3, v), smooth(0.8, 1, v)) : stylize > 0 && stylize < 1 ? smooth(0, 0.3, Math.abs(stylize - 0.5)) : 1;
    return c;
  },

  // from where you stand, or hang
  eyeCamera(aspect) {
    const hd = this.view.heading * DEG, pt = clamp(this.view.look, -90, 89) * DEG;
    const fwd = [Math.sin(hd) * Math.cos(pt), Math.cos(hd) * Math.cos(pt), Math.sin(pt)];
    // the camera's own up (not world up, which runs out near the zenith; a fixed stand-in for it there
    // turned the picture over as soon as you looked past about 84 degrees)
    // (offset: on the way in or out of this piece of country, km east and north of the point, and how high in the scene)
    const o = this.offset, hint = camUp(fwd, hd), fov = this.view.fov * DEG;
    const pos = o ? [o[0], o[1], Math.max(o[2], this.groundAt(o[0], o[1]) + EYE)] : [0, 0, this.groundAt(0, 0) + EYE + (this.altNow || 0)];
    return { pos, fwd, right: norm(cross(fwd, hint)), up: [0, 0, 1], view: M4.lookDir(pos, fwd, hint), proj: M4.persp(fov, aspect, 0.001, 900, 0), fov, s: 0 };
  },
};
