// Mammatus app bootstrap and glue.
import { h, $, clamp, isMobile, isTouch, debounce, throttle, hashParams, setHash, haversineKm, onOutside, fmtLatLon } from "./util.js";
import * as API from "./api.js";
import { Renderer } from "./engine/renderer.js";
import { BASEMAPS } from "./engine/tiles.js";
import { Controls } from "./engine/controls.js";
import { decodeBoundaries, decodeStars } from "./data/basemap.js";
import { loadMilkyWay, withFaintStars } from "./milkyway.js";
import { loadImage } from "./engine/gl.js";
import { Layers, bestSteps, cmapOf } from "./layers.js";
import { setUnits, fmt, compass, toDisplay, label } from "./units.js";
import { runLabel, zoneOf, solarElevation } from "./time.js";
import { forecastFor, nowIndex, codeWords } from "./forecast.js";
import { wxArt } from "./art.js";
import { icon } from "./ui/icons.js";
import { logoSVG } from "./ui/logo.js";
import { authFlow } from "./ui/auth.js";
import { Picker, quickMaps, keyOf, nameOf, hasMap, kinOf, liveOf, swatchOf, MODEL_WORDS } from "./ui/picker.js";
import { Timeline } from "./ui/timeline.js";
import { Legend } from "./ui/legend.js";
import { Drawer } from "./ui/drawer.js";
import { PointCard } from "./ui/pointcard.js";
import { Search } from "./ui/search.js";
import { Learn } from "./ui/learn.js";
import { welcome, NEWS } from "./ui/welcome.js";
import { promptDialog } from "./ui/modal.js";
import { toast, toastError } from "./ui/toast.js";
import { inWords, mapInfo } from "./know.js";
import { AlertsLayer } from "./alerts-layer.js";
import { Lightning } from "./lightning.js";
import { Fronts } from "./fronts.js";
import * as pwa from "./pwa.js";
import { sanitizePrefs } from "./prefs.js";
import { LazySky, zoomFrom } from "./sky/lazy.js";
import { Skies, country } from "./skies.js";

const BASEMAP_CHOICES = [
  ["esri", "Satellite", BASEMAPS.esri.note],
  ["s2", "Sentinel-2", BASEMAPS.s2.note],
  ["classic", "Classic", "NASA Blue Marble globe; a plain map when zoomed in"],
  ["dark", "Dark", "Plain dark map everywhere: the weather stands out most"],
];
// The four places to be, always in reach: a rail on the left of a wide screen, a bar along the bottom of a phone
// what is measured in units that say nothing to most people: the words come first, the number after them
const SAID = new Set(["refl", "cape", "srh", "pwat"]);
const PLACES = [["map", "Map", "map"], ["forecast", "Forecast", "week"], ["sky", "Sky", "sky"], ["learn", "Learn", "book"]];

const splashMsg = (t) => { const m = $("#splash .msg"); if (m) m.textContent = t; };
const VIEW_KEY = "mm.view";

class App {
  constructor(user, { safe = false } = {}) {
    this.user = user;
    this.prefs = sanitizePrefs(user.prefs);
    // safe mode (after a failed start): leave out the saved layer, view mode and position
    if (safe) { delete this.prefs.lastSource; delete this.prefs.mode; this.safe = true; }
    this.state = { source: null };
    this.points = [];
    this.runs = {};
    this.cities = [];
    this.playing = false;
    this.at = "map";          // which of the four places is open
    this.unread = 0;
    this.skies = new Skies(this);
  }

  // Battery saver belongs to the device, not to the account: what was chosen on the laptop would run the phone at full detail
  saver(on) {
    try { if (on !== undefined) localStorage.setItem("mm.saver", on ? "1" : "0"); const v = localStorage.getItem("mm.saver"); if (v) return v === "1"; } catch { /* no storage */ }
    return this.prefs.lowPower === true || isMobile() || isTouch();
  }

  // ------------------------------------------------------------------ boot
  async boot() {
    setUnits(this.prefs.units);
    const lowPower = this.saver();
    document.body.classList.toggle("low-power", lowPower);
    const canvas = $("#globe");
    this.renderer = new Renderer(canvas, { lowPower });
    const r = this.renderer;
    const cam = r.camera;
    this.applyBasemap(this.basemapId());
    this.restoreView();
    splashMsg("Loading the planet…");
    const assetsP = Promise.all([
      fetch("/data/boundaries.bin").then((x) => x.arrayBuffer()),
      fetch("/data/stars.bin").then((x) => x.arrayBuffer()),
      fetch("/data/cities.json").then((x) => x.json()),
    ]);
    const [catalog, runs, points] = await Promise.all([API.get("/catalog"), API.get("/runs"), API.get("/points")]);
    this.catalog = catalog;
    this.runs = sortRuns(runs.runs);
    this.points = points;
    await r.loadEarth(!lowPower);
    const [bnd, stars, cities] = await assetsP;
    const catalogStars = decodeStars(stars);
    r.setStars(catalogStars);
    // the Milky Way and its faint stars arrive after the planet: nothing waits on them
    loadMilkyWay(r.gl, lowPower).then((mw) => { r.setMilkyWay(mw); r.setStars(withFaintStars(catalogStars, mw.faint)); }).catch(() => {});
    this.basemap(decodeBoundaries(bnd));
    this.cities = cities.map(([name, adm, cc, lat, lon, pop, rank]) => ({ name, adm, cc, lat, lon, pop, rank }));

    this.overlay = r.labels;
    this.overlay.setCities(cities);
    this.overlay.setPoints(this.points);
    this.layers = new Layers(this);
    this.alerts = new AlertsLayer(this);
    this.lightning = new Lightning(this);
    this.fronts = new Fronts(this);
    this.buildUI();
    this.sky = new LazySky(this);
    this.bindLayers();
    this.bindControls();
    this.bindKeys();
    this.startEvents();

    const deepLink = hashParams();  // read before the app starts rewriting the hash with its own state
    const initial = this.initialSource();
    await this.setSource(initial.source, { fhrTarget: initial.fhr });
    if (initial.time) this.nearTime(initial.time);
    if (this.prefs.alerts !== false) this.alerts.setEnabled(true);
    this.bindOverlays();
    if (this.prefs.lightning) this.setLightning(true);
    if (this.prefs.fronts) this.setFronts(true);
    if (this.prefs.liveClouds !== false) this.loadLiveClouds();
    if (["point", "alert", "layer", "model", "ll", "sky", "go"].some((k) => deepLink.has(k))) this.handleDeepLink(deepLink);
    window.addEventListener("hashchange", () => { if (performance.now() - Math.max(this._ownBack || -1e9, this._ownBackHash || -1e9) < 1000) return; this.handleDeepLink(); });
    r.requestRender();
    // hide the splash once the globe has drawn
    await new Promise((res) => { const f = () => { r.removeEventListener("frame", f); res(); }; r.addEventListener("frame", f); r.requestRender(); });
    setTimeout(() => $("#splash")?.classList.add("gone"), 350);
    setTimeout(() => $("#splash")?.remove(), 1400);
    pwa.register(() => toast("Mammatus was updated", { body: "Reload to use the new version.", ms: 0, action: { label: "Reload", fn: () => location.reload() } }));
    pwa.onMessage((m) => { if (m?.type === "open") this.openUrl(m.url); });
    pwa.resync();
    this.railWeather();
    setInterval(() => { if (!document.hidden) this.railWeather(); }, 10 * 60000);
    if (this.prefs.seen !== NEWS && !["sky", "point", "go"].some((k) => deepLink.has(k))) setTimeout(() => { if (this.at === "map" && !this._skyAsked) welcome(this); }, 1500);
    API.get("/notifications?limit=50").then((n) => this.setUnread(n.filter((x) => !x.read).length)).catch(() => {});
  }

  basemap(b) {
    const r = this.renderer;
    const line = (id, color, width, z, minZoom = -9, extra = {}) => r.setLines(`base:${id}`, b[id], { color, width, z, minZoom, halo: 0.6, haloColor: [0, 0, 0, 0.35], ...extra });
    line("coast", [0.86, 0.9, 1, 0.55], 1.0, 1);
    line("countries", [0.86, 0.9, 1, 0.48], 0.95, 2);
    // faint lines skip the halo pass: it was invisible under them and doubled their vertex work
    line("provinces", [0.86, 0.9, 1, 0.28], 0.7, 2, 3, { halo: 0 });
    line("states", [0.86, 0.9, 1, 0.5], 0.9, 2, 2.6);
    line("lakes", [0.86, 0.9, 1, 0.35], 0.7, 2, 3, { halo: 0 });
    line("counties", [0.86, 0.9, 1, 0.16], 0.6, 1, 5.6, { halo: 0 });
    if (this.prefs.counties === false) r.setLineStyle("base:counties", { visible: false });
  }

  restoreView() {
    const cam = this.renderer.camera;
    cam.mode = ["globe", "auto", "map"].includes(this.prefs.mode) ? this.prefs.mode : "auto";
    let v = null;
    try { v = this.safe ? null : JSON.parse(localStorage.getItem(VIEW_KEY) || "null"); } catch { /* private mode or junk */ }
    const ok = v && [v.lon, v.lat, v.zoom].every(Number.isFinite);
    if (ok && this.prefs.rememberView !== false) { cam.lon = v.lon; cam.lat = v.lat; cam.zoom = v.zoom; }
    else { cam.lon = -82.5; cam.lat = 34.5; cam.zoom = 1.5; this.introFly = true; }
    cam.sanitize();
  }

  saveView = debounce(() => {
    const c = this.renderer.camera;
    if (![c.lon, c.lat, c.zoom].every(Number.isFinite)) return;
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ lon: +c.lon.toFixed(3), lat: +c.lat.toFixed(3), zoom: +c.zoom.toFixed(2) })); } catch { /* ignore */ }
  }, 800);

  initialSource() {
    const hp = this.safe ? new URLSearchParams() : hashParams();
    const last = this.prefs.lastSource;
    const models = this.catalog.models.map((m) => m.id);
    const pickRun = (m) => this.runs[m]?.[0]?.run;
    // a product id from a link or an older version may not exist (or not for this model)
    const productFor = (m, p) => (this.catalog.products.some((x) => x.id === p && (m === "best" || x.models.includes(m))) ? p : "t2m");
    const best = (p) => { const product = productFor("best", p), st = bestSteps(this, product)[0]; return st ? { type: "model", best: true, model: st.model, run: st.run, product } : null; };
    if (hp.get("m") === "best") {
      const src = best(hp.get("p")), f = hp.get("t") != null ? Number(hp.get("t")) : null;
      if (src) return { source: src, time: Number.isFinite(f) && f > 0 ? f * 1000 : null };
    }
    if (hp.get("m") && models.includes(hp.get("m"))) {
      const m = hp.get("m");
      const run = (this.runs[m] || []).find((x) => x.run === hp.get("r")) ? hp.get("r") : pickRun(m);
      const f = hp.get("f") != null ? Number(hp.get("f")) : null;
      if (run) return { source: { type: "model", model: m, run, product: productFor(m, hp.get("p")), pinned: hp.get("r") === run && run !== pickRun(m) }, fhr: Number.isInteger(f) ? f : null };
    }
    if (last?.type === "radar" || last?.type === "aurora") return { source: { type: last.type } };
    if (last?.type === "sat" && this.catalog.satellite.some((x) => x.id === last.product)) return { source: last };
    // (a view saved before there was a best forecast starts using it; a model picked since then stays picked)
    if (!last || last.best !== false) { const src = best(last?.product || "t2m"); if (src) return { source: src }; }
    const m = last?.model && models.includes(last.model) && pickRun(last.model) ? last.model : models.find((x) => pickRun(x)) || models[0];
    return { source: { type: "model", model: m, run: pickRun(m), product: productFor(m, last?.product) } };
  }

  model(id) { return this.catalog.models.find((m) => m.id === id); }
  mobile() { return isMobile(); }
  frameMs() { return this.timeline.frameMs(); }
  currentTime() { return this.layers.step()?.time || new Date(); }

  // ------------------------------------------------------------------ the shell
  buildUI() {
    const ui = $("#ui");
    // the rail: the four places, then settings
    const item = (id, label, ic, fn) => h("button", { class: "rl", "data-id": id, onclick: fn }, h("span", { class: "ic", html: icon(ic, 23) }), h("span", { class: "lb" }, label));
    this.rail = h("nav", { class: "rail", "aria-label": "Mammatus" },
      h("button", { class: "rl-logo", title: "Back to my place", "aria-label": "Mammatus: back to my place", html: logoSVG({ size: 40 }), onclick: () => { this.go("map"); this.flyHome(); } }),
      ...PLACES.map(([id, label, ic]) => item(id, label, ic, () => this.go(id))), h("span", { class: "gap" }), item("settings", "Settings", "settings", () => this.openSettings()));
    const skyBtn = this.rail.querySelector('[data-id="sky"]');
    for (const ev of ["pointerenter", "pointerdown"]) skyBtn.addEventListener(ev, () => this.sky?.prewarm?.(this.homePlace()));
    // the top: search, the quick maps, what is drawn on the map, the inbox
    this.bell = h("button", { class: "iconbtn panel bell", "aria-label": "Inbox", title: "Inbox", html: icon("bell", 20), onclick: () => (this.drawer.isOpen() && this.drawer.tab === "inbox" ? this.drawer.close() : this.drawer.open("inbox")) });
    const optBtn = h("button", { class: "iconbtn panel opts", "aria-label": "What to draw on the map", title: "What to draw on the map", "aria-haspopup": "dialog", html: icon("sliders", 20) });
    this.chips = h("div", { class: "chips", role: "group", "aria-label": "Quick maps" });
    this.chips.addEventListener("scroll", () => this.chips.classList.toggle("moved", this.chips.scrollLeft > 4), { passive: true });
    this.allName = h("small", {});
    this.allBtn = h("button", { class: "mapchip all", "aria-haspopup": "dialog", "aria-expanded": "false", title: "All maps (L)", onclick: () => this.picker.toggle() }, h("span", { class: "ic", html: icon("layers", 17) }), h("span", {}, "All maps"), this.allName);
    ui.append(h("header", { class: "topbar" },
      h("button", { class: "searchbox panel", title: "Search ( / )", onclick: () => this.search.open() }, h("span", { html: icon("search", 18) }), h("span", { class: "ph" }, "Search places and more"), h("span", { class: "kbd" }, "/")),
      h("div", { class: "maprow" }, this.allBtn, this.chips), h("div", { class: "tb-end" }, optBtn, this.bell)), this.rail);
    this.picker = new Picker(this);
    this.search = new Search(this);
    this.learn = new Learn(this);
    this.layersMenu(optBtn);
    this.modeBtn = h("button", { "aria-label": "Globe or flat map", title: "Globe or flat map (G)", onclick: () => this.cycleMode() });
    ui.append(h("div", { class: "fab panel" },
      h("button", { "aria-label": "Zoom in", title: "Zoom in", html: icon("plus", 18), onclick: () => this.zoomBy(0.8) }),
      h("button", { "aria-label": "Zoom out", title: "Zoom out", html: icon("minus", 18), onclick: () => this.zoomBy(-0.8) }),
      h("hr"), this.modeBtn,
      h("button", { "aria-label": "Where I am", title: "Where I am", html: icon("locate", 18), onclick: () => this.locate() })));
    this.renderModeBtn();
    this.timeline = new Timeline(this);
    this.legend = new Legend(this);
    this.drawer = new Drawer(this);
    this.card = new PointCard(this);
    this.readout = h("div", { class: "readout panel" });
    this.attrib = h("div", { class: "attrib" });
    this.loadbar = h("div", { class: "loadingbar" });
    ui.append(this.readout, this.attrib);
    document.body.append(this.loadbar);
    this.renderPlace();
    this.bindDock();
    this.bindBack();
  }

  railWidth() { return this.mobile() ? 0 : this.rail?.offsetWidth || 0; }

  // which of the four places is lit
  renderPlace() {
    const at = this.learn?.isOpen() ? "learn" : this.sky?.isOpen && !this.sky.leaving ? "sky" : this.drawer?.isOpen() && ["forecast", "charts", "sounding", "alerts"].includes(this.drawer.tab) ? "forecast" : "map";
    this.at = at;
    document.body.dataset.at = at;
    for (const b of this.rail.querySelectorAll(".rl")) { const on = b.dataset.id === at; b.classList.toggle("sel", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
  }

  // go to one of them
  go(id) {
    const was = this.at;
    this.search.close();
    this.picker.toggle(false);
    if (id !== "learn") this.learn.close();
    if (id !== "forecast" && id !== "map" ? false : id === "map" && this.drawer.isOpen()) this.drawer.close();
    if (id === "map") this.leaveSky();
    else if (id === "forecast") { if (this.at !== "forecast" || !this.drawer.isOpen()) this.openForecast(); }
    else if (id === "sky") {
      if (this.drawer.isOpen()) this.drawer.close();
      if (!this.sky?.isOpen) this.openSky(this.homePlace());
      else if (was === "sky") this.sky.goHome?.();         // (pressed again on a trip: back to your own sky)
    }
    else if (id === "learn") { if (this.learn.isOpen()) this.learn.open("home"); else this.learn.open(); }
    this.renderPlace();
  }
  leaveSky() { if (this.sky?.isOpen && !this.sky.leaving) { this.stayQuiet = true; this.sky.exit(); setTimeout(() => { this.stayQuiet = false; }, 1300); } }
  onSky() { this.renderPlace(); this.dock?.(); }
  onLearn() { if (this.learn.isOpen()) this._where?.told?.(); document.body.classList.toggle("learn-open", this.learn.isOpen()); this.renderer.covered = this.learn.isOpen(); this.renderer.requestRender(); if (this.sky?.isOpen) this.sky.kick(); this.renderPlace(); }

  // the country (or the state) a place lies in, for the small line under its name
  landOf(p) {
    const c = this.nearestCity(p.lat, p.lon, 160);
    if (!c) return fmtLatLon(p.lat, p.lon);
    return c.cc === "US" || c.cc === "CA" || c.cc === "AU" ? c.adm || country(c.cc) : country(c.cc) || fmtLatLon(p.lat, p.lon);
  }
  // does this device get notices when the app is closed? (null: nobody can say)
  async pushOn() { try { return pwa.pushSupport().ok ? !!(await pwa.currentSubscription()) : false; } catch { return null; } }
  // Good skies: a nudge before an evening worth going outside for. Offered where the wish arises, after a good outlook,
  // to people who don't have it, and no more than a few times.
  async loadGoodSkies() { try { this.goodSkies = (await API.get("/rules", { quiet: true })).find((r) => r.kind === "good_skies") || null; } catch { this.goodSkies = undefined; } }
  offerGoodSkies(p) {
    if (this.goodSkies !== null || (this.prefs.skiesAsked || 0) >= 5) return null;
    this.savePref("skiesAsked", (this.prefs.skiesAsked || 0) + 1);
    return { label: "Tell me about evenings like this", fn: () => this.goodSkiesOn(this.savedPoint(p) || this.points[0] || p) };
  }
  // switches it on (or off, or changes what counts) for one of your places; resolves with the rule
  async goodSkiesOn(home, { quiet = false, rule = this.goodSkies, enabled = true, params = null } = {}) {
    let p = home.id ? home : this.savedPoint(home);
    if (!p) { await this.keepPlace(home); p = this.savedPoint(home) || this.points[0]; }
    if (!p) return null;
    const body = { kind: "good_skies", pointId: p.id, params: { sunset: true, dark: true, aurora: true, ...rule?.params, ...params, tz: zoneOf(p) || rule?.params?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone }, enabled };
    if (rule) await API.put(`/rules/${rule.id}`, body); else await API.post("/rules", body);
    await this.loadGoodSkies();
    if (!quiet) toast(`You'll hear about good skies at ${p.name}`, { type: "ok", body: (await this.pushOn()) ? "A colorful sunset, a clear dark night, the aurora. At most one a day." : "At most one a day. Turn on notifications on this device to get them when Mammatus is closed.", action: { label: "Choose which", fn: () => this.openSettings("notifications") }, ms: 9000 });
    return this.goodSkies;
  }

  // for whatever needs a place before it can go on: pick one, it is kept, and on it goes
  choosePlace(then) { this.search.open({ then: async (p) => { await this.keepPlace(p); then?.(p); } }); }

  // the place everything is about when nobody has said: the one picked last, else your first, else what the map shows
  // your own place, if you have one
  realHome() { const p = this.selected || this.points[0]; return p ? { ...p } : null; }
  homePlace() {
    const cam = this.renderer.camera;
    if (this.selected) return this.selected;
    if (this.points[0]) return { ...this.points[0] };
    const c = this.nearestCity(cam.lat, cam.lon, 120);
    return c ? { lat: c.lat, lon: c.lon, name: c.name } : { lat: cam.lat, lon: cam.lon, name: null };
  }
  openForecast(tab = "forecast") {
    if (this.sky?.isOpen && !this.sky.leaving) { const p = this.sky.p; this.leaveSky(); if (p) this.selected = p; }
    this.learn.close();
    const p = this.selected || (this.points[0] ? { ...this.points[0] } : null);
    if (p) { this.selected = p; this.card.close(false); }
    this.drawer.open(tab, p || undefined);
    this.renderPlace();
  }
  get news() { return NEWS; }
  async startTour(from = 0) {
    this.learn.close();
    try { (await import("./ui/demo.js")).demo(this, from); } catch (err) { toastError(err, "Couldn't start the tour"); }
  }

  // the quick maps along the top; a map that isn't one of them (nor a near-twin of one) joins the row while it is on show
  renderChips() {
    const cur = keyOf(this.state.source), keys = quickMaps(this), seat = cur && (keys.includes(cur) ? cur : keys.find((k) => kinOf(this, k).includes(cur)));
    if (cur && !seat && hasMap(this, cur)) keys.unshift(cur);
    const chip = (k) => { const on = k === (seat || cur), show = on ? cur : k; return h("button", { class: `mapchip${on ? " sel" : ""}`, "data-key": k, title: mapInfo(liveOf(show) || { type: "model", product: show }, this.catalog)?.short, "aria-pressed": String(on), onclick: () => this.showMap(show) },
      h("i", { class: "sw", style: { background: swatchOf(this, show) } }), h("span", {}, nameOf(this, show))); };
    const left = this.chips.scrollLeft;
    this.allName.textContent = cur ? nameOf(this, cur) : "";          // (seen where there is no room for the row)
    this.chips.replaceChildren(...keys.map(chip));
    this.chips.scrollLeft = left;
    const on = this.chips.querySelector(".mapchip.sel");
    if (on) { const a = on.offsetLeft - this.chips.offsetLeft; if (a < left + 10 || a + on.offsetWidth > left + this.chips.clientWidth - 20) this.chips.scrollTo({ left: Math.max(0, a - 40), behavior: "smooth" }); }
  }

  // the Forecast button wears the weather at your place: its picture and the temperature, now
  async railWeather() {
    const p = this.points[0], b = this.rail.querySelector('[data-id="forecast"]'), ic = b.querySelector(".ic");
    const plain = () => { ic.innerHTML = icon(PLACES.find(([id]) => id === "forecast")[2], 23); b.classList.remove("wx"); b.removeAttribute("title"); };
    if (!p) { plain(); return; }
    try {
      const f = await forecastFor(this, p), H = f.hourly, i = nowIndex(H);
      if (this.points[0]?.id !== p.id) return;
      if (H.temp[i] == null) { plain(); return; }
      const night = solarElevation(new Date(), p.lat, p.lon) < -1, T = `${Math.round(toDisplay("temp", H.temp[i] + 273.15))}°`;
      ic.replaceChildren(h("span", { html: wxArt(H.code[i], night, 25) }), h("b", { class: "num" }, T));
      b.classList.add("wx");
      b.title = `${p.name} now: ${T}, ${codeWords(H.code[i], night).toLowerCase()}`;
    } catch { if (!b.classList.contains("wx")) plain(); }
  }

  // Show a map by its key: "radar", "aurora", "sat:<id>" or a map's id. The forecast source stays what it was, while that has it.
  showMap(key) {
    if (key === "aurora") this.overThePole();
    if (liveOf(key)) return this.setSource(liveOf(key));
    const p = this.catalog.products.find((x) => x.id === key);
    if (!p) return Promise.resolve();
    const m = this.forecastModel(), s = this.state.source;
    if (m !== "best" && p.models.includes(m) && this.runs[m]?.length) {
      const run = s?.type === "model" && s.model === m && s.pinned ? s.run : this.runs[m][0].run;
      return this.setSource({ type: "model", model: m, run, product: key, pinned: !!(s?.pinned && s.model === m) });
    }
    return this.showBest(key);
  }
  showBest(product) {
    const st = bestSteps(this, product)[0];
    if (!st) { toast(`${nameOf(this, product)} isn't in yet`, { body: "The next forecast run will bring it.", type: "error" }); return Promise.resolve(); }
    return this.setSource({ type: "model", best: true, model: st.model, run: st.run, product });
  }
  // "best", or the model someone picked
  forecastModel() { const s = this.state.source; return s?.type === "model" ? (s.best ? "best" : s.model) : this._model || (this.prefs.lastSource?.best === false ? this.prefs.lastSource.model : "best"); }
  setForecastModel(id) {
    const s = this.state.source, product = s?.type === "model" ? s.product : this.prefs.lastProduct || "t2m";
    if (id === "best") return this.showBest(product);
    const p = this.catalog.products.find((x) => x.id === product), run = this.runs[id]?.[0]?.run;
    if (!run) return Promise.resolve();
    return this.setSource({ type: "model", model: id, run, product: p?.models.includes(id) ? product : "t2m" });
  }
  sourceWords() { const m = this.forecastModel(); return m === "best" ? "Best: the sharpest model, then the global ones" : `${this.model(m)?.short || m}: ${MODEL_WORDS[m]?.[1].split(". ")[0] || ""}`; }

  // the hour nearest a moment (coming back from the Sky view, or from a link)
  nearTime(ms) {
    const s = this.layers.steps;
    if (!s.length || this.state.source?.type !== "model" || ms < s[0].time - 5400000 || ms > s[s.length - 1].time.getTime() + 5400000) return;
    let best = 0;
    s.forEach((st, i) => { if (Math.abs(st.time - ms) < Math.abs(s[best].time - ms)) best = i; });
    if (best !== this.layers.index) this.showIndex(best);
  }

  // Back closes whatever lies on top, one thing at a time, before it leaves. (The Sky keeps its own count of what there is
  // to step out of; what opens over the Sky comes first.)
  onTop() {
    const m = [...document.querySelectorAll(".modal-back.open")].pop();
    if (m) return () => m.querySelector(".mh .closex")?.click();
    if (this.search.isOpen()) return () => this.search.close();
    if (this.picker.isOpen()) return () => this.picker.toggle(false);
    if (document.querySelector(".layersmenu.open")) return () => this._closeMenu?.();
    if (this.learn.isOpen()) return () => this.learn.goBack();
    if (this.drawer.isOpen()) return () => this.drawer.close();
    if (this.card.el && this.at === "map") return () => this.card.close();
    return null;
  }
  guard() { if (!this._guard && !this.sky?.isOpen && this.onTop()) { this._guard = true; history.pushState({ over: 1 }, ""); } }
  // a step back the app takes by itself (the Sky closing): neither somebody pressing Back nor a link to an earlier view
  ownBack() { this._ownBack = performance.now(); }
  bindBack() {
    window.addEventListener("popstate", (e) => {
      if (performance.now() - (this._ownBack || -1e9) < 1000) { this._ownBackHash = this._ownBack; this._ownBack = 0; e.stopImmediatePropagation(); this.updateHash(); return; }
      const close = this.onTop();
      if (close) {
        e.stopImmediatePropagation();
        close();
        const sky = this.sky?.isOpen;
        history.pushState(sky ? { sky: 1 } : { over: 1 }, "");
        if (!sky) this._guard = true;
      } else if (this._guard && !this.sky?.isOpen) { this._guard = false; history.back(); }       // (nothing left to close: out it goes, as Back should)
    });
    // whatever opens is seen here: a class or a node on one of these few
    const see = new MutationObserver(() => this.guard());
    for (const el of [this.search.el, this.picker.el, this.learn.el, this.drawer.el, document.querySelector(".layersmenu")]) if (el) see.observe(el, { attributes: true, attributeFilter: ["class", "hidden"] });
    see.observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
  }

  // The legend, the point card and the map buttons sit above the timeline, and each of them changes height
  // (overlay rows, alert chips, larger controls on touch screens). Fixed offsets in the stylesheet let them
  // run into each other, so the heights are measured and handed to it:
  //   --tl-h   the timeline, or the Sky view's dock
  //   --mid-h  what a phone stacks on the timeline (the point card when one is open, else the legend) plus its gap
  bindDock() {
    const root = document.documentElement.style;
    let raf = 0, last = "";
    const measure = () => {
      raf = 0;
      const day = this.sky?.isOpen ? this.sky.dockEl?.offsetHeight : 0, tl = day || this.timeline.el.offsetHeight;
      const mid = (this.card.el || this.legend.el).offsetHeight;   // (a hidden legend measures 0)
      const key = `${tl}|${mid}`;
      if (key === last || !tl) return;
      last = key;
      root.setProperty("--tl-h", `${tl}px`);
      root.setProperty("--mid-h", `${mid ? mid + 8 : 0}px`);
      if (day && this.sky) { this.sky.dirty = true; this.sky.kick?.(); }
    };
    this.dock = () => { if (!raf) raf = requestAnimationFrame(measure); };
    if (typeof ResizeObserver !== "function") { this.dockWatch = this.dock; window.addEventListener("resize", this.dock); measure(); return; }
    const ro = new ResizeObserver(this.dock);
    ro.observe(this.timeline.el);
    ro.observe(this.legend.el);
    this.dockWatch = (el) => { ro.observe(el); measure(); };
    measure();
  }

  renderAvatar() {}

  // what can be drawn over the map: [icon, name, what it is, its setting, on by default, switching it]
  overlayRows() {
    const r = this.renderer;
    return [["alert", "Weather alerts", "Warnings and advisories from the US Weather Service", "alerts", true, (v) => this.alerts.setEnabled(v)],
      ["bolt", "Lightning", "Strikes as they happen, seen from space", "lightning", false, (v) => this.setLightning(v)],
      ["front", "Fronts", "Where air masses meet, drawn by forecasters", "fronts", false, (v) => this.setFronts(v)],
      ["cloud", "Clouds now", "The latest satellite clouds on the globe", "liveClouds", true, (v) => (v ? this.loadLiveClouds() : this.clearLiveClouds())],
      ["wind", "Moving wind", "Streaks that flow with the wind, on wind maps", "particles", true, () => this.layers.show(this.layers.index, { crossfade: false })],
      ["pin", "Place names", "Cities and towns", "cities", true, (v) => this.overlay.setShowCities(v)],
      ["map", "County lines", "When zoomed in", "counties", true, (v) => r.setLineStyle("base:counties", { visible: v })]];
  }

  layersMenu(btn) {
    const r = this.renderer;
    const menu = h("div", { class: "popover layersmenu panel", role: "dialog", "aria-label": "What to draw on the map" });
    $("#ui").append(menu);
    const row = (ic, title, sub, key, def, apply) => {
      const on = this.prefs[key] ?? def;
      const sw = h("span", { class: `switch${on ? " on" : ""}` });
      const b = h("button", { class: "lrow", role: "switch", "aria-checked": String(on) }, h("span", { html: icon(ic, 18), style: { opacity: 0.8 } }), h("span", { class: "tt" }, h("b", {}, title), h("small", {}, sub)), sw);
      b.addEventListener("click", () => {
        const v = !(this.prefs[key] ?? def);
        sw.classList.toggle("on", v);
        b.setAttribute("aria-checked", String(v));
        this.savePref(key, v);
        apply(v);
      });
      return b;
    };
    const render = () => {
      const cam = r.camera;
      const modeSeg = h("div", { class: "seg", style: { width: "100%", marginBottom: "6px" } }, ...[["globe", "Globe"], ["auto", "Auto"], ["map", "Flat map"]].map(([m, l]) =>
        h("button", { class: cam.mode === m ? "sel" : "", style: { flex: 1 }, onclick: () => {
          this.setMode(m);
          if (this.mobile()) { menu.classList.remove("open"); this._offMenu?.(); } else render();
        } }, l)));
      const cur = this.basemapId();
      const bmSeg = h("div", { class: "seg", style: { width: "100%" }, role: "radiogroup", "aria-label": "Base map" }, ...BASEMAP_CHOICES.map(([id, l, tip]) =>
        h("button", { class: cur === id ? "sel" : "", style: { flex: 1 }, title: tip, role: "radio", "aria-checked": String(cur === id), onclick: () => {
          if (this.basemapId() === id) return;
          this.savePref("basemap", id);
          this.applyBasemap(id);
          render();
        } }, l)));
      menu.replaceChildren(h("div", { style: { padding: "6px 6px 4px" } }, modeSeg),
        h("div", { class: "lsub" }, "Under the weather"),
        h("div", { style: { padding: "0 6px 6px" } }, bmSeg),
        h("div", { class: "lsub" }, "Drawn on top"),
        ...this.overlayRows().map((x) => row(...x)));
      if (pwa.canInstall() && !pwa.isStandalone()) menu.append(h("button", { class: "lrow", onclick: () => pwa.install() }, h("span", { html: icon("download", 18) }), h("span", { class: "tt" }, h("b", {}, "Install Mammatus"), h("small", {}, "Full screen, faster start, notifications"))));
    };
    this._closeMenu = () => { menu.classList.remove("open"); this._offMenu?.(); };
    btn.addEventListener("click", () => {
      const open = !menu.classList.contains("open");
      if (open) {
        render();
        const b = btn.getBoundingClientRect();
        menu.style.top = `${b.bottom + 8}px`;
        menu.style.left = `${Math.max(8, Math.min(innerWidth - 298, b.right - 290))}px`;
        menu.style.transformOrigin = "top right";
        this._offMenu?.();
        this._offMenu = onOutside(menu, () => { menu.classList.remove("open"); this._offMenu?.(); }, [btn]);
      } else this._offMenu?.();
      menu.classList.toggle("open", open);
    });
    if (this.prefs.cities === false) this.overlay.setShowCities(false);
  }

  // Saved choice, else the old "Realistic earth" switch: off meant the dark map.
  basemapId() {
    const b = this.prefs.basemap;
    if (b && (b in BASEMAPS || b === "classic" || b === "dark")) return b;
    return this.prefs.realistic === false ? "dark" : "esri";
  }

  // esri / s2: streamed satellite imagery all the way in. classic: Blue Marble that turns into the
  // plain styled map when zoomed in. dark: the styled map everywhere.
  applyBasemap(id) {
    const r = this.renderer, cam = r.camera;
    const tiles = id in BASEMAPS ? id : null;
    r.setBasemap(tiles);
    r.look.realism = id === "dark" ? 0 : 1;
    r.look.styled = id === "dark" ? 1 : 0;
    r.look.styleZoom = id === "classic";
    cam.maxZoom = tiles ? BASEMAPS[tiles].maxZoom : 12.5;
    if (cam.zoom > cam.maxZoom) { cam.zoom = cam.maxZoom; cam.anim = null; cam.changed(); }
    r.surfaceVersion++;
    r.requestRender();
    if (this.attrib) this.updateAttribution();
  }

  renderModeBtn() {
    const m = this.renderer.camera.mode;
    this.modeBtn.innerHTML = icon(m === "map" ? "map" : "globe", 18);
  }

  cycleMode() {
    const cam = this.renderer.camera;
    const t = cam.derived().t;
    // Toggle between a 3D globe and a flat map; "auto" morphs by zoom.
    this.setMode(cam.mode === "auto" ? (t > 0.5 ? "globe" : "map") : cam.mode === "globe" ? "map" : "globe");
  }

  setMode(m) {
    const cam = this.renderer.camera;
    cam.setMode(m);
    if (m === "globe" && cam.zoom > 6) cam.flyTo({ lon: cam.lon, lat: cam.lat, zoom: 3.2 }, 1000);
    this.savePref("mode", m);
    this.renderModeBtn();
    this.renderer.poke();
  }

  zoomBy(dz) {
    const cam = this.renderer.camera;
    cam.zoomAt(cam.w / 2, cam.h / 2, dz, 320);
    this.renderer.poke();
  }

  flyHome() {
    const home = this.points[0];
    const cam = this.renderer.camera;
    if (home) cam.flyTo({ lon: home.lon, lat: home.lat, zoom: 6.4 });
    else cam.fitBounds([-126, 23, -66, 50]);
    this.renderer.poke();
  }

  // far enough back to see the ring of the northern lights round the pole (or the southern one, from down there)
  overThePole(lon = null) {
    const cam = this.renderer.camera, south = (this.realHome()?.lat ?? cam.lat) < -8;
    cam.flyTo({ lat: south ? -62 : 62, lon: lon ?? cam.lon, zoom: this.mobile() ? 1.75 : 2.35 });
    this.renderer.poke();
  }

  // The sky over a place (the selected one, else yours). at: a time (s since 1970); moment: "set", "rise", "dark";
  // heading, look, alt: which way to look, how far up, and from how high (km). thing: something to look at ("Jupiter")
  openSky(p = null, { at = null, moment = null, heading = null, alt = null, look = null, thing = null } = {}) {
    const cam = this.renderer.camera;
    this._skyAsked = true;
    p ||= this.homePlace();
    if (!p.name) p = { ...p, name: this.nearestCity(p.lat, p.lon, 25)?.name || null };
    this.selected = p;
    this.learn.close();
    if (this.drawer.isOpen()) this.drawer.close();
    let notBefore = 0;
    if (!this.sky.isOpen) {
      // the map moves in on the spot to the very scale the Sky begins with, and creeps on closer until that is ready
      const far = Math.hypot(((p.lon - cam.lon + 540) % 360) - 180, p.lat - cam.lat), ms = 800 + Math.min(900, far * 25);
      this.mapWas = cam.zoom;
      cam.close = true;
      cam.flyTo({ lon: p.lon, lat: p.lat, zoom: zoomFrom(cam, p.lat, 74) }, ms);
      clearTimeout(this._creepT);
      this._creepT = setTimeout(() => { if (this.at === "sky" && !this.sky.leaving && !this.renderer.paused) { cam.flyTo({ lon: p.lon, lat: p.lat, zoom: zoomFrom(cam, p.lat, 56) }, 6000); this.renderer.poke(); } }, ms + 20);
      this.renderer.poke();
      notBefore = performance.now() + ms;
    }
    this.skies.wake();
    if (this.goodSkies === undefined) this.loadGoodSkies();
    const then = () => { const s = this.sky; if (s.isOpen && (moment || thing || look != null)) s.onArrive = () => { if (moment) s.goTo(moment, at); else if (thing) s.seekThing(thing); else s.turnTo(null, look, null, 900); }; };
    this.sky.enter(p, { at: moment ? null : at, heading, alt, notBefore })?.then?.(then, (err) => toastError(err, "Sky view isn't available"));
  }

  // a planet, a star, the space station: in the Sky, facing it, at the next hour it can be seen
  lookUp(thing) {
    const s = this.sky;
    if (s.isOpen && !s.leaving) { this.learn.close(); s.seekThing(thing); } else this.openSky(null, { thing });
  }

  // Off to a sky somewhere else: a surprise, or a kind of cloud where it stands right now. A trip belongs to the Sky:
  // the rest of the app stays with your own place. back: what brings you back to where you asked from.
  surprise() { if (this.sky.isOpen && !this.sky.leaving) { this.learn.close(); this.sky.surprise(); } else this.trip(this.skies.next()); }
  seekCloud(kind, spots, i = 0, back = null) {
    if (this.sky.isOpen && !this.sky.leaving) { this.learn.close(); this.sky.seek(kind, spots, i, back); return; }
    this.trip({ ...spots[i], find: kind, what: "" }, { kind, spots, i, back });
  }
  // a particular kind of sky, happening somewhere now: "sunset", "stars", "aurora"
  wantSky(kind, back = null) {
    const want = this.skies.want(kind).then((t) => ({ ...t, trip: true }));
    this.trip(want, back ? { want: kind, back } : null);
  }
  trip(want, quest = null) {
    this.learn.close();
    if (this.drawer.isOpen()) this.drawer.close();
    this.search.close?.();
    this.card?.close(false);
    if (this.sky.isOpen && !this.sky.leaving) { quest?.spots ? this.sky.seek(quest.kind, quest.spots, quest.i, quest.back) : this.sky.goTrip(want, { quest }); return; }
    this.mapWas = this.renderer.camera.zoom;
    this.sky.enter(this.realHome(), { trip: want, quest })?.catch?.((err) => toastError(err, "Sky view isn't available"));
  }
  notFound(err) { toastError(err || new Error("Try again in a minute."), "Couldn't find a sky to show"); }

  // Your location, then: its sky, its forecast (tab), kept as your place (save), or the card on the map
  locate(mode = {}) {
    if (!navigator.geolocation) return toast("This browser can't tell where it is", { body: "Search for your place instead.", type: "error" });
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      const p = { lat, lon, name: this.nearestCity(lat, lon)?.name || "Where I am" };
      if (mode.save) this.keepPlace(p).then(() => (mode.then ? mode.then(this.savedPoint(p) || p) : this.goPlace(p, {})));
      else this.goPlace(p, mode);
    }, (err) => { toast("Couldn't find where you are", { body: err.code === 1 ? "This site isn't allowed to use your location. Search for your place instead." : "Try again in a moment, or search for your place.", type: "error" }); if (mode.save) this.choosePlace(mode.then); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  }

  // a place someone picked, and what they were doing when they picked it
  goPlace(p, mode = {}) {
    if (mode.then && !mode.save) { mode.then(p); return; }
    if (mode.save) this.keepPlace(p);
    if (mode.sky || (this.at === "sky" && !mode.forecast)) { this.selected = p; if (this.sky.isOpen) this.sky.travel(p); else this.openSky(p); return; }
    if (mode.forecast || mode.tab || this.at === "forecast") { this.selectPoint(p, { fly: true, tab: mode.tab || "forecast" }); return; }
    this.learn.close();
    this.selectPoint(p, { fly: true, card: !mode.save });
  }

  async keepPlace(p) {
    if (this.savedPoint(p)) return;
    try {
      await API.post("/points", { name: p.name || "Home", lat: p.lat, lon: p.lon, elev: p.elev ?? null });
      await this.loadPoints();
      toast("Saved as your place", { body: p.name || "", type: "ok" });
    } catch (err) { toastError(err, "Couldn't save your place"); }
  }

  async toggleSave(p) {
    const saved = this.savedPoint(p);
    try {
      if (saved) { await API.del(`/points/${saved.id}`); toast("Removed from your places"); }
      else {
        const name = await promptDialog("Save this place", { value: p.name || "", placeholder: "Home, Cabin, Work…" });
        if (!name) return;
        await API.post("/points", { name, lat: p.lat, lon: p.lon, elev: p.elev ?? null });
        toast("Saved", { body: `${name} is one of your places.`, type: "ok" });
      }
      await this.loadPoints();
    } catch (err) { toastError(err); }
  }

  // ------------------------------------------------------------------ source & time
  async setSource(src, { fhrTarget = null } = {}) {
    this.stopPlay();
    if (src.type === "model") this._model = src.best ? "best" : src.model;
    this.state.source = src;
    this.renderChips();
    this.legend.render();
    this.updateAttribution();
    if (src.type === "model") this.savePref("lastSource", { type: "model", model: src.model, product: src.product, best: !!src.best });
    else this.savePref("lastSource", src);
    if (src.type === "model") this.savePref("lastProduct", src.product);
    // live clouds are the satellite layer itself when a satellite product is chosen
    if (src.type !== "sat") { if (this.prefs.liveClouds !== false) this.loadLiveClouds(); else this.clearLiveClouds(); }
    try { await this.layers.setSource({ ...src, fhr: fhrTarget }); } catch (err) { toastError(err, "Couldn't load that layer"); }
    if (this.alerts?.enabled) this.alerts.draw();
    this.syncOverlays(null);
    this.updateHash();
  }

  bindLayers() {
    const L = this.layers;
    L.addEventListener("steps", (e) => {
      this.timeline.setSteps(e.detail);
    });
    L.addEventListener("index", (e) => {
      this.timeline.setIndex(e.detail.index, e.detail.step);
      this.legend.renderSource();
      this.updateHash();
      this.syncOverlays(this._lastIndex);
      this._lastIndex = e.detail.index;
    });
    L.addEventListener("source", () => { this._lastIndex = null; });
    L.addEventListener("frame", () => { this.card.update(); this.timeline.renderLoaded(); this.updateAttribution(); });
    L.addEventListener("loaded", throttle(() => this.timeline.renderLoaded(), 200));
    L.addEventListener("loading", (e) => {
      const n = e.detail;
      clearTimeout(this._lb);
      if (n > 0) { this._lb = setTimeout(() => { this.loadbar.classList.add("on"); this.loadbar.style.width = "70%"; }, 180); }
      else { this.loadbar.style.width = "100%"; this._lb = setTimeout(() => { this.loadbar.classList.remove("on"); this.loadbar.style.width = "0"; }, 300); }
    });
    L.addEventListener("error", (e) => {
      const { status, message } = e.detail;
      if (this.playing) return;
      if (status === 404) toast("This hour isn't in yet", { body: "The forecast is still arriving.", type: "error", ms: 3000 });
      else if (status !== 0) toast("Couldn't draw this hour", { body: message, type: "error" });
    });
  }

  showIndex(i, { scrub = false } = {}) {
    if (!scrub) this.stopPlay();
    this.layers.show(i, { crossfade: !scrub });
  }

  // the time the map is at (ms)
  // the hour somebody chose on the map (ms); null at the step nearest now, which means now (the first map of a visit has a single hour, any one)
  chosenTime() {
    const st = this.layers.step()?.time?.getTime(), now = Date.now();
    if (st == null || this.state.source?.type !== "model") return null;
    const near = Math.min(...this.layers.steps.map((x) => Math.abs(x.time - now)));
    return Math.abs(st - now) > near + 1000 ? st : null;
  }

  stepBy(d) {
    const n = this.layers.steps.length;
    if (n) this.showIndex((this.layers.index + d + n) % n);
  }

  jumpToNow() { if (this.state.source.type !== "model" && this.layers.steps.length) this.showIndex(this.layers.steps.length - 1); else this.showTime(Date.now()); }
  // the hour on the map nearest to a time (ms)
  showTime(t) {
    let best = -1, bd = Infinity;
    this.layers.steps.forEach((st, i) => { const d = Math.abs(st.time - t); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) this.showIndex(best);
  }
  // "Show me where": a kind of weather (where.js), found on the map as it is now
  async showWhere(id, back = null) {
    try { this._where ||= new (await import("./where.js")).Where(this); await this._where.show(id, back); } catch (err) { toastError(err, "Couldn't look just now"); }
  }

  togglePlay() { this.playing ? this.stopPlay() : this.startPlay(); }

  startPlay() {
    if (this.layers.steps.length < 2) return;
    this.playing = true;
    this.renderer.poke();
    this.timeline.setPlaying(true);
    this.layers.prefetch();
    const tick = async () => {
      if (!this.playing) return;
      const L = this.layers;
      const n = L.steps.length;
      let next = L.index + 1;
      let hold = this.frameMs();
      if (next >= n) { next = 0; }
      if (next === n - 1) hold = this.frameMs() + 900;  // linger on the last frame
      if (!L.isLoaded(next)) {
        this.timeline.setPlaying(true, true);
        try { await L.ensure(next); } catch { /* skip missing */ }
        if (!this.playing) return;
        this.timeline.setPlaying(true, false);
      }
      const t0 = performance.now();
      await L.show(next);
      if (!this.playing) return;
      this.renderer.poke();
      this._play = setTimeout(tick, Math.max(30, hold - (performance.now() - t0)));
    };
    this._play = setTimeout(tick, 60);
  }

  stopPlay() {
    if (!this.playing) return;
    this.playing = false;
    clearTimeout(this._play);
    this.timeline?.setPlaying(false);
    this.syncOverlays(null);
  }

  // ------------------------------------------------------------------ map interaction
  bindControls() {
    const r = this.renderer;
    const c = new Controls($("#globe"), r);
    const cam = r.camera;
    c.addEventListener("tap", (e) => {
      const p = cam.unproject(e.detail.x, e.detail.y);
      if (!p) { this.card.close(); return; }
      this.picker.toggle(false);
      const city = this.nearestCity(p.lat, p.lon, Math.max(4, 40 / Math.pow(2, cam.zoom - 6)));
      this.selectPoint({ lat: p.lat, lon: p.lon, name: city ? city.name : null }, { card: true });
    });
    c.addEventListener("longpress", (e) => {
      const p = cam.unproject(e.detail.x, e.detail.y);
      if (p) this.selectPoint({ lat: p.lat, lon: p.lon, name: this.nearestCity(p.lat, p.lon, 15)?.name || null }, { tab: "forecast" });
    });
    let hoverRaf = 0, hoverPt = null;
    c.addEventListener("hover", (e) => {
      hoverPt = e.detail;
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; this.hover(hoverPt); });
    });
    c.addEventListener("doubletap", (e) => { cam.zoomAt(e.detail.x, e.detail.y, 1, 300); r.poke(); });
    c.addEventListener("zoomout", (e) => { cam.zoomAt(e.detail.x, e.detail.y, -1, 300); r.poke(); });
    c.addEventListener("move", () => { this.readout.classList.remove("on"); if (this.introFly) this.introFly = false; this.lightning?.wake(); });
    c.addEventListener("tap", () => this.lightning?.wake());
    this.controls = c;
    // settle detection: any camera change, debounced
    let lastV = -1;
    const settled = debounce(() => {
      this.layers.onCameraSettled();
      this.lightning?.onCameraSettled();
      this.saveView();
      this.updateHash();
      this.keepBest();
      if (Math.abs(this._tlLat - cam.lat) > 8 || Math.abs(this._tlLon - cam.lon) > 15) { this._tlLat = cam.lat; this._tlLon = cam.lon; this.timeline.setSteps(this.layers.steps); this.timeline.setIndex(this.layers.index, this.layers.step()); }
    }, 260);
    this._tlLat = cam.lat; this._tlLon = cam.lon;
    r.addEventListener("frame", () => { if (cam.version !== lastV) { lastV = cam.version; settled(); } });
    window.addEventListener("resize", debounce(() => { this.timeline.setSteps(this.layers.steps); this.timeline.setIndex(this.layers.index, this.layers.step()); }, 200));
    if (this.introFly) {
      setTimeout(() => {
        if (!this.introFly) return;
        const home = this.points[0];
        cam.flyTo(home ? { lon: home.lon, lat: home.lat, zoom: 5.2 } : { lon: -96, lat: 38, zoom: 3.6 }, 2600);
        r.poke();
      }, 900);
    }
  }

  // The best forecast depends on where you look: move to a place the sharp model doesn't cover (or back), and it
  // is put together again, at the same hour
  keepBest() {
    const s = this.state.source;
    if (s?.type !== "model" || !s.best || this.playing) return;
    const now = bestSteps(this, s.product), had = this.layers.steps;
    if (!now.length || (had.length && now[0].model === had[0].model && now[0].run === had[0].run)) return;
    const src = { ...s, model: now[0].model, run: now[0].run };
    this.state.source = src;
    this.layers.setSource(src).then(() => this.legend.renderSource(), () => {});
  }

  hover(p) {
    if (!p || this.mobile()) { this.readout.classList.remove("on"); this.legend.hover(null); return; }
    const ll = this.renderer.camera.unproject(p.x, p.y);
    const v = ll && this.layers.sample(ll.lon, ll.lat);
    if (!v) { this.readout.classList.remove("on"); this.legend.hover(null); return; }
    this.readout.innerHTML = this.formatSample(v);
    this.readout.style.left = `${p.x}px`;
    this.readout.style.top = `${p.y}px`;
    this.readout.classList.add("on");
    this.legend.hover(v.value ?? v.speed ?? null);
  }

  // the map's value at a spot, for people: { map, value, unit, words }
  describe(v) {
    const s = this.state.source, info = mapInfo(s, this.catalog);
    if (!s || !info) return null;
    const cm = this.catalog.colormaps[cmapOf(s, this.catalog)], kind = cm?.unit;
    if (v.cat != null) {
      if (v.rate < 0.01 || v.cat === 0) return { map: info.name, value: "Dry", unit: "", words: "" };
      return { map: info.name, value: cm.categories?.find((c) => c.id === v.cat)?.name || "Precipitation", unit: "", words: `${v.rate < 1 ? "Light" : v.rate < 4 ? "Steady" : v.rate < 12 ? "Heavy" : "Very heavy"}, ${fmt("rate", v.rate)}` };
    }
    if (v.speed != null) return { map: info.name, value: fmt("wind", v.speed, { unit: false }), unit: label("wind"), words: `${inWords("wind", v.speed, s.product)}, from the ${compass(v.dir)}` };
    if (kind === "refl" && v.value < 5) return { map: info.name, value: "Dry", unit: "", words: "Nothing falling" };
    if (kind === "aurora") return { map: info.name, value: inWords(kind, v.value), unit: "", words: v.value >= 3 ? `${Math.round(v.value)} on NOAA's scale of 100` : "", said: true };
    if (kind === "temp") return { map: info.name, value: `${Math.round(toDisplay("temp", v.value))}°`, unit: "", words: inWords("temp", v.value, s.product) };
    if (SAID.has(kind)) return { map: info.name, value: inWords(kind, v.value, s.product), unit: "", words: fmt(kind, v.value), said: true };
    return { map: info.name, value: fmt(kind, v.value, { unit: false }), unit: label(kind), words: inWords(kind, v.value, s.product) };
  }

  formatSample(v) {
    const s = this.state.source;
    if (!s) return "";
    const cm = this.catalog.colormaps[cmapOf(s, this.catalog)];
    const kind = cm?.unit;
    const sm = (t) => `<small>${t}</small>`;
    if (v.cat != null) {
      if (v.rate < 0.01 || v.cat === 0) return `Dry`;
      const name = cm.categories?.find((c) => c.id === v.cat)?.name || "Precip";
      return `${name}${sm(fmt("rate", v.rate))}`;
    }
    if (v.speed != null) return `${fmt("wind", v.speed, { unit: false })}${sm(`${label("wind")} ${compass(v.dir)}`)}`;
    if (kind === "refl" && v.value < 5) return "Dry";
    if (kind === "aurora") return `${inWords(kind, v.value)}${sm(v.value >= 3 ? Math.round(v.value) : "")}`;
    if (SAID.has(kind)) return `${inWords(kind, v.value, s.product)}${sm(fmt(kind, v.value))}`;
    if (kind === "temp") return `${Math.round(toDisplay("temp", v.value))}°${sm(label("temp"))}`;
    return `${fmt(kind, v.value, { unit: false })}${sm(label(kind))}`;
  }

  nearestCity(lat, lon, maxKm = 30) {
    let best = null, bd = maxKm;
    for (const c of this.cities) {
      if (Math.abs(c.lat - lat) > 1 || Math.abs(c.lon - lon) > 1.5) continue;
      const d = haversineKm(lat, lon, c.lat, c.lon) * (1 + c.rank * 0.04);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  savedPoint(p) { return this.points.find((x) => Math.abs(x.lat - p.lat) < 0.002 && Math.abs(x.lon - p.lon) < 0.002) || (p.id && this.points.find((x) => x.id === p.id)); }

  selectPoint(p, { fly = false, card = false, tab = null } = {}) {
    const cam = this.renderer.camera;
    if (fly) { cam.flyTo({ lon: p.lon, lat: p.lat, zoom: Math.max(cam.zoom, 6.2) }); this.renderer.poke(); }
    this.selected = p;
    if (card) {
      if (this.mobile() && this.drawer.isOpen()) this.drawer.close();
      this.card.show(p);
    }
    if (tab) {
      this.card.close(false);
      this.drawer.setPoint(p);
      this.drawer.open(tab);
    } else if (this.drawer.isOpen() && ["forecast", "charts", "sounding", "alerts"].includes(this.drawer.tab)) {
      this.drawer.setPoint(p);
      this.drawer.show(this.drawer.tab);
    }
  }

  onDrawer(open) {
    document.body.classList.toggle("drawer-open", open);
    this.renderPlace();
    if (open && this.mobile()) this.card.close(false);
  }

  async loadPoints() {
    this.points = await API.get("/points");
    this.overlay.setPoints(this.points);
    this.railWeather();
  }

  // ------------------------------------------------------------------ observation overlays (lightning, fronts)
  bindOverlays() {
    const legendRows = () => this.legend.renderOverlays(this.lightning.info(), this.fronts.info());
    this.lightning.addEventListener("status", () => { legendRows(); if (this.card.el) this.card.update(); });
    this.fronts.addEventListener("status", legendRows);
    this.lightning.addEventListener("flash", () => {
      const ic = document.querySelector(".legend .ovl-ic.bolt");
      if (!ic) return;
      ic.classList.remove("flash");
      void ic.offsetWidth;
      ic.classList.add("flash");
    });
    // the live window slides even when nothing else changes
    setInterval(() => { if (!document.hidden && this.lightning.enabled) { this.syncOverlays(null, true); } }, 60000);
  }

  async setLightning(on) {
    await this.lightning.setEnabled(on);
    if (on && !this.lightning.available) toast("Lightning is turned off on this server", { type: "error" });
    this.syncOverlays(null);
    this.updateAttribution();
    this.card.update();
  }

  async setFronts(on) {
    await this.fronts.setEnabled(on);
    this.syncOverlays(null);
    this.updateAttribution();
  }

  // Keep lightning and fronts in step with the displayed time.
  // prevIndex: the previous timeline index, so a single step forward can flash the strikes it reveals.
  syncOverlays(prevIndex, quiet = false) {
    const s = this.state.source, L = this.layers;
    if (!s || !L) return;
    const step = L.step();
    const nowS = Date.now() / 1000;
    const T = step ? step.time.getTime() / 1000 : nowS;
    if (this.lightning.enabled) {
      let mode = "off", window = 1800, prevT = null, spread = 0.9;
      if (s.type === "model") {
        if (Math.abs(T - nowS) <= 5400) mode = "live";
      } else {
        const st = L.steps;
        const spacing = st.length > 1 ? (st[st.length - 1].time - st[0].time) / 1000 / (st.length - 1) : 600;
        window = Math.max(600, Math.min(3600, spacing * 2.5));
        // the newest radar or satellite frame shows live lightning; stepping back shows what led up to each frame
        if (L.index === st.length - 1 && !this.playing) { mode = "live"; window = Math.min(1800, Math.max(900, window)); }
        else {
          mode = "step";
          if (prevIndex != null && L.index === prevIndex + 1 && st[prevIndex]) {
            prevT = st[prevIndex].time.getTime() / 1000;
            spread = this.playing ? Math.min(1.6, (this.frameMs() / 1000) * 0.85) : 0.9;
          }
        }
      }
      if (!(quiet && mode === "step")) this.lightning.sync({ mode, T, prevT, window, spread });
    }
    if (this.fronts.enabled) {
      const modelCenters = s.type === "model" && (L.product()?.contours || []).some((c) => c.hilo && c.models.includes(L.modelOf()));
      this.fronts.sync(T * 1000, { centers: !modelCenters });
    }
  }

  lightningLine(p) {
    const n = this.lightning?.nearest(p.lon, p.lat);
    if (!n) return null;
    const mins = Math.round(n.window / 60);
    if (n.km == null) return { text: `No lightning within ${fmt("vis", 80000)} in the last ${mins} min`, close: false };
    const ago = n.age < 90 ? "just now" : `${Math.round(n.age / 60)} min ago`;
    return { text: `Lightning ${fmt("vis", n.km * 1000)} away · ${ago}`, close: n.km < 16 };
  }

  // ------------------------------------------------------------------ live clouds
  async loadLiveClouds() {
    const now = Date.now();
    if (this._clouds && now - this._clouds.at < 30 * 60000) { if (this.state.source?.type !== "sat") { this.renderer.setClouds(this._clouds.img); this.renderer.look.clouds = 0.85; this.renderer.look.cloudZoomFade = true; } return; }
    try {
      const { times } = await API.get("/sat/globalir/times?count=1", { quiet: true });
      const stamp = times[times.length - 1];
      const img = await loadImage(`/api/sat/globalir/${stamp}.webp?v=2`);
      this._clouds = { img, at: now };
      if (this.state.source?.type !== "sat" && this.prefs.liveClouds !== false) { this.renderer.setClouds(img); this.renderer.look.clouds = 0.85; this.renderer.look.cloudZoomFade = true; this.renderer.requestRender(); }
    } catch { /* clouds are decoration */ }
    clearTimeout(this._cloudTimer);
    this._cloudTimer = setTimeout(() => { if (this.prefs.liveClouds !== false && !document.hidden) this.loadLiveClouds(); }, 31 * 60000);
  }

  clearLiveClouds() {
    if (this.state.source?.type === "sat") return;
    this.renderer.setClouds(null);
    this.renderer.requestRender();
  }

  // ------------------------------------------------------------------ server events (only while visible)
  startEvents() {
    const open = () => {
      if (this.es || document.hidden) return;
      this.es = new EventSource("/api/events");
      this.es.addEventListener("runs", (e) => this.onRun(JSON.parse(e.data)));
      this.es.addEventListener("notification", (e) => this.onNotification(JSON.parse(e.data)));
    };
    const close = () => { this.es?.close(); this.es = null; };
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", async () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        close();
        this.stopPlay();
        // frames queued ahead of the timeline would otherwise keep downloading in the background
        this.layers?.store.cancelPending((j) => j.priority >= 5);
        return;
      }
      open();
      this.layers?.prefetch();
      // catch up on anything missed while hidden (a glance at the phone needs no round trip)
      if (Date.now() - hiddenAt < 60000) return;
      try { this.applyRuns(sortRuns((await API.get("/runs", { quiet: true })).runs)); } catch { /* offline */ }
    });
    open();
  }

  applyRuns(runs) {
    const old = this.runs;
    this.runs = runs;
    const s = this.state.source;
    if (s?.type !== "model") return;
    if (s.best) { if (Object.keys(runs).some((m) => runs[m]?.[0]?.run !== old[m]?.[0]?.run || runs[m]?.[0]?.steps.length !== old[m]?.[0]?.steps.length)) this.freshBest(s); return; }
    const latest = runs[s.model]?.[0];
    const cur = runs[s.model]?.find((r) => r.run === s.run);
    const prevCur = old[s.model]?.find((r) => r.run === s.run);
    if (cur && prevCur && cur.steps.length !== prevCur.steps.length) {
      const fhr = this.layers.step()?.fhr;
      this.layers.setSource({ ...s, fhr }, true).catch(() => {});
    }
    if (latest && latest.run !== s.run && !s.pinned && old[s.model]?.[0]?.run !== latest.run && latest.steps.length >= Math.min(12, this.runs[s.model]?.[1]?.steps.length || 12)) {
      toast(`New ${this.model(s.model).short} ${runLabel(latest.run).split(" ")[0]} run`, { body: `${latest.steps.length} hours ready.`, action: { label: "Load", fn: () => this.setSource({ ...s, run: latest.run, pinned: false }) }, ms: 9000 });
    }
    if (this.picker.el.classList.contains("open")) this.picker.render();
  }

  // newer hours are in: the best forecast takes them up by itself, without jumping to another time
  freshBest(s) {
    const now = bestSteps(this, s.product), sig = (l) => l.map((x) => x.id).join();
    if (!now.length || sig(now) === sig(this.layers.steps) || this.playing) return;
    const src = { ...s, model: now[0].model, run: now[0].run };
    this.state.source = src;
    this.layers.setSource(src).then(() => this.legend.renderSource(), () => {});
  }

  onRun({ model, run }) {
    const runs = { ...this.runs };
    const list = [...(runs[model] || [])];
    const i = list.findIndex((r) => r.run === run.run);
    if (i >= 0) list[i] = run; else list.push(run);
    runs[model] = list.sort((a, b) => b.run.localeCompare(a.run));
    this.applyRuns(runs);
  }

  onNotification(n) {
    this.setUnread(this.unread + 1);
    toast(n.title, { body: n.body, ms: 8000, action: n.data?.url ? { label: "View", fn: () => this.openUrl(n.data.url) } : null });
  }

  setUnread(n) {
    this.unread = n;
    this.bell.querySelector(".badge")?.remove();
    if (n > 0) this.bell.append(h("span", { class: "badge" }, n > 9 ? "9+" : String(n)));
  }

  openNotification(n) {
    if (n.data?.url) this.openUrl(n.data.url);
  }

  openUrl(url) {
    try {
      const u = new URL(url, location.origin);
      if (u.origin !== location.origin) return;
      history.replaceState(null, "", u.pathname + u.hash);
      this.handleDeepLink();
    } catch { /* ignore */ }
  }

  // ------------------------------------------------------------------ deep links & hash state
  handleDeepLink(params = null) {
    const hp = params || hashParams();
    // a link that picks the view wins over the first-visit fly-in, which is still on a timer at startup
    if (["point", "alert", "ll", "sky", "go"].some((k) => hp.has(k))) this.introFly = false;
    // (straight to one of the four places: the home-screen icon's shortcuts)
    if (PLACES.some(([id]) => id === hp.get("go"))) { setTimeout(() => this.go(hp.get("go")), 300); return; }
    if (hp.get("sky")) {
      // (a sky, with the hour and the way it was looked at)
      const num = (k) => (hp.get(k) == null || hp.get(k) === "" ? [] : hp.get(k).split(",").map(Number).filter(Number.isFinite));
      const [lat, lon] = num("sky"), [at = null] = num("at"), [heading = null, look = null] = num("look"), [alt = null] = num("alt");
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 89 || Math.abs(lon) > 180) return;
      const s = this.sky, same = s.isOpen && s.p && Math.abs(s.p.lat - lat) < 1e-3 && Math.abs(s.p.lon - lon) < 1e-3;
      if (same) { if (at) s.setTime(at, { sweep: true }); if (heading != null) s.turnTo(heading, look, null, 1300); return; }
      const saved = this.savedPoint({ lat, lon }), p = saved ? { ...saved } : { lat, lon, name: this.nearestCity(lat, lon, 25)?.name || null };
      if (s.isOpen) { this.selected = p; s.travel(p, { at, heading, alt }); } else setTimeout(() => this.openSky(p, { at, heading, look, alt }), 300);
      return;
    }
    if (hp.get("point")) {
      const p = this.points.find((x) => x.id === +hp.get("point"));
      if (p && hp.get("tab") === "sky") { setTimeout(() => this.openSky({ ...p }), 300); return; }
      if (p) this.selectPoint({ ...p }, { fly: true, tab: hp.get("tab") === "meteogram" ? "forecast" : hp.get("tab") || "forecast" });
    } else if (hp.get("alert")) {
      const p = this.points[0];
      if (p) this.selectPoint({ ...p }, { fly: true, tab: "alerts" });
      if (this.prefs.alerts === false) { this.savePref("alerts", true); this.alerts.setEnabled(true); }
    } else if (hp.get("layer") === "radar" || hp.get("layer") === "aurora") {
      this.showMap(hp.get("layer"));
    } else if (hp.get("model") && hp.get("run")) {
      const m = hp.get("model");
      if (this.model(m)) this.setSource({ type: "model", model: m, run: hp.get("run"), product: this.state.source?.product || "t2m", pinned: true });
    } else if (hp.get("ll")) {
      const [lat, lon, z] = hp.get("ll").split(",").map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const cam = this.renderer.camera;
        cam.cancelAnimation();
        cam.setCenter(lon, lat);
        if (Number.isFinite(z)) cam.zoom = cam.clampZoom(z);
        cam.sanitize();
        cam.changed();
        this.renderer.poke();
      }
      return;
    } else return;
    this._skipHash = 0;
  }

  updateHash = debounce(() => {
    const s = this.state.source, cam = this.renderer.camera;
    if (!s) return;
    const p = {};
    if (s.type === "model" && s.best) { p.m = "best"; p.p = s.product; const st = this.layers.step(); if (st) p.t = Math.round(st.time / 1000); }
    else if (s.type === "model") { p.m = s.model; p.p = s.product; if (s.pinned) p.r = s.run; const st = this.layers.step(); if (st) p.f = st.fhr; }
    else p.layer = s.type === "sat" ? `sat:${s.product}` : s.type;
    p.ll = `${cam.lat.toFixed(2)},${cam.lon.toFixed(2)},${cam.zoom.toFixed(1)}`;
    if (p.layer && p.layer.startsWith("sat")) delete p.layer;
    if (this.sky?.isOpen && this.sky.p) Object.assign(p, this.sky.shot());
    setHash(p);
  }, 400);

  updateAttribution() {
    if (this.sky?.isOpen) return;
    const s = this.state.source;
    let t = "";
    if (s?.type === "model") { const m = this.model(this.layers?.modelOf?.() || s.model) || this.model(s.model); t = `${m.name}${m.attribution ? ` · ${m.attribution}` : " · NOAA"}`; }
    else if (s?.type === "radar") t = "NOAA MRMS";
    else if (s?.type === "aurora") t = "Aurora: NOAA Space Weather Prediction Center";
    else if (s?.type === "sat") t = this.catalog.satAttribution;
    if (this.prefs.liveClouds !== false && s?.type !== "sat") t += " · Clouds: SSEC RealEarth";
    if (this.lightning?.enabled) t += " · Lightning: NOAA GOES GLM";
    if (this.fronts?.enabled) t += " · Fronts: NOAA WPC";
    const bm = this.renderer.tiles.source;
    if (bm) t = t ? `${t} · ${bm.attribution}` : bm.attribution;
    this.attrib.textContent = t;
  }

  // ------------------------------------------------------------------ keyboard
  bindKeys() {
    document.addEventListener("keydown", (e) => {
      if (e.target.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal-back, .welcome")) return;
      const k = e.key;
      if (k === "/") { e.preventDefault(); this.search.open(this.at === "sky" ? { sky: true } : {}); return; }
      if (k === "?") { e.preventDefault(); this.go("learn"); return; }
      if (k === "m" || k === "M") { this.go("map"); return; }
      if (this.learn.isOpen()) { if (k === "Escape") this.learn.goBack(); return; }
      if ((k === " " || k === "Enter") && e.target.closest("button, a, [role=button]")) return;          // (it presses what has the focus)
      if (this.sky?.key(e)) { e.preventDefault(); return; }
      if (k === " ") { e.preventDefault(); this.togglePlay(); }
      else if (k === "ArrowRight") { e.preventDefault(); this.stepBy(1); }
      else if (k === "ArrowLeft") { e.preventDefault(); this.stepBy(-1); }
      else if (k === "l" || k === "L") this.picker.toggle();
      else if (k === "g" || k === "G") this.cycleMode();
      else if (k === "s" || k === "S") this.go("sky");
      else if (k === "f" || k === "F") this.go("forecast");
      else if (k === "+" || k === "=") this.zoomBy(0.6);
      else if (k === "-") this.zoomBy(-0.6);
      else if (k === "Escape") { this.search.close(); this.picker.toggle(false); if (this.card.el) this.card.close(); else if (this.drawer.isOpen()) this.drawer.close(); }
    });
  }

  // ------------------------------------------------------------------ prefs
  savePref(key, value, quick = false) {
    if (JSON.stringify(this.prefs[key]) === JSON.stringify(value)) return;
    this.prefs[key] = value;
    clearTimeout(this._prefT);
    this._prefT = setTimeout(() => API.patch("/auth/me", { prefs: this.prefs }).catch(() => {}), quick ? 600 : 1200);
  }

  applyOpacity() {
    const f = this.renderer.field;
    if (f) { f.opacity = this.prefs.opacity ?? 0.88; this.renderer.requestRender(); }
  }

  onUnitsChanged() {
    this.railWeather();
    this.legend.render();
    this.card.update();
    this.timeline.setSteps(this.layers.steps);
    this.timeline.setIndex(this.layers.index, this.layers.step());
    if (this.drawer.isOpen()) this.drawer.show(this.drawer.tab);
    if (this.card.el && this.card.p) this.card.loadNow();
  }

  async openSettings(section) {
    const { openSettings } = await import("./ui/settings.js");
    openSettings(this, section);
  }

  async logout() {
    await pwa.unsubscribe().catch(() => {});
    await API.post("/auth/logout").catch(() => {});
    location.replace("/");
  }
}

function sortRuns(r) {
  const out = {};
  for (const [m, list] of Object.entries(r || {})) out[m] = [...list].sort((a, b) => b.run.localeCompare(a.run));
  return out;
}

// ------------------------------------------------------------------ start
async function start() {
  API.onUnauthorized(() => location.reload());
  let state;
  for (let attempt = 0; ; attempt++) {
    try { state = await API.get("/auth/state"); break; } catch (err) {
      splashMsg(err.message + " Retrying…");
      await new Promise((r) => setTimeout(r, Math.min(10000, 1000 * 2 ** attempt)));
    }
  }
  if (!state.user) {
    $("#splash")?.classList.add("gone");
    await authFlow(state);
    state = await API.get("/auth/state");
    const s = $("#splash");
    if (s) { s.classList.remove("gone"); }
  }
  let safe = false;
  try { safe = sessionStorage.getItem("mm.safe") === "1"; } catch { /* storage blocked */ }
  const app = new App(state.user, { safe });
  window.mammatus = app;
  try {
    await app.boot();
    try { sessionStorage.removeItem("mm.safe"); } catch { /* ignore */ }
  } catch (err) {
    console.error(err);
    const webgl = /WebGL/.test(err.message);
    // one automatic retry without the saved layer, view and position, which are what a bad
    // saved state or link usually comes down to
    if (!webgl && !safe) {
      try { sessionStorage.setItem("mm.safe", "1"); history.replaceState(null, "", location.pathname); location.reload(); return; } catch { /* fall through */ }
    }
    splashMsg(webgl ? "This browser can't run WebGL2, which Mammatus needs for the globe." : `Couldn't start: ${err.message}`);
  }
}

start();
