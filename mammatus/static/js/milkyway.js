// The Milky Way, shared by the globe's space backdrop and the Sky view's night sky.
//
// Two parts, both made once per page:
//   - an all-sky map (img/milkyway-*.jpg, painted by tools/build_milkyway.py with colours matched to a
//     photograph of the galactic core): equirectangular in equatorial coordinates, x = right ascension
//     0h..24h, y = declination +90 (top) .. -90, stored as display (sRGB) colour
//   - the faint stars that make it sparkle: tens of thousands of stars too faint for the catalogue
//     (magnitude 6.5 to 10.5), scattered across the sky as densely as the map is bright, so they crowd into
//     the star clouds, thin out in the dust lanes and stay sparse toward the galactic poles. They are drawn
//     with the catalogue stars, through the same buffers, so they cost one draw call that already exists.

import { loadImage } from "./engine/gl.js";

const cache = new Map();

// The 4k map on every device that can hold it (it is seen magnified, phones included, and costs nothing per
// frame); fewer faint stars in low-power mode.
export function loadMilkyWay(gl, lowPower) {
  const key = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 ? "4k" : "2k";
  const stars = lowPower ? 45000 : 90000;
  const id = `${key}:${stars}`;
  if (!cache.has(id)) {
    const p = loadImage(`img/milkyway-${key}.jpg`).then((img) => ({ img, width: img.naturalWidth, faint: faintStars(img, stars) }));
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id);
}

// catalogue stars followed by the faint ones, in the layout decodeStars() returns
export function withFaintStars(stars, faint) {
  if (!faint) return stars;
  const dir = new Float32Array((stars.count + faint.count) * 3);
  const mt = new Float32Array((stars.count + faint.count) * 2);
  dir.set(stars.dir); dir.set(faint.dir, stars.count * 3);
  mt.set(stars.mt); mt.set(faint.mt, stars.count * 2);
  return { dir, mt, count: stars.count + faint.count };
}

// a small, fast, seeded generator: the same sky on every device and every visit
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function faintStars(img, count) {
  const W = 512, H = 256;
  let px;
  try {
    const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(W, H) : Object.assign(document.createElement("canvas"), { width: W, height: H });
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    px = ctx.getImageData(0, 0, W, H).data;
  } catch { return null; }
  // brightness (linear) and warmth of the map, to weigh where stars fall and what colour they are
  const lum = new Float32Array(W * H), warm = new Float32Array(W * H);
  const lin = (v) => (v / 255) ** 2.2;
  let max = 0;
  for (let i = 0; i < W * H; i++) {
    const r = lin(px[i * 4]), g = lin(px[i * 4 + 1]), b = lin(px[i * 4 + 2]);
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    warm[i] = (r - b) / (r + b + 1e-4);
    if (lum[i] > max) max = lum[i];
  }
  const floor = 0.035, wmax = floor + 1;
  const rand = rng(0x4d4d5741);
  const dir = new Float32Array(count * 3), mt = new Float32Array(count * 2);
  // number counts rise about 2.1x per magnitude: sample magnitudes from that slope between m0 and m1
  const m0 = 6.5, m1 = 10.5, k = 0.33 * Math.LN10;
  const e0 = Math.exp(k * m0), e1 = Math.exp(k * m1);
  let n = 0, guard = count * 60;
  while (n < count && guard-- > 0) {
    const z = rand() * 2 - 1, ra = rand() * 2 * Math.PI;
    const dec = Math.asin(z);
    const x = Math.min(W - 1, Math.floor((ra / (2 * Math.PI)) * W));
    const y = Math.min(H - 1, Math.floor((0.5 - dec / Math.PI) * H));
    const i = y * W + x;
    const w = floor + Math.pow(lum[i] / max, 0.75);
    if (rand() * wmax > w) continue;
    const c = Math.sqrt(1 - z * z);
    dir[n * 3] = c * Math.cos(ra); dir[n * 3 + 1] = c * Math.sin(ra); dir[n * 3 + 2] = z;
    mt[n * 2] = Math.log(e0 + rand() * (e1 - e0)) / k;
    // colours: mostly sun-like and orange, a few hot blue ones; warmer where the map glows rust and peach
    const u = rand() + Math.max(0, warm[i]) * 0.12;
    mt[n * 2 + 1] = u > 1.0 ? 3000 + rand() * 900 : u > 0.74 ? 3800 + rand() * 1400 : u > 0.36 ? 5200 + rand() * 2600 : u > 0.12 ? 7800 + rand() * 4000 : 12000 + rand() * 14000;
    n++;
  }
  return { dir: dir.subarray(0, n * 3), mt: mt.subarray(0, n * 2), count: n };
}
