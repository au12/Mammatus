// The Sky view's controls and words: where you are and what the sky is doing in a sentence, three ways to look
// at it (from the ground, flying, from the side), a strip of the day to drag the sun along, one-tap moments
// (sunrise, sunset, stars), and a name and an explanation for anything you tap. These are methods of SkyView
// (view.js mixes them in), kept apart from the drawing.
import { h, clamp, isMobile, isTouch, reducedMotion, onOutside } from "../util.js";
import { icon } from "../ui/icons.js";
import { units, fmt } from "../units.js";
import { when, clock, dayKey, weekday, dayLabel, localHour } from "../time.js";
import { CLOUDS, PHASE } from "../know.js";
import { cloudArt, sunArt, moonArt, planetArt } from "../art.js";
import { forecastFor } from "../forecast.js";
import * as A from "./astro.js";
import { runTime } from "./data.js";
import { STARS } from "./starnames.js";
import { toast, toastError } from "../ui/toast.js";

const lerp = (a, b, t) => a + (b - a) * t;
const hermite = (t) => t * t * (3 - 2 * t);
const wrapDeg = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const HOUR = 3600, DAY = 86400;
export const ALT_MAX = 13;          // km: as high as you can fly
const ICY = new Set(["Ci", "Cs", "Cc"]);

// heights rounded the way a person would say them: 31,200 ft, 9.5 km
export function heightOne(m) {
  if (units().height === "m") return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2).replace(/\.?0+$/, "")} km` : `${Math.round(m / 10) * 10} m`;
  const ft = m / 0.3048;
  return `${(Math.round(ft / (ft < 3000 ? 50 : 100)) * (ft < 3000 ? 50 : 100)).toLocaleString()} ft`;
}
export function heightRange(a, b) {
  const x = heightOne(a), y = heightOne(b);
  const u = units().height === "m" ? "" : " ft";
  return u && x.endsWith(u) && y.endsWith(u) ? `${x.slice(0, -u.length)}–${y}` : `${x}–${y}`;
}
const far = (km) => fmt("vis", km * 1000);

// ---------------------------------------------------------------- the sky in a sentence
const COVER = (c) => (c < 0.12 ? "a few" : c < 0.35 ? "scattered" : c < 0.65 ? "plenty of" : c < 0.9 ? "a sky full of" : "wall-to-wall");
export function skyWords(head, sunEl) {
  if (!head) return "";
  const L = [...(head.layers || [])].sort((a, b) => a.base - b.base);
  const low = L.filter((l) => !ICY.has(l.genus)), high = L.filter((l) => ICY.has(l.genus));
  const kind = head.precip?.kind;
  const night = sunEl < -8;
  if (!L.length) return night ? "Clear and dark. A good night for stars." : sunEl < 4 ? "A clear sky for the turn of the day." : "Not a cloud in the sky.";
  const cb = L.find((l) => l.genus === "Cb"), ns = L.find((l) => l.genus === "Ns");
  let s;
  if (cb) s = kind === "rain" || kind === "snow" ? "A thunderstorm overhead." : "Thunderstorms around.";
  else if (kind === "snow") s = "Snow falling from a deep gray sky.";
  else if (kind === "rain" && ns) s = "Steady rain from a thick, dark layer.";
  else if (kind === "rain") s = "Rain falling here.";
  else if (low.length) {
    // the one that matters most: the most sky covered, the lower of equals
    const m = low.reduce((a, b) => (b.cover > a.cover + 0.15 ? b : a));
    const words = {
      Cu: [`${cap(COVER(m.cover))} puffy fair-weather clouds`], TCu: [`${cap(COVER(m.cover))} growing cloud towers`],
      Sc: [m.cover > 0.8 ? "A lumpy gray ceiling" : `${cap(COVER(m.cover))} lumpy low clouds`], St: ["A flat gray blanket of cloud"],
      Fg: ["Fog on the ground"], Ac: [m.cover > 0.8 ? "A dappled ceiling at middle heights" : `${cap(COVER(m.cover))} small cloudlets at middle heights`],
      As: ["A thin gray sheet, like frosted glass"], Ns: ["A deep, dark layer of cloud"],
    }[m.genus] || [`${cap(COVER(m.cover))} ${m.name.toLowerCase()}`];
    s = words[0];
    if (high.length && m.cover < 0.8) s += ", with thin ice clouds far above";
    s += ".";
  } else {
    const c = Math.max(...high.map((l) => l.cover));
    s = c > 0.75 ? "A thin, milky veil of ice cloud." : c > 0.3 ? "Wispy ice clouds high in the blue." : "Nearly clear, with a few wisps far up.";
    if (night) s = c > 0.75 ? "A thin veil of high cloud over the stars." : "Mostly clear, with a few high wisps.";
  }
  if (kind === "virga") s += " Rain is falling, but drying up on its way down.";
  return s;
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const compass8 = (az) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((az % 360) + 360) % 360 / 45) % 8];

// the colour of the sky for the day strip: by the sun's height, greyed by cloud
const TINT = [[-18, 7, 10, 24], [-12, 14, 20, 46], [-7, 36, 44, 92], [-3.5, 96, 78, 126], [-0.5, 222, 124, 92], [3, 244, 186, 124], [8, 158, 192, 226], [20, 92, 154, 226], [60, 62, 130, 220]];
export function skyTint(el, cloud = 0) {
  let i = 0;
  while (i < TINT.length - 2 && el > TINT[i + 1][0]) i++;
  const a = TINT[i], b = TINT[i + 1], u = clamp((el - a[0]) / (b[0] - a[0]), 0, 1);
  const c = [1, 2, 3].map((k) => lerp(a[k], b[k], u));
  const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], g = [l * 0.92, l * 0.95, l * 1.02];
  return `rgb(${c.map((x, k) => Math.round(lerp(x, g[k], clamp(cloud, 0, 1) * 0.78))).join(",")})`;
}

const MOONS = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
export function moonName(m) {
  const a = Math.acos(clamp(1 - 2 * m.illum, -1, 1)) / Math.PI;      // 0 new .. 1 full
  const i = a < 0.07 ? 0 : a > 0.93 ? 4 : Math.abs(a - 0.5) < 0.07 ? (m.waxing ? 2 : 6) : a < 0.5 ? (m.waxing ? 1 : 7) : m.waxing ? 3 : 5;
  return MOONS[i];
}
const PLANET = {
  Mercury: "The smallest planet and the closest to the sun, so it is only ever seen low in the twilight. Many people never notice it.",
  Venus: "The brightest thing in the night sky after the moon: thick white clouds reflect most of the sunlight that hits them. It is always near the sun, so look after sunset or before sunrise.",
  Mars: "Look for the steady orange point. The color is rust: iron in its dust.",
  Jupiter: "The biggest planet. Steady binoculars show up to four of its moons as tiny dots in a line.",
  Saturn: "A steady, pale gold point. Any small telescope shows its rings.",
};

export const Hud = {
  // ---------------------------------------------------------------- building
  buildUI() {
    const hu = units().height === "m";
    this.titleEl = h("button", { class: "sky-place panel", title: "Look somewhere else", onclick: () => this.app.search.open({ sky: true }) },
      h("span", { class: "nm" }, h("span", { html: icon("pin", 16) }), h("b", {}, ""), h("span", { class: "chev", html: icon("chevron", 14) })), h("span", { class: "wd" }, ""));
    const mode = (id, ic, label, tip) => h("button", { class: "md", "data-m": id, title: tip, "aria-pressed": "false", onclick: () => this.pickMode(id) }, h("span", { html: icon(ic, 18) }), label);
    this.modesEl = h("div", { class: "sky-modes panel", role: "group", "aria-label": "How to look at the sky" },
      mode("ground", "ground", "Ground", "Stand at the treetops and look around"),
      mode("fly", "balloon", "Fly", "Rise up through the clouds"),
      mode("side", "slice", "Side view", "A slice through the sky, with heights"));
    this.starsBtn = h("button", { class: "iconbtn panel stars", "aria-label": "Constellations", title: "Constellations (C)", html: icon("constellation", 20), onclick: () => this.toggleFigures() });
    this.moreBtn = h("button", { class: "iconbtn panel", "aria-label": "Sky options", title: "Sky options", html: icon("more", 20), onclick: () => this.toggleMenu() });
    this.hideBtn = h("button", { class: "iconbtn panel", "aria-label": "Just the sky", title: "Hide the controls (H)", html: icon("expand", 20), onclick: () => this.bare(true) });
    this.ruler = h("div", { class: "sky-ruler", "aria-hidden": "true" });
    this.layersEl = h("div", { class: "sky-layers" });
    this.windEl = h("div", { class: "sky-winds", "aria-hidden": "true" });
    this.obsEl = h("div", { class: "sky-obs", "aria-hidden": "true" });
    this.compassEl = h("button", { class: "sky-compass panel", title: "Face the best way", "aria-label": "Compass", onclick: () => this.resetView() }, h("i", {}), h("span", {}, "N"));
    this.statusEl = h("div", { class: "sky-status" });
    this.listEl = h("section", { class: "sky-up panel", "aria-label": "What you can see" });
    this.marksEl = h("div", { class: "sky-marks", "aria-hidden": "true" });
    this.altEl = this.buildAlt();
    this.dayEl = this.buildDay();
    this.ui = h("div", { class: "sky-ui" },
      h("header", { class: "sky-head" }, this.titleEl, h("div", { class: "spacer" }), this.starsBtn, this.hideBtn, this.moreBtn),
      this.modesEl, this.marksEl, this.ruler, this.layersEl, this.windEl, this.obsEl, this.compassEl, this.altEl, this.listEl, this.statusEl, this.dayEl);
    document.getElementById("ui").append(this.ui);
    this.app.dockWatch?.(this.dayEl);
    this.app.dockWatch?.(this.titleEl);
    // ruler ticks: every 1,000 ft (labels every 5,000) or every 500 m (labels every 2 km)
    this.ticks = [];
    const step = hu ? 500 : 304.8, lab = hu ? 1000 : 1524;
    for (let m = 0; m <= 16000 + 1; m += step) {
      const major = Math.abs(m / lab - Math.round(m / lab)) < 1e-6;
      const txt = major ? (hu ? `${m / 1000} km` : `${Math.round(m / 0.3048).toLocaleString()} ft`) : "";
      const el = h("div", { class: `tick${major ? " major" : ""}` }, txt ? h("span", {}, m === 0 ? (hu ? "0 m" : "0 ft") : txt) : null);
      this.ruler.append(el);
      this.ticks.push({ el, z: m / 1000 });
    }
    this.frzEl = h("div", { class: "sky-frz" }, h("span", {}, ""));
    this.colEl = h("div", { class: "sky-col" });
    this.ruler.append(this.frzEl, this.colEl);
    this.bindInput();
    this.syncMode();
    this.renderTitle();
    this.renderDay();
  },

  // which of the three is lit, and what goes with it
  modeNow() { return this.view.mode === "side" ? "side" : (this.alt || 0) > 0.12 ? "fly" : "ground"; },
  syncMode() {
    if (!this.ui) return;
    const m = this.modeNow();
    if (m === this._modeShown) return;
    this._modeShown = m;
    for (const b of this.modesEl.children) { const on = b.dataset.m === m; b.classList.toggle("sel", on); b.setAttribute("aria-pressed", String(on)); }
    this.ui.classList.toggle("ground", m !== "side");
    this.ui.classList.toggle("fly", m === "fly");
    this.renderList();          // (what the clouds hid from the ground is in sight from over them)
  },
  pickMode(id) {
    this.closeCard();
    if (id === "side") { this.setMode("side"); this.syncMode(); return; }
    if (this.view.mode === "side") this.setMode("ground");
    if (id === "ground") this.flyTo(0);
    else {
      // up to just over the lowest clouds with anything above them to see; into plain air on a clear day
      const L = [...(this.cur?.head.layers || [])].filter((l) => !ICY.has(l.genus) && l.cover > 0.08).sort((a, b) => a.top - b.top)[0];
      this.flyTo(L ? clamp(L.top / 1000 + 0.45, 0.8, ALT_MAX) : 2.2, { look: -6 });
    }
  },

  // ---------------------------------------------------------------- altitude
  buildAlt() {
    const hu = units().height === "m";
    const el = h("div", { class: "sky-alt panel", role: "slider", tabindex: "0", "aria-label": "How high you are", "aria-valuemin": "0", "aria-valuemax": String(ALT_MAX * 1000) });
    this.altTrack = h("div", { class: "at" });
    this.altBands = h("div", { class: "bands" });
    this.altKnob = h("div", { class: "knob" }, h("span", { html: icon("balloon", 22) }), h("b", {}, ""));
    this.altTrack.append(this.altBands, this.altKnob);
    el.append(h("small", {}, hu ? `${ALT_MAX} km` : `${Math.round(ALT_MAX / 0.3048)}k ft`), this.altTrack);
    const at = (e) => { const r = this.altTrack.getBoundingClientRect(); const u = 1 - clamp((e.clientY - r.top) / r.height, 0, 1); return u < 0.03 ? 0 : u * u * ALT_MAX; };
    let drag = false;
    el.addEventListener("pointerdown", (e) => { drag = true; el.setPointerCapture(e.pointerId); el.classList.add("drag"); if (this.view.mode === "side") this.setMode("ground"); this.flyTo(at(e), { quick: true }); e.stopPropagation(); });
    el.addEventListener("pointermove", (e) => { if (drag) this.flyTo(at(e), { quick: true }); });
    const end = () => { drag = false; el.classList.remove("drag"); };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 0.3, ArrowDown: -0.3, PageUp: 1.5, PageDown: -1.5 }[e.key];
      if (d == null && e.key !== "Home") return;
      e.preventDefault(); e.stopPropagation();
      this.flyTo(e.key === "Home" ? 0 : (this.alt || 0) + d);
    });
    return el;
  },
  altPos(z) { return Math.sqrt(clamp(z / ALT_MAX, 0, 1)) * 100; },
  // go to a height over the ground (km), the way a balloon does
  flyTo(z, { quick = false, look = null } = {}) {
    z = clamp(z, 0, ALT_MAX);
    const now = performance.now();
    this.alt = z;
    this.altAnim = quick ? null : { from: this.altNow || 0, to: z, t0: now, dur: reducedMotion() ? 1 : clamp(900 + 650 * Math.abs(Math.sqrt(z) - Math.sqrt(this.altNow || 0)), 900, 3000) };
    this.altQuick = quick;
    if (look != null) this.turnTo(null, look, null, 1600);
    else if (z === 0 && this.view.look < 4) this.turnTo(null, 16, null, 1400);
    this.lastInteract = now;
    this.syncMode();
    this.placeKnob();
    this.dirty = true;
    this.kick();
  },
  stepAlt(now, dt) {
    const a = this.altAnim, was = this.altNow || 0;
    if (a && now < a.t0) return false;
    if (a) {
      const u = clamp((now - a.t0) / a.dur, 0, 1);
      // (even steps of the root of the height: slow near the ground, quick up high)
      this.altNow = lerp(Math.sqrt(a.from), Math.sqrt(a.to), hermite(u)) ** 2;
      if (u >= 1) { this.altNow = a.to; this.altAnim = null; }
    } else if ((this.alt || 0) !== was) {
      const k = 1 - Math.exp(-dt / 0.12);
      this.altNow = lerp(was, this.alt || 0, k);
      if (Math.abs(this.altNow - (this.alt || 0)) < 0.0015) this.altNow = this.alt || 0;
    }
    if (this.altNow === was) return false;
    // (looking down is for up there: near the ground the view comes back up to the horizon)
    const lo = -10 - 70 * clamp((this.altNow - 0.05) / 0.55, 0, 1);
    if (this.view.look < lo && !this.leaving) this.view.look = lo;
    this.syncMode();
    return true;
  },
  placeKnob() {
    if (!this.altKnob) return;
    const z = this.alt || 0;
    this.altKnob.style.bottom = `${this.altPos(z)}%`;
    this.altKnob.lastChild.textContent = z < 0.05 ? "" : heightOne(z * 1000);
    this.altEl.setAttribute("aria-valuenow", String(Math.round(z * 1000)));
    this.altEl.setAttribute("aria-valuetext", z < 0.05 ? "On the ground" : heightOne(z * 1000));
  },

  // swing the view round (degrees; null leaves that one alone)
  turnTo(heading, look, fov, dur = 1100) {
    const v = this.view;
    this.fling = null;
    if (reducedMotion()) dur = 1;
    this.turn = { t0: performance.now(), dur, h0: v.heading, dh: heading == null ? 0 : wrapDeg(heading - v.heading), l0: v.look, l1: look ?? v.look, f0: v.fov, f1: fov ?? v.fov };
    this.kick();
  },
  stepTurn(now) {
    const a = this.turn;
    if (!a) return false;
    const u = clamp((now - a.t0) / a.dur, 0, 1), e = hermite(u);
    this.view.heading = a.h0 + a.dh * e;
    this.view.look = lerp(a.l0, a.l1, e);
    this.view.fov = lerp(a.f0, a.f1, e);
    if (u >= 1) this.turn = null;
    return true;
  },

  // ---------------------------------------------------------------- the day strip
  buildDay() {
    this.timeEl = h("b", { class: "num" }, "");
    this.timeSub = h("span", {}, "");
    this.playBtn = h("button", { class: "play", "aria-label": "Play the day", title: "Play (Space)", html: icon("play", 20), onclick: () => this.toggleLapse() });
    this.daysEl = h("div", { class: "days", role: "group", "aria-label": "Day" });
    this.momentsEl = h("div", { class: "moments", role: "group", "aria-label": "Jump to" });
    this.strip = h("div", { class: "strip", role: "slider", tabindex: "0", "aria-label": "Time of day" });
    this.stripArt = h("div", { class: "art" });
    this.thumb = h("div", { class: "sunknob" });
    this.hoursEl = h("div", { class: "hours", "aria-hidden": "true" });
    this.strip.append(this.stripArt, this.thumb);
    let drag = false;
    const at = (e) => { const r = this.strip.getBoundingClientRect(); return lerp(this.d0, this.d1, clamp((e.clientX - r.left) / r.width, 0, 1)); };
    const move = (e) => this.setTime(Math.round(at(e) / 60) * 60, { drag: true });
    this.strip.addEventListener("pointerdown", (e) => { drag = true; this.dragging = true; this.strip.setPointerCapture(e.pointerId); this.strip.classList.add("drag"); this.stopLapse(); move(e); });
    this.strip.addEventListener("pointermove", (e) => { if (drag) move(e); });
    const end = () => { if (!drag) return; drag = false; this.dragging = false; this.strip.classList.remove("drag"); this.prefetch(); };
    this.strip.addEventListener("pointerup", end);
    this.strip.addEventListener("pointercancel", end);
    this.strip.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      this.nudge(d * (e.shiftKey ? 5 : 60));
    });
    return h("section", { class: "sky-day panel", "aria-label": "Time" },
      h("div", { class: "sd-top" }, this.playBtn, h("div", { class: "tm" }, this.timeEl, this.timeSub), this.momentsEl),
      this.strip, this.hoursEl, this.daysEl);
  },

  // the span the models can show a sky for (s since 1970)
  timeRange() {
    const now = Date.now() / 1000;
    let hi = now + 2 * DAY;
    for (const m of ["hrrr", "rrfs", "gfs"]) for (const r of this.app.runs[m] || []) if (r.steps?.length) hi = Math.max(hi, runTime(r.run) + r.steps[r.steps.length - 1] * HOUR);
    return [Math.floor(now / HOUR) * HOUR - 3 * HOUR, Math.min(hi, now + 10 * DAY)];
  },

  setTime(t, { sweep = false, drag = false, keep = false } = {}) {
    const [lo, hi] = this.timeRange();
    t = clamp(t, lo, hi);
    if (!keep) this.stopLapse();
    if (this.amb) this.ambient(false);
    if (drag && t === this.free) return;
    this.free = t;
    this.moment = null;
    this.onTime({ sweep });
    this.renderTime();
  },
  nudge(min) { this.setTime((this.free ?? this.t) + min * 60); },

  // midnight before t and the next one, on the clock the app shows
  dayOf(t) {
    const key = dayKey(new Date(t * 1000));
    if (this._day?.key === key) return this._day;
    const q = 900;
    let a = Math.floor(t / q) * q;
    a -= localHour(new Date(a * 1000)) * HOUR;
    while (dayKey(new Date((a - q) * 1000)) === key) a -= q;
    while (dayKey(new Date(a * 1000)) !== key) a += q;
    let b = a + 23 * HOUR;
    while (dayKey(new Date(b * 1000)) === key) b += q;
    this._day = { key, a, b };
    return this._day;
  },

  // sunrise, golden hour, sunset and the first stars of a day, where they happen
  momentsOf(a, b) {
    const { lat, lon } = this.p, span = b - a;
    const rise = A.sunCrossing(a, lat, lon, -0.27, true, span), set = A.sunCrossing(a, lat, lon, -0.27, false, span);
    const gold = A.sunCrossing(a, lat, lon, 5.5, false, span), dark = A.sunCrossing(a, lat, lon, -15, false, span + 5 * HOUR);
    const seeRise = rise && A.sunCrossing(rise - 60, lat, lon, 0.9, true, HOUR), seeSet = set && A.sunCrossing(set - 1.2 * HOUR, lat, lon, 0.9, false, 2 * HOUR);
    return [
      rise && { id: "rise", name: "Sunrise", icon: "sunrise", at: rise, t: seeRise || rise },
      gold && { id: "gold", name: "Golden hour", icon: "sun", at: gold, t: gold },
      set && { id: "set", name: "Sunset", icon: "sunset", at: set, t: seeSet || set },
      dark && { id: "dark", name: "Stars", icon: "stars", at: dark, t: dark + 1500 },
    ].filter(Boolean);
  },

  renderDay() {
    if (!this.ui || !this.p) return;
    const t = this.free ?? this.t ?? Date.now() / 1000;
    const d = this.dayOf(t), key = `${d.key}|${this.p.lat}|${this.p.lon}|${this.fc ? 1 : 0}`;
    if (this._dayDrawn === key) return;
    this._dayDrawn = key;
    this.d0 = d.a; this.d1 = d.b;
    const { lat, lon } = this.p, span = d.b - d.a;
    // the colour of each part of the day, greyed where the forecast is cloudy
    const cloud = (x) => { const i = this.fcAt(x); return i < 0 ? 0 : (this.fc.cloud[i] ?? 0) / 100; };
    const stops = [];
    const N = 72;
    for (let i = 0; i <= N; i++) { const x = d.a + span * i / N; stops.push(`${skyTint(A.sun(new Date(x * 1000), lat, lon).el, cloud(x))} ${(i / N * 100).toFixed(1)}%`); }
    // the sun's path over the horizon, and what falls from the sky
    let path = "";
    for (let i = 0; i <= 96; i++) { const x = d.a + span * i / 96; path += `${i ? "L" : "M"}${(i / 96 * 1000).toFixed(1)} ${this.sunY(A.sun(new Date(x * 1000), lat, lon).el).toFixed(1)}`; }
    let rain = "";
    if (this.fc) for (let x = Math.ceil(d.a / HOUR) * HOUR; x < d.b; x += HOUR) {
      const i = this.fcAt(x), mm = i < 0 ? 0 : this.fc.rain[i] || 0;
      if (mm > 0.05) { const hh = clamp(3 + 9 * Math.log10(1 + mm * 3), 3, 16); rain += `<rect x="${((x - HOUR - d.a) / span * 1000 + 4).toFixed(1)}" y="${(60 - hh).toFixed(1)}" width="${(HOUR / span * 1000 - 8).toFixed(1)}" height="${hh.toFixed(1)}" rx="2" class="${(this.fc.snow[i] || 0) > 0 ? "sn" : "rn"}"/>`; }
    }
    this.stripArt.style.background = `linear-gradient(90deg, ${stops.join(",")})`;
    this.stripArt.innerHTML = `<svg viewBox="0 0 1000 60" preserveAspectRatio="none"><line x1="0" x2="1000" y1="34" y2="34" class="hz"/><path d="${path}" class="sp"/>${rain}</svg>`;
    // hours along the bottom
    const hrs = [];
    for (let x = Math.ceil(d.a / HOUR) * HOUR; x <= d.b; x += HOUR) {
      const hr = localHour(new Date(x * 1000));
      if (hr % 6 === 0 && x > d.a + HOUR && x < d.b - HOUR) hrs.push(h("span", { style: { left: `${(x - d.a) / span * 100}%` } }, hr === 12 ? "Noon" : clock(new Date(x * 1000)).replace(":00", "")));
    }
    this.hoursEl.replaceChildren(...hrs);
    // the moments of this day
    const [lo, hi] = this.timeRange(), now = Date.now() / 1000;
    this.moments = this.momentsOf(d.a, d.b);
    const chip = (m) => h("button", { class: "moment", "data-id": m.id, disabled: m.t < lo || m.t > hi, onclick: () => this.goMoment(m) }, h("span", { html: icon(m.icon, 18) }), h("span", {}, m.name, m.at ? h("small", { class: "num" }, clock(new Date(m.at * 1000))) : null));
    this.momentsEl.replaceChildren(chip({ id: "now", name: "Now", icon: "clock", t: now }), ...this.moments.map(chip));
    // and the days there is a sky for
    const days = [];
    for (let x = this.dayOf(now).a; x < hi && days.length < 10;) {
      const o = this.dayOf(x + 60), on = o.key === d.key, first = !days.length;
      days.push(h("button", { class: `day${on ? " sel" : ""}`, "aria-pressed": String(on), title: dayLabel(new Date((o.a + 12 * HOUR) * 1000)), onclick: () => this.goDay(o) }, first ? "Today" : weekday(new Date((o.a + 12 * HOUR) * 1000))));
      x = o.b;
    }
    this._day = d;
    this.daysEl.replaceChildren(...days);
    this.renderTime();
  },
  sunY(el) { return 34 - (el > 0 ? 25 * Math.sin(Math.min(el, 90) * Math.PI / 180) ** 0.8 : -20 * Math.sin(Math.min(-el, 90) * Math.PI / 180) ** 0.8); },

  renderTime() {
    if (!this.ui || this.t == null) return;
    const t = this.tDisp ?? this.free ?? this.t, sec = Math.round(t / 60);
    if (this._timeShown === sec && this._dayDrawn) return;
    this._timeShown = sec;
    const d = this.dayOf(t);
    if (d.a !== this.d0) { this._dayDrawn = null; this.renderDay(); return; }
    const date = new Date(sec * 60000), sun = A.sun(date, this.p.lat, this.p.lon), el = sun.el;
    this.timeEl.textContent = when(date);
    // what part of the day it is, or how long until the next turn of it
    const set = this.moments?.find((m) => m.id === "set"), rise = this.moments?.find((m) => m.id === "rise");
    const left = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };
    const am = sun.az < 180 === this.p.lat > 0 || localHour(date) < 12;
    let s = el > 8 ? (set && set.at > t ? `${left(set.at - t)} until sunset` : "Daytime")
      : el > -0.3 ? (am && localHour(date) < 12 ? "Early light" : "Golden hour")
        : el > -6 ? (localHour(date) < 12 ? "Dawn" : "Dusk")
          : el > -15 ? "Twilight" : rise && rise.at > t ? `Night, ${left(rise.at - t)} until sunrise` : "Night";
    if (Math.abs(t - Date.now() / 1000) < 600) s = `Now · ${s}`;
    this.timeSub.textContent = s;
    const x = clamp((t - this.d0) / (this.d1 - this.d0), 0, 1);
    this.thumb.style.left = `${x * 100}%`;
    this.thumb.style.top = `${this.sunY(el) / 60 * 100}%`;
    const up = el > -1.5;
    if (this._knobUp !== up) { this._knobUp = up; this.thumb.className = `sunknob ${up ? "sun" : "moon"}`; }
    for (const b of this.momentsEl.children) b.classList.toggle("sel", b.dataset.id === (this.moment || (Math.abs(t - Date.now() / 1000) < 90 ? "now" : "")));
    this.strip.setAttribute("aria-valuemin", "0");
    this.strip.setAttribute("aria-valuemax", "1440");
    this.strip.setAttribute("aria-valuenow", String(Math.round((t - this.d0) / 60)));
    this.strip.setAttribute("aria-valuetext", when(date));
  },

  goDay(o) {
    // the same time of day, on that day
    const t = (this.free ?? this.t) - this.d0;
    const [lo, hi] = this.timeRange();
    this.setTime(clamp(o.a + clamp(t, 0, o.b - o.a - 60), lo, hi), { sweep: true });
  },

  goMoment(m) {
    this.closeCard();
    if (this.view.mode === "side") this.setMode("ground");
    if ((this.alt || 0) > 0.05 && m.id !== "now") this.flyTo(0);
    this.setTime(m.id === "now" ? Date.now() / 1000 : m.t, { sweep: true });
    this.moment = m.id;
    const { lat, lon } = this.p, date = new Date(m.t * 1000), sun = A.sun(date, lat, lon);
    if (m.id === "rise" || m.id === "set") this.turnTo(sun.az + 4, 11, 70, 2200);
    else if (m.id === "gold") this.turnTo(sun.az + 38, 14, 72, 2200);
    else if (m.id === "dark") {
      // toward the heart of the Milky Way if it is up, else Orion, else the brightest part of the season
      const best = [[266.4, -29], [83.8, -1], [305, 40], [200, 20]].map(([ra, dec]) => A.horizontal(ra, dec, date, lat, lon)).find((q) => q.el > 12 && q.el < 72) || { az: lat > 0 ? 180 : 0, el: 35 };
      this.turnTo(best.az, clamp(best.el * 0.8, 24, 50), 84, 2200);
    } else this.turnTo(this.defaultHeading(), 20, 74, 1600);
    this.renderTime();
    this.outlook(m);
  },

  // the next one of a moment (or the one of the day that holds a time): how the rest of the app sends you here
  goTo(id, at = null) {
    const now = Date.now() / 1000, { lat, lon } = this.p, el = A.sun(new Date(), lat, lon).el;
    if (id === "dark" && !at && el < -12) { this.goMoment({ id, t: now }); return; }
    const t = at || A.sunCrossing(now, lat, lon, id === "dark" ? -15 : -0.27, id === "rise");
    if (!t) return;
    const d = this.dayOf(t), m = this.momentsOf(d.a, d.b).find((x) => x.id === id);
    if (m) this.goMoment(m); else this.setTime(t, { sweep: true });
  },

  // what to expect of a sunset, a sunrise or a night of stars, once that moment's clouds are in
  async outlook(m) {
    const p = this.p, t = this.free;
    await this.arrived();
    if (!this.isOpen || this.p !== p || this.free !== t || !this.cur) return;
    const L = this.cur.head.layers || [], lowC = 1 - L.filter((l) => l.base < 3000).reduce((a, l) => a * (1 - l.cover), 1), highC = Math.max(0, ...L.filter((l) => l.base >= 3000).map((l) => l.cover));
    let s = "";
    if (m.id === "set" || m.id === "rise") {
      const w = m.id === "set" ? "sunset" : "sunrise";
      s = lowC > 0.85 ? `Low cloud will probably hide this ${w}.` : highC > 0.25 && lowC < 0.5 ? `This could be a colorful ${w}: high clouds catch the light after the sun has left the ground.` : lowC > 0.2 && lowC < 0.6 ? `A good mix of cloud and clear sky: some color is likely.` : `A clear, simple ${w}: gold at the horizon, deep blue above.`;
    } else if (m.id === "dark") {
      const mo = A.moon(new Date(t * 1000), p.lat, p.lon), all = 1 - L.reduce((a, l) => a * (1 - l.cover), 1);
      s = all > 0.75 ? "Too cloudy for stars tonight." : all > 0.35 ? "Stars between the clouds." : mo.el > 5 && mo.illum > 0.5 ? "Clear, but the moon will wash out the faint stars." : "Clear and dark: a good night for stars.";
    }
    if (s) this.say(`${s} Estimated from the forecast's clouds.`);
  },
  // resolves when the picture shows the time that was asked for
  arrived() { return new Promise((res) => { const t0 = performance.now(); const f = () => { if (!this.isOpen || performance.now() - t0 > 9000 || (this.atTarget() && !this.tAnim && !this.loading)) res(); else setTimeout(f, 120); }; f(); }); },

  // ---------------------------------------------------------------- playing the day
  toggleLapse() { this.lapse ? this.stopLapse() : this.startLapse(); },
  startLapse() {
    if (this.amb) return;
    this.closeCard();
    const [lo, hi] = this.timeRange();
    if ((this.free ?? this.t) > hi - 0.5 * HOUR) this.free = lo + 3 * HOUR;
    this.free ??= this.t;
    this.lapse = { rate: 2700, wait: false };
    this.moment = null;
    this.playBtn.innerHTML = icon("pause", 20);
    this.playBtn.setAttribute("aria-label", "Pause");
    this.lastInteract = performance.now();
    this.prefetch();
    this.kick();
  },
  stopLapse() {
    if (!this.lapse) return;
    this.lapse = null;
    this.playBtn.innerHTML = icon("play", 20);
    this.playBtn.classList.remove("buffering");
    this.playBtn.setAttribute("aria-label", "Play the day");
    this.onTime();
  },

  // ---------------------------------------------------------------- words
  say(text, ms = 7000) {
    if (!this.statusEl) return;
    this._said = text;
    this.statusEl.textContent = text;
    this.statusEl.classList.add("on");
    this.statusEl.classList.remove("err", "busy");
    clearTimeout(this._sayT);
    this._sayT = setTimeout(() => { this._said = null; this.renderStatus(); }, ms);
  },
  renderTitle() {
    if (!this.titleEl || !this.p) return;
    const name = this.app.savedPoint?.(this.p)?.name || this.p.name || "This spot";
    this.titleEl.querySelector("b").textContent = name;
    const hd = this.cur?.head, attr = this.app.attrib;
    const el = A.sun(new Date((this.t || Date.now() / 1000) * 1000), this.p.lat, this.p.lon).el;
    this.titleEl.querySelector(".wd").textContent = hd ? skyWords(hd, el) : "Building the sky from the forecast…";
    if (!attr) return;
    const land = this.dem?.real && this.dem.attribution ? ` · Terrain: ${this.dem.attribution.split(" (")[0]}` : "";
    const pics = this.land?.attribution ? ` · Land: ${this.land.attribution}` : "";
    attr.textContent = hd ? `Sky: ${hd.source}${hd.run ? ` ${hd.run.slice(8, 10)}z` : ""} · ${hd.attribution}${hd.estimated ? " · estimated" : ""}${land}${pics}` : "";
  },
  renderStatus(msg) {
    if (!this.statusEl || (this._said && !msg)) return;
    const busy = this.loading && !this.display.A;
    this.statusEl.textContent = msg || (busy ? "Building the clouds…" : "");
    this.statusEl.classList.toggle("on", !!(msg || busy));
    this.statusEl.classList.toggle("err", !!msg);
    this.statusEl.classList.toggle("busy", !msg && busy);
  },

  renderLayers() {
    const hd = this.cur?.head;
    if (!this.layersEl) return;
    this._ovSig = null;
    this.dirty = true;
    this.closeCard();
    if (!hd) {
      // nothing known about this sky yet
      this.layerTags = []; this.winds = []; this.frz = null;
      this.layersEl.replaceChildren(); this.windEl.replaceChildren(); this.obsEl.replaceChildren(); this.altBands.replaceChildren();
      this.frzEl.firstChild.textContent = "";
      this.renderList();
      return;
    }
    this.layerTags = hd.layers.map((L) => {
      const el = h("button", { class: `sky-tag g-${L.genus}`, title: CLOUDS[L.genus]?.nick || L.name, onclick: (e) => { e.stopPropagation(); this.showLayer(L); } },
        h("i", {}), h("b", {}, CLOUDS[L.genus]?.nick || L.name), h("small", {}, `${L.name} · ${heightRange(L.base, L.top)}`));
      return { el, L };
    });
    this.layersEl.replaceChildren(...this.layerTags.map((x) => x.el));
    // freezing level from the profile
    const t = hd.profile.t;
    let frz = null;
    for (let k = 1; k < t.length; k++) if (t[k - 1] >= 273.15 && t[k] < 273.15) { frz = (k - 0.5 + (t[k - 1] - 273.15) / (t[k - 1] - t[k]) - 0.5) * 0.25; break; }
    this.frz = frz;
    this.frzEl.firstChild.textContent = frz != null ? `Freezing above ${heightOne(frz * 1000)}` : "";
    // wind arrows every 2 km
    this.winds = [];
    for (let z = 1; z <= 14; z += 2) {
      const k = Math.round(z / 0.25 - 0.5), u = hd.profile.u[k], v = hd.profile.v[k], spd = Math.hypot(u, v);
      this.winds.push({ el: h("div", { class: "wind" }, h("i", {}), h("span", {}, fmt("wind", spd))), z, u, v, spd });
    }
    this.windEl.replaceChildren(...this.winds.map((w) => w.el));
    // the clouds along the altitude slider
    this.altBands.replaceChildren(...hd.layers.map((L) => {
      const a = this.altPos(L.base / 1000), b = this.altPos(L.top / 1000);
      return h("button", { class: `band g-${L.genus}`, tabindex: "-1", title: `${CLOUDS[L.genus]?.nick || L.name}: fly over them`, style: { bottom: `${a}%`, height: `${Math.max(3, b - a)}%`, opacity: String(0.45 + 0.55 * L.cover) },
        onpointerdown: (e) => e.stopPropagation(), onclick: () => this.flyTo(L.top / 1000 + 0.4, { look: -8 }) });
    }));
    this.placeKnob();
    this.renderList();
    this.renderTitle();
  },

  // what there is to see from here, top to bottom; each row turns you toward it and tells you about it
  renderList() {
    const el = this.listEl;
    if (!el) return;
    const hd = this.cur?.head, rows = [], open = this._listOpen ?? !(isMobile() || innerHeight < 560);
    if (this.p) {
      const date = new Date((this.t || Date.now() / 1000) * 1000), { lat, lon } = this.p;
      const sun = A.sun(date, lat, lon), moon = A.moon(date, lat, lon);
      // (from the ground: is there any sky to see between the clouds?)
      const shut = (this.altNow || 0) < 0.12 && (hd?.layers || []).reduce((s, L) => s * (1 - clamp(L.cover, 0, 1) * (ICY.has(L.genus) ? 0.3 : 1)), 1) < 0.1;
      const where = (q) => (shut ? `Behind the clouds, in the ${this.dirWord(q.az)}` : `${this.upWord(q.el)} in the ${this.dirWord(q.az)}`);
      if (sun.el < -5 && !shut) for (const q of A.planets(date, lat, lon).filter((q) => q.el > 6 && q.mag < 1.6).sort((a, b) => a.mag - b.mag).slice(0, 3)) rows.push({ art: planetArt(q.name), t: q.name, s: `Planet, in the ${this.dirWord(q.az)}`, fn: () => this.showPlanet(q) });
      if (moon.el > -1) rows.push({ art: moonArt(moon.illum, moon.waxing, lat), t: moonName(moon), s: where(moon), fn: () => this.showMoon() });
      if (sun.el > -1) rows.push({ art: sunArt(sun.el), t: "Sun", s: where(sun), fn: () => this.showSun() });
    }
    if (hd) for (const L of [...hd.layers].reverse()) rows.push({ art: cloudArt(L.genus), t: CLOUDS[L.genus]?.nick || L.name, s: heightRange(L.base, L.top), fn: () => this.showLayer(L, true) });
    const head = h("button", { class: "su-h", "aria-expanded": String(open), onclick: () => { this._listOpen = !open; this.renderList(); } }, h("b", {}, "What you can see"), h("span", { class: "n num" }, String(rows.length)), h("span", { class: "chev", html: icon("chevron", 16) }));
    el.classList.toggle("open", open);
    el.replaceChildren(head, h("div", { class: "su-l" }, ...(hd ? [] : [h("small", { class: "wait" }, "The clouds are on their way…")]), ...rows.map((r) =>
      h("button", { class: "su-r", onclick: r.fn }, h("span", { class: "a", html: r.art }), h("span", { class: "t" }, h("b", {}, r.t), h("small", { class: "num" }, r.s))))));
  },
  dirWord(az) { return ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(((az % 360) + 360) % 360 / 45) % 8]; },
  upWord(el) { return el < 4 ? "On the horizon" : el < 20 ? "Low" : el < 50 ? "Halfway up" : el < 75 ? "High" : "Nearly overhead"; },

  // ---------------------------------------------------------------- cards
  closeCard() { this.card?.remove(); this.card = null; this.markEl?.remove(); this.markEl = null; },
  // art, title, sub, body (paragraphs), day (what it means for you), facts [[k, v]], fun, more: a Learn page
  showCard({ art, title, sub, body = [], day, facts = [], fun, learn, action }) {
    const keep = this.markEl;
    this.card?.remove();
    this.markEl = keep;
    this.card = h("div", { class: "sky-card panel", role: "dialog", "aria-label": title },
      h("div", { class: "sc-h" }, art ? h("span", { class: "a", html: art }) : null, h("div", { class: "t" }, h("b", {}, title), sub ? h("small", { class: "num" }, sub) : null),
        h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.closeCard() })),
      ...[].concat(body).filter(Boolean).map((x) => h("p", {}, x)),
      day ? h("p", { class: "day" }, h("b", {}, "For your day "), day) : null,
      facts.length ? h("dl", {}, ...facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", { class: "num" }, v)])) : null,
      fun ? h("p", { class: "fun" }, h("span", { html: icon("spark", 16) }), h("span", {}, fun)) : null,
      learn || action ? h("div", { class: "sc-b" }, action ? h("button", { class: "btn sm", onclick: action.fn }, action.label) : null, learn ? h("button", { class: "btn sm", onclick: () => this.app.learn.open(learn) }, "Learn more") : null) : null);
    this.ui.append(this.card);
  },
  showLayer(L, turn = false) {
    const c = CLOUDS[L.genus] || { name: L.name, nick: L.name, what: "" }, hd = this.cur.head;
    if (turn && this.view.mode !== "side" && this.view.look < 12 && (this.altNow || 0) < 0.1) this.turnTo(null, 24, null, 900);
    const facts = [["Starts at", heightOne(L.base)], ["Tops at", heightOne(L.top)], ["Covers", `${Math.round(L.cover * 100)}% of the sky here`], ["Made of", PHASE[L.phase]], ["Temperature", `${fmt("temp", L.tBase)} at the bottom, ${fmt("temp", L.tTop)} at the top`]];
    const falls = { rain: "Rain reaching the ground", snow: "Snow reaching the ground", virga: "Rain that dries up on its way down" }[L.precip];
    if (falls) facts.push(["Falling from it", falls]);
    const above = (this.altNow || 0) * 1000 > L.top;
    this.showCard({ art: cloudArt(L.genus), title: c.nick, sub: `${c.name}${L.species ? ` ${L.species}` : ""} · ${heightRange(L.base, L.top)}`, body: c.what, day: c.day, facts, fun: c.fun, learn: `cloud:${L.genus}`,
      action: this.view.mode === "side" ? null : { label: above ? "Look from below" : "Fly above it", fn: () => { this.closeCard(); this.flyTo(above ? 0 : clamp(L.top / 1000 + 0.45, 0.5, ALT_MAX), { look: above ? 20 : -8 }); } } });
    if (hd.estimated) this.card.append(h("p", { class: "note" }, "These heights are estimated from humidity: no model with real cloud data covers this place or time."));
  },
  showSun() {
    const date = new Date((this.t || 0) * 1000), { lat, lon } = this.p, s = A.sun(date, lat, lon);
    if (this.view.mode !== "side") this.turnTo(s.az + 6, clamp(s.el * 0.7 + 6, 8, 60), null);
    const set = A.sunCrossing(this.t, lat, lon, -0.27, false), rise = A.sunCrossing(this.t, lat, lon, -0.27, true);
    this.showCard({ art: sunArt(s.el), title: "The sun", sub: `${this.upWord(s.el)}, ${Math.max(0, Math.round(s.el))}° above the horizon`,
      body: s.el < 8 ? "Low light has crossed 10 to 30 times more air than midday light. On the way, air scatters the blue out sideways. What is left is gold, then orange, then red." : "Sunlight is white. Air scatters its blue part in every direction, which is why the whole sky looks blue and the sun a little yellow.",
      facts: [set && ["Sets", clock(new Date(set * 1000))], rise && ["Rises", clock(new Date(rise * 1000))]].filter(Boolean), fun: "The light you see left the sun a little over eight minutes ago.", learn: "colours" });
  },
  showMoon() {
    const date = new Date((this.t || 0) * 1000), { lat, lon } = this.p, m = A.moon(date, lat, lon);
    if (this.view.mode !== "side") this.turnTo(m.az + 4, clamp(m.el * 0.8 + 4, 8, 70), null);
    this.showCard({ art: moonArt(m.illum, m.waxing, lat), title: moonName(m), sub: `${Math.round(m.illum * 100)}% lit · ${this.upWord(m.el).toLowerCase()} in the ${this.dirWord(m.az)}`,
      body: "The moon's shape is the part of its sunlit side that we can see from here. It takes about a month to go through them all.", fun: "It is drawn a little larger here than the real one, which is about as wide as your little fingernail at arm's length.", learn: "stars" });
  },
  showPlanet(q) {
    if (this.view.mode !== "side") this.turnTo(q.az, clamp(q.el * 0.85, 8, 70), 60);
    this.showCard({ art: planetArt(q.name), title: q.name, sub: `Planet · ${this.upWord(q.el).toLowerCase()} in the ${this.dirWord(q.az)}`, body: PLANET[q.name],
      facts: [["Distance", `${Math.round(q.dist * 93).toLocaleString()} million miles`]], fun: "Planets shine steadily. If it twinkles, it is a star.", learn: "stars" });
  },

  // ---------------------------------------------------------------- tap anything
  identify(x, y) {
    const cam = this.lastCam;
    if (!cam || !this.cur) return;
    const W = window.innerWidth, H = window.innerHeight, nx = x / W * 2 - 1, ny = 1 - y / H * 2;
    const m = cam.invVP, q = [0, 1, 2, 3].map((r) => m[r] * nx + m[4 + r] * ny + m[8 + r] * 1 + m[12 + r]);
    const d = [0, 1, 2].map((k) => q[k] / q[3] - cam.pos[k]), dl = Math.hypot(...d), rd = d.map((v) => v / dl);
    const mark = () => { this.markEl?.remove(); this.markEl = h("div", { class: "sky-mark", style: { left: `${x}px`, top: `${y}px` } }); this.ui.append(this.markEl); };
    const pk = this.r.pick(x / W, y / H);
    const date = new Date((this.tDisp ?? this.t) * 1000), { lat, lon } = this.p;
    const sep = (az, el) => { const v = A.dirOf(az, el); return Math.acos(clamp(v[0] * rd[0] + v[1] * rd[1] + v[2] * rd[2], -1, 1)) * 180 / Math.PI; };
    const ground = this.view.mode === "ground", open = pk && pk.T > 0.25 && !pk.land;
    mark();
    if (ground && open) {
      const sun = A.sun(date, lat, lon), moon = A.moon(date, lat, lon);
      if (sun.el > -1 && sep(sun.az, sun.el) < 5) { this.showSun(); this.turn = null; return; }
      if (moon.el > -1 && sep(moon.az, moon.el) < 5) { this.showMoon(); this.turn = null; return; }
      if (sun.el < -5) {
        const near = this.env().planets.filter((p) => p.el > 0).map((p) => [sep(p.az, p.el), p]).sort((a, b) => a[0] - b[0])[0];
        if (near && near[0] < 3) { this.showPlanet(near[1]); this.turn = null; return; }
        if (sun.el < -9 && pk.T > 0.6) { this.showStars(rd, sep, date); return; }
      }
    }
    // a cloud: which layer stands at the height the ray met it?
    if (pk && pk.T < 0.86 && pk.cloud < 400) {
      const z = (cam.pos[2] + rd[2] * pk.cloud - this.zOff()) * 1000;
      const L = [...this.cur.head.layers].map((l) => [Math.max(l.base - z, z - l.top, 0) - 60 * l.cover, l]).sort((a, b) => a[0] - b[0])[0]?.[1];
      if (L) { this.showLayer(L); this.card.querySelector(".sc-h small").append(` · ${far(pk.cloud)} away`); return; }
    }
    if (pk?.land) {
      const p = [cam.pos[0] + rd[0] * pk.ground, cam.pos[1] + rd[1] * pk.ground], la = lat + p[1] / 111.2, lo = lon + p[0] / (111.2 * Math.cos(lat * Math.PI / 180));
      const el = (this.dem?.real ? this.dem.elev : this.cur.head.elev || 0) + this.groundAt(p[0], p[1]) * 1000;
      const city = this.app.nearestCity(la, lo, 14);
      this.showCard({ title: pk.ground < 0.4 ? "The ground at your feet" : city ? `Toward ${city.name}` : `The ground to the ${this.dirWord(Math.atan2(p[0], p[1]) * 180 / Math.PI)}`,
        sub: `${far(pk.ground)} away · ${heightOne(el)} above sea level`, body: "Real terrain, measured from space and from the air, dressed in satellite pictures. Trees stand where the pictures show woods.",
        fun: "Distant hills look blue for the same reason the sky does: the air between you and them scatters blue light toward you.",
        action: pk.ground > 1.5 ? { label: "Stand there", fn: () => this.app.openSky({ lat: la, lon: lo, name: city?.name || null }) } : null });
      return;
    }
    const sunEl = A.sun(date, lat, lon).el;
    this.showCard(sunEl > 6 ? { title: "Clear air", sub: "Nothing between you and space", body: "The blue is sunlight, scattered by air molecules. It is deepest overhead and pales toward the horizon, where you look through far more air and haze.", fun: "From 60,000 feet up, the sky overhead is nearly black at noon.", learn: "colours" }
      : sunEl > -14 ? { title: "Twilight", sub: "The sun is below the horizon", body: "The sun has gone from the ground but still lights the air above you. The blue band rising opposite the sunset is the shadow of the Earth itself.", learn: "colours" }
        : { title: "Night sky", sub: "Clear air", body: "Give your eyes twenty minutes in the dark, and many more stars appear.", learn: "stars" });
  },
  showStars(rd, sep, date) {
    const { lat, lon } = this.p;
    const near = STARS.map((s) => [sep(...Object.values(A.horizontal(s[1], s[2], date, lat, lon))), s]).sort((a, b) => a[0] - b[0])[0];
    const con = async () => {
      await this.loadFigures();
      const c = (this.figureNames || []).map((q) => [sep(...Object.values(A.horizontal(q.ra, q.dec, date, lat, lon))), q]).sort((a, b) => a[0] - b[0])[0]?.[1];
      if (near && near[0] < 3.2) this.showCard({ title: near[1][0], sub: `Star${c ? ` · near ${c.name}` : ""}`, body: near[1][4] || "One of the brightest stars in the night sky.", fun: "Stars twinkle because their light is bent this way and that by moving air.", learn: "stars", action: { label: this.prefs.skyFigures ? "Hide constellations" : "Show constellations", fn: () => this.toggleFigures() } });
      else this.showCard({ title: c ? c.name : "Night sky", sub: c?.en && c.en !== c.name ? `Constellation · the ${c.en}` : "Constellation", body: "Constellations are pictures people have drawn between stars. The stars in one usually have nothing to do with each other: they only line up as seen from here.", learn: "stars", action: { label: this.prefs.skyFigures ? "Hide constellations" : "Show constellations", fn: () => this.toggleFigures() } });
    };
    con();
  },
  toggleFigures() {
    const on = !this.prefs.skyFigures;
    this.prefs.skyFigures = on;
    this.app.savePref("skyFigures", on);
    this.starsBtn.classList.toggle("on", on);
    if (on && A.sun(new Date((this.tDisp ?? this.t) * 1000), this.p.lat, this.p.lon).el > -6) this.say("The constellations come out after dark. Try Stars below.");
    this.dirty = true;
    this.kick();
  },

  // ---------------------------------------------------------------- names in the sky
  // Planets, bright stars, constellations and the towns on the horizon, each beside its place on the screen
  placeMarks(cam) {
    const el = this.marksEl;
    if (!el) return;
    const show = this.view.mode === "ground" && !this.modeAnim && this.prefs.skyNames !== false && !this.intro;
    el.classList.toggle("on", show);
    if (!show) return;
    const W = window.innerWidth, H = window.innerHeight, { lat, lon } = this.p, tm = this.tDisp ?? this.t;
    const key = `${Math.round(tm / 60)}|${this.p.lat}|${this.p.lon}|${this.prefs.skyFigures ? 1 : 0}|${this.figureNames ? 1 : 0}`;
    if (this._mkKey !== key) {
      this._mkKey = key;
      const date = new Date(tm * 1000), sunEl = A.sun(date, lat, lon).el, list = [];
      if (sunEl < -4) for (const p of A.planets(date, lat, lon)) if (p.el > 2 && p.mag < 2) list.push({ k: "planet", n: p.name, az: p.az, el: p.el, w: 0 });
      if (sunEl < -9) for (const s of STARS) { if (s[3] > 1.0 && !s[5]) continue; const q = A.horizontal(s[1], s[2], date, lat, lon); if (q.el > 4) list.push({ k: "star", n: s[0], az: q.az, el: q.el, w: 1 + s[3] }); }
      if (sunEl < -9 && this.prefs.skyFigures) for (const c of this.figureNames || []) { const q = A.horizontal(c.ra, c.dec, date, lat, lon); if (q.el > 6 && c.rank < 3) list.push({ k: "con", n: c.name, az: q.az, el: q.el, w: 4 + c.rank }); }
      // towns: the biggest and nearest within sight, each at its bearing on the horizon
      const towns = [];
      for (const c of this.app.cities || []) {
        const dy = (c.lat - lat) * 111.2, dx = (c.lon - lon) * 111.2 * Math.cos(lat * Math.PI / 180), r = Math.hypot(dx, dy);
        if (r > 3 && r < 90 && c.name !== this.p.name) towns.push({ k: "town", n: c.name, r, az: Math.atan2(dx, dy) * 180 / Math.PI, x: dx, y: dy, w: 2 + r / 25 - Math.log10(Math.max(c.pop, 1000)) * 0.55 });
      }
      towns.sort((a, b) => a.w - b.w);
      const kept = [];
      for (const t of towns) if (kept.length < 9 && kept.every((q) => Math.abs(wrapDeg(q.az - t.az)) > 14)) kept.push(t);
      this.marks = [...list, ...kept].map((q) => ({ ...q, el0: h("span", { class: `mk ${q.k}` }, q.n, q.k === "town" ? h("small", {}, ` ${far(q.r)}`) : null) }));
      el.replaceChildren(...this.marks.map((q) => q.el0));
    }
    const P = cam.vp, starry = this._starry ?? 0, taken = [], up = this.altNow || 0;
    const seen = (this.cur?.head.layers || []).reduce((s, L) => (L.top / 1000 < up ? s * (1 - clamp(L.cover, 0, 1)) : s), 1) > 0.35;      // (the land, from up here)
    for (const q of this.marks) {
      const v = q.k === "town" ? (() => { const z = this.groundAt(q.x, q.y) + 0.05 - (this.curve || 0) * q.r * q.r - cam.pos[2]; const l = Math.hypot(q.x, q.y, z); return [q.x / l, q.y / l, Math.max(z / l, -0.02 - (this.altNow || 0) / q.r)]; })() : A.dirOf(q.az, q.el);
      const X = cam.pos[0] + v[0] * 500, Y = cam.pos[1] + v[1] * 500, Z = cam.pos[2] + v[2] * 500;
      const w = P[3] * X + P[7] * Y + P[11] * Z + P[15];
      const sx = ((P[0] * X + P[4] * Y + P[8] * Z + P[12]) / w * 0.5 + 0.5) * W, sy = (0.5 - (P[1] * X + P[5] * Y + P[9] * Z + P[13]) / w * 0.5) * H;
      let vis = w > 0 && sx > 30 && sx < W - 60 && sy > 60 && sy < H - 150 ? 1 : 0;
      if (q.k !== "town") vis *= starry; else if (!seen) vis = 0;
      const half = (q.n.length * 7.2 + (q.k === "town" ? 42 : 0)) / 2 + 7;
      if (vis && taken.some(([a, b, w2]) => Math.abs(a - sx) < half + w2 && Math.abs(b - sy) < 18)) vis = 0;
      if (vis) taken.push([sx, sy, half]);
      q.el0.style.opacity = vis ? String(Math.min(1, vis)) : "0";
      if (vis) q.el0.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
  },

  // ---------------------------------------------------------------- the options
  toggleMenu() {
    if (this.menu) { this.closeMenu(); return; }
    this.closeCard();
    const app = this.app;
    const sw = (title, sub, on, fn) => {
      const s = h("span", { class: `switch${on ? " on" : ""}` });
      const b = h("button", { class: "lrow", role: "switch", "aria-checked": String(on) }, h("span", { class: "tt" }, h("b", {}, title), h("small", {}, sub)), s);
      b.addEventListener("click", () => { const v = !s.classList.contains("on"); s.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); fn(v); });
      return b;
    };
    const act = (ic, title, sub, fn) => h("button", { class: "lrow", onclick: () => { this.closeMenu(); fn(); } }, h("span", { class: "ic", html: icon(ic, 18) }), h("span", { class: "tt" }, h("b", {}, title), h("small", {}, sub)));
    const srcs = [["auto", "Best"], ...(app.catalog.sky?.models || []).map((m) => [m, m.toUpperCase()]), ["ecmwf_ifs025", "ECMWF"]];
    const hd = this.cur?.head, res = { hrrr: "3 km", rrfs: "3 km", gfs: "25 km" }[hd?.model];
    const from = hd ? `Showing ${hd.source}${res ? `, ${res} detail` : ""}${hd.run ? `, ${hd.run.slice(8, 10)}z run` : ""}${hd.estimated ? " (estimated from humidity)" : ""}.` : "";
    const items = [
      act("camera", "Save a picture", "This view, drawn at its finest", () => this.saveImage()),
      act("clock", "Live sky", "Follows the real time, controls hidden", () => this.ambient(true)),
      h("h6", {}, "Show"),
      sw("Names", "Planets, stars and towns", this.prefs.skyNames !== false, (v) => { this.prefs.skyNames = v; app.savePref("skyNames", v); this.dirty = true; this.kick(); }),
      sw("Constellations", "Lines between the stars", !!this.prefs.skyFigures, () => this.toggleFigures()),
      sw("Sound", "Wind, rain, surf and thunder", !!this.prefs.skySound, (v) => { app.savePref("skySound", v); if (v) this.sound.start().then(() => this.updateSound(), (e) => toastError(e)); else this.sound.stop(); }),
      sw("Measured cloud heights", "Side view: from the nearest airport", this.prefs.skyObs !== false, (v) => { app.savePref("skyObs", v); if (v) this.loadObserved(); this._ovSig = null; this.dirty = true; this.kick(); }),
    ];
    if (window.DeviceOrientationEvent && isTouch()) items.push(sw("Tilt to look around", "Move your phone a little", !!this.prefs.skyTilt, (v) => { app.savePref("skyTilt", v); if (v) this.enableTilt(true); else this.disableTilt(); }));
    const seg = h("div", { class: "seg" }, ...srcs.map(([v, l]) => h("button", { class: v === this.source ? "sel" : "", onclick: () => { this.source = v; app.savePref("skySource", v); this.blocked.clear(); this.onTime(); this.closeMenu(); } }, l)));
    items.push(h("h6", {}, "Clouds from"), seg, h("p", { class: "note" }, `${from} Best picks the finest forecast for the place and hour. ECMWF has no cloud heights of its own here, so those are estimated.`));
    this.menu = h("div", { class: "popover sky-menu panel", role: "dialog", "aria-label": "Sky options" }, ...items);
    this.ui.append(this.menu);
    requestAnimationFrame(() => this.menu?.classList.add("open"));
    this._offMenu = onOutside(this.menu, () => this.closeMenu(), [this.moreBtn]);
  },
  closeMenu() { this._offMenu?.(); const m = this.menu; this.menu = null; if (!m) return; m.classList.remove("open"); setTimeout(() => m.remove(), 220); },

  // nothing but the sky
  bare(on) {
    document.body.classList.toggle("sky-bare", on);
    this.closeCard();
    this.closeMenu();
    if (on) toast("Just the sky", { body: isTouch() ? "Tap to bring the controls back." : "Click or press H to bring the controls back.", ms: 2600 });
  },

  // the forecast for the point, hour by hour: colours the strip and counts its rain
  async loadForecast() {
    const p = this.p;
    this.fc = null;
    try {
      const f = await forecastFor(this.app, p);
      if (this.p !== p) return;
      this.fc = f.hourly;
      this._dayDrawn = null;
      this.renderDay();
    } catch { /* the strip does without */ }
  },
  fcAt(t) {
    const T = this.fc?.time;
    if (!T?.length || t < T[0] - HOUR || t > T[T.length - 1] + HOUR) return -1;
    return clamp(Math.round((t - T[0]) / HOUR), 0, T.length - 1);
  },
};
