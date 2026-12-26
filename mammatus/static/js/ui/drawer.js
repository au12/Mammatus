// Side panel (a sheet on phones) for one place: its forecast in plain words, every model's charts, the sounding
// and any alerts; and, on their own, your places and your inbox.
import { h, $, fmtLatLon } from "../util.js";
import { icon } from "./icons.js";
import { logoSVG } from "./logo.js";
import { get, post, del } from "../api.js";
import { Meteogram } from "./meteogram.js";
import { Sounding } from "./sounding.js";
import { Overview } from "./overview.js";
import { meteogramFor, digest } from "../forecast.js";
import { toastError } from "./toast.js";
import { full, ago, zoneOf } from "../time.js";
import { fmt } from "../units.js";

const TABS = [["forecast", "Overview"], ["charts", "Every model"], ["sounding", "Sounding"], ["alerts", "Alerts"]];
const PLACE = TABS.map(([id]) => id);

export class Drawer {
  constructor(app) {
    this.app = app;
    this.el = h("aside", { class: "drawer panel", "aria-label": "Details" });
    this.title = h("b");
    this.sub = h("small", { class: "num" });
    this.pick = h("button", { class: "t", title: "Another place", onclick: () => this.app.search.open({ forecast: true }) }, h("span", { class: "nm" }, this.title, h("span", { class: "chev", html: icon("chevron", 16) })), this.sub);
    this.star = h("button", { class: "closex", title: "Save this place", html: icon("star", 18) });
    this.tabsEl = h("div", { class: "tabs", role: "tablist" });
    this.body = h("div", { class: "body" });
    this.el.append(h("div", { class: "grab" }),
      h("div", { class: "dh" }, this.pick, this.star,
        h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => this.close() })),
      this.tabsEl, this.body);
    document.getElementById("ui").append(this.el);
    for (const [id, label] of TABS) this.tabsEl.append(h("button", { role: "tab", "data-id": id, onclick: () => this.show(id) }, label));
    this.star.addEventListener("click", () => this.toggleSave());
    this.point = null;
    this.tab = "forecast";
    this.swipe();
  }

  isOpen() { return this.el.classList.contains("open"); }

  open(tab, point) {
    if (point) this.setPoint(point);
    this.el.classList.add("open");
    this.tab = tab || this.tab;
    this.app.onDrawer(true);
    this.show(tab || this.tab);
  }

  close() {
    this.el.classList.remove("open");
    this.app.onDrawer(false);
    this.views?.forEach((v) => v.destroy?.());
    this.views = [];
    this.abort?.abort();
  }

  setPoint(p) {
    if (this.point && p && this.point.lat === p.lat && this.point.lon === p.lon) { this.point = p; return; }
    this.point = p;
    this.cache = {};
    this.alertsP = null;
  }

  header() {
    const p = this.point;
    const saved = p && this.app.savedPoint(p);
    const place = PLACE.includes(this.tab);
    this.tabsEl.style.display = place ? "" : "none";
    this.pick.disabled = !place;
    if (place && p) {
      this.title.textContent = saved?.name || p.name || fmtLatLon(p.lat, p.lon);
      this.sub.textContent = `${this.app.landOf(p)}${p.elev != null ? ` · ${fmt("height", p.elev)} up` : ""}`;
      this.star.style.display = "";
      this.star.innerHTML = icon(saved ? "starFill" : "star", 18);
      this.star.style.color = saved ? "var(--warn)" : "";
    } else {
      this.title.textContent = { places: "Your places", inbox: "Inbox" }[this.tab] || "Forecast";
      this.sub.textContent = { places: "Saved locations and their alerts", inbox: "Notifications sent to you" }[this.tab] || "Pick a place to start";
      this.star.style.display = "none";
    }
  }

  async show(tab) {
    this.tab = tab;
    [...this.tabsEl.children].forEach((b) => { const on = b.dataset.id === tab; b.classList.toggle("sel", on); b.setAttribute("aria-selected", String(on)); });
    this.header();
    this.views?.forEach((v) => v.destroy?.());
    this.views = [];
    this.abort?.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.body.replaceChildren();
    this.body.scrollTop = 0;
    try {
      if (tab === "places") return await this.renderPlaces();
      if (tab === "inbox") return await this.renderInbox();
      if (!this.point) return this.body.append(this.emptyPoint());
      if (tab === "forecast") await this.renderOverview(signal);
      else if (tab === "charts") await this.renderForecast(signal);
      else if (tab === "sounding") await this.renderSounding(signal);
      else if (tab === "alerts") await this.renderAlerts(signal);
    } catch (err) {
      if (err.name === "AbortError") return;
      this.body.replaceChildren(h("div", { class: "warnbox" }, err.status === 503 || err.status === 429 ? "The point-forecast service is busy right now. Try again in a minute." : err.message));
    }
  }

  loading(text) {
    return h("div", { class: "empty" }, h("div", { html: logoSVG({ size: 48, loop: true, cls: "mm-formed mm-fast" }) }), text);
  }

  emptyPoint() {
    const saved = this.app.points;
    const el = h("div", { class: "empty" }, h("div", { html: logoSVG({ size: 48 }) }), "Tap anywhere on the map, or pick a place.",
      h("div", { class: "row", style: { justifyContent: "center", marginTop: "14px" } }, h("button", { class: "btn primary", onclick: () => this.app.search.open({ forecast: true }) }, h("span", { html: icon("search", 16) }), "Find a place"), h("button", { class: "btn", onclick: () => this.app.locate({ tab: "forecast" }) }, h("span", { html: icon("locate", 16) }), "Where I am")));
    if (saved.length) {
      const list = h("div", { class: "list", style: { marginTop: "16px", textAlign: "left" } });
      for (const p of saved) list.append(h("button", { class: "item", onclick: () => this.app.selectPoint({ ...p }, { fly: true, tab: this.tab }) }, h("div", {}, h("b", {}, p.name), h("small", {}, this.app.landOf(p))), h("span", { html: icon("right", 16) })));
      el.append(list);
    }
    return el;
  }

  alertsFor(p) {
    if (!(p.lat > 17 && p.lat < 72 && p.lon > -180 && p.lon < -60)) return Promise.resolve([]);
    return (this.alertsP ||= get(`/alerts/point?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`, { quiet: true }).then((r) => r.alerts));
  }

  async renderOverview(signal) {
    const p = this.point;
    this.body.append(this.loading("Asking every model…"));
    const raw = await meteogramFor(p);
    if (signal.aborted) return;
    const f = digest(raw);
    if (!f.days.length) throw new Error("There is no forecast for this spot.");
    const box = h("div", { class: "ov" });
    this.body.replaceChildren(box);
    const o = new Overview(this.app, box);
    this.views.push(o);
    o.set(f, p, this.alertsFor(p));
  }

  async renderForecast(signal) {
    const p = this.point;
    this.body.append(this.loading("Asking every model…"));
    const data = await meteogramFor(p);
    if (signal.aborted) return;
    const box = h("div");
    this.body.replaceChildren(h("p", { class: "lead" }, "Each line is one forecast model. Where they run together, you can count on it. Where they fan out, nobody knows yet."), box);
    const mg = new Meteogram(this.app, box);
    this.views.push(mg);
    mg.set(data, p);
    this.body.append(h("p", { class: "note" }, "Point forecasts from Open-Meteo. The gray band is the spread between models; the dashed blue line is freezing."));
  }

  async renderSounding(signal) {
    const p = this.point, app = this.app;
    const models = app.catalog.soundingModels.filter((m) => !m.region || (p.lat > 20 && p.lat < 54 && p.lon > -135 && p.lon < -60));
    let model = app.prefs.sndModel && models.find((m) => m.id === app.prefs.sndModel) ? app.prefs.sndModel : models[0].id;
    this.body.append(h("p", { class: "lead" }, "A slice of the air straight up from here: the red line is temperature, the green one moisture. Where they touch, there is cloud. ", h("button", { class: "link", onclick: () => app.learn.open("sounding") }, "How to read it")));
    const segEl = h("div", { class: "seg", style: { marginBottom: "10px", flexWrap: "wrap" } });
    const box = h("div");
    const load = async () => {
      [...segEl.children].forEach((b) => b.classList.toggle("sel", b.dataset.id === model));
      box.replaceChildren(this.loading("Lifting a parcel…"));
      const key = `snd:${model}`;
      try {
        const data = this.cache[key] || (this.cache[key] = await get(`/point/sounding?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}&model=${model}`, { signal }));
        if (signal.aborted) return;
        box.replaceChildren();
        const snd = new Sounding(app, box);
        this.views.forEach((v) => v.destroy?.());
        this.views = [snd];
        snd.set(data, app.currentTime().getTime(), zoneOf(p));
      } catch (err) {
        if (err.name !== "AbortError") box.replaceChildren(h("div", { class: "warnbox" }, err.message));
      }
    };
    for (const m of models) segEl.append(h("button", { "data-id": m.id, onclick: () => { model = m.id; app.savePref("sndModel", m.id); load(); } }, m.name));
    this.body.append(segEl, box);
    await load();
  }

  async renderAlerts(signal) {
    const p = this.point;
    this.body.append(this.loading("Checking the National Weather Service…"));
    let alerts = [];
    try { alerts = await this.alertsFor(p); } catch (err) {
      this.alertsP = null;
      if (err.name === "AbortError") return;
      this.body.replaceChildren(h("div", { class: "warnbox" }, err.status === 404 ? "NWS alerts cover the United States only." : err.message));
      return;
    }
    this.body.replaceChildren();
    if (!alerts.length) {
      this.body.append(h("div", { class: "empty" }, h("div", { html: icon("check", 34), style: { color: "var(--ok)", display: "grid", placeItems: "center", marginBottom: "8px" } }), "No watches, warnings or advisories here."), h("p", { class: "note", style: { textAlign: "center" } }, "Alerts come from the US National Weather Service and cover the United States."));
      return;
    }
    const list = h("div", { class: "list" });
    for (const a of alerts) list.append(this.alertItem(a));
    this.body.append(list);
  }

  alertItem(a, expand = false) {
    const detail = h("div", { style: { display: "none", gridColumn: "1 / -1", marginTop: "8px", whiteSpace: "pre-wrap", fontSize: "12.5px", color: "var(--text-2)", lineHeight: 1.5 } });
    const el = h("button", { class: "item", style: { gridTemplateColumns: "auto 1fr auto", borderLeft: `3px solid ${a.color}` } },
      h("span", { html: icon("alert", 18), style: { color: a.color } }),
      h("div", {}, h("b", {}, a.event), h("small", {}, `${a.ends ? `Until ${full(new Date(a.ends))}` : "Until further notice"}${a.sender ? ` · ${a.sender}` : ""}`)),
      h("span", { class: "pill" }, a.severity), detail);
    el.addEventListener("click", async () => {
      if (detail.style.display !== "none") { detail.style.display = "none"; return; }
      detail.style.display = "";
      if (!detail.textContent) {
        detail.textContent = "Loading…";
        try {
          const d = await get(`/alerts/detail?id=${encodeURIComponent(a.id)}`);
          detail.textContent = [d.headline, d.description, d.instruction ? `What to do: ${d.instruction}` : ""].filter(Boolean).join("\n\n");
        } catch (err) { detail.textContent = err.message; }
      }
    });
    if (expand) el.click();
    return el;
  }

  async renderPlaces() {
    const app = this.app;
    const pts = app.points;
    if (!pts.length) {
      this.body.append(h("div", { class: "empty" }, h("div", { html: logoSVG({ size: 48 }) }), "No saved places yet.",
        h("div", { class: "row", style: { justifyContent: "center", marginTop: "14px" } }, h("button", { class: "btn primary", onclick: () => app.choosePlace(() => this.show("places")) }, h("span", { html: icon("search", 16) }), "Choose a place"), h("button", { class: "btn", onclick: () => app.locate({ save: true, then: () => this.show("places") }) }, h("span", { html: icon("locate", 16) }), "Use my location"))));
      return;
    }
    const list = h("div", { class: "list" });
    for (const [k, p] of pts.entries()) {
      const val = app.layers.current ? app.layers.sample(p.lon, p.lat) : null;
      list.append(h("div", { class: "item", style: { gridTemplateColumns: "1fr auto auto" } },
        h("button", { style: { textAlign: "left" }, onclick: () => app.selectPoint({ ...p }, { fly: true, tab: "forecast" }) }, h("b", {}, k ? null : h("span", { class: "homeic", title: "Home: the place the app opens on", html: icon("house", 15) }), p.name), h("small", {}, `${k ? "" : "Home · "}${app.landOf(p)}`)),
        h("span", { class: "val num" }, val ? app.formatSample(val) : ""),
        h("button", { class: "closex", title: "Remove", html: icon("trash", 16), onclick: async (e) => {
          e.stopPropagation();
          await del(`/points/${p.id}`).catch(toastError);
          await app.loadPoints();
          this.show("places");
        } })));
    }
    this.body.append(list, h("p", { class: "note", style: { marginTop: "12px" } }, "Mammatus can tell your phone when something is coming for these places."),
      h("button", { class: "btn sm", onclick: () => app.openSettings("notifications") }, h("span", { html: icon("bell", 14) }), "Set up alerts"));
  }

  async renderInbox() {
    const items = await get("/notifications");
    if (!items.length) { this.body.append(h("div", { class: "empty" }, h("div", { html: icon("bell", 34), style: { display: "grid", placeItems: "center", marginBottom: "8px", opacity: 0.6 } }), "Nothing yet. Alerts and new-run notices show up here.")); }
    else {
      const list = h("div", { class: "list" });
      for (const n of items) {
        list.append(h("button", { class: "item", style: { opacity: n.read ? 0.75 : 1 }, onclick: () => this.app.openNotification(n) },
          h("div", {}, h("b", {}, n.title), h("small", { style: { display: "block", marginTop: "2px", color: "var(--text-2)" } }, n.body), h("small", {}, ago(n.at * 1000))),
          n.read ? null : h("i", { style: { width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent)" } })));
      }
      this.body.append(list);
      post("/notifications/read").then(() => this.app.setUnread(0)).catch(() => {});
    }
    this.body.append(h("div", { class: "row", style: { marginTop: "12px" } },
      h("button", { class: "btn sm", onclick: () => this.app.openSettings("notifications") }, h("span", { html: icon("settings", 14) }), "Notification settings")));
  }

  async toggleSave() {
    await this.app.toggleSave(this.point);
    this.header();
  }

  swipe() {
    // drag the grab handle down to dismiss on phones
    const grab = $(".grab", this.el);
    let y0 = null, dy = 0;
    const start = (e) => { y0 = e.clientY; dy = 0; this.el.style.transition = "none"; grab.setPointerCapture?.(e.pointerId); };
    const move = (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); this.el.style.transform = `translateY(${dy}px)`; };
    const end = () => { if (y0 == null) return; this.el.style.transition = ""; this.el.style.transform = ""; if (dy > 90) this.close(); y0 = null; };
    for (const el of [grab, $(".dh", this.el)]) {
      el.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && !e.target.closest("button")) start(e); });
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
}
