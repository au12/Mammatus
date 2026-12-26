// The Sky view's answers: what there is to see from here, a card for anything you tap (two lines and the most useful
// thing to do; the rest behind "More"), and the names beside things in the sky and on the horizon. Methods of SkyView.
import { h, clamp, isMobile } from "../util.js";
import { icon } from "../ui/icons.js";
import { fmt } from "../units.js";
import { clock } from "../time.js";
import { CLOUDS, MAMMATUS, ANVIL, PHASE, SPECIES, layerName, fullName } from "../know.js";
import { milesWords } from "../skies.js";
import { cloudArt, sunArt, moonArt, planetArt } from "../art.js";
import * as A from "./astro.js";
import { STARS } from "./starnames.js";
import { ALT_MAX, DEG, wrapDeg } from "./camera.js";
import { ICY, PLANET, dirWord, upWord, far, heightOne, heightRange, moonName } from "./words.js";

// a height that stays in one piece at the end of a line
const whole = (s) => h("span", { style: { whiteSpace: "nowrap" } }, s);
// (storms and anvils travel with their cover between two hours: view.js)
const moved = (q, by) => (by ? { ...q, x: q.x + by[0], y: q.y + by[1] } : q);
const bearingOf = (q) => ({ ...q, d: Math.hypot(q.x, q.y), az: Math.atan2(q.x, q.y) / DEG });

export const Cards = {
  // ---------------------------------------------------------------- what stands out, beyond the layers overhead
  // { mam: mammatus that can be seen from here, storm: the nearest cumulonimbus, when none is overhead }
  // (asked for: whether it could be made out through the haze or not)
  standsOut(asked = false) {
    const f = this.cur, hd = f?.head;
    if (!hd) return {};
    if (asked) return { mam: hd.mam ? bearingOf(moved(hd.mam, this.anvilAt)) : null, storm: (hd.cells || []).map((c) => bearingOf(moved(c, this.stormAt))).sort((a, b) => a.d - 12 * a.w - (b.d - 12 * b.w))[0] || null };
    const lid = 1 - hd.layers.filter((l) => l.base < 5000 && !["Cb", "TCu"].includes(l.genus) && l.top / 1000 > (this.altNow || 0)).reduce((a, l) => a * (1 - clamp(l.cover, 0, 1)), 1);
    if (lid > 0.7) return {};
    const thin = hd.layers.filter((l) => l.top / 1000 > (this.altNow || 0)).reduce((a, l) => a * (1 - clamp(l.cover, 0, 1)), 1), aurora = thin > 0.4 ? this.auroraWords?.(this.t) || null : null;
    const sight = hd.sfc?.vis ? Math.max(12, hd.sfc.vis / 1000 * 2.4) : 60;
    const storm = hd.layers.some((l) => l.genus === "Cb") ? null : (hd.cells || []).filter((c) => c.w > 0.3).map((c) => bearingOf(moved(c, this.stormAt))).filter((c) => c.d < Math.min(56, sight)).sort((a, b) => a.d - b.d)[0] || null;
    return { mam: hd.mam && (this.altNow || 0) * 1000 < hd.mam.base ? bearingOf(moved(hd.mam, this.anvilAt)) : null, storm, aurora };
  },
  // ---------------------------------------------------------------- what there is to see from here
  listOpen() { return this._listOpen ?? !(isMobile() || innerHeight < 560 || this.view.mode === "side"); },
  openList(on) { this._listOpen = on; if (this.closer) this._listFolded = false; this.renderList(); },
  renderList() {
    if (!this.placeEl) return;
    const hd = this.cur?.head, rows = [], open = this.listOpen();
    let clouds = [];
    const out = this.standsOut();
    if (this.p) {
      const t = this.t || Date.now() / 1000, date = new Date(t * 1000), { lat, lon } = this.p;
      const sun = A.sun(date, lat, lon), moon = A.moon(date, lat, lon), dark = sun.el < -5;
      // (from the ground: is there any sky to see between the clouds?)
      const shut = !this.starry && (this.altNow || 0) < 0.12 && (hd?.layers || []).reduce((s, L) => s * (1 - clamp(L.cover, 0, 1) * (ICY.has(L.genus) ? 0.3 : 1)), 1) < 0.1;
      const where = (q) => (shut ? `Behind the clouds, in the ${dirWord(q.az)}` : `${upWord(q.el)} in the ${dirWord(q.az)}`);
      clouds = hd ? [...hd.layers].reverse().map((L) => ({ art: cloudArt(L.anvil ? "Cb" : L.genus), t: layerName(L), s: heightRange(L.base, L.top), fn: () => this.showLayer(L, true) })) : [];
      if (out.storm) clouds.push({ art: cloudArt("Cb"), t: CLOUDS.Cb.name, s: `Thunderstorm, ${milesWords(out.storm.d)} ${dirWord(out.storm.az)}`, fn: () => this.showStorm() });
      if (out.mam && !dark) clouds.unshift({ art: cloudArt("mammatus"), t: MAMMATUS.name, s: out.mam.over > 0.2 ? "Overhead, under the anvil" : `In the ${dirWord(out.mam.az)}, under the anvil`, fn: () => this.showMammatus() });
      if (shut) rows.push(...clouds);
      if (dark) {
        const n = this.nightRows?.(date, { shut, where }) || [];
        rows.push(...n.filter((r) => r.first));
        if (moon.el > -1) rows.push({ art: moonArt(moon.illum, moon.waxing, lat), t: moonName(moon), s: where(moon), fn: () => this.showMoon() });
        if (!shut || this.starry) for (const q of A.planets(date, lat, lon).filter((q) => q.el > 5 && q.mag < 1.6).sort((a, b) => a.mag - b.mag).slice(0, 3)) rows.push({ art: planetArt(q.name), t: q.name, s: `Planet, ${where(q).toLowerCase()}`, fn: () => this.showPlanet(q) });
        rows.push(...n.filter((r) => !r.first));
      } else {
        if (sun.el > -1) rows.push({ art: sunArt(sun.el), t: "Sun", s: where(sun), fn: () => this.showSun() });
        if (moon.el > 3 && moon.illum > 0.06) rows.push({ art: moonArt(moon.illum, moon.waxing, lat), t: moonName(moon), s: where(moon), fn: () => this.showMoon() });
      }
      if (!shut) rows.push(...clouds);
      if (!dark) { const a = this.afterDark?.(); if (a) rows.push(a); }
    }
    const cut = this._listAll || rows.length <= 7 ? rows : rows.slice(0, 6);
    this.placeEl.classList.toggle("open", open);
    this.sayBtn.setAttribute("aria-expanded", String(open));
    this.countEl.textContent = rows.length ? String(rows.length) : "";
    this.listEl.replaceChildren(...[...cut.map((r) =>
      h("button", { class: "su-r", onclick: () => { if (isMobile()) this.openList(false); r.fn(); } }, h("span", { class: "a", html: r.art }), h("span", { class: "t" }, h("b", {}, r.t), h("small", { class: "num" }, r.s)))),
      cut.length < rows.length ? h("button", { class: "su-more link", onclick: () => { this._listAll = true; this.renderList(); } }, "More") : null].filter(Boolean));
  },

  // ---------------------------------------------------------------- cards
  closeCard() { const c = this.card; c?.remove(); this.card = null; this._asked = null; this.markEl?.remove(); this.markEl = null; return !!c; },
  // art, title, say (one sentence); actions: [{ label, fn, ic }], the most useful first. Behind "More": body
  // (paragraphs), day (what it means for you), facts [[k, v]], fun, learn (a Learn page), note.
  showCard({ art, title, say, body = [], day, facts = [], fun, learn, action, note, open = false }) {
    if (!this.ui) return null;                 // (an answer that came after the sky was closed)
    if (this._asked && this._asked === title) { this.closeCard(); return null; }        // (asked again about what is open: that puts it away)
    const keep = this.markEl, acts = [].concat(action || []).filter(Boolean);
    this._asked = null;
    this.card?.remove();
    this.markEl = keep;
    const paras = [].concat(body).filter(Boolean);
    const rest = [...paras.map((x) => h("p", {}, x)),
      day ? h("p", { class: "day" }, h("b", {}, "For your day "), day) : null,
      facts.length ? h("dl", {}, ...facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", { class: "num" }, v)])) : null,
      fun ? h("p", { class: "fun" }, h("span", { html: icon("spark", 16) }), h("span", {}, fun)) : null,
      learn ? h("button", { class: "btn sm", onclick: () => this.app.learn.open(learn) }, "Learn more") : null,
      note ? h("p", { class: "note" }, note) : null].filter(Boolean);
    const box = h("div", { class: "sc-rest" }, ...rest);
    const more = rest.length ? h("button", { class: "btn sm more", "aria-expanded": String(open), onclick: () => grow(!this.card.classList.contains("full")) }, open ? "Less" : "More") : null;
    const grow = (on) => { this.card?.classList.toggle("full", on); if (more) { more.textContent = on ? "Less" : "More"; more.setAttribute("aria-expanded", String(on)); } };
    this.sayEl = h("p", { class: "say num" }, ...[].concat(say || ""));
    const head = h("div", { class: "sc-h" }, art ? h("span", { class: "a", html: art }) : null, h("div", { class: "t" }, h("b", {}, title), this.sayEl),
      h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.closeCard() }));
    this.card = h("div", { class: `sky-card panel${open ? " full" : ""}`, role: "dialog", "aria-label": title, "data-about": title }, head,
      acts.length || more ? h("div", { class: "sc-b" }, ...acts.map((a, i) => h("button", { class: `btn sm${i ? "" : " primary"}`, onclick: a.fn }, a.ic ? h("span", { html: icon(a.ic, 16) }) : null, a.label)), more) : null, box);
    // (up with a finger for the rest, down to put it away)
    let y0 = null;
    head.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; y0 = e.clientY; try { head.setPointerCapture(e.pointerId); } catch { /* gone already */ } });
    head.addEventListener("pointercancel", () => { y0 = null; });
    head.addEventListener("pointerup", (e) => { if (y0 == null) return; const d = e.clientY - y0; y0 = null; if (d < -24) grow(true); else if (d > 36) { if (this.card?.classList.contains("full")) grow(false); else this.closeCard(); } });
    this.ui.append(this.card);
    this.clearTheCard();
    return this.card;
  },
  // what was tapped stays in sight: the view eases until it stands clear of its card
  clearTheCard() {
    if (!this.card || !this.markEl || this.view.mode === "side" || !isMobile()) return;
    const y = parseFloat(this.markEl.style.top), top = this.card.getBoundingClientRect().top - 46;
    if (!(y > top)) return;
    const dy = y - top;
    this.turnTo(null, clamp(this.view.look - dy * this.view.fov / (this.r.H / this.r.dpr), -80, 88), null, 500);
    this.markEl.animate?.([{ transform: "none" }, { transform: `translateY(${-dy}px)` }], { duration: 500, fill: "forwards", easing: "ease-in-out" });
  },

  showLayer(L, turn = false) {
    const c = (L.anvil ? ANVIL : CLOUDS[L.genus]) || { name: L.name, like: "Cloud", what: "" }, hd = this.cur.head, side = this.view.mode === "side";
    if (turn && !side && this.view.look < 12 && (this.altNow || 0) < 0.1) this.turnTo(null, 24, null, 900);
    const facts = [["Starts at", heightOne(L.base)], ["Tops at", heightOne(L.top)], ["Covers", `${Math.round(L.cover * 100)}% of the sky here`], ["Made of", PHASE[L.phase]], ["Temperature", `${fmt("temp", L.tBase)} at the bottom, ${fmt("temp", L.tTop)} at the top`]];
    if (SPECIES[L.species]) facts.unshift(["Species", `${L.species}: ${SPECIES[L.species]}`]);
    const falls = { rain: `${["St", "Fg"].includes(L.genus) ? "Drizzle" : "Rain"} reaching the ground`, snow: "Snow reaching the ground", virga: "Virga: rain that dries up on its way down" }[L.precip];
    if (falls) facts.push(["Falling from it", falls]);
    const above = (this.altNow || 0) * 1000 > L.top, go = () => { this.closeCard(); if (side) this.setMode("ground"); this.flyTo(above ? 0 : clamp(L.top / 1000 + 0.45, 0.5, ALT_MAX), { look: above ? null : -8 }); };
    this.showCard({ art: cloudArt(L.anvil ? "Cb" : L.genus), title: fullName(L), say: [`${c.like} · `, whole(heightRange(L.base, L.top))], body: c.what, day: c.day, facts, fun: c.fun, learn: `cloud:${L.anvil ? "Cb" : L.genus}`,
      action: { label: above ? "Look from below" : side ? "Fly there" : "Fly above it", ic: "balloon", fn: go },
      note: hd.estimated ? "These heights are estimated from humidity: no model with real cloud data covers this place or time." : null });
  },
  // the pouches under an anvil: faced, and one tap away from flying up to them
  showMammatus() {
    const { mam } = this.standsOut(true), c = MAMMATUS;
    if (!mam) return;
    const over = mam.over > 0.2, side = this.view.mode === "side", storm = (this.cur.head.cells || []).map((c) => bearingOf(moved(c, this.stormAt))).sort((a, b) => a.d - b.d)[0];
    if (!side) this.turnTo(over ? null : mam.az, over ? Math.max(this.view.look, 34) : clamp(Math.atan2(mam.base / 1000 - (this.altNow || 0), Math.max(mam.d, 5)) / DEG, 12, 48), null, 1100);
    this.showCard({ art: cloudArt("mammatus"), title: c.name, say: [`${c.like} · `, whole(`${heightOne(mam.base)} up`)], body: c.what, day: c.day, fun: c.fun, learn: "cloud:mammatus",
      facts: [["They hang at", heightOne(mam.base)], storm && ["The storm", `${milesWords(storm.d)} to the ${dirWord(storm.az)}`]].filter(Boolean),
      action: (this.altNow || 0) < mam.base / 1000 - 2.4 ? { label: "Fly up to them", ic: "balloon", fn: () => { this.closeCard(); if (side) this.setMode("ground"); this.flyTo(clamp(mam.base / 1000 - 1.7, 0.5, ALT_MAX), { look: 14 }); } } : null });
  },
  // a thunderstorm that stands some way off
  showStorm(c = this.standsOut().storm) {
    const k = CLOUDS.Cb, side = this.view.mode === "side";
    if (!c) return;
    if (!side) this.turnTo(c.az, clamp(Math.atan2(c.top / 1000 * 0.45 - (this.altNow || 0), Math.max(c.d, 4)) / DEG, 3, 36), null, 1100);
    this.showCard({ art: cloudArt("Cb"), title: k.name, say: [`Thunderstorm, ${milesWords(c.d)} to the ${dirWord(c.az)} · `, whole(c.base > 150 ? heightRange(c.base, c.top) : `up to ${heightOne(c.top)}`)], body: k.what, day: k.day, fun: k.fun, learn: "cloud:Cb",
      facts: [c.base > 150 && ["Starts at", heightOne(c.base)], ["Tops at", heightOne(c.top)]].filter(Boolean),
      action: { label: "Up to its top", ic: "balloon", fn: () => { this.closeCard(); if (side) this.setMode("ground"); this.flyTo(clamp(c.top / 1000 + 0.2, 1, ALT_MAX), { look: -5 }); } } });
  },
  showSun() {
    const date = new Date((this.t || 0) * 1000), { lat, lon } = this.p, s = A.sun(date, lat, lon);
    if (this.view.mode !== "side") this.turnTo(s.az + 6, clamp(s.el * 0.7 + 6, 8, 60), null);
    const set = A.sunCrossing(this.t, lat, lon, -0.27, false), rise = A.sunCrossing(this.t, lat, lon, -0.27, true), next = set && (!rise || set < rise) ? "set" : "rise";
    this.showCard({ art: sunArt(s.el), title: "The sun", say: set ? `${upWord(s.el)}. Sets at ${clock(new Date(set * 1000), this.tz)}.` : `${upWord(s.el)}, ${Math.max(0, Math.round(s.el))}° above the horizon.`,
      action: { label: next === "set" ? "Watch it set" : "Watch it rise", ic: next === "set" ? "sunset" : "sunrise", fn: () => this.goMoment(next) },
      body: s.el < 8 ? "Low light has crossed 10 to 30 times more air than midday light. On the way, air scatters the blue out sideways. What is left is gold, then orange, then red." : "Sunlight is white. Air scatters its blue part in every direction, which is why the whole sky looks blue and the sun a little yellow.",
      facts: [set && ["Sets", clock(new Date(set * 1000), this.tz)], rise && ["Rises", clock(new Date(rise * 1000), this.tz)], ["Height", `${Math.round(s.el)}° above the horizon`]].filter(Boolean), fun: "The light you see left the sun a little over eight minutes ago.", learn: "colours" });
  },
  showMoon() {
    const date = new Date((this.t || 0) * 1000), { lat, lon } = this.p, m = A.moon(date, lat, lon);
    if (this.view.mode !== "side") this.turnTo(m.az + 4, clamp(m.el * 0.8 + 4, 8, 70), null);
    this.showCard({ art: moonArt(m.illum, m.waxing, lat), title: moonName(m), say: `${Math.round(m.illum * 100)}% lit · ${upWord(m.el).toLowerCase()} in the ${dirWord(m.az)}`,
      action: this.lookCloser ? { label: "Look closer", ic: "scope", fn: () => this.lookCloser("Moon") } : null,
      body: "The moon's shape is the part of its sunlit side that we can see from here. It takes about a month to go through them all.", fun: "It is about as wide as your little fingernail at arm's length, whether it stands high or low.", learn: "stars" });
  },
  showPlanet(q) {
    if (this.view.mode !== "side") this.turnTo(q.az, clamp(q.el * 0.85, 8, 70), 60);
    this.showCard({ art: planetArt(q.name), title: q.name, say: `Planet · ${upWord(q.el).toLowerCase()} in the ${dirWord(q.az)}`, body: PLANET[q.name],
      action: this.lookCloser && q.name !== "Mercury" ? { label: "Look closer", ic: "scope", fn: () => this.lookCloser(q.name) } : null,
      facts: [["Distance", `${Math.round(q.dist * 93).toLocaleString()} million miles`]], fun: "Planets shine steadily. If it twinkles, it is a star.", learn: "stars",
      note: q.name === "Mercury" ? "Too small and too low, even for a telescope at home." : null });
  },

  // ---------------------------------------------------------------- tap anything
  // the direction of a spot on the screen
  rayAt(x, y) {
    const cam = this.lastCam, W = window.innerWidth, H = window.innerHeight, nx = x / W * 2 - 1, ny = 1 - y / H * 2;
    const m = cam.invVP, q = [0, 1, 2, 3].map((r) => m[r] * nx + m[4 + r] * ny + m[8 + r] * 1 + m[12 + r]);
    const d = [0, 1, 2].map((k) => q[k] / q[3] - cam.pos[k]), dl = Math.hypot(...d);
    return d.map((v) => v / dl);
  },
  identify(x, y) {
    const cam = this.lastCam;
    if (!cam || !this.cur) return;
    const W = window.innerWidth, H = window.innerHeight, rd = this.rayAt(x, y);
    const mark = () => { this.markEl?.remove(); this.markEl = h("div", { class: "sky-mark", style: { left: `${x}px`, top: `${y}px` } }); this.ui.append(this.markEl); };
    const pk = this.r.pick(x / W, y / H);
    const date = new Date((this.tDisp ?? this.t) * 1000), { lat, lon } = this.p;
    const sep = (az, el) => { const v = A.dirOf(az, el); return Math.acos(clamp(v[0] * rd[0] + v[1] * rd[1] + v[2] * rd[2], -1, 1)) / DEG; };
    const ground = this.view.mode === "ground", open = pk && (pk.T > 0.25 || this.starry) && !pk.land, near = clamp(this.view.fov / 15, 0.6, 5);
    mark();
    if (ground && open) {
      const sun = A.sun(date, lat, lon), moon = A.moon(date, lat, lon);
      if (sun.el > -1 && !this.starry && sep(sun.az, sun.el) < near) { this.showSun(); this.turn = null; return; }
      if (moon.el > -1 && sep(moon.az, moon.el) < near) { this.showMoon(); this.turn = null; return; }
      if (sun.el < -5 || this.starry) {
        if (this.nightTap?.(rd, sep, date, near)) return;
        const best = this.env().planets.filter((p) => p.el > 0).map((p) => [sep(p.az, p.el), p]).sort((a, b) => a[0] - b[0])[0];
        if (best && best[0] < near * 0.7) { this.showPlanet(best[1]); this.turn = null; return; }
        if ((sun.el < -9 && pk.T > 0.6) || this.starry) { this.showStar(rd, sep, date, near); return; }
      }
    }
    // a cloud: which layer stands at the height the ray met it?
    if (pk && pk.T < 0.86 && pk.cloud < 400) {
      const z = (cam.pos[2] + rd[2] * pk.cloud - this.zOff()) * 1000, hd = this.cur.head, px = cam.pos[0] + rd[0] * pk.cloud, py = cam.pos[1] + rd[1] * pk.cloud, out = this.standsOut();
      // the pouches under an anvil, and the tower of a storm that isn't overhead, are not one of the layers
      const cell = (hd.cell || 3000) / 1000, at = (v) => clamp(Math.round(v / cell + hd.n / 2 - 0.5), 0, hd.n - 1);
      if (out.mam && z > out.mam.base - 1700 && z < out.mam.base + 350 && this.cur.anvil[(at(py) * hd.n + at(px)) * 2 + 1] * hd.mammatus > 0.2) { this.showMammatus(); this.turn = null; return; }
      const tower = out.storm && (hd.cells || []).map((c) => bearingOf(moved(c, this.stormAt))).filter((c) => c.w > 0.25 && Math.hypot(c.x - px, c.y - py) < 13 && z > c.base - 400 && z < c.top + 600).sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py))[0];
      if (tower) { this.showStorm(tower); this.turn = null; return; }
      const L = [...this.cur.head.layers].map((l) => [Math.max(l.base - z, z - l.top, 0) - 60 * l.cover, l]).sort((a, b) => a[0] - b[0])[0]?.[1];
      if (L) { this.showLayer(L); this.sayEl.append(` · ${far(pk.cloud)} away`); return; }
    }
    if (pk?.land) {
      const p = [cam.pos[0] + rd[0] * pk.ground, cam.pos[1] + rd[1] * pk.ground], la = lat + p[1] / 111.2, lo = lon + p[0] / (111.2 * Math.cos(lat * DEG));
      const el = (this.dem?.real ? this.dem.elev : this.cur.head.elev || 0) + this.groundAt(p[0], p[1]) * 1000, d = Math.hypot(p[0], p[1]);
      const city = this.app.nearestCity(la, lo, 14), wet = this.dem?.real && this.dem.heightAt(p[0], p[1]) < this.dem.sea + 0.0008;
      this.showCard({ title: d < 0.4 ? "The ground at your feet" : wet ? "The water out there" : city ? `Toward ${city.name}` : `The ground to the ${dirWord(Math.atan2(p[0], p[1]) / DEG)}`,
        say: `${far(d)} away · ${wet ? "sea level" : `${heightOne(el)} above sea level`}`, body: "Real terrain, measured from space and from the air, dressed in satellite pictures. Trees stand where the pictures show woods.",
        fun: "Distant hills look blue for the same reason the sky does: the air between you and them scatters blue light toward you.",
        action: d > 1.5 ? { label: "Fly there", ic: "balloon", fn: () => this.flyAcross({ lat: la, lon: lo, name: city?.name || null }) } : null });
      return;
    }
    const sunEl = A.sun(date, lat, lon).el;
    this.showCard(sunEl > 6 ? { title: "Clear air", say: "Nothing between you and space.", body: "The blue is sunlight, scattered by air molecules: Rayleigh scattering. It is deepest overhead and pales toward the horizon, where you look through far more air and haze.", fun: "From 60,000 feet up, the sky overhead is nearly black at noon.", learn: "colours" }
      : sunEl > -14 ? { title: "Twilight", say: "The sun is below the horizon, but still lights the air above you.", body: "The dark blue band rising opposite the sunset is the shadow of the Earth itself, and the pink above it is called the Belt of Venus.", learn: "colours" }
        : { title: "Night sky", say: "Clear air.", body: "Give your eyes twenty minutes in the dark, and many more stars appear.", learn: "stars" });
  },
  async showStar(rd, sep, date, near = 3.2) {
    const { lat, lon } = this.p;
    const star = STARS.map((s) => [sep(...Object.values(A.horizontal(s[1], s[2], date, lat, lon))), s]).sort((a, b) => a[0] - b[0])[0];
    // which constellation that spot lies in, by its official boundaries
    const con = await this.constellationAt(rd), act = { label: this.starry ? "Star map off" : "Star map", ic: "constellation", fn: () => { this.closeCard(); this.starMap(); } };
    if (!this.isOpen) return;
    if (star && star[0] < near) this.showCard({ title: star[1][0], say: `Star${con ? ` in ${con.name}` : ""}.`, body: star[1][4] || "One of the brightest stars in the night sky.", fun: "Stars twinkle because their light is bent this way and that by moving air.", learn: "stars", action: act });
    else this.showCard({ title: con ? con.name : "Night sky", say: con?.en && con.en !== con.name ? `Constellation, the ${con.en}.` : "Constellation.", body: "Constellations are pictures people have drawn between stars. The stars in one usually have nothing to do with each other: they only line up as seen from here.", learn: "stars", action: act });
  },

  // ---------------------------------------------------------------- names in the sky
  // Planets, bright stars, constellations, the towns on the horizon and the way you face, each beside its place on the
  // screen. A name fades with the cloud in front of it.
  placeMarks(cam) {
    const el = this.marksEl;
    if (!el) return;
    const show = this.view.mode === "ground" && !this.slicing && !this.arrival && !this.departure && !(this._hush > 1);
    el.classList.toggle("on", show);
    if (!show) return;
    this.placePath(cam);
    const W = window.innerWidth, H = window.innerHeight, { lat, lon } = this.p, tm = this.tDisp ?? this.t, names = this.prefs.skyNames !== false;
    const key = `${Math.round(tm / 60)}|${lat}|${lon}|${this.starry ? 1 : 0}|${this.figureNames ? 1 : 0}|${names}|${[0.4, 1.2, 1.6, 45, 48, 50].filter((f) => this.view.fov < f).length}|${this.closer?.name || ""}|${this.sats?.length || 0}`;
    if (this._mkKey !== key) {
      const old = new Map((this.marks || []).map((q) => [`${q.k}${q.n}`, q]));
      this._mkKey = key;
      const date = new Date(tm * 1000), sunEl = this.starry ? -30 : A.sun(date, lat, lon).el, list = [], wide = this.view.fov;
      if (names || this.starry) {
        if (sunEl < -4) for (const p of A.planets(date, lat, lon)) if (p.el > 2 && p.mag < 2 && p.name !== this.closer?.name) list.push({ k: "planet", n: p.name, az: p.az, el: p.el, w: 0 });
        if (sunEl < -9) for (const s of STARS) { if ((s[3] > (wide < 45 ? 2.2 : 1.0) && !s[5]) || s[0] === this.closer?.name) continue; const q = A.horizontal(s[1], s[2], date, lat, lon); if (q.el > 4) list.push({ k: "star", n: s[0], az: q.az, el: q.el, w: 1 + s[3] }); }
        if (this.starry) for (const c of this.figureNames || []) { const q = A.horizontal(c.ra, c.dec, date, lat, lon); if (q.el > 6 && c.rank < (wide < 50 ? 4 : 3)) list.push({ k: "con", n: c.name, az: q.az, el: q.el, w: 4 + c.rank }); }
        if (sunEl < -4) list.push(...(this.nightMarks?.(date) || []));
      }
      // towns: the biggest and nearest within sight, each at its bearing on the horizon
      const towns = [];
      if (names) for (const c of this.app.cities || []) {
        const dy = (c.lat - lat) * 111.2, dx = (c.lon - lon) * 111.2 * Math.cos(lat * DEG), r = Math.hypot(dx, dy);
        if (r > 3 && r < 90 && c.name !== this.p.name) towns.push({ k: "town", n: c.name, r, az: Math.atan2(dx, dy) / DEG, x: dx, y: dy, w: 2 + r / 25 - Math.log10(Math.max(c.pop, 1000)) * 0.55 });
      }
      towns.sort((a, b) => a.w - b.w);
      const kept = [];
      for (const t of towns) if (kept.length < 9 && kept.every((q) => Math.abs(wrapDeg(q.az - t.az)) > 14)) kept.push(t);
      const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].map((n, i) => ({ k: `dir${i % 2 ? "" : " main"}`, n, az: i * 45, el: 0, w: -1 }));
      this.marks = [...dirs, ...list, ...kept].map((q) => {
        const o = old.get(`${q.k}${q.n}`);
        return { ...q, see: o?.see ?? 0, el0: o?.el0 || h("span", { class: `mk ${q.k}` }, q.n, q.k === "town" ? h("small", {}, ` ${far(q.r)}`) : null) };
      });
      el.replaceChildren(...this.marks.map((q) => q.el0));
    }
    // how open the sky is where each name stands, read from the picture a few times a second
    const now = performance.now();
    const aside = (this.asideT || 0) > 0.5, starry = this.starry ? 1 : this._starry ?? 0;
    this.r.wantOpen = starry > 0 && !aside;
    const P = cam.vp, taken = [], up = this.altNow || 0, free = this.freeArea(), y0 = free.top * H - 6, y1 = free.bottom * H - 4;
    const look = starry > 0 && now - (this._seeAt || 0) > 240;
    if (look) this._seeAt = now;
    const seen = (this.cur?.head.layers || []).reduce((s, L) => (L.top / 1000 < up ? s * (1 - clamp(L.cover, 0, 1)) : s), 1) > 0.35;      // (the land, from up here)
    let shown = 0;
    for (const q of this.marks) {
      const dir = q.k.startsWith("dir"), land = q.k === "town" || dir;
      if (q.at) { const a = q.at(); if (a) { q.az = a.az; q.el = a.el; q.dim = a.dim ?? 1; } else q.dim = 0; }
      const v = q.k === "town" ? (() => { const z = this.groundAt(q.x, q.y) + 0.05 - (this.curve || 0) * q.r * q.r - cam.pos[2]; const l = Math.hypot(q.x, q.y, z); return [q.x / l, q.y / l, Math.max(z / l, -0.02 - up / q.r)]; })() : A.dirOf(q.az, q.el);
      const X = cam.pos[0] + v[0] * 500, Y = cam.pos[1] + v[1] * 500, Z = cam.pos[2] + v[2] * 500;
      const w = P[3] * X + P[7] * Y + P[11] * Z + P[15];
      const sx = ((P[0] * X + P[4] * Y + P[8] * Z + P[12]) / w * 0.5 + 0.5) * W, sy = (0.5 - (P[1] * X + P[5] * Y + P[9] * Z + P[13]) / w * 0.5) * H;
      let vis = w > 0 && sx > 24 && sx < W - 40 && sy > y0 && sy < y1 ? 1 : 0;
      if (land) { if (dir ? up > 0.6 && !seen : !seen) vis = 0; }
      else if (vis) {
        if (look && !aside) { const t = this.r.openAt(sx / W, sy / H); if (t != null) q.see = q.see * 0.45 + 0.55 * (t < 0.33 ? 0 : t); }
        vis *= Math.min(1, starry * 2.4) * (aside ? 1 : q.see) * (q.dim ?? 1);      // (a bright moon takes the faint stars, not the names)
        if (!q.at && shown >= 14) vis = 0;
      }
      const half = (q.n.length * 7.2 + (q.k === "town" ? 42 : 0)) / 2 + 7, tall = dir ? 13 : 18;
      if (vis > 0.05 && taken.some(([a, b, w2]) => Math.abs(a - sx) < half + w2 && Math.abs(b - sy) < tall)) vis = 0;
      if (vis > 0.05) { taken.push([sx, sy, half]); if (!land) shown++; } else vis = 0;
      q.el0.style.opacity = vis ? vis.toFixed(2) : "0";
      if (vis) q.el0.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
  },
};
