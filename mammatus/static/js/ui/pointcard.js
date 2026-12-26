// The card for a place you tap: what the map says there in plain words, what the weather is doing, any alerts, and
// the way on to its forecast and its sky.
import { h, clamp } from "../util.js";
import { icon } from "./icons.js";
import { get } from "../api.js";
import { fmt } from "../units.js";
import { forecastFor, nextRain, nowIndex, codeWords } from "../forecast.js";
import { wxArt } from "../art.js";
import { solarElevation, clock, when, zoneOf, zoneGap } from "../time.js";

export class PointCard {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.marker = h("div", { class: "marker", style: { display: "none" } }, h("div", { class: "pulse" }), h("div", { class: "pin" }));
    document.getElementById("ui").append(this.marker);
    app.renderer.addEventListener("frame", () => this.place());
  }

  // where: what was looked for and found here (where.js): { title, near, say, at, of, next, back, done }
  show(p, screen, where = null) {
    this.close(false);
    this.p = p;
    this.where = where;
    this.dumb = false;
    this.screen = screen;
    const app = this.app;
    const saved = app.savedPoint(p);
    this.valueEl = h("div", { class: "pc-v" });
    this.nowEl = h("button", { class: "pc-now wait", title: "Open the forecast", onclick: () => app.selectPoint(p, { tab: "forecast" }) }, h("span", { class: "sk" }));
    this.nearEl = h("div", { class: "near" });
    this.alertsEl = h("div", { class: "alerts" });
    this.el = h("div", { class: "pointcard panel", role: "dialog", "aria-label": "This place" },
      h("div", { class: "pc-h" },
        h("div", { class: "t" }, h("b", {}, where ? where.title : saved?.name || p.name || "This spot"), this.subEl = h("small", { class: "num" }, this.sub())),
        h("button", { class: `closex star${saved ? " on" : ""}`, "aria-label": saved ? "Remove from your places" : "Save this place", title: saved ? "One of your places" : "Save this place", html: icon(saved ? "starFill" : "star", 17), onclick: () => app.toggleSave(p).then(() => { if (this.p === p && this.el) this.show(p, null, where); }) }),
        h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.close() })),
      where ? h("div", { class: "pc-where" }, where.say ? h("p", {}, where.say) : null, where.next || where.back ? h("div", { class: "row" },
        where.next ? h("button", { class: "btn sm", onclick: where.next }, "Next one", h("small", { class: "num" }, `${where.at + 1} of ${where.of}`)) : null,
        where.back ? h("button", { class: "btn sm", onclick: () => { this.close(); where.back(); } }, h("span", { html: icon("left", 15) }), "Back to the lesson") : null) : null) : null,
      this.nowEl, this.valueEl, this.nearEl, this.alertsEl,
      h("div", { class: "pc-actions" },
        h("button", { class: "btn primary", onclick: () => app.selectPoint(p, { tab: "forecast" }) }, h("span", { html: icon("week", 17) }), "Forecast"),
        h("button", { class: "btn sky", title: "Stand here and look up (S)", onclick: () => app.openSky(p), onpointerenter: () => app.sky?.prewarm(p), onpointerdown: () => app.sky?.prewarm(p) }, h("span", { html: icon("sky", 17) }), "See this sky")));
    document.getElementById("ui").append(this.el);
    document.body.classList.add("card-open");
    this.app.dockWatch?.(this.el);
    this._placed = null;
    this._size = null;
    this.update();
    this.place();
    this.marker.style.display = "";
    // pulse again for the new point (the ring stops after a few: see .marker .pulse)
    const ring = this.marker.firstChild;
    ring.style.animation = "none";
    void ring.offsetWidth;
    ring.style.animation = "";
    this.loadNow();
    this.loadAlerts();
  }

  // where it is, and what time they have there when it isn't yours
  sub() {
    const p = this.p, tz = zoneOf(p);
    return `${this.where ? this.where.near : this.app.landOf(p)}${tz && zoneGap(new Date(), tz) ? ` · ${clock(new Date(), tz)} there` : ""}`;
  }

  // What the map itself says here, words first, the number beside them. The large number above it is the forecast's, for
  // now: when the map shows that same thing for this same hour it has nothing to add.
  update() {
    if (!this.el) return;
    const app = this.app, src = app.state.source, step = app.layers.step(), t = step?.time;
    const same = src?.type === "model" && src.product === "t2m" && t && Math.abs(t - Date.now()) < 50 * 60000 && !this.dumb;
    if (src?.type === "sat" || same || this.where) this.valueEl.style.display = "none";
    else {
      this.valueEl.style.display = "";
      this.valueEl.classList.remove("said");
      const v = app.layers.sample(this.p.lon, this.p.lat), s = v && app.describe(v);
      if (s?.said) this.valueEl.classList.add("said");
      const hour = src?.type === "model" && t && Math.abs(t - Date.now()) > 50 * 60000 ? `, ${when(t, zoneOf(this.p))}` : "";
      this.valueEl.replaceChildren(...(s ? [h("small", {}, `On this map: ${s.map.toLowerCase()}${hour}`), h("div", {}, h("b", { class: "num" }, s.value, s.unit ? h("i", {}, s.unit) : null), s.words ? h("span", {}, s.words) : null)]
        : [h("small", {}, app.layers.current ? "This map has nothing here" : "Reading the map…")]));
    }
    const near = this.where ? null : this.app.lightningLine?.(this.p);
    this.nearEl.style.display = near ? "" : "none";
    if (near) {
      this.nearEl.classList.toggle("close", near.close);
      this.nearEl.innerHTML = `${icon("bolt", 15)}<span></span>`;
      this.nearEl.lastChild.textContent = near.text;
    }
  }

  // the weather here now and what comes next
  async loadNow() {
    const p = this.p;
    try {
      const f = await forecastFor(this.app, p);
      if (this.p !== p || !this.el) return;
      const H = f.hourly, i = nowIndex(H), night = solarElevation(new Date(), p.lat, p.lon) < -1, n = nextRain(f);
      if (H.temp[i] == null) throw new Error("no data");
      this.nowEl.classList.remove("wait");
      this.dumb = false;
      if (this.subEl) this.subEl.textContent = this.sub();
      this.nowEl.replaceChildren(h("span", { class: "live", html: wxArt(H.code[i], night, 40) }), h("b", { class: "num" }, fmt("temp", H.temp[i] + 273.15)),
        h("span", { class: "w" }, h("span", {}, `${codeWords(H.code[i], night)} now`), h("small", {}, n.text)), h("span", { class: "chev", html: icon("right", 16) }));
    } catch {
      if (this.p !== p || !this.el) return;
      this.nowEl.classList.remove("wait");
      this.nowEl.replaceChildren(h("small", {}, "The forecast for this spot isn't answering right now."));
      this.dumb = true;
      this.update();
    }
    this._placed = null; this._size = null;
    this.place();
  }

  async loadAlerts() {
    const p = this.p;
    if (!(p.lat > 17 && p.lat < 72 && p.lon > -180 && p.lon < -60)) return;
    try {
      const { alerts } = await get(`/alerts/point?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`, { quiet: true });
      if (this.p !== p || !this.el) return;
      this.alertsEl.replaceChildren(...alerts.slice(0, 3).map((a) => h("button", { class: "alertchip", onclick: () => this.app.selectPoint(p, { tab: "alerts" }) },
        h("i", { style: { background: a.color } }), h("span", {}, a.event), h("span", { class: "chev", html: icon("right", 14) }))));
      if (alerts.length > 3) this.alertsEl.append(h("small", { class: "note" }, `and ${alerts.length - 3} more`));
      this._placed = null;
      this._size = null;
      this.place();
    } catch { /* alerts are best-effort here */ }
  }

  // Runs on every rendered frame while a point is selected: only touch the DOM when the projected
  // position actually changed, and move things with transforms (no layout).
  place() {
    if (!this.p) return;
    const cam = this.app.renderer.camera;
    const pr = cam.project(this.p.lon, this.p.lat);
    const vis = pr.vis > 0 && Number.isFinite(pr.x) && Number.isFinite(pr.y);
    const x = Math.round(pr.x * 2) / 2, y = Math.round(pr.y * 2) / 2;
    const key = `${vis}|${x}|${y}|${!!this.el}`;
    if (key === this._placed) return;
    this._placed = key;
    this.marker.style.display = vis ? "" : "none";
    if (vis) this.marker.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
    if (!this.el || this.app.mobile()) return;
    this._size ||= { w: this.el.offsetWidth || 320, h: this.el.offsetHeight || 220 };
    const { w, h: hh } = this._size, left = this.app.railWidth?.() ?? 0;
    let cx = pr.x + 20, cy = pr.y - hh / 2;
    if (cx + w > innerWidth - 74) cx = pr.x - w - 20;
    cx = clamp(cx, left + 12, innerWidth - w - 12);
    cy = clamp(cy, 72, Math.max(72, innerHeight - hh - 116));
    // the `translate` property composes with the card's pop-in transform animation
    this.el.style.left = "0px";
    this.el.style.top = "0px";
    this.el.style.translate = `${Math.round(cx)}px ${Math.round(cy)}px`;
    // a card whose point is behind the globe fades out, and must not keep catching clicks on the map
    this.el.style.opacity = vis ? "" : "0";
    this.el.style.visibility = vis ? "" : "hidden";
  }

  close(clearMarker = true) {
    const w = this.where;
    this.where = null;
    w?.done?.();
    this.el?.remove();
    this.el = null;
    document.body.classList.remove("card-open");
    this.app.dock?.();
    if (clearMarker) { this.p = null; this.marker.style.display = "none"; }
  }
}
