// The forecast for a place, the way you'd tell a friend: now, the next two days hour by hour, the week with how
// sure it is, and what the numbers mean. Worked out from every model at once (forecast.js); the models one by one
// are on the Charts page beside this.
import { h } from "../util.js";
import { icon } from "./icons.js";
import { fmt, toDisplay } from "../units.js";
import { clock, weekday, dayLabel, solarElevation, dayKey, zoneGap } from "../time.js";
import { nextRain, nowIndex, codeWords } from "../forecast.js";
import { inWords, sky as skyWord } from "../know.js";
import { wxArt } from "../art.js";
import * as A from "../sky/astro.js";

const K = (c) => (c == null ? null : c + 273.15);
const deg = (c) => (c == null ? "—" : fmt("temp", K(c)));
// a colour for a temperature: the same feel as the map's, calmer
const STOPS = [[-20, "#b79be8"], [0, "#6fa3ee"], [10, "#5cc3c9"], [18, "#8ecb6c"], [25, "#f1c453"], [32, "#f0884a"], [40, "#de4d4d"]];
const tint = (c) => { let i = 0; while (i < STOPS.length - 2 && c > STOPS[i + 1][0]) i++; const [a, x] = STOPS[i], [b, y] = STOPS[i + 1]; return `color-mix(in srgb, ${y} ${Math.round(Math.max(0, Math.min(1, (c - a) / (b - a))) * 100)}%, ${x})`; };
const SURE = { 3: ["Very sure", "All the models tell the same story."], 2: ["Fairly sure", "The models agree on the main points."], 1: ["Still open", "The models disagree. Look again tomorrow."] };

export class Overview {
  constructor(app, box) { this.app = app; this.box = box; this.openDay = null; }
  destroy() { this.dead = true; }

  set(f, p, alerts = null) {
    this.f = f; this.p = p;
    this.box.replaceChildren(this.hero(), this.alertsEl = h("div", { class: "ov-alerts" }), this.hours(), this.week(), this.tiles(),
      h("p", { class: "note" }, `A blend of ${f.ids.length} forecast models from Open-Meteo: the middle value of those that reach each hour. `, h("button", { class: "link", onclick: () => this.app.learn.open("models") }, "How forecasts are made")));
    alerts?.then((list) => {
      if (this.dead || !list?.length) return;
      this.alertsEl.replaceChildren(...list.slice(0, 4).map((a) => h("button", { class: "alertchip", onclick: () => this.app.drawer.show("alerts") }, h("i", { style: { background: a.color } }), h("span", {}, a.event), h("span", { class: "chev", html: icon("right", 14) }))));
    }, () => {});
  }

  hero() {
    const { f, p } = this, H = f.hourly, i = nowIndex(H), night = solarElevation(new Date(), p.lat, p.lon) < -1, d = f.days[0], n = nextRain(f);
    const feels = H.feels[i] != null && Math.abs(H.feels[i] - H.temp[i]) >= 1.7 ? `Feels like ${deg(H.feels[i])}` : null;
    return h("section", { class: `ov-now live ${night ? "night" : H.code[i] >= 3 ? "dull" : "day"}` },
      h("span", { class: "ic", html: wxArt(H.code[i], night, 92) }),
      h("div", { class: "tx" }, h("b", { class: "num" }, deg(H.temp[i])), h("span", {}, codeWords(H.code[i], night)), h("small", { class: "num" }, [feels, d ? `High ${deg(d.hi)}, low ${deg(d.lo)}` : null].filter(Boolean).join(" · "))),
      h("p", { class: "nx" }, h("span", { html: icon(n.dry ? "sun" : "drop", 17) }), n.text, zoneGap(new Date(), f.tz) ? h("span", { class: "there num" }, `${clock(new Date(), f.tz)} there`) : null),
      h("button", { class: "btn sky", title: "Stand here and look up", onclick: () => this.app.openSky(p), onpointerenter: () => this.app.sky?.prewarm(p) }, h("span", { html: icon("sky", 17) }), "See this sky"));
  }

  // the next 48 hours: a line for the temperature, the chance of rain under it
  hours() {
    const { f, p } = this, H = f.hourly, i0 = nowIndex(H), n = Math.min(48, H.time.length - i0), W = 56;
    const idx = Array.from({ length: n }, (_, k) => i0 + k), T = idx.map((i) => H.temp[i] ?? 0);
    const lo = Math.min(...T), hi = Math.max(...T), y = (t) => 34 - (hi > lo ? (t - lo) / (hi - lo) : 0.5) * 26;
    const pts = T.map((t, k) => [k * W + W / 2, y(t)]);
    let path = `M${pts[0][0]} ${pts[0][1].toFixed(1)}`;
    for (let k = 1; k < n; k++) { const [x0, y0] = pts[k - 1], [x1, y1] = pts[k], m = (x0 + x1) / 2; path += `C${m} ${y0.toFixed(1)} ${m} ${y1.toFixed(1)} ${x1} ${y1.toFixed(1)}`; }
    let prev = dayKey(new Date(H.time[i0] * 1000), f.tz);
    const cols = idx.map((i, k) => {
      const d = new Date(H.time[i] * 1000), night = solarElevation(d, p.lat, p.lon) < -1, ch = H.chance[i] || 0, mm = H.rain[i] || 0, key = dayKey(d, f.tz), nd = key !== prev;
      prev = key;
      return h("button", { class: `hr${nd ? " nd" : ""}`, title: `${codeWords(H.code[i], night)}, wind ${fmt("wind", H.wind[i])}. Tap to stand under it.`, onclick: () => this.app.openSky(p, { at: k ? H.time[i] : null }) },
        h("small", { class: "num" }, k === 0 ? "Now" : nd ? weekday(d, f.tz) : clock(d, f.tz).replace(":00", "").toLowerCase()), h("span", { class: "ic", html: wxArt(H.code[i], night, 28) }),
        h("b", { class: "num", style: { top: `${y(T[k])}px` } }, `${Math.round(toDisplay("temp", K(T[k])))}°`),
        h("span", { class: `ch num${ch >= 20 ? " on" : ""}` }, h("i", { style: { height: `${Math.max(2, Math.min(26, 4 + 14 * Math.log10(1 + mm * 4)))}px`, opacity: ch >= 20 ? 1 : 0.25 } }), ch >= 20 ? `${Math.round(ch / 5) * 5}%` : ""));
    });
    const strip = h("div", { class: "ov-hours", tabindex: "0", "aria-label": "Hour by hour" }, h("div", { class: "in", style: { width: `${n * W}px` } }, h("div", { class: "ln", html: `<svg width="${n * W}" height="44"><path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round"/></svg>` }), ...cols));
    return h("section", { class: "ov-sec" }, h("h4", {}, "Next two days", h("small", { class: "hint" }, "Tap an hour to stand under its sky")), strip);
  }

  week() {
    const { f } = this, D = f.days, lo = Math.min(...D.map((d) => d.lo)), hi = Math.max(...D.map((d) => d.hi));
    const list = h("div", { class: "ov-days" });
    D.forEach((d, k) => {
      const pos = (t) => (hi > lo ? (t - lo) / (hi - lo) * 100 : 0), open = this.openDay === d.key, date = new Date(d.t * 1000);
      list.append(h("button", { class: `dayrow${open ? " open" : ""}`, "aria-expanded": String(open), onclick: () => { this.openDay = open ? null : d.key; const old = list.parentNode; old.replaceWith(this.week()); } },
        h("b", {}, k === 0 ? "Today" : weekday(date, f.tz)), h("span", { class: "ic", html: wxArt(d.code, false, 30) }),
        h("span", { class: `ch num${d.chance >= 20 ? " on" : ""}` }, d.chance >= 15 ? `${d.chance}%` : ""),
        h("span", { class: "lo num" }, `${Math.round(toDisplay("temp", K(d.lo)))}°`),
        h("span", { class: "rg" }, h("i", { style: { left: `${pos(d.lo)}%`, right: `${100 - pos(d.hi)}%`, background: `linear-gradient(90deg, ${tint(d.lo)}, ${tint(d.hi)})` } })),
        h("span", { class: "hi num" }, `${Math.round(toDisplay("temp", K(d.hi)))}°`),
        d.sure ? h("span", { class: `sure s${d.sure}`, title: `${SURE[d.sure][0]}: ${SURE[d.sure][1]}` }, h("i"), h("i"), h("i")) : h("span", { class: "sure" })));
      if (open) list.append(this.day(d, k));
    });
    return h("section", { class: "ov-sec" }, h("h4", {}, "The week", h("button", { class: "ask", onclick: () => this.app.learn.open("chance") }, h("span", { class: "sure s2" }, h("i"), h("i"), h("i")), "how sure it is")), list);
  }

  day(d, k) {
    const { p, f: { tz } } = this, date = new Date(d.t * 1000), noon = d.t, rise = A.sunCrossing(noon - 14 * 3600, p.lat, p.lon, -0.27, true), set = A.sunCrossing(noon - 4 * 3600, p.lat, p.lon, -0.27, false);
    const name = k === 0 ? "Today" : dayLabel(date, tz);
    const wet = d.snow > 0.5 ? `about ${fmt("snow", d.snow * 10)} of snow` : d.rain > 0.3 ? `about ${fmt("precip", d.rain)} of rain` : null;
    const s = `${name}: ${codeWords(d.code).toLowerCase()}, high ${deg(d.hi)}.${wet ? ` Expect ${wet}.` : d.chance >= 20 ? " A shower is possible." : " No rain expected."}${d.gust > 17 ? ` Gusts to ${fmt("wind", d.gust)}.` : ""}`;
    const facts = [["Wind", `up to ${fmt("wind", d.wind)}, gusts ${fmt("wind", d.gust)}`], rise && set ? ["Sun", `${clock(new Date(rise * 1000), tz)} to ${clock(new Date(set * 1000), tz)}`] : null];
    const sure = d.sure && SURE[d.sure];
    const span = d.highs && d.n > 1 ? (Math.round(toDisplay("temp", K(d.highs[1]))) - Math.round(toDisplay("temp", K(d.highs[0])))) : 0;
    return h("div", { class: "dayx" }, h("p", {}, s), h("dl", {}, ...facts.filter(Boolean).flatMap(([a, b]) => [h("dt", {}, a), h("dd", { class: "num" }, b)])),
      sure ? h("p", { class: "conf" }, h("span", { class: `sure s${d.sure}` }, h("i"), h("i"), h("i")), h("span", {}, h("b", {}, sure[0]), ` ${sure[1]} ${d.n} models put the high ${span <= 1 ? "at the same number" : `within ${span}° of each other`}.`)) : null,
      set && set > Date.now() / 1000 - 3600 && k < 9 ? h("button", { class: "btn sm", onclick: () => this.app.openSky(p, { at: set, moment: "set" }) }, h("span", { html: icon("sunset", 16) }), `Watch ${k === 0 ? "tonight's" : "this"} sunset`) : null);
  }

  tiles() {
    const { f, p } = this, H = f.hourly, i = nowIndex(H), app = this.app;
    const tile = (title, art, value, words) => h("div", { class: "tile" }, h("small", {}, title), h("div", { class: "a" }, art), h("b", { class: "num" }, value), h("span", {}, words));
    const out = [];
    if (H.wind[i] != null) out.push(tile("Wind", h("div", { class: "comp", html: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="none" stroke="var(--line-2)" stroke-width="2"/><path d="M24 1.5v5M24 41.5v5M1.5 24h5M41.5 24h5" stroke="var(--text-3)" stroke-width="2"/><g class="arrow" style="transform-origin:24px 24px;transform:rotate(${Math.round((H.dir[i] ?? 0) + 180)}deg)"><path d="M24 9l6 9h-4v20h-4V18h-4z" fill="var(--accent)"/></g></svg>` }), fmt("wind", H.wind[i]), `${inWords("wind", H.wind[i])}. From the ${longDir(H.dir[i])}${H.gust[i] > H.wind[i] * 1.4 && H.gust[i] > 8 ? `, gusts ${fmt("wind", H.gust[i])}` : ""}.`));
    if (H.dew[i] != null) out.push(tile("How the air feels", h("div", { class: "drop", html: `<svg viewBox="0 0 48 48"><defs><clipPath id="ovd"><path d="M24 4s13 14 13 24a13 13 0 0 1-26 0C11 18 24 4 24 4z"/></clipPath></defs><path d="M24 4s13 14 13 24a13 13 0 0 1-26 0C11 18 24 4 24 4z" fill="var(--panel-3)"/><rect x="8" y="${48 - (H.rh[i] ?? 50) * 0.44}" width="32" height="48" fill="#5fa8ff" clip-path="url(#ovd)"/></svg>` }), `${Math.round(H.rh[i] ?? 0)}%`, `${inWords("temp", K(H.dew[i]), "d2m")}. Dewpoint ${deg(H.dew[i])}.`));
    if (H.cloud[i] != null) out.push(tile("Clouds", h("div", { class: "live", html: wxArt(H.cloud[i] < 15 ? 0 : H.cloud[i] < 50 ? 1 : H.cloud[i] < 85 ? 2 : 3, false, 48) }), `${Math.round(H.cloud[i])}%`, `${skyWord(H.cloud[i])}. `));
    const pr = H.pressure[i], pr3 = H.pressure[Math.min(H.pressure.length - 1, i + 6)];
    if (pr != null && pr3 != null) { const d = pr3 - pr; out.push(tile("Pressure", h("div", { class: `press ${d > 1.2 ? "up" : d < -1.2 ? "down" : ""}`, html: icon("arrow", 34) }), fmt("pressure", pr), d > 1.2 ? "Rising: usually better weather." : d < -1.2 ? "Falling: often a change on the way." : "Steady: no big change soon.")); }
    if (H.vis[i] != null) out.push(tile("You can see", h("div", { class: "vis", html: `<svg viewBox="0 0 48 48"><path d="M2 38l12-18 8 11 8-15 16 22z" fill="var(--text-3)" opacity="${Math.max(0.15, Math.min(1, H.vis[i] / 16000)).toFixed(2)}"/><path d="M2 40h44" stroke="var(--line-2)" stroke-width="2"/></svg>` }), H.vis[i] >= 16000 ? `${fmt("vis", 16000)}+` : fmt("vis", H.vis[i]), `${inWords("vis", H.vis[i])}.`));
    const now = Date.now() / 1000, set = A.sunCrossing(now, p.lat, p.lon, -0.27, false), rise = A.sunCrossing(now, p.lat, p.lon, -0.27, true);
    if (set && rise) {
      const up = set < rise, el = A.sun(new Date(), p.lat, p.lon).el;
      out.push(h("button", { class: "tile go", onclick: () => app.openSky(p, up ? { at: set, moment: "set" } : { at: rise, moment: "rise" }) }, h("small", {}, up ? "Sunset" : "Sunrise"),
        h("div", { class: "a", html: `<svg viewBox="0 0 48 48"><path d="M3 34a21 21 0 0 1 42 0" fill="none" stroke="var(--line-2)" stroke-width="2" stroke-dasharray="3 4"/><path d="M0 34h48" stroke="var(--text-3)" stroke-width="2"/><circle cx="${up ? 38 : 9}" cy="${el > 0 ? 24 : 34}" r="6" fill="#ffb84a"/></svg>` }), h("b", { class: "num" }, clock(new Date((up ? set : rise) * 1000), f.tz)), h("span", { class: "lk" }, "See it in the Sky")));
    }
    return h("section", { class: "ov-sec" }, h("h4", {}, "Right now, in detail"), h("div", { class: "tiles" }, ...out));
  }
}
const longDir = (d) => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(((d ?? 0) % 360) / 45) % 8];

