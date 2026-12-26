// The land of the Sky view: the terrain as a mesh, the trees on it and the shade they throw (ground-gl.js has the
// shaders). Drawn at full size with four samples a pixel, so every ridge and treetop has a smooth edge however the
// camera moves, and put in front of the sky and the clouds at the end.
import * as G from "./ground-gl.js";
import { Woods, plant, treeParts, MODELS } from "./trees.js";
import { LAND_HALF } from "./land.js";
import { HALF, WATER } from "./terrain.js";

const LEVELS = 9, FIRST = 0.02;        // the inner level's grid spacing, km; each level doubles it
const mul = (m, x, y, z, w) => [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w, m[2] * x + m[6] * y + m[10] * z + m[14] * w, m[3] * x + m[7] * y + m[11] * z + m[15] * w];

export class Ground {
  constructor(r) {
    this.r = r;
    const gl = (this.gl = r.gl), low = r.lowPower;
    this.shaders = G;
    this.low = low;
    this.n = low ? 26 : 44;                   // squares along a tile's edge; a level is eight tiles across
    this.reach = low ? 1.9 : 3.2;             // trees stand within this far (km): about two miles
    this.cell = low ? 0.0125 : 0.0098;        // km between them in a full wood
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);
    this._mesh();
    this.trees = null;
    this.grown = 0;                           // 0..1 as they come up
    this.high = 0;                            // 0..1 as they are left behind on a climb
    this.canopySig = null;
    this.corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.blank = r._tex2D(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  _prog(name, vs, fs) { return this.r._prog(`g:${name}`, vs, fs); }
  programs() {
    const S = this.shaders;
    return [["g:treepic", S.TREEPIC_VS, S.TREEPIC_FS], ["g:canopy", S.CANOPY_VS, S.CANOPY_FS], ["g:tree", S.TREE_VS, S.TREE_FS], ["g:land", S.LAND_VS, S.LAND_FS], ["g:dist", this.r.shaders.QUAD_VS, S.DIST_FS]];
  }

  // ---------------------------------------------------------------- the mesh
  _mesh() {
    const gl = this.gl, n = this.n;
    const v = new Float32Array((n + 1) * (n + 1) * 2), idx = new Uint16Array(n * n * 6);
    for (let j = 0, o = 0; j <= n; j++) for (let i = 0; i <= n; i++) { v[o++] = i; v[o++] = j; }
    for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      // (the diagonal turns from square to square: slopes don't take on a grain)
      if ((i + j) & 1) { idx[o++] = a; idx[o++] = b; idx[o++] = d; idx[o++] = a; idx[o++] = d; idx[o++] = c; }
      else { idx[o++] = a; idx[o++] = b; idx[o++] = c; idx[o++] = b; idx[o++] = d; idx[o++] = c; }
    }
    this.vbo = gl.createBuffer(); this.ibo = gl.createBuffer(); this.tileBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    this.count = idx.length;
    // every tile of every level: a level is a square of 8 x 8, less the middle 4 x 4 where a finer one lies
    this.tiles = [];
    for (let L = 0; L < LEVELS; L++) {
      const s = FIRST * 2 ** L * (44 / n), w = s * n, H = w * 4;
      for (let j = -4; j < 4; j++) for (let i = -4; i < 4; i++) {
        if (L && i >= -2 && i < 2 && j >= -2 && j < 2) continue;
        this.tiles.push([i * w, j * w, s, H, w]);
      }
    }
    this.seen = new Float32Array(this.tiles.length * 4);
    // the cut face: a strip standing along the cut
    const N = 1024, st = new Float32Array((N + 1) * 4);
    for (let i = 0; i <= N; i++) st.set([i / N, 0, i / N, 1], i * 4);
    this.wall = gl.createBuffer(); this.wallN = (N + 1) * 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wall);
    gl.bufferData(gl.ARRAY_BUFFER, st, gl.STATIC_DRAW);
  }

  // which tiles the camera can see: how many, their numbers in the buffer
  _cull(vp, cam, s) {
    const d = this.r.dem, relief = s.ground?.relief ?? 1, curve = s.ground?.curve ?? 0, lo = d.min * relief - 0.05, hi = d.max * relief + 0.05;
    let k = 0;
    for (const [x, y, sp, H, w] of this.tiles) {
      // (the earth's curve drops far tiles)
      const near = Math.max(0, Math.max(Math.abs(x + w / 2), Math.abs(y + w / 2)) - w), drop = curve * near * near, far = curve * 2 * (near + 2 * w) ** 2;
      const out = [0, 0, 0, 0, 0];
      for (let c = 0; c < 8; c++) {
        const q = mul(vp, x + (c & 1 ? w : 0), y + (c & 2 ? w : 0), c & 4 ? hi - drop : lo - far, 1);
        if (q[0] < -q[3]) out[0]++; if (q[0] > q[3]) out[1]++; if (q[1] < -q[3]) out[2]++; if (q[1] > q[3]) out[3]++; if (q[3] <= 0) out[4]++;
      }
      if (out.some((c) => c === 8)) continue;
      // (side view: tiles wholly in front of the cut are not there)
      if (cam.cut[3] > 0.5) { const cx = Math.max(x * cam.cut[0], (x + w) * cam.cut[0]) + Math.max(y * cam.cut[1], (y + w) * cam.cut[1]); if (cx < cam.cut[2]) continue; }
      this.seen.set([x, y, sp, H], k * 4);
      k++;
    }
    return k;
  }

  // ---------------------------------------------------------------- targets
  resize(w, h) {
    const gl = this.gl;
    if (this.W === w && this.H === h) return;
    this.W = w; this.H = h;
    this.free();
    const rb = (fmt) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, fmt, w, h); return b; };
    this.ms = { fb: gl.createFramebuffer(), rb: [rb(gl.RGBA8), rb(gl.R8), rb(gl.DEPTH_COMPONENT24)] };
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms.fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.ms.rb[0]);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.RENDERBUFFER, this.ms.rb[1]);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.ms.rb[2]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Sky view: the land can't be drawn here");
    const tex = (ifmt, fmt, type, f) => this.r._tex2D(w, h, ifmt, fmt, type, null, f);
    this.col = tex(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.cov = tex(gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.z = tex(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
    // (a resolve goes to one colour attachment at a time)
    this.out = [this.col, this.cov].map((t, i) => {
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      if (!i) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.z, 0);
      return fb;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  free() {
    const gl = this.gl;
    if (!this.ms) return;
    this.ms.rb.forEach((b) => gl.deleteRenderbuffer(b)); gl.deleteFramebuffer(this.ms.fb);
    this.out.forEach((f) => gl.deleteFramebuffer(f));
    for (const t of [this.col, this.cov, this.z]) gl.deleteTexture(t);
    this.ms = null;
  }

  // ---------------------------------------------------------------- the pictures of the trees
  _pictures() {
    if (this.pics) return;
    const gl = this.gl, S = this.low ? 512 : 1024, r = this.r;
    const t = (this.pics = gl.createTexture());
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(S / 4) - 1, gl.RGBA8, S, S, MODELS);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(), z = gl.createRenderbuffer(), buf = gl.createBuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, z);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, S, S);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const p = r._use(this._prog("treepic", this.shaders.TREEPIC_VS, this.shaders.TREEPIC_FS)), A = p.attribs;
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    this._corners(A.a_corner);
    for (let m = 0; m < MODELS; m++) {
      const parts = (this.partsOf || treeParts)(m), n = parts.length / 12;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, parts, gl.DYNAMIC_DRAW);
      [["a_leaf", 0], ["a_face", 16], ["a_how", 32]].forEach(([k, off]) => { gl.enableVertexAttribArray(A[k]); gl.vertexAttribPointer(A[k], 4, gl.FLOAT, false, 48, off); gl.vertexAttribDivisor(A[k], 1); });
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, m);
      gl.viewport(0, 0, S, S);
      gl.clearColor(0, 0.5, 0.5, 0);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      for (let row = 0; row < 4; row++) for (let side = 0; side < 4; side++) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(side * S / 4, row * S / 4, S / 4, S / 4);
        gl.uniform4f(p.uniforms.u_cell, (side + 0.5) / 2 - 1, (row + 0.5) / 2 - 1, 0.25, 0.25);
        gl.uniform2f(p.uniforms.u_eye, side * Math.PI / 2 + 0.4, [0, 22, 50, 88][row] * Math.PI / 180);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      }
      gl.disable(gl.SCISSOR_TEST);
    }
    for (const k of ["a_leaf", "a_face", "a_how"]) { gl.vertexAttribDivisor(A[k], 0); gl.disableVertexAttribArray(A[k]); }
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(z); gl.deleteBuffer(buf);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  _corners(loc) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 0);
  }

  // ---------------------------------------------------------------- planting
  // The woods for a place, from its satellite pictures: planted once, a little each frame, then grown in together.
  sow(pics, gains, { lat, cone = 0, palms = 0, terrain, cover = null }) {
    this.clear();
    if (!pics?.some(Boolean)) return;
    const woods = new Woods(pics, LAND_HALF, gains, lat, cover);
    const sea = terrain.sea, flat = [0, 0, 0, 0, 0];
    // dry ground: by the map of what covers it; without one, above the tide, and not a lake (level to the decimetre all
    // round, which no wood's floor is)
    const dry = (x, y) => {
      if (cover) return cover.at(x, y, WATER) < 0.42;
      const z = terrain.heightAt(x, y);
      if (z < sea + 0.0014) return false;
      if (!terrain.real) return true;
      flat[0] = z; flat[1] = terrain.heightAt(x + 0.045, y); flat[2] = terrain.heightAt(x - 0.045, y); flat[3] = terrain.heightAt(x, y + 0.045); flat[4] = terrain.heightAt(x, y - 0.045);
      return Math.max(...flat) - Math.min(...flat) > 0.00025;
    };
    this.tall = cone > 0.5 ? 0.023 : 0.0205;
    this.cone = cone;
    this.job = plant(woods, { reach: this.reach, cell: this.cell, tall: this.tall, cone, palms, dry });
  }

  clear() {
    const gl = this.gl;
    this.job = null;
    if (this.trees) { gl.deleteBuffer(this.trees.a); gl.deleteBuffer(this.trees.b); this.trees = null; }
    this.grown = 0;
    this.canopySig = null;
  }

  // plants some more, or lets what is planted come up; true while there is something to see
  step(dt, ms = 6) {
    const gl = this.gl;
    if (this.job) {
      const t0 = performance.now();
      let out = null;
      do { const x = this.job.next(); if (x.done) { this.job = null; break; } if (x.value) { out = x.value; break; } } while (performance.now() - t0 < ms);
      if (out) {
        this.job = null;
        const a = gl.createBuffer(), b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, a); gl.bufferData(gl.ARRAY_BUFFER, out.tree, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, out.tint, gl.STATIC_DRAW);
        this.trees = { n: out.n, parts: out.parts, a, b };
        this.grown = 0;
      }
      return true;
    }
    if (this.trees && this.grown < 1) { this.grown = Math.min(1, this.grown + dt / 0.9); return true; }
    return false;
  }

  _treeAttribs(A, first) {
    const gl = this.gl, T = this.trees;
    gl.bindBuffer(gl.ARRAY_BUFFER, T.a);
    gl.enableVertexAttribArray(A.a_tree);
    gl.vertexAttribPointer(A.a_tree, 4, gl.FLOAT, false, 0, first * 16);
    gl.vertexAttribDivisor(A.a_tree, 1);
    if (A.a_tint == null || A.a_tint < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, T.b);
    gl.enableVertexAttribArray(A.a_tint);
    gl.vertexAttribPointer(A.a_tint, 4, gl.UNSIGNED_BYTE, true, 0, first * 4);
    gl.vertexAttribDivisor(A.a_tint, 1);
  }

  _treeAttribsOff(A) { const gl = this.gl; for (const k of ["a_tree", "a_tint"]) if (A[k] != null && A[k] >= 0) { gl.vertexAttribDivisor(A[k], 0); gl.disableVertexAttribArray(A[k]); } }

  // the uniform about trees: present (and how far they have come up), how far they stand, how tall, conifers
  treeUniform(show = true) {
    const g = show && this.trees ? this.grown : 0, e = (1 - (1 - g) ** 3) * (1 - this.high);
    return [e, this.reach, this.tall || 0.02, this.cone || 0];
  }

  _canopy(s) {
    const gl = this.gl, T = this.trees, L = s.env.light;
    const sig = `${T.n}|${L.map((x) => x.toFixed(2))}`;
    if (sig === this.canopySig) return;
    const now = performance.now();
    if (this.canopySig && now - this.canopyAt < 150) return;
    this.canopySig = sig; this.canopyAt = now;
    const S = this.low ? 1024 : 2048;
    if (!this.canopy) {
      this.canopy = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.canopy);
      gl.texStorage2D(gl.TEXTURE_2D, Math.log2(S) + 1, gl.RG8, S, S);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    this.r._colorFB(this.canopy);
    gl.viewport(0, 0, S, S);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const p = this.r._use(this._prog("canopy", this.shaders.CANOPY_VS, this.shaders.CANOPY_FS)), u = p.uniforms, A = p.attribs;
    gl.uniform4f(u.u_trees, 1, this.reach, this.tall, this.cone);
    gl.uniform3fv(u.u_light, L);
    this._corners(A.a_corner);
    this._treeAttribs(A, 0);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (L[2] > 0) { gl.uniform1f(u.u_what, 0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, T.n); }
    gl.blendEquation(gl.FUNC_ADD);
    gl.uniform1f(u.u_what, 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, T.n);
    gl.disable(gl.BLEND);
    this._treeAttribsOff(A);
    gl.bindTexture(gl.TEXTURE_2D, this.canopy);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  // ---------------------------------------------------------------- drawing
  // Draws the land into its own picture (colour, how much of each pixel it covers) and its distances into `dist`.
  draw(s, distFB) {
    const gl = this.gl, r = this.r, cam = s.cam, C = r.clouds;
    this.resize(r.W, r.H);
    const D = r.dem, relief = s.ground?.relief ?? 1;
    // a near plane as far out as nothing is nearer: the depth buffer's steps are then finer than a tree
    const over = cam.pos[2] - r.groundUnder(cam.pos[0], cam.pos[1]) * relief;
    const near = Math.max(0.009, cam.cut[3] > 0.5 ? 0.35 * (cam.refDist || 1) : 0.42 * over), far = 1100;
    const P = Float32Array.from(cam.proj);
    P[10] = (far + near) / (near - far); P[14] = (2 * far * near) / (near - far);
    const vp = r.M4.mul(P, cam.view);
    // (from miles up a tree is less than a pixel: what they add to the picture of the land there is nothing)
    this.high = Math.min(1, Math.max(0, (over - 4.5) / 2.5));
    const trees = !!this.trees && this.grown > 0 && this.high < 1 && relief > 0.98 && s.trees !== false;
    if (trees) { this._pictures(); this._canopy(s); }
    const tu = this.treeUniform(trees), enc = 2.4 * s.env.exposure;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms.fb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, this.W, this.H);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.depthMask(true);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);
    // ---- trees first: what they hide of the ground is then never shaded
    if (trees) {
      const p = r._use(this._prog("tree", this.shaders.TREE_VS, this.shaders.TREE_FS)), u = p.uniforms, A = p.attribs;
      r._common(p, s);
      r._demUniforms(p, s);
      r._flashUniforms(p, s);
      gl.uniformMatrix4fv(u.u_vp, false, vp);
      gl.uniform4fv(u.u_trees, tu);
      gl.uniform1f(u.u_enc, enc);
      gl.uniform1f(u.u_shadowSpan, r.shadowSpan);
      r._bind(p, "u_shadow", r.shadow?.tex[0] || r.shadows[2].tex[0]);
      r._bind(p, "u_pics", this.pics, gl.TEXTURE_2D_ARRAY);
      r._bind(p, "u_skyLUT", r.skyLUT.tex[0]);
      r._bind(p, "u_moonLUT", r.moonLUT.tex[0]);
      C.sweepUniforms(p, s);
      gl.uniform3fv(u.u_sunDir, s.env.sunDir);
      gl.uniform3fv(u.u_moonDir, s.env.moonDir);
      gl.uniform3fv(u.u_nightAir, s.env.nightAir);
      gl.uniform1f(u.u_moonK, s.env.moonK);
      gl.uniform1f(u.u_lift, s.env.lift ?? 1.45);
      gl.uniform1f(u.u_snow, s.env.snow);
      gl.uniform1f(u.u_bounce, s.env.bounce ?? 0);
      gl.uniform1f(u.u_gone, this.reach * 1.01);
      gl.uniform1f(u.u_a2c, this.samples > 1 ? 1 : 0);
      this._corners(A.a_corner);
      if (this.samples > 1) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      for (const [first, n] of this._bearings(vp, cam)) { this._treeAttribs(A, first); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); }
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      this._treeAttribsOff(A);
      r._mark("trees");
    }
    // ---- the terrain
    {
      const p = r._use(this._prog("land", this.shaders.LAND_VS, this.shaders.LAND_FS)), u = p.uniforms, A = p.attribs;
      r._scene(p, s);
      gl.uniformMatrix4fv(u.u_vp, false, vp);
      gl.uniform1f(u.u_enc, enc);
      gl.uniform4fv(u.u_trees, tu);
      r._bind(p, "u_canopy", trees && this.canopy ? this.canopy : this.blank);
      r._bind(p, "u_cloud", C.ready && C.out ? C.out.tex[0] : this.blank);
      gl.uniform1f(u.u_cloudK, C.ready && C.out && !cam.stylize ? 1 - (s.aside || 0) : 0);
      gl.uniformMatrix4fv(u.u_vpS, false, cam.vp);
      const k = this._cull(vp, cam, s);
      gl.uniform1f(u.u_wall, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.enableVertexAttribArray(A.a_at);
      gl.vertexAttribPointer(A.a_at, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.tileBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.seen.subarray(0, k * 4), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(A.a_tile);
      gl.vertexAttribPointer(A.a_tile, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(A.a_tile, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      if (k) gl.drawElementsInstanced(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0, k);
      gl.vertexAttribDivisor(A.a_tile, 0);
      gl.disableVertexAttribArray(A.a_tile);
      if (cam.cut[3] > 0.5) {
        // the cut face of the earth, along the cut as far as can be seen
        const [nx, ny, c] = cam.cut, wide = 700, along = -cam.pos[0] * ny + cam.pos[1] * nx;
        gl.uniform1f(u.u_wall, 1);
        gl.uniform4f(u.u_cutLine, nx * c - ny * along, ny * c + nx * along, -ny * wide, nx * wide);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.wall);
        gl.vertexAttribPointer(A.a_at, 2, gl.FLOAT, false, 0, 0);
        gl.vertexAttrib4f(A.a_tile, 0, 0, 1, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.wallN);
      }
      gl.disableVertexAttribArray(A.a_at);
      r._mark("land");
    }
    gl.disable(gl.DEPTH_TEST);
    // ---- four samples to one
    const blit = (i, mask) => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ms.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.out[i]);
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.drawBuffers(i ? [gl.NONE, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
      gl.blitFramebuffer(0, 0, this.W, this.H, 0, 0, this.W, this.H, mask, gl.NEAREST);
    };
    blit(0, gl.COLOR_BUFFER_BIT);
    blit(0, gl.DEPTH_BUFFER_BIT);
    blit(1, gl.COLOR_BUFFER_BIT);
    // (a phone's graphics need not write the four samples out to memory: they have been used)
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    // ---- and how far off it all is
    const p = r._use(this._prog("dist", r.shaders.QUAD_VS, this.shaders.DIST_FS));
    gl.bindFramebuffer(gl.FRAMEBUFFER, distFB);
    gl.viewport(0, 0, this.W, this.H);
    r._bind(p, "u_z", this.z);
    r._bind(p, "u_cov", this.cov);
    gl.uniform4f(p.uniforms.u_nf, near, far, cam.far, 0);
    gl.uniformMatrix4fv(p.uniforms.u_invVP, false, r.M4.inv(vp));
    gl.uniform3fv(p.uniforms.u_camPos, cam.pos);
    gl.uniform2f(p.uniforms.u_res, this.W, this.H);
    r._draw(p);
    this.enc = enc;
  }

  // the bearings the camera can see into, as runs of trees, the ones straight ahead first
  _bearings(vp, cam) {
    const T = this.trees, B = T.parts.length, runs = [], R = this.reach, out = [];
    const away = Math.hypot(cam.pos[0], cam.pos[1]) > 0.05 || cam.fwd[2] < -0.5;
    for (let b = 0; b < B; b++) {
      const [first, n] = T.parts[b];
      if (!n) continue;
      if (!away) {
        // a wedge from the point outward: seen unless all of it is off one side of the picture
        const a0 = (b / B - 0.5) * 2 * Math.PI, a1 = ((b + 1) / B - 0.5) * 2 * Math.PI, side = [0, 0, 0];
        const pts = [[a0, 0.12], [a1, 0.12], [a0, R * 1.05], [a1, R * 1.05], [(a0 + a1) / 2, R * 1.05]];
        for (const [a, r] of pts) { const q = mul(vp, Math.sin(a) * r, Math.cos(a) * r, cam.pos[2], 1); if (q[3] <= 0) side[2]++; else if (q[0] < -q[3]) side[0]++; else if (q[0] > q[3]) side[1]++; }
        if (side[2] === pts.length || side[0] === pts.length || side[1] === pts.length || (side[2] && !(5 - side[2] - side[0] - side[1]) && !(side[0] && side[1]))) continue;
      }
      runs.push([first, n]);
    }
    for (const x of runs) { const l = out[out.length - 1]; if (l && l[0] + l[1] === x[0] && away) l[1] += x[1]; else out.push(x); }
    return out;
  }
}
export { HALF };
