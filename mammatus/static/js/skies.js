// Other skies, for the parts of the app that are always there: where a kind of cloud stands right now, the next trip
// worth taking, and what to call a spot nobody named. (The flight itself is sky/trip.js.)
import { get, post } from "./api.js";
import { haversineKm } from "./util.js";
import { units } from "./units.js";

const DEG = Math.PI / 180;
let names = null;
export function country(cc) {
  try { names ||= new Intl.DisplayNames(["en"], { type: "region" }); return names.of(cc) || ""; } catch { return ""; }
}

// "340 miles", said the way a person would
export function milesWords(km) {
  const metric = units().dist === "km", d = metric ? km : km / 1.609344, r = d < 10 ? Math.max(1, Math.round(d)) : d < 100 ? Math.round(d / 5) * 5 : Math.round(d / 10) * 10;
  return `${r.toLocaleString()} ${metric ? "km" : r === 1 ? "mile" : "miles"}`;
}
export const bearing = (la, lo, lb, lob) => {
  const a = la * DEG, b = lb * DEG, d = (lob - lo) * DEG;
  return (Math.atan2(Math.sin(d) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)) / DEG + 360) % 360;
};
const SIDE = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

// A spot by the town people know nearest to it: { name: "40 miles west of Alice Springs", where: "Australia" }
export function nameSpot(cities, lat, lon, { sea = false } = {}) {
  let best = null, bd = Infinity;
  for (const c of cities || []) {
    if (Math.abs(c.lat - lat) > (sea ? 60 : 14)) continue;
    const km = haversineKm(lat, lon, c.lat, c.lon), d = km * (c.pop > 300000 ? 1 : c.pop > 40000 ? 1.15 : 1.35) + (sea && c.pop < 60000 ? 400 : 0);
    if (d < bd) { bd = d; best = { c, km }; }
  }
  if (!best) return { name: sea ? "Open ocean" : "Far from any town", where: "" };
  const { c, km } = best, land = c.cc === "US" ? c.adm : country(c.cc);
  const at = km < 9 ? `Near ${c.name}` : `${milesWords(km)} ${SIDE[Math.round(bearing(c.lat, c.lon, lat, lon) / 45) % 8]} of ${c.name}`;
  return sea ? { name: "Open ocean", where: at[0].toUpperCase() + at.slice(1) + (land ? `, ${land}` : "") } : { name: at, where: land };
}

export class Skies {
  constructor(app) {
    this.app = app;
    this.found = new Map();        // kind -> { at, promise }
    this.dealt = [];               // the next trips, as the server dealt them: [{ at, promise }]
  }

  // can this server look over the whole planet? (it needs the global model)
  get on() { return !!this.app.catalog?.sky?.planet; }

  // somebody may be about to ask: the server counts the world's clouds in the meantime
  wake() {
    if (!this.on || Date.now() - (this._woke || 0) < 15 * 60000) return;
    this._woke = Date.now();
    get("/sky/planet", { quiet: true }).catch(() => { this._woke = 0; });
  }

  // where a kind of cloud stands now: { where: "day" | "night" | "none", spots: [{ lat, lon, name, country, ... }] }
  find(kind) {
    const f = this.found.get(kind);
    if (f && Date.now() - f.at < 12 * 60000) return f.promise;
    const promise = get(`/sky/find/${kind}`, { quiet: true }).then((r) => ({ ...r, spots: this.order(r.spots.map((s) => this.spot(s, r.run))) }));
    this.found.set(kind, { at: Date.now(), promise });
    promise.catch(() => this.found.delete(kind));
    return promise;
  }
  // when there is none in daylight: the next one, or null
  ahead(kind) { return get(`/sky/find/${kind}?ahead=true`, { quiet: true }).then((r) => r.next && { ...this.spot(r.next, r.next.run), at: r.next.t }); }
  spot(s, run) {
    const n = nameSpot(this.app.cities, s.lat, s.lon);
    return { ...s, name: n.name, country: n.where, run, found: true };
  }
  // the best first, but none like the one before it: they take turns over the continents
  order(list) {
    const out = [], rest = [...list];
    while (rest.length) {
      const last = out[out.length - 1];
      const i = last ? Math.max(0, rest.findIndex((s) => haversineKm(s.lat, s.lon, last.lat, last.lon) > 2500)) : 0;
      out.push(...rest.splice(i, 1));
    }
    return out;
  }

  // The next trip to a sky worth seeing. Dealt ahead of time, so that nobody waits; what was dealt too long ago is
  // dropped, for skies and light move on.
  next() {
    this.stock(0);
    const q = this.dealt.shift() || { promise: this.deal() };
    return q.promise;
  }
  // the trips waiting, dealing until there are n of them: [promise]
  stock(n = 2) {
    this.dealt = this.dealt.filter((q) => Date.now() - q.at < 12 * 60000);
    while (this.dealt.length < n) {
      const q = { at: Date.now(), promise: null };
      // (one after the other: each is dealt knowing the one before)
      const before = this.dealt[this.dealt.length - 1]?.promise || Promise.resolve();
      q.promise = before.catch(() => {}).then(() => this.deal());
      q.promise.catch(() => { this.dealt = this.dealt.filter((x) => x !== q); });
      this.dealt.push(q);
    }
    return this.dealt.map((q) => q.promise);
  }
  // a particular kind of sky: "stars" (dark and clear), "sunset", "aurora"
  want(kind) { return this.deal(kind); }
  async deal(want = null) {
    const t = await post("/sky/surprise", want ? { want } : {}, { quiet: true });
    return t.sea ? { ...t, ...(({ name, where }) => ({ name, country: where }))(nameSpot(this.app.cities, t.lat, t.lon, { sea: true })) } : t;
  }
}
