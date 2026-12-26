// The Sky view's words and numbers: a sky in a sentence, heights and distances the way a person says them, the color of
// an hour, what to call tonight's moon.
import { clamp } from "../util.js";
import { units, fmt } from "../units.js";
import { cloudName } from "../know.js";
import { milesWords } from "../skies.js";

const lerp = (a, b, t) => a + (b - a) * t;
export const ICY = new Set(["Ci", "Cs", "Cc"]);
export const HOUR = 3600, DAY = 86400;

// heights rounded the way a person would say them: 31,200 ft, 9.5 km
export function heightOne(m) {
  if (units().height === "m") return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2).replace(/\.?0+$/, "")} km` : `${Math.round(m / 10) * 10} m`;
  const ft = m / 0.3048;
  return `${(Math.round(ft / (ft < 3000 ? 50 : 100)) * (ft < 3000 ? 50 : 100)).toLocaleString()} ft`;
}
export function heightRange(a, b) {
  const x = heightOne(a), y = heightOne(b);
  const u = units().height === "m" ? "" : " ft";
  return u && x.endsWith(u) && y.endsWith(u) ? `${x.slice(0, -u.length)}–${y}` : `${x}–${y}`;
}
export const far = (km) => fmt("vis", km * 1000);
// from degrees C, as the point forecasts have them
export const degrees = (c) => (c == null ? "" : `${Math.round(units().temp === "C" ? c : c * 9 / 5 + 32)}°`);

const cap = (s) => s[0].toUpperCase() + s.slice(1);
// ---------------------------------------------------------------- the sky in a sentence
// how much of it, in the words of a weather report: few, scattered, broken, overcast
const COVER = (c) => (c < 0.2 ? "a few" : c < 0.5 ? "scattered" : "broken");
const FULL = 0.88;
// what it looks like by day, said after its name when it has the sky to itself
const LOOK = { Cu: "white heaps with flat bases", TCu: "towering and still growing", Sc: "in lumps and rolls", Ac: "small cloudlets at middle heights", As: "like frosted glass" };
// a cloud's name in the middle of a sentence
export const cloudWord = (genus) => cloudName(genus).toLowerCase();
const inHigh = (L) => (L.anvil ? "the anvil of a cumulonimbus" : cloudWord(L.genus));
// the layer a sky is named by: low before high; the most sky covered, and the lower of equals
export function leadLayer(layers) {
  const L = [...(layers || [])].sort((a, b) => a.base - b.base), low = L.filter((l) => !ICY.has(l.genus));
  return low.length ? low.reduce((a, b) => (b.cover > a.cover + 0.15 ? b : a)) : L.length ? L.reduce((a, b) => (b.cover > a.cover ? b : a)) : null;
}
// what falls from a cloud (from stratus and fog it is never more than drizzle)
const falls = (kind, L) => (kind === "snow" ? "Snow" : ["St", "Fg"].includes(L?.genus) ? "Drizzle" : "Rain");
// from up in the air, up metres: over some of the clouds, inside one, under the rest. Nothing while all of them are above
function fromAbove(L, up) {
  const most = (list) => list.reduce((a, b) => (b.cover > a.cover ? b : a)), inside = L.find((l) => l.base <= up && l.top > up && l.cover > 0.6);
  if (inside) return `Inside ${inside.anvil ? inHigh(inside) : `the ${cloudWord(inside.genus)}`}.`;
  const under = L.filter((l) => l.top <= up && l.cover > 0.05), over = L.filter((l) => l.base > up && l.cover > 0.05);
  if (!under.length) return "";
  const shut = under.filter((l) => l.cover > 0.8).pop(), m = shut || most(under);
  return `Over ${shut ? "a sea of" : COVER(m.cover)} ${cloudWord(m.genus)}${over.length ? `, under ${inHigh(most(over))}` : ""}.`;
}
// moon: { el, illum }, for a clear night's words. seen: what stands out beyond the layers overhead, { mam: mammatus,
// storm: a cumulonimbus some way off }, each with its bearing az and distance d; aurora: { name, say }, where it can be seen; and up, how high the eye is, m
export function skyWords(head, sunEl, moon = null, seen = {}) {
  const s = layerWords(head, sunEl, moon, seen);
  if (seen.aurora && s && sunEl < -8) return `${seen.aurora.name}: ${seen.aurora.say.replace(/ · .*/, "").toLowerCase()}. ${s.replace(" A good night for stars.", "")}`;
  return seen.storm && s && !/cumulonimbus/i.test(s) ? `${s} A cumulonimbus stands ${milesWords(seen.storm.d)} to the ${dirWord(seen.storm.az)}.` : s;
}
function layerWords(head, sunEl, moon, { mam = null, storm = null, up = 0 }) {
  if (!head) return "";
  const L = [...(head.layers || [])].sort((a, b) => a.base - b.base);
  const low = L.filter((l) => !ICY.has(l.genus)), high = L.filter((l) => ICY.has(l.genus));
  const kind = head.precip?.kind;
  const night = sunEl < -8, bright = moon && moon.el > 0 && moon.illum > 0.25;
  if (!L.length && (storm || mam)) return mam && !night ? `Mammatus in the ${dirWord(mam.az)}, under the anvil of a cumulonimbus.` : "Clear overhead.";
  if (!L.length) return night ? (bright ? "Clear, with a bright moon." : "Clear and dark. A good night for stars.") : sunEl < 4 ? "A clear sky for the turn of the day." : "Not a cloud in the sky.";
  const cb = L.find((l) => l.genus === "Cb"), ns = L.find((l) => l.genus === "Ns");
  let s;
  const from = L.find((l) => l.precip === kind);
  // (the rarest thing in the sky is said first)
  if (mam && !night && kind !== "rain" && kind !== "snow") return mam.over > 0.2 ? "Mammatus overhead, under the anvil of a cumulonimbus." : `Mammatus in the ${dirWord(mam.az)}, under the anvil of a cumulonimbus.`;
  const air = up > 250 ? fromAbove(L, up) : "";
  if (air) return air;
  if (cb) s = kind === "rain" || kind === "snow" ? "A cumulonimbus overhead: a thunderstorm." : "Cumulonimbus around: thunderstorms.";
  else if (kind === "snow") s = from ? `Snow falling from ${cloudWord(from.genus)}.` : "Snow falling here.";
  else if (kind === "rain" && ns) s = "Steady rain from nimbostratus.";
  else if (kind === "rain") s = from ? `${falls(kind, from)} falling from ${cloudWord(from.genus)}.` : "Rain falling here.";
  else if (low.length) {
    const m = leadLayer(L);
    s = { St: "A flat, gray layer of stratus", Fg: "Fog on the ground", As: "A gray sheet of altostratus", Ns: "A deep, dark layer of nimbostratus" }[m.genus]
      || (m.cover >= FULL ? `Overcast with ${cloudWord(m.genus)}` : `${cap(COVER(m.cover))} ${cloudWord(m.genus)}`);
    if (high.length && m.cover < 0.8) s += `, with ${inHigh(high.reduce((a, b) => (b.cover > a.cover ? b : a)))} far above`;
    else if (LOOK[m.genus] && sunEl > -4) s += `, ${LOOK[m.genus]}`;
    s += ".";
  } else {
    const m = leadLayer(L), c = m.cover, n = cloudWord(m.genus);
    if (m.anvil) s = night ? "Under the anvil of a cumulonimbus: few stars." : "Under the anvil of a cumulonimbus.";
    else if (m.genus === "Cs") s = c > 0.75 ? (night ? "A thin veil of cirrostratus over the stars." : "A thin, milky veil of cirrostratus.") : "Cirrostratus over part of the sky.";
    else if (c > 0.75) s = `${cap(n)} across most of the sky.`;
    else if (c > 0.3) s = night ? `Mostly clear, with some ${n}.` : `${m.genus === "Ci" ? "Wisps" : "Ripples"} of ${n}, high in the blue.`;
    else s = `${night ? "Mostly" : "Nearly"} clear, with ${m.genus === "Ci" ? "a few wisps" : "a little"} ${m.genus === "Ci" ? "of " : ""}${n}.`;
  }
  if (kind === "virga") s += " Virga: the rain dries up on its way down.";
  return s;
}
export const compass8 = (az) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((az % 360) + 360) % 360 / 45) % 8];
export const dirWord = (az) => ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(((az % 360) + 360) % 360 / 45) % 8];
export const upWord = (el) => (el < 4 ? "On the horizon" : el < 20 ? "Low" : el < 50 ? "Halfway up" : el < 75 ? "High" : "Nearly overhead");
export const duration = (s) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };

// the colour of the sky for the day strip: by the sun's height, greyed by cloud
const TINT = [[-18, 7, 10, 24], [-12, 14, 20, 46], [-7, 36, 44, 92], [-3.5, 96, 78, 126], [-0.5, 222, 124, 92], [3, 244, 186, 124], [8, 158, 192, 226], [20, 92, 154, 226], [60, 62, 130, 220]];
export function skyTint(el, cloud = 0) {
  let i = 0;
  while (i < TINT.length - 2 && el > TINT[i + 1][0]) i++;
  const a = TINT[i], b = TINT[i + 1], u = clamp((el - a[0]) / (b[0] - a[0]), 0, 1);
  const c = [1, 2, 3].map((k) => lerp(a[k], b[k], u));
  const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], g = [l * 0.92, l * 0.95, l * 1.02];
  return `rgb(${c.map((x, k) => Math.round(lerp(x, g[k], clamp(cloud, 0, 1) * 0.78))).join(",")})`;
}

const MOONS = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
export function moonName(m) {
  const a = Math.acos(clamp(1 - 2 * m.illum, -1, 1)) / Math.PI;      // 0 new .. 1 full
  const i = a < 0.07 ? 0 : a > 0.93 ? 4 : Math.abs(a - 0.5) < 0.07 ? (m.waxing ? 2 : 6) : a < 0.5 ? (m.waxing ? 1 : 7) : m.waxing ? 3 : 5;
  return MOONS[i];
}
export const PLANET = {
  Mercury: "The smallest planet and the closest to the sun, so it is only ever seen low in the twilight. Many people never notice it.",
  Venus: "The brightest thing in the night sky after the moon: thick white clouds reflect most of the sunlight that hits them. It is always near the sun, so look after sunset or before sunrise.",
  Mars: "Look for the steady orange point. The color is rust: iron in its dust.",
  Jupiter: "The biggest planet. Steady binoculars show up to four of its moons as tiny dots in a line.",
  Saturn: "A steady, pale gold point. Any small telescope shows its rings.",
};
