// The clouds of the Sky view: their volumes, the light in them, and the picture of them (clouds-gl.js has the
// shaders and says what each step is for). The renderer (render.js) owns the context, the weather and the rest
// of the scene, and asks this for a picture of the clouds each frame.
import { loadImage } from "../engine/gl.js";
import * as G from "./clouds-gl.js";
import { Rest } from "./rest.js";

const NZ = 64, ZTOP = 16, DZ = ZTOP / NZ, BOX = 120;
const ZERO2 = [0, 0];
const ZERO = { x: 0, y: 0, run: 0, dx: 1, dy: 0, sx: 0, sy: 0, vx: 0, vy: 0 };
const R2 = [0.7548776662466927, 0.5698402909980532];          // the most even way to keep adding points to a square
// How clouds live, at true speed: seconds a head on them takes to swell, climb and slump again (half a mile across,
// 200 m, 50 m: eddies turn over the faster the smaller they are, their edges moving at a metre a second or a little
// less, as those of fair-weather cumulus do); how long the noise takes to go round that thickens and thins a sheet (its wide patches, its small ones) and cirrus: a patch lasts about a twentieth of it; how fast
// a storm's towers climb, and rain falls (km/s)
// (LIFE: seconds from each of the simulation's moments to the next, and from the last back round to the first)
const LIFE = [105, 105, 105, 285], ROUND = LIFE.reduce((a, b) => a + b);
const TURN = [800, 330, 130], PATCH = [36000, 12000, 60000, 20000], CLIMB = 0.006, FALL = 0.008;

// How wide the patterns are laid in a band of clouds: larger heaps in a deeper layer, larger cells in a lower one.
// (Whole powers of two of one another, so a pattern can start over where the drift does.)
export function tilesFor(band) {
  const mid = (Math.max(band[0], 0) + band[1]) / 2, thick = band[1] - Math.max(band[0], 0);
  const heaps = thick > 2.6 ? 25.6 : 12.8;
  const cells = mid < 2.2 ? 25.6 : mid < 6.6 ? 12.8 : 3.2;
  return [heaps, cells];
}
const bandSig = (b) => (b || []).map((x) => `${x[0].toFixed(2)},${x[1].toFixed(2)}`).join("|");

export class Clouds {
  constructor(r) {
    this.r = r;
    const gl = r.gl, low = r.lowPower;
    this.gl = gl;
    this.shaders = G;
    this.ready = false;
    this.maxSteps = low ? 84 : 130;
    this.litN = low ? 64 : 112;                    // voxels across each light box ...
    this.litZ = low ? 24 : 40;                     // ... and slices in it
    this.size = 0.8;                               // the finished cloud picture against the canvas
    this.ratio = low ? 3 : 2.6;                    // its pixels to a ray, each way
    this.n = 0;                                    // pictures marched
    this.reset = true;
    this.hist = 0;
    this.lit = [this._litVol(), this._litVol()];   // one in use, one being drawn
    this.front = null;                             // what the one in use was drawn for
    this.job = null;
    this.litFB = gl.createFramebuffer();
    // the sweep through the whole weather box
    const n = r.volN;
    const vol = () => this._vol(n, NZ, gl.RGBA16F);
    this.lv = vol(); this.lvNext = vol();
    this.lv2 = null; this.lv2Next = null;          // (made the first time the light comes from below the horizon)
    this._mkVol = vol;
    this.run = [0, 1, 2, 3].map(() => r._tex2D(n, n, gl.RGBA16F, gl.RGBA, gl.FLOAT, null));      // [3] ends up holding the whole column
    this.lightFB = gl.createFramebuffer();
    this.lightDrift = null;
    this.lightSig0 = null; this.lightAt = 0; this.lightDue = true; this.sweeping = null;
    this.vp = null;
    this.rest = new Rest(this);
  }

  _vol(n, d, fmt) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texStorage3D(gl.TEXTURE_3D, 1, fmt, n, n, d);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  _litVol() { return this._vol(this.litN, this.litZ * 2, this.gl.RGBA8); }

  _prog(name, fs) { return this.r._prog(`c:${name}`, this.r.shaders.QUAD_VS, fs); }
  // [name, vertex, fragment shader] of all of them
  programs() {
    const S = this.shaders;
    return Object.entries({ noise: S.NOISE3_FS, les: S.LES_FS, unpack: UNPACK_FS, sweep: S.SWEEP_FS, lit: S.LIT_FS, shade: S.SHADE_FS, march: S.MARCH_FS, gather: S.GATHER_FS, motion: S.MOTION_FS, show: S.SHOW_FS, sum: S.SUM_FS, share: S.SHARE_FS, shshow: S.SHSHOW_FS }).map(([k, fs]) => [`c:${k}`, this.r.shaders.QUAD_VS, fs]);
  }

  // ---------------------------------------------------------------- the patterns
  // The noise is made here, a few slices a frame while the camera is still on its way in; the simulation's tile and
  // the sheet patterns arrive as two pictures and are unpacked.
  make() {
    if (this.noise || this.ready) return;
    const gl = this.gl;
    const mk = (n, fmt, levels) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, levels, fmt, n[0], n[0], n[1]);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_3D, p, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, this.r.lowPower ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    };
    this.noise = { tex: mk([128, 128], gl.RGBA8, 8), z: 0, fb: gl.createFramebuffer(), pics: null };
    gl.bindTexture(gl.TEXTURE_3D, this.noise.tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
    this.noise.les = mk([256, 64], gl.RGBA8, 9);
    gl.bindTexture(gl.TEXTURE_3D, this.noise.les);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    const fetchThem = (wait) => Promise.all([loadImage("img/sky/heaps-0.webp"), loadImage("img/sky/sheets.webp"), fetch("img/sky/heaps-cut.json").then((r) => r.json())]).then((p) => { if (this.noise) { this.noise.pics = p; this.onPics?.(); } },
      () => { if (!this.r.lost) setTimeout(() => fetchThem(Math.min(wait * 2, 60000)), wait); });          // (no connection: asked for again, now and then)
    fetchThem(3000);
  }

  _raw(img) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return t;
  }

  _makeStep(budget) {
    const gl = this.gl, J = this.noise, r = this.r;
    if (!J) return;
    gl.disable(gl.BLEND);
    if (J.z < 128) {
      const p = r._use(this._prog("noise", this.shaders.NOISE3_FS));
      gl.bindFramebuffer(gl.FRAMEBUFFER, J.fb);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.viewport(0, 0, 128, 128);
      gl.uniform1f(p.uniforms.u_size, 128);
      r._quad(p);
      for (; J.z < 128 && budget > 0; J.z++, budget--) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, J.tex, 0, J.z);
        gl.uniform1f(p.uniforms.u_slice, (J.z + 0.5) / 128);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      return;
    }
    if (!J.pics) return;
    this.cuts = J.pics[2].map((t) => new Float32Array(t.flat()));
    this.when = null;
    this._moment(J.les, J.fb, J.pics[0], [true, true, true, true]);
    // the four sheet patterns, a quarter of the picture each, into the four channels of one that tiles
    const flat = this._raw(J.pics[1]);
    const sheet = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sheet);
    gl.texStorage2D(gl.TEXTURE_2D, 11, gl.RGBA8, 1024, 1024);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const p = r._use(this._prog("unpack", UNPACK_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, J.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sheet, 0);
    gl.viewport(0, 0, 1024, 1024);
    r._bind(p, "u_src", flat);
    r._draw(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(flat);
    gl.deleteFramebuffer(J.fb);
    for (const t of [J.tex, J.les]) { gl.bindTexture(gl.TEXTURE_3D, t); gl.generateMipmap(gl.TEXTURE_3D); }
    gl.bindTexture(gl.TEXTURE_2D, sheet);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.tex = { noise: J.tex, les: J.les, sheet };
    this.noise = null;
    this.ready = true;
    this.reset = true;
  }

  // one of the simulation's moments, from its picture into its channel (or channels) of the volume
  _moment(les, fb, pic, into) {
    const gl = this.gl, r = this.r, src = this._raw(pic), p = r._use(this._prog("les", this.shaders.LES_FS));
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, 256, 256);
    gl.colorMask(...into);
    r._bind(p, "u_src", src);
    r._quad(p);
    for (let z = 0; z < 64; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, les, 0, z);
      gl.uniform1f(p.uniforms.u_z, z);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.colorMask(true, true, true, true);
    gl.deleteTexture(src);
  }

  // The other three moments of the simulation: fetched once there is a sky to look at, and only then do its clouds begin
  // to live. (Until they are in, all four are the first.)
  async live(at) {
    if (this.living || !this.ready) return;
    this.living = true;
    try {
      for (const k of [1, 2, 3]) {
        const pic = await loadImage(`img/sky/heaps-${k}.webp`), gl = this.gl;
        if (this.r.lost) return;
        const fb = gl.createFramebuffer();
        this._moment(this.tex.les, fb, pic, [0, 1, 2, 3].map((c) => c === k));
        gl.deleteFramebuffer(fb);
      }
      this.gl.bindTexture(this.gl.TEXTURE_3D, this.tex.les);
      this.gl.generateMipmap(this.gl.TEXTURE_3D);
      this.when = at();
    } catch { setTimeout(() => { this.living = false; }, 60000); }      // (they drift and turn over all the same; asked for again in a minute)
  }

  // how much of each moment shows at a time on the drift's clock, and where that puts the surface
  _life(at) {
    const w = [0, 0, 0, 0];
    if (this.when == null) { w[0] = 1; return { w, cut: this.cuts[0] }; }
    let t = (((at - this.when) % ROUND) + ROUND) % ROUND, i = 0;
    while (i < 3 && t >= LIFE[i]) t -= LIFE[i++];
    const f = Math.min(1, t / LIFE[i]), x = i * 4 + f * 4, a = Math.floor(x) % 16, b = (a + 1) % 16, k = x - Math.floor(x);
    w[i] = 1 - f; w[(i + 1) % 4] = f;
    const A = this.cuts[a], B = this.cuts[b], cut = (this._cut ||= new Float32Array(192));
    for (let n = 0; n < 192; n++) cut[n] = A[n] + (B[n] - A[n]) * k;
    return { w, cut };
  }

  // ---------------------------------------------------------------- what the shaders are told
  // the weather and the patterns, and how far everything has moved
  _shape(p, s) {
    const r = this.r, gl = this.gl, u = p.uniforms, w = s.weather;
    const a = r.frames.get(w.a) || r.empty, b = r.frames.get(w.b) || a;
    r._bind(p, "u_w1", r.w1, gl.TEXTURE_3D);
    r._bind(p, "u_w2", r.w2, gl.TEXTURE_3D);
    r._bind(p, "u_noise", this.tex.noise, gl.TEXTURE_3D);
    r._bind(p, "u_les", this.tex.les, gl.TEXTURE_3D);
    r._bind(p, "u_sheet", this.tex.sheet);
    r._bind(p, "u_anvil", (w.mix > 0.5 ? b : a).anvil);
    if (u.u_occ) {
      r._bind(p, "u_occ", r.occ[0].tex, gl.TEXTURE_3D);
      gl.uniform4f(u.u_occR, 0.5 * BOX / r.occ[0].w, 0.5 * ZTOP / r.occ[0].d, 0.5 * BOX / r.occ[1].w, 0.5 * ZTOP / r.occ[1].d);
    }
    const t = w.at || 0;
    if (u.u_rise) gl.uniform1f(u.u_rise, t * CLIMB % (25.6 * 64));
    if (u.u_fall) gl.uniform1f(u.u_fall, t * FALL % 1920);
    if (u.u_turn) gl.uniform3f(u.u_turn, ...TURN.map((T) => (t / T % 1) * 2 * Math.PI));
    if (u.u_morph) gl.uniform4f(u.u_morph, ...PATCH.map((T) => t / T % 1));
    if (u.u_when) { const l = this._life(t); gl.uniform4f(u.u_when, ...l.w); gl.uniform4fv(u.u_share, l.cut); }
    if (u.u_mammatus) { gl.uniform1f(u.u_mammatus, w.mammatus || 0); gl.uniform2f(u.u_anvilAt, ...(w.anvilAt || ZERO2)); }
    if (u.u_ext) gl.uniform1f(u.u_ext, w.ext ?? 1);
    if (u.u_appear) gl.uniform1f(u.u_appear, w.appear ?? 1);
  }

  _bands(p, s) {
    const gl = this.gl, u = p.uniforms, w = s.weather, nb = Math.min(6, w.bands.length);
    const bands = new Float32Array(12), drift = new Float32Array(24), dir = new Float32Array(24);
    for (let i = 0; i < nb; i++) {
      const d = w.drift?.[i] || ZERO, t = d.tiles || tilesFor(w.bands[i]);
      bands[i * 2] = w.bands[i][0]; bands[i * 2 + 1] = w.bands[i][1];
      drift[i * 4] = d.x; drift[i * 4 + 1] = d.y; drift[i * 4 + 2] = d.run;
      dir[i * 4] = d.dx; dir[i * 4 + 1] = d.dy; dir[i * 4 + 2] = t[0]; dir[i * 4 + 3] = t[1];
    }
    if (u.u_bands) gl.uniform2fv(u.u_bands, bands);
    if (u.u_bDrift) gl.uniform4fv(u.u_bDrift, drift);
    if (u.u_bDir) gl.uniform4fv(u.u_bDir, dir);
    if (u.u_nbands) gl.uniform1i(u.u_nbands, nb);
  }

  // the sweep's volumes, for what lies beyond the light boxes
  sweepUniforms(p, s) {
    const gl = this.gl, r = this.r;
    r._bind(p, "u_lv", this.lv, gl.TEXTURE_3D);
    r._bind(p, "u_lv2", this.lv2 || this.lv, gl.TEXTURE_3D);
    r._bind(p, "u_ctot", this.run[3]);
    if (p.uniforms.u_sunAbove) gl.uniform1f(p.uniforms.u_sunAbove, this.lv2 ? s.env.sunAbove : 1);
  }

  // how far each band's clouds have drifted since the sweep (km)
  _shift(s) {
    const out = new Float32Array(12), w = s.weather, L = this.lightDrift;
    if (!L || L.sig !== bandSig(w.bands)) return out;
    for (let i = 0; i < Math.min(6, w.bands.length); i++) {
      const d = w.drift?.[i], o = L.d[i];
      if (!d || !o) continue;
      const dx = d.x - o.x, dy = d.y - o.y;
      if (Math.abs(dx) < 50 && Math.abs(dy) < 50) { out[i * 2] = dx; out[i * 2 + 1] = dy; }       // (the drift starts over now and then)
    }
    return out;
  }

  // ---------------------------------------------------------------- light through the whole box
  _sigOf(s) { const e = s.env; return `${e.light.map((x) => x.toFixed(3))}|${e.sunAbove.toFixed(2)}|${(s.weather.mammatus || 0).toFixed(2)}`; }

  // Swept slice by slice: down from the top for a light above the horizon, and up from the ground as well when it
  // is near or below it. A sweep is spread over a few frames, into the volumes not in use.
  _sweepStart(s) {
    const passes = [false];
    if (s.env.sunAbove < 0.996) { this.lv2 ||= this._mkVol(); this.lv2Next ||= this._mkVol(); passes.push(true); }
    this.r.stats.sweeps++;
    const w = s.weather;
    return { s, passes, pi: 0, i: 0, drift: { sig: bandSig(w.bands), d: (w.drift || []).map((d) => ({ x: d.x, y: d.y })) } };
  }

  _sweepEnd(sw) {
    [this.lv, this.lvNext] = [this.lvNext, this.lv];
    if (sw.passes.length > 1) [this.lv2, this.lv2Next] = [this.lv2Next, this.lv2];
    this.lightDrift = sw.drift;
  }

  _sweepStep(sw, budget) {
    const gl = this.gl, r = this.r, s = sw.s, e = s.env, w = s.weather, n = r.volN;
    const up = sw.passes[sw.pi];
    const L = e.light, hl = Math.hypot(L[0], L[1]) || 1;
    const elev = Math.asin(Math.max(-1, Math.min(1, L[2])));
    // (a light on the horizon is treated as 4 degrees above or below it: its path through the box stays finite)
    const el = Math.max(up ? -elev : elev, 4 * Math.PI / 180);
    const k = DZ / Math.tan(el);
    const shift = [L[0] / hl * k, L[1] / hl * k];
    const sub = Math.max(1, Math.min(4, Math.ceil(k / (BOX / n) / 1.5)));
    const p = r._use(this._prog("sweep", this.shaders.SWEEP_FS));
    const u = p.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.lightFB);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, n, n);
    r._common(p, s);
    this._shape(p, s);
    const runUnit = r._bind(p, "u_run", this.run[2]);
    gl.uniform1f(u.u_n, n);
    gl.uniform1f(u.u_dz, DZ);
    gl.uniform2f(u.u_shift, shift[0], shift[1]);
    gl.uniform1f(u.u_path, 1 / Math.sin(el));
    gl.uniform1f(u.u_up, up ? 1 : 0);
    gl.uniform1i(u.u_sub, sub);
    r._quad(p);
    const vol = up ? this.lv2Next : this.lvNext;
    // (the sweep down ends in run[3], which then holds the whole column until the next sweep ends there too)
    const idx = (i) => (i === NZ - 1 && !up ? 3 : (i % 2 === 0 ? 0 : (up ? 2 : 1)));
    const mam = (w.mammatus || 0) > 0.01;
    const cost = sub > 1 ? (1 + sub) / 2 : 1;
    for (; sw.i < NZ && budget > 0; sw.i++) {
      const i = sw.i, z = up ? i : NZ - 1 - i;
      const empty = r.wZero[z] && !mam;
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.run[idx(i)], 0);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, vol, 0, z);
      gl.activeTexture(gl.TEXTURE0 + runUnit);
      gl.bindTexture(gl.TEXTURE_2D, this.run[i > 0 ? idx(i - 1) : 2]);
      gl.uniform1f(u.u_z0, z * DZ);
      gl.uniform1f(u.u_first, i === 0 ? 1 : 0);
      gl.uniform1f(u.u_empty, empty ? 1 : 0);
      const bi = r._bandAt((z + 0.5) * DZ, w.bands), d = w.drift?.[bi] || ZERO, t = d.tiles || tilesFor(w.bands[bi] || [0, 1]);
      gl.uniform4f(u.u_sDrift, d.x, d.y, d.run, 0);
      gl.uniform2f(u.u_sDir, d.dx, d.dy);
      gl.uniform2f(u.u_sTile, t[0], t[1]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      budget -= empty ? 0.12 : cost;
    }
    if (sw.i >= NZ) { sw.i = 0; sw.pi++; }
    return sw.pi >= sw.passes.length;
  }

  // ---------------------------------------------------------------- light near the viewer
  // A drawing of the two boxes: which heights, where each band's part lies, and what is left to draw
  _litPlan(s) {
    const w = s.weather, n = this.litN, Z = this.litZ, side = (s.cam.stylize || 0) > 0.5 || s.cam.far0;
    const sizes = side ? [32.768, 98.304] : [8.192, 32.768];
    const bands = w.bands.slice(0, 6);
    // slices shared out by thickness, a few at least to each
    const thick = bands.map((b) => b[1] - b[0]), sum = thick.reduce((a, b) => a + b, 0) || 1, least = 5;
    let left = Z - least * bands.length;
    const cnt = thick.map((t) => least + Math.floor(left * t / sum));
    let off = 0;
    const slices = cnt.map((c) => { const o = off; off += c; return [o, c]; });
    const c0 = s.cam.focus || [0, 0];
    const mid = sizes.map((size) => bands.map((b, i) => {
      const d = w.drift?.[i] || ZERO, v = size / n;
      return [Math.round((c0[0] - d.x) / v) * v, Math.round((c0[1] - d.y) / v) * v];
    }));
    const todo = [];
    sizes.forEach((_, bx) => bands.forEach((b, i) => { for (let k = 0; k < slices[i][1]; k++) todo.push([bx, i, k]); }));
    return { s, sizes, bands, sig: bandSig(bands), slices, mid, todo, at: 0 };
  }

  _litUniforms(p, plan) {
    const gl = this.gl, u = p.uniforms, Z = this.litZ;
    const box = new Float32Array(8), band = new Float32Array(48), z = new Float32Array(12);
    plan.sizes.forEach((size, bx) => {
      box.set([size, 1 / size, Z, 1 / (Z * 2)], bx * 4);
      plan.bands.forEach((b, i) => band.set([plan.mid[bx][i][0], plan.mid[bx][i][1], bx * Z + plan.slices[i][0], plan.slices[i][1]], (bx * 6 + i) * 4));
    });
    plan.bands.forEach((b, i) => z.set([b[0], Math.max(0.01, b[1] - b[0])], i * 2));
    if (u.u_litBox) gl.uniform4fv(u.u_litBox, box);
    if (u.u_litBand) gl.uniform4fv(u.u_litBand, band);
    if (u.u_litZ) gl.uniform2fv(u.u_litZ, z);
  }

  // draws `budget` more slices of the one not in use; true when it is whole, and then in use
  _litStep(budget) {
    const J = this.job, gl = this.gl, r = this.r, s = J.s, n = this.litN, w = s.weather;
    if (J.todo.length) {
      const p = r._use(this._prog("lit", this.shaders.LIT_FS));
      const u = p.uniforms;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.litFB);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      gl.viewport(0, 0, n, n);
      r._common(p, s);
      this._shape(p, s);
      this.sweepUniforms(p, s);
      this._litUniforms(p, J);
      gl.uniform1f(u.u_n, n);
      const sh = this._shift(s);
      r._quad(p);
      let last = null;
      while (J.at < J.todo.length && budget-- > 0) {
        const [bx, i, k] = J.todo[J.at++], [o, c] = J.slices[i], b = J.bands[i];
        if (last !== i) {
          const d = w.drift?.[i] || ZERO, t = d.tiles || tilesFor(b);
          gl.uniform4f(u.u_sDrift, d.x, d.y, d.run, 0);
          gl.uniform2f(u.u_sDir, d.dx, d.dy);
          gl.uniform2f(u.u_sTile, t[0], t[1]);
          gl.uniform2f(u.u_sShift, sh[i * 2], sh[i * 2 + 1]);
          gl.uniform1i(u.u_band, i);
          last = i;
        }
        gl.uniform1i(u.u_box, bx);
        gl.uniform1f(u.u_z, b[0] + (k + 0.5) / c * (b[1] - b[0]));
        gl.uniform1f(u.u_dz, (b[1] - b[0]) / c);
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.lit[1], 0, bx * this.litZ + o + k);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    if (J.at < J.todo.length) return false;
    this.lit.reverse();
    this.front = J;
    this.job = null;
    return true;
  }

  // For a finished picture (rest.js): true once the light is as that moment has it. Nobody sees it change (one picture goes
  // over into the next), so it is brought up to date only every few seconds, some of it each time this is asked.
  lightFor(s, now, baked) {
    this.light(s, now, { baked, every: this.r.lowPower ? 12000 : 9000, calm: true });
    return !this.sweeping && !this.job;
  }

  // Keeps both kinds of light up to date, a little each frame. `all`: finish now.
  light(s, now, { baked = false, all = false, every = this.r.lowPower ? 2400 : 1500, calm = false } = {}) {
    const low = this.r.lowPower;
    const sig = this._sigOf(s);
    // a change to be followed at once, or only the clouds' slow drift
    const changed = baked || sig !== this.lightSig0;
    this.lightSig0 = sig;
    if (changed || now - this.lightAt > every || !this.lightDrift) this.lightDue = true;
    if (all) { if (this.lightDue || this.sweeping) { this.sweeping = null; this.job = null; } }
    let done = false;
    if (!this.sweeping && this.lightDue && !this.job) { this.lightDue = false; this.lightAt = now; this.sweeping = this._sweepStart(s); }
    if (this.sweeping) {
      const go = () => this._sweepStep(this.sweeping, all || !this.lightDrift ? 1e9 : low ? 12 : 26);
      if (all || !this.lightDrift) while (!go()); else if (!go()) return false;
      this._sweepEnd(this.sweeping);
      this.sweeping = null;
      done = true;
      this.job = this._litPlan(s);
    }
    // (the boxes no longer hold these bands, or lie elsewhere: draw them again now)
    if (!this.job && (!this.front || this.front.sig !== bandSig(s.weather.bands.slice(0, 6)))) this.job = this._litPlan(s);
    if (this.job) {
      if (all || !this.front || (!calm && this.front.sig !== this.job.sig)) while (!this._litStep(1e9));
      else done = this._litStep(low ? 6 : 10) || done;
    }
    return done;
  }

  // the shadows of the clouds on the ground near the point
  shade(s, target, span) {
    const gl = this.gl, r = this.r;
    const p = r._use(this._prog("shade", this.shaders.SHADE_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    r._common(p, s);
    this._shape(p, s);
    r._demUniforms(p, s);
    this._bands(p, s);
    r._bind(p, "u_ctot", this.run[3]);
    gl.uniform2f(p.uniforms.u_size, target.w, target.h);
    gl.uniform1f(p.uniforms.u_span, span);
    r._draw(p);
  }

  // ---------------------------------------------------------------- the picture
  resize() {
    const r = this.r, gl = this.gl;
    this.rest.end();
    const w = Math.max(8, Math.round(r.W * this.size)), h = Math.max(8, Math.round(r.H * this.size));
    const rw = Math.max(4, Math.round(w / this.ratio)), rh = Math.max(4, Math.round(h / this.ratio));
    if (!this.cur || this.cur.w !== rw || this.cur.h !== rh) { r._free(this.cur); this.cur = r._target(rw, rh, [gl.RGBA16F, gl.RGBA16F], "nearest"); }
    if (!this.pic || this.pic[0].w !== w || this.pic[0].h !== h) {
      // (the picture so far is carried over to the new size)
      const old = this.pic && !this.reset ? this.pic[this.hist] : null;
      const next = [0, 1].map(() => r._target(w, h, [gl.RGBA16F, gl.RGBA16F]));
      if (old) {
        const p = r._use(r._prog("copy", r.shaders.QUAD_VS, r.shaders.COPY_FS));
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, next[0].fb);
        gl.viewport(0, 0, w, h);
        r._bind(p, "u_a", old.tex[0]);
        r._bind(p, "u_b", old.tex[1]);
        gl.uniform2f(p.uniforms.u_res, w, h);
        r._draw(p);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, next[0].fb);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
        this.reset = true;
      }
      this.pic?.forEach((t) => r._free(t));
      this.pic = next;
      this.hist = 0;
      r._free(this.sum); this.sum = null;
      this.rest.drop();
    }
  }

  // the picture that shows
  get out() { return this.rest.on ? this.rest.shown || this.rest.a.pic : this.pic[this.hist]; }

  // One complete picture of the clouds, small, each ray through the same spot (jit) of its own cell. `turn`: which of a
  // sequence of pictures it is
  march(s, jit, fine = 1, turn = this.n) {
    const gl = this.gl, r = this.r, e = s.env, w = s.weather, C = this.cur;
    const p = r._use(this._prog("march", this.shaders.MARCH_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, C.fb);
    gl.viewport(0, 0, C.w, C.h);
    r._common(p, s);
    this._shape(p, s);
    this._bands(p, s);
    this.sweepUniforms(p, s);
    r._demUniforms(p, s);
    r._flashUniforms(p, s);
    const u = p.uniforms;
    r._bind(p, "u_lit", this.lit[0], gl.TEXTURE_3D);
    if (this.front) this._litUniforms(p, this.front);
    r._bind(p, "u_sceneDepth", r.bg.tex[1]);
    gl.uniform2f(u.u_rayRes, C.w, C.h);
    gl.uniform2f(u.u_jit, jit[0], jit[1]);
    gl.uniform1f(u.u_step, turn % 4096);
    gl.uniform1f(u.u_pixAngle, s.cam.fov / this.pic[0].h);
    gl.uniform1i(u.u_maxSteps, Math.round(this.maxSteps * (s.cam.cut[3] > 0.5 ? 1.2 : 1) / fine));
    gl.uniform1f(u.u_stride, fine);
    gl.uniform1i(u.u_taps, r.lowPower ? 2 : 3);
    gl.uniform1f(u.u_fill, e.fill ?? 1);
    gl.uniform1f(u.u_far, s.cam.far);
    gl.uniform1f(u.u_zLow, Math.min(0, (r.dem.min ?? 0) * (s.ground?.relief ?? 1) - (s.zOff || 0) - 0.05));
    gl.uniform2fv(u.u_lShift, this._shift(s));
    gl.uniform3fv(u.u_cityCol, e.cityCol);
    gl.uniform1f(u.u_groundAlb, e.groundAlb);
    r._draw(p);
    this.jit = jit;
    this.n++;
  }

  jitter(i = this.n) { return [(0.5 + i * R2[0]) % 1, (0.5 + i * R2[1]) % 1]; }

  // march, and lay it into the picture
  draw(s, { moving = false, changing = false } = {}) {
    const gl = this.gl, r = this.r, e = s.env, w = s.weather;
    this.rest.end();
    this.march(s, this.jitter());
    r._mark("cloud");
    const src = this.pic[this.hist], dst = this.pic[1 - this.hist];
    const p = r._use(this._prog("gather", this.shaders.GATHER_FS));
    const u = p.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, dst.w, dst.h);
    r._bind(p, "u_cur", this.cur.tex[0]);
    r._bind(p, "u_curEx", this.cur.tex[1]);
    r._bind(p, "u_hist", src.tex[0]);
    r._bind(p, "u_histEx", src.tex[1]);
    r._bind(p, "u_sceneDepth", r.bg.tex[1]);
    gl.uniformMatrix4fv(u.u_invVP, false, s.cam.invVP);
    gl.uniformMatrix4fv(u.u_prevVP, false, this.vp || s.cam.vp);
    gl.uniform3fv(u.u_camPos, s.cam.pos);
    gl.uniform3fv(u.u_prevPos, this.eye || s.cam.pos);
    gl.uniform2f(u.u_res, dst.w, dst.h);
    gl.uniform2f(u.u_rayRes, this.cur.w, this.cur.h);
    gl.uniform2f(u.u_jit, this.jit[0], this.jit[1]);
    // (at rest the picture gathers many rays to a pixel; with everything on the move it keeps to the last few)
    const rays = this.ratio * this.ratio;
    gl.uniform1f(u.u_alpha, changing ? Math.min(0.9, 0.09 * rays) : moving ? Math.min(0.6, 0.05 * rays) : Math.min(0.4, 0.022 * rays));
    gl.uniform1f(u.u_floor, changing ? 0.12 : moving ? 0.06 : 0.02);
    gl.uniform1f(u.u_box, changing ? 1.0 : moving ? 1.35 : 2.2);
    // (no film goes this far between two pictures: a leap elsewhere, and nothing of the picture so far is of use there)
    const leap = this.eye && Math.hypot(...s.cam.pos.map((x, i) => x - this.eye[i])) > 20;
    gl.uniform1f(u.u_reset, this.reset || leap ? 1 : 0);
    gl.uniform1f(u.u_unit, 0.9 * e.exposure);
    gl.uniform1f(u.u_far, s.cam.far);
    gl.uniform1f(u.u_zOff, s.zOff || 0);
    this._bands(p, s);
    const vel = new Float32Array(18);
    for (let i = 0; i < Math.min(6, w.bands.length); i++) { const d = w.drift?.[i]; if (d) { vel[i * 3] = d.vx || 0; vel[i * 3 + 1] = d.vy || 0; } }
    gl.uniform3fv(u.u_bVel, vel);
    r._draw(p);
    this.hist = 1 - this.hist;
    this.reset = false;
    this.vp = s.cam.vp; this.eye = s.cam.pos;
    r._mark("gather");
  }

  // ---- one moment drawn out in full: small pictures of it, summed, then shared out
  clearSum() {
    const gl = this.gl, r = this.r;
    this.sum ||= r._target(this.pic[0].w, this.pic[0].h, [gl.RGBA16F, gl.RGBA16F], "nearest");
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sum.fb);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
  }
  // the i-th of them
  addTo(s, i, fine = 1) {
    const gl = this.gl, r = this.r, { w, h } = this.sum;
    this.march(s, this.jitter(i), fine, i);
    const p = r._use(this._prog("sum", this.shaders.SUM_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sum.fb);
    gl.viewport(0, 0, w, h);
    r._bind(p, "u_cur", this.cur.tex[0]);
    r._bind(p, "u_curEx", this.cur.tex[1]);
    gl.uniform2f(p.uniforms.u_res, w, h);
    gl.uniform2f(p.uniforms.u_rayRes, this.cur.w, this.cur.h);
    gl.uniform2f(p.uniforms.u_jit, this.jit[0], this.jit[1]);
    gl.uniform1f(p.uniforms.u_far, s.cam.far);
    r._bind(p, "u_sceneDepth", r.bg.tex[1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    r._draw(p);
    gl.disable(gl.BLEND);
  }
  share(dst) {
    const gl = this.gl, r = this.r, p = r._use(this._prog("share", this.shaders.SHARE_FS));
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, dst.w, dst.h);
    r._bind(p, "u_sum", this.sum.tex[0]);
    r._bind(p, "u_sumEx", this.sum.tex[1]);
    r._draw(p);
  }

  // This very moment, as finely as can be, the clouds held where they are
  still(s, rays) {
    this.rest.end();
    this.clearSum();
    for (let i = 0; i < rays; i++) this.addTo(s, i, 0.6);
    this.share(this.pic[this.hist]);
    this.reset = false;
    this.vp = s.cam.vp; this.eye = s.cam.pos;
  }
}

const UNPACK_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_src;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o = vec4(texelFetch(u_src, p, 0).r, texelFetch(u_src, p + ivec2(1024, 0), 0).r, texelFetch(u_src, p + ivec2(0, 1024), 0).r, texelFetch(u_src, p + ivec2(1024, 1024), 0).r);
}`;
