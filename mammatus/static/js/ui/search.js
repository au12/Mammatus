// Search for anything: a place, a map, something to learn, a setting. Your places and the bundled cities answer at
// once; the geocoder adds the rest. Opened for a purpose (the Sky, the Forecast) it lists places only and takes
// you there.
import { h, debounce, onOutside } from "../util.js";
import { icon } from "./icons.js";
import { get } from "../api.js";
import { MAPS, CLOUDS, MAMMATUS, WORDS, mapInfo, familyOf } from "../know.js";
import { hasMap, swatchOf } from "./picker.js";
import { TOPICS } from "./learn.js";

const PLANETS = [["Moon", "The craters through a telescope", ["moon", "lunar"]], ["Venus", "Planet", ["evening star", "morning star", "planet"]], ["Mars", "Planet", ["red planet", "planet"]], ["Jupiter", "Planet, with its four moons", ["planet"]], ["Saturn", "Planet, with its rings", ["planet", "rings"]], ["Mercury", "Planet", ["planet"]], ["Space station", "When it passes over you", ["iss", "satellite", "nasa"]], ["Aurora", "If it glows over you tonight", ["northern lights", "southern lights", "aurora borealis", "aurora australis"]]];
const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const SETTINGS = [["units", "Units", "Fahrenheit, inches, miles"], ["map", "Map settings", "Transitions, strength of the colors"], ["alerts", "Notifications", "Tell my phone about weather"], ["account", "Account and security", "Password, two-step sign-in"], ["help", "Help and tour", "Show me around, keyboard shortcuts"]];

export class Search {
  constructor(app) {
    this.app = app;
    this.input = h("input", { type: "search", autocomplete: "off", spellcheck: "false", "aria-label": "Search" });
    this.results = h("div", { class: "results", role: "listbox" });
    this.el = h("div", { class: "popover search panel" },
      h("div", { class: "sbox" }, h("span", { html: icon("search", 18), style: { opacity: 0.7 } }), this.input, h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.close() })),
      this.results);
    document.getElementById("ui").append(this.el);
    this.sel = 0;
    this.items = [];
    this.mode = {};
    this.input.addEventListener("input", () => this.query());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { this.sel = Math.min(this.items.length - 1, this.sel + 1); this.paint(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { this.sel = Math.max(0, this.sel - 1); this.paint(); e.preventDefault(); }
      else if (e.key === "Enter") { const it = this.items[this.sel]; if (it) this.pick(it); }
      else if (e.key === "Escape") { e.stopPropagation(); this.close(); }
    });
    this.remote = debounce((q) => this.geocode(q), 260);
  }

  // sky, forecast: only places, and what to do with the one that is picked. then: something else to do with it
  open(mode = {}) {
    this.mode = mode;
    const only = mode.sky || mode.forecast || mode.then;
    this.input.placeholder = mode.sky ? "Whose sky?" : only ? "Which place?" : "Places, maps, clouds, stars, words…";
    this.el.classList.add("open");
    this.input.value = "";
    this.query();
    setTimeout(() => this.input.focus(), 30);
    if (!only) this.heavens();
    this.off?.();
    this.off = onOutside(this.el, () => this.close());
  }

  // the names in the sky: the stars, the showpieces and the constellations come with the first search
  async heavens() {
    if (this._sky) return;
    this._sky = [];
    try {
      const [a, b, c] = await Promise.all([import("../sky/starnames.js"), import("../sky/deep.js"), fetch("/data/constellations.json").then((r) => r.json())]);
      const deep = new Set(b.SHOW.map((q) => q.name));
      this._sky = [...b.SHOW.map((q) => [q.name, q.say, ["nebula", "galaxy", "cluster"].filter((w) => q.name.toLowerCase().includes(w))]), ...a.STARS.filter((q) => !deep.has(q[0])).map((q) => [q[0], `Star. ${q[4]}`, ["star"]]), ...c.names.map(([n, en]) => [n, `Constellation${en && en !== n ? `, the ${en}` : ""}`, ["constellation", en]])];
      if (this.isOpen() && this.input.value.trim()) this.query();
    } catch { this._sky = null; }
  }

  close() { this.el.classList.remove("open"); this.off?.(); this.off = null; this.input.blur(); }
  isOpen() { return this.el.classList.contains("open"); }

  query() {
    const q = this.input.value.trim();
    const app = this.app, only = this.mode.sky || this.mode.forecast || this.mode.then;
    this.items = [];
    this.sel = 0;
    if (!q) {
      for (const [i, p] of app.points.slice(0, 8).entries()) this.items.push({ kind: i ? "saved" : "home", name: p.name, sub: i ? "One of your places" : "Home", lat: p.lat, lon: p.lon, elev: p.elev });
      this.items.push({ kind: "here", name: "Where I am", sub: "Ask this device for its location" });
      if (!only && app.skies.on) this.items.push({ kind: "die", name: "Surprise me", sub: "To a sky worth seeing, somewhere on Earth" });
      this.paint();
      return;
    }
    const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) {
      const lat = +m[1], lon = +m[2];
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) this.items.push({ kind: "coord", name: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, sub: "Coordinates", lat, lon });
    }
    const nq = norm(q);
    for (const [i, p] of app.points.entries()) if (norm(p.name).includes(nq)) this.items.push({ kind: i ? "saved" : "home", name: p.name, sub: i ? "One of your places" : "Home", lat: p.lat, lon: p.lon, elev: p.elev });
    if (!only) this.items.push(...this.things(nq));
    if (!only) for (const r of app.catalog.regions) if (norm(r.name).includes(nq)) this.items.push({ kind: "region", name: r.name, sub: "Show this region", bbox: r.bbox });
    const local = [];
    for (const c of app.cities) {
      const n = norm(c.name);
      if (n.startsWith(nq)) local.push([c, 0]);
      else if (nq.length > 2 && n.includes(nq)) local.push([c, 1]);
      if (local.length > 60) break;
    }
    local.sort((a, b) => a[1] - b[1] || b[0].pop - a[0].pop);
    for (const [c] of local.slice(0, 6)) this.items.push({ kind: "city", name: c.name, sub: [c.adm, c.cc].filter(Boolean).join(", "), lat: c.lat, lon: c.lon });
    this.paint();
    if (q.length >= 3 && !m) this.remote(q);
  }

  // maps, clouds, lessons, words and settings that match, the ones whose name says it first
  things(nq) {
    if (nq.length < 2) return [];
    const app = this.app, out = [];
    // 0: the name starts with it, 1: a word of the name does, 2: something said about it does, 3: no
    const rank = (name, ...rest) => {
      const n = norm(name), words = (s) => norm(s).split(/[\s,/()-]+/).some((w) => w.startsWith(nq));
      return n.startsWith(nq) ? 0 : words(n) ? 1 : rest.flat().some((r) => r && (norm(r).startsWith(nq) || words(r))) ? 2 : 3;
    };
    const add = (r, it) => { if (r < 3) out.push([r, it]); };
    const kin = new Map();                      // (of maps that are near-twins only the one that fits best is offered)
    for (const k of [...Object.keys(MAPS), ...app.catalog.satellite.map((s) => `sat:${s.id}`)]) {
      if (!hasMap(app, k)) continue;
      const i = k.startsWith("sat:") ? mapInfo({ type: "sat", product: k.slice(4) }, app.catalog) : MAPS[k];
      const r = rank(i.name, i.also, i.short), fam = familyOf(k), it = { kind: "map", name: i.name, sub: `Map · ${i.short}`, key: k };
      if (!fam) add(r, it);
      else if (r < (kin.get(fam)?.[0] ?? 3)) kin.set(fam, [r, it]);
    }
    for (const [r, it] of kin.values()) add(r, it);
    for (const [n, d, also] of [...PLANETS, ...(this._sky || [])]) if (n !== "Aurora" || hasMap(app, "aurora")) add(rank(n, also), { kind: "up", name: n, sub: `In the Sky · ${d}` });
    if (app.skies.on) add(rank("Surprise me", "random sky"), { kind: "die", name: "Surprise me", sub: "To a sky worth seeing, somewhere on Earth" });
    for (const [g, c] of [...Object.entries(CLOUDS), ["mammatus", MAMMATUS]]) add(rank(c.name, c.also, c.like), { kind: "learn", name: c.name, sub: `Cloud · ${c.like}`, page: `cloud:${g}` });
    for (const t of TOPICS) add(rank(t.title, t.also), { kind: "learn", name: t.title, sub: `Learn · ${t.sub}`, page: t.id });
    for (const [w, d] of WORDS) add(rank(w), { kind: "word", name: w, sub: d, page: "words" });
    for (const [id, n, d] of SETTINGS) add(rank(n, d), { kind: "setting", name: n, sub: `Settings · ${d}`, page: id });
    return out.map((x, i) => [...x, i]).sort((a, b) => a[0] - b[0] || a[2] - b[2]).slice(0, 8).map((x) => x[1]);
  }

  async geocode(q) {
    try {
      const { results } = await get(`/geocode?q=${encodeURIComponent(q)}`, { quiet: true });
      if (this.input.value.trim() !== q) return;
      const seen = new Set(this.items.filter((i) => i.lat != null).map((i) => `${i.name}|${Math.round(i.lat * 10)}|${Math.round(i.lon * 10)}`));
      for (const r of results) {
        const k = `${r.name}|${Math.round(r.lat * 10)}|${Math.round(r.lon * 10)}`;
        if (seen.has(k)) continue;
        this.items.push({ kind: "geo", name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(", "), lat: r.lat, lon: r.lon, elev: r.elevation });
      }
      this.paint();
    } catch { /* geocoder is optional */ }
  }

  paint() {
    const ic = { here: "locate", saved: "starFill", home: "house", die: "die", up: "constellation", region: "map", coord: "pin", city: "pin", geo: "pin", learn: "book", word: "book", setting: "settings", map: "layers" };
    this.results.replaceChildren(...this.items.map((it, i) => h("button", { class: `sres${i === this.sel ? " sel" : ""}`, role: "option", "aria-selected": String(i === this.sel), onclick: () => this.pick(it), onmousemove: () => { if (this.sel !== i) { this.sel = i; [...this.results.children].forEach((b, k) => b.classList.toggle("sel", k === i)); } } },
      it.kind === "map" ? h("span", { class: "ic", style: { background: swatchOf(this.app, it.key) } }) : h("span", { class: `ic is-${it.kind}`, html: icon(ic[it.kind], 16) }),
      h("span", { class: "tx" }, h("b", {}, it.name), h("small", {}, it.sub)))));
    if (!this.items.length && this.input.value.trim()) this.results.replaceChildren(h("div", { class: "empty" }, "Nothing by that name yet…"));
  }

  pick(it) {
    const app = this.app, mode = this.mode;
    this.close();
    if (it.kind === "die") { app.surprise(); return; }
    if (it.kind === "up") { app.lookUp(it.name); return; }
    if (it.kind === "map") { app.leaveSky(); app.showMap(it.key); return; }
    if (it.kind === "learn" || it.kind === "word") { app.learn.open(it.page, it.kind === "word" ? it.name : null); return; }
    if (it.kind === "setting") { app.openSettings(it.page); return; }
    if (it.bbox) { app.leaveSky(); app.renderer.camera.fitBounds(it.bbox); app.renderer.poke(); return; }
    if (it.kind === "here") { app.locate(mode); return; }
    app.goPlace({ name: it.name, lat: it.lat, lon: it.lon, elev: it.elev ?? null }, mode);
  }
}
