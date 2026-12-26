// The Sky after dark. The same sky, not another mode: what is up tonight, names and constellations, the space station and
// the bright satellites live, the wheel that turns the whole sky, and a telescope for the Moon, the planets and eight
// showpieces. Methods of SkyView.
import { h, clamp, reducedMotion } from "../util.js";
import * as API from "../api.js";
import { icon } from "../ui/icons.js";
import { clock, dayName } from "../time.js";
import { toast, toastError } from "../ui/toast.js";
import { stationArt, starsArt, auroraArt } from "../art.js";
import { country, milesWords } from "../skies.js";
import * as A from "./astro.js";
import { DEG, lerp, smooth, glide, wrapDeg } from "./camera.js";
import { Orbit, Site, passes, seen, sunVec, under } from "./orbits.js";
import { SHOW, ON_THE_MOON, globeAt, moonAt, moonsOfJupiter, titan, dirEq, dot, unit, cross3 } from "./deep.js";
import { HOUR, DAY, dirWord, upWord } from "./words.js";
import { STARS } from "./starnames.js";

const ASIDE = 1.2;                   // s to set the clouds and the daylight aside, and to bring them back
const TARGETS = {                    // the height of the picture (degrees): first look, and closer
  Moon: { stops: [0.8, 0.15] }, Jupiter: { stops: [0.35, 0.02] }, Saturn: { stops: [0.05, 0.016] }, Mars: { stops: [0.02, 0.006] }, Venus: { stops: [0.02] },
};
const GLASS = [[30, "Your eyes"], [3, "Binoculars"], [0.1, "Small telescope"], [0, "Big telescope"]];
const bright = (m) => (m < -1.5 ? "Brighter than any star" : m < 1 ? "As bright as the brightest stars" : "Easy to see");
const minutes = (p) => Math.max(1, Math.round((p.t1 - p.t0) / 60));

export const Night = {
  get dateShown() { return new Date((this.tDisp ?? this.t ?? Date.now() / 1000) * 1000); },
  toLocal(v) { const e = this._eq || this.eqAt(); return [e[0] * v[0] + e[3] * v[1] + e[6] * v[2], e[1] * v[0] + e[4] * v[1] + e[7] * v[2], e[2] * v[0] + e[5] * v[1] + e[8] * v[2]]; },
  toEq(d) { const e = this._eq || this.eqAt(); return [e[0] * d[0] + e[1] * d[1] + e[2] * d[2], e[3] * d[0] + e[4] * d[1] + e[5] * d[2], e[6] * d[0] + e[7] * d[1] + e[8] * d[2]]; },
  // the turn of the sky for this place at a moment: columns are the images of the equatorial axes in (east, north, up)
  eqAt(ms = this.dateShown.getTime()) {
    const d = ms / 86400000 + 2440587.5 - 2451545, lst = (((280.46061837 + 360.98564736629 * d) % 360) + this.p.lon) * DEG, ph = this.p.lat * DEG;
    const cl = Math.cos(lst), sl = Math.sin(lst), cp = Math.cos(ph), sp = Math.sin(ph);
    return (this._eq = [-sl, -sp * cl, cp * cl, cl, -sp * sl, cp * sl, 0, cp, sp]);
  },

  // ---------------------------------------------------------------- every picture
  stepNight(dt) {
    if (!this.p || !this.visible) return false;
    let busy = false;
    const want = this.starry || this.closer || this.watching?.aside ? 1 : 0;
    this.asideT ??= 0;
    if (this.asideT !== want) {
      this.asideT = reducedMotion() ? want : clamp(this.asideT + Math.sign(want - this.asideT) * dt / ASIDE, 0, 1);
      busy = true;
    }
    // the stars leave arcs behind them while the sky turns fast (half a second's worth, thirty degrees at most)
    const rate = this.spin ? this.spin.v : this.lapse && !this.lapse.wait && !this.watching ? this.lapse.rate : 0;
    const arc = Math.abs(rate) > 600 ? clamp(rate / 480, -30, 30) : 0;
    this.arc ??= 0;
    if (this.arc !== arc) {
      this.arc = arc ? lerp(this.arc, arc, 1 - Math.exp(-dt / 0.25)) : Math.sign(this.arc) * Math.max(0, Math.abs(this.arc) * Math.exp(-dt / 0.22) - 0.05 * dt);
      if (Math.abs(this.arc - arc) < 0.01) this.arc = arc;
      if ((this._starry || 0) > 0.02) busy = true;
    }
    if (this.closer && this.stepCloser(dt)) busy = true;
    if (this.watching && this.stepWatch(dt)) busy = true;
    return busy;
  },
  // what of the night the picture is drawn with (view.js env)
  nightEnv(t, base) {
    const e = { arc: 0, sats: null, scope: null, aurora: this.auroraEnv(t, base.sun.el, smooth(-1, 6, base.moon.el) * base.moon.illum) };
    if ((base.starVis || 0) < 0.01 && !this.closer) { this.passing = null; return e; }
    e.arc = Math.abs(this.arc || 0) > 0.05 ? this.arc * DEG : 0;
    e.sats = this.satsNow(t);
    e.scope = this.scopeNow(t);
    return e;
  },

  // ---------------------------------------------------------------- the star map
  starMap(on = !this.starry) {
    if (!this.isOpen || this.starry === on) return;
    this.starry = on;
    if (on && this.view.mode === "side") this.setMode("ground");
    this.mapBtn?.classList.toggle("on", on);
    this.mapBtn?.setAttribute("aria-pressed", String(on));
    this.ui?.classList.toggle("starry", on);
    this._mkKey = null;
    this.closeCard();
    if (on && this.view.look < 18) this.turnTo(null, 30, Math.max(this.view.fov, 74), 1300);
    if (on) this.say("Star map: clouds and daylight set aside.", 4200); else if (this._said?.startsWith("Star map")) this.hushSay();
    this.renderList();
    this.kick();
  },
  async constellationAt(rd) {
    this._bounds ||= fetch("/data/boundaries1875.json").then((r) => r.json());
    let b;
    try { b = await this._bounds; } catch { this._bounds = null; return null; }
    // back to where the equator stood in 1875, which the boundaries are drawn by
    const v = this.toEq(rd), T = -1.25, as = DEG / 3600;
    const ze = (2306.2181 * T + 0.30188 * T * T) * as, z = (2306.2181 * T + 1.09468 * T * T) * as, th = (2004.3109 * T - 0.42665 * T * T) * as;
    const ra0 = Math.atan2(v[1], v[0]), de0 = Math.asin(clamp(v[2], -1, 1));
    const a = Math.cos(de0) * Math.sin(ra0 + ze), c = Math.cos(th) * Math.cos(de0) * Math.cos(ra0 + ze) - Math.sin(th) * Math.sin(de0), d = Math.sin(th) * Math.cos(de0) * Math.cos(ra0 + ze) + Math.cos(th) * Math.sin(de0);
    const hours = (((Math.atan2(a, c) + z) / DEG / 15) % 24 + 24) % 24, dec = Math.asin(clamp(d, -1, 1)) / DEG;
    const r = b.rows.find(([x0, x1, y]) => dec >= y && hours >= x0 && hours < x1);
    return r ? { name: b.names[r[3]][0], en: b.names[r[3]][1] } : null;
  },
  // the way things are when the sky over you is shut
  cloudyNight() {
    const go = [{ label: "Set the clouds aside", fn: () => this.starMap(true) }], c = this.clearNight();
    if (c) go.push({ label: `Clear here ${c.words}`, fn: () => { this.setTime(c.t, { sweep: true }); this.moment = null; } });
    else if (this.app.skies.on) go.push({ label: "Find a clear night", fn: () => this.goTrip(this.app.skies.want("stars").then((t) => ({ ...t, trip: true }))) });
    this.say("Cloudy here tonight.", 11000, go);
  },
  // the next night here with three clear hours in a row, from the forecast
  clearNight() {
    if (!this.fc) return null;
    const now = (this.free ?? this.t) + 3 * HOUR, [, hi] = this.timeRange();
    for (let t = now, run = 0; t < hi; t += HOUR) {
      const i = this.fcAt(t);
      run = i >= 0 && (this.fc.cloud[i] ?? 100) < 20 && this.elAt(t) < -14 ? run + 1 : 0;
      if (run === 3) { const at = t - HOUR, gap = Math.round((this.dayOf(at).a - this.dayOf(Date.now() / 1000).a) / DAY); return { t: at, words: gap <= 0 ? "later tonight" : gap === 1 ? "tomorrow night" : `on ${dayName(new Date((this.elAt(at - 6 * HOUR) > -8 ? at : at - 12 * HOUR) * 1000), this.tz)}` }; }
    }
    return null;
  },

  // ---------------------------------------------------------------- what is up tonight
  nightRows(date, { shut, where }) {
    const rows = [], t = date.getTime() / 1000;
    for (const s of this.passing || []) if (s.sat.named && s.mag < 2.5) rows.push({ first: true, art: stationArt(), t: s.sat.name, s: `Passing now, look ${dirWord(s.az)}`, fn: () => this.showStation(s.sat) });
    const n = this.auroraWords?.(t);
    if (n) rows.push({ first: true, art: auroraArt(), t: n.name, s: n.say, fn: () => this.showAurora() });
    const p = this.nextPass(t);
    if (p && p.t0 - t < 16 * HOUR && p.t0 > t && !rows.some((r) => r.t === "Space station")) rows.push({ art: stationArt(), t: "Space station", s: `${clock(new Date(p.t0 * 1000), this.tz)}, ${bright(p.mag).toLowerCase()}`, fn: () => this.showStation() });
    if (!shut || this.starry) for (const q of this.bestShow(date).slice(0, 2)) rows.push({ art: `<img src="/img/night/${q.id}-s.webp" alt="" width="38" height="38">`, t: q.name, s: `Worth a closer look, ${where(q).toLowerCase()}`, fn: () => this.showDeep(q) });
    return rows;
  },
  // the showpieces that stand well just now, the best first
  bestShow(date) {
    const { lat, lon } = this.p, m = A.moon(date, lat, lon);
    return SHOW.map((q) => { const s = A.horizontal(q.at[0], q.at[1], date, lat, lon); return { ...q, az: s.az, el: s.el, k: Math.min(s.el, 45) / 45 + 0.35 * (4 - Math.min(q.mag, 9)) / 4 - (m.el > 0 && m.illum > 0.4 ? 0.1 * Math.max(0, q.mag - 4) : 0) + (["orion", "pleiades", "andromeda", "carina"].includes(q.id) ? 0.4 : 0) }; }).filter((q) => q.el > 14).sort((a, b) => b.k - a.k);
  },
  // by day: what the evening will bring, and the way there
  afterDark() {
    const m = this.momentAt("dark"), date = new Date(m.t * 1000), { lat, lon } = this.p, up = [];
    for (const q of A.planets(date, lat, lon)) if (q.el > 9 && q.mag < 1.2 && q.name !== "Mercury") up.push(q.name);
    const big = [["Orion", 84, 0], ["Scorpius", 252, -28], ["the Big Dipper", 185, 56], ["the Southern Cross", 187, -60], ["the Summer Triangle", 298, 30], ["Leo", 158, 15], ["Pegasus", 350, 22]];
    const c = big.map(([n, ra, dec]) => [n, A.horizontal(ra, dec, date, lat, lon).el]).filter((x) => x[1] > 22)[0];
    if (c) up.push(c[0]);
    const p = this.nextPass(this.t || Date.now() / 1000);
    if (p && p.t0 - m.t < 9 * HOUR) up.push(`space station ${clock(new Date(p.t0 * 1000), this.tz)}`);
    if (!up.length) return null;
    const s = up.slice(0, 3).join(", ");
    return { art: starsArt(), t: "After dark", s: s[0].toUpperCase() + s.slice(1), fn: () => this.goMoment("dark") };
  },

  // ---------------------------------------------------------------- names (cards.js placeMarks)
  nightMarks(date) {
    const list = [], { lat, lon } = this.p;
    for (const s of this.sats || []) if (s.named) list.push({ k: "sat", n: s.name, az: 0, el: -90, w: 0, at: () => { const q = (this.passing || []).find((x) => x.sat === s); return q ? { az: q.az, el: q.el, dim: q.dim } : null; } });
    const c = this.closer;
    if (c?.kind === "Moon" && this.view.fov < 1.6) for (const [n, lo, la] of ON_THE_MOON) list.push({ k: "deep", n, az: 0, el: -90, w: 0, at: () => this.onGlobe(lo, la) });
    if (c?.kind === "Jupiter" && this.view.fov < 1.2) for (const m of moonsOfJupiter(date)) list.push({ k: "deep", n: m.name, az: 0, el: -90, w: 0, at: () => this.nearGlobe(m.name) });
    if (c?.kind === "Saturn" && this.view.fov < 0.4) list.push({ k: "deep", n: "Titan", az: 0, el: -90, w: 0, at: () => this.nearGlobe("Titan") });
    if (this.view.fov < 48 || this.starry) for (const q of SHOW) { const s = A.horizontal(q.at[0], q.at[1], date, lat, lon); if (s.el > 5 && c?.name !== q.name) list.push({ k: "deep", n: q.name, az: s.az, el: s.el, w: 5 }); }
    return list;
  },
  // where a spot on the globe in the telescope stands (its own longitude and latitude), or null round the back or in the dark
  onGlobe(lo, la) {
    const g = this._globe;
    if (!g) return null;
    const v = [Math.cos(la * DEG) * Math.cos(lo * DEG), Math.cos(la * DEG) * Math.sin(lo * DEG), Math.sin(la * DEG)], n = [0, 1, 2].map((i) => g.axes[0][i] * v[0] + g.axes[1][i] * v[1] + g.axes[2][i] * v[2]);
    return dot(n, g.dir) > -0.12 || dot(n, g.sun) < 0.02 ? null : this.offGlobe(n, 1);
  },
  nearGlobe(name) {
    const g = this._globe, m = this._moons?.find((x) => x.name === name);
    return g && m && !(dot(m.eq, g.dir) > 0 && Math.hypot(...m.eq) < 1.02) ? this.offGlobe(m.eq, 1) : null;
  },
  offGlobe(eq, dim) {
    const g = this._globe, r = Math.tan(g.size / 2 * DEG), d = unit(this.toLocal(g.dir.map((x, i) => x + eq[i] * r)));
    return { az: Math.atan2(d[0], d[1]) / DEG, el: Math.asin(d[2]) / DEG, dim };
  },
  nightTap(rd, sep, date, near) {
    const s = (this.passing || []).map((q) => [sep(q.az, q.el), q]).sort((a, b) => a[0] - b[0])[0];
    if (s && s[0] < Math.max(near, 1.2)) { this.showStation(s[1].sat); return true; }
    const q = this.bestShow(date).map((x) => [sep(x.az, x.el) / Math.max(near * (this.view.fov < 40 || this.starry ? 0.8 : 0.35), x.size * 0.7), x]).sort((a, b) => a[0] - b[0])[0];
    if (q && q[0] < 1) { this.showDeep(q[1]); return true; }
    if (this.auroraAt?.(rd)) { this.showAurora(); return true; }
    return false;
  },
  showDeep(q) {
    if (this.view.mode === "side") this.setMode("ground");
    const s = A.horizontal(q.at[0], q.at[1], this.dateShown, this.p.lat, this.p.lon);
    this.turnTo(s.az, clamp(s.el * 0.9, 8, 78), Math.min(this.view.fov, 50));
    this.showCard({ art: `<img src="/img/night/${q.id}-s.webp" alt="" width="54" height="54">`, title: q.name, say: q.say, body: [q.more, "A long camera exposure. By eye it is a gray smudge."], action: { label: "Look closer", ic: "scope", fn: () => this.lookCloser(q.name) }, note: `Photo: ${q.credit}` });
  },

  // ---------------------------------------------------------------- the space station and the bright satellites
  async loadSats() {
    if (this.sats || this._satsAsked > Date.now() - 20 * 60000) return;
    this._satsAsked = Date.now();
    try {
      const r = await API.get("/sky/satellites", { quiet: true });
      this.sats = r.at ? r.sats.map((s) => ({ ...s, orbit: new Orbit(s) })).filter((s) => !s.orbit.bad) : [];
      this.satsOld = !r.at;
    } catch { return; }
    this.findPasses();
  },
  findPasses() {
    if (!this.isOpen || !this.p || !this.sats) return;
    this.site = new Site(this.p.lat, this.p.lon, (this.dem?.elev || 0) / 1000);
    const iss = this.sats.find((s) => s.id === 25544), at = this.p;
    this.passes = null;
    // (ten days of orbits: worked out in a quiet moment)
    clearTimeout(this._passT);
    this._passT = setTimeout(() => {
      if (!this.isOpen || this.p !== at || !iss) return;
      const now = Date.now() / 1000, sunEl = (t) => A.sun(new Date(t * 1000), at.lat, at.lon).el;
      this.passes = passes(iss, this.site, now - 600, now + 10 * DAY, { sunEl, most: 40 }).map((p) => ({ ...p, main: true, sat: iss }));
      this._dayDrawn = null;
      this.renderDay();
      this.renderList();
    }, 900);
  },
  nextPass(t) { return (this.passes || []).find((p) => p.t1 > t) || null; },
  // those in the sky at a moment: the picture draws them as steady points of light
  satsNow(t) {
    const rate = Math.abs(this.spin?.v || (this.lapse && !this.lapse.wait ? this.lapse.rate : 0) || 0);
    this.passing = null;
    if (!this.sats?.length || !this.site || rate > 61 || this.closer) return null;
    const s = t.getTime() / 1000, sun = sunVec(s), sunEl = A.sun(t, this.p.lat, this.p.lon).el, out = [], limit = Math.min(3.5, this._limit ?? 3.5);
    if (sunEl > -4 && !this.starry) return null;
    for (const sat of this.sats) {
      // (most are under the horizon: looked at again only now and then)
      if ((sat.skip || 0) > s && sat.skip < s + 60) continue;
      const q = seen(sat, this.site, s, sun);
      if (!q || q.el < 3) { sat.skip = s + (q && q.el > -15 ? 3 : 25); continue; }
      sat.skip = 0;
      if (q.el < 5 || q.sun <= 0.002 || q.mag > limit) continue;
      out.push({ sat, az: q.az, el: q.el, km: q.km, mag: q.mag, dir: this.toEq(q.dir), dim: smooth(0.02, 0.5, q.sun) * smooth(5, 8, q.el), show: q.mag - 2.5 * Math.log10(Math.max(q.sun, 1e-3)) - (sat.named ? 0.3 / (q.dir[2] + 0.03) + (this.watching?.sat === sat ? 0.8 : 0) : 0), temp: lerp(2300, 6200, smooth(0.1, 0.95, q.sun)) });
    }
    this.passing = out;
    return out.length ? out : null;
  },
  // over what part of the world: "the South Atlantic", "Brazil"
  overWhere(la, lo) {
    let best = null, bd = 700;
    for (const c of this.app.cities || []) { if (Math.abs(c.lat - la) > 7) continue; const dx = wrapDeg(c.lon - lo) * Math.cos(la * DEG), d = Math.hypot(dx, c.lat - la) * 111.2; if (d < bd) { bd = d; best = c; } }
    if (best && bd < 350) return country(best.cc);
    const ns = la >= 0 ? "North" : "South";
    if (la < -58) return "the Southern Ocean";
    if (la > 66) return "the Arctic";
    if (lo > 20 && lo < (la < 0 ? 118 : 100) && la < 25) return "the Indian Ocean";
    if (lo > -70 && lo < 20) return `the ${ns} Atlantic`;
    return `the ${ns} Pacific`;
  },
  // how the sky will be for something then, from the forecast
  skyThen(t) {
    const i = this.fcAt(t), c = i < 0 ? null : this.fc.cloud[i];
    return c == null ? "" : c < 30 ? "Clear then." : c < 70 ? "Some cloud: you may catch it." : "Clouds will probably hide it.";
  },
  showStation(sat = this.sats?.find((s) => s.id === 25544)) {
    const t = this.t || Date.now() / 1000;
    if (!sat) { this.showCard({ art: stationArt(), title: "Space station", say: this.satsOld ? "Orbit data is out of date, so nobody can say where it is." : "Its orbit isn't in yet. Try again in a moment.", learn: "stars" }); return; }
    const now = (this.passing || []).find((q) => q.sat === sat), when_ = (x) => { const d = this.dayOf(x), today = this.dayOf(Date.now() / 1000), eve = this.elAt(x) < 0; return `${d.key === today.key ? (eve ? "Tonight" : "Today") : dayName(new Date(x * 1000), this.tz)} ${clock(new Date(x * 1000), this.tz)}`; };
    const r = sat.orbit.at(Date.now() / 1000), u = r && under(r, Date.now() / 1000), here = u && milesWords(6371 * Math.acos(clamp(Math.sin(u.lat * DEG) * Math.sin(this.p.lat * DEG) + Math.cos(u.lat * DEG) * Math.cos(this.p.lat * DEG) * Math.cos((u.lon - this.p.lon) * DEG), -1, 1)));
    const over = u ? `Right now it is over ${this.overWhere(u.lat, u.lon)}, ${here} from here and ${milesWords(u.km)} up, going 17,000 miles an hour.` : null;
    const what = sat.id === 25544 ? "A house in orbit, as long as a football field. People have lived on it without a break since 2000. It has no lights you could see: it shines because the sun still reaches it up there."
      : sat.id === 48274 ? "China's space station. Three people live aboard." : sat.id === 20580 ? "The space telescope that took many of the pictures in this app. It has been up there since 1990." : /R\/B|ROCKET/i.test(sat.name) ? `A spent rocket stage, launched in ${sat.year} and still going round. It shines because the sun still reaches it up there.` : `A satellite, launched in ${sat.year}. It shines because the sun still reaches it up there.`;
    const title = sat.named ? sat.name : /R\/B/.test(sat.name) ? "An old rocket" : "A satellite";
    if (now) this.showCard({ art: stationArt(), title, say: `Passing now: ${upWord(now.el).toLowerCase()} in the ${dirWord(now.az)}, ${milesWords(now.km)} away.`, body: [what, sat.named ? over : `Its name in the lists is ${sat.name}.`], learn: "stars" });
    else {
      const list = sat.id === 25544 ? (this.passes || []).filter((p) => p.t1 > t).slice(0, 4) : [], p = list[0];
      const top = p && dirWord(p.azTop), way = p && `Up in the ${dirWord(p.az0)}, ${p.top > 65 ? "nearly overhead" : top === dirWord(p.az0) ? (p.top > 40 ? "climbing high" : "staying low") : `${p.top > 40 ? "high" : "low"} in the ${top}`}, ${p.out ? "then it goes out in mid-sky, into the Earth's shadow" : `down in the ${dirWord(p.az1)}`}.`;
      this.showCard({ art: stationArt(), title, say: p ? [`${when_(p.t0)}, ${minutes(p)} minute${minutes(p) === 1 ? "" : "s"}. ${way} ${bright(p.mag)}. `, h("b", { class: "then" }, this.skyThen(p.t0))] : this.passes ? "No pass you can see here in the next ten days." : "Working out when it passes…",
        action: p ? [{ label: "Watch it", ic: "play", fn: () => this.watchPass(p) }, { label: "Remind me", ic: "bell", fn: () => this.remindOf(p) }] : null,
        body: [what, over], facts: list.slice(1).map((q) => [when_(q.t0), `${minutes(q)} min, ${Math.round(q.top)}° up. ${this.skyThen(q.t0)}`]), learn: "stars", note: "Orbits from CelesTrak." });
    }
  },
  async remindOf(p) {
    const at = Math.round(p.t0 - 600), name = this.app.savedPoint?.(this.p)?.name || this.p.name || "your place";
    try {
      await API.post("/reminders", { at, title: `Space station at ${clock(new Date(p.t0 * 1000), this.tz)}`, body: `Look ${dirWord(p.az0)} in ten minutes. ${bright(p.mag)}, up for ${minutes(p)} minutes over ${name}.`, url: `/#sky=${this.p.lat.toFixed(3)},${this.p.lon.toFixed(3)}&at=${Math.round(p.t0 - 20)}&look=${Math.round(p.az0)}`, key: `iss:${Math.round(p.t0 / 600)}` });
      const on = await this.app.pushOn?.();
      toast("I'll remind you ten minutes before", { body: on === false ? "In the app, that is. Turn on notifications on this device to get it there too." : clock(new Date(at * 1000), this.tz), type: "ok", action: on === false ? { label: "Turn on", fn: () => this.app.openSettings("notifications") } : null });
    } catch (err) { toastError(err, "Couldn't set the reminder"); }
  },
  // the pass, ten times as fast, with the view going along
  watchPass(p) {
    this.closeCard();
    if (this.view.mode === "side") this.setMode("ground");
    this.stopLapse(); this.film = this.spin = null;
    const i = this.fcAt(p.t0);
    this.watching = { p, sat: p.sat, from: p.t0 - 20, until: p.t1 + 12, aside: i >= 0 && (this.fc.cloud[i] ?? 0) > 55, az: p.az0, el: 10, vaz: 0, vel: 0, t: 0, path: null };
    this.setTime(this.watching.from, { sweep: true, keep: true });
    this.turnTo(p.az0, 12, p.top > 62 ? 90 : 74, 1500);
    this.closeCard();
    const w = this.watching;
    this.film = { id: "pass" };
    const film = this.film;
    this.arrived().then(() => {
      if (this.watching !== w || !this.isOpen) return;
      // (the clouds that are drawn then decide whether they have to go)
      w.aside = (this.cur?.head.layers || []).reduce((s, L) => s * (1 - clamp(L.cover, 0, 1)), 1) < 0.55;
      if (w.aside && !this.starry) this.say("Cloudy then, so the clouds are set aside.", 6000);
      w.path = this.passPath(w);
      this.lapse = { film, rate: 10, until: w.until, wait: 0, done: () => { this.watching = null; this.film = null; this.syncPlay(); this.say(p.out ? "And there it goes, into the Earth's shadow." : "Gone, on to the next country.", 7000, { label: "Back to now", fn: () => this.goMoment("now") }); } };
      this.syncPlay();
      this.kick();
    });
    this.kick();
  },
  passPath(w) {
    const out = [];
    for (let t = w.p.t0 - 20; t <= w.p.t1 + 30; t += 5) { const r = w.sat.orbit.at(t); if (!r) break; const q = this.site.look(r, t); out.push({ t, dir: q.dir, el: q.el, min: Math.abs(t / 60 - Math.round(t / 60)) < 0.042 }); }
    return out;
  },
  stepWatch(dt) {
    const w = this.watching;
    if (!this.lapse) { if (w.path) this.watching = null; return true; }
    const t = this.tDisp, r = w.sat.orbit.at(t);
    if (!r) return true;
    // (half a second behind it, and never whipping round near the zenith: there the view leans back over the top)
    const q = this.site.look(r, t), v = this.view, k = 1 - Math.exp(-dt / 0.5), daz = wrapDeg(q.az - v.heading) * clamp((82 - q.el) / 30, 0.1, 1);
    v.heading += clamp(daz * k, -70 * dt, 70 * dt);
    const el = Math.abs(wrapDeg(q.az - v.heading)) > 90 ? 180 - q.el : q.el;
    v.look = clamp(lerp(v.look, clamp(el * 0.92 + 3, 8, 88), k), 4, 88);
    return true;
  },
  // its way across the sky, drawn ahead of it, a dot for every minute
  placePath(cam) {
    const w = this.watching, on = !!w?.path && this.view.mode === "ground";
    if (!on) { if (this.pathEl) { this.pathEl.remove(); this.pathEl = null; } return; }
    const NS = "http://www.w3.org/2000/svg", W = window.innerWidth, H = window.innerHeight, P = cam.vp;
    if (!this.pathEl?.isConnected) { this.pathEl = document.createElementNS(NS, "svg"); this.pathEl.setAttribute("class", "sky-path"); this.marksEl.append(this.pathEl); this._pathFrom = performance.now(); }
    const upTo = Math.min(1, (performance.now() - this._pathFrom) / 600) * w.path.length;
    let d = "", dots = "", pen = false;
    w.path.forEach((q, i) => {
      const X = cam.pos[0] + q.dir[0] * 500, Y = cam.pos[1] + q.dir[1] * 500, Z = cam.pos[2] + q.dir[2] * 500, k = P[3] * X + P[7] * Y + P[11] * Z + P[15];
      if (k <= 1 || q.el < 0 || i > upTo) { pen = false; return; }
      const x = ((P[0] * X + P[4] * Y + P[8] * Z + P[12]) / k * 0.5 + 0.5) * W, y = (0.5 - (P[1] * X + P[5] * Y + P[9] * Z + P[13]) / k * 0.5) * H;
      d += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; pen = true;
      if (q.min) dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`;
    });
    this.pathEl.innerHTML = `<path d="${d}"/>${dots}`;
  },
  // a drag, a tap on the clock or another wish ends the watching where it is
  endWatch() { if (!this.watching) return; this.watching = null; this.stopLapse(); this.film = null; },

  // ---------------------------------------------------------------- looked up in the search
  // To the next hour it stands well in a dark sky here, facing it, with its card.
  async seekThing(name) {
    if (!this.p) return;
    if (name === "Space station") { this.showStation(); return; }
    if (name === "Aurora") { if (this.auroraWords?.(this.t)) this.showAurora(); else this.say("No aurora over here just now.", 9000, this.app.skies.on ? { label: "Find some", fn: () => this.app.wantSky("aurora") } : null); return; }
    if (name === "Sun") { this.showSun(); return; }
    const { lat, lon } = this.p, star = STARS.find((q) => q[0] === name && !SHOW.some((x) => x.name === name)), show = SHOW.find((q) => q.name === name);
    let con = null;
    if (!star && !show && !["Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn"].includes(name)) { await this.loadFigures(); con = this.figureNames?.find((c) => c.name === name); if (!con) return; }
    const where = (t) => { const d = new Date(t * 1000); return name === "Moon" ? A.moon(d, lat, lon) : show ? A.horizontal(...show.at, d, lat, lon) : star ? A.horizontal(star[1], star[2], d, lat, lon) : con ? A.horizontal(con.ra, con.dec, d, lat, lon) : A.planets(d, lat, lon).find((q) => q.name === name); };
    const t0 = this.free ?? this.t ?? Date.now() / 1000, dark = name === "Moon" ? 90 : name === "Venus" || name === "Jupiter" ? -5 : name === "Mercury" ? -4 : -10;
    let at = null;
    // (clear of the hills round here, if there is such an hour)
    for (const [high, hills] of [[16, true], [5, true], [16, false], [5, false]]) {
      for (let t = t0; t < t0 + 30 * HOUR && at == null; t += 600) if (this.elAt(t) < dark) { const q = where(t); if (q.el > high && (!hills || q.el > this.skyline(q.az) + 1.5)) at = t; }
      if (at != null) break;
    }
    if (at == null) {
      const never = star || show || con ? Math.abs((star ? star[2] : show ? show.at[1] : con.dec) - lat) > 88 : false;
      this.say(never ? `${name} never rises here: it belongs to the other half of the world.` : `${name} is too close to the sun these weeks to be seen.`, 9000);
      return;
    }
    if (at - t0 > 60) { this.setTime(at, { sweep: true }); this.moment = null; await this.arrived(); if (!this.isOpen) return; }
    const q = where(at);
    if (this.view.mode === "side") this.setMode("ground");
    if (name === "Moon") this.showMoon();
    else if (show) this.showDeep(show);
    else if (con) { this.starMap(true); this.turnTo(q.az, clamp(q.el, 12, 74), 62); }
    else if (star) { this.turnTo(q.az, clamp(q.el * 0.9, 8, 76), 56); this.showCard({ title: star[0], say: `Star · ${upWord(q.el).toLowerCase()} in the ${dirWord(q.az)}`, body: star[4], fun: "Stars twinkle because their light is bent this way and that by moving air.", learn: "stars", action: { label: "Star map", ic: "constellation", fn: () => { this.closeCard(); this.starMap(true); } } }); }
    else this.showPlanet(A.planets(new Date(at * 1000), lat, lon).find((x) => x.name === name));
    if (!show && this.r) this._mkKey = null;
  },

  // ---------------------------------------------------------------- look closer
  async lookCloser(name) {
    this.closeCard();
    this.stopLapse(); this.film = this.spin = null;
    const show = SHOW.find((q) => q.name === name), kind = show ? "show" : name, tg = show || TARGETS[name];
    if (!tg) return;
    if (this.view.mode === "side") this.setMode("ground");
    if (this.alt > 0.05 && this.altFilm) this.altFilm = null;
    const from = this.closer?.from || { heading: this.view.heading, look: this.view.look, fov: this.view.fov };
    this.turn = this.fling = null;
    if (!this.closer && this.listOpen()) { this._listWas = this._listOpen; this._listFolded = true; this.openList(false); }
    this.closer = { name, kind, show, stops: tg.stops, stop: 0, from, h0: this.view.heading, l0: this.view.look, f0: this.view.fov, fov: tg.stops[0], t: 0, off: [0, 0], say: show ? "A long camera exposure" : "As a good telescope shows it" };
    // behind a hill: up, until it isn't
    const d = this.toLocal(this.targetEq()), up = this.heightToSee(Math.atan2(d[0], d[1]) / DEG, Math.asin(clamp(d[2], -1, 1)) / DEG);
    this._scopeHome ??= this.alt || 0;
    if (up > (this.alt || 0)) this.glideTo(up);
    this._mkKey = null;
    this.lastInteract = performance.now();
    this.renderPill();
    this.kick();
    try {
      const { Scope } = await import("./scope.js");
      this.scope ||= (this.r.scope = new Scope(this.r.gl));
      await this.scope.load(show ? show.photo.map((p) => p.src) : Scope.maps(kind));
      this.dirty = true; this.kick();
    } catch (err) { if (this.closer) toastError(err, "Couldn't fetch the picture"); }
  },
  // the part of the screen the telescope's picture has to itself: how much of the height, and where its middle is
  scopeArea() { const f = this.freeArea(), b = f.bottom - 58 / (this.r.H / this.r.dpr); return { share: Math.max(0.3, b - f.top), mid: (f.top + b) / 2 }; },
  // where the thing in the telescope stands, among the stars
  targetEq(date = this.dateShown) {
    const c = this.closer;
    if (c.show) return dirEq(...(c.show.photo[1] && this.view.fov < c.show.photo[1].h * 2.2 ? c.show.photo[1].at : c.show.at));
    if (c.kind === "Moon") { const m = A.moon(date, this.p.lat, this.p.lon); return this.toEq(A.dirOf(m.az, m.el)); }
    return A.bodies(date)[c.kind].dir;
  },
  stepCloser(dt) {
    const c = this.closer, v = this.view;
    this.eqAt();
    const d = this.toLocal(this.targetEq()), az = Math.atan2(d[0], d[1]) / DEG, el = Math.asin(clamp(d[2], -1, 1)) / DEG;
    c.t += Math.min(dt, 0.05);
    // turn, then the lens, in even steps of its logarithm, the one running into the other
    const turn = reducedMotion() ? 1 : glide(c.t / 1.2), lens = reducedMotion() ? 1 : glide((c.t - 0.8) / 2.4), out = c.out ? glide((c.t - c.out.t0) / 1.6) : 0;
    const a = this.scopeArea(), want = Math.min(100, c.fov / a.share), up = (a.mid - 0.5) * v.fov;
    if (c.out) {
      v.fov = Math.exp(lerp(Math.log(c.out.fov), Math.log(c.from.fov), out));
      const back = glide((c.t - c.out.t0 - 0.7) / 0.9);
      v.heading = az + wrapDeg(c.from.heading - az) * back; v.look = lerp(el + up, c.from.look, back);
      if (out >= 1) { this.closer = null; this._globe = this._moons = null; this._mkKey = null; this.renderPill(); if (this._listFolded) { this._listFolded = false; this.openList(this._listWas ?? undefined); } }
      return true;
    }
    if (lens < 1 && !c.held) v.fov = Math.exp(lerp(Math.log(c.f0), Math.log(want), lens));
    else if (Math.abs(Math.log(v.fov / want)) > 1e-4) v.fov = Math.exp(lerp(Math.log(v.fov), Math.log(want), 1 - Math.exp(-dt / 0.16)));
    v.heading = c.h0 + wrapDeg(az - c.h0) * turn + c.off[0] * v.fov / Math.max(0.2, Math.cos(el * DEG));
    v.look = clamp(lerp(c.l0, el + up, turn) + c.off[1] * v.fov, -80, 89);
    if (c._f !== Math.round(Math.log2(v.fov) * 8)) { c._f = Math.round(Math.log2(v.fov) * 8); this.renderPill(); }
    return lens < 1 || turn < 1 || !!this.spin || !!this.lapse;
  },
  nextStop() { const c = this.closer; if (!c) return; c.stop = (c.stop + 1) % c.stops.length; c.held = true; c.t = Math.max(c.t, 4); c.fov = c.stops[c.stop]; c.off = [0, 0]; this.renderPill(); this.kick(); },
  leaveCloser() {
    const c = this.closer;
    if (!c || c.out) return false;
    c.out = { t0: c.t, fov: this.view.fov };
    if (this._scopeHome != null && this._scopeHome < (this.alt || 0)) this.glideTo(this._scopeHome);
    this._scopeHome = null;
    if (reducedMotion()) { c.out.t0 = -9; }
    this.renderPill();
    this.kick();
    return true;
  },
  // which glass it is, and what has been set aside for it
  renderPill() {
    const c = this.closer;
    if (!this.ui) return;
    this.ui.classList.toggle("scoping", !!c && !c.out);
    if (!c || c.out) { this.pillEl?.remove(); this.pillEl = null; return; }
    if (!this.pillEl) {
      this.pillText = h("span", {}, ""); this.pillMore = h("button", { class: "link", onclick: () => this.nextStop() }, "Closer");
      this.pillEl = h("div", { class: "sky-pill panel" }, h("i", { html: icon("scope", 18) }), this.pillText, this.pillMore, h("button", { class: "closex", "aria-label": "Put the telescope away", html: icon("x", 16), onclick: () => this.leaveCloser() }));
      this.ui.append(this.pillEl);
    }
    const glass = GLASS.find(([f]) => this.view.fov * this.scopeArea().share >= f)[1], more = c.stops.length > 1;
    this.pillText.replaceChildren(h("b", {}, `${c.name}`), ` ${glass} · clouds set aside`);
    this.pillMore.style.display = more ? "" : "none";
    this.pillMore.textContent = c.stop ? "Farther" : "Closer";
  },
  // Pinch and wheel at night. In the telescope they work it; near one of the things worth it they are drawn toward it.
  nightZoom(start, factor, at = null) {
    const c = this.closer;
    if (c) {
      const min = c.stops[c.stops.length - 1] * 0.7;
      c.held = true; c.t = Math.max(c.t, 4);
      c.fov = clamp(start.fov / factor * this.scopeArea().share, min, 60);
      if (c.fov > 24) this.leaveCloser();
      return true;
    }
    const fov = start.fov / factor;
    if (fov > 12 || factor < 1 || (this._starry || 0) < 0.3) return false;
    // within three degrees of what is pointed at
    const rd = this.lastCam && at ? this.rayAt(...at) : this.lastCam?.fwd, date = this.dateShown, { lat, lon } = this.p;
    if (!rd) return false;
    const m = A.moon(date, lat, lon), list = [["Moon", A.dirOf(m.az, m.el)], ...A.planets(date, lat, lon).filter((q) => TARGETS[q.name]).map((q) => [q.name, A.dirOf(q.az, q.el)]), ...SHOW.map((q) => { const s = A.horizontal(...q.at, date, lat, lon); return [q.name, A.dirOf(s.az, s.el)]; })];
    const hit = list.map(([n, d]) => [Math.acos(clamp(dot(d, rd), -1, 1)) / DEG, n]).sort((a, b) => a[0] - b[0])[0];
    if (!hit || hit[0] > Math.max(3, fov * 0.35)) return false;
    this.zoomAim = null;
    this.lookCloser(hit[1]);
    this.closer.held = true; this.closer.fov = Math.max(fov, this.closer.stops[0]); this.closer.t = 0.4;
    return true;
  },
  // what the telescope draws (scope.js): built for the moment on show
  scopeNow(date) {
    const c = this.closer;
    if (!c || !this.scope) return null;
    const see = smooth(12, 5, this.view.fov);
    if (c.show) {
      // a photograph fades in as the thing grows from a twentieth to a sixth of the picture's height
      return { photos: c.show.photo.map((p, i) => ({ p, vis: i ? smooth(p.h * 7, p.h * 2.4, this.view.fov) : smooth(c.show.size * 20, c.show.size * 6, this.view.fov) })) };
    }
    let g, moons = null;
    if (c.kind === "Moon") { const q = A.moonEq(date); g = moonAt(date, this.targetEq(date), q.dist); }
    else g = globeAt(c.kind, date);
    if (c.kind === "Jupiter") {
      // (west, north and toward us, as directions among the stars)
      const P = g.axes[2], x = g.dir.map((v) => -v), n = unit(P.map((v, i) => v - x[i] * dot(P, x))), W = cross3(g.dir, n);
      moons = moonsOfJupiter(date).map((m) => ({ name: m.name, mag: m.mag, eq: [0, 1, 2].map((i) => W[i] * m.x + n[i] * m.y + x[i] * m.z) }));
    } else if (c.kind === "Saturn") moons = [titan(date, g)];
    this._globe = g; this._moons = moons;
    return { globe: g, moons, vis: see };
  },

  // ---------------------------------------------------------------- coming and going
  newNight() {
    this.passes = null; this.passing = null; this.watching = null; this._eq = null; this.site = null;
    if (this.closer) { this.view.fov = this.closer.from.fov; this.closer = null; this.renderPill(); }
    if (this.sats) this.findPasses(); else { clearTimeout(this._satT); this._satT = setTimeout(() => this.isOpen && this.loadSats(), 1800); }
    this.newAurora?.();
  },
  endNight() {
    this.starry = false; this.asideT = 0; this.arc = 0; this.watching = null; this.passing = null;
    this.mapBtn?.classList.remove("on");
    if (this.closer) { this.view.fov = this.closer.from.fov; this.view.look = this.closer.from.look; this.closer = null; this.renderPill(); }
    clearTimeout(this._passT); clearTimeout(this._satT);
  },
};
