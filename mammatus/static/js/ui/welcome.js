// The first minute: a short welcome that finds your place and your units, and a tour that points at the real
// buttons one at a time. Both can be skipped, and the tour can be had again from Learn or Settings.
import { h, isMobile, reducedMotion } from "../util.js";
import { icon } from "./icons.js";
import { units, setUnits } from "../units.js";
import { sceneArt, wxArt } from "../art.js";
import { logoSVG } from "./logo.js";

export const NEWS = "1.7";          // what is new, shown once to people who already know the app

export function welcome(app) {
  const old = !!(app.points.length || app.prefs.lastSource), done = () => { app.savePref("seen", NEWS); el.classList.remove("open"); setTimeout(() => el.remove(), 300); document.removeEventListener("keydown", key, true); };
  const body = h("div", { class: "wl-b" }), dots = h("div", { class: "wl-d", "aria-hidden": "true" });
  const el = h("div", { class: "welcome", role: "dialog", "aria-modal": "true", "aria-label": "Welcome" }, h("div", { class: "wl panel" }, body, dots));
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(); } };
  let at = 0;
  const go = (n) => { at = n; draw(); };
  const steps = [
    () => [h("div", { class: "wl-p", html: sceneArt("clouds") }), h("div", { class: "wl-l", html: logoSVG({ size: 54, loop: true, cls: "mm-brief" }) }), h("h1", {}, old ? "Mammatus has a new look" : "Welcome to Mammatus"),
      h("p", {}, old ? "Plain words everywhere, a forecast you can read at a glance, lessons with moving pictures, and a Sky view you can fly through. Everything you used is still here." : "The weather from every side: on a living map, as a forecast in plain words, and as a sky you can stand under."),
      h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => (old ? (done(), app.startTour()) : go(1)) }, old ? "Show me around" : "Start"), h("button", { class: "btn", onclick: done }, old ? "I'll look myself" : "Skip"))],
    () => {
      const U = units(), set = (o) => { const n = { ...units(), ...o }; setUnits(n); app.savePref("units", n); app.onUnitsChanged(); draw(); };
      const seg = (cur, opts) => h("div", { class: "seg" }, ...opts.map(([v, l, o]) => h("button", { class: cur === v ? "sel" : "", "aria-pressed": String(cur === v), onclick: () => set(o) }, l)));
      return [h("h1", {}, "How do you like your numbers?"), h("p", {}, "You can change these any time in Settings."),
        h("div", { class: "wl-u" }, h("span", {}, "Temperature"), seg(U.temp, [["F", "°F", { temp: "F" }], ["C", "°C", { temp: "C" }]]), h("span", {}, "Rain and snow"), seg(U.precip, [["in", "inches", { precip: "in", snow: "in" }], ["mm", "mm, cm", { precip: "mm", snow: "cm" }]]),
          h("span", {}, "Wind"), seg(U.wind, [["mph", "mph", { wind: "mph" }], ["kmh", "km/h", { wind: "kmh" }], ["kt", "knots", { wind: "kt" }]]), h("span", {}, "Distance, height"), seg(U.dist, [["mi", "miles, feet", { dist: "mi", height: "ft" }], ["km", "km, meters", { dist: "km", height: "m" }]])),
        h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => go(2) }, "Next"))];
    },
    () => [h("div", { class: "wl-p small live" }, h("span", { html: wxArt(1, false, 84) }), h("span", { html: wxArt(61, false, 84) }), h("span", { html: wxArt(73, false, 84) })), h("h1", {}, "Where are you?"), h("p", {}, "Your place gets its own forecast and its own sky. It is saved on this server only."),
      h("div", { class: "row col" }, h("button", { class: "btn primary", onclick: () => { done(); app.locate({ save: true, then: () => app.startTour() }); } }, h("span", { html: icon("locate", 17) }), "Use my location"),
        h("button", { class: "btn", onclick: () => { done(); app.search.open({ then: (p) => { app.goPlace(p, { save: true }); app.startTour(); } }); } }, h("span", { html: icon("search", 17) }), "Search for it"),
        h("button", { class: "link", onclick: () => { done(); app.startTour(); } }, "Later"))],
  ];
  const draw = () => { body.replaceChildren(...steps[at]()); dots.replaceChildren(...(old ? [] : steps.map((_, i) => h("i", { class: i === at ? "on" : "" })))); };
  draw();
  document.addEventListener("keydown", key, true);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("open"));
}

// Each stop: what it points at, and what to say. A stop whose target isn't on screen is passed over.
const STOPS = [
  [".chips", "Pick a map", "Rain, temperature, wind and more, one tap each. All maps has the rest, with an explanation for every one."],
  [".legend .ask", "Not sure what you're looking at?", "Every map tells you how to read it, in a few plain sentences."],
  [".timeline", "Travel in time", "Drag along here, or press play, to see the hours and days ahead."],
  ["#globe", "Tap anywhere", "You get the weather there, its forecast, and the way to its sky.", "center"],
  ['.rail [data-id="forecast"]', "Your forecast", "Now, hour by hour and the week, with how sure it is."],
  ['.rail [data-id="sky"]', "Look up", "Stand under the forecast's own clouds. Drag to look round, fly through them, jump to tonight's sunset, tap anything to learn what it is."],
  ['.rail [data-id="learn"]', "Curious?", "Short lessons with moving pictures, a cloud atlas, and a game."],
];
export function tour(app) {
  app.go("map");
  app.card?.close();
  const ring = h("div", { class: "tour-ring" }), bub = h("div", { class: "tour-b panel", role: "dialog", "aria-live": "polite" }), el = h("div", { class: "tour" }, ring, bub);
  let at = -1;
  const stops = STOPS.filter(([sel]) => { const t = document.querySelector(sel); return t && t.getClientRects().length; });
  const end = () => { el.remove(); window.removeEventListener("resize", place); document.removeEventListener("keydown", key, true); app.savePref("seen", NEWS); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); end(); } else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(1); } else if (e.key === "ArrowLeft") { e.stopPropagation(); go(-1); } };
  const place = () => {
    const [sel, , , how] = stops[at], r = document.querySelector(sel)?.getBoundingClientRect();
    if (!r) return;
    const b = how === "center" ? { left: innerWidth / 2 - 46, top: innerHeight / 2 - 90, width: 92, height: 92 } : (() => {   // round the thing, but never off the screen
      const x0 = Math.max(3, r.left - 6), y0 = Math.max(3, r.top - 6);
      return { left: x0, top: y0, width: Math.min(innerWidth - 3, r.right + 6) - x0, height: Math.min(innerHeight - 3, r.bottom + 6) - y0 };
    })();
    Object.assign(ring.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: how === "center" ? "50%" : "" });
    const w = Math.min(330, innerWidth - 24), below = b.top + b.height + 190 < innerHeight, right = !isMobile() && b.left < 90 && b.width < 120;
    bub.style.width = `${w}px`;
    const hh = bub.offsetHeight || 170;
    bub.style.left = `${right ? b.left + b.width + 14 : Math.max(12, Math.min(innerWidth - w - 12, b.left + b.width / 2 - w / 2))}px`;
    bub.style.top = `${Math.max(12, Math.min(innerHeight - hh - 12, right ? b.top + b.height / 2 - hh / 2 : below ? b.top + b.height + 12 : b.top - hh - 12))}px`;
  };
  const go = (d) => {
    at += d;
    if (at < 0) at = 0;
    if (at >= stops.length) { end(); return; }
    const [, title, text] = stops[at];
    bub.replaceChildren(h("b", {}, title), h("p", {}, text), h("div", { class: "row" }, h("small", { class: "num" }, `${at + 1} of ${stops.length}`), h("button", { class: "link", onclick: end }, "Stop"), h("button", { class: "btn sm primary", onclick: () => go(1) }, at === stops.length - 1 ? "Done" : "Next")));
    place();
    if (!reducedMotion()) { bub.classList.remove("pop"); void bub.offsetWidth; bub.classList.add("pop"); }
    bub.querySelector(".primary").focus({ preventScroll: true });
  };
  document.body.append(el);
  window.addEventListener("resize", place);
  document.addEventListener("keydown", key, true);
  go(1);
}
