// WebGL2 renderer for the Sky view, on its own canvas and context.
//
// What is drawn only when it changes: the atmosphere's lookups (when the sun moves), the weather volumes (when
// the hour, the blend between two hours or the place changes) and the light through them (then, and a few slices
// a frame as the clouds drift). Every frame: the background (sky, sun, moon, stars, the land), one complete
// picture of the clouds gathered with the ones before it (clouds.js), then a composite pass (haze, light shafts,
// halos, rainbows, lightning glow, glare, tone mapping, dither) and the bolts.
import { compile, begin, finish, loadImage } from "../engine/gl.js";
import * as S from "./shaders.js";
import { AuroraPass } from "./aurora.js";
import { Terrain, HALF } from "./terrain.js";
import { blueNoise, BLUE_SIZE } from "./blue.js";
import { LAND_HALF } from "./land.js";
import { Clouds } from "./clouds.js";
import { Ground } from "./ground.js";

export const N = 40, NZ = 64;
const ZTOP = 16, DZ = ZTOP / NZ, BOX = 120;

// ------------------------------------------------------------------ small matrix kit (column-major)
export const M4 = {
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  },
  // perspective with a vertical lens shift (the frustum slides up by `shift` NDC units)
  persp(fovY, aspect, near, far, shift = 0) {
    const f = 1 / Math.tan(fovY / 2);
    const o = new Float32Array(16);
    o[0] = f / aspect; o[5] = f; o[9] = shift; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far);
    return o;
  },
  lookDir(eye, fwd, up) {
    const z = norm([-fwd[0], -fwd[1], -fwd[2]]);
    const x = norm(cross(up, z));
    const y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
      -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  },
  inv(m) {
    const o = new Float32Array(16);
    const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return o;
    det = 1 / det;
    o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return o;
  },
  project(m, p) {
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [x / w, y / w, w];
  },
};
export function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

// ------------------------------------------------------------------ renderer
export class SkyRenderer {
  constructor(canvas, { lowPower = false, detail = 2 } = {}) {
    this.canvas = canvas;
    this.lowPower = lowPower;
    const gl = canvas.getContext("webgl2", {
      antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: true,
      preserveDrawingBuffer: false, powerPreference: lowPower ? "low-power" : "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    this.gl = gl;
    this.f32 = !!gl.getExtension("EXT_color_buffer_float");
    if (!this.f32 && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("This browser can't draw the Sky view.");
    this.shaders = S;
    this.M4 = M4;
    this.progs = {};
    this.tex = {};
    this.frames = new Map();           // key -> {vol, aux, anvil}
    this.frameCap = lowPower ? 12 : 24;
    this.frameNo = 0;
    this.detail = Math.max(0, Math.min(2, detail | 0));
    this.volN = lowPower ? 96 : 160;            // weather and light volumes: voxels across the 120 km box
    this.shadowSize = lowPower ? 256 : 384;
    this.shadowSpan = 48;                        // km across: cloudlet-sized shadows near the point (the light volume serves beyond)
    this.lost = false;
    this.stats = { bakes: 0, sweeps: 0 };
    this.stillFor = 0;                           // frames since anything but the clouds' own drift last changed
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; this.onLost?.(); });
    this._init();
    this.clouds = new Clouds(this);
    this.ground = new Ground(this);
  }

  // the shaders and the patterns the clouds are made from are in
  get ready() { return this.clouds.ready && !!this.jobs && !this.jobs.size; }

  // Gets on with whatever has to be there before the first picture, a little each frame, while the map is still on its
  // way in. All the shaders go to the driver at once: it works on them side by side, where it can say how far it is.
  prepare() {
    const gl = this.gl, C = this.clouds;
    if (!this.jobs) {
      const S = this.shaders, G = this.ground.shaders, Q = S.QUAD_VS;
      this.side = gl.getExtension("KHR_parallel_shader_compile");
      this.jobs = new Map([...C.programs(), ...this.ground.programs(),
        ["trans", Q, S.TRANS_FS], ["mscat", Q, S.MSCAT_FS], ["skyview", Q, S.SKYVIEW_FS], ["ambient", Q, S.AMBIENT_FS], ["bake", Q, S.BAKE_FS], ["occ", Q, S.OCC_FS], ["woodmask", Q, S.WOODMASK_FS],
        ["sky", Q, G.SKY_FS], ["stars", S.STAR_VS, S.STAR_FS], ["composite", Q, S.COMPOSITE_FS], ["copy", Q, S.COPY_FS], ["open", Q, S.OPEN_FS]].map(([name, vs, fs]) => [name, begin(gl, vs, fs)]));
      return;
    }
    for (const [name, j] of this.jobs) {
      if (this.side && !gl.getProgramParameter(j.prog, this.side.COMPLETION_STATUS_KHR)) continue;
      this.jobs.delete(name);
      this.progs[name] = finish(gl, j);
      if (!this.side) break;
    }
    if (!C.ready && !this.jobs.has("c:noise") && !this.jobs.has("c:les") && !this.jobs.has("c:unpack")) C._makeStep(this.lowPower ? 5 : 9);
    else if (!this.jobs.size) this.ground._pictures();
  }
  set reset(v) { if (this.clouds) this.clouds.reset = v; }

  // swap in another set of shaders (for working on them without making the patterns again)
  useShaders(mod, clouds, ground) {
    for (const p of [...Object.values(this.progs), ...(this.jobs?.values() || [])]) this.gl.deleteProgram(p.prog);
    this.jobs = new Map();
    if (mod) this.shaders = mod;
    if (clouds) this.clouds.shaders = clouds;
    if (ground) { this.ground.shaders = ground; this.ground.canopySig = null; if (this.ground.pics) { this.gl.deleteTexture(this.ground.pics); this.ground.pics = null; } }
    this.progs = {};
    this.bakeSig = this.skySig = this.moonSig = this.mieSig = this.ambSig = null;
    this.clouds.rest.end();
    this.clouds.lightDrift = null; this.clouds.lightSig0 = null; this.clouds.front = null; this.clouds.job = null; this.clouds.sweeping = null;
    this.sh.b = null;
    this.reset = true;
  }

  _prog(name, vs, fs) {
    if (!this.progs[name]) {
      const j = this.jobs?.get(name);
      if (j) this.jobs.delete(name);
      this.progs[name] = j ? finish(this.gl, j) : compile(this.gl, vs, fs);
    }
    return this.progs[name];
  }

  _init() {
    const gl = this.gl;
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.tex.sunLUT = this._tex2D(64, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, new Float32Array(64 * 4).fill(1));
    this.tex.ramp = this._tex2D(256, 2, gl.RGBA16F, gl.RGBA, gl.FLOAT, new Float32Array(256 * 2 * 4));
    this.tex.blue = this._tex2D(BLUE_SIZE, BLUE_SIZE, gl.R8, gl.RED, gl.UNSIGNED_BYTE, blueNoise(), gl.NEAREST, gl.REPEAT);
    // level ground until the first terrain arrives
    const flat = new Terrain({ size: 64, layers: HALF.map(() => new Float32Array(64 * 64)) });
    this.setDem(flat, flat.pyramids());
    const blank = { vol: new Uint8Array(NZ * N * N * 4), aux: new Uint8Array(NZ * N * N * 4), anvil: new Float32Array(N * N * 2) };
    this.empty = this._upload(blank);
    this.tex.day = this._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 60, 40, 255]));
    this.tex.night = this._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.land = { tex: null, w: 1, gain: new Float32Array(LAND_HALF.length * 4), in: new Uint8Array(LAND_HALF.length) };
    // the atmosphere
    this.trans = this._target(256, 64, [gl.RGBA16F]);
    this.mscat = this._target(32, 32, [gl.RGBA16F]);
    this.skyLUT = this._target(192, 108, [gl.RGBA16F]);
    this.moonLUT = this._target(96, 54, [gl.RGBA16F]);
    this.amb = this._target(2, 1, [gl.RGBA16F], "nearest");
    this.tex.milky = this._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.milkyW = 1;
    // (two moments either side of now, and what shows between them: _shade)
    this.shadows = [0, 1, 2].map(() => this._target(this.shadowSize, this.shadowSize, [gl.R16F]));
    this.sh = { a: null, b: null, from: 0, till: 0, relief: null };
    // the weather
    const n = this.volN;
    const vol = (fmt) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, 1, fmt, n, n, NZ);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    };
    this.w1 = vol(gl.RGBA8);
    this.w2 = vol(gl.RGBA8);
    // coarse maps of where there is any weather (cells of 4 voxels a side, and of 16): rays stride across the rest
    // The second is also laid into the first as its level 2, so the march needs one texture for both: a phone's graphics
    // take no more than sixteen in one shader.
    const coarse = (w, d, levels) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, levels, gl.R8, w, w, d);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return { tex: t, w, d };
    };
    this.occ = [coarse(n >> 2, NZ >> 2, 3), coarse(n >> 4, NZ >> 4, 1)];
    this.occFB = gl.createFramebuffer();
    this.bakeFB = gl.createFramebuffer();
    this.wZero = new Uint8Array(NZ).fill(1);      // slices of the weather that hold nothing
    this.bakeSig = null;
  }

  makeNoise() { this.clouds.make(); }

  // the Milky Way: the painted all-sky map shared with the globe (milkyway.js)
  setMilkyWay(mw) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, mw.img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.deleteTexture(this.tex.milky);
    this.tex.milky = t;
    this.milkyW = mw.width;
  }

  async loadEarth(hd) {
    try {
      const [day, night] = await Promise.all([loadImage(`img/earth-day-${hd ? "4k" : "2k"}.jpg`), loadImage("img/earth-night-2k.jpg")]);
      const gl = this.gl;
      const mk = (img) => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      this.tex.day = mk(day);
      this.tex.night = mk(night);
    } catch { /* plain ground colour */ }
  }

  // One of the satellite pictures of the land (land.js), or none at all (a new place, before its own arrive).
  setLand(k, pic, gain) {
    const gl = this.gl, n = LAND_HALF.length;
    if (k == null) { this.land.gain.fill(0); this.land.in.fill(0); return; }
    const w = pic.width;
    if (!this.land.tex || this.land.w !== w) {
      if (this.land.tex) gl.deleteTexture(this.land.tex);
      this.land = { tex: gl.createTexture(), w, gain: new Float32Array(n * 4), in: new Uint8Array(n) };
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.land.tex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(w)) + 1, gl.RGBA8, w, w, n);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.land.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, w, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, pic);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    // where its trees are, into its alpha: drawn beside it and copied back
    const tmp = this._tex2D(w, w, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.NEAREST);
    this._colorFB(tmp);
    gl.viewport(0, 0, w, w);
    gl.disable(gl.BLEND);
    const p = this._use(this._prog("woodmask", this.shaders.QUAD_VS, this.shaders.WOODMASK_FS));
    this._bind(p, "u_land", this.land.tex, gl.TEXTURE_2D_ARRAY);
    gl.uniform1f(p.uniforms.u_layer, k);
    gl.uniform1f(p.uniforms.u_lod, Math.max(0, Math.log2(0.006 * w / (2 * LAND_HALF[k]))));
    gl.uniform3fv(p.uniforms.u_gain, gain);
    gl.uniform1f(p.uniforms.u_size, w);
    this._draw(p);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.land.tex);
    gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, 0, 0, w, w);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.deleteTexture(tmp);
    this.land.gain.set([...gain, this.land.gain[k * 4 + 3]], k * 4);
    this.land.in[k] = 1;
  }

  // the pictures that have arrived fade in; true while any still is
  stepLand(dt) {
    const g = this.land.gain;
    let busy = false;
    for (let k = 0; k < LAND_HALF.length; k++) {
      if (!this.land.in[k] || g[k * 4 + 3] >= 1) continue;
      g[k * 4 + 3] = Math.min(1, g[k * 4 + 3] + dt / 0.7);
      busy = true;
    }
    return busy;
  }

  setStars(stars) {
    const gl = this.gl, put = (dir, mt, count, old) => {
      if (old) { gl.deleteBuffer(old.dir); gl.deleteBuffer(old.mt); }
      const b = { dir: gl.createBuffer(), mt: gl.createBuffer(), count };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.dir); gl.bufferData(gl.ARRAY_BUFFER, dir, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.mt); gl.bufferData(gl.ARRAY_BUFFER, mt, gl.STATIC_DRAW);
      return b;
    };
    this.stars = put(stars.dir, stars.mt, stars.count, this.stars);
    // (those bright enough to draw an arc when the sky is spun)
    const pick = [];
    for (let i = 0; i < stars.count; i++) if (stars.mt[i * 2] < 4.7) pick.push(i);
    this.arcStars = put(new Float32Array(pick.flatMap((i) => [stars.dir[i * 3], stars.dir[i * 3 + 1], stars.dir[i * 3 + 2]])), new Float32Array(pick.flatMap((i) => [stars.mt[i * 2], stars.mt[i * 2 + 1]])), pick.length, this.arcStars);
  }
  _starArcs(s, e, iwb) {
    const gl = this.gl, B = this.arcStars, K = 20, p = this._use(this._prog("arcs", this.shaders.ARC_VS, this.shaders.ARC_FS)), u = p.uniforms, A = p.attribs;
    if (!this.arcStrip) { this.arcStrip = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.arcStrip); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Array.from({ length: (K + 1) * 2 }, (_, i) => [(i >> 1) / K, i & 1 ? 1 : -1]).flat()), gl.STATIC_DRAW); }
    gl.uniformMatrix4fv(u.u_vp, false, s.cam.starVP || s.cam.vp);
    gl.uniformMatrix3fv(u.u_eq, false, e.eq);
    gl.uniform3fv(u.u_camPos, s.cam.starVP ? [0, 0, 0] : s.cam.pos);
    gl.uniform2f(u.u_res, this.W, this.H);
    gl.uniform1f(u.u_far, s.cam.far);
    gl.uniform1f(u.u_arc, e.arc);
    gl.uniform1f(u.u_dpr, this.dpr);
    gl.uniform1f(u.u_vis, e.starVis * e.starGain * Math.min(1, Math.abs(e.arc) / 0.06));
    gl.uniform1f(u.u_limit, e.limit ?? 6.2);
    gl.uniform3fv(u.u_iwb, iwb);
    this._bind(p, "u_depth", this.bg.tex[1]);
    const at = (loc, buf, n, div) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, div); };
    at(A.a_dir, B.dir, 3, 1); at(A.a_mt, B.mt, 2, 1); at(A.a_k, this.arcStrip, 2, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (K + 1) * 2, B.count);
    for (const l of [A.a_dir, A.a_mt, A.a_k]) { gl.vertexAttribDivisor(l, 0); gl.disableVertexAttribArray(l); }
  }

  // ---------------------------------------------------------------- resources
  _tex2D(w, h, internal, format, type, data, filter, wrap) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter || gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
    return t;
  }

  _tex3D(data) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, NZ, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  _target(w, h, formats, filter) {
    const gl = this.gl;
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const tex = formats.map((f, i) => {
      const fmt = f === gl.R32F || f === gl.R16F ? gl.RED : gl.RGBA;
      const type = f === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.FLOAT;
      const nearest = f === gl.R32F || filter === "nearest";
      const t = this._tex2D(w, h, f, fmt, type, null, nearest ? gl.NEAREST : gl.LINEAR);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      return t;
    });
    gl.drawBuffers(formats.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error("Sky view: render target not supported");
    return { fb, tex, w, h };
  }

  _free(t) {
    if (!t) return;
    const gl = this.gl;
    gl.deleteFramebuffer(t.fb);
    t.tex.forEach((x) => gl.deleteTexture(x));
  }

  _upload(f) {
    const gl = this.gl;
    return {
      vol: this._tex3D(f.vol), aux: this._tex3D(f.aux),
      anvil: this._tex2D(N, N, gl.RG16F, gl.RG, gl.FLOAT, f.anvil),
    };
  }

  // GPU copies of decoded frames, kept for the most recent couple of dozen
  frame(key, f) {
    let g = this.frames.get(key);
    if (g) { this.frames.delete(key); this.frames.set(key, g); return g; }
    g = this._upload(f);
    this.frames.set(key, g);
    const gl = this.gl;
    while (this.frames.size > this.frameCap) {
      let victim = null;
      for (const k of this.frames.keys()) if (k !== this.keyA && k !== this.keyB && k !== key) { victim = k; break; }
      if (victim == null) break;
      const old = this.frames.get(victim);
      this.frames.delete(victim);
      gl.deleteTexture(old.vol); gl.deleteTexture(old.aux); gl.deleteTexture(old.anvil);
    }
    return g;
  }

  has(key) { return this.frames.has(key); }

  setSunLUT(arr) { this._sub(this.tex.sunLUT, 64, 1, this.gl.RGBA, arr); }

  // The ground: three nested grids in one array texture, each with its chain of (mean, highest) mips.
  setDem(terrain, pyramids) {
    const gl = this.gl, S = terrain.size;
    if (!this.tex.dem || this.demSize !== S) {
      if (this.tex.dem) gl.deleteTexture(this.tex.dem);
      this.tex.dem = gl.createTexture();
      this.demSize = S;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.dem);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, terrain.levels, gl.RG16F, S, S, pyramids.length);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.dem);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    pyramids.forEach((chain, k) => chain.forEach((m, level) => {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, k, m.w, m.w, 1, gl.RG, gl.FLOAT, m.data);
    }));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.terrain = terrain;
    this.dem = { size: S, levels: terrain.levels, min: terrain.min, max: terrain.max, base: terrain.base, sea: terrain.sea };
    if (this.sh) this.sh.b = null;
    this.reset = true;
  }

  // what covers the ground (terrain.js Cover), or null where nobody can say
  setCover(c) {
    const gl = this.gl;
    this.coverOn = c ? 1 : 0;
    if (!c) return;
    if (!this.tex.cover) {
      this.tex.cover = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.cover);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(c.size) + 1, gl.RGBA8, c.size, c.size, c.maps.length);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex.cover);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    c.maps.forEach((m, k) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, c.size, c.size, 1, gl.RGBA, gl.UNSIGNED_BYTE, m));
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  _demUniforms(p, s) {
    const gl = this.gl, u = p.uniforms, d = this.dem, g = s.ground || {};
    this._bind(p, "u_dem", this.tex.dem, gl.TEXTURE_2D_ARRAY);
    gl.uniform3f(u.u_demHalf, HALF[0], HALF[1], HALF[2]);
    gl.uniform4f(u.u_demInfo, d.size, d.levels, g.relief ?? 1, g.curve ?? 0);
    gl.uniform3f(u.u_demRange, d.min, d.max, d.base);
    if (u.u_demSea) gl.uniform1f(u.u_demSea, d.sea);
    if (u.u_demSteps) gl.uniform1i(u.u_demSteps, this.lowPower ? 160 : 256);     // a cap few rays come near (typically 11)
  }

  _sub(t, w, h, fmt, arr) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, fmt, gl.FLOAT, arr);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    // (as sharp as the screen up to a point, and never more pixels than a big desktop monitor has)
    const cap = this.lowPower ? 1.35 : 1.6, most = this.lowPower ? 2.0e6 : 4.2e6;
    const dpr = Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(most / Math.max(1, r.width * r.height))) * DETAIL[this.detail];
    const w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
    if (w === this.W && h === this.H && this.bg) return false;
    this.W = w; this.H = h; this.dpr = dpr;
    this.canvas.width = w; this.canvas.height = h;
    const gl = this.gl;
    this._free(this.bg);
    this.landAt = this.skyAt = 0;
    this.bg = this._target(w, h, [gl.RGBA16F, this.f32 ? gl.R32F : gl.R16F]);
    if (this.distFB) gl.deleteFramebuffer(this.distFB);
    this.distFB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.distFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.bg.tex[1], 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.clouds.resize();
    return true;
  }

  // the whole picture's pixels against the screen's: 2 as many, 1 four fifths each way, 0 three fifths
  setDetail(d) {
    d = Math.max(0, Math.min(2, d));
    if (d === this.detail) return false;
    this.detail = d;
    return this.W ? this.resize() : false;
  }

  // how many of the cloud picture's pixels share a ray, each way: the first thing to give on a slower device
  get scale() { return 1 / this.clouds.ratio; }
  setScale(v) {
    const k = Math.min(5, Math.max(1.2, 1 / v));
    if (Math.abs(k - this.clouds.ratio) < 0.05) return;
    this.clouds.ratio = k;
    if (this.W) this.clouds.resize();
  }

  // one of pace.js's levels
  setLevel({ d, k, n }) {
    this.clouds.maxSteps = Math.round(n * (this.lowPower ? 0.75 : 1));
    this.setDetail(d);
    this.setScale(1 / k);
  }

  // How long the graphics took over a recent frame (ms), where the browser tells (Chrome does): null when nothing new
  // is known. One frame at a time is timed.
  _timeStart() {
    const gl = this.gl, T = (this.timer ??= { ext: gl.getExtension("EXT_disjoint_timer_query_webgl2"), ms: null });
    if (!T.ext) return;
    if (T.q && !T.open && gl.getQueryParameter(T.q, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(T.ext.GPU_DISJOINT_EXT)) T.ms = gl.getQueryParameter(T.q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(T.q); T.q = null;
    }
    if (!T.q) { T.q = gl.createQuery(); gl.beginQuery(T.ext.TIME_ELAPSED_EXT, T.q); T.open = true; }
  }
  _timeEnd() { const T = this.timer; if (T?.open) { this.gl.endQuery(T.ext.TIME_ELAPSED_EXT); T.open = false; } }
  gpuTime() { const T = this.timer, v = T?.ms ?? null; if (T) T.ms = null; return v; }

  // ---------------------------------------------------------------- drawing
  _quad(p) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const loc = p.attribs.a_pos;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  _bind(p, name, tex, target) {
    const u = p.uniforms[name];
    if (u == null) return -1;
    const gl = this.gl;
    p._unit = (p._unit ?? -1) + 1;
    gl.activeTexture(gl.TEXTURE0 + p._unit);
    gl.bindTexture(target || gl.TEXTURE_2D, tex);
    gl.uniform1i(u, p._unit);
    return p._unit;
  }

  _use(p) { this.gl.useProgram(p.prog); p._unit = -1; return p; }

  // (for measuring: with `prof` set, wait for the GPU after each pass and note how long the pass took)
  _mark(name) {
    if (!this.prof) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.amb.fb);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, this._px ||= new Float32Array(4));
    const t = performance.now();
    this.timings ||= {};
    this.timings[name] = (this.timings[name] || 0) * 0.5 + (t - this._t) * 0.5;
    this._t = t;
  }

  _draw(p) { this._quad(p); this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4); }

  _common(p, s) {
    const gl = this.gl, u = p.uniforms, e = s.env;
    if (u.u_camPos) gl.uniform3fv(u.u_camPos, s.cam.pos);
    if (u.u_invVP) gl.uniformMatrix4fv(u.u_invVP, false, s.cam.invVP);
    if (u.u_zOff) gl.uniform1f(u.u_zOff, s.zOff || 0);
    if (u.u_cycle) gl.uniform1f(u.u_cycle, Math.floor(this.frameNo / 4) % 4096);
    if (u.u_light) gl.uniform3fv(u.u_light, e.light);
    if (u.u_lightI) gl.uniform1f(u.u_lightI, e.lightI);
    if (u.u_elev) gl.uniform1f(u.u_elev, e.elev);
    if (u.u_lat0) gl.uniform2f(u.u_lat0, e.lat, e.lon);
    if (u.u_hazeK) gl.uniform1f(u.u_hazeK, s.cam.hazeK ?? 1);
    if (u.u_leak) gl.uniform1f(u.u_leak, e.leak ?? 0.02);
    if (u.u_clear) gl.uniform1f(u.u_clear, e.clear ?? 1);
    if (u.u_hazeLow) gl.uniform1f(u.u_hazeLow, e.hazeLow ?? 1);
    if (u.u_cut) gl.uniform4fv(u.u_cut, s.cam.cut);
    if (u.u_slab) gl.uniform2fv(u.u_slab, s.cam.slab || [1e4, 1]);
    if (u.u_frame) gl.uniform1f(u.u_frame, this.frameNo % 1024);
    this._bind(p, "u_sunLUT", this.tex.sunLUT);
    this._bind(p, "u_amb", this.amb.tex[0]);
    this._bind(p, "u_blue", this.tex.blue);
  }

  // the lightning lights (the three brightest): positions (km, the scene's heights), intensities, and how far
  // each reaches straight down (a channel below the cloud is a line of light, a flash in the cloud a point)
  _flashUniforms(p, s) {
    const gl = this.gl, u = p.uniforms;
    if (!u.u_flash) return;
    const fc = new Float32Array(12), fl = new Float32Array(3);
    (s.flashes || []).slice(0, 3).forEach((f, i) => { fc.set([f.x, f.y, f.z, f.i], i * 4); fl[i] = f.len || 0; });
    if (u.u_flash) gl.uniform4fv(u.u_flash, fc);
    if (u.u_flashLen) gl.uniform1fv(u.u_flashLen, fl);
    if (u.u_flashCol) gl.uniform3fv(u.u_flashCol, s.env.flashCol);
  }

  // the band a level belongs to (or the nearest one)
  _bandAt(z, bands) {
    let best = -1, bd = 1e9;
    for (let i = 0; i < Math.min(6, bands.length); i++) {
      const d = z < bands[i][0] ? bands[i][0] - z : (z > bands[i][1] ? z - bands[i][1] : 0);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  // ---------------------------------------------------------------- the atmosphere
  // the air's transmittance and multiple scattering for this much haze; true when they were redrawn
  _air(mie) {
    const gl = this.gl;
    const sig = mie.toFixed(2);
    if (sig === this.mieSig) return false;
    this.mieSig = sig;
    let p = this._use(this._prog("trans", this.shaders.QUAD_VS, this.shaders.TRANS_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.trans.fb);
    gl.viewport(0, 0, this.trans.w, this.trans.h);
    gl.uniform2f(p.uniforms.u_size, this.trans.w, this.trans.h);
    gl.uniform1f(p.uniforms.u_mie, mie);
    this._draw(p);
    p = this._use(this._prog("mscat", this.shaders.QUAD_VS, this.shaders.MSCAT_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mscat.fb);
    gl.viewport(0, 0, this.mscat.w, this.mscat.h);
    gl.uniform2f(p.uniforms.u_size, this.mscat.w, this.mscat.h);
    gl.uniform1f(p.uniforms.u_mie, mie);
    this._bind(p, "u_trans", this.trans.tex[0]);
    this._draw(p);
    return true;
  }

  // the sky as seen from height h0 with the light in direction dir
  _skyView(target, dir, mie, h0) {
    const gl = this.gl;
    const p = this._use(this._prog("skyview", this.shaders.QUAD_VS, this.shaders.SKYVIEW_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.w, target.h);
    gl.uniform2f(p.uniforms.u_size, target.w, target.h);
    gl.uniform1f(p.uniforms.u_mie, mie);
    gl.uniform3fv(p.uniforms.u_sunDir, dir);
    gl.uniform1f(p.uniforms.u_h0, h0);
    this._bind(p, "u_trans", this.trans.tex[0]);
    this._bind(p, "u_ms", this.mscat.tex[0]);
    this._draw(p);
  }

  // How bright the sky is (per unit of sunlight) for a sun at each of a set of elevations, in this haze and
  // from this height: worked out once on the GPU and read back, so the view can set its exposure for any time
  // of day without waiting on the picture. Returns a function of elevation (deg).
  // (What is measured is the low sky, the band the eye rests on, about four times as bright by day as the
  // dome's mean; only the first entry, the depth of twilight, is the dome itself. The exposure constants in
  // view.js were set against exactly this.)
  skyBrightness(mie, h0) {
    const key = `${mie.toFixed(2)}|${h0.toFixed(1)}`;
    this.skyTables ||= new Map();
    let tab = this.skyTables.get(key);
    if (!tab) {
      const gl = this.gl, n = SKY_ELS.length;
      if (this._air(mie)) this.skySig = this.moonSig = null;
      this.skyTmp ||= this._target(64, 36, [gl.RGBA16F]);
      this.skyStrip ||= this._target(2 * SKY_ELS.length, 1, [gl.RGBA16F], "nearest");
      this.black ||= this._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      SKY_ELS.forEach((el, i) => {
        const a = el * Math.PI / 180;
        this._skyView(this.skyTmp, [0, Math.cos(a), Math.sin(a)], mie, h0);
        const p = this._use(this._prog("ambient", this.shaders.QUAD_VS, this.shaders.AMBIENT_FS));
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.skyStrip.fb);
        gl.viewport(2 * i, 0, 2, 1);
        this._bind(p, "u_skyLUT", this.skyTmp.tex[0]);
        this._bind(p, "u_moonLUT", this.black);
        gl.uniform1f(p.uniforms.u_moonK, 0);
        gl.uniform3f(p.uniforms.u_night, 0, 0, 0);
        gl.uniform4f(p.uniforms.u_stDome, 0, 0, 0, 0);
        this._draw(p);
      });
      const px = new Float32Array(2 * n * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.skyStrip.fb);
      gl.readPixels(0, 0, 2 * n, 1, gl.RGBA, gl.FLOAT, px);
      tab = SKY_ELS.map((_, i) => Math.max(1e-9, 0.2126 * px[i * 8] + 0.7152 * px[i * 8 + 1] + 0.0722 * px[i * 8 + 2]));
      this.skyTables.set(key, tab);
      if (this.skyTables.size > 12) this.skyTables.delete(this.skyTables.keys().next().value);
    }
    return (el) => {
      if (el <= SKY_ELS[0]) return tab[0] * Math.exp((el - SKY_ELS[0]) * 0.9);        // (deeper than the table goes: the last of the twilight dies away)
      let i = 0;
      while (i < SKY_ELS.length - 2 && el > SKY_ELS[i + 1]) i++;
      const u = Math.min(1, (el - SKY_ELS[i]) / (SKY_ELS[i + 1] - SKY_ELS[i]));
      return Math.exp(Math.log(tab[i]) * (1 - u) + Math.log(tab[i + 1]) * u);
    };
  }

  _sky(s) {
    const gl = this.gl, e = s.env;
    const mie = e.mie ?? 1;
    let changed = false;
    if (this._air(mie)) this.skySig = this.moonSig = null;
    const h0 = Math.max(0.02, s.cam.pos[2] + e.elev);
    const view = (target, dir) => { this._skyView(target, dir, mie, h0); changed = true; };
    const sig = `${e.sunDir[2].toFixed(4)}|${h0.toFixed(1)}`;
    if (sig !== this.skySig) { this.skySig = sig; view(this.skyLUT, e.sunDir); }
    const msig = e.moonK > 1e-5 ? `${e.moonDir[2].toFixed(3)}|${h0.toFixed(1)}` : "off";
    if (msig !== this.moonSig) {
      this.moonSig = msig;
      if (msig === "off") { gl.bindFramebuffer(gl.FRAMEBUFFER, this.moonLUT.fb); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]); changed = true; }
      else view(this.moonLUT, e.moonDir);
    }
    const st = Math.min(1, Math.max(0, s.cam.stylize || 0));
    const stDome = (e.stDome || [0, 0, 0]).map((x) => x / e.exposure), stRim = (e.stRim || [0, 0, 0]).map((x) => x / e.exposure);
    const asig = `${e.moonK.toFixed(6)}|${e.nightAir.map((x) => x.toExponential(2))}|${st.toFixed(2)}|${stDome.map((x) => x.toExponential(2))}`;
    if (changed || asig !== this.ambSig) {
      this.ambSig = asig;
      const p = this._use(this._prog("ambient", this.shaders.QUAD_VS, this.shaders.AMBIENT_FS));
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.amb.fb);
      gl.viewport(0, 0, 2, 1);
      this._bind(p, "u_skyLUT", this.skyLUT.tex[0]);
      this._bind(p, "u_moonLUT", this.moonLUT.tex[0]);
      gl.uniform1f(p.uniforms.u_moonK, e.moonK);
      gl.uniform3fv(p.uniforms.u_night, e.nightAir);
      gl.uniform4f(p.uniforms.u_stDome, stDome[0], stDome[1], stDome[2], st);
      gl.uniform3fv(p.uniforms.u_stRim, stRim);
      this._draw(p);
    }
    if (e.ramp && e.rampKey !== this.rampKey) {
      this.rampKey = e.rampKey;
      this._sub(this.tex.ramp, 256, 2, gl.RGBA, e.ramp);
    }
  }

  // ---------------------------------------------------------------- the weather volumes
  // Returns true when they were redrawn.
  _weather(s) {
    const gl = this.gl, w = s.weather, n = this.volN;
    const a = this.frames.get(w.a) || this.empty, b = this.frames.get(w.b) || a;
    const mix = b === a ? 0 : w.mix;
    const sig = `${w.a}|${w.b}|${mix.toFixed(4)}|${w.adv ? [w.adv.a, w.adv.b].flat(2).map((x) => x.toFixed(2)) : ""}|${w.occKey || ""}`;
    if (sig === this.bakeSig) return false;
    this.bakeSig = sig;
    this.blownAt = (w.drift || []).map((d) => [d.x, d.y]);
    this.stats.bakes++;
    const p = this._use(this._prog("bake", this.shaders.QUAD_VS, this.shaders.BAKE_FS));
    const u = p.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bakeFB);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, n, n);
    this._bind(p, "u_vol0", a.vol, gl.TEXTURE_3D);
    this._bind(p, "u_aux0", a.aux, gl.TEXTURE_3D);
    this._bind(p, "u_vol1", b.vol, gl.TEXTURE_3D);
    this._bind(p, "u_aux1", b.aux, gl.TEXTURE_3D);
    this._bind(p, "u_noise", this.clouds.tex.noise, gl.TEXTURE_3D);
    gl.uniform1f(u.u_n, n);
    gl.uniform1f(u.u_mix, mix);
    this._quad(p);
    const none = a === this.empty && b === this.empty;
    for (let z = 0; z < NZ; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.w1, 0, z);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, this.w2, 0, z);
      if (none || (w.occ && !w.occ[z])) {
        if (!this.wZero[z]) {
          gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
          gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
          this.wZero[z] = 1;
        }
        continue;
      }
      this.wZero[z] = 0;
      const zc = (z + 0.5) * DZ;
      const i = this._bandAt(zc, w.bands), da = w.adv?.a[i] || ZERO2, db = w.adv?.b[i] || ZERO2;
      gl.uniform1f(u.u_z, zc);
      gl.uniform4f(u.u_adv, da[0], da[1], db[0], db[1]);
      gl.uniform2f(u.u_blown, w.drift?.[i]?.x || 0, w.drift?.[i]?.y || 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    this._occupancy(s, (mix > 0.5 ? b : a).anvil);
    return true;
  }

  // the coarse maps of where the weather volumes hold anything, redrawn with them
  _occupancy(s, anvil) {
    const gl = this.gl;
    const p = this._use(this._prog("occ", this.shaders.QUAD_VS, this.shaders.OCC_FS));
    const u = p.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.occFB);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.uniform1f(u.u_mammatus, s.weather.mammatus || 0);
    gl.uniform2f(u.u_anvilAt, ...(s.weather.anvilAt || ZERO2));
    this._bind(p, "u_anvil", anvil);
    this._quad(p);
    this.occ.forEach((m, level) => {
      gl.viewport(0, 0, m.w, m.w);
      this._bind(p, "u_src", level ? this.occ[0].tex : this.w1, gl.TEXTURE_3D);
      gl.uniform1i(u.u_level, level);
      gl.uniform3f(u.u_size, m.w, m.w, m.d);
      for (let z = 0; z < m.d; z++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, m.tex, 0, z);
        gl.uniform1i(u.u_layer, z);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (level) { gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_3D, this.occ[0].tex); gl.copyTexSubImage3D(gl.TEXTURE_3D, 2, 0, 0, z, 0, 0, m.w, m.w); }
      }
    });
  }

  // One frame: whatever is out of date a little further along, then the picture.
  render(s, now) {
    if (this.lost || !this.bg) return;
    const gl = this.gl, C = this.clouds;
    this._timeStart();
    const w = s.weather;
    this.keyA = w.a; this.keyB = w.b;
    this.frameNo++;
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    if (!C.ready) C._makeStep(this.lowPower ? 5 : 9);
    const turned = !this.lastVP || s.cam.vp.some((x, i) => Math.abs(x - this.lastVP[i]) > 1e-6 * Math.max(1, Math.abs(x)));
    this.lastVP = s.cam.vp;
    this.stillFor = turned || s.moving || s.dataChanged || !C.ready || C.reset || (s.aside || 0) > 0.998 || (!s.going && s.gliding) ? 0 : this.stillFor + 1;
    if (!this.stillFor) this.stillAt = now;
    // (left alone, the clouds are drawn as finished pictures carried along by the wind: rest.js; put aside altogether,
    // for the telescope, they are not drawn at all)
    const aside = (s.aside || 0) > 0.998 && C.ready, rest = this.stillFor > 1 && (C.rest.on || now - this.stillAt > 90);          // (a slow drag has frames that stand still, too)
    this.apart = aside && !turned && !s.moving && !s.dataChanged;
    if (rest && !C.rest.on) C.rest.begin(s, now); else if (!rest) C.rest.end();
    if (this.prof) this._mark("start");
    this._sky(s);
    this._mark("sky");
    if (rest) C.rest.step(s, now); else if (C.ready && !aside) this._air2(s, now, false);
    if (C.ready) this._shade(s, now);
    this._mark("ahead");
    // Behind the clouds, with the eye still, nothing moves but the shadows and the stars, and those slowly: the land is drawn
    // three or four times a second, the sky by day about once.
    const e = s.env, lit = (s.flashes || []).some((f) => f.i > 0.001), stir = !(rest || this.apart) || lit || this._lit || s.growing;
    this._lit = lit;
    if (stir || now - (this.landAt || 0) >= (this.lowPower ? 330 : 220)) { this.landAt = now; this.ground.draw(s, this.distFB); }
    if (stir || e.starVis > 0.004 || e.aurora || e.scope || e.sats?.length || now - (this.skyAt || 0) >= 700) {
      this.skyAt = now;
      this._background(s);
      this._starPoints(s, now);
    }
    this._mark("bg");
    if (rest) { C.rest.show(s, now); this._mark("show"); } else if (aside) C.reset = true; else if (C.ready) C.draw(s, { moving: s.moving || turned, changing: !!s.dataChanged });
    this._composite(s);
    if (this.wantOpen && C.ready) this._readOpen(now);
    this._mark("composite");
    this._timeEnd();
  }

  // How open the sky is over the picture (1 clear, 0 behind cloud), on a coarse grid that comes back from the graphics
  // a few times a second without anything waiting for it. The names in the sky fade by it.
  _readOpen(now) {
    const gl = this.gl, O = (this.open ??= { w: 48, h: 27, t: this._target(48, 27, [gl.RGBA8]), buf: gl.createBuffer(), px: new Uint8Array(48 * 27 * 4), at: 0, in: false });
    if (O.sync) {
      const st = gl.clientWaitSync(O.sync, 0, 0);
      if (st === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(O.sync); O.sync = null;
      if (st !== gl.WAIT_FAILED) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, O.buf); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, O.px); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); O.in = true; }
    }
    if (now - O.at < 230) return;
    O.at = now;
    const p = this._use(this._prog("open", this.shaders.QUAD_VS, this.shaders.OPEN_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, O.t.fb);
    gl.viewport(0, 0, O.w, O.h);
    this._bind(p, "u_clouds", this.clouds.out.tex[0]);
    this._draw(p);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, O.buf);
    if (!O.sized) { O.sized = true; gl.bufferData(gl.PIXEL_PACK_BUFFER, O.px.length, gl.STREAM_READ); }
    gl.readPixels(0, 0, O.w, O.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    O.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
  // ... at a place on the screen (0..1 from the top left); null while it isn't known
  openAt(x, y) {
    const O = this.open;
    if (!O?.in) return null;
    const i = Math.min(O.w - 1, Math.max(0, Math.floor(x * O.w))), j = Math.min(O.h - 1, Math.max(0, Math.floor((1 - y) * O.h)));
    return O.px[(j * O.w + i) * 4] / 255;
  }

  // the weather and the light in it; `all`: finished now, not a little each frame
  _air2(s, now, all) {
    const w = s.weather, C = this.clouds;
    const baked = all || !this.lowPower || !w.morphing || this.frameNo % 2 === 0 || this.bakeSig == null ? this._weather(s) : false;
    if (baked) this.bakedAt = now;
    this._mark("bake");
    C.light(s, now, { baked, all });
    this._mark("light");
  }
  // for a finished picture: the weather goes on with the clock, but nobody sees it do so from one second to the next
  weatherFor(s, now) {
    if (this.bakeSig != null && now - (this.bakedAt || 0) < 12000) return false;
    this.bakedAt = now;
    // (the shapes its edges are drawn in go along with the clouds)
    const d = s.weather.drift || [], was = this.blownAt;
    if (!was || was.length !== d.length || d.some((x, i) => Math.hypot(x.x - was[i][0], x.y - was[i][1]) > 0.06)) this.bakeSig = null;
    return this._weather(s);
  }

  // The shadows of the clouds on the land. A map of them is drawn every few seconds, of a moment that is still to come;
  // what shows lies between the last two, each carried along with the clouds that cast it: they glide.
  _shade(s, now, all = false) {
    const S = this.sh, t = s.weather.at, relief = s.ground?.relief, busy = !!s.dataChanged;
    const every = busy ? 260 : this.lowPower ? 6000 : 4000;
    const anew = all || !S.b || relief !== S.relief;
    if (anew || now >= S.till || (busy && !S.busy)) {
      const lead = s.going && !busy && !anew ? every / 1000 : 0, map = this.shadows.find((m) => m !== S.b?.map && m !== this.shadow);
      this.clouds.shade(lead ? s.ahead(lead) : s, map, this.shadowSpan);
      const next = { map, at: t + lead, v: s.weather.under || [0, 0] };
      S.a = anew || !S.b ? next : S.b; S.b = next;
      S.from = now; S.till = now + (anew ? 1 : every); S.busy = busy; S.relief = relief;
      if (S.a === S.b) S.till = now + (busy ? 1 : 400);
      this._mark("shadow");
    }
    this.shadow ||= this.shadows[2];
    // (the third is where the two are put together; the maps change places as they are drawn)
    const out = this.shadows.find((m) => m !== S.a.map && m !== S.b.map), gl = this.gl;
    const p = this._use(this._prog("c:shshow", this.shaders.QUAD_VS, this.clouds.shaders.SHSHOW_FS)), u = p.uniforms, k = 1 / this.shadowSpan, off = (m) => [m.v[0] * (t - m.at) * k, m.v[1] * (t - m.at) * k];
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    gl.viewport(0, 0, out.w, out.h);
    this._bind(p, "u_a", S.a.map.tex[0]);
    this._bind(p, "u_b", S.b.map.tex[0]);
    gl.uniform2f(u.u_size, out.w, out.h);
    gl.uniform4f(u.u_off, ...off(S.a), ...off(S.b));
    gl.uniform1f(u.u_mix, S.a === S.b ? 1 : Math.min(1, Math.max(0, (now - S.from) / Math.max(1, S.till - S.from))));
    this._draw(p);
    this.shadow = out;
  }

  // nothing left to refine (with the clouds held still): the picture can stand
  get settled() { return !!this.apart || (this.clouds.ready && this.clouds.rest.settled); }
  // the first finished picture of a view that has just come to rest is on its way: every frame helps
  get hurry() { return this.clouds.rest.hurry; }

  // what the sky's and the land's shaders share: the light, the air, the pictures of the land
  _scene(p, s) {
    const gl = this.gl, e = s.env, u = p.uniforms;
    this._common(p, s);
    gl.uniform2f(u.u_res, this.W, this.H);
    gl.uniform1f(u.u_pix, s.cam.fov / this.H);
    this._bind(p, "u_skyLUT", this.skyLUT.tex[0]);
    this._bind(p, "u_moonLUT", this.moonLUT.tex[0]);
    this._bind(p, "u_ramp", this.tex.ramp);
    this._bind(p, "u_milky", this.tex.milky);
    this._demUniforms(p, s);
    this._bind(p, "u_day", this.tex.day);
    this._bind(p, "u_nightTex", this.tex.night);
    this._bind(p, "u_land", this.land.tex || this.tex.dem, gl.TEXTURE_2D_ARRAY);
    if (u.u_landHalf) gl.uniform1fv(u.u_landHalf, LAND_HALF);
    if (u.u_landGain) gl.uniform4fv(u.u_landGain, this.land.gain);
    if (u.u_landPx) gl.uniform1f(u.u_landPx, this.land.w);
    this._bind(p, "u_cover", this.tex.cover || this.tex.dem, gl.TEXTURE_2D_ARRAY);
    if (u.u_coverOn) gl.uniform1f(u.u_coverOn, this.tex.cover ? this.coverOn || 0 : 0);
    if (u.u_lift) gl.uniform1f(u.u_lift, s.env.lift ?? 1.45);
    if (u.u_bounce) gl.uniform1f(u.u_bounce, s.env.bounce ?? 0);
    if (u.u_lid) gl.uniform3fv(u.u_lid, s.env.lid || ZERO3);
    if (u.u_clock) gl.uniform1f(u.u_clock, (s.clock || 0) % 1000);
    this._bind(p, "u_shadow", this.shadow?.tex[0] || this.shadows[2].tex[0]);
    this.clouds.sweepUniforms(p, s);
    if (u.u_shadowSpan) gl.uniform1f(u.u_shadowSpan, this.shadowSpan);
    gl.uniform3fv(u.u_sunDir, e.sunDir);
    if (u.u_sunCol) gl.uniform3fv(u.u_sunCol, e.sunCol);
    if (u.u_moonDir) gl.uniform3fv(u.u_moonDir, e.moonDir);
    if (u.u_moonCol) gl.uniform3fv(u.u_moonCol, e.scope?.globe?.name === "Moon" && this.scope?.has(["moon"]) ? ZERO3 : e.moonCol);       // (the telescope has a better one)
    if (u.u_moonIllum) gl.uniform1f(u.u_moonIllum, e.moonIllum);
    if (u.u_moonK) gl.uniform1f(u.u_moonK, e.moonK);
    if (u.u_night) gl.uniform1f(u.u_night, e.night);
    gl.uniform1f(u.u_stylize, s.cam.stylize);
    gl.uniform1f(u.u_rampK, 1 / e.exposure);
    if (u.u_refDist) gl.uniform1f(u.u_refDist, s.cam.refDist);
    if (u.u_refZ) gl.uniform1f(u.u_refZ, s.cam.pos[2]);
    if (u.u_snow) gl.uniform1f(u.u_snow, e.snow);
    if (u.u_cityGlow) gl.uniform1f(u.u_cityGlow, e.cityGlow);
    if (u.u_far) gl.uniform1f(u.u_far, s.cam.far);
    if (u.u_eqInv) gl.uniformMatrix3fv(u.u_eqInv, false, e.eqInv);
    if (u.u_starCam) gl.uniformMatrix3fv(u.u_starCam, false, s.cam.starCam);
    if (u.u_starVis) gl.uniform1f(u.u_starVis, this.ready ? e.starVis : 0);
    if (u.u_milkyK) gl.uniform1f(u.u_milkyK, 2.2 * (e.milky ?? 1) / e.exposure);
    if (u.u_milkyW) gl.uniform1f(u.u_milkyW, this.milkyW);
    if (u.u_nightAir) gl.uniform3fv(u.u_nightAir, e.nightAir);
    this._flashUniforms(p, s);
  }

  // the sky, at full size
  _background(s) {
    const gl = this.gl;
    const lights = s.env.aurora ? (this.aurora ||= new AuroraPass(this)).draw(s, performance.now()) : null;
    const p = this._use(this._prog("sky", this.shaders.QUAD_VS, this.ground.shaders.SKY_FS));
    this._colorFB(this.bg.tex[0]);
    gl.viewport(0, 0, this.W, this.H);
    this._scene(p, s);
    this._bind(p, "u_aurora", lights || this.tex.black || (this.tex.black = this._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))));
    gl.uniform1f(p.uniforms.u_auroraK, lights ? s.env.aurora.vis / s.env.exposure : 0);
    this._draw(p);
  }

  // the height of the ground at a place (km, as setDem was given it, before relief)
  groundUnder(x, y) { return this.terrain ? this.terrain.heightAt(x, y) : 0; }

  // the stars and planets, as points into the background's colour only (its distance is read meanwhile, so it
  // stays unbound), and the constellation figures when they are asked for
  _starPoints(s, now) {
    const gl = this.gl, e = s.env;
    if (!this.stars || !(e.starVis > 0.01)) return;
    this._colorFB(this.bg.tex[0]);
    const iwb = (e.wb || [1, 1, 1]).map((x) => 1 / x);
    const p = this._use(this._prog("stars", this.shaders.STAR_VS, this.shaders.STAR_FS));
    const u = p.uniforms;
    gl.viewport(0, 0, this.W, this.H);
    const place = (u) => {
      gl.uniformMatrix4fv(u.u_vp, false, s.cam.starVP || s.cam.vp);
      gl.uniformMatrix3fv(u.u_eq, false, e.eq);
      gl.uniform3fv(u.u_camPos, s.cam.starVP ? [0, 0, 0] : s.cam.pos);
      gl.uniform2f(u.u_res, this.W, this.H);
      gl.uniform1f(u.u_far, s.cam.far);
    };
    place(u);
    gl.uniform1f(u.u_dpr, this.dpr);
    gl.uniform1f(u.u_large, 1.15 + 0.45 * (e.figures || 0));
    gl.uniform1f(u.u_vis, e.starVis * e.starGain);
    // (a glass shows fainter ones: five magnitudes for every ten times it brings them nearer)
    gl.uniform1f(u.u_limit, (e.limit ?? 6.2) + 5 * Math.log10(Math.max(1, 1.05 / s.cam.fov)));
    gl.uniform3fv(u.u_iwb, iwb);
    gl.uniform1f(u.u_twinkle, (now / 1000) % 1000);
    this._bind(p, "u_depth", this.bg.tex[1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const points = (b) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.dir);
      gl.enableVertexAttribArray(p.attribs.a_dir);
      gl.vertexAttribPointer(p.attribs.a_dir, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.mt);
      gl.enableVertexAttribArray(p.attribs.a_mt);
      gl.vertexAttribPointer(p.attribs.a_mt, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, b.count);
    };
    points(this.stars);
    // planets and satellites: out before the stars are, and they don't twinkle
    const own = (name, list, vis) => {
      if (!list?.length) return;
      const P = (this.own ||= {})[name] ||= { dir: gl.createBuffer(), mt: gl.createBuffer(), count: 0, key: null };
      if (P.key !== list) {
        P.key = list; P.count = list.length;
        gl.bindBuffer(gl.ARRAY_BUFFER, P.dir);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.flatMap((q) => q.dir)), gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, P.mt);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.flatMap((q) => [q.show ?? q.mag, q.temp])), gl.DYNAMIC_DRAW);
      }
      gl.uniform1f(u.u_vis, vis);
      gl.uniform1f(u.u_twinkle, 0);
      points(P);
    };
    const scope = e.scope, globe = scope?.globe;
    own("planets", globe ? e.planets.filter((q) => q.name !== globe.name) : e.planets, Math.sqrt(e.starVis) * e.starGain);
    own("sats", e.sats, Math.sqrt(e.starVis) * e.starGain);
    gl.disableVertexAttribArray(p.attribs.a_dir);
    gl.disableVertexAttribArray(p.attribs.a_mt);
    if (e.arc && this.arcStars) this._starArcs(s, e, iwb);
    if (this.figures && e.figures > 0.01) {
      const q = this._use(this._prog("figures", this.shaders.FIGURE_VS, this.shaders.FIGURE_FS));
      place(q.uniforms);
      gl.uniform3fv(q.uniforms.u_col, [0.42, 0.62, 1.0].map((x, i) => x * iwb[i] * 0.30 * e.figures * e.starVis / e.exposure));
      gl.uniform1f(q.uniforms.u_dpr, this.dpr);
      this._bind(q, "u_depth", this.bg.tex[1]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.figures.buf);
      ["a_dir", "a_to", "a_k"].forEach((n, i) => { gl.enableVertexAttribArray(q.attribs[n]); gl.vertexAttribPointer(q.attribs[n], 3, gl.FLOAT, false, 36, i * 12); });
      gl.drawArrays(gl.TRIANGLES, 0, this.figures.count);
      for (const n of ["a_dir", "a_to", "a_k"]) gl.disableVertexAttribArray(q.attribs[n]);
    }
    if (scope && this.scope) this.scope.draw(scope, { cam: s.cam, eq: e.eq, exposure: e.exposure, iwb, W: this.W, H: this.H, dpr: this.dpr });
    gl.disable(gl.BLEND);
  }

  // the constellation figures: pieces of line, each as two points of four numbers (a direction, and where on its line
  // from star to star it is)
  setFigures(data) {
    const gl = this.gl, out = [];
    for (let i = 0; i + 7 < data.length; i += 8) {
      const A = data.subarray(i, i + 3), B = data.subarray(i + 4, i + 7), a = data[i + 3], b = data[i + 7];
      const v = (end, side) => (end ? out.push(...B, ...A, b, side, -1) : out.push(...A, ...B, a, side, 1));
      v(0, -1); v(0, 1); v(1, -1); v(1, -1); v(0, 1); v(1, 1);
    }
    if (this.figures) gl.deleteBuffer(this.figures.buf);
    this.figures = { buf: gl.createBuffer(), count: out.length / 9 };
    gl.bindBuffer(gl.ARRAY_BUFFER, this.figures.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
  }

  // What is at a place on the screen (0..1 from the top left): how much of what lies behind the clouds shows (T),
  // how far off the cloud is (km), and how far off the ground, if that is what is behind (land).
  pick(x, y) {
    const gl = this.gl;
    if (!this.bg || this.lost) return null;
    const px = new Float32Array(4);
    const read = (tex, w, h) => {
      this._colorFB(tex);
      gl.readPixels(Math.min(w - 1, Math.max(0, Math.floor(x * w))), Math.min(h - 1, Math.max(0, Math.floor((1 - y) * h))), 1, 1, gl.RGBA, gl.FLOAT, px);
      return [...px];
    };
    const ground = read(this.bg.tex[1], this.W, this.H)[0];
    const pic = this.clouds.out;
    const c = read(pic.tex[0], pic.w, pic.h), e = read(pic.tex[1], pic.w, pic.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const far = this.lastFar || 880;
    const T = Math.min(1, Math.max(0, c[3])), land = ground < far * 0.99, cloud = T < 0.998 ? e[0] / (1 - T) : far;
    return land && cloud > ground ? { T: 1, cloud: far, ground, land } : { T, cloud, ground, land };
  }

  // draw into this texture's colour alone
  _colorFB(tex) {
    const gl = this.gl;
    this.oneFB ||= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.oneFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  }

  // everything put together on the screen; the lightning in the clouds comes straight from this frame's rays
  _composite(s) {
    const out = this.clouds.out, rays = this.clouds.cur;
    const gl = this.gl, e = s.env;
    const p = this._use(this._prog("composite", this.shaders.QUAD_VS, this.shaders.COMPOSITE_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    this._common(p, s);
    const u = p.uniforms;
    gl.uniform2f(u.u_res, this.W, this.H);
    this._bind(p, "u_bg", this.bg.tex[0]);
    this._bind(p, "u_land", this.ground.col);
    this._bind(p, "u_landCov", this.ground.cov);
    gl.uniform1f(u.u_enc, this.ground.enc);
    this._bind(p, "u_bgDepth", this.bg.tex[1]);
    this._bind(p, "u_cloud", out.tex[0]);
    this._bind(p, "u_cloudEx", out.tex[1]);
    this._bind(p, "u_curEx", rays.tex[1]);
    if (u.u_rayRes) gl.uniform2f(u.u_rayRes, rays.w, rays.h);
    if (u.u_jitter) gl.uniform2f(u.u_jitter, ...(this.clouds.jit || [0.5, 0.5]));
    if (u.u_flashOn) gl.uniform1f(u.u_flashOn, this.ready && (s.flashes || []).some((f) => f.i > 0.001) ? 1 : 0);
    this._bind(p, "u_shadow", this.shadow?.tex[0] || this.shadows[2].tex[0]);
    this.clouds.sweepUniforms(p, s);
    gl.uniform1f(u.u_shadowSpan, this.shadowSpan);
    gl.uniform3fv(u.u_sunDir, e.sunDir);
    gl.uniform3fv(u.u_sunCol, e.sunCol);
    gl.uniform3fv(u.u_moonDir, e.moonDir);
    gl.uniform3fv(u.u_moonCol, e.moonCol);
    gl.uniform1f(u.u_exposure, e.exposure);
    this._flashUniforms(p, s);
    gl.uniform1f(u.u_rays, e.rays * (1 - 0.65 * Math.min(1, s.cam.stylize || 0)));      // (fainter in the side view's diagram)
    gl.uniform1f(u.u_far, s.cam.far);
    // where the sun is on the screen, for its glare
    const q = M4.project(s.cam.vp, [s.cam.pos[0] + e.sunDir[0] * 500, s.cam.pos[1] + e.sunDir[1] * 500, s.cam.pos[2] + e.sunDir[2] * 500]);
    const on = q[2] > 0 && Math.abs(q[0]) < 1.6 && Math.abs(q[1]) < 1.6 && s.cam.stylize < 0.5;
    gl.uniform3f(u.u_glare, q[0] * 0.5 + 0.5, q[1] * 0.5 + 0.5, on ? 1 : 0);
    gl.uniform1f(u.u_aspect, this.W / this.H);
    gl.uniform1f(u.u_grade, e.grade ?? 1);
    gl.uniform1f(u.u_aside, s.aside || 0);
    gl.uniform3fv(u.u_wb, e.wb || [1, 1, 1]);
    const f = s.fall;
    const left = 1 - (s.aside || 0);
    gl.uniform4f(u.u_fall, (f?.rain || 0) * left, (f?.snow || 0) * left, f?.t || 0, this.H / s.cam.fov);
    gl.uniform2f(u.u_fallWind, f?.wind?.[0] || 0, f?.wind?.[1] || 0);
    this._draw(p);
    // lightning bolts
    if (s.bolts?.length) this._drawBolts(s, out);
  }

  // The channels of the flashes now lit: each drawn three times over, a wide bloom, a tight glow and the
  // white-hot core, hidden where the ground stands in front and dimmed by whatever cloud lies before them.
  _drawBolts(s, shown) {
    const gl = this.gl;
    const p = this._use(this._prog("bolt", this.shaders.BOLT_VS, this.shaders.BOLT_FS));
    const u = p.uniforms, A = p.attribs, e = s.env;
    gl.uniformMatrix4fv(u.u_vp, false, s.cam.vp);
    gl.uniform2f(u.u_res, this.W, this.H);
    gl.uniform3fv(u.u_camPos, s.cam.pos);
    gl.uniform1f(u.u_hazeK, s.cam.hazeK ?? 1);
    gl.uniform1f(u.u_stylize, Math.min(1, Math.max(0, s.cam.stylize || 0)));
    this._bind(p, "u_depth", this.bg.tex[1]);
    this._bind(p, "u_cloud", shown.tex[0]);
    this._bind(p, "u_cloudEx", shown.tex[1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const stride = 14 * 4;
    const attr = [["a_prev", 3, 0], ["a_cur", 3, 12], ["a_next", 3, 24], ["a_attr", 4, 36], ["a_tip", 1, 52]];
    // (a bolt by night lights the air around it far more than one by day)
    const night = Math.min(1, Math.max(0, e.night ?? 0));
    const px = this.dpr;
    for (const b of s.bolts) {
      // the channel's vertices go up once per flash and are kept with it
      this.boltGPU ||= new Map();
      let g = this.boltGPU.get(b.f.id);
      if (!g) {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, b.strip.verts, gl.STATIC_DRAW);
        g = { buf, n: b.strip.n };
        this.boltGPU.set(b.f.id, g);
      }
      g.seen = this.frameNo;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
      for (const [name, size, off] of attr) {
        if (A[name] == null) continue;
        gl.enableVertexAttribArray(A[name]);
        gl.vertexAttribPointer(A[name], size, gl.FLOAT, false, stride, off);
      }
      gl.uniform4fv(u.u_bright, b.bright);
      gl.uniform2fv(u.u_reveal, b.reveal);
      gl.uniform2fv(u.u_push, b.push || [0, 0]);
      const big = Math.min(1.6, 0.75 + 0.35 * (b.energy || 1));
      // bloom, glow, core
      gl.uniform1f(u.u_pass, 0);
      gl.uniform3f(u.u_col, 0.55, 0.44, 1.0);
      gl.uniform1f(u.u_width, (9 + 9 * night) * big * px);
      gl.uniform1f(u.u_i, 0.05 + 0.04 * night);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, g.n);
      gl.uniform1f(u.u_pass, 1);
      gl.uniform3f(u.u_col, 0.74, 0.68, 1.0);
      gl.uniform1f(u.u_width, (3.2 + 1.3 * night) * big * px);
      gl.uniform1f(u.u_i, 0.5);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, g.n);
      gl.uniform1f(u.u_pass, 2);
      gl.uniform3f(u.u_col, 0.98, 0.97, 1.0);
      gl.uniform1f(u.u_width, 1.2 * big * px);
      gl.uniform1f(u.u_i, 2.6);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, g.n);
    }
    for (const [name] of attr) if (A[name] != null) gl.disableVertexAttribArray(A[name]);
    gl.disable(gl.BLEND);
    // (buffers of flashes that are over)
    for (const [id, x] of this.boltGPU) if (this.frameNo - x.seen > 90) { gl.deleteBuffer(x.buf); this.boltGPU.delete(id); }
  }

  // This very moment, drawn as finely as the view can: the clouds held where they are for as many rays as it
  // takes. It stays on the screen, and the view goes on from it.
  still(s, rays = 48, now = performance.now()) {
    if (this.lost || !this.bg || !this.ready) return;
    this.frameNo++;
    this.keyA = s.weather.a; this.keyB = s.weather.b;
    this.gl.disable(this.gl.BLEND);
    this.clouds.rest.end();
    this._sky(s);
    this._air2(s, now, true);
    this._shade(s, now, true);
    this.ground.draw(s, this.distFB);
    this._background(s);
    this._starPoints(s, now);
    this.clouds.still(s, rays);
    this._composite(s);
    this.lastVP = s.cam.vp;
    this.stillFor = 99;
  }

  snapshot(s, rays = 64) {
    return new Promise((resolve) => {
      this.still(s, rays);
      this.canvas.toBlob(resolve, "image/png");
    });
  }

  // The Sky has been closed for a while: the picture-sized buffers go back (three hundred megabytes on a big screen).
  // resize() makes them again.
  shrink() {
    if (this.lost || !this.bg) return;
    const C = this.clouds;
    C.rest.drop();
    for (const t of [this.bg, C.cur, C.sum, ...(C.pic || [])]) this._free(t);
    this.bg = C.cur = C.sum = C.pic = null;
    this.ground.free(); this.ground.W = 0;
    this.canvas.width = this.canvas.height = 2; this.W = 0;
  }
}

const DETAIL = [0.62, 0.8, 1];        // the picture's pixels against the screen's, at each level of detail
const SKY_ELS = [-18, -14, -11, -9, -7.5, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3.5, 5, 7, 10, 14, 20, 28, 38, 50, 65, 90];
const ZERO2 = [0, 0], ZERO3 = [0, 0, 0];
