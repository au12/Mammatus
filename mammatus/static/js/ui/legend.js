// What the map is showing: its name, its colours with ticks in the user's units and a marker that
// follows the pointer, and, a tap away, how to read it.
import { h, onOutside } from "../util.js";
import { icon } from "./icons.js";
import { mapInfo, familyOf } from "../know.js";
import { hasMap, keyOf } from "./picker.js";
import { whereOn } from "../where.js";
import { cmapOf } from "../layers.js";
import { cssGradient, legendPos } from "../colormaps.js";
import { toDisplay, label, units } from "../units.js";
import { when } from "../time.js";

// Units the server writes each colormap's ticks in -> canonical.
const REF = {
  temp: ["F", (v) => (v - 32) * 5 / 9 + 273.15], dewpoint: ["F", (v) => (v - 32) * 5 / 9 + 273.15],
  t850: ["C", (v) => v + 273.15], precip: ["in", (v) => v * 25.4], snow: ["in", (v) => v * 25.4],
  ice: ["in", (v) => v * 25.4], pwat: ["in", (v) => v * 25.4], wind: ["mph", (v) => v * 0.44704],
  jet: ["kt", (v) => v * 0.514444], vis: ["mi", (v) => v * 1609.34],
};

function niceLabel(kind, canon, cmapId, raw) {
  const ref = REF[cmapId];
  const U = units();
  const same = !ref || (kind === "temp" && U.temp === ref[0]) || ((kind === "precip" || kind === "pwat") && U.precip === ref[0])
    || (kind === "snow" && U.snow === ref[0]) || (kind === "wind" && U.wind === ref[0]) || (kind === "vis" && U.dist === ref[0]);
  if (same) return kind === "thick" ? String(raw / 10) : String(raw);
  const d = toDisplay(kind, canon);
  const a = Math.abs(d);
  return a >= 10 ? String(Math.round(d)) : a >= 1 ? String(Math.round(d * 10) / 10) : String(Math.round(d * 100) / 100);
}

const BOLT_PATH = "M14.2 2.4 8.9 8.2l3 1.4-3.3 4.8 2.8 1.2-1.7 6 3.9-6.7-1.9-1.2 3.7-5-3-1.4z";
const BOLT = `<svg viewBox="0 0 24 24" width="15" height="15"><path d="${BOLT_PATH}" fill="#ffd36b" stroke="#ffb52e" stroke-width="0.7" stroke-linejoin="round"/></svg>`;
// Newest strikes are the biggest and whitest; they shrink and redden with age (matches the map).
const BOLT_RAMP = (() => {
  const steps = [[19, "#fffef4"], [15, "#ffec8f"], [12, "#ffb53a"], [9.5, "#ff7a2c"], [7.5, "#e0344f"]];
  let x = 0;
  const parts = steps.map(([size, color]) => {
    const k = size / 24, tx = x - 7.6 * k, ty = (20 - size) / 2;
    x += size * 0.4 + 7;
    return `<path d="${BOLT_PATH}" transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${k.toFixed(3)})" fill="${color}" stroke="rgba(4,6,12,.75)" stroke-width="${(1.4 / k).toFixed(2)}" stroke-linejoin="round" paint-order="stroke"/>`;
  });
  return `<svg viewBox="0 0 ${x.toFixed(1)} 20" height="18" preserveAspectRatio="xMinYMid meet" aria-hidden="true">${parts.join("")}</svg>`;
})();
const FRONT_KEY = '<svg viewBox="0 0 44 14" width="44" height="14"><path d="M1 10h21" stroke="#4d8dff" stroke-width="2.2"/><path d="m6 10 3.2-5.2L12.4 10z" fill="#4d8dff"/><path d="M22 10h21" stroke="#ff4f62" stroke-width="2.2"/><path d="M29.5 10a3.6 3.6 0 0 1 7.2 0z" fill="#ff4f62"/></svg>';
const hhz = (d) => when(d);

export class Legend {
  constructor(app) {
    this.app = app;
    this.el = h("section", { class: "legend panel", "aria-label": "What the map shows" });
    this.main = h("div");
    this.extra = h("div", { class: "ovl-rows" });
    this.el.append(this.main, this.extra);
    // (on a phone it is one line until it is touched)
    this.main.addEventListener("click", (e) => { if (!e.target.closest("button")) this.el.classList.toggle("open"); });
    document.getElementById("ui").append(this.el);
    this.marker = null;
  }

  updateVisibility() {
    this.el.style.display = this.main.childNodes.length || this.extra.childNodes.length ? "" : "none";
  }

  render() {
    this.renderMain();
    this.updateVisibility();
  }

  renderMain() {
    const app = this.app, s = app.state.source;
    const el = this.main;
    el.replaceChildren();
    this.marker = null;
    this.explain(false);
    if (!s) return;
    const info = mapInfo(s, app.catalog);
    if (!info) return;          // (a product this server doesn't have: a stale link or saved view)
    const cmapId = cmapOf(s, app.catalog);
    const cm = cmapId ? app.catalog.colormaps[cmapId] : null;
    this.kind = cm?.unit; this.cm = cm;
    const unit = !cm ? "" : cm.mode === "category" ? "light to heavy" : cm.unit === "aurora" ? "faint to strong" : label(cm.unit);
    this.askBtn = h("button", { class: "ask", "aria-expanded": "false", onclick: () => this.explain() }, h("span", { html: icon("info", 16) }), h("span", {}, "What is this?"));
    el.append(h("div", { class: "lg-h" }, h("b", {}, info.name), h("span", { class: "u" }, unit), this.askBtn));
    // near-twins of this map: a small choice between them
    const kin = s.type === "model" ? (familyOf(s.product)?.maps || []).filter(([k]) => hasMap(app, k)) : [];
    if (kin.length > 1) el.append(h("div", { class: "seg lg-kin", role: "group", "aria-label": "Which one" }, ...kin.map(([k, name]) => h("button", { class: k === s.product ? "sel" : "", "aria-pressed": String(k === s.product), onclick: () => app.showMap(k) }, name))));
    if (cm?.mode === "category") {
      const cols = cssGradient(cm);
      el.append(h("div", { class: "cats" }, ...cm.categories.map((c, i) => h("div", {}, h("i", { style: { background: `linear-gradient(90deg, ${c.stops[0][1]}, ${cols[i]}, ${c.stops[c.stops.length - 1][1]})` } }), c.name))));
    } else if (cm) {
      const bar = h("div", { class: "bar", style: { background: cssGradient(cm) } });
      this.marker = h("i", { class: "mark", style: { display: "none" } });
      const ticks = h("div", { class: "ticks num" });
      const refConv = REF[cmapId]?.[1] || ((v) => v);
      (cm.ticks || []).forEach((t) => {
        const canon = refConv(t);
        const pos = legendPos(cm, canon);
        if (pos <= 0.01 || pos >= 0.99) return;
        ticks.append(h("span", { style: { left: `${pos * 100}%` } }, niceLabel(this.kind, canon, cmapId, t)));
      });
      el.append(h("div", { class: "barwrap" }, bar, this.marker), ticks);
    }
    this.srcEl = h("button", { class: "lg-src", title: "Where this forecast comes from", onclick: () => app.picker.toggle(true, "source") });
    el.append(this.srcEl);
    this.renderSource();
  }

  // which model the hour on show comes from (it changes along the best forecast's timeline)
  renderSource() {
    if (!this.srcEl) return;
    const app = this.app, s = app.state.source;
    if (s?.type === "model") {
      const m = app.model(app.layers?.modelOf?.() || s.model), run = app.layers?.runOf?.() || s.run;
      this.srcEl.disabled = false;
      this.srcEl.replaceChildren(h("i", { style: { background: m?.color || "var(--accent)" } }), s.best ? "Best forecast" : "Forecast", h("span", { class: "num" }, ` · ${m?.short || ""}${run ? ` ${run.slice(8, 10)}z` : ""}`), h("span", { class: "chev", html: icon("chevron", 13) }));
    } else {
      this.srcEl.disabled = true;
      this.srcEl.replaceChildren(h("i", { class: "livedot" }), s?.type === "radar" ? "Measured by radar, minutes ago" : s?.type === "aurora" ? "NOAA, for the next half hour" : "Seen by satellite");
    }
  }

  // how to read the map, in a card over the legend
  explain(force) {
    const open = force ?? !this.tipEl;
    this._off?.(); this._off = null;
    this.tipEl?.remove(); this.tipEl = null;
    this.askBtn?.setAttribute("aria-expanded", String(open));
    if (!open) return;
    const app = this.app, s = app.state.source, info = mapInfo(s, app.catalog);
    const p = s.type === "model" ? app.catalog.products.find((x) => x.id === s.product) : null;
    this.tipEl = h("div", { class: "howto panel", role: "dialog", "aria-label": `About ${info.name}` },
      h("div", { class: "ht-h" }, h("b", {}, info.name), info.short ? h("small", {}, info.short) : null,
        h("button", { class: "closex", "aria-label": "Close", html: icon("x", 16), onclick: () => this.explain(false) })),
      h("p", {}, info.read), info.use ? h("p", {}, h("b", {}, "Good for: "), info.use) : null,
      p?.method ? h("p", { class: "note" }, p.method) : null,
      h("div", { class: "row" }, whereOn(keyOf(s)) ? h("button", { class: "btn sm primary", onclick: () => { this.explain(false); app.showWhere(whereOn(keyOf(s))); } }, h("span", { html: icon("locate", 15) }), "Show me where") : null,
        info.learn ? h("button", { class: "btn sm", onclick: () => { this.explain(false); app.learn.open(info.learn); } }, h("span", { html: icon("book", 15) }), "Learn more") : null));
    this.el.append(this.tipEl);
    this._off = onOutside(this.tipEl, () => this.explain(false), [this.askBtn]);
  }

  // Rows for the observation overlays (lightning, fronts) under the main legend.
  renderOverlays(lightning, fronts) {
    const rows = [];
    if (lightning?.enabled) {
      const mins = Math.round((lightning.window || 1800) / 60);
      let status;
      if (!lightning.available) status = h("span", { class: "ovl-note" }, "Turned off on this server");
      else if (lightning.warming) status = h("span", { class: "ovl-note" }, "Connecting to GOES…");
      else if (lightning.mode === "off") status = h("button", { class: "ovl-note ovl-link", title: "Lightning is live: it shows when the map is at the present hour", onclick: () => this.app.jumpToNow() }, "Jump to now");
      else status = h("span", { class: "ovl-count num" }, `${lightning.count.toLocaleString()} in view`);
      rows.push(h("div", { class: "ovl" },
        h("span", { class: `ovl-ic bolt${lightning.mode === "live" && !lightning.warming ? " live" : ""}`, html: BOLT, title: lightning.mode === "live" ? "Live" : "" }),
        h("b", {}, "Lightning"),
        lightning.mode !== "off" && lightning.available && !lightning.warming
          ? h("span", { class: "ovl-bolts", title: `Newest strikes are the biggest; they shrink and redden over ${mins} minutes` },
            h("span", { html: BOLT_RAMP }), h("small", {}, "now"), h("small", {}, `${mins} min`)) : null,
        status));
    }
    if (fronts?.enabled) {
      const s = fronts.set;
      let what;
      if (fronts.error && !s) what = "Unavailable";
      else if (!s) what = "None near this time";
      else if (s.kind === "analysis") what = `WPC analysis · ${hhz(s.valid)}`;
      else what = `WPC ${s.hours}-h forecast · ${hhz(s.valid)}`;
      rows.push(h("div", { class: "ovl" }, h("span", { class: "ovl-ic", html: FRONT_KEY }), h("b", {}, "Fronts"),
        h("span", { class: s ? "ovl-count" : "ovl-note" }, what)));
    }
    this.extra.replaceChildren(...rows);
    this.updateVisibility();
  }

  hover(value) {
    if (!this.marker) return;
    if (value == null) { this.marker.style.display = "none"; return; }
    this.marker.style.display = "";
    this.marker.style.left = `${legendPos(this.cm, value) * 100}%`;
  }
}
