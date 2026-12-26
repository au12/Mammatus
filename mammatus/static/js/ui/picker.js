// All maps: every map by its proper name with a line in plain words, grouped the way people look for them, with the quick ones along the top of
// the screen to choose and put in order; and, on its own page, which forecast the maps come from. A popover under
// the search field on wide screens, a bottom sheet on phones.
import { h, $, onOutside } from "../util.js";
import { icon } from "./icons.js";
import { cssGradient } from "../colormaps.js";
import { runLabel, ago, runDate } from "../time.js";
import { MAPS, GROUPS, mapInfo, familyOf } from "../know.js";
import { sortable } from "./sortable.js";

export const QUICK = ["radar", "ptype", "t2m", "wind10", "tcc", "snow10", "sbcape", "sat:globalir"];
const SAT_BG = { globalvis: "#1b2333,#9aa7bd,#f2f4f8", globalwv: "#3a2a12,#7d6a4a,#c9d6e8,#2f6bd6", globalir: "#0b0d14,#566176,#e9edf6" };
const satBg = (id) => `linear-gradient(135deg,${SAT_BG[id] || SAT_BG.globalir})`;
// what each model is for, without the jargon
export const MODEL_WORDS = {
  best: ["Best forecast", "The sharpest model for the next day or two, then the global ones for the rest of the week."],
  hrrr: ["HRRR", "Finest detail, US only. Refreshed every hour, 18 to 48 hours ahead. Best for today's storms."],
  rrfs: ["RRFS", "NOAA's next fine-detail model for North America. Still being tested."],
  gfs: ["GFS", "The US global model. Coarser, but it reaches 16 days."],
  ecmwf: ["ECMWF", "The European global model. On the whole the most accurate beyond two days."],
  aifs: ["AIFS", "ECMWF's AI model, taught by forty years of weather."],
};

// a map's colours as a small square
export function swatchOf(app, key) {
  if (key.startsWith("sat:")) return satBg(key.slice(4));
  if (key === "aurora") return "linear-gradient(135deg, #0d2433, #1f8a63 40%, #6df09a 62%, #f7a9d4)";
  const cm = app.catalog.colormaps[key === "radar" ? "mrms" : app.catalog.products.find((p) => p.id === key)?.cmap];
  if (!cm) return "#33415c";
  const g = cssGradient(cm);
  return Array.isArray(g) ? `linear-gradient(135deg, ${g.join(", ")})` : g.replace("90deg", "135deg");
}
export const keyOf = (s) => (!s ? null : s.type === "radar" || s.type === "aurora" ? s.type : s.type === "sat" ? `sat:${s.product}` : s.product);
export const nameOf = (app, key) => (key.startsWith("sat:") ? mapInfo({ type: "sat", product: key.slice(4) }, app.catalog)?.name : MAPS[key]?.name || app.catalog.products.find((p) => p.id === key)?.name) || key;
// what a map's key stands for, the other way round (null: a forecast map)
export const liveOf = (key) => (key === "radar" || key === "aurora" ? { type: key } : key.startsWith("sat:") ? { type: "sat", product: key.slice(4) } : null);
export const hasMap = (app, key) => key === "radar" || (key === "aurora" ? !!app.catalog.colormaps.aurora && app.catalog.sky?.aurora !== false : (key.startsWith("sat:") ? app.catalog.satellite.some((s) => s.id === key.slice(4)) : app.catalog.products.some((p) => p.id === key)));
// the ones of a map's family this server has (a map without one: itself alone)
export const kinOf = (app, key) => (familyOf(key)?.maps.map(([k]) => k) || [key]).filter((k) => hasMap(app, k));
export const quickMaps = (app) => (app.prefs.quickMaps || QUICK).filter((k) => hasMap(app, k));

export class Picker {
  constructor(app) {
    this.app = app;
    this.page = "maps";
    this.scrim = h("div", { class: "scrim" });
    this.filter = h("input", { class: "input", type: "search", placeholder: "Find a map: snow, storm, humid…", "aria-label": "Find a map", autocomplete: "off", spellcheck: "false" });
    this.filter.addEventListener("input", () => this.renderMaps());
    this.tabs = h("div", { class: "seg", role: "tablist" });
    this.head = h("div", { class: "pk-head" }, h("i", { class: "grab" }), h("b", {}, "Maps"), this.tabs,
      h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => this.toggle(false) }));
    this.body = h("div", { class: "pk-body" });
    this.el = h("div", { class: "popover picker panel", role: "dialog", "aria-label": "All maps" }, this.head, this.body);
    document.getElementById("ui").append(this.scrim, this.el);
    this.swipe();
  }

  isOpen() { return this.el.classList.contains("open"); }

  toggle(force, page = "maps") {
    const open = force ?? !this.isOpen();
    if (open === this.isOpen()) { if (open && page !== this.page) { this.page = page; this.render(); } return; }
    this.el.classList.toggle("open", open);
    this.scrim.classList.toggle("on", open);
    document.body.classList.toggle("picker-open", open);
    for (const b of document.querySelectorAll(".mapchip.all")) b.setAttribute("aria-expanded", String(open));
    if (open) {
      this.page = page;
      this.filter.value = "";
      this.render();
      this.body.scrollTop = 0;
      this.off = onOutside(this.el, () => this.toggle(false), [...document.querySelectorAll(".mapchip.all, .lg-src")]);
    } else this.off?.();
  }

  render() {
    this.tabs.replaceChildren(...[["maps", "All maps"], ["source", "Forecast source"]].map(([id, l]) =>
      h("button", { class: this.page === id ? "sel" : "", role: "tab", "aria-selected": String(this.page === id), onclick: () => { this.page = id; this.render(); this.body.scrollTop = 0; } }, l)));
    if (this.page === "source") this.renderSource(); else this.renderMaps();
  }

  // ---------------------------------------------------------------- the maps
  renderMaps() {
    const app = this.app, cur = keyOf(app.state.source), quick = quickMaps(app);
    const q = this.filter.value.trim().toLowerCase();
    const says = (key, ...what) => { const i = key.startsWith("sat:") ? mapInfo({ type: "sat", product: key.slice(4) }, app.catalog) : MAPS[key]; return [nameOf(app, key), ...what.flatMap((w) => i?.[w] || [])].some((x) => x.toLowerCase().includes(q)); };
    const hit = (key) => !q || kinOf(app, key).some((k) => says(k, "also", "short", "use"));
    const item = (key) => {
      const info = key.startsWith("sat:") ? mapInfo({ type: "sat", product: key.slice(4) }, app.catalog) : MAPS[key] || mapInfo({ type: "model", product: key }, app.catalog);
      const kin = kinOf(app, key), on = kin.includes(cur), pinned = quick.includes(key);
      // (of a family: the one on show, or the very one that was asked for)
      const opens = on ? cur : (q && !says(key, "also") && kin.find((k) => says(k, "also"))) || key;
      return h("div", { class: `pk-item${on ? " sel" : ""}` },
        h("button", { class: "go", title: info?.read, "aria-pressed": String(on), onclick: () => { app.showMap(opens); this.toggle(false); } },
          h("i", { class: "sw", style: { background: swatchOf(app, key) } }),
          h("span", { class: "tx" }, h("b", {}, nameOf(app, key)), h("small", {}, info?.short || ""))),
        h("button", { class: `pin${pinned ? " on" : ""}`, "aria-pressed": String(pinned), "aria-label": pinned ? `Take ${nameOf(app, key)} off the quick maps` : `Add ${nameOf(app, key)} to the quick maps`, title: pinned ? "On the quick maps" : "Add to the quick maps", html: icon(pinned ? "starFill" : "star", 16), onclick: () => this.pin(key) }));
    };
    const sections = [];
    const live = ["radar", "aurora", ...app.catalog.satellite.map((s) => `sat:${s.id}`)].filter((k) => hasMap(app, k) && hit(k));
    if (live.length) sections.push(h("section", { class: "pk-group" }, h("h6", {}, h("i", { class: "livedot" }), "Right now, as measured"), h("div", { class: "pk-grid" }, ...live.map(item))));
    const known = new Set();
    for (const g of GROUPS) {
      const maps = g.maps.flatMap((k) => kinOf(app, k).slice(0, familyOf(k) ? 1 : undefined));
      for (const k of g.maps) for (const m of familyOf(k)?.maps || [[k]]) known.add(m[0]);
      const show = maps.filter(hit);
      if (show.length) sections.push(h("section", { class: "pk-group" }, h("h6", {}, g.name), h("div", { class: "pk-grid" }, ...show.map(item))));
    }
    const rest = app.catalog.products.map((p) => p.id).filter((k) => !known.has(k) && hit(k));
    if (rest.length) sections.push(h("section", { class: "pk-group" }, h("h6", {}, "More"), h("div", { class: "pk-grid" }, ...rest.map(item))));
    if (!sections.length) sections.push(h("div", { class: "empty" }, "No map by that name. Try a plain word, like rain, fog or jet."));
    // the quick maps, in the order they stand along the top
    const row = h("div", { class: "pk-quick" }, ...quick.map((k) => h("span", { class: "qk", "data-key": k }, h("button", { class: "grip", "aria-label": `Move ${nameOf(app, k)}`, title: "Drag to put in order", html: icon("grip", 14) }), nameOf(app, k), h("button", { class: "rm", "aria-label": `Take ${nameOf(app, k)} off`, html: icon("x", 12), onclick: () => this.pin(k) }))));
    sortable(row, { handle: ".grip", onOrder: (keys) => { app.savePref("quickMaps", keys); app.renderChips(); } });
    const focus = document.activeElement === this.filter;
    this.body.replaceChildren(h("div", { class: "pk-find" }, h("span", { html: icon("search", 16) }), this.filter), ...sections,
      q ? "" : h("section", { class: "pk-group" }, h("h6", {}, "Your quick maps"), h("p", { class: "note" }, "These stand along the top of the map. Star any map to add it, drag to put them in order."), row));
    if (focus) this.filter.focus();
  }

  pin(key) {
    const app = this.app, quick = quickMaps(app);
    app.savePref("quickMaps", quick.includes(key) ? quick.filter((k) => k !== key) : [...quick, key]);
    app.renderChips();
    const top = this.body.scrollTop;
    this.renderMaps();
    this.body.scrollTop = top;
  }

  // ---------------------------------------------------------------- where the forecast comes from
  renderSource() {
    const app = this.app, s = app.state.source, model = s?.type === "model", cur = app.forecastModel();
    const key = model ? s.product : app.prefs.lastProduct || "t2m";
    const p = app.catalog.products.find((x) => x.id === key);
    const row = (id) => {
      const m = app.model(id), [name, words] = MODEL_WORDS[id] || [m?.short || id, m?.desc || ""];
      const runs = id === "best" ? [] : app.runs[id] || [], ok = id === "best" || (runs.length && p?.models.includes(id));
      const on = cur === id;
      const el = h("div", { class: `src${on ? " sel" : ""}${ok ? "" : " off"}` },
        h("button", { class: "go", role: "radio", "aria-checked": String(on), disabled: !ok, onclick: () => { app.setForecastModel(id); this.render(); } },
          h("i", { class: "rad" }), h("span", { class: "tx" }, h("b", {}, name, id === "best" ? h("em", {}, "Recommended") : null), h("small", {}, ok ? words : runs.length ? `Doesn't have ${nameOf(app, key)}.` : "Nothing in from this one yet."))));
      if (on && runs.length) {
        el.append(h("div", { class: "runs" }, h("small", {}, "Started at"), ...runs.slice(0, 6).map((r, i) =>
          h("button", { class: `chip${model && s.run === r.run ? " sel" : ""}`, title: `${r.steps.length} hours ready${r.complete ? "" : ", more on the way"}`, "aria-pressed": String(model && s.run === r.run),
            onclick: () => { app.setSource({ type: "model", model: id, run: r.run, product: key, pinned: i > 0 }).then(() => this.render()); } },
          runLabel(r.run).split(" ")[0], h("span", {}, i === 0 ? "newest" : ago(runDate(r.run).getTime()).replace(" ago", ""))))));
      }
      return el;
    };
    this.body.replaceChildren(h("p", { class: "lead" }, "A forecast is a computer's simulation of the air. There are several, and each is good at something else. If you don't want to think about it, leave this on Best."),
      h("div", { class: "srcs", role: "radiogroup", "aria-label": "Forecast source" }, ...["best", ...app.catalog.models.map((m) => m.id)].map(row)),
      h("button", { class: "btn sm", onclick: () => { this.toggle(false); app.learn.open("models"); } }, h("span", { html: icon("book", 15) }), "How forecasts are made"));
  }

  swipe() {
    // drag the sheet's header down to dismiss it on phones
    let y0 = null, dy = 0;
    const move = (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); this.el.style.transform = `translateY(${dy}px)`; };
    const end = () => {
      if (y0 == null) return;
      y0 = null;
      this.el.style.transition = ""; this.el.style.transform = "";
      if (dy > 90) this.toggle(false);
    };
    this.head.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" || e.target.closest("button") || !this.app.mobile()) return;
      y0 = e.clientY; dy = 0; this.el.style.transition = "none";
    });
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
}
