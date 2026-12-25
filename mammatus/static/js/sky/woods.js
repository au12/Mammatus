// A small patch of woodland seen from above, that repeats without a seam: how high the leaves reach, which tree
// they belong to, and which way that tree's trunk is. The Sky view stands it on the terrain wherever the
// satellite pictures show trees (woodsTrace in shaders.js).
const SIZE = 512, SPAN = 204.8;       // texels, and metres, across
const REACH = 20;                     // metres either way: the range of the offsets to the trunk is half this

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

// cone: 0 rounded broadleaf crowns .. 1 pointed conifers
export function crowns(cone = 0) {
  const R = rng(0x57a7 + Math.round(cone * 97)), px = SPAN / SIZE;
  const out = new Uint8Array(SIZE * SIZE * 4), h = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) out[i * 4 + 2] = out[i * 4 + 3] = 128;
  // trees by dart-throwing, biggest first, each keeping some of its own room
  const trees = [];
  const wrap = (d) => d - SPAN * Math.round(d / SPAN);
  for (const [tries, r0, r1] of [[700, 5.2, 7.0], [2200, 3.6, 5.2], [3600, 2.2, 3.4]]) {
    for (let i = 0; i < tries; i++) {
      const r = (r0 + (r1 - r0) * R()) * (1 - 0.35 * cone), x = R() * SPAN, y = R() * SPAN;
      if (trees.some((t) => Math.hypot(wrap(t.x - x), wrap(t.y - y)) < (t.r + r) * 0.72)) continue;
      trees.push({ x, y, r, id: R(), top: Math.min(1, (0.52 + 0.075 * r) * (0.82 + 0.3 * R()) * (1 + 0.15 * cone)), a: R() * 6.28 });
    }
  }
  const off = (d) => Math.round(Math.max(0, Math.min(1, 0.5 + d / REACH)) * 255);
  const put = (x, y, v, id, dx, dy) => {
    const o = ((y % SIZE + SIZE) % SIZE) * SIZE + ((x % SIZE + SIZE) % SIZE);
    if (v <= h[o]) return;
    h[o] = v;
    out[o * 4] = Math.round(Math.min(v, 1) * 255); out[o * 4 + 1] = Math.round(id * 255); out[o * 4 + 2] = off(dx); out[o * 4 + 3] = off(dy);
  };
  for (const t of trees) {
    // a crown is a heap of leaf clumps, each a small dome sitting on the big one
    const clumps = [];
    const many = Math.round(7 + t.r * 3.2);
    for (let k = 0; k < many; k++) {
      const q = Math.sqrt((k + 0.5) / many), an = k * 2.39996 + t.a, r = t.r * q * (0.80 + 0.22 * R());
      const shape = Math.sqrt(Math.max(0, 1 - q * q)) * (1 - cone) + (1 - q) * cone;
      clumps.push({ x: t.x + Math.cos(an) * r, y: t.y + Math.sin(an) * r, r: (0.85 + 0.17 * t.r) * (0.75 + 0.5 * R()), z: t.top * (0.34 + 0.58 * shape) * (0.90 + 0.16 * R()) });
    }
    for (const c of clumps) {
      const n = Math.ceil(c.r / px), cx = Math.floor(c.x / px), cy = Math.floor(c.y / px);
      for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
        const dx = (cx + i + 0.5) * px - c.x, dy = (cy + j + 0.5) * px - c.y;
        const rr = Math.hypot(dx, dy) / c.r;
        if (rr >= 1) continue;
        // (a clump is as tall as it is wide: metres to parts of an 18 m tree)
        put(cx + i, cy + j, c.z + (Math.sqrt(1 - rr * rr) - 0.4) * c.r / 18, t.id, c.x + dx - t.x, c.y + dy - t.y);
      }
    }
  }
  return { size: SIZE, data: out };
}
