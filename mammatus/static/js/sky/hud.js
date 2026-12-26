// The Sky view's controls: one place panel (where you are, the sky in a sentence, what there is to see), one dock (the
// clock, the day to drag the sun along, sunrise, sunset and stars), and a column on the right (your balloon, the side
// view). Methods of SkyView (view.js mixes them in), kept apart from the drawing.
import { h, clamp, isMobile, isTouch, reducedMotion, onOutside } from "../util.js";
import { icon } from "../ui/icons.js";
import * as API from "../api.js";
import { units, fmt } from "../units.js";
import { when, clock, dayKey, weekday, dayName, dayLabel, localHour, zoneOf, zoneGap, seaZone } from "../time.js";
import { CLOUDS, ANVIL, cloudName, layerName } from "../know.js";
import { wxArt, balloonArt } from "../art.js";
import { forecastFor, codeWords } from "../forecast.js";
import * as A from "./astro.js";
import { runTime } from "./data.js";
import { ALT_MAX, DEG, lerp, wrapDeg, glide } from "./camera.js";
import { dirWord, ICY, HOUR, DAY, heightOne, heightRange, skyWords, skyTint, degrees } from "./words.js";
import { toast, toastError } from "../ui/toast.js";

const SLOW = 60, FAST = 2700;          // seconds a second: a minute, and the whole day in half a minute
const SPIN = 3 * HOUR;                 // the wheel's top speed: day and night don't strobe

export const Hud = {
  // ---------------------------------------------------------------- building
  buildUI() {
    // where you are
    this.nameEl = h("b", {}, "");
    this.tempEl = h("span", { class: "tp num" }, "");
    this.starEl = h("button", { class: "closex star", "aria-label": "Save this place", title: "Save this place", html: icon("star", 17), onclick: () => this.app.toggleSave(this.p).then(() => this.renderTitle()) });
    this.thereEl = h("div", { class: "pl-there num" }, "");
    this.wordsEl = h("span", {}, "");
    this.countEl = h("i", { class: "num" }, "");
    this.sayBtn = h("button", { class: "pl-say", "aria-expanded": "false", title: "What you can see", onclick: () => this.openList(!this.listOpen()) }, this.wordsEl, this.countEl);
    this.listEl = h("div", { class: "pl-list", role: "group", "aria-label": "What you can see" });
    this.whyEl = h("div", { class: "pl-why" });
    this.placeEl = h("section", { class: "sky-place panel", "aria-label": "Where you are" },
      h("div", { class: "pl-top" }, h("button", { class: "pl-name", title: "Look somewhere else", onclick: () => (isMobile() && !this.listOpen() ? this.openList(true) : this.app.search.open({ sky: true })) }, this.nameEl, h("span", { html: icon("chevron", 14) })), this.tempEl, this.starEl),
      this.thereEl, this.sayBtn, this.listEl, this.whyEl);
    this.dieBtn = h("button", { class: "sky-die panel", title: "Take me to a sky worth seeing (R)", "aria-label": "Surprise me", onclick: () => this.surprise() }, h("span", { class: "die", html: icon("die", 21) }), h("span", { class: "lb" }, "Surprise me"));
    this.camBtn = h("button", { class: "iconbtn panel", "aria-label": "Postcard", title: "Keep this sky as a postcard (P)", html: icon("camera", 20), onclick: () => this.postcard() });
    this.moreBtn = h("button", { class: "iconbtn panel", "aria-label": "More", title: "More", html: icon("more", 20), onclick: () => this.toggleMenu() });
    // the side view's drawing
    this.ruler = h("div", { class: "sky-ruler", "aria-hidden": "true" });
    this.layersEl = h("div", { class: "sky-layers" });
    this.windEl = h("div", { class: "sky-winds", "aria-hidden": "true" });
    this.obsEl = h("div", { class: "sky-obs", "aria-hidden": "true" });
    this.meEl = h("div", { class: "sky-me", "aria-hidden": "true", html: balloonArt() });
    this.statusEl = h("div", { class: "sky-status", role: "status" });
    this.marksEl = h("div", { class: "sky-marks", "aria-hidden": "true" });
    this.titleCard = h("div", { class: "sky-title", "aria-live": "polite" });
    this.catchEl = h("div", { class: "sky-catch", onclick: () => this.trip?.skip?.() });
    // the column on the right
    this.mapBtn = h("button", { class: "iconbtn panel starmap", "aria-label": "Star map", title: "Star map (C)", html: icon("constellation", 21), onclick: () => this.starMap() });
    this.sideBtn = h("button", { class: "sidebtn panel", title: "A slice through the sky, with heights (G)", onclick: () => this.setMode(this.view.mode === "side" ? "ground" : "side") }, h("span", { html: icon("slice", 19) }), h("b", {}, "Side view"));
    this.altEl = this.buildAlt();
    this.sideCol = h("div", { class: "sky-column" }, this.mapBtn, this.altEl, this.sideBtn);
    this.dockEl = this.buildDock();
    this.ui = h("div", { class: "sky-ui noruler" },
      this.marksEl, this.ruler, this.layersEl, this.windEl, this.obsEl, this.meEl, this.catchEl, this.titleCard,
      h("header", { class: "sky-head" }, this.placeEl, this.dieBtn, h("div", { class: "spacer" }), this.camBtn, this.moreBtn),
      this.sideCol, this.statusEl, this.dockEl);
    document.getElementById("ui").append(this.ui);
    this.app.dockWatch?.(this.dockEl);
    // ruler ticks: every 1,000 ft (labels every 5,000) or every 500 m (labels every 2 km)
    const hu = units().height === "m";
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
    this.bindBalloon();
    this.syncMode();
    this.renderTitle();
    this.renderDay();
  },

  // what goes with where the eye is
  modeNow() { return this.view.mode === "side" ? "side" : (this.alt || 0) > 0.05 ? "fly" : "ground"; },
  syncMode() {
    if (!this.ui) return;
    const m = this.modeNow();
    this.placeKnob();
    if (m === this._modeShown) return;
    this._modeShown = m;
    this.ui.classList.toggle("side", m === "side");
    this.ui.classList.toggle("up", m === "fly");
    this.sideBtn.lastChild.textContent = m === "side" ? "Eye level" : "Side view";
    this.sideBtn.setAttribute("aria-pressed", String(m === "side"));
    this.renderList();          // (what the clouds hid from the ground is in sight from over them)
  },

  // Everything steps back while the view moves by itself or the day plays: 1, all but the dock; 2, all of it.
  hush(level) {
    if (!this.ui || (this._hush || 0) === level) return;
    this._hush = level;
    this.quiet = level === 2;
    this.ui.classList.toggle("hush", level > 0);
    this.ui.classList.toggle("hush2", level > 1);
  },

  // ---------------------------------------------------------------- your balloon
  buildAlt() {
    this.flyBtn = h("button", { class: "fly", title: "Up over the clouds (F)", onclick: () => this.flyUp() }, "Fly");
    this.landBtn = h("button", { class: "land", title: "Back to the treetops (F)", onclick: () => this.flyTo(0) }, "Ground");
    this.altBands = h("div", { class: "bands" });
    this.altKnob = h("div", { class: "knob", html: icon("balloon", 23) });
    this.altTrack = h("div", { class: "at" }, this.altBands, this.altKnob);
    const scale = h("div", { class: "scale", role: "slider", tabindex: "0", "aria-label": "How high you are", "aria-valuemin": "0", "aria-valuemax": String(ALT_MAX * 1000) }, this.altTrack);
    this.altScale = scale;
    const at = (e) => { const r = this.altTrack.getBoundingClientRect(), u = 1 - clamp((e.clientY - r.top) / r.height, 0, 1); return u < 0.03 ? 0 : u * u * ALT_MAX; };
    let from = null, moved = false;
    scale.addEventListener("pointerdown", (e) => { from = e.clientY; moved = false; scale.setPointerCapture(e.pointerId); scale.classList.add("drag"); this.altEl.classList.remove("hint"); e.stopPropagation(); });
    scale.addEventListener("pointermove", (e) => { if (from == null) return; if (!moved && Math.abs(e.clientY - from) < 4) return; moved = true; this.flyTo(at(e), { quick: true }); });
    const end = (e) => {
      if (from == null) return;
      from = null; scale.classList.remove("drag");
      if (moved || e.type === "pointercancel") return;
      // a tap: to just over a layer that is there, else to that height
      const z = at(e), L = (this.cur?.head.layers || []).find((l) => Math.abs(this.altPos(z) - (this.altPos(l.base / 1000) + this.altPos(l.top / 1000)) / 2) < Math.max(4, (this.altPos(l.top / 1000) - this.altPos(l.base / 1000)) / 2 + 2));
      if (L) this.flyTo(L.top / 1000 + 0.4, { look: this.view.mode === "side" ? null : -7 }); else this.flyTo(z);
    };
    scale.addEventListener("pointerup", end);
    scale.addEventListener("pointercancel", end);
    scale.addEventListener("keydown", (e) => {
      const d = { ArrowUp: 0.3, ArrowDown: -0.3, PageUp: 1.5, PageDown: -1.5 }[e.key];
      if (d == null && e.key !== "Home") return;
      e.preventDefault(); e.stopPropagation();
      this.flyTo(e.key === "Home" ? 0 : (this.alt || 0) + d);
    });
    return h("div", { class: "sky-alt panel" }, this.flyBtn, scale, this.landBtn);
  },
  altPos(z) { return Math.sqrt(clamp(z / ALT_MAX, 0, 1)) * 100; },
  // in the slice the balloon itself can be dragged up and down
  bindBalloon() {
    let y0 = null, z0 = 0;
    this.meEl.addEventListener("pointerdown", (e) => { if (this.slice < 1) return; y0 = e.clientY; z0 = this.alt || 0; this.meEl.setPointerCapture(e.pointerId); this.meEl.classList.add("drag"); e.stopPropagation(); });
    this.meEl.addEventListener("pointermove", (e) => {
      if (y0 == null || !this.lastCam) return;
      const H = this.r.H / this.r.dpr, y = (z) => { const m = this.lastCam.vp, w = m[11] * z + m[15]; return (0.5 - (m[9] * z + m[13]) / w / 2) * H; };
      this.flyTo(clamp(z0 - (e.clientY - y0) / Math.max(1, y(0) - y(1)), 0, ALT_MAX), { quick: true });
    });
    const end = () => { y0 = null; this.meEl.classList.remove("drag"); };
    this.meEl.addEventListener("pointerup", end);
    this.meEl.addEventListener("pointercancel", end);
  },
  // up to just over the lowest clouds with anything above them to see; into plain air on a clear day
  flyUp() {
    const L = [...(this.cur?.head.layers || [])].filter((l) => !ICY.has(l.genus) && l.cover > 0.08 && l.top / 1000 > (this.altNow || 0) - 0.2).sort((a, b) => a.top - b.top)[0];
    this.flyTo(L ? clamp(L.top / 1000 + 0.45, 0.8, ALT_MAX) : Math.max(2.1, (this.alt || 0) + 2), { look: this.view.mode === "side" ? null : -6 });
  },
  placeKnob() {
    if (!this.altKnob) return;
    const z = this.alt || 0, up = z >= 0.05, txt = up ? heightOne(z * 1000) : "Fly";
    if (this._dayDrawn && this._momentDip !== Math.round(this.dip() * 6)) this.renderMoments();      // (up there the sun sets later)
    this.altKnob.style.bottom = `${this.altPos(z)}%`;
    if (this.flyBtn.textContent !== txt) { this.flyBtn.textContent = txt; this.altEl.classList.toggle("up", up); }
    this.altScale.setAttribute("aria-valuenow", String(Math.round(z * 1000)));
    this.altScale.setAttribute("aria-valuetext", up ? heightOne(z * 1000) : "On the ground");
  },

  // ---------------------------------------------------------------- the dock
  buildDock() {
    this.timeEl = h("b", { class: "num" }, "");
    this.dayBtnText = h("span", {}, "Today");
    this.playBtn = h("button", { class: "play", "aria-label": "Play the day", title: "Play (Space)", html: icon("play", 21), onclick: () => this.toggleLapse() });
    this.clockBtn = h("button", { class: "clk", "aria-haspopup": "dialog", title: "Another day", onclick: () => this.toggleDays() }, this.timeEl, h("small", {}, this.dayBtnText, h("i", { html: icon("chevron", 12) })));
    this.nowBtn = h("button", { class: "nowb", title: "Back to now (N)", onclick: () => this.goMoment("now") }, "Now");
    const mo = (id, name, ic, key) => h("button", { class: "mo", "data-id": id, title: name, onclick: () => this.goMoment(id) }, h("span", { html: icon(ic, 21) }), h("b", {}, name), h("small", { class: "num" }, ""));
    this.momentsEl = h("div", { class: "moments", role: "group", "aria-label": "Jump to" }, mo("rise", "Sunrise", "sunrise"), mo("set", "Sunset", "sunset"), mo("dark", "Stars", "stars"));
    const sp = (v, t, tip) => h("button", { "data-v": v, title: tip, onclick: () => this.setRate(v) }, t);
    this.speedEl = h("div", { class: "speeds seg", role: "group", "aria-label": "How fast" }, sp("slow", "Clouds", "A minute a second"), sp("fast", "Whole day", "45 minutes a second"));
    this.strip = h("div", { class: "strip", role: "slider", tabindex: "0", "aria-label": "Time" });
    this.stripArt = h("div", { class: "art" });
    this.stripMarks = h("div", { class: "smarks", "aria-hidden": "true" });
    this.thumb = h("div", { class: "sunknob" });
    this.strip.append(this.stripArt, this.stripMarks, this.thumb);
    this.bindStrip();
    return h("section", { class: "sky-dock panel", "aria-label": "Time" },
      h("div", { class: "dk-top" }, this.playBtn, this.clockBtn, this.nowBtn, this.momentsEl, this.speedEl), this.strip);
  },

  // Drag the sun along the day. Let go with speed, and it rolls on for a couple of seconds, into the next day or night
  // if it gets that far; a touch stops it.
  bindStrip() {
    let drag = false, last = null, v = 0;
    const at = (e) => { const r = this.strip.getBoundingClientRect(); return lerp(this.d0, this.d1, clamp((e.clientX - r.left) / r.width, 0, 1)); };
    const move = (e) => {
      const t = at(e), now = performance.now();
      if (last && now > last.now) v = lerp(v, (t - last.t) / (now - last.now) * 1000, 0.35);
      last = { t, now };
      this.setTime(Math.round(t / 60) * 60, { drag: true });
    };
    this.strip.addEventListener("pointerdown", (e) => { drag = true; this.spin = null; last = null; v = 0; this.dragging = true; this.strip.setPointerCapture(e.pointerId); this.strip.classList.add("drag"); this.stopLapse(); this.film = null; move(e); });
    this.strip.addEventListener("pointermove", (e) => { if (drag) move(e); });
    const end = () => {
      if (!drag) return;
      drag = false; this.dragging = false; this.strip.classList.remove("drag");
      // (a flick, not a hand that puts it down: that is 60 to 140 px a second at most, a flick 600 and more)
      const px = Math.abs(v) / ((this.d1 - this.d0) / Math.max(1, this.strip.clientWidth));
      if (last && performance.now() - last.now < 50 && px > 300 && !reducedMotion()) { this.spin = { v: clamp(v, -SPIN, SPIN) }; this.kick(); }
      else this.prefetch();
    };
    this.strip.addEventListener("pointerup", end);
    this.strip.addEventListener("pointercancel", end);
    this.strip.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      this.nudge(d * (e.shiftKey ? 5 : 60));
    });
  },
  stepSpin(dt) {
    const s = this.spin;
    if (!s) return false;
    const [lo, hi] = this.timeRange(), t = (this.free ?? this.t) + s.v * dt;
    // (at the ends of the forecast it slows like a soft drawer)
    const room = s.v > 0 ? hi - t : t - lo;
    s.v *= Math.exp(-dt / (room < 4 * HOUR ? 0.25 : 0.75));
    if (t >= hi - 60 && !s.told) { s.told = true; this.say("That's as far as the forecast goes.", 3500); }
    this.setTime(clamp(t, lo, hi), { drag: true, keep: true });
    if (Math.abs(s.v) < 240 || t <= lo || t >= hi) { this.spin = null; this.prefetch(); this.onTime(); }
    return true;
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
    if (!keep) { this.stopLapse(); this.film = null; this.spin = null; this.watching = null; }
    if (drag && t === this.free) return;
    this.free = t;
    this.moment = null;
    this.onTime({ sweep });
    this.renderTime();
  },
  nudge(min) { this.setTime((this.free ?? this.t) + min * 60); },

  // the place's own clock
  setZone() {
    const had = this.tz;
    this.tz = this.p.tz || zoneOf(this.p) || (this.p.sea ? seaZone(this.p.lon) : null) || undefined;
    if (had !== this.tz) { this._days = null; this._dayDrawn = null; this._timeShown = null; }
  },
  // midnight before t and the next one, on that clock
  dayOf(t) {
    const tz = this.tz, key = dayKey(new Date(t * 1000), tz);
    this._days ||= new Map();
    let d = this._days.get(key);
    if (d) return d;
    const q = 900;
    let a = Math.floor(t / q) * q;
    a -= localHour(new Date(a * 1000), tz) * HOUR;
    while (dayKey(new Date((a - q) * 1000), tz) === key) a -= q;
    while (dayKey(new Date(a * 1000), tz) !== key) a += q;
    let b = a + 23 * HOUR;
    while (dayKey(new Date(b * 1000), tz) === key) b += q;
    d = { key, a, b };
    this._days.set(key, d);
    if (this._days.size > 40) this._days.delete(this._days.keys().next().value);
    return d;
  },
  // what the strip runs over: midnight to midnight by day, noon to noon after dark, so that a night is one piece
  rangeOf(t) {
    const d = this.dayOf(t);
    if (!this.nightStrip) return { key: d.key, a: d.a, b: d.b, day: d };
    const mid = (x) => (x.a + x.b) / 2, noon = mid(d);
    if (t >= noon) { const n = this.dayOf(d.b + 60); return { key: `n${d.key}`, a: noon, b: mid(n), day: d, next: n }; }
    const p = this.dayOf(d.a - 60);
    return { key: `n${p.key}`, a: mid(p), b: noon, day: p, next: d };
  },
  elAt(t) { return A.sun(new Date(t * 1000), this.p.lat, this.p.lon).el; },

  renderDay() {
    if (!this.ui || !this.p) return;
    const t = this.free ?? this.t ?? Date.now() / 1000, el = this.elAt(t);
    if (!this.dragging && !this.spin) this.nightStrip = this.nightStrip ? el < -2 : el < -8;
    const d = this.rangeOf(t), key = `${d.key}|${this.p.lat}|${this.p.lon}|${this.tz}|${this.fc ? 1 : 0}|${this.passes?.length || 0}`;
    if (this._dayDrawn === key) return;
    const slid = this._dayDrawn && this._dayDrawn.split("|").slice(1, 3).join() === key.split("|").slice(1, 3).join() && this._dayDrawn.split("|")[0] !== d.key;
    this._dayDrawn = key;
    this.d0 = d.a; this.d1 = d.b; this.range = d;
    const { lat, lon } = this.p, span = d.b - d.a, tz = this.tz;
    // the colour of each part of the day, greyed where the forecast is cloudy
    const cloud = (x) => { const i = this.fcAt(x); return i < 0 ? 0 : (this.fc.cloud[i] ?? 0) / 100; };
    const stops = [], N = 72;
    for (let i = 0; i <= N; i++) { const x = d.a + span * i / N; stops.push(`${skyTint(this.elAt(x), cloud(x))} ${(i / N * 100).toFixed(1)}%`); }
    // the sun's path over the horizon, the moon's by night, and what falls from the sky
    const trace = (f) => { let p = "", on = false; for (let i = 0; i <= 96; i++) { const x = d.a + span * i / 96, y = f(x); if (y == null) { on = false; continue; } p += `${on ? "L" : "M"}${(i / 96 * 1000).toFixed(1)} ${y.toFixed(1)}`; on = true; } return p; };
    const sunPath = trace((x) => this.sunY(this.elAt(x)));
    const moonPath = this.nightStrip ? trace((x) => { const m = A.moon(new Date(x * 1000), lat, lon); return m.el > -2 ? this.sunY(m.el) : null; }) : "";
    let rain = "";
    if (this.fc) for (let x = Math.ceil(d.a / HOUR) * HOUR; x < d.b; x += HOUR) {
      const i = this.fcAt(x), mm = i < 0 ? 0 : this.fc.rain[i] || 0;
      if (mm > 0.05) { const hh = clamp(3 + 9 * Math.log10(1 + mm * 3), 3, 16); rain += `<rect x="${((x - HOUR - d.a) / span * 1000 + 4).toFixed(1)}" y="${(60 - hh).toFixed(1)}" width="${(HOUR / span * 1000 - 8).toFixed(1)}" height="${hh.toFixed(1)}" rx="2" class="${(this.fc.snow[i] || 0) > 0 ? "sn" : "rn"}"/>`; }
    }
    this.stripArt.style.background = `linear-gradient(90deg, ${stops.join(",")})`;
    this.stripArt.innerHTML = `<svg viewBox="0 0 1000 60" preserveAspectRatio="none"><line x1="0" x2="1000" y1="31" y2="31" class="hz"/><path d="${sunPath}" class="sp"/>${moonPath ? `<path d="${moonPath}" class="mp"/>` : ""}${rain}</svg>`;
    // the hours, inside it
    const marks = [], at = (x) => `${(x - d.a) / span * 100}%`;
    for (let x = Math.ceil(d.a / HOUR) * HOUR; x <= d.b; x += HOUR) {
      const hr = localHour(new Date(x * 1000), tz);
      if (hr % 6 === 0 && x > d.a + HOUR && x < d.b - HOUR) marks.push(h("span", { style: { left: at(x) } }, hr === 12 ? "Noon" : hr === 0 ? "Midnight" : clock(new Date(x * 1000), tz).replace(":00", "")));
    }
    // by night: when it is fully dark, when the moon comes and goes, when the station passes
    if (this.nightStrip) {
      const pic = (x, ic, tip) => x > d.a && x < d.b && marks.push(h("em", { style: { left: at(x) }, title: tip, html: icon(ic, 13) }));
      const mUp = (x) => A.moon(new Date(x * 1000), lat, lon).el > 0;
      for (let x = d.a, was = mUp(x); x < d.b; x += 900) { const up = mUp(x + 900); if (up !== was) pic(x + 450, up ? "moonrise" : "moonset", up ? "The moon rises" : "The moon sets"); was = up; }
      for (const p of this.passes || []) if (p.main) pic(p.t0, "iss", "The space station passes");
    }
    this.stripMarks.replaceChildren(...marks);
    if (slid && !reducedMotion()) { this.stripMarks.animate?.([{ opacity: 0 }, { opacity: 1 }], 600); this.stripArt.animate?.([{ opacity: 0.35 }, { opacity: 1 }], 600); }
    this.renderMoments();
    this.renderTime();
  },
  sunY(el) { return 31 - (el > 0 ? 23 * Math.sin(Math.min(el, 90) * DEG) ** 0.8 : -15 * Math.sin(Math.min(-el, 90) * DEG) ** 0.8); },

  renderTime() {
    if (!this.ui || this.t == null || !this.p) return;
    const t = this.tDisp ?? this.free ?? this.t, min = Math.round(t / 60), key = `${min}|${this.p.lat}|${this.p.lon}|${this.tz}|${this.lapse?.rate || 0}`;
    if (this._timeShown === key && this._dayDrawn) return;
    this._timeShown = key;
    if (!this.range || t < this.d0 || t >= this.d1 || (!this.dragging && !this.spin && (this.nightStrip ? this.elAt(t) > -2 : this.elAt(t) < -8) !== false && this.nightStrip !== (this.nightStrip ? this.elAt(t) < -2 : this.elAt(t) < -8))) {
      // (the strip is of another day, or turns over into the night: drawn again, and the clock with it)
      if (!this._turning) { this._turning = true; this._dayDrawn = null; this._timeShown = null; this.renderDay(); this._turning = false; return; }
    }
    const date = new Date(min * 60000), el = this.elAt(t), tz = this.tz, now = Date.now() / 1000;
    this.timeEl.textContent = clock(date, tz);
    const d = this.dayOf(t), today = this.dayOf(now), tomorrow = this.dayOf(today.b + 60);
    const night = el < -8 && this.range.next;
    this.dayBtnText.textContent = this.lapse && !this.lapse.film ? (this.lapse.rate === SLOW ? "a minute a second" : "45 min a second")
      : this.moment === "now" && Math.abs(t - now) < 120 ? "Now" : night && this.range.day.key === today.key ? "Tonight" : d.key === today.key ? "Today" : d.key === tomorrow.key ? "Tomorrow" : dayLabel(new Date((d.a + 12 * HOUR) * 1000), tz);
    this.nowBtn.classList.toggle("on", Math.abs(t - now) > 90 && !this.lapse);
    const x = clamp((t - this.d0) / (this.d1 - this.d0), 0, 1);
    this.thumb.style.left = `${x * 100}%`;
    this.thumb.style.top = `${this.sunY(el) / 60 * 100}%`;
    const up = el > -1.5;
    if (this._knobUp !== up) { this._knobUp = up; this.thumb.className = `sunknob ${up ? "sun" : "moon"}`; }
    for (const b of this.momentsEl.children) b.classList.toggle("sel", b.dataset.id === this.moment);
    this.strip.setAttribute("aria-valuemin", "0");
    this.strip.setAttribute("aria-valuemax", String(Math.round((this.d1 - this.d0) / 60)));
    this.strip.setAttribute("aria-valuenow", String(Math.round((t - this.d0) / 60)));
    this.strip.setAttribute("aria-valuetext", when(date, tz));
    this.renderThere(t);
    const dark = el < -6;
    if (this._dark !== dark) { this._dark = dark; this.ui.classList.toggle("dark", dark); this.mapBtn.tabIndex = dark || this.starry ? 0 : -1; }
  },
  // abroad: their clock and yours; everywhere: how warm it is at the hour on show
  renderThere(t = this.tDisp ?? this.free ?? this.t) {
    const date = new Date(t * 1000), i = this.fcAt(t), T = i < 0 ? null : this.fc.temp[i];
    this.tempEl.textContent = degrees(T);
    const gap = this.tz ? zoneGap(date, this.tz) : 0;
    this.thereEl.textContent = gap ? `${clock(date, this.tz)} there · ${clock(date)} yours` : "";
  },

  // ---------------------------------------------------------------- sunrise, sunset, stars
  // How far the horizon you see lies under the level one (degrees): up high the sun sets later
  // (while you are on the way somewhere: from the height you will be at)
  dip() { const z = Math.max(0, (this.arrival ? this.arrival.to?.alt : this.alt) || 0); return Math.acos(6371 / (6371 + z)) / DEG; },
  // The next one of each, from the day on show: { id, t (when it happens), from, rest, miss } with `miss` the words for
  // when there is none in the days we have, and t then the nearest thing to it
  momentAt(id, from = null) {
    const { lat, lon } = this.p, now = Date.now() / 1000, day = this.dayOf(this.free ?? this.t ?? now), today = this.dayOf(now);
    from ??= day.key === today.key ? now - (id === "dark" ? 0 : 600) : day.a + (id === "dark" ? 12 * HOUR : 0);
    const hz = -0.27 - this.dip(), [lo, hi] = this.timeRange();
    if (id === "dark") {
      if (this.elAt(from) < -14.5) return { id, t: from };
      const t = A.sunCrossing(from, lat, lon, -15, false, 26 * HOUR);
      if (t && t < hi) return { id, t: t + 1200 };
      // no full darkness: the darkest it gets
      let best = from, low = 90;
      for (let x = from; x < from + DAY; x += 600) { const e = this.elAt(x); if (e < low) { low = e; best = x; } }
      return { id, t: Math.min(best, hi), miss: low > -0.3 ? "The sun doesn't set here at this time of year. This is the lowest it gets." : "It doesn't get fully dark here at this time of year. This is the darkest it gets." };
    }
    const up = id === "rise", t = A.sunCrossing(from, lat, lon, hz, up, 26 * HOUR);
    if (t && t < hi) {
      const later = up ? 0 : Math.max(0, t - (A.sunCrossing(t - 2 * HOUR, lat, lon, -0.27, false, 3 * HOUR) || t));
      return { id, t, later };
    }
    // the sun stays up, or stays down: as near as the day comes to it
    let best = from, near = -90, low = 90;
    for (let x = from; x < from + DAY; x += 600) { const e = this.elAt(x); if (e > near) { near = e; best = x; } if (e < low) low = e; }
    const down = near < -0.27;
    if (!down) for (let x = from; x < from + DAY; x += 600) if (this.elAt(x) === low) best = x;
    let back = null;
    for (let k = 1; k < 190 && !back; k++) { const c = A.sunCrossing(from + k * DAY, lat, lon, -0.27, true, 26 * HOUR); if (c) back = c; }
    const until = back ? ` until ${dayLabel(new Date(back * 1000), this.tz).replace(/^\w+, /, "")}` : "";
    return { id, t: Math.min(best, hi), miss: down ? `The sun stays down here${until}. This is noon, as bright as it gets.` : `The sun doesn't set here${until}. This is the lowest it gets.` };
  },
  renderMoments() {
    this._momentDip = Math.round(this.dip() * 6);
    for (const b of this.momentsEl.children) { const m = this.momentAt(b.dataset.id); b.lastChild.textContent = m.miss ? "" : clock(new Date(m.t * 1000), this.tz); }
  },

  // Played, not jumped to: a second and a half to where the color begins, then twelve seconds of real light, resting
  // where it is best. From the height you are at; in the side view, in the slice.
  async goMoment(id, { at = null, quiet = false } = {}) {
    this.closeCard();
    const again = !!this.film && this.film.id === id;
    this.stopLapse();
    this.spin = null; this.watching = null;
    if (id !== "now") this.leaveCloser();
    const film = (this.film = { id });
    if (id === "now") { this.setTime(Date.now() / 1000, { sweep: true }); this.film = null; this.moment = "now"; this.renderTime(); return; }
    // (tapped again while it plays: to the end of it)
    if (again && this._until) { const t = this._until; this._until = null; this.setTime(t, { sweep: true }); this.moment = id; this.renderTime(); return; }
    this._until = null;
    const m = this.momentAt(id, at), { lat, lon } = this.p, side = this.view.mode === "side";
    const hz = -0.27 - this.dip(), low = id !== "dark" && !m.miss;
    if (!low) {
      this.setTime(m.t, { sweep: true });
      this.film = null;
      this.moment = id;
      if (!side) {
        const date = new Date(m.t * 1000), s = A.sun(date, lat, lon);
        if (id === "dark") { const b = this.bestOfNight(date); this.turnTo(b.az, b.el, 84, 2400); }
        else this.turnTo(s.az + 12, this.lookFor(72), 72, 1600);
      }
      this.renderTime();
      if (m.miss) this.say(m.miss, 9000); else if (!quiet) this.outlook(id);
      return;
    }
    // the sun's place at rest, a third of the way in from the edge; the horizon in the free part of the picture
    const cross = (el, up, t0) => A.sunCrossing(t0, lat, lon, el, up, 5 * HOUR);
    const start = id === "set" ? cross(hz + 3.4, false, m.t - 3 * HOUR) || m.t - 1500 : cross(hz - 6.5, true, m.t - 4 * HOUR) || m.t - 2400;
    if (!side) {
      const s = A.sun(new Date(m.t * 1000), lat, lon), third = Math.min(14, Math.atan(Math.tan(35 * DEG) * this.r.W / this.r.H) / DEG / 3);
      this.turnTo(s.az + (wrapDeg(this.view.heading - s.az) > 0 ? third : -third), this.lookFor(70), 70, 1500);
    }
    this.setTime(start, { sweep: true });
    this.film = film;
    this.sweepTo = performance.now() + 1500;
    this.moment = id;
    this.renderTime();
    await this.arrived();
    if (this.film !== film || !this.isOpen) return;
    // resting: with the sun some way under the horizon where cloud is there to catch its last light, on it where not
    const L = this.cur?.head.layers || [], hi = Math.max(0, ...L.filter((l) => l.base > 5500).map((l) => l.cover)), mid = Math.max(0, ...L.filter((l) => l.base > 2000 && l.base <= 5500).map((l) => l.cover));
    const under = hi > 0.12 ? 2.1 : mid > 0.12 ? 1.5 : -0.35;
    const rest = cross(hz - under, id === "rise", m.t - 1.5 * HOUR) || m.t;
    const span = Math.max(300, rest - start);
    this._until = rest;
    if (reducedMotion()) { this.setTime(rest, { keep: true }); this.moment = id; this.film = null; this.outlook(id, m.later); return; }
    this.lapse = { film, rate: span / 12, from: start, until: rest, t: 0, wait: 0, done: () => { this.film = null; this._until = null; } };
    if (!quiet) this.outlook(id, m.later, rest);         // (what to expect of it, before it is over)
    this.syncPlay();
    this.kick();
  },
  // toward the heart of the Milky Way if it is up, else Orion, else the brightest part of the season
  bestOfNight(date) {
    const { lat, lon } = this.p, best = [[266.4, -29], [83.8, -1], [305, 40], [161, -59], [200, 20]].map(([ra, dec]) => A.horizontal(ra, dec, date, lat, lon)).find((q) => q.el > 12 && q.el < 72) || { az: lat > 0 ? 180 : 0, el: 35 };
    return { az: best.az, el: clamp(best.el * 0.8, 24, 50) };
  },

  // the next one of a moment (or the one of the day that holds a time): how the rest of the app sends you here
  goTo(id, at = null) { this.goMoment(id, { at: at ? this.dayOf(at).a + (id === "dark" ? 12 * HOUR : 0) : Date.now() / 1000 }); },

  // what to expect of a sunset, a sunrise or a night of stars, once that moment's clouds are in
  async outlook(id, later = 0, rest = 0) {
    const p = this.p, soon = id === "set" && this.t - Date.now() / 1000 < 22 * HOUR && this.t > Date.now() / 1000 - 1800 && !this.visit;
    // (tonight's sunset is judged by the same rule as the notices of good skies: by the cloud far off along the way its
    // light comes, too)
    const asked = soon ? Promise.race([API.get(`/sky/outlook?lat=${p.lat}&lon=${p.lon}`, { quiet: true }).catch(() => null), new Promise((r) => setTimeout(r, 4000, null))]) : null;
    await this.arrived();
    const far = (await asked)?.sunset;
    if (!this.isOpen || this.p !== p || !this.cur) return;
    const L = this.cur.head.layers || [], lowC = 1 - L.filter((l) => l.base < 3000).reduce((a, l) => a * (1 - l.cover), 1), highC = Math.max(0, ...L.filter((l) => l.base >= 3000).map((l) => l.cover));
    const up = (this.altNow || 0) * 1000, over = L.filter((l) => l.top < up).reduce((a, l) => a * (1 - l.cover), 1) < 0.5;
    // the cloud there is most of, low down and high up, by its name
    const most = (list, or) => { const q = [...list].sort((a, b) => b.cover - a.cover)[0]; return q ? (q.anvil ? "The anvil of a storm" : cloudName(q.genus, or)) : or; };
    const below = most(L.filter((l) => l.base < 3000), "Low cloud"), above = most(L.filter((l) => l.base >= 3000), "High cloud");
    let s = "", good = false;
    if (id === "set" || id === "rise") {
      const w = id === "set" ? "sunset" : "sunrise";
      if (over) s = `Above the clouds, every ${w} is clear.`;
      else if (lowC > 0.85) s = `${below} will probably hide this ${w}.`;
      else if (far && far.odds >= 0.6) { s = `This could be a colorful one: ${above.toLowerCase()} up there, and clear far to the ${dirWord(far.az)}.`; good = true; }
      else if (far && far.odds >= 0.35) s = "Some color is likely.";
      else if (far && highC > 0.25 && far.way > 45) s = `${above} is there to catch the light, but it is cloudy far to the ${dirWord(far.az)}, where the light comes from. Some color at most.`;
      else if (highC > 0.25 && lowC < 0.4) s = `This could be a colorful one: ${above.toLowerCase()} catches the light after the sun has left the ground.`;
      else if (highC > 0.12 || (lowC > 0.2 && lowC < 0.6)) s = "A good mix of cloud and clear sky: some color is likely.";
      else s = `A clear, simple ${w}: gold at the horizon, deep blue above.`;
      if (later > 100) s += ` Up here the sun sets ${Math.round(later / 60)} minutes later.`;
    } else if (id === "dark") {
      const mo = A.moon(new Date(this.t * 1000), p.lat, p.lon), all = over ? 0 : 1 - L.reduce((a, l) => a * (1 - l.cover), 1);
      if (all > 0.6) { this.cloudyNight?.(); return; }
      s = all > 0.35 ? "Stars between the clouds." : mo.el > 0 && mo.illum > 0.25 ? "Clear, with a bright moon: it hides the faintest stars." : "Clear and dark: a good night for stars.";
      good = all <= 0.2 && !(mo.el > 0 && mo.illum > 0.25);
    }
    if (s) this.say(s, rest ? 14000 : 8000, good && this.app.offerGoodSkies ? this.app.offerGoodSkies(this.p) : null);
  },
  // resolves when the picture shows the time that was asked for
  arrived() { return new Promise((res) => { const t0 = performance.now(); const f = () => { if (!this.isOpen || performance.now() - t0 > 9000 || (this.atTarget() && !this.tAnim && !this.loading)) res(); else setTimeout(f, 60); }; f(); }); },

  // ---------------------------------------------------------------- playing the day
  toggleLapse() { if (this.lapse) { this.stopLapse(); this.film = null; } else this.startLapse(); },
  startLapse() {
    this.film = null;
    this.closeCard();
    this.closeDays();
    this.spin = null;
    const [lo, hi] = this.timeRange();
    if ((this.free ?? this.t) > hi - 0.5 * HOUR) this.free = lo + 3 * HOUR;
    this.free ??= this.t;
    this.lapse = { rate: this.prefs.skySlow !== false ? SLOW : FAST, wait: 0 };
    this.moment = null;
    this.lastInteract = performance.now();
    this.syncPlay();
    this.prefetch();
    this.kick();
  },
  setRate(v) {
    this.app.savePref("skySlow", v === "slow");
    this.prefs.skySlow = v === "slow";
    if (this.lapse && !this.lapse.film) this.lapse.rate = v === "slow" ? SLOW : FAST;
    this.syncPlay();
  },
  syncPlay() {
    if (!this.ui) return;
    const on = !!this.lapse, user = on && !this.lapse.film;
    this.playBtn.innerHTML = icon(on ? "pause" : "play", 21);
    this.playBtn.setAttribute("aria-label", on ? "Pause" : "Play the day");
    if (!on) this.playBtn.classList.remove("buffering");
    this.dockEl.classList.toggle("playing", user);
    this.ui.classList.toggle("film", on && !user);
    for (const b of this.speedEl.children) b.classList.toggle("sel", b.dataset.v === (this.prefs.skySlow !== false ? "slow" : "fast"));
    this._timeShown = null;
    this.renderTime();
  },
  stopLapse() {
    if (!this.lapse) return;
    this.lapse = null;
    if (this.watching?.path) this.watching = null;
    this.syncPlay();
    this.onTime();
  },

  // the ten days there is a sky for, each with its weather
  toggleDays() {
    if (this.daysPop) { this.closeDays(); return; }
    this.closeCard(); this.closeMenu();
    const now = Date.now() / 1000, [, hi] = this.timeRange(), rows = [], here = this.dayOf(this.free ?? this.t).key, tz = this.tz;
    for (let x = this.dayOf(now).a, k = 0; x < hi && k < 10; k++) {
      const o = this.dayOf(x + 60), noon = new Date((o.a + 12 * HOUR) * 1000), f = this.fcDays?.find((q) => q.key === o.key);
      rows.push(h("button", { class: `sd-r${o.key === here ? " sel" : ""}`, "aria-pressed": String(o.key === here), onclick: () => { this.closeDays(); this.goDay(o); } },
        h("b", {}, k === 0 ? "Today" : k === 1 ? "Tomorrow" : dayName(noon, tz)), f ? h("span", { class: "wx", html: wxArt(f.code, false, 28), title: codeWords(f.code) }) : h("span", {}),
        f ? h("small", { class: "num" }, degrees(f.hi), h("i", {}, ` ${degrees(f.lo)}`)) : null));
      x = o.b;
    }
    this.daysPop = h("div", { class: "popover sky-days panel", role: "dialog", "aria-label": "Days" }, ...rows);
    this.ui.append(this.daysPop);
    requestAnimationFrame(() => this.daysPop?.classList.add("open"));
    this._offDays = onOutside(this.daysPop, () => this.closeDays(), [this.clockBtn]);
  },
  closeDays() { this._offDays?.(); const m = this.daysPop; this.daysPop = null; if (!m) return false; this._putAway = performance.now(); m.classList.remove("open"); setTimeout(() => m.remove(), 200); return true; },
  goDay(o) {
    // the same time of day, on that day
    const t = (this.free ?? this.t), was = this.dayOf(t), [lo, hi] = this.timeRange();
    this.setTime(clamp(o.a + clamp(t - was.a, 0, o.b - o.a - 60), lo, hi), { sweep: true });
  },

  // ---------------------------------------------------------------- words
  // a line above the dock; `action`: { label, fn } beside it
  say(text, ms = 7000, action = null) {
    if (!this.statusEl) return;
    this._said = text;
    this.statusEl.replaceChildren(h("span", {}, text), ...[].concat(action || []).map((a) => h("button", { class: "link", onclick: () => { this.hushSay(); a.fn(); } }, a.label)));
    this.statusEl.classList.add("on");
    this.statusEl.classList.remove("err", "busy");
    clearTimeout(this._sayT);
    this._sayT = setTimeout(() => this.hushSay(), ms);
  },
  hushSay() { clearTimeout(this._sayT); this._said = null; this.renderStatus(); },
  renderStatus(msg) {
    if (!this.statusEl || (this._said && !msg)) return;
    if (msg) this.statusEl.textContent = msg;
    this.statusEl.classList.toggle("on", !!msg);
    this.statusEl.classList.toggle("err", !!msg);
  },

  renderTitle() {
    if (!this.placeEl || !this.p) return;
    const saved = this.app.savedPoint?.(this.p);
    this.nameEl.textContent = saved?.name || this.p.name || "This spot";
    this.starEl.innerHTML = icon(saved ? "starFill" : "star", 17);
    this.starEl.classList.toggle("on", !!saved);
    this.starEl.setAttribute("aria-label", saved ? "Remove from your places" : "Save this place");
    this.starEl.title = saved ? "One of your places" : "Save this place";
    const hd = this.cur?.head, date = new Date((this.t || Date.now() / 1000) * 1000), { lat, lon } = this.p;
    this.wordsEl.textContent = hd ? skyWords(hd, A.sun(date, lat, lon).el, A.moon(date, lat, lon), { ...this.standsOut(), up: (this.altNow || 0) * 1000 }) : this.failed ? "The clouds for this hour couldn't be fetched." : this.arrival || !this.visible ? "Building the sky from the forecast…" : "The clouds aren't in yet.";
    this.renderSources();
  },
  sources() {
    const hd = this.cur?.head;
    if (!hd) return "";
    const land = this.dem?.real && this.dem.attribution ? ` · Terrain: ${this.dem.attribution.split(" (")[0]}` : "";
    return `Sky: ${hd.source}${hd.run ? ` ${hd.run.slice(8, 10)}z` : ""} · ${hd.attribution}${hd.estimated ? " · estimated" : ""}${land}${this.land?.attribution ? ` · Land: ${this.land.attribution}` : ""}${this.dem?.cover?.attribution ? ` · ${this.dem.cover.attribution.replace(/ \(.*/, "")}` : ""}`;
  },
  renderSources() { if (this.app.attrib) this.app.attrib.textContent = this.sources(); },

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
    this.layerTags = hd.layers.map((L, i) => {
      const el = h("button", { class: `sky-tag g-${L.genus}`, style: { "--i": i }, title: (L.anvil ? ANVIL : CLOUDS[L.genus])?.like || "", onclick: (e) => { e.stopPropagation(); this.showLayer(L); } },
        h("i", {}), h("b", {}, layerName(L)), h("small", {}, `${heightRange(L.base, L.top)}${this.cur.head.mam && (L.anvil || L.genus === "Cb") ? " · mammatus" : ""}`));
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
    // the clouds along the balloon's scale
    this.altBands.replaceChildren(...hd.layers.map((L) => {
      const a = this.altPos(L.base / 1000), b = this.altPos(L.top / 1000);
      return h("i", { class: `band g-${L.genus}`, title: `${layerName(L)}: fly over it`, style: { bottom: `${a}%`, height: `${Math.max(3, b - a)}%`, opacity: String(0.45 + 0.55 * L.cover) } });
    }));
    this.placeKnob();
    this.renderList();
    this.renderTitle();
  },

  // ---------------------------------------------------------------- the menu
  toggleMenu() {
    if (this.menu) { this.closeMenu(); return; }
    this.closeCard(); this.closeDays();
    const app = this.app;
    const sw = (ic, title, sub, on, fn) => {
      const s = h("span", { class: `switch${on ? " on" : ""}` });
      const b = h("button", { class: "lrow", role: "switch", "aria-checked": String(on) }, h("span", { class: "ic", html: icon(ic, 18) }), h("span", { class: "tt" }, h("b", {}, title), h("small", {}, sub)), s);
      b.addEventListener("click", () => { const v = !s.classList.contains("on"); s.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); fn(v); });
      return b;
    };
    const act = (ic, title, sub, fn) => h("button", { class: "lrow", onclick: () => { this.closeMenu(); fn(); } }, h("span", { class: "ic", html: icon(ic, 18) }), h("span", { class: "tt" }, h("b", {}, title), h("small", {}, sub)));
    const src = this.sources();
    this.menu = h("div", { class: "popover sky-menu panel", role: "dialog", "aria-label": "Sky options" },
      act("album", "Your postcards", "The skies you kept", () => this.shelf()),
      sw("constellation", "Star map", "Clouds and daylight set aside", !!this.starry, () => { this.closeMenu(); this.starMap(); }),
      sw("pin", "Names", "Planets, bright stars and towns", this.prefs.skyNames !== false, (v) => { this.prefs.skyNames = v; app.savePref("skyNames", v); this._mkKey = null; this.dirty = true; this.kick(); }),
      sw("sound", "Sound", "Wind, rain, surf and thunder", !!this.prefs.skySound, (v) => { app.savePref("skySound", v); this.prefs.skySound = v; if (v) this.sound.start().then(() => this.updateSound(), (e) => toastError(e)); else this.sound.stop(); }),
      act("expand", "Just the sky", "Nothing else on the screen", () => this.bare(true)),
      src ? h("p", { class: "note" }, src) : null);
    this.ui.append(this.menu);
    requestAnimationFrame(() => this.menu?.classList.add("open"));
    this._offMenu = onOutside(this.menu, () => this.closeMenu(), [this.moreBtn]);
  },
  closeMenu() { this._offMenu?.(); const m = this.menu; this.menu = null; if (!m) return false; this._putAway = performance.now(); m.classList.remove("open"); setTimeout(() => m.remove(), 220); return true; },

  // Nothing but the sky. While it is now, it keeps up with the clock, and the screen stays on.
  bare(on) {
    document.body.classList.toggle("sky-bare", on);
    this.closeCard();
    this.closeMenu();
    if (on) {
      toast("Just the sky", { body: isTouch() ? "Tap to bring the controls back." : "Click or press Esc to bring the controls back.", ms: 2600 });
      const wake = () => { if (!document.hidden && document.body.classList.contains("sky-bare") && "wakeLock" in navigator) navigator.wakeLock.request("screen").then((l) => { this.wake = l; }, () => {}); };
      wake();
      document.addEventListener("visibilitychange", (this._bareVis = wake));
    } else {
      this.wake?.release?.().catch(() => {});
      this.wake = null;
      document.removeEventListener("visibilitychange", this._bareVis);
    }
  },

  // the forecast for the place, hour by hour: its clock, its temperature, and what colours the strip
  async loadForecast() {
    const p = this.p;
    this.fc = this.fcDays = null;
    try {
      const f = await forecastFor(this.app, p);
      if (this.p !== p) return;
      this.fc = f.hourly; this.fcDays = f.days;
      this.setZone();
      this._dayDrawn = null;
      this.renderDay();
      this.renderThere();
    } catch { /* the strip does without */ }
  },
  fcAt(t) {
    const T = this.fc?.time;
    if (!T?.length || t < T[0] - HOUR || t > T[T.length - 1] + HOUR) return -1;
    return clamp(Math.round((t - T[0]) / HOUR), 0, T.length - 1);
  },
};
export { glide };
