// The point forecast, worked out once for everyone who needs it: the tap card, the Forecast page, the Sky view's
// day strip. Several models' hourly numbers for a place come from /api/point/meteogram; here they become one
// best guess (the middle value of the models that reach that hour) with a measure of how much they agree.
import { get } from "./api.js";
import { dayKey, clock, weekday, localHour, learnZone } from "./time.js";

const cache = new Map();          // key -> { at, promise }
const KEEP = 20 * 60000;

const median = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const mean = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

// The raw answer, shared by everything that asks for the same place within twenty minutes
export function meteogramFor(p, signal) {
  const key = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  const c = cache.get(key);
  if (c && Date.now() - c.at < KEEP) return c.promise;
  const promise = get(`/point/meteogram?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}${p.elev != null ? `&elev=${Math.round(p.elev)}` : ""}`, { signal, quiet: true });
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return promise;
}

export async function forecastFor(app, p, signal) {
  const raw = await meteogramFor(p, signal);
  learnZone(p, raw.tz);
  return digest(raw);
}

const done = new WeakMap();
export function digest(raw) {
  // (days that are over drop off the list: worked out again when the date changes)
  const tz = raw.tz || undefined, today = dayKey(new Date(), tz);
  if (done.has(raw) && done.get(raw).today === today) return done.get(raw);
  const T = raw.time, ids = Object.keys(raw.models || {}).filter((id) => raw.models[id]?.temperature_2m?.some((x) => x != null));
  const col = (name) => T.map((_, i) => ids.map((id) => raw.models[id][name]?.[i]));
  const mid = (name) => col(name).map(median);
  const temps = col("temperature_2m"), rains = col("precipitation"), snows = col("snowfall"), codes = col("weather_code");
  const u = T.map((_, i) => { let x = 0, y = 0, n = 0; for (const id of ids) { const s = raw.models[id].wind_speed_10m?.[i], d = raw.models[id].wind_direction_10m?.[i]; if (s == null || d == null) continue; x += s * Math.sin(d * Math.PI / 180); y += s * Math.cos(d * Math.PI / 180); n++; } return n ? (Math.atan2(x, y) * 180 / Math.PI + 360) % 360 : null; });
  // the chance of something falling: the share of models that have it, softened, since six models that agree
  // still leave room for surprise
  const wet = rains.map((r, i) => { const v = r.filter((x) => x != null); if (!v.length) return null; const n = v.filter((x) => x >= 0.1).length, near = [i - 1, i + 1].flatMap((k) => (rains[k] || []).filter((x) => x != null)), m = near.filter((x) => x >= 0.1).length; return Math.round(100 * (0.05 + 0.9 * (n + 0.25 * m) / (v.length + 0.25 * near.length))); });
  const hourly = {
    time: T, temp: temps.map(median), feels: mid("apparent_temperature"), dew: mid("dew_point_2m"), rh: mid("relative_humidity_2m"),
    rain: rains.map((r) => { const m = mean(r); return m == null ? null : m; }), snow: snows.map(mean), chance: wet.map((x) => (x == null ? null : x <= 8 ? 0 : Math.min(95, x))),
    cloud: mid("cloud_cover"), wind: mid("wind_speed_10m"), gust: mid("wind_gusts_10m"), dir: u, vis: mid("visibility"), pressure: mid("pressure_msl"), cape: mid("cape"),
    code: codes.map((c, i) => codeOf(c, median(raw.models && col("cloud_cover")[i]))),
    spread: temps.map((v) => { const a = v.filter((x) => x != null); return a.length > 1 ? Math.max(...a) - Math.min(...a) : null; }), n: temps.map((v) => v.filter((x) => x != null).length),
  };
  // (never a sun over an hour that will probably be wet)
  hourly.code = hourly.code.map((c, i) => (c != null && c < 45 && (hourly.chance[i] ?? 0) >= 60 ? (hourly.snow[i] || 0) > (hourly.rain[i] || 0) * 0.4 && (hourly.temp[i] ?? 9) < 2.5 ? 73 : 61 : c));
  const out = { ids, hourly, today, tz, days: days(hourly, raw, ids) };
  done.set(raw, out);
  return out;
}

// one weather code for the hour: thunder or snow if a third of the models have it, else what most have
function codeOf(codes, cloud) {
  const v = codes.filter((c) => c != null);
  if (!v.length) return cloud == null ? null : cloud < 20 ? 0 : cloud < 50 ? 2 : 3;
  const share = (f) => v.filter(f).length / v.length;
  if (share((c) => c >= 95) >= 0.34) return 95;
  const ice = share((c) => [56, 57, 66, 67].includes(c)), snow = share((c) => (c >= 71 && c <= 77) || c === 85 || c === 86), wet = share((c) => c >= 51);
  if (wet >= 0.5) return ice >= 0.34 ? 66 : snow >= wet / 2 ? (v.some((c) => c === 75) ? 75 : 73) : median(v.filter((c) => c >= 51 && c < 70 || c >= 80 && c < 85)) >= 63 ? 63 : 61;
  if (share((c) => c === 45 || c === 48) >= 0.4) return 45;
  const c = cloud ?? 50;
  return c < 15 ? 0 : c < 40 ? 1 : c < 70 ? 2 : 3;
}

function days(H, raw, ids) {
  const groups = new Map();
  const tz = raw.tz || undefined;
  H.time.forEach((t, i) => { const k = dayKey(new Date(t * 1000), tz); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  const out = [], now = Date.now() / 1000;
  for (const [key, idx] of groups) {
    if (H.time[idx[idx.length - 1]] < now - 1800 && key !== dayKey(new Date(), tz)) continue;
    if (idx.length < 12 && out.length) continue;
    const at = (a) => idx.map((i) => a[i]).filter((x) => x != null);
    const temps = at(H.temp);
    if (!temps.length) continue;
    // each model's own high, to see how far apart they are
    const highs = ids.map((id) => { const v = idx.map((i) => raw.models[id].temperature_2m?.[i]).filter((x) => x != null); return v.length >= Math.min(12, idx.length) ? Math.max(...v) : null; }).filter((x) => x != null);
    const sums = ids.map((id) => { const v = idx.map((i) => raw.models[id].precipitation?.[i]).filter((x) => x != null); return v.length >= Math.min(12, idx.length) ? v.reduce((a, b) => a + b, 0) : null; }).filter((x) => x != null);
    const wetShare = sums.length ? sums.filter((x) => x >= 0.25).length / sums.length : 0;
    const spread = highs.length > 1 ? Math.max(...highs) - Math.min(...highs) : 0;
    // how sure: models close together on the high and agreed on rain or no rain
    const sure = highs.length < 2 ? null : (spread < 2.5 && (wetShare < 0.2 || wetShare > 0.8)) ? 3 : spread < 5 && (wetShare < 0.34 || wetShare > 0.66) ? 2 : 1;
    const rain = at(H.rain).reduce((a, b) => a + b, 0), snow = at(H.snow).reduce((a, b) => a + b, 0);
    // (Each model wet at a different hour: no hour looks rainy, the day still is.
    // Six chances in ten or more, and it never wears a sun either.)
    let code = dayCode(idx.map((i) => H.code[i]), idx, H);
    const chance = Math.max(0, ...at(H.chance)) && Math.round(Math.min(95, 5 + 90 * wetShare) / 5) * 5;
    if (code < 45 && ((wetShare >= 0.6 && rain >= 0.8) || chance >= 60)) code = snow > rain * 0.4 ? 73 : 61;
    out.push({
      key, t: H.time[idx[Math.floor(idx.length / 2)]], from: idx[0], to: idx[idx.length - 1],
      hi: Math.max(...temps), lo: Math.min(...temps), rain, snow,
      chance, gust: Math.max(0, ...at(H.gust)), wind: Math.max(0, ...at(H.wind)),
      code, spread, sure, highs: highs.length ? [Math.min(...highs), Math.max(...highs)] : null, sums: sums.length ? [Math.min(...sums), Math.max(...sums)] : null, n: highs.length,
    });
  }
  return out;
}

// the day's picture: the worst thing that lasts, else how cloudy the daytime is
function dayCode(codes, idx, H) {
  const v = codes.filter((c) => c != null), n = (f) => v.filter(f).length;
  if (n((c) => c >= 95) >= 2) return 95;
  if (n((c) => c === 66) >= 2) return 66;
  if (n((c) => c >= 71 && c <= 77) >= 2) return n((c) => c >= 71 && c <= 77) >= 5 ? 75 : 73;
  if (n((c) => c >= 51 && c < 70) >= 2) return n((c) => c === 63) >= 3 ? 63 : 61;
  if (n((c) => c === 45) >= 5) return 45;
  const c = mean(idx.slice(Math.floor(idx.length * 0.3), Math.ceil(idx.length * 0.8)).map((i) => H.cloud[i])) ?? 50;
  return c < 18 ? 0 : c < 42 ? 1 : c < 72 ? 2 : 3;
}

export const CODE_WORDS = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy", 45: "Fog", 61: "Rain", 63: "Heavy rain", 66: "Freezing rain", 73: "Snow", 75: "Heavy snow", 95: "Thunderstorms" };
export const codeWords = (c, night = false) => (c === 0 ? (night ? "Clear" : "Sunny") : c === 1 ? (night ? "Mostly clear" : "Mostly sunny") : CODE_WORDS[c] || "Cloudy");

// ------------------------------------------------------------------ in words
export const nowIndex = (H, now = Date.now() / 1000) => { let i = 0, bd = Infinity; H.time.forEach((t, k) => { const d = Math.abs(t - now); if (d < bd) { bd = d; i = k; } }); return i; };
const wetAt = (H, k) => (H.chance[k] ?? 0) >= 45 && (H.rain[k] ?? 0) >= 0.08;
const kindAt = (H, k) => { const c = H.code[k]; return c >= 71 && c <= 77 ? "Snow" : c === 66 ? "Freezing rain" : c === 95 ? "Thunderstorms" : "Rain"; };
const roughly = (t, now, tz) => { const d = new Date(t * 1000), h = localHour(d, tz), far = t - now > 20 * 3600; const day = weekday(d, tz), part = h < 5 ? `early ${day}` : h < 11 ? `${day} morning` : h < 14 ? `${day} midday` : h < 18 ? `${day} afternoon` : h < 22 ? `${day} evening` : `late ${day}`; return far ? part : `about ${clock(d, tz).replace(":00", "")}`; };
// what falls next, or how long it stays dry: the one thing most people want to know
export function nextRain(f, now = Date.now() / 1000) {
  const H = f.hourly, i = nowIndex(H, now), n = H.time.length, tz = f.tz;
  if (wetAt(H, i)) {
    for (let k = i + 1; k < Math.min(n - 1, i + 60); k++) if (!wetAt(H, k) && !wetAt(H, k + 1)) return { wet: true, text: `${kindAt(H, i)} until ${roughly(H.time[k], now, tz)}` };
    return { wet: true, text: `${kindAt(H, i)} for the next couple of days` };
  }
  // the first wet hour, and the first day most models make wet (each perhaps at another hour, so that no hour stands out)
  let k = i + 1;
  while (k < n && !wetAt(H, k)) k++;
  const d = f.days?.find((x) => x.to > i && x.chance >= 50 && x.rain >= 0.5), from = d ? Math.max(d.from, i + 1) : n;
  if (k - i < 96 && k < from + 24) return { wet: false, soon: k - i <= 6, text: `${kindAt(H, k)} likely from ${roughly(H.time[k], now, tz)}` };
  if (from - i < 96) return { wet: false, text: `${d.code >= 71 && d.code <= 77 ? "Snow" : "Rain"} likely ${d.key === dayKey(new Date(now * 1000), tz) ? "later today" : `on ${weekday(new Date(d.t * 1000), tz)}`}` };
  const days = Math.min(7, Math.floor((Math.min(k, from) - i) / 24));
  return { wet: false, dry: true, text: days > 1 ? `Dry for the next ${days} days` : "No rain in sight" };
}
