// The trees of the Sky view: what they are made of, and where they stand.
//
// A tree is a few thousand clumps of leaves, sprays of needles or fronds on a trunk, worked out once and drawn into a
// set of small pictures (ground-gl.js, TREEPIC). The woods are then planted from the satellite picture: where it is
// the green of leaves there are trees, in the greens it shows, as thick as it shows them. They are planted once for
// a place and stay put.
import { TREES, BARE } from "./terrain.js";
export const MODELS = 8;            // 0..3 rounded broadleaf trees, 4..6 conifers, 7 a palm
const rng = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Each part is 12 numbers: where (3, in tree heights) and how wide, which way it faces and how bright, turned by,
// how long, kind (0 leaves, 1 needles, 2 wood, 3 frond), a seed
export function treeParts(model) {
  const R = rng(0x7a11 + model * 977), out = [];
  const put = (p, w, n, lum, turn, len, kind) => out.push(p[0], p[1], p[2], w, n[0], n[1], n[2], lum, turn, len, kind, R());
  const stick = (a, b, w, lum) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d); put([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], w, norm(d), lum, 0, l / 2, 2); };
  if (model < 4) {
    // [crown's middle, its half-width, half-height, how many heads of leaves, how loose they stand]
    const [cz, rw, rh, many, loose] = [[0.575, 0.40, 0.42, 21, 0.24], [0.56, 0.25, 0.43, 17, 0.22], [0.60, 0.43, 0.34, 23, 0.30], [0.60, 0.32, 0.39, 13, 0.34]][model];
    const p1 = R() * 6.283, p2 = R() * 6.283, girth = (a) => 1 + 0.13 * Math.sin(2 * a + p1) + 0.10 * Math.sin(3 * a + p2);
    stick([0, 0, 0], [0.012, 0, cz], 0.017, 0.30);
    const heads = [];
    for (let i = 0; i < many; i++) {
      // spread over the crown, some well out and some drawn in: no crown is a ball
      const t = (i + 0.5) / many, el = Math.asin(1 - 1.72 * t), az = i * 2.39996 + R() * 0.9, k = 0.62 + loose * (R() - 0.35), g = girth(az);
      heads.push([Math.cos(el) * Math.cos(az) * rw * k * g, Math.cos(el) * Math.sin(az) * rw * k * g, cz + Math.sin(el) * rh * k + 0.05 * (R() - 0.5), (0.34 + 0.24 * R()) * Math.min(rw, rh)]);
    }
    for (const h of heads) stick([0, 0, 0.14 + 0.35 * R()], [h[0] * 0.8, h[1] * 0.8, h[2] - 0.02], 0.006, 0.24);
    for (const h of heads) {
      const n = Math.round(80 + 820 * h[3]);
      for (let i = 0; i < n; i++) {
        const u = R() * 2 - 1, a = R() * 6.283, s = Math.sqrt(1 - u * u), d = [s * Math.cos(a), s * Math.sin(a), u], stray = R() < 0.09 ? 0.16 : 0, r = h[3] * (0.60 + 0.42 * Math.sqrt(R()) + stray);
        const p = [h[0] + d[0] * r, h[1] + d[1] * r, h[2] + d[2] * r * 0.86];
        const e = [p[0] / rw, p[1] / rw, (p[2] - cz) / rh], out_ = Math.min(1.15, Math.hypot(...e));
        // dark between the heads and underneath, bright on top of each
        const sky = 0.5 + 0.5 * d[2], ao = Math.max(0, (out_ - 0.36) / 0.60);
        const lum = (0.12 + 0.88 * Math.min(1, ao)) * (0.30 + 0.70 * sky * (0.55 + 0.45 * sky)) * (0.66 + 0.34 * Math.min(1, Math.max(0, e[2] * 0.5 + 0.6))) * (0.82 + 0.36 * R());
        put(p, 0.021 + 0.014 * R(), norm([d[0] * 0.9 + e[0] * 0.55, d[1] * 0.9 + e[1] * 0.55, d[2] * 0.9 + e[2] * 0.5]), lum, R() * 6.283, 1, 0);
      }
    }
  } else if (model < 7) {
    const [w, droop, bare] = [[0.185, 0.42, 0.05], [0.145, 0.26, 0.09], [0.22, 0.10, 0.24]][model - 4];
    stick([0, 0, 0], [0, 0, bare + 0.04], 0.012, 0.28);
    for (let z = bare; z < 0.985;) {
      const t = (z - bare) / (1 - bare), rad = w * Math.pow(1 - t, model === 6 ? 0.62 : 0.86) * (0.86 + 0.24 * R()) + 0.010, n = Math.round(7 + 9 * (1 - t));
      const a0 = R() * 6.283;
      for (let i = 0; i < n; i++) {
        const a = a0 + i / n * 6.283 + (R() - 0.5) * 0.5, L = rad * (0.75 + 0.4 * R()), dz = -droop * L * (0.6 + 0.8 * R()) + (t > 0.85 ? 0.6 * L : 0);
        const ax = norm([Math.cos(a) * L, Math.sin(a) * L, dz]);
        // the outer half of a bough carries the needles that show; a second, darker spray fills in behind it
        put([Math.cos(a) * L * 0.62, Math.sin(a) * L * 0.62, z + dz * 0.62], 0.026 + 0.15 * L, ax, (0.42 + 0.36 * t) * (0.62 + 0.75 * R() * R()) + 0.06, 0, L * 0.48, 1);
        put([Math.cos(a + 0.25) * L * 0.32, Math.sin(a + 0.25) * L * 0.32, z + dz * 0.3 - 0.004], 0.026 + 0.14 * L, ax, 0.13 + 0.10 * t, 0, L * 0.42, 1);
      }
      z += 0.018 + 0.022 * (1 - t);
    }
  } else {
    // a trunk that leans, and a head of fronds
    const top = [0.07, 0.03, 0.80];
    let p = [0, 0, 0];
    for (let i = 1; i <= 7; i++) { const t = i / 7, q = [top[0] * t * t, top[1] * t * t, top[2] * t]; stick(p, q, 0.016 - 0.005 * t, 0.55); p = q; }
    for (let i = 0; i < 26; i++) {
      const a = i * 2.39996, e0 = 1.25 - 1.75 * (i / 26) + (R() - 0.5) * 0.3, L = 0.30 * (0.85 + 0.3 * R());
      let q = top;
      for (let k = 0; k < 4; k++) {
        const el = e0 - k * 0.42, d = [Math.cos(a) * Math.cos(el), Math.sin(a) * Math.cos(el), Math.sin(el)], l = L / 4;
        const m = [q[0] + d[0] * l / 2, q[1] + d[1] * l / 2, q[2] + d[2] * l / 2];
        put(m, 0.052 * Math.sin(Math.PI * (k + 0.9) / 4.6) + 0.006, d, (0.45 + 0.45 * Math.max(0, Math.sin(el) * 0.5 + 0.6)) * (0.8 + 0.3 * R()), 0, l * 0.56, 3);
        q = [q[0] + d[0] * l, q[1] + d[1] * l, q[2] + d[2] * l];
      }
    }
  }
  return new Float32Array(out);
}

// ------------------------------------------------------------------ planting
const EARTH = 6371;
const hash = (i, j, k) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The satellite pictures as numbers: how wooded, and what colour, at (x, y) km from the point. The picture that covers
// all of the planted country says where its woods are (dark, and the green of leaves); the finer one inside it, which
// may have been taken in another season, only keeps trees off its bright roofs and roads, and adds single ones.
export class Woods {
  constructor(pics, halves, gains, lat, cover = null) {
    this.cover = cover;
    if (cover) {
      // which squares of a quarter of a kilometre have trees in or beside them (there is a tree line, and there are deserts:
      // a dark spot in the picture is a tree only where trees are)
      const n = 32, near = (this.near = new Float32Array(n * n)), own = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let s = 0; for (let b = 0; b < 5; b++) for (let a = 0; a < 5; a++) s += cover.at((i + (a + 0.5) / 5) / 4 - 4, (j + (b + 0.5) / 5) / 4 - 4, TREES); own[j * n + i] = s / 25; }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let m = 0; for (let b = Math.max(0, j - 1); b <= Math.min(n - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(n - 1, i + 1); a++) m = Math.max(m, own[b * n + a]); near[j * n + i] = m; }
    }
    this.tl = Math.tan(lat * Math.PI / 180);
    const read = (k) => { const cv = pics[k]; if (!cv) return null; const n = cv.width; return { n, half: halves[k], g: gains[k], px: cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, n, n).data, r: Math.max(0, Math.round(0.003 / (2 * halves[k] / n))) }; };
    this.fine = read(0);
    this.wide = [1, 2, 3, 4, 5].map((k) => (pics[k] ? k : -1)).filter((k) => k >= 0).slice(0, 1).map(read)[0] || null;
    this.c = [0, 0, 0, 0, 0];
    // (what stands out as bright in the finer picture, against the run of it)
    this.mean = 0.03;
    if (this.fine) { let l = 0, n = 0; const H = this.fine.half; for (let j = -9; j <= 9; j++) for (let i = -9; i <= 9; i++) { l += Math.log(this.look(this.fine, i / 10 * H, j / 10 * H)[3] + 0.002); n++; } this.mean = Math.exp(l / n); }
  }

  // the light a picture says the ground at (x, my) sends back: r, g, b, its brightness, and how green it is
  look(P, x, my) {
    const { n, px, half, r, g } = P, out = this.c;
    const cx = Math.floor((x / (2 * half) + 0.5) * n), cy = Math.floor((0.5 - my / (2 * half)) * n);
    let a = 0, b = 0, c = 0, w = 0;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const o = (Math.min(n - 1, Math.max(0, cy + j)) * n + Math.min(n - 1, Math.max(0, cx + i))) * 4;
      const u = px[o] / 255, v = px[o + 1] / 255, z = px[o + 2] / 255;
      a += u * u * (0.35 + 0.65 * u); b += v * v * (0.35 + 0.65 * v); c += z * z * (0.35 + 0.65 * z); w++;
    }
    a = a / w * g[0]; b = b / w * g[1]; c = c / w * g[2];
    const l = 0.30 * a + 0.59 * b + 0.11 * c;
    out[0] = a; out[1] = b; out[2] = c; out[3] = l; out[4] = (b - 0.55 * a - 0.45 * c) / (l + 0.004);
    return out;
  }

  // [wooded 0..1, r, g, b (reflected light)]
  at(x, y, out) {
    const d = y / EARTH, my = y + EARTH * (0.5 * this.tl * d * d), far = Math.max(Math.abs(x), Math.abs(my));
    const P = this.wide, F = this.fine;
    out[0] = 0;
    if (P && far < P.half * 0.97) {
      const c = this.look(P, x, my);
      out[0] = sm(0.05, 0.25, c[4]) * (1 - sm(0.024, 0.052, c[3]));
      out[1] = c[0]; out[2] = c[1]; out[3] = c[2];
    }
    if (F && far < F.half * 0.97) {
      const c = this.look(F, x, my), edge = 1 - sm(0.86, 0.97, far / F.half);
      const single = sm(0.12, 0.35, c[4]) * (1 - sm(0.022, 0.046, c[3]));
      if (!P) { out[0] = single; out[1] = c[0]; out[2] = c[1]; out[3] = c[2]; }
      else out[0] = Math.max(out[0] * (1 - edge * sm(1.7, 2.8, c[3] / this.mean) * sm(0.035, 0.06, c[3])), single * 0.9 * edge);
    }
    if (this.cover) {
      // where the map has trees, as thick as the picture is dark there; elsewhere only what stands singly, and only
      // where there are trees at all
      const c = this.cover, t = c.at(x, y, TREES), i = Math.min(31, Math.max(0, Math.floor((x + 4) * 4))), j = Math.min(31, Math.max(0, Math.floor((y + 4) * 4)));
      const some = sm(0.004, 0.05, this.near[j * 32 + i]) * (1 - c.at(x, y, BARE));
      out[0] = Math.max(t * (0.62 + 0.38 * out[0]), out[0] * 0.55 * some * (1 - sm(0.2, 0.6, t)));
    }
    return out;
  }
}

// Trees for the country within `reach` km: { n, tree: Float32Array(4n), tint: Uint8Array(4n), parts: [first, count] of
// each bearing }. `dry(x, y)`: is there ground to stand on (not sea, not a lake). A little at a time (generator).
export function* plant(woods, { reach, cell, tall, cone, palms, dry, seed = 1 }) {
  const max = Math.ceil(Math.PI * reach * reach / (cell * cell) * 1.1), tree = new Float32Array(max * 4), tint = new Uint8Array(max * 4);
  const m = Math.ceil(reach / cell), q = [0, 0, 0, 0], q2 = [0, 0, 0, 0];
  let n = 0;
  for (let j = -m; j <= m; j++) {
    for (let i = -m; i <= m; i++) {
      const x = (i + 0.5 * (j & 1) + 0.80 * (hash(i, j, seed) - 0.5)) * cell, y = (j + 0.80 * (hash(i, j, seed + 1) - 0.5)) * cell, r = Math.hypot(x, y);
      if (r > reach || r < 0.13 || n >= max) continue;
      // (a clearing round whoever is looking, its edge as uneven as a wood's is)
      const wob = 0.05 * Math.sin(x * 31 + 2 * Math.sin(y * 23)) + 0.03 * Math.sin(y * 57 + 1.7);
      const open = sm(0.15, 0.25, r + wob);
      if (open <= 0) continue;
      woods.at(x, y, q);
      const h1 = hash(i, j, seed + 2), stand = q[0] * open;
      if (stand < 0.04 || h1 * 0.94 > stand || !dry(x, y)) continue;
      // how close the others stand: its neighbours' ground
      let close = 0;
      for (let k = 0; k < 4; k++) close += woods.at(x + (k & 1 ? 0.022 : -0.022), y + (k & 2 ? 0.022 : -0.022), q2)[0];
      close /= 4;
      const h2 = hash(i, j, seed + 3), h3 = hash(i, j, seed + 4), h4 = hash(i, j, seed + 5);
      const palm = palms > h4, needle = !palm && (cone > h4);
      const model = palm ? 7 : needle ? 4 + Math.floor(h2 * 2.999) : Math.floor(h2 * 3.999);
      const size = (0.62 + 0.38 * h3) * (0.72 + 0.28 * sm(0.0, 0.25, stand - h1 * 0.94)) * (palm ? 0.62 : needle ? 1.05 : 0.92 + 0.08 * close);
      const o = n * 4;
      tree[o] = x; tree[o + 1] = y; tree[o + 2] = tall * size; tree[o + 3] = model + Math.floor(h1 * 3.999) / 4;
      // Its colour: part the picture's (whose texel is several trees wide, roads and roofs among them), part a leaf's,
      // and no two quite the same
      const l0 = 0.30 * q[1] + 0.59 * q[2] + 0.11 * q[3], l = Math.min(0.15, Math.max(0.044, 1 - Math.exp(-3.4 * l0)));
      const lift = l / Math.max(l0, 1e-4), v = 0.84 + 0.32 * hash(i, j, seed + 6), warm = hash(i, j, seed + 7) - 0.5;
      const leaf = palm ? [0.84, 1.10, 0.36] : needle ? [0.68, 1.16, 0.52] : [0.80, 1.16, 0.32];
      for (let c = 0; c < 3; c++) {
        const w = q[1 + c] * lift * 0.20 + l * leaf[c] * 0.80;
        tint[o + c] = Math.min(255, Math.max(0, Math.round(Math.sqrt(w * v * (1 + warm * [0.30, 0.04, -0.20][c])) * 255)));
      }
      tint[o + 3] = Math.round(close * 255);
      n++;
    }
    if ((j & 7) === 0) yield null;
  }
  yield null;
  // in 32 bearings, the nearest first: only those in view are drawn, and what stands behind is hidden soonest
  const B = 32, key = new Float32Array(n), order = new Uint32Array(n);
  for (let k = 0; k < n; k++) { const x = tree[k * 4], y = tree[k * 4 + 1], b = Math.min(B - 1, Math.floor((Math.atan2(x, y) / (2 * Math.PI) + 0.5) * B)); key[k] = b * 100 + Math.hypot(x, y); order[k] = k; }
  order.sort((a, b) => key[a] - key[b]);
  yield null;
  const T = new Float32Array(n * 4), C = new Uint8Array(n * 4), parts = Array.from({ length: B }, () => [0, 0]);
  for (let k = 0; k < n; k++) {
    const s = order[k];
    T.set(tree.subarray(s * 4, s * 4 + 4), k * 4); C.set(tint.subarray(s * 4, s * 4 + 4), k * 4);
    const b = Math.floor(key[s] / 100);
    if (!parts[b][1]) parts[b][0] = k;
    parts[b][1]++;
  }
  yield { n, tree: T, tint: C, parts };
}
