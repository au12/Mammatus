// Lightning for the Sky view: when and where storms flash, and what each flash looks like and does.
//
// Kinds of flash, and about how often each comes (most show a channel; the rest light the cloud from inside):
//   cg       negative cloud-to-ground (36 %): a channel grown down from inside the cloud like a stepped leader,
//            branching as it goes; when it touches the ground the return stroke lights it, and two to five
//            more strokes often follow down the same channel, now and then forking to a second contact
//   pcg      positive cloud-to-ground (4 %): from the anvil, far out from the core: one long, very bright
//            channel with few branches and a long glow
//   blue     a "bolt from the blue" (3 %): out of the side of the storm, many kilometres through clear air,
//            then down to the ground
//   cc       cloud to cloud in the open (10 %): a channel looping from the tower out under the anvil
//   crawler  spider lightning (8 %): racing along the underside of the anvil, branching as it goes
//   air      cloud to air (5 %): out of a flank, forking into nothing
//   ic       inside the cloud (34 %): no channel to be seen; the cloud lights from within, flickering, the
//            light moving as the discharge works its way through the cloud
//
// Distances in km, the scene's heights (above the real ground at the point). Times in seconds.

const rnd = (a, b) => a + Math.random() * (b - a);
const chance = (p) => Math.random() < p;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dist = (a, b) => len(sub(a, b));
// a random direction (gaussian components: no preferred axes)
function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const randDir = () => unit([gauss(), gauss(), gauss()]);

const KINDS = [["cg", 0.36], ["pcg", 0.04], ["blue", 0.03], ["cc", 0.10], ["crawler", 0.08], ["air", 0.05], ["ic", 0.34]];
function pickKind() {
  let r = Math.random();
  for (const [k, p] of KINDS) { if ((r -= p) < 0) return k; }
  return "ic";
}

// A tortuous channel from a toward b, grown a step at a time like a leader: steps of about `step` km, each
// turned from the last by some 16 degrees (the tortuosity measured in photographs of lightning), with a slow
// meander on top and a pull toward where it is going that tightens near the end. `reach`: stop at b (true)
// or wherever the walk has used up its length (false: a branch dying out in the air).
function walk(a, b, { step = 0.08, wander = 0.3, pull = 0.2, meander = 0.5, reach = true, floor = -Infinity } = {}) {
  const pts = [a.slice()];
  let p = a.slice(), d = unit(sub(b, a)), bias = [0, 0, 0];
  const total = dist(a, b);
  let run = 0;
  for (let guard = 0; guard < 1500; guard++) {
    const rem = dist(p, b);
    if (reach ? rem < step * 1.2 : run >= total) break;
    const to = unit(sub(b, p));
    bias = add(mul(bias, 0.92), mul(randDir(), meander * 0.05));
    const k = pull * (1 + 4 * Math.max(0, 1 - rem / (0.25 * total + 1e-3)));
    d = unit(add(add(d, mul(to, k)), add(mul(randDir(), wander), bias)));
    const s = step * rnd(0.55, 1.45);
    p = add(p, mul(d, s));
    if (p[2] < floor) { p[2] = floor; break; }
    run += s;
    pts.push(p.slice());
  }
  if (reach) pts.push(b.slice());
  return pts;
}

// Branches off a path: now and then a step throws one off, turned 25-60 degrees from the channel (and, for a
// channel going down, down and outward), shorter than what is left of the parent, forking again itself.
function branchOut(parent, out, { level = 1, prob = 0.05, down = true, droop = 0, maxLen = 3, floor = 0.05, keepClear = 0.06, ground = null, forkProb = 0 } = {}) {
  const pts = parent.pts;
  const n = pts.length;
  for (let i = Math.max(2, Math.floor(n * 0.08)); i < n - 3; i++) {
    if (!chance(prob)) continue;
    const here = pts[i], ahead = unit(sub(pts[Math.min(n - 1, i + 2)], pts[Math.max(0, i - 2)]));
    let dir = unit(add(ahead, mul(randDir(), rnd(0.55, 1.2))));
    if (down) dir = unit([dir[0] * 1.3, dir[1] * 1.3, -Math.abs(dir[2]) - rnd(0.2, 0.8)]);
    else if (droop) dir = unit([dir[0], dir[1], -rnd(0.05, 0.5) * droop]);
    const remaining = parent.s[n - 1] - parent.s[i];
    let bl = Math.min(maxLen, remaining * rnd(0.12, 0.6)) * (level > 1 ? 0.6 : 1);
    if (bl < 0.12) continue;
    // a branch that goes all the way down: a second contact with the ground
    if (ground && level === 1 && chance(forkProb) && here[2] > 0.3) {
      const off = mul(unit([dir[0], dir[1], 0]), rnd(0.4, 2.2));
      const g = [here[0] + off[0], here[1] + off[1], 0];
      g[2] = ground(g[0], g[1]);
      const fpts = walk(here, g, { step: 0.07, wander: 0.32, pull: 0.12 });
      const fp = finish(fpts, 0.85, 2, parent.s[i]);
      out.push(fp);
      branchOut(fp, out, { level: 2, prob: prob * 0.7, down, maxLen: maxLen * 0.6, floor, keepClear });
      forkProb = 0;
      continue;
    }
    const end = add(here, mul(dir, bl));
    if (down) end[2] = Math.max(end[2], floor + keepClear);
    const bpts = walk(here, end, { step: 0.06, wander: 0.36, pull: 0.08, reach: false, floor: floor + 0.02 });
    if (bpts.length < 3) continue;
    const bp = finish(bpts, level === 1 ? 0.5 : level === 2 ? 0.32 : 0.22, 1, parent.s[i]);
    out.push(bp);
    if (level < 3) branchOut(bp, out, { level: level + 1, prob: prob * 0.75, down, droop, maxLen: bl * 0.7, floor, keepClear });
  }
}

// a path's distances along the channel from where the flash began, and how far along itself each point is
function finish(pts, w, cls, s0 = 0) {
  const s = new Float32Array(pts.length);
  s[0] = s0;
  for (let i = 1; i < pts.length; i++) s[i] = s[i - 1] + dist(pts[i], pts[i - 1]);
  return { pts, s, w, cls, len: s[pts.length - 1] - s0 };
}

// The vertices the renderer draws a flash's channels from: every path as a strip, two vertices a point (one
// either side), joined into one strip by repeated vertices. Per vertex: the point before, this point, the
// point after (xyz each), then side, width, class, distance along the channel, and how far along its own path.
const STRIDE = 14;
export function stripOf(paths) {
  let count = 0;
  for (const p of paths) count += p.pts.length * 2 + 2;
  const v = new Float32Array(count * STRIDE);
  let o = 0, first = true;
  const put = (prev, cur, next, side, w, cls, s, tip) => {
    v.set(prev, o); v.set(cur, o + 3); v.set(next, o + 6);
    v[o + 9] = side; v[o + 10] = w; v[o + 11] = cls; v[o + 12] = s; v[o + 13] = tip;
    o += STRIDE;
  };
  for (const p of paths) {
    const P = p.pts, n = P.length;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const prev = P[Math.max(0, i - 1)], next = P[Math.min(n - 1, i + 1)];
      // (thinner toward the end of a branch)
      const w = p.w * (p.cls === 1 ? 1 - 0.55 * (i / (n - 1)) : 1);
      const tip = i / (n - 1);
      if (i === 0 && !first) put(prev, P[i], next, -1, w, p.cls, p.s[i], tip);      // (repeated: joins on from the last path)
      put(prev, P[i], next, -1, w, p.cls, p.s[i], tip);
      put(prev, P[i], next, 1, w, p.cls, p.s[i], tip);
      if (i === n - 1) put(prev, P[i], next, 1, w, p.cls, p.s[i], tip);
    }
    first = false;
  }
  return { verts: v.subarray(0, o), n: o / STRIDE };
}

// ------------------------------------------------------------------ the flashes
// The strokes of a flash to the ground: the first after the leader, then (more often than not) more down the
// same channel 40-120 ms apart, each a brief blaze and an afterglow, some with a continuing current.
function strokesCG(lead, { max = 5, single = 0.35 } = {}) {
  const n = chance(single) ? 1 : 2 + Math.floor(Math.random() * (max - 1));
  const out = [];
  let t = lead;
  for (let i = 0; i < n; i++) {
    out.push({ t, i: i === 0 ? 1 : rnd(0.5, 0.9), hold: rnd(0.03, 0.06), cc: chance(i === 0 ? 0.12 : 0.3) ? rnd(0.06, 0.22) : 0, fork: i > 0 && chance(0.35) });
    t += rnd(0.045, 0.13);
  }
  return out;
}

// brightness at age a of a stroke list: blaze, afterglow, continuing current
function strokeLight(list, a, key = "i") {
  let v = 0;
  for (const s of list) {
    const x = a - s.t;
    if (x < 0) continue;
    const peak = s[key] ?? s.i;
    const b = x < s.hold ? peak : peak * Math.exp(-(x - s.hold) / 0.05);
    const c = s.cc && x < s.hold + s.cc ? peak * 0.38 * (1 - 0.3 * Math.random()) : 0;
    v = Math.max(v, b, c);
  }
  return v;
}

// a direction to run out along (radians): downwind and round about, more often across the line of sight than
// along it (those are the ones seen at their full length; along it, a channel shrinks to a knot)
function outward(down, across) {
  const a0 = Math.atan2(down[1], down[0]);
  if (!across || Math.random() < 0.35) return a0 + rnd(-1.2, 1.2);
  return Math.atan2(across[1], across[0]) + (Math.random() < 0.5 ? 0 : Math.PI) + rnd(-0.6, 0.6);
}

export class Storm {
  constructor() {
    this.cells = [];
    this.flashes = [];
    this.real = [];          // queued real strikes {x, y, t}
    this.onFlash = null;     // (flash) when it strikes: what the thunder is made from
    this.listener = [0, 0, 0];
    this.serial = 0;
  }

  // the model's storm cells (heights in m above the model's ground), the top of its anvils (km), the wind
  // aloft (m/s east, north: the anvil streams with it) and the weather's heights against the scene's (km)
  setCells(cells, anvilTop = 12, wind = [10, 0], zOff = 0, anvilBase = 0) {
    this.cells = (cells || []).map((c) => ({ x: c.x, y: c.y, base: c.base / 1000, top: c.top / 1000, w: c.w }));
    this.anvilTop = anvilTop;
    this.anvilBase = anvilBase;
    this.zOff = zOff;           // (kept up to date by the view: the ground rises into place, another arrives)
    const sp = Math.hypot(wind[0], wind[1]);
    this.down = sp > 1 ? [wind[0] / sp, wind[1] / sp] : [1, 0];
  }

  // real strikes (from the GOES lightning mapper) in scene km, to flash as they come
  addReal(list) { for (const s of list) this.real.push(s); }

  rate() { return this.cells.reduce((s, c) => s + c.w, 0) * 9 / 60; }   // flashes per second

  update(now, dt, terrainAt) {
    // synthetic flashes from the model's storm cells (when no real strikes are coming in)
    if (!this.real.length && this.cells.length && dt > 0) {
      for (const c of this.cells) {
        if (Math.random() < c.w * 9 / 60 * Math.min(dt, 0.25)) this._spawn(this.off ? { ...c, x: c.x + this.off[0], y: c.y + this.off[1] } : c, now, terrainAt);
      }
    }
    while (this.real.length) {
      const s = this.real.shift();
      const c = this.cells.length ? this.cells.reduce((b, x) => ((x.x - s.x) ** 2 + (x.y - s.y) ** 2 < (b.x - s.x) ** 2 + (b.y - s.y) ** 2 ? x : b))
        : { x: s.x, y: s.y, base: 1.2, top: 11, w: 1 };
      this._spawn({ ...c, x: s.x, y: s.y }, now, terrainAt, "cg");
    }
    this.flashes = this.flashes.filter((f) => now - f.t0 < f.end * 1000);
  }

  _spawn(c, now, ground, kind = null) {
    if (this.flashes.length > 5) return;
    kind ||= pickKind();
    // (a storm too shallow for an anvil has none of the anvil's kinds)
    if ((kind === "crawler" || kind === "pcg") && c.top - c.base < 6) kind = "cg";
    const zo = this.zOff || 0;
    const base = Math.max(0.3, c.base) + zo, top = Math.max(base + 2, Math.min(c.top, this.anvilTop || c.top) + zo);
    const x = c.x + rnd(-2.5, 2.5), y = c.y + rnd(-2.5, 2.5);
    const f = { kind, t0: now, paths: [], lights: [], id: ++this.serial };
    const g = (px, py) => ground(px, py);
    const dn = this.down;
    if (kind === "cg" || kind === "blue" || kind === "pcg") {
      // where it starts: in the charge low in the cloud (cg), in the anvil far downwind (pcg), or the
      // storm's flank at mid levels (blue)
      let start, size;
      if (kind === "pcg") {
        const far = rnd(6, 16);
        start = [x + dn[0] * far + rnd(-3, 3), y + dn[1] * far + rnd(-3, 3), top - rnd(1.5, 3)];
        size = 1.4;
      } else if (kind === "blue") {
        start = [x, y, base + (top - base) * rnd(0.35, 0.55)];
        size = 1.15;
      } else {
        start = [x, y, base + rnd(0.8, 2.6)];
        // sizes vary: a short stab near the core to a long slanting channel
        size = rnd(0.7, 1.3);
      }
      // (the strikes that are seen come down near the edge of the rain or under the rain-free base, not in the
      // heart of the downpour, where the rain hides them: most often on the side facing whoever is watching)
      const eye = this.eye || [0, 0], toEye = [eye[0] - x, eye[1] - y], de = Math.hypot(toEye[0], toEye[1]);
      const oa = de > 0.5 && chance(0.75) ? Math.atan2(toEye[1], toEye[0]) + rnd(-0.9, 0.9) : Math.random() * Math.PI * 2;
      const aim = [Math.cos(oa), Math.sin(oa)];
      const edge = this.edge ? this.edge(x, y, aim[0], aim[1]) : 5;
      const out = kind === "pcg" ? rnd(0, 2) : Math.max(0.5, Math.min(edge + rnd(-1.5, 1.5), de > 2 ? de - 0.6 : 40));
      // the channel inside the cloud (hidden, but lit, and it is where most of the thunder comes from)
      // (most of the way out it goes inside the cloud, and comes out of the base near the edge)
      const inCloud = walk(start, add(start, [aim[0] * out * 0.8 + rnd(-1.5, 1.5) * size, aim[1] * out * 0.8 + rnd(-1.5, 1.5) * size, rnd(-0.6, 0.4)]), { step: 0.12, wander: 0.4, pull: 0.12, reach: false });
      const root = inCloud[inCloud.length - 1];
      // out of the cloud and down: straight under (cg), out sideways through clear air first (blue)
      let pts;
      if (kind === "blue") {
        const out = rnd(6, 13), ang = outward(dn, this.across);
        const turn = [root[0] + Math.cos(ang) * out, root[1] + Math.sin(ang) * out, root[2] - rnd(0.5, 2.0)];
        const gp = [turn[0] + rnd(-1.2, 1.2), turn[1] + rnd(-1.2, 1.2), 0];
        gp[2] = g(gp[0], gp[1]);
        const a = walk(root, turn, { step: 0.1, wander: 0.3, pull: 0.15 });
        const b = walk(turn, gp, { step: 0.08, wander: 0.3, pull: 0.2 });
        pts = a.concat(b.slice(1));
      } else {
        const slant = kind === "pcg" ? rnd(0.5, 3) : rnd(0.2, 2.2) * size;
        const ang = Math.atan2(aim[1], aim[0]) + rnd(-0.9, 0.9);
        const gp = [root[0] + aim[0] * out * 0.2 + Math.cos(ang) * slant, root[1] + aim[1] * out * 0.2 + Math.sin(ang) * slant, 0];
        gp[2] = g(gp[0], gp[1]);
        pts = walk(root, gp, { step: kind === "pcg" ? 0.11 : 0.085, wander: kind === "pcg" ? 0.24 : 0.3, pull: 0.18, meander: 0.35 });
      }
      const hidden = finish(inCloud, 0.7, 1, 0);
      const main = finish(pts, kind === "pcg" ? 1.25 : 1, 0, hidden.s[hidden.s.length - 1]);
      f.paths.push(hidden, main);
      const gnd = (px, py) => g(px, py);
      branchOut(main, f.paths, { prob: kind === "pcg" ? 0.012 : rnd(0.03, 0.09), down: true, maxLen: 3 * size, floor: Math.min(...pts.map((q) => q[2])), ground: kind === "cg" ? gnd : null, forkProb: kind === "cg" ? 0.18 : 0 });
      branchOut(hidden, f.paths, { prob: 0.05, down: false, maxLen: 2.5, floor: base });
      const lead = kind === "pcg" ? rnd(0.12, 0.2) : rnd(0.07, 0.15);
      f.strokes = kind === "pcg" ? [{ t: lead, i: 1.25, hold: 0.07, cc: rnd(0.25, 0.5), fork: false }] : strokesCG(lead, { single: kind === "blue" ? 0.6 : 0.35 });
      f.lead = lead;
      f.sLead0 = 0;
      f.sLead1 = main.s[main.s.length - 1];
      f.top = root;
      f.ground = pts[pts.length - 1];
      f.cloudBase = base;
      f.pre = rnd(0.05, 0.25);           // the cloud flickers a little before the leader shows
      f.end = f.strokes[f.strokes.length - 1].t + 0.6 + (f.strokes[f.strokes.length - 1].cc || 0);
      f.energy = kind === "pcg" ? 2.2 : kind === "blue" ? 1.4 : rnd(0.7, 1.3);
    } else if (kind === "cc" || kind === "air") {
      // out of the cloud into the open: under the anvil and back in (cc), or into nothing (air)
      const z0 = base + (top - base) * rnd(0.25, 0.6);
      const start = [x, y, z0];
      const ang = outward(dn, this.across), far = rnd(4, 12);
      let pts;
      if (kind === "cc") {
        const mid = [x + Math.cos(ang) * far * 0.5, y + Math.sin(ang) * far * 0.5, Math.min(top - 1.5, z0 + rnd(-0.5, 1.5)) - rnd(0.5, 1.5)];
        const end = [x + Math.cos(ang) * far, y + Math.sin(ang) * far, top - rnd(1, 2.5)];
        pts = walk(start, mid, { step: 0.1, wander: 0.32, pull: 0.15 }).concat(walk(mid, end, { step: 0.1, wander: 0.32, pull: 0.15 }).slice(1));
      } else {
        const end = [x + Math.cos(ang) * far * 0.6, y + Math.sin(ang) * far * 0.6, z0 + rnd(-1.5, 0.5)];
        pts = walk(start, end, { step: 0.09, wander: 0.34, pull: 0.12 });
      }
      const main = finish(pts, 0.8, 0, 0);
      f.paths.push(main);
      branchOut(main, f.paths, { prob: kind === "air" ? 0.1 : 0.06, down: false, maxLen: 2.5, floor: base });
      const lead = rnd(0.08, 0.2);
      f.strokes = [{ t: lead, i: rnd(0.75, 1), hold: rnd(0.04, 0.07), cc: chance(0.3) ? rnd(0.05, 0.15) : 0 }];
      if (chance(0.4)) f.strokes.push({ t: lead + rnd(0.06, 0.15), i: rnd(0.4, 0.7), hold: 0.04, cc: 0 });
      f.lead = lead; f.sLead0 = 0; f.sLead1 = main.s[main.s.length - 1];
      f.top = start; f.pre = rnd(0.02, 0.1);
      f.end = f.strokes[f.strokes.length - 1].t + 0.5;
      f.energy = rnd(0.5, 0.9);
    } else if (kind === "crawler") {
      // the underside of the anvil, racing outward along it and branching as it goes (just beneath it, in the
      // clear air, where it is seen)
      const zb = this.anvilBase > 3 ? this.anvilBase + zo - rnd(0.15, 0.45) : Math.max(base + 2, top - rnd(2.5, 3.5));
      const ang = outward(dn, this.across), far = rnd(12, 28);
      const start = [x, y, zb + rnd(-0.3, 0.3)];
      const end = [x + Math.cos(ang) * far, y + Math.sin(ang) * far, zb + rnd(-0.4, 0.2)];
      const pts = walk(start, end, { step: 0.14, wander: 0.3, pull: 0.1, meander: 0.8 });
      for (const q of pts) q[2] = Math.min(q[2], zb + 0.1);
      const main = finish(pts, 0.7, 0, 0);
      f.paths.push(main);
      const before = f.paths.length;
      branchOut(main, f.paths, { prob: 0.11, down: false, droop: 1, maxLen: 6, floor: zb - 1.6 });
      for (let i = before; i < f.paths.length; i++) for (const q of f.paths[i].pts) q[2] = Math.min(Math.max(q[2], zb - 1.8), zb + 0.1);
      const total = Math.max(...f.paths.map((p) => p.s[p.s.length - 1]));
      const speed = rnd(28, 60);         // km/s: seen racing across the sky
      f.lead = total / speed;
      f.sLead0 = 0; f.sLead1 = total;
      f.strokes = [];
      for (let t = f.lead * 0.35; t < f.lead + 0.5; t += rnd(0.06, 0.16)) f.strokes.push({ t, i: rnd(0.45, 0.85), hold: rnd(0.03, 0.06), cc: 0 });
      f.crawl = true;
      f.top = start; f.pre = 0;
      f.end = f.lead + 0.9;
      f.energy = rnd(0.8, 1.3);
    } else {
      // inside the cloud: a discharge working its way through, lighting the cloud in pulses as it goes
      const z0 = base + (top - base) * rnd(0.3, 0.75);
      const start = [x, y, z0];
      const path = walk(start, add(start, [rnd(-6, 6), rnd(-6, 6), rnd(-1.5, 2.5)]), { step: 0.2, wander: 0.35, pull: 0.1 });
      f.inside = finish(path, 0.6, 1, 0);
      f.strokes = [];
      let t = 0;
      const n = 2 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) { f.strokes.push({ t, i: rnd(0.4, 1), hold: rnd(0.02, 0.07), cc: chance(0.25) ? rnd(0.05, 0.2) : 0 }); t += rnd(0.04, 0.18); }
      f.lead = 0; f.top = start; f.pre = 0;
      f.end = t + 0.5;
      f.energy = rnd(0.4, 0.9);
    }
    f.strike = (f.lead || 0) + (f.pre || 0);     // when the main stroke comes (s after the flash began)
    if (f.paths.length) f.strip = stripOf(f.paths);
    this.flashes.push(f);
    this.onFlash?.(f);
  }

  // What the renderer needs this frame: lights (in the cloud, along the channel) and the channels to draw.
  frame(now) {
    const lights = [], bolts = [];
    for (const f of this.flashes) {
      const age = (now - f.t0) / 1000;
      const pre = f.pre || 0, a = age - pre;
      if (f.kind === "ic") {
        const v = strokeLight(f.strokes, age);
        if (v > 0.003) {
          // the light moves along the discharge's path through the cloud as it goes
          const P = f.inside.pts, u = Math.min(1, age / Math.max(f.end - 0.5, 0.05));
          const q = P[Math.min(P.length - 1, Math.floor(u * (P.length - 1)))];
          lights.push({ x: q[0], y: q[1], z: q[2], len: 0, i: v * 6 * f.energy, id: f.id, ref: f.top });
        }
        continue;
      }
      // the leader stepping down (or out), its tip brightest; then the strokes
      let main = 0, branch = 0, fork = 0, tip = 0, reveal = 1e9, tipLen = 0;
      if (a < 0) {
        // (before the leader: the cloud itself flickers faintly)
        const flick = 0.15 + 0.15 * Math.random();
        lights.push({ x: f.top[0], y: f.top[1], z: f.top[2], len: 0, i: flick * f.energy, id: f.id, ref: f.ground || f.top });
        continue;
      }
      if (a < f.lead) {
        const u = a / f.lead;
        reveal = f.sLead0 + (f.sLead1 - f.sLead0) * (f.crawl ? u : u * u * 0.6 + u * 0.4);
        tipLen = f.crawl ? 2.5 : 0.35;
        main = f.crawl ? 0.55 : 0.1; branch = f.crawl ? 0.45 : 0.08; fork = branch; tip = f.crawl ? 0.6 : 0.55;
      }
      const sl = strokeLight(f.strokes, a);
      if (sl > 0) {
        main = Math.max(main, sl);
        // branches blaze with the first stroke only; later strokes come down the main channel (and sometimes
        // the fork to a second contact)
        const first = f.strokes[0];
        const x = a - first.t;
        if (x >= 0) branch = Math.max(branch, (x < first.hold ? 0.8 : 0.8 * Math.exp(-(x - first.hold) / 0.03)) * (f.crawl ? 1 : 1));
        if (f.crawl) branch = Math.max(branch, sl * 0.9);
        fork = Math.max(branch, ...f.strokes.filter((s) => s.fork).map((s) => strokeLight([s], a)));
        if (a >= f.lead) { reveal = 1e9; tipLen = 0; }
      }
      const lit = Math.max(main, branch * 0.6);
      if (lit > 0.003 && f.strip) bolts.push({ f, strip: f.strip, bright: [main, branch, fork, tip], reveal: [reveal, tipLen], energy: f.energy, kind: f.kind });
      // light in the cloud where the channel began, and along the channel below the cloud's base
      const glow = Math.max(main * 0.9, branch * 0.5, a < f.lead ? 0.25 : 0);
      if (glow > 0.003) {
        const ref = f.ground || f.top;
        lights.push({ x: f.top[0], y: f.top[1], z: f.top[2], len: 0, i: glow * 7 * f.energy, id: f.id, ref });
        if (f.ground && a >= f.lead - 0.01) {
          const topZ = Math.max(f.ground[2] + 0.1, Math.min(f.cloudBase, f.top[2]));
          lights.push({ x: f.ground[0], y: f.ground[1], z: topZ, len: topZ - f.ground[2], i: main * 5 * f.energy, id: f.id, ref });
        }
      }
    }
    lights.sort((p, q) => q.i - p.i);
    return { lights, bolts, active: this.flashes.length > 0 };
  }
}
