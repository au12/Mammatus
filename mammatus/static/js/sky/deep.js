// What there is to see through a telescope: how the planets and the Moon are turned toward us and lit at a moment, where
// Jupiter's moons and Titan stand, and eight showpieces among the stars with the photographs of them. Only facts here;
// scope.js draws them. The formulas are the Astronomical Union's (rotation) and Meeus's (moons of Jupiter), checked
// against JPL's Horizons (tests/test_frontend.py).
import { bodies } from "./astro.js";

const D = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
export const dirEq = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
const J2000 = (date) => date.getTime() / 86400000 + 2440587.5 - 2451545;

// ------------------------------------------------------------------ the planets as globes
// pole (right ascension, declination), the turn of its prime meridian W = w0 + w1 * days, radius (km), flattening
const GLOBES = {
  Venus: { pole: [272.76, 67.16], w: [160.20, -1.4813688], km: 6051.8, f: 0 },
  Mars: { pole: [317.681, 52.887], w: [176.630, 350.89198226], km: 3396.2, f: 0.00589 },
  Jupiter: { pole: [268.057, 64.495], w: [284.95, 870.5360000], km: 71492, f: 0.06487 },
  Saturn: { pole: [40.589, 83.537], w: [38.90, 810.7939024], km: 60268, f: 0.09796 },
};
const AU = 149597870.7;

// One of them at a moment: { dir (toward it, equatorial), dist (au), size (its diameter in degrees), axes (its own x, prime
// meridian; y; z, north pole; as equatorial directions), sun (from it toward the sun), lat (of the spot facing us), lit }
export function globeAt(name, date) {
  const G = GLOBES[name], q = bodies(date)[name], d = J2000(date) - q.dist * 0.0057755;
  const z = dirEq(...G.pole), n = dirEq(G.pole[0] + 90, 0), m = cross3(z, n), w = (G.w[0] + G.w[1] * d) * D;
  const x = n.map((v, i) => v * Math.cos(w) + m[i] * Math.sin(w)), y = cross3(z, x), toUs = q.dir.map((v) => -v);
  const lon = Math.atan2(dot(toUs, y), dot(toUs, x)) / D;
  return { name, dir: q.dir, dist: q.dist, size: 2 * Math.asin(G.km / (q.dist * AU)) / D, f: G.f, axes: [x, y, z], sun: q.sun, lat: Math.asin(dot(toUs, z)) / D, lon: (lon + 360) % 360, lit: (1 + dot(toUs, q.sun)) / 2 };
}
// the Moon: its north is taken to be the ecliptic's (it is within a degree and a half), and the face it shows the mean one
export function moonAt(date, dir, dist) {
  const e = 23.439 * D, z0 = [0, -Math.sin(e), Math.cos(e)], x = dir.map((v) => -v), z = unit(z0.map((v, i) => v - x[i] * dot(z0, x)));
  const sun = bodies(date).sun;
  return { name: "Moon", dir, size: 2 * Math.asin(1737.4 / dist) / D, f: 0, axes: [x, cross3(z, x), z], sun, lit: (1 + dot(x, sun)) / 2 };
}

// Jupiter's four big moons: [{ name, x (west of its middle), y (north), z (toward us), in radii of Jupiter }]
export function moonsOfJupiter(date) {
  const s = (a) => Math.sin(a * D), c = (a) => Math.cos(a * D), d = J2000(date) + 69 / 86400;
  const V = 172.74 + 0.00111588 * d, M = 357.529 + 0.9856003 * d, N = 20.020 + 0.0830853 * d + 0.329 * s(V), J = 66.115 + 0.9025179 * d - 0.329 * s(V);
  const A = 1.915 * s(M) + 0.020 * s(2 * M), B = 5.555 * s(N) + 0.168 * s(2 * N), K = J + A - B;
  const R = 1.00014 - 0.01671 * c(M) - 0.00014 * c(2 * M), r = 5.20872 - 0.25208 * c(N) - 0.00611 * c(2 * N), far = Math.sqrt(r * r + R * R - 2 * r * R * c(K));
  const psi = Math.asin(R / far * s(K)) / D, lam = 34.35 + 0.083091 * d + 0.329 * s(V) + B, DS = 3.12 * s(lam + 42.8);
  const DE = DS - 2.22 * s(psi) * c(lam + 22) - 1.30 * (r - far) / far * s(lam - 100.5), q = d - far / 173;
  let u1 = 163.8069 + 203.4058646 * q + psi - B, u2 = 358.4140 + 101.2916335 * q + psi - B, u3 = 5.7176 + 50.2345180 * q + psi - B, u4 = 224.8092 + 21.4879800 * q + psi - B;
  const G = 331.18 + 50.310482 * q, H = 87.45 + 21.569231 * q, a = 2 * (u1 - u2), b = 2 * (u2 - u3);
  u1 += 0.473 * s(a); u2 += 1.065 * s(b); u3 += 0.165 * s(G); u4 += 0.843 * s(H);
  return [["Io", u1, 5.9057 - 0.0244 * c(a), 5.0], ["Europa", u2, 9.3966 - 0.0882 * c(b), 5.3], ["Ganymede", u3, 14.9883 - 0.0216 * c(G), 4.6], ["Callisto", u4, 26.3627 - 0.1939 * c(H), 5.7]]
    .map(([name, u, rr, mag]) => ({ name, x: rr * s(u), y: -rr * c(u) * s(DE), z: rr * c(u), mag }));
}
// Titan, the same way, in radii of Saturn. (Its period, and where it stood in January 2027, from JPL.)
export function titan(date, g) {
  const u = TITAN.u0 + 360 / 15.945421 * ((date.getTime() / 1000 - TITAN.t0) / 86400 - g.dist * 0.0057755), e = 0.0288, M = (u - TITAN.peri) * D, v = u + (2 * e * Math.sin(M) + 1.25 * e * e * Math.sin(2 * M)) / D, r = 20.27 * (1 - e * Math.cos(M));
  // (its longitude in the plane of the rings, from where that plane crosses the equator)
  const z = g.axes[2], n = unit([-z[1], z[0], 0]), m = cross3(z, n), p = n.map((x, i) => r * (x * Math.cos(v * D) + m[i] * Math.sin(v * D)));
  return { name: "Titan", eq: p, mag: 8.5 };
}
export const TITAN = { t0: 1798243200, u0: 35.14, peri: 220 };

// ------------------------------------------------------------------ eight showpieces
// at: right ascension and declination (degrees) of the thing; size: how large it looks; stops: the height of the picture,
// first look and closer. photo: { src, at (its middle), w, h (degrees), north (how far north lies left of straight up) }
export const SHOW = [
  { id: "orion", name: "Orion Nebula", at: [83.82, -5.39], size: 0.6, mag: 4, stops: [0.72, 0.3], say: "Stars are being born in this cloud, 1,300 light-years away.",
    more: "The four hot young stars at its heart make the gas glow. By eye it is the fuzzy middle star of Orion's sword.", photo: [{ src: "orion", at: [83.8222, -5.3910], w: 0.5915, h: 0.5683, north: 0 }], credit: "ESO/Igor Chekalin" },
  { id: "pleiades", name: "Pleiades", at: [56.75, 24.12], size: 1.2, mag: 1.6, stops: [1.15, 0.5], say: "The Seven Sisters: young stars, still in a veil of blue dust.",
    more: "They are 440 light-years away and about 100 million years old. The dinosaurs saw them shine for the first time.", photo: [{ src: "pleiades", at: [56.5544, 24.1101], w: 1.1447, h: 0.8355, north: -90.7 }], credit: "NOIRLab/NSF/AURA/T.A. Rector, R. Cool and WIYN" },
  { id: "andromeda", name: "Andromeda Galaxy", at: [10.68, 41.27], size: 3, mag: 3.4, stops: [2.9, 1.1], say: "A trillion stars, two and a half million light-years away.",
    more: "It is the farthest thing most people can see with their own eyes: the light you see set out before there were humans.", photo: [{ src: "andromeda", at: [10.7523, 41.2609], w: 3.8, h: 3.0, north: 1.9 }], credit: "NASA, ESA, Digitized Sky Survey 2 (Davide De Martin)" },
  { id: "eagle", name: "Eagle Nebula", at: [274.70, -13.81], size: 0.5, mag: 6, stops: [0.62, 0.105], say: "The Pillars of Creation stand at its heart.",
    more: "Columns of gas and dust several light-years tall, where new stars form. Closer still, the Hubble telescope's own picture of them.",
    photo: [{ src: "eagle", at: [274.7001, -13.8200], w: 0.5347, h: 0.5347, north: 0 }, { src: "pillars", at: [274.7197, -13.8394], w: 0.0755, h: 0.0787, north: 35.0 }], credit: "ESO; the pillars: NASA, ESA/Hubble and the Hubble Heritage Team" },
  { id: "ring-nebula", name: "Ring Nebula", at: [283.396, 33.029], size: 0.024, mag: 8.8, stops: [0.048, 0.027], say: "What a star like the sun leaves behind when it dies.",
    more: "A shell of glowing gas, thrown off by the small white star in its middle, some 2,500 light-years away.", photo: [{ src: "ring-nebula", at: [283.3967, 33.0289], w: 0.0350, h: 0.0350, north: 11.7 }], credit: "NASA, ESA and C. Robert O'Dell (Vanderbilt University)" },
  { id: "whirlpool", name: "Whirlpool Galaxy", at: [202.47, 47.20], size: 0.18, mag: 8.4, stops: [0.2, 0.09], say: "Two galaxies in a slow collision.",
    more: "The small one has been pulling at the arms of the large one for hundreds of millions of years. The pink spots are new stars lighting up their gas.", photo: [{ src: "whirlpool", at: [202.4681, 47.2132], w: 0.1593, h: 0.1107, north: -91.9 }], credit: "NASA, ESA, S. Beckwith (STScI) and the Hubble Heritage Team (STScI/AURA)" },
  { id: "carina", name: "Carina Nebula", at: [161.27, -59.80], size: 2, mag: 1, stops: [1.2, 0.45], say: "One of the largest nurseries of stars in our galaxy.",
    more: "Four times as wide as the Orion Nebula and 7,500 light-years away. One of its stars, Eta Carinae, may explode any time in the next million years.", photo: [{ src: "carina", at: [161.2738, -59.8632], w: 1.0303, h: 1.1057, north: 0 }], credit: "ESO, VPHAS+ Consortium/Cambridge Astronomical Survey Unit" },
  { id: "tarantula", name: "Tarantula Nebula", at: [84.68, -69.10], size: 0.6, mag: 5, stops: [1.0, 0.4], say: "In a small galaxy next door, 160,000 light-years away.",
    more: "If it were as near as the Orion Nebula, it would cast shadows at night. It is the bright spot in the Large Magellanic Cloud.", photo: [{ src: "tarantula", at: [84.7517, -69.4417], w: 0.9902, h: 0.9940, north: 0 }], credit: "ESO" },
];

// the middle of a photograph and which way its top and its right side point, among the stars
export function photoFrame(p) {
  const [ra, dec] = p.at, c = dirEq(ra, dec), N = dirEq(ra, dec + 90), E = [-Math.sin(ra * D), Math.cos(ra * D), 0], q = p.north * D;
  const up = N.map((v, i) => v * Math.cos(q) - E[i] * Math.sin(q)), right = N.map((v, i) => -v * Math.sin(q) - E[i] * Math.cos(q));
  return { c, up, right, x: Math.tan(p.w / 2 * D), y: Math.tan(p.h / 2 * D) };
}

// names on the Moon: longitude and latitude (degrees) on its face
export const ON_THE_MOON = [["Sea of Rains", -17, 34], ["Sea of Serenity", 17.5, 28], ["Sea of Tranquility", 31, 8.5], ["Sea of Crises", 59, 17], ["Ocean of Storms", -54, 16], ["Sea of Clouds", -16.6, -21], ["Tycho", -11.4, -43.3], ["Copernicus", -20.1, 9.6], ["Apollo 11", 23.47, 0.67]];
