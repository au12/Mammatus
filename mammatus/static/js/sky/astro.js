// Sun and moon for a place and time: direction in the local sky, moon phase, atmospheric colour.
// Low-precision formulas (Astronomical Almanac / Meeus): about 0.01 deg for the sun, 0.3 deg for the moon.

const D = Math.PI / 180;
const wrap360 = (a) => ((a % 360) + 360) % 360;

function daysJ2000(date) { return date.getTime() / 86400000 + 2440587.5 - 2451545.0; }

function gmstDeg(d) { return wrap360(280.46061837 + 360.98564736629 * d); }

// right ascension / declination (deg) -> local azimuth (deg from north, clockwise) and elevation (deg)
function toHorizontal(ra, dec, lat, lon, d) {
  const H = (gmstDeg(d) + lon - ra) * D;
  const phi = lat * D, de = dec * D;
  const sinEl = Math.sin(phi) * Math.sin(de) + Math.cos(phi) * Math.cos(de) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(H) * Math.cos(de), Math.cos(phi) * Math.sin(de) - Math.sin(phi) * Math.cos(de) * Math.cos(H));
  return { az: wrap360(az / D), el: el / D };
}

function eclToEq(lam, beta, d) {
  const eps = (23.439 - 0.0000004 * d) * D;
  const l = lam * D, b = beta * D;
  const ra = Math.atan2(Math.sin(l) * Math.cos(eps) - Math.tan(b) * Math.sin(eps), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(eps) + Math.cos(b) * Math.sin(eps) * Math.sin(l));
  return { ra: wrap360(ra / D), dec: dec / D };
}

function sunEcliptic(d) {
  const L = wrap360(280.460 + 0.9856474 * d);
  const g = wrap360(357.528 + 0.9856003 * d) * D;
  return { lam: wrap360(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)), dist: 1.00014 - 0.01671 * Math.cos(g) };
}

export function sun(date, lat, lon) {
  const d = daysJ2000(date);
  const { lam } = sunEcliptic(d);
  const { ra, dec } = eclToEq(lam, 0, d);
  const h = toHorizontal(ra, dec, lat, lon, d);
  // refraction lifts the sun near the horizon (Saemundsson)
  const r = h.el > -1.5 ? 1.02 / Math.tan((h.el + 10.3 / (h.el + 5.11)) * D) / 60 : 0;
  return { az: h.az, el: h.el + r, lam };
}

export function moon(date, lat, lon) {
  const d = daysJ2000(date);
  const L = wrap360(218.316 + 13.176396 * d);
  const M = wrap360(134.963 + 13.064993 * d) * D;
  const F = wrap360(93.272 + 13.229350 * d) * D;
  const Ms = wrap360(357.529 + 0.98560028 * d) * D;
  const Dm = wrap360(297.850 + 12.190749 * d) * D;
  const lam = L + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * Dm - M) + 0.658 * Math.sin(2 * Dm) - 0.186 * Math.sin(Ms) + 0.214 * Math.sin(2 * M);
  const beta = 5.128 * Math.sin(F);
  const dist = 385001 - 20905 * Math.cos(M);
  const { ra, dec } = eclToEq(lam, beta, d);
  const h = toHorizontal(ra, dec, lat, lon, d);
  // topocentric parallax (about a degree at the horizon)
  const par = Math.asin(6378.14 / dist) / D;
  const el = h.el - par * Math.cos(h.el * D);
  const s = sunEcliptic(d);
  const cpsi = Math.cos(beta * D) * Math.cos((lam - s.lam) * D);
  const illum = (1 - cpsi) / 2;
  const waxing = wrap360(lam - s.lam) < 180;
  return { az: h.az, el, illum, waxing, dist };
}

// unit vector in the scene frame (x east, y north, z up)
export function dirOf(az, el) {
  const a = az * D, e = el * D;
  return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
}

// Colour of sunlight after the atmosphere, for a sun at elevation el (deg) seen from altitude zKm.
// Rayleigh + aerosol + ozone optical depths along an air-mass path (Kasten & Young), normalized to noon.
const BETA_R = [5.8e-3, 13.5e-3, 33.1e-3];   // per km at sea level, 680/550/440 nm
const BETA_M = [3.5e-3, 4.4e-3, 5.8e-3];     // haze, per unit of the renderer's u_mie
const BETA_O = [0.65e-3, 1.881e-3, 0.085e-3];
export function sunlight(el, zKm = 0, mie = 9) {
  const e = Math.max(el, -2.5);
  const am = 1 / (Math.sin(Math.max(e, -1.0) * D + 1e-4) + 0.50572 * Math.pow(Math.max(e + 6.07995, 0.1), -1.6364));
  const hr = 8.0 * Math.exp(-zKm / 8.0), hm = 1.2 * Math.exp(-zKm / 1.2);
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const tau = (BETA_R[i] * hr + BETA_M[i] * mie * hm + BETA_O[i] * 6.5) * Math.min(am, 40);
    out[i] = Math.exp(-tau);
  }
  // the sun dips below the local horizon: fade over its own disc, a little lower from altitude
  const dip = Math.sqrt(2 * Math.max(zKm, 0) / 6371) / D;
  const vis = smooth(-0.6 - dip, 0.4 - dip, el);
  return out.map((x) => x * vis);
}

export function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A single "how bright is it" number from the sun and moon, used for exposure and for the night look.
export function daylight(sunEl) { return smooth(-12, 6, sunEl); }

// ---------------------------------------------------------------- planets
// JPL's approximate elements (Standish, good for 1800-2050): a, e, i, L, long. of perihelion, long. of node at
// J2000 and their change per century. Good to a few hundredths of a degree for the planets you can see.
const PLANETS = {
  Mercury: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  Venus: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
  Earth: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  Mars: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  Jupiter: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  Saturn: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
};
// magnitude at 1 au from both, and what the phase angle takes off it; colour temperature to draw it with
const LOOKS = {
  Mercury: [(i) => -0.42 + 0.0380 * i - 0.000273 * i * i + 0.000002 * i * i * i, 5600],
  Venus: [(i) => -4.40 + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i * i * i, 6600],
  Mars: [(i) => -1.52 + 0.016 * i, 3000],
  Jupiter: [(i) => -9.40 + 0.005 * i, 5600],
  Saturn: [(i) => -8.88 - 0.4, 5000],
};
function heliocentric(name, T) {
  const p = PLANETS[name], v = (k) => p[k] + p[k + 6] * T;
  const a = v(0), e = v(1), inc = v(2) * D, L = v(3), w = v(4), node = v(5) * D;
  const M = wrap360(L - w) * D, om = w * D - node;
  let E = M + e * Math.sin(M);
  for (let k = 0; k < 6; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const co = Math.cos(om), so = Math.sin(om), cn = Math.cos(node), sn = Math.sin(node), ci = Math.cos(inc), si = Math.sin(inc);
  return [(co * cn - so * sn * ci) * x + (-so * cn - co * sn * ci) * y, (co * sn + so * cn * ci) * x + (-so * sn + co * cn * ci) * y, so * si * x + co * si * y];
}
// the planets you can see without a telescope: where they stand, how bright, and their equatorial direction
export function planets(date, lat, lon) {
  const d = daysJ2000(date), T = d / 36525, eps = 23.43928 * D;
  const E = heliocentric("Earth", T), R = Math.hypot(...E);
  return Object.keys(LOOKS).map((name) => {
    const P = heliocentric(name, T), g = P.map((x, i) => x - E[i]);
    const r = Math.hypot(...P), dist = Math.hypot(...g);
    const phase = Math.acos(Math.max(-1, Math.min(1, (r * r + dist * dist - R * R) / (2 * r * dist)))) / D;
    const q = [g[0], g[1] * Math.cos(eps) - g[2] * Math.sin(eps), g[1] * Math.sin(eps) + g[2] * Math.cos(eps)].map((x) => x / dist);
    const h = toHorizontal(wrap360(Math.atan2(q[1], q[0]) / D), Math.asin(q[2]) / D, lat, lon, d);
    return { name, dir: q, az: h.az, el: h.el, mag: LOOKS[name][0](phase) + 5 * Math.log10(r * dist), temp: LOOKS[name][1], dist };
  });
}

// The same planets by themselves, with the sun: { Venus: { dir (toward it, equatorial), dist, sun (from it toward the sun) }, ..., sun }
export function bodies(date) {
  const d = daysJ2000(date), T = d / 36525, eps = 23.43928 * D, eq = (g, l) => [g[0] / l, (g[1] * Math.cos(eps) - g[2] * Math.sin(eps)) / l, (g[1] * Math.sin(eps) + g[2] * Math.cos(eps)) / l];
  const E = heliocentric("Earth", T), out = { sun: eq(E.map((x) => -x), Math.hypot(...E)) };
  for (const name of Object.keys(LOOKS)) {
    const P = heliocentric(name, T), g = P.map((x, i) => x - E[i]), dist = Math.hypot(...g);
    out[name] = { dir: eq(g, dist), dist, sun: eq(P.map((x) => -x), Math.hypot(...P)) };
  }
  return out;
}
// the direction of the moon among the stars, as seen from the middle of the Earth, and its distance (km)
export function moonEq(date) {
  const d = daysJ2000(date), M = wrap360(134.963 + 13.064993 * d) * D, F = wrap360(93.272 + 13.229350 * d) * D, Ms = wrap360(357.529 + 0.98560028 * d) * D, Dm = wrap360(297.850 + 12.190749 * d) * D;
  const lam = 218.316 + 13.176396 * d + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * Dm - M) + 0.658 * Math.sin(2 * Dm) - 0.186 * Math.sin(Ms) + 0.214 * Math.sin(2 * M);
  const { ra, dec } = eclToEq(lam, 5.128 * Math.sin(F), d);
  return { dir: equatorial(ra, dec), dist: 385001 - 20905 * Math.cos(M) };
}

// where something fixed among the stars stands (right ascension, declination in degrees)
export function horizontal(ra, dec, date, lat, lon) { return toHorizontal(ra, dec, lat, lon, daysJ2000(date)); }
export function equatorial(ra, dec) { const a = ra * D, e = dec * D; return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)]; }

// the next time the sun crosses an elevation after t (s since 1970), rising or setting; null within a day of never
export function sunCrossing(t, lat, lon, el, rising, span = 86400 * 1.05) {
  const at = (x) => sun(new Date(x * 1000), lat, lon).el - el;
  const step = 600;
  let a = t, fa = at(a);
  for (let x = t + step; x <= t + span; x += step) {
    const f = at(x);
    if (rising ? fa < 0 && f >= 0 : fa >= 0 && f < 0) {
      let lo = a, hi = x;
      for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2; if ((at(m) < 0) === rising) lo = m; else hi = m; }
      return (lo + hi) / 2;
    }
    a = x; fa = f;
  }
  return null;
}
