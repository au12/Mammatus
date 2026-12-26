// Time formatting in the user's chosen time zone.

let TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
const cache = new Map();

export function setTimeZone(tz) {
  if (!tz) return;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); TZ = tz; cache.clear(); } catch { /* keep current */ }
}
export const timeZone = () => TZ;

// Every one of these takes the zone it should speak in, last: a place's own ("Asia/Tokyo"), else the app's.
function f(opts, tz) {
  const key = `${tz || TZ}|${JSON.stringify(opts)}`;
  let fmt = cache.get(key);
  if (!fmt) {
    try { fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz || TZ, ...opts }); } catch { fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }); }
    cache.set(key, fmt);
  }
  return fmt;
}

const parts = (d, opts, tz) => Object.fromEntries(f(opts, tz).formatToParts(d).map((p) => [p.type, p.value]));

export function when(d, tz) {
  const p = parts(d, { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true }, tz);
  const min = p.minute === "00" ? "" : `:${p.minute}`;
  return `${p.weekday} ${p.hour}${min} ${p.dayPeriod}`;
}
export function hourLabel(d, tz) {
  const p = parts(d, { hour: "numeric", hour12: true }, tz);
  return `${p.hour}${p.dayPeriod === "AM" ? "a" : "p"}`;
}
export const dayLabel = (d, tz) => f({ weekday: "short", month: "short", day: "numeric" }, tz).format(d);
export const longDay = (d, tz) => f({ weekday: "long", month: "long", day: "numeric" }, tz).format(d);
export const weekday = (d, tz) => f({ weekday: "short" }, tz).format(d);
export const dayName = (d, tz) => f({ weekday: "long" }, tz).format(d);
export const dayKey = (d, tz) => f({ year: "numeric", month: "2-digit", day: "2-digit" }, tz).format(d);
export const clock = (d, tz) => f({ hour: "numeric", minute: "2-digit", hour12: true }, tz).format(d);
export const full = (d, tz) => f({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }, tz).format(d);
export const tzAbbr = (d = new Date(), tz) => parts(d, { timeZoneName: "short" }, tz).timeZoneName || "";
export const localHour = (d, tz) => +parts(d, { hour: "numeric", hourCycle: "h23" }, tz).hour;
// how far a zone is from the app's own at a moment, in minutes (0: the same clock)
export function zoneGap(d, tz) {
  if (!tz) return 0;
  const at = (z) => { const p = parts(d, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" }, z); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); };
  return Math.round((at(tz) - at(null)) / 60000);
}
// Ship's time, where no country keeps one: the hour the sun keeps, by longitude
export const seaZone = (lon) => { const h = Math.round(lon / 15); return h ? `Etc/GMT${h > 0 ? "-" : "+"}${Math.abs(h)}` : "Etc/GMT"; };

// ------------------------------------------------------------------ the zones of places
// Known from their forecasts (Open-Meteo names the zone), and kept, so that a place opens on its own clock at once.
const ZONES = "mm.zones", zoneKey = (p) => `${(+p.lat).toFixed(1)},${(+p.lon).toFixed(1)}`;
let zones = null;
const known = () => { if (!zones) { try { zones = JSON.parse(localStorage.getItem(ZONES) || "{}") || {}; } catch { zones = {}; } } return zones; };
export const zoneOf = (p) => p?.tz || (p && known()[zoneKey(p)]) || null;
export function learnZone(p, tz) {
  if (!p || !tz) return;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { return; }
  const z = known(), k = zoneKey(p);
  if (z[k] === tz) return;
  z[k] = tz;
  const keys = Object.keys(z);
  for (const x of keys.slice(0, Math.max(0, keys.length - 300))) delete z[x];
  try { localStorage.setItem(ZONES, JSON.stringify(z)); } catch { /* private mode */ }
}

export function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function rel(d) {
  const h = (d.getTime() - Date.now()) / 3600000;
  if (Math.abs(h) < 0.5) return "now";
  const v = Math.round(Math.abs(h));
  if (v < 48) return h > 0 ? `in ${v} h` : `${v} h ago`;
  const days = Math.round(Math.abs(h) / 24);
  return h > 0 ? `in ${days} d` : `${days} d ago`;
}

export const runLabel = (run) => `${run.slice(8, 10)}z ${+run.slice(6, 8)} ${["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+run.slice(4, 6)]}`;
export const runDate = (run) => new Date(Date.UTC(+run.slice(0, 4), +run.slice(4, 6) - 1, +run.slice(6, 8), +run.slice(8, 10)));

// Solar elevation (degrees) for night shading in charts.
export function solarElevation(date, lat, lon) {
  const d = Math.PI / 180;
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * d;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * d;
  const eps = (23.439 - 0.0000004 * n) * d;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = ((280.46061837 + 360.98564736629 * n) % 360) * d;
  const ha = gmst + lon * d - ra;
  return Math.asin(Math.sin(lat * d) * Math.sin(dec) + Math.cos(lat * d) * Math.cos(dec) * Math.cos(ha)) / d;
}
