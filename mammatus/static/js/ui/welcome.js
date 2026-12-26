// The first minute, and what is new. Somebody new is asked one thing, where they are, and taken to their own sky; six
// quiet seconds later one line offers to show the rest. People who know the app hear once what changed. The showing
// itself (demo.js) does things instead of pointing at them.
import { h } from "../util.js";
import { icon } from "./icons.js";
import { units, setUnits } from "../units.js";
import { logoSVG } from "./logo.js";

export const NEWS = "2.0";          // what is new, shown once to people who already know the app

// the units people are used to where this browser says they are
const METRIC = { temp: "C", precip: "mm", snow: "cm", wind: "kmh", pressure: "mb", dist: "km", height: "m" };
const LOCAL = { US: {}, LR: {}, GB: { ...METRIC, wind: "mph", dist: "mi", height: "ft" } };
function guess() {
  let region = "";
  try { region = new Intl.Locale(navigator.language).region || ""; } catch { /* old browser */ }
  return region in LOCAL ? LOCAL[region] : region ? METRIC : {};
}
const words = () => { const U = units(); return `${U.temp === "C" ? "Celsius" : "Fahrenheit"}, ${U.precip === "mm" ? "millimeters" : "inches"}, ${{ mph: "miles", kmh: "kilometers", kt: "knots", ms: "meters" }[U.wind]}${U.wind === "kt" || U.wind === "ms" ? "" : " an hour"}`; };

export function welcome(app) {
  const old = !!(app.points.length || app.prefs.lastSource && app.prefs.seen);
  const body = h("div", { class: "wl-b" }), el = h("div", { class: "welcome", role: "dialog", "aria-modal": "true", "aria-label": old ? "What is new" : "Welcome" }, h("div", { class: "wl panel" }, body));
  const done = () => { app.savePref("seen", NEWS); el.classList.remove("open"); setTimeout(() => el.remove(), 300); document.removeEventListener("keydown", key, true); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(); } };
  const big = (label, ic, fn, main) => h("button", { class: `btn${main ? " primary" : ""}`, onclick: fn }, h("span", { html: icon(ic, 18) }), label);
  if (old) {
    body.append(h("div", { class: "wl-p", html: '<img src="/img/clouds/Cb.webp" alt="" width="1120" height="630">' }), h("h1", {}, "The sky, redrawn"),
      h("p", {}, "Clouds shaped and lit like the real ones, a telescope for the night, and a button that takes you to somebody else's sky, as it is right now."),
      h("p", { class: "note" }, `Mammatus ${app.catalog.version} · `, h("a", { href: `https://github.com/au12/Mammatus/releases/tag/v${app.catalog.version}`, target: "_blank", rel: "noopener" }, "everything that changed")),
      h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => { done(); app.startTour(); } }, "Show me"), h("button", { class: "btn", onclick: done }, "Later")));
  } else {
    if (!app.prefs.units) { const u = guess(); if (Object.keys(u).length) { const n = { ...units(), ...u }; setUnits(n); app.savePref("units", n); app.onUnitsChanged(); } }
    // straight into their own sky; and when they have had a look around, one line
    const home = (p) => { app.openSky(p); offer(app); };
    const U = h("span", {}, words()), change = h("div", { class: "wl-u", hidden: true });
    const set = (o) => { const n = { ...units(), ...o }; setUnits(n); app.savePref("units", n); app.onUnitsChanged(); U.textContent = words(); draw(); };
    const seg = (cur, opts) => h("div", { class: "seg" }, ...opts.map(([v, l, o]) => h("button", { class: cur === v ? "sel" : "", "aria-pressed": String(cur === v), onclick: () => set(o) }, l)));
    const draw = () => { const u = units(); change.replaceChildren(h("span", {}, "Temperature"), seg(u.temp, [["F", "°F", { temp: "F" }], ["C", "°C", { temp: "C" }]]), h("span", {}, "Rain and snow"), seg(u.precip, [["in", "inches", { precip: "in", snow: "in" }], ["mm", "mm, cm", { precip: "mm", snow: "cm" }]]), h("span", {}, "Wind"), seg(u.wind, [["mph", "mph", { wind: "mph" }], ["kmh", "km/h", { wind: "kmh" }], ["kt", "knots", { wind: "kt" }]]), h("span", {}, "Distance"), seg(u.dist, [["mi", "miles", { dist: "mi", height: "ft" }], ["km", "km", { dist: "km", height: "m" }]])); };
    draw();
    body.append(h("div", { class: "wl-p", html: '<img src="/img/clouds/mammatus.webp" alt="" width="1120" height="630">' }), h("div", { class: "wl-l", html: logoSVG({ size: 54, loop: true, cls: "mm-brief" }) }), h("h1", {}, "Where are you?"),
      h("p", {}, "Your place gets its own forecast and its own sky. It is kept on this server and nowhere else."),
      h("div", { class: "row col" }, big("Use my location", "locate", () => { done(); app.locate({ save: true, then: (p) => home(p || app.points[0]) }); }, true),
        big("Search", "search", () => { done(); app.choosePlace(home); }),
        app.skies.on ? big("Surprise me", "die", () => { done(); app.surprise(); offer(app); }) : null),
      h("p", { class: "note wl-units" }, U, " · ", h("button", { class: "link", onclick: () => { change.hidden = !change.hidden; } }, "Change")), change,
      h("button", { class: "link wl-later", onclick: done }, "Just show me the map"));
  }
  document.addEventListener("keydown", key, true);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("open"));
}

// one quiet line over the dock, when nothing has been touched for six seconds
function offer(app) {
  let t = 0, n = 0;
  const touch = () => { n = 0; }, stop = () => { clearInterval(t); for (const e of ["pointerdown", "wheel", "keydown"]) removeEventListener(e, touch, true); };
  for (const e of ["pointerdown", "wheel", "keydown"]) addEventListener(e, touch, true);
  t = setInterval(() => {
    const s = app.sky;
    if (!s?.isOpen || s.trip?.on || s.arrival || s.card || document.hidden) { n = 0; if (++offer.waited > 240) stop(); return; }
    if (++n < 6) return;
    stop();
    s.say("Want to see what it can do? One minute.", 16000, [{ label: "Show me", fn: () => app.startTour() }, { label: "No, thanks", fn: () => {} }]);
  }, 1000);
}
offer.waited = 0;
