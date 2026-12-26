// Sky frames: which model hours to show for a time and place, fetching and decoding them, and what the
// renderer derives from them (terrain, wind by height, the anvil map for mammatus, height bands).
import { ApiError } from "../api.js";

export const N = 40, NZ = 64, DZ = 0.25, ZTOP = 16;
const REGIONAL = new Set(["hrrr", "rrfs"]);
export const ESTIMATED = new Set(["ecmwf_ifs025", "icon_seamless", "gem_seamless", "best_match"]);

export function inConus(lat, lon) { return lat > 21.5 && lat < 52.5 && lon > -133 && lon < -61; }
export const runTime = (run) => Date.UTC(+run.slice(0, 4), +run.slice(4, 6) - 1, +run.slice(6, 8), +run.slice(8, 10)) / 1000;

// The model hours that bracket time t (epoch s): HRRR, then RRFS, then GFS (or the map's own model/run when
// it has cloud water), then the Open-Meteo estimate. `blocked` holds models that failed for this point.
// visit: { run }, for a sky somebody was taken to: from the same file of the whole planet that said what stands there.
export function plan(app, t, lat, lon, { source = "auto", blocked = new Set(), visit = null } = {}) {
  if (visit && !blocked.has("gfs05")) {
    const runs = app.runs.gfs || [];
    for (const r of [runs.find((x) => x.run === visit.run), ...runs].filter(Boolean)) {
      const hr = (t - runTime(r.run)) / 3600, fa = Math.floor(hr / 3 + 1e-6) * 3, fb = hr - fa > 0.006 ? fa + 3 : fa;
      if (fa >= 3 && r.steps?.includes(fa) && r.steps.includes(fb)) return { kind: "model", model: "gfs05", run: r.run, fa, fb, mix: fb === fa ? 0 : (hr - fa) / 3 };
    }
  }
  if (ESTIMATED.has(source)) return estimatedPlan(source, t);
  const models = app.catalog.sky?.models || [];
  const map = app.state.source;
  const order = [];
  if (source !== "auto" && models.includes(source)) order.push(source);
  else if (map?.type === "model" && models.includes(map.model)) order.push(map.model);
  for (const m of ["hrrr", "rrfs", "gfs"]) if (models.includes(m) && !order.includes(m)) order.push(m);
  for (const m of order) {
    if (blocked.has(m) || (REGIONAL.has(m) && !inConus(lat, lon))) continue;
    const runs = app.runs[m] || [];
    const list = map?.type === "model" && map.model === m ? [runs.find((r) => r.run === map.run), ...runs].filter(Boolean) : runs;
    for (const r of list) {
      const steps = r.steps || [];
      if (!steps.length) continue;
      const hr = (t - runTime(r.run)) / 3600;
      if (hr < steps[0] - 1e-6 || hr > steps[steps.length - 1] + 1e-6) continue;
      let i = steps.findIndex((s) => s >= hr - 1e-6);
      const fb = steps[i];
      const fa = fb > hr + 1e-6 && i > 0 ? steps[i - 1] : fb;
      return { kind: "model", model: m, run: r.run, fa, fb, mix: fb === fa ? 0 : (hr - fa) / (fb - fa) };
    }
  }
  return estimatedPlan("ecmwf_ifs025", t);
}

function estimatedPlan(model, t) {
  const ta = Math.floor(t / 3600) * 3600;
  const mix = (t - ta) / 3600;
  return { kind: "estimated", model, ta, tb: mix > 0.001 ? ta + 3600 : ta, mix: mix > 0.001 ? mix : 0 };
}

// identity of one frame
export function frameIds(p, lat, lon) {
  const ll = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (p.kind === "model") return [`${p.model}/${p.run}/${p.fa}@${ll}`, `${p.model}/${p.run}/${p.fb}@${ll}`];
  return [`est/${p.model}/${p.ta}@${ll}`, `est/${p.model}/${p.tb}@${ll}`];
}

function urlFor(id) {
  const [path, ll] = id.split("@");
  const [lat, lon] = ll.split(",");
  const parts = path.split("/");
  if (parts[0] === "est") return `/api/sky/estimated?model=${parts[1]}&t=${parts[2]}&lat=${lat}&lon=${lon}`;
  return `/api/sky/frame/${parts[0]}/${parts[1]}/${parts[2]}?lat=${lat}&lon=${lon}`;
}

export function decodeFrame(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 77 || u8[1] !== 77 || u8[2] !== 83 || u8[3] !== 49) throw new Error("Not a sky frame");
  const hlen = new DataView(buf).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + hlen)));
  const size = head.n * head.n * head.nz * 4;
  const off = 8 + hlen;
  return derive(head, u8.subarray(off, off + size), u8.subarray(off + size, off + 2 * size));
}

const wc = (c) => (c > 0 ? Math.pow(10, (c - 1) / 253 * 4.5 - 4) : 0);

// Cloud and rain that reach the model's ground. The model knows the ground only in 3 km cells, smoother than the
// real one: the levels under its ground hold nothing, though real valleys go down into them and real slopes
// climb through them, and the cloud fades out above the model's ground: a gap of clear air over every slope a
// deck lies against.
//   - Precipitation in the lowest level above the model's ground falls on down to the bottom of the box.
//   - A deck that hills reach up into (its base, in the columns round about, is lower than these columns'
//     ground) is given that base here too, and carried on down to it: the deck's underside runs on flat
//     beneath the model's ground, and the real hills rise into it wherever they are higher than that.
//   - Cloud lying on the ground everywhere about (fog, or a deck down on the hills all round) has its base
//     marked 0, "the ground": the renderer draws it down to whatever ground it meets, at full strength.
// Returns whether any cloud rests on the ground.
const BASE_REACH = 4;          // columns (3 km each) to look for a deck's base round a column where it touches down
function groundCloud(vol, aux, terrain) {
  const at = (k, j, i) => ((k * N + j) * N + i) * 4;
  const kgOf = new Int16Array(N * N), k0Of = new Int16Array(N * N).fill(-1);
  const baseOf = new Float32Array(N * N), topOf = new Float32Array(N * N), onGround = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = j * N + i, tg = terrain[c];
    // the lowest level above the model's ground (a level is under it when its top is)
    const kg = Math.max(0, Math.min(NZ - 1, Math.ceil(tg / DZ - 1)));
    kgOf[c] = kg;
    const g = at(kg, j, i);
    if (kg > 0 && (vol[g + 2] || vol[g + 3])) for (let k = 0; k < kg; k++) { const o = at(k, j, i); vol[o + 2] = vol[g + 2]; vol[o + 3] = vol[g + 3]; }
    // the lowest cloud in the column (the cover is widened a level up and down on the server: its base tells
    // where it really starts)
    for (let k = kg; k < NZ; k++) if (aux[at(k, j, i)] > 15) { k0Of[c] = k; break; }
    if (k0Of[c] < 0) continue;
    const o = at(k0Of[c], j, i);
    baseOf[c] = aux[o + 2] / 255 * ZTOP;
    topOf[c] = aux[o + 3] / 255 * ZTOP;
    // (over ground lower than the point the box can't say where cloud at its bottom really ends: over a
    // shallow valley it is taken to reach the floor, over a deep one not)
    onGround[c] = baseOf[c] <= Math.max(tg, Math.min(0, tg + 0.6)) + 0.15 ? 1 : 0;
  }
  let any = false;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = j * N + i;
    if (!onGround[c]) continue;
    any = true;
    // the same cloud's base where it stands clear of the ground nearby
    let sb = 0, sw = 0;
    for (let dj = -BASE_REACH; dj <= BASE_REACH; dj++) for (let di = -BASE_REACH; di <= BASE_REACH; di++) {
      const jj = j + dj, ii = i + di;
      if (jj < 0 || ii < 0 || jj >= N || ii >= N) continue;
      const n = jj * N + ii;
      if (k0Of[n] < 0 || onGround[n] || baseOf[n] >= topOf[c] - 0.05 || topOf[n] <= baseOf[c]) continue;
      const w = 1 / (1 + di * di + dj * dj);
      sb += baseOf[n] * w; sw += w;
    }
    const ref = sw > 0 ? sb / sw : -1;
    const deck = ref > 0.12 && ref < terrain[c] + 0.15;
    const k0 = k0Of[c], src = at(k0, j, i), base = aux[src + 2];
    // (a deck's base is a real height; "0" is the ground itself)
    const mark = deck ? Math.max(2, Math.round(ref / ZTOP * 255)) : 0;
    for (let k = k0; k < NZ; k++) {
      const o = at(k, j, i);
      if (Math.abs(aux[o + 2] - base) > 1) break;
      aux[o + 2] = mark;
    }
    // carried on down: to the deck's base, or to the bottom of the box
    const kLow = deck ? Math.max(0, Math.floor(ref / DZ) - 1) : 0;
    for (let k = kLow; k < k0; k++) {
      const o = at(k, j, i);
      aux[o] = Math.max(aux[o], aux[src]); aux[o + 1] = aux[src + 1]; aux[o + 2] = mark; aux[o + 3] = aux[src + 3];
      vol[o] = vol[src]; vol[o + 1] = vol[src + 1];
    }
  }
  return any;
}

// What a cloud is like (its base and top, how heaped, how icy) is carried on a kilometre above and below it, where its
// cover is none: read between two levels, a cloud's edge then keeps the cloud's own character, instead of sliding
// toward "a flat sheet lying on the ground", which is what zeros say.
function carryOut(vol, aux) {
  const L = N * N * 4;
  for (const dir of [-1, 1]) for (let i = 0; i < N * N; i++) {
    let left = 0, src = -1;
    for (let n = 0; n < NZ; n++) {
      const o = (dir > 0 ? n : NZ - 1 - n) * L + i * 4;
      if (aux[o + 3] > 0) { src = o; left = 4; continue; }
      if (left-- <= 0) continue;
      aux[o + 1] = aux[src + 1]; aux[o + 2] = aux[src + 2]; aux[o + 3] = aux[src + 3];
      vol[o] = vol[src]; vol[o + 1] = vol[src + 1];
    }
  }
}

function derive(head, vol, aux) {
  const terrain = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) terrain[i] = (head.terrain[i] || 0) / 1000;
  // (decoded frames are kept: copies, so the cache's bytes stay as the server sent them)
  vol = Uint8Array.from(vol); aux = Uint8Array.from(aux);
  const grounded = groundCloud(vol, aux, terrain);
  carryOut(vol, aux);
  const wind = new Float32Array(NZ * 4);
  for (let k = 0; k < NZ; k++) { wind[k * 4] = head.profile.u[k] || 0; wind[k * 4 + 1] = head.profile.v[k] || 0; }
  // anvils: ice cloud aloft with clear air under it; mammatus hang from their base (the server goes by the same rule
  // when it says where they can be seen from: pouches() in data/sky.py)
  const anvil = new Float32Array(N * N * 2);
  if (head.mammatus > 0) {
    const strength = new Float32Array(N * N), base = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const at = (k) => ((k * N + j) * N + i) * 4;
      let k = NZ - 1;
      while (k >= 20 && !(aux[at(k)] > 18 && vol[at(k) + 1] >= vol[at(k)])) k--;
      if (k < 20) continue;
      let kb = k;
      while (kb > 18 && aux[at(kb - 1)] > 18) kb--;
      let clear = 0;
      for (let q = kb - 1; q >= Math.max(0, kb - 6); q--) if (aux[at(q)] < 8) clear++;
      if (clear < 5 || kb * DZ < 5) continue;
      base[j * N + i] = kb * DZ;
      // (pouches hang from a solid anvil, not from the thin veil it frays into)
      const solid = Math.min(1, Math.max(0, (aux[at(kb)] / 255 - 0.35) / 0.5));
      strength[j * N + i] = Math.min(1, wc(vol[at(kb) + 1]) * 25 + 0.3) * solid * solid * (3 - 2 * solid);
    }
    let any = false;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let s = 0, w = 0, b = 0, bw = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const jj = Math.min(N - 1, Math.max(0, j + dj)), ii = Math.min(N - 1, Math.max(0, i + di));
        s += strength[jj * N + ii]; w++;
        if (base[jj * N + ii] > 0) { b += base[jj * N + ii]; bw++; }
      }
      anvil[(j * N + i) * 2] = bw ? b / bw / ZTOP : 0;
      anvil[(j * N + i) * 2 + 1] = (s / w) * (base[j * N + i] > 0 ? 1 : 0.6);
      any ||= bw > 0;
    }
    // The base height is carried on past the anvil's outline, ring by ring. Left at zero there, the texture
    // filter would slide it from the anvil's height to the ground across one cell, and hang a curtain of
    // pouches down that slope all round the anvil (their strength alone says where the anvil ends).
    for (let pass = 0; any && pass < 2 * N; pass++) {
      let left = 0;
      const prev = Float32Array.from(anvil);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        if (prev[(j * N + i) * 2] > 0) continue;
        let b = 0, bw = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const jj = j + dj, ii = i + di;
          if (jj < 0 || ii < 0 || jj >= N || ii >= N) continue;
          const v = prev[(jj * N + ii) * 2];
          if (v > 0) { b += v; bw++; }
        }
        if (bw) anvil[(j * N + i) * 2] = b / bw; else left++;
      }
      if (!left) break;
    }
  }
  // the underside of the anvil, where there is one: ice cloud aloft with clear air under it (spider lightning
  // runs along it, just beneath)
  let anvilBase = 0;
  {
    const bases = [];
    for (let j = 0; j < N; j += 2) for (let i = 0; i < N; i += 2) {
      const at = (k) => ((k * N + j) * N + i) * 4;
      let k = NZ - 1;
      while (k >= 20 && !(aux[at(k)] > 30 && vol[at(k) + 1] >= vol[at(k)])) k--;
      if (k < 20) continue;
      let kb = k;
      while (kb > 16 && aux[at(kb - 1)] > 30) kb--;
      let clear = 0;
      for (let q = kb - 1; q >= Math.max(0, kb - 4); q--) if (aux[at(q)] < 10) clear++;
      if (clear >= 3) bases.push(kb * DZ);
    }
    if (bases.length >= 3) { bases.sort((a, b) => a - b); anvilBase = bases[bases.length >> 1]; }
  }
  // height bands holding anything to draw (the clouds are ray-marched only through these)
  const occ = (head.occ || []).slice();
  // (what was carried down under the model's ground counts too)
  for (let k = 0; k < NZ; k++) {
    let m = 0;
    for (let i = 0; i < N * N; i++) { const o = (k * N * N + i) * 4; m = Math.max(m, aux[o] / 255, Math.min(1, (wc(vol[o + 2]) + wc(vol[o + 3])) * 40)); }
    occ[k] = Math.max(occ[k] || 0, m);
  }
  const levels = [];
  for (let k = 0; k < NZ; k++) if ((occ[k] || 0) > 0.008) levels.push(k);
  const bands = [];
  for (const k of levels) {
    const lo = Math.max(0, k - 1) * DZ, hi = Math.min(NZ, k + 2) * DZ;
    if (bands.length && lo <= bands[bands.length - 1][1] + 0.01) bands[bands.length - 1][1] = Math.max(bands[bands.length - 1][1], hi);
    else bands.push([lo, hi]);
  }
  if (head.mammatus > 0) {
    let lowest = 99;
    for (let i = 0; i < N * N; i++) if (anvil[i * 2] > 0) lowest = Math.min(lowest, anvil[i * 2] * ZTOP);
    if (lowest < 99) bands.push([lowest - 1.7, lowest + 0.3]);
  }
  // A band that starts at the bottom of the box holds cloud or rain that reaches the ground: it goes on down
  // (the real ground can be lower than the point's model ground, a valley below the point).
  if (bands.length && bands[0][0] <= DZ + 1e-6) bands[0][0] = -GROUND_DEPTH;
  // which levels hold anything, widened by the three levels the renderer's warp can reach
  const filled = new Uint8Array(NZ);
  for (const k of levels) for (let q = Math.max(0, k - 3); q <= Math.min(NZ - 1, k + 3); q++) filled[q] = 1;
  return { head, vol, aux, terrain, wind, anvil, anvilBase, bands: mergeBands(bands), filled, grounded, overhead: overhead(vol, aux) };
}
// how far below the point's ground the lowest band may reach
export const GROUND_DEPTH = 3;

// How much daylight the cloud over the point lets down to the ground: what an eye standing there adapts to.
// Worked out with the renderer's own optics down the columns within about 10 km of the point.
//   open: the share of the sky there that is clear, deck: what the cloudy rest lets through, diffused.
function overhead(vol, aux) {
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const mixf = (a, b, t) => a + (b - a) * t;
  let open = 0, deck = 0, w = 0, n = 0;
  for (let j = N / 2 - 3; j < N / 2 + 3; j++) for (let i = N / 2 - 3; i < N / 2 + 3; i++) {
    let tau = 0, cmax = 0;
    for (let k = 0; k < NZ; k++) {
      const o = ((k * N + j) * N + i) * 4;
      const cov = aux[o] / 255;
      if (cov < 0.06) continue;
      const liq = wc(vol[o]), ice = wc(vol[o + 1]);
      const iceF = Math.min(1, Math.max(0, 2.56 * ice / (ice + liq + 1e-5) - 0.96)), cum = aux[o + 1] / 255;
      const heap = sm(0.52, 0.8, cum), cir = sm(0.4, 0.75, iceF) * (1 - sm(0.3, 0.6, cum));
      const cell = sm(0.12, 0.5, cum) * (1 - heap) * (1 - sm(0.3, 0.7, iceF));
      const floor = mixf(mixf(mixf(10, 22, cell), 0.3, cir), 50, heap);
      // (a heap is about 0.6 of full density on average; a sheet thins with its cover)
      const dens = mixf(mixf(Math.sqrt(cov), cov, cir) * 0.75, 0.6, heap);
      tau += Math.max(150 * (liq + 0.1733 * ice), floor) * dens * DZ;
      cmax = Math.max(cmax, cov);
    }
    const c = cmax * cmax;
    open += 1 - c; deck += c / (1 + 0.11 * tau); w += c; n++;
  }
  return { open: open / n, deck: w > 1e-3 ? deck / w : 1 };
}

// How far (km east, north) the clouds of each height band moved between two frames of the same place: the
// shift that best lines up the earlier frame's cloud cover with the later one's. This is what lets the view
// carry clouds across the sky between model hours instead of fading one hour out and the next in. Bands
// with nothing to follow (clear, or a featureless overcast) and pairs that don't match anywhere get zero,
// as does anything that would have to move more than 36 km.
const CELL = 3, REACH = 12;
function coverMap(f, z0, z1) {
  const m = new Float32Array(N * N);
  const k0 = Math.max(0, Math.floor(z0 / DZ)), k1 = Math.min(NZ - 1, Math.ceil(z1 / DZ));
  for (let k = k0; k <= k1; k++) {
    const o = k * N * N * 4;
    for (let i = 0; i < N * N; i++) { const c = f.aux[o + i * 4]; if (c > m[i]) m[i] = c; }
  }
  let mean = 0;
  for (let i = 0; i < N * N; i++) mean += m[i];
  mean /= N * N;
  let v = 0;
  for (let i = 0; i < N * N; i++) { m[i] -= mean; v += m[i] * m[i]; }
  return { m, v: v / (N * N) };
}
export function flow(fa, fb, bands, guess = []) {
  return bands.map(([z0, z1], bi) => {
    const A = coverMap(fa, z0, z1), B = coverMap(fb, z0, z1);
    if (A.v < 40 || B.v < 40) return [0, 0];             // (cover is in bytes: under about 2.5 % variation)
    const g = guess[bi] || [0, 0];
    const score = (sx, sy) => {
      let ab = 0, aa = 0, bb = 0;
      const x0 = Math.max(0, -sx), x1 = Math.min(N, N - sx), y0 = Math.max(0, -sy), y1 = Math.min(N, N - sy);
      for (let y = y0; y < y1; y++) {
        const ra = y * N, rb = (y + sy) * N + sx;
        for (let x = x0; x < x1; x++) { const a = A.m[ra + x], b = B.m[rb + x]; ab += a * b; aa += a * a; bb += b * b; }
      }
      return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
    };
    // a coarse pass over every other cell, then the cells around the best of those
    let best = -2, bx = 0, by = 0;
    const consider = (sx, sy) => {
      // (ties go to the wind's own guess, and to staying put)
      const sc = score(sx, sy) - 0.004 * Math.hypot(sx - g[0] / CELL, sy - g[1] / CELL);
      if (sc > best) { best = sc; bx = sx; by = sy; }
    };
    for (let sy = -REACH; sy <= REACH; sy += 2) for (let sx = -REACH; sx <= REACH; sx += 2) consider(sx, sy);
    const cx = bx, cy = by;
    for (let sy = cy - 1; sy <= cy + 1; sy++) for (let sx = cx - 1; sx <= cx + 1; sx++) if (Math.abs(sx) <= REACH && Math.abs(sy) <= REACH) consider(sx, sy);
    const here = score(bx, by), stay = score(0, 0);
    if (here < 0.35 || here < stay + 0.04) return [0, 0];
    // between cells: the top of a parabola through the scores either side
    const sub = (m, c, p) => { const d = m - 2 * c + p; return d < -1e-6 ? Math.max(-0.5, Math.min(0.5, 0.5 * (m - p) / d)) : 0; };
    const fx = Math.abs(bx) < REACH ? sub(score(bx - 1, by), here, score(bx + 1, by)) : 0;
    const fy = Math.abs(by) < REACH ? sub(score(bx, by - 1), here, score(bx, by + 1)) : 0;
    return [(bx + fx) * CELL, (by + fy) * CELL];
  });
}

export function mergeBands(list) {
  const b = list.map((x) => [Math.max(x[0] < 0 ? -GROUND_DEPTH : 0, x[0]), Math.min(ZTOP, x[1])]).filter((x) => x[1] > x[0]).sort((a, c) => a[0] - c[0]);
  const out = [];
  for (const x of b) {
    if (out.length && x[0] <= out[out.length - 1][1] + 0.05) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]);
    else out.push([...x]);
  }
  while (out.length > 6) {
    let gi = 0, g = 1e9;
    for (let i = 0; i < out.length - 1; i++) if (out[i + 1][0] - out[i][1] < g) { g = out[i + 1][0] - out[i][1]; gi = i; }
    out[gi][1] = out[gi + 1][1];
    out.splice(gi + 1, 1);
  }
  return out;
}

// Fetches frames, a few at a time, and keeps the decoded ones. What the view is waiting for jumps the queue
// ahead of what was only fetched in case it is wanted next.
export class Loader {
  constructor(cap = 48) {
    this.cache = new Map();     // id -> Promise<frame>
    this.done = new Map();      // id -> frame, for the ones that have arrived
    this.cap = cap;
    this.active = 0;
    this.queue = [];
  }

  get(id, urgent = true) {
    let p = this.cache.get(id);
    if (p) {
      this.cache.delete(id); this.cache.set(id, p);
      if (urgent) { const i = this.queue.findIndex((j) => j.id === id); if (i > 0) this.queue.unshift(...this.queue.splice(i, 1)); }
      return p;
    }
    p = new Promise((resolve, reject) => {
      const job = { id, resolve, reject };
      if (urgent) this.queue.unshift(job); else this.queue.push(job);
    });
    p.then((f) => { if (this.cache.get(id) === p) this.done.set(id, f); }, () => { if (this.cache.get(id) === p) this.cache.delete(id); });
    this.cache.set(id, p);
    while (this.cache.size > this.cap) { const k = this.cache.keys().next().value; this.cache.delete(k); this.done.delete(k); }
    this._pump();
    return p;
  }

  // the frame, if it has already arrived
  peek(id) { return this.done.get(id) || null; }

  // forget what was only queued in case (the view moved somewhere else)
  drop(keep) {
    this.queue = this.queue.filter((j) => { if (keep(j.id)) return true; this.cache.delete(j.id); j.reject(new ApiError("Cancelled", -1)); return false; });
  }

  _pump() {
    while (this.active < 4 && this.queue.length) {
      const job = this.queue.shift();
      this.active++;
      this._fetch(job.id).then(job.resolve, job.reject).finally(() => { this.active--; this._pump(); });
    }
  }

  async _fetch(id) {
    let resp;
    try {
      resp = await fetch(urlFor(id), { credentials: "same-origin", headers: { "X-Mammatus": "1" } });
    } catch {
      throw new ApiError(navigator.onLine ? "Can't reach the server." : "You're offline.", 0);
    }
    if (!resp.ok) {
      let msg = resp.statusText;
      try { msg = (await resp.json()).detail || msg; } catch { /* not json */ }
      throw new ApiError(msg, resp.status);
    }
    const f = decodeFrame(await resp.arrayBuffer());
    f.id = id;
    f.key = id;
    return f;
  }
}
