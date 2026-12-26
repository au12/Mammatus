// "Show me where": the weather a lesson, a word or a map is about, found on the map as it is right now. The browser has
// the grid it draws, so it looks for the peaks itself: the nearest good example first, for the nearest teaches more than
// the biggest, else the best one anywhere on Earth; and when there is none now, the forecast's next days are searched.
import { h, haversineKm } from "./util.js";
import { icon } from "./ui/icons.js";
import { fmt, toDisplay } from "./units.js";
import { dayName, dayKey, clock, zoneOf, solarElevation, runDate } from "./time.js";
import { sampleFrame } from "./data/frames.js";
import { toast } from "./ui/toast.js";
import { country } from "./skies.js";

const NEAR = 1600;                       // km: a thousand miles
const HOUR = 3600e3;
const F = (f) => (f - 32) * 5 / 9 + 273.15;

// map: where it shows. least/most: from (up to) how much it counts, in the map's own unit. cat: which kind, on the map
// of rain and snow. title and none: what it is called on its card, and in "No … anywhere right now".
export const WHERE = {
  front: { map: "t2m", front: ["cold", "warm", "stationary", "occluded"], none: "front" },
  high: { map: "mslp", hilo: 1, title: "High pressure", none: "high" },
  low: { map: "mslp", hilo: 0, title: "Low pressure", none: "low" },
  wind: { map: "wind10", least: 9, title: "Strong wind", none: "strong wind over land" },
  gust: { map: "gust", least: 15, title: "Strong gusts", none: "strong gusts over land" },
  rain: { map: "ptype", cat: 1, least: 1, title: "Rain", none: "steady rain over land" },
  snow: { map: "ptype", cat: 2, least: 0.3, title: "Snow", none: "snow" },
  ice: { map: "ptype", cat: 3, least: 0.1, title: "Freezing rain", none: "freezing rain" },
  sleet: { map: "ptype", cat: 4, least: 0.1, title: "Sleet", none: "sleet" },
  fuel: { map: "sbcape", least: 1000, title: "High CAPE", none: "high CAPE over land" },
  spin: { map: "srh03", least: 200, title: "High helicity", none: "high helicity over land" },
  rotating: { map: "uh", least: 25, title: "Updraft helicity: a rotating storm", none: "rotating storm in the forecast" },
  jet: { map: "jet250", least: 55, sea: true, title: "The jet stream", none: "strong jet", zoom: 3.6 },
  trough: { map: "h500", least: 12, sea: true, title: "A trough aloft", none: "strong trough aloft", zoom: 4 },
  muggy: { map: "d2m", least: F(68), title: "High dewpoint", none: "dewpoint in the muggy range" },
  water: { map: "pwat", least: 38, title: "High precipitable water", none: "air with that much water in it" },
  fog: { map: "vis", most: 800, dry: true, title: "Fog", none: "thick fog" },
  downpour: { map: "refc", least: 45, title: "Heavy rain in the forecast", none: "heavy rain in the forecast" },
  echo: { map: "radar", least: 40, title: "A strong radar echo", none: "strong radar echo over the US" },
  lightning: { map: "radar", strikes: true, title: "Lightning", none: "lightning in the last half hour" },
  aurora: { map: "aurora", least: 10, sea: true, apart: 25, title: "The aurora", none: "aurora in a dark sky", zoom: 2.5 },
};
// the map in the picker or the legend, and the thing on it worth pointing at
const OF_MAP = { mslp: "low", wind10: "wind", gust: "gust", sbcape: "fuel", mlcape: "fuel", mucape: "fuel", srh03: "spin", srh01: "spin", uh: "rotating", jet250: "jet", h500: "trough", d2m: "muggy", pwat: "water", vis: "fog", refc: "downpour", radar: "echo", aurora: "aurora", snow10: "snow", snowku: "snow", snownat: "snow", frzr: "ice", ptype: "rain" };
export const whereOn = (map) => OF_MAP[map] || null;
// a word from the glossary
const WORD = { Front: "front", "High (H)": "high", "Low (L)": "low", Isobar: "low", CAPE: "fuel", Instability: "fuel", Helicity: "spin", Reflectivity: "echo", Dewpoint: "muggy", "Jet stream": "jet", "Trough and ridge": "trough", "Freezing rain": "ice", Sleet: "sleet", "Precipitable water": "water", Aurora: "aurora", "Kp": "aurora", "Lake-effect snow": "snow", Gust: "gust", "Updraft helicity": "rotating" };
export const whereOfWord = (w) => WORD[w] || null;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await wait(90); return !!f(); };
const valueOf = (v) => (v == null ? null : v.speed ?? v.value ?? null);

// the strongest places on a grid, each a good way from the next: [{ lat, lon, v, strength }], the strongest first
export function peaks(entry, w, box, step) {
  const found = [];
  const [s, n, west, east] = box, up = w.most == null ? 1 : -1, floor = (w.most ?? w.least) * up;
  for (let la = s; la <= n; la += step) {
    const dl = step / Math.max(0.25, Math.cos(la * Math.PI / 180));
    for (let lo = west; lo < east; lo += dl) {
      const v = sampleFrame(entry, ((lo + 540) % 360) - 180, la);
      if (v == null) continue;
      const x = w.cat != null ? (v.cat === w.cat ? v.rate : null) : valueOf(v);
      if (x == null || x * up < floor) continue;
      found.push({ lat: la, lon: ((lo + 540) % 360) - 180, v, strength: x * up });
    }
  }
  found.sort((a, b) => b.strength - a.strength);
  const out = [], apart = (w.apart || 4) * 111;
  for (const f of found) {
    if (out.length > 60) break;
    if (out.every((o) => haversineKm(o.lat, o.lon, f.lat, f.lon) > apart)) out.push(f);
  }
  return out;
}

export class Where {
  constructor(app) { this.app = app; this.n = 0; }

  // where it is said to be: the town it is near, or how far from one
  near(lat, lon) {
    const app = this.app, c = app.nearestCity(lat, lon, 90), land = (x) => (["US", "CA", "AU"].includes(x.cc) ? x.adm || country(x.cc) : country(x.cc));
    if (c) return { town: c, words: `${haversineKm(lat, lon, c.lat, c.lon) < 12 ? "at" : "near"} ${c.name}, ${land(c)}` };
    let best = null, bd = 1e9;
    for (const x of app.cities) { if (x.rank > 3) continue; const d = haversineKm(lat, lon, x.lat, x.lon); if (d < bd) { bd = d; best = x; } }
    if (!best) return { town: null, words: "far from anywhere" };
    const y = Math.sin((lon - best.lon) * Math.PI / 180) * Math.cos(lat * Math.PI / 180), x = Math.cos(best.lat * Math.PI / 180) * Math.sin(lat * Math.PI / 180) - Math.sin(best.lat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.cos((lon - best.lon) * Math.PI / 180);
    const dir = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(((Math.atan2(y, x) * 180 / Math.PI + 360) % 360) / 45) % 8];
    return { town: null, words: `${fmt("vis", Math.round(bd / 10) * 10000).replace(/\.\d+/, "")} ${dir} of ${best.name}, ${land(best)}` };
  }

  // the frame on show, once it is in
  async frame() {
    const L = this.app.layers;
    await until(() => (L.current && L.source === this.app.layers.source && L.current.header) || L.errors.size, 15000);
    return L.current;
  }

  async show(id, back = null) {
    const w = WHERE[id], app = this.app, me = ++this.n;
    if (!w) return;
    app.go("map");
    app.card.close();
    this.told?.();
    const cam = app.renderer.camera, home = app.realHome() || { lat: cam.lat, lon: cam.lon };
    const busy = toast(`Looking for ${w.title ? w.title[0].toLowerCase() + w.title.slice(1) : "one"}…`, { ms: 20000 });
    try {
      let list = await this.search(id, w, home);
      if (me !== this.n) return;
      if (list.length) { this.visit(id, w, list, 0, back); return; }
      const next = await this.ahead(w, home, () => me !== this.n);
      if (me !== this.n) return;
      const none = `No ${w.none} anywhere right now.`, go = back ? { label: "Back to the lesson", fn: back } : null;
      if (!next.time) { this.told = toast(none, { body: next.days ? `And none in the next ${next.days > 1 ? `${next.days} days` : "day"}, as far as the forecast can see.` : id === "echo" ? "The radars see light rain or snow at most." : "", ms: 12000, action: id === "echo" ? { label: "What's coming?", fn: () => this.show("downpour", back) } : go }); return; }
      const at = new Date(next.time), tz = zoneOf(home), there = this.near(next.lat, next.lon);
      this.told = toast(none, { body: `The next is ${dayKey(at, tz) === dayKey(new Date(), tz) ? "today" : dayName(at, tz)} at ${clock(at, tz).replace(":00", "")}, ${there.words}.`, ms: 16000, action: { label: "Show me then", fn: () => { app.showTime(next.time); this.visit(id, w, [{ ...next, words: there.words, coarse: true }], 0, back); } } });
    } catch (err) {
      if (me === this.n) toast("Couldn't look just now", { body: err.message || "Try again in a minute.", type: "error" });
    } finally { busy(); }
  }

  // [{lat, lon, say}], the nearest first
  async search(id, w, home) {
    const app = this.app, cam = app.renderer.camera, L = app.layers;
    const far = (p) => haversineKm(home.lat, home.lon, p.lat, p.lon);
    // nearest first where there are any within a thousand miles; else the strongest anywhere
    const order = (list) => { const near = list.filter((p) => far(p) < NEAR).sort((a, b) => far(a) - far(b)); return (near.length ? near : list).slice(0, 8); };
    const ground = (list) => (w.sea ? list : list.filter((p) => app.nearestCity(p.lat, p.lon, 105)));
    if (id === "aurora") {
      await app.showMap("aurora");
      const e = await this.frame();
      return e ? peaks(e, w, [-88, 88, -180, 180], 1).filter((p) => home.lat >= -8 === p.lat > 0 || p.strength > 30).slice(0, 5) : [];
    }
    // over home first, and close enough for the finest model
    if (haversineKm(cam.lat, cam.lon, home.lat, home.lon) > 1500 || cam.zoom < 3.5) { cam.cancelAnimation(); cam.setCenter(home.lon, home.lat); cam.zoom = cam.clampZoom(4.4); cam.sanitize(); cam.changed(); app.renderer.poke(); }
    await app.showMap(w.map);
    app.jumpToNow();
    const e = await this.frame();
    if (!e) return [];
    if (w.front) return this.fronts(w, home, e);
    if (w.hilo != null) {
      await until(() => app.overlay.hilo.length, 7000);
      return order(app.overlay.hilo.filter((c) => c.type > 0 === w.hilo > 0).map((c) => ({ lat: c.lat, lon: c.lon, strength: Math.abs(c.value - 1013), hpa: c.value })));
    }
    if (w.strikes) {
      if (!app.lightning.enabled) this.turn("lightning", true);
      await until(() => app.lightning.n > 0, 8000);
      const s = app.lightning.nearest(home.lon, home.lat, 20000);
      return s?.km != null ? [s] : [];
    }
    const box = [Math.max(-80, home.lat - 15), Math.min(80, home.lat + 15), home.lon - 20, home.lon + 20];
    const shown = { time: +(L.step()?.time || Date.now()), model: L.modelOf() };
    let list = order(ground(await this.dry(w, peaks(e, w, box, 0.2), shown)));
    if (!list.length || far(list[0]) > NEAR) {
      // the whole world, from the global model's coarser copy of the same map
      const world = w.map === "radar" ? null : await this.world(w.map, Date.now(), 1);
      if (world) list = order(ground(await this.dry(w, peaks(world.entry, w, [-62, 76, -180, 180], 0.5), world))).map((p) => ({ ...p, coarse: true }));
      else if (w.map === "radar") list = order(ground(peaks(e, w, [21, 54, -129, -61], 0.2)));
    }
    return list;
  }

  // a model's grid of a map, near a time: { entry, time, model } (the global ones, unless others are asked for)
  async world(product, at, lod, models = ["gfs", "ecmwf"]) {
    const app = this.app, L = app.layers, p = app.catalog.products.find((x) => x.id === product);
    for (const m of models) {
      const run = app.runs[m]?.find((r) => r.steps.length >= (m === "hrrr" || m === "rrfs" ? 6 : 12)) || app.runs[m]?.[0];
      if (!run || !p?.models.includes(m)) continue;
      const init = runDate(run.run).getTime();
      const fhr = run.steps.reduce((a, b) => (Math.abs(init + b * HOUR - at) < Math.abs(init + a * HOUR - at) ? b : a), run.steps[0]);
      if (Math.abs(init + fhr * HOUR - at) > (lod === 1 ? 4 : 3.1) * HOUR) continue;
      const entry = await L.store.get(`${m}/${run.run}/${p.fill}/${fhr}/${lod}`, `/api/frame/${m}/${run.run}/${p.fill}/${fhr}?lod=${lod}`, { priority: 1 }).catch(() => null);
      if (entry) return { entry, time: init + fhr * HOUR, model: m };
    }
    return null;
  }

  // The next time there is one: every six hours over the coming five days, or, for what only the fine models know, every
  // three hours for as long as they reach. { time, lat, lon, … } or { days } it looked at without finding any.
  async ahead(w, home, stop) {
    const app = this.app, p = app.catalog.products.find((x) => x.id === w.map);
    if (!p || w.front || w.hilo != null) return { days: 0 };
    const world = ["gfs", "ecmwf"].some((m) => p.models.includes(m)), box = world ? [-60, 74, -180, 180] : [21, 54, -129, -61];
    let days = 0;
    for (let k = 1; k <= (world ? 20 : 16) && !stop(); k++) {
      const t = Date.now() + k * (world ? 6 : 3) * HOUR, g = await this.world(w.map, t, 2, world ? undefined : ["hrrr", "rrfs"]);
      if (!g) { if (world) continue; break; }
      days = (t - Date.now()) / 86400e3;
      const list = (await this.dry(w, peaks(g.entry, w, box, world ? 1 : 0.4), g)).filter((q) => w.sea || app.nearestCity(q.lat, q.lon, 105));
      if (list.length) return { ...list.sort((a, b) => haversineKm(home.lat, home.lon, a.lat, a.lon) - haversineKm(home.lat, home.lon, b.lat, b.lon))[0], time: g.time };
    }
    return { days: Math.round(days) };
  }

  // fog and falling snow both hide the view: only where nothing falls is it fog
  async dry(w, list, g) {
    if (!w.dry || !list.length || !g) return list;
    const e = await this.world("ptype", g.time, 2, [g.model]);
    return e ? list.filter((p) => !(sampleFrame(e.entry, p.lon, p.lat)?.rate > 0.04)) : list;
  }

  // forecasters' fronts (they are drawn for North America): each where the two airs differ most
  async fronts(w, home, e) {
    const app = this.app;
    if (!app.fronts.enabled) await app.setFronts(true);
    await until(() => app.fronts.current || app.fronts.error, 9000);
    const out = [];
    for (const f of app.fronts.current?.fronts || []) {
      if (!w.front.includes(f.type)) continue;
      let best = null;
      const c = f.coords;
      for (let i = 1; i < c.length; i++) {
        const [lo0, la0] = c[i - 1], [lo1, la1] = c[i], lat = (la0 + la1) / 2, lon = (lo0 + lo1) / 2, k = Math.cos(lat * Math.PI / 180);
        const dx = (lo1 - lo0) * k, dy = la1 - la0, L = Math.hypot(dx, dy) || 1, off = 1.6;       // (some 110 miles to either side)
        const a = sampleFrame(e, lon - dy / L * off / k, lat + dx / L * off)?.value, b = sampleFrame(e, lon + dy / L * off / k, lat - dx / L * off)?.value;
        if (a == null || b == null) continue;
        const d = Math.abs(a - b), km = haversineKm(home.lat, home.lon, lat, lon), score = d - km / 900 + (app.nearestCity(lat, lon, 100) ? 4 : 0);      // (rather by a town than out at sea)
        if (!best || score > best.score) best = { lat, lon, score, strength: d, kind: f.type, warm: Math.max(a, b), cold: Math.min(a, b), km };
      }
      if (!best || best.strength <= 1.5) continue;
      // (rather over land; and where the finest model's map ends close by, the global one's is shown there)
      best.sea = !app.nearestCity(best.lat, best.lon, 105);
      best.coarse = [[5, 0], [-5, 0], [0, 7], [0, -7]].some(([la, lo]) => sampleFrame(e, best.lon + lo, best.lat + la) == null);
      out.push(best);
    }
    return out.sort((a, b) => a.sea - b.sea || a.km - b.km).slice(0, 6);
  }

  // what is said about it: the numbers behind it, in a sentence
  say(id, w, p) {
    const T = (k) => `${Math.round(toDisplay("temp", k))}°`;
    if (w.front) {
      return p.kind === "cold" ? `${T(p.warm)} ahead of it, ${T(p.cold)} behind.` : p.kind === "warm" ? `${T(p.cold)} ahead of it, ${T(p.warm)} behind.` : `${T(p.warm)} on one side, ${T(p.cold)} on the other.`;
    }
    if (p.hpa != null) return `${fmt("pressure", p.hpa)} in the middle. ${w.hilo ? "The air sinks and spreads out from here." : "The air streams in here, and rises."}`;
    if (w.strikes) return `A strike ${Math.max(1, Math.round(p.age / 60))} ${Math.round(p.age / 60) > 1 ? "minutes" : "minute"} ago.`;
    const s = this.app.describe(p.v);
    if (!s) return "";
    if (w.dry) return `You can see about ${fmt("vis", p.v.value)}.`;
    return id === "aurora" ? `${s.value} here: ${s.words}. ${solarElevation(new Date(), p.lat, p.lon) > -8 ? "It is not quite dark there." : "It is dark there now."}` : w.cat != null ? `${s.words}.` : s.said ? `${s.value}: ${s.words}.` : `${s.value}${s.unit ? ` ${s.unit}` : ""}. ${s.words ? `${s.words}.` : ""}`;
  }

  // what was drawn on the map only for this goes when the card does
  turn(key, on) { this.app.overlayRows().find((r) => r[3] === key)?.[5](on); }
  tidy() {
    const app = this.app;
    setTimeout(() => {
      if (app.card.where) return;
      if (app.fronts.enabled && !app.prefs.fronts) app.setFronts(false);
      if (app.lightning.enabled && app.prefs.lightning === false) this.turn("lightning", false);
    }, 500);
  }

  // fly there, with a ring on it and its card open
  visit(id, w, list, i, back) {
    const app = this.app, p = list[i], me = ++this.n, near = p.words ? { town: app.nearestCity(p.lat, p.lon, 90), words: p.words } : this.near(p.lat, p.lon), cam = app.renderer.camera;
    const title = w.title || { cold: "Cold front", warm: "Warm front", stationary: "Stationary front", occluded: "Occluded front" }[p.kind] || "Front";
    const spot = { lat: +p.lat.toFixed(3), lon: +p.lon.toFixed(3), name: near.town?.name || null };
    app.selected = null;                                   // (looking at it isn't moving there)
    const far = haversineKm(cam.lat, cam.lon, p.lat, p.lon), zoom = (w.zoom || 5.4) - (app.mobile() ? 0.4 : 0);
    // (on a phone the card covers the lower half: what was found stands in the upper one)
    const px = app.mobile() ? innerHeight * 0.19 : 0, down = px / (cam.derived().kg * 2 ** (cam.clampZoom(zoom) - cam.zoom) * Math.PI / 180);
    cam.flyTo({ lat: Math.max(-84, spot.lat - down), lon: spot.lon, zoom }, Math.min(2600, 900 + far / 3));
    app.renderer.poke();
    app.card.show(spot, null, { title, near: near.words, say: this.say(id, w, p), at: i, of: list.length,
      next: list.length > 1 ? () => this.visit(id, w, list, (i + 1) % list.length, back) : null, back, done: () => this.tidy() });
    // (the finest model ends at the border: over there the map is the global one's)
    if (p.coarse) setTimeout(() => { if (me === this.n) app.showMap(w.map); }, 2700);
  }
}
