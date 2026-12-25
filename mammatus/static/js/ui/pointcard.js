// The card for a place you tap: what the map says there in plain words, what the weather is doing, any alerts, and
// the way on to its forecast and its sky.
import { h, fmtLatLon, clamp } from "../util.js";
import { icon } from "./icons.js";
import { get } from "../api.js";
import { fmt } from "../units.js";
import { forecastFor, nextRain, nowIndex, codeWords } from "../forecast.js";
import { wxArt } from "../art.js";
import { solarElevation } from "../time.js";

export class PointCard {
  constructor(app) {
    this.app = app;
    this.el = null;
    this.marker = h("div", { class: "marker", style: { display: "none" } }, h("div", { class: "pulse" }), h("div", { class: "pin" }));
    document.getElementById("ui").append(this.marker);
    app.renderer.addEventListener("frame", () => this.place());
  }

  show(p, screen) {
    this.close(false);
    this.p = p;
    this.screen = screen;
    const app = this.app;
    const saved = app.savedPoint(p);
    this.valueEl = h("div", { class: "pc-v" });
    this.nowEl = h("button", { class: "pc-now wait", title: "Open the forecast", onclick: () => app.selectPoint(p, { tab: "forecast" }) }, h("span", { class: "sk" }));
    this.nearEl = h("div", { class: "near" });
    this.alertsEl = h("div", { class: "alerts" });
    this.el = h("div", { class: "pointcard panel", role: "dialog", "aria-label": "This place" },
      h("div", { class: "pc-h" },
        h("div", { class: "t" }, h("b", {}, saved?.name || p.name || "This spot"), h("small", { class: "num" }, fmtLatLon(p.lat, p.lon))),
        h("button", { class: `closex star${saved ? " on" : ""}`, "aria-label": saved ? "Remove from your places" : "Save this place", title: saved ? "One of your places" : "Save this place", html: icon(saved ? "starFill" : "star", 17), onclick: () => app.toggleSave(p).then(() => { if (this.p === p && this.el) this.show(p); }) }),
        h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.close() })),
      this.valueEl, this.nowEl, this.nearEl, this.alertsEl,
      h("div", { class: "pc-actions" },
        h("button", { class: "btn primary", onclick: () => app.selectPoint(p, { tab: "forecast" }) }, h("span", { html: icon("week", 17) }), "Forecast"),
        h("button", { class: "btn sky", title: "Stand here and look up (S)", onclick: () => app.openSky(p), onpointerenter: () => app.sky?.prewarm(p), onpointerdown: () => app.sky?.prewarm(p) }, h("span", { html: icon("sky", 17) }), "See the sky")));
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

  // the map's own value here: words first, the number beside them
  update() {
    if (!this.el) return;
    const src = this.app.state.source;
    if (src?.type === "sat") this.valueEl.style.display = "none";
    else {
      this.valueEl.style.display = "";
      this.valueEl.classList.remove("said");
      const v = this.app.layers.sample(this.p.lon, this.p.lat), s = v && this.app.describe(v);
      if (s?.said) this.valueEl.classList.add("said");
      this.valueEl.replaceChildren(...(s ? [h("small", {}, s.map), h("div", {}, h("b", { class: "num" }, s.value, s.unit ? h("i", {}, s.unit) : null), s.words ? h("span", {}, s.words) : null)]
        : [h("small", {}, this.app.layers.current ? "This map has nothing here" : "Reading the map…")]));
    }
    const near = this.app.lightningLine?.(this.p);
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
      this.nowEl.replaceChildren(h("span", { class: "live", html: wxArt(H.code[i], night, 40) }), h("b", { class: "num" }, fmt("temp", H.temp[i] + 273.15)),
        h("span", { class: "w" }, h("span", {}, `${codeWords(H.code[i], night)} now`), h("small", {}, n.text)), h("span", { class: "chev", html: icon("right", 16) }));
    } catch {
      if (this.p !== p || !this.el) return;
      this.nowEl.classList.remove("wait");
      this.nowEl.replaceChildren(h("small", {}, "The forecast for this spot isn't answering right now."));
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
    this.el?.remove();
    this.el = null;
    document.body.classList.remove("card-open");
    this.app.dock?.();
    if (clearMarker) { this.p = null; this.marker.style.display = "none"; }
  }
}
