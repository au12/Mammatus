// Layer pill + picker. One panel in two shapes: a popover under the pill on wide screens (sources on the
// left, layers on the right) and a bottom sheet on phones (sources on top, layers scrolling under them).
import { h, $, onOutside, esc } from "../util.js";
import { icon } from "./icons.js";
import { cssGradient } from "../colormaps.js";
import { runLabel, ago, runDate } from "../time.js";

// category -> its label on the jump bar
const CATS = [["Surface", "Surface"], ["Precipitation", "Precip"], ["Winter", "Winter"], ["Severe", "Severe"], ["Upper air", "Upper air"]];
const LIVE = { id: "obs", short: "Live", color: "#5fd3e8", desc: "Radar and satellite, as they are now" };
const SAT_BG = {
  globalvis: "#1b2333,#9aa7bd,#f2f4f8",
  globalwv: "#3a2a12,#7d6a4a,#c9d6e8,#2f6bd6",
  globalir: "#0b0d14,#566176,#e9edf6",
};
const satBg = (id) => `linear-gradient(135deg,${SAT_BG[id] || SAT_BG.globalir})`;
// a layer's colors as a square swatch (the same one the pill shows)
const swatch = (cm) => {
  const g = cssGradient(cm);
  return Array.isArray(g) ? `linear-gradient(135deg, ${g.join(", ")})` : g.replace("90deg", "135deg");
};

export class Picker {
  constructor(app, pill) {
    this.app = app;
    this.pill = pill;
    this.scrim = h("div", { class: "scrim" });
    this.head = h("div", { class: "pk-head" }, h("i", { class: "grab" }), h("b", {}, "Layers"),
      h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => this.toggle(false) }));
    this.src = h("div", { class: "pk-src" });
    this.body = h("div", { class: "pk-body" });
    this.scroll = h("div", { class: "pk-scroll" }, this.src, this.body);
    this.el = h("div", { class: "popover picker glass-strong", role: "dialog", "aria-label": "Choose a layer" }, this.head, this.scroll);
    document.getElementById("ui").append(this.scrim, this.el);
    pill.addEventListener("click", () => this.toggle());
    this.browse = null; // model id being browsed ('obs' for observations)
    // the jump bar follows whichever group is at the top (the sheet scrolls as a whole, the popover's right side on its own)
    let raf = 0;
    const spy = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; this.spy(); }); };
    this.scroll.addEventListener("scroll", spy, { passive: true });
    this.body.addEventListener("scroll", spy, { passive: true });
    // (scrolling by hand takes over from a jump)
    for (const ev of ["wheel", "touchmove", "keydown"]) this.el.addEventListener(ev, () => { this.jumped = null; }, { passive: true });
    this.swipe();
  }

  isOpen() { return this.el.classList.contains("open"); }

  toggle(force) {
    const open = force ?? !this.isOpen();
    if (open === this.isOpen()) return;
    this.el.classList.toggle("open", open);
    this.scrim.classList.toggle("on", open);
    document.body.classList.toggle("picker-open", open);
    this.pill.setAttribute("aria-expanded", String(open));
    if (open) {
      const s = this.app.state.source;
      this.browse = s?.type === "model" ? s.model : "obs";
      this.jumped = null;
      this.render();
      this.scroller().scrollTop = 0;
      this.reveal();
      this.off = onOutside(this.el, () => this.toggle(false), [this.pill]);
    } else this.off?.();
  }

  scroller() { return this.app.mobile() ? this.scroll : this.body; }

  updatePill() {
    const app = this.app, s = app.state.source;
    const sw = $(".swatch", this.pill), b = $(".t b", this.pill), sub = $(".t span", this.pill);
    if (!s) return;
    if (s.type === "model") {
      const p = app.catalog.products.find((x) => x.id === s.product);
      const m = app.model(s.model);
      if (!p || !m) { b.textContent = p?.name || "Layer"; sub.textContent = m?.short || ""; return; }
      sw.style.background = swatch(app.catalog.colormaps[p.cmap]);
      b.textContent = p.name;
      const [cyc, ...day] = runLabel(s.run).split(" ");
      sub.innerHTML = `<span style="color:${m.color}">●</span> ${esc(m.short)} · ${esc(cyc)}<span class="pd"> ${esc(day.join(" "))}</span>`;
    } else if (s.type === "radar") {
      sw.style.background = swatch(app.catalog.colormaps.mrms);
      b.textContent = "Radar";
      // (.pd: the part a phone's narrow pill leaves out)
      sub.innerHTML = 'MRMS<span class="pd"> composite reflectivity</span> · live';
    } else {
      const sp = app.catalog.satellite.find((x) => x.id === s.product);
      sw.style.background = satBg(s.product);
      b.textContent = sp?.name || "Satellite";
      sub.innerHTML = 'Global<span class="pd"> geostationary</span> mosaic · live';
    }
  }

  render() {
    const app = this.app, s = app.state.source;
    const top = this.scroller().scrollTop;
    const wasObs = this.body.dataset.browse === "obs";
    this.renderSources(s);
    this.renderLayers(s);
    // the same list in the same place when only the model changed
    this.scroller().scrollTop = wasObs === (this.browse === "obs") ? top : 0;
    this.spy();
  }

  // ---------------------------------------------------------------- sources: models, their runs, live observations
  renderSources(s) {
    const app = this.app;
    const sources = [...app.catalog.models, LIVE];
    const n = sources.length;
    const grid = h("div", { class: "pk-models", style: `--pk-cols:${n <= 3 ? n : n === 4 ? 2 : n <= 6 ? 3 : 4}` });
    for (const m of sources) {
      const live = m.id === "obs";
      const latest = live ? null : (app.runs[m.id] || [])[0];
      grid.append(h("button", { class: `pk-model${this.browse === m.id ? " sel" : ""}${live || latest ? "" : " dis"}`,
        title: m.desc, "aria-pressed": String(this.browse === m.id), disabled: !live && !latest, onclick: () => this.pickSource(m.id) },
      h("i", { class: "dot", style: { background: m.color, boxShadow: `0 0 10px ${m.color}66` } }),
      h("span", { class: "nm" }, h("b", {}, m.short), h("small", {}, live ? "Radar and satellite" : m.desc.split(" · ").slice(1).join(" · ") || m.desc)),
      h("span", { class: "age" }, live ? "now" : latest ? `${latest.run.slice(8, 10)}z` : "—")));
    }
    const kids = [h("h6", {}, "Source"), grid];
    const m = this.browse === "obs" ? LIVE : app.model(this.browse);
    if (m) kids.push(h("p", { class: "pk-info" }, m.desc));
    const runs = this.browse === "obs" ? [] : app.runs[this.browse] || [];
    if (runs.length) {
      const chips = h("div", { class: "pk-runs" });
      runs.slice(0, 6).forEach((r, i) => {
        const sel = s?.type === "model" && s.model === this.browse && s.run === r.run;
        chips.append(h("button", { class: `chip pk-run${sel ? " sel" : ""}`, title: `${r.steps.length} hours available${r.complete ? "" : " (still arriving)"}`,
          "aria-pressed": String(sel), onclick: () => this.choose({ type: "model", model: this.browse, run: r.run, pinned: i > 0 }, { stay: !app.mobile() }) },
        i === 0 && !r.complete ? h("i", { class: "new" }) : null, h("b", {}, runLabel(r.run).split(" ")[0]),
        h("span", {}, i === 0 ? "latest" : ago(runDate(r.run).getTime()).replace(" ago", ""))));
      });
      kids.push(h("h6", {}, "Run"), chips);
    }
    this.src.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- layers of the source being browsed
  renderLayers(s) {
    const app = this.app;
    this.body.dataset.browse = this.browse === "obs" ? "obs" : "model";
    const item = ({ sel, alt, name, sub, bg, title, onclick, disabled }) => h("button", { class: `pk-item${sel ? " sel" : ""}${alt ? " alt" : ""}`, title, disabled, "aria-pressed": String(!!sel), onclick },
      h("i", { class: "sw", style: { background: bg } }),
      h("span", { class: "tx" }, h("b", {}, name), sub ? h("small", {}, sub) : null),
      sel ? h("span", { class: "ck", html: icon("check", 16) }) : null);
    if (this.browse === "obs") {
      const grid = h("div", { class: "pk-grid one" });
      grid.append(item({ sel: s?.type === "radar", name: "Radar", sub: "MRMS composite reflectivity, the last 2 hours", bg: swatch(app.catalog.colormaps.mrms), onclick: () => this.choose({ type: "radar" }) }));
      for (const sp of app.catalog.satellite) {
        grid.append(item({ sel: s?.type === "sat" && s.product === sp.id, name: sp.name, sub: sp.desc, bg: satBg(sp.id), onclick: () => this.choose({ type: "sat", product: sp.id }) }));
      }
      this.cats = null;
      this.body.replaceChildren(h("section", { class: "pk-group" }, h("h6", {}, "Live observations"), grid),
        h("p", { class: "note", style: { margin: "10px 4px 0" } }, "Satellite imagery courtesy of SSEC, University of Wisconsin–Madison. Radar from NOAA MRMS."));
      return;
    }
    const mid = this.browse;
    const bar = h("div", { class: "pk-cats" });
    const groups = [];
    for (const [cat, short] of CATS) {
      const items = app.catalog.products.filter((p) => p.category === cat);
      if (!items.length) continue;
      const grid = h("div", { class: "pk-grid" });
      for (const p of items) {
        const ok = p.models.includes(mid);
        // a layer this model doesn't have still leads somewhere: to the first model that does
        const other = ok ? null : p.models.find((id) => app.runs[id]?.length);
        const names = p.models.map((id) => app.model(id)?.short).filter(Boolean);
        grid.append(item({
          sel: s?.type === "model" && s.model === mid && s.product === p.id, alt: !ok, name: p.name,
          sub: ok ? null : names.length ? `${names.join(", ")} only` : "Not available",
          bg: swatch(app.catalog.colormaps[p.cmap]), title: p.desc, disabled: !ok && !other,
          onclick: () => this.choose({ type: "model", model: ok ? mid : other, product: p.id }),
        }));
      }
      const group = h("section", { class: "pk-group" }, h("h6", {}, cat), grid);
      const tab = h("button", { class: "pk-cat", onclick: () => this.jump(group) }, short);
      bar.append(tab);
      groups.push({ group, tab });
    }
    this.cats = { bar, groups };
    this.body.replaceChildren(bar, ...groups.map((g) => g.group));
  }

  // which group is at the top of the list
  spy() {
    if (!this.cats || !this.isOpen()) return;
    const { bar, groups } = this.cats;
    const line = bar.getBoundingClientRect().bottom + 24;
    let on = groups[0];
    for (const g of groups) if (g.group.getBoundingClientRect().top <= line) on = g;
    // (scrolled to the very end, the last group may never reach the top)
    const sc = this.scroller();
    if (sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) on = groups[groups.length - 1];
    // a group just jumped to stays marked, even where the list is too short to bring it to the top
    on = groups.find((g) => g.group === this.jumped) || on;
    for (const g of groups) g.tab.classList.toggle("on", g === on);
  }

  jump(group) {
    const sc = this.scroller(), { bar, groups } = this.cats;
    // to where the group meets the bar once the bar is stuck to the top (on a phone it starts lower, under the sources)
    const y = sc.scrollTop + group.getBoundingClientRect().top - sc.getBoundingClientRect().top - bar.offsetHeight - 6;
    this.jumped = group;
    sc.scrollTo({ top: group === groups[0].group ? 0 : Math.max(0, y), behavior: "smooth" });
    this.spy();
  }

  // The popover opens with the layer on show in view. (The sheet always opens at its top: scrolling it
  // would take the sources out of sight.)
  reveal() {
    const cur = $(".pk-item.sel", this.body);
    if (!cur || !this.cats || this.app.mobile()) return;
    const sc = this.scroller();
    const r = cur.getBoundingClientRect(), box = sc.getBoundingClientRect();
    if (r.bottom > box.bottom - 12) sc.scrollTop += r.top - box.top - box.height * 0.45;
    this.spy();
  }

  // A source tab. A model shows the layer already on the map straight away when it has it; otherwise
  // (and for live observations) it only lists what there is to choose.
  pickSource(id) {
    const app = this.app, s = app.state.source;
    this.browse = id;
    if (id !== "obs" && !(s?.type === "model" && s.model === id)) {
      const cur = s?.type === "model" ? s.product : app.prefs.lastProduct;
      const p = app.catalog.products.find((x) => x.id === cur);
      if (p?.models.includes(id) && app.runs[id]?.length) { this.choose({ type: "model", model: id }, { stay: true }); return; }
    }
    this.render();
  }

  choose(next, { stay = false } = {}) {
    const app = this.app, s = app.state.source;
    if (next.type === "model") {
      const model = next.model;
      const runs = app.runs[model] || [];
      let product = next.product || (s?.type === "model" ? s.product : app.prefs.lastProduct) || "t2m";
      const prod = app.catalog.products.find((p) => p.id === product);
      if (!prod || !prod.models.includes(model)) product = "t2m";
      const run = next.run || (s?.type === "model" && s.model === model && s.pinned ? s.run : runs[0]?.run);
      if (!run) return;
      this.browse = model;
      app.setSource({ type: "model", model, run, product, pinned: !!next.pinned || (next.run == null && s?.pinned && s.model === model) });
    } else app.setSource(next);
    if (stay) this.render(); else this.toggle(false);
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
