// The view through a telescope: the Moon from a real map, with tonight's shadow line and the mountains catching the light
// along it; planets as globes, turned and lit as they are, Saturn's rings, Jupiter's moons; photographs of eight nebulae
// and galaxies, laid where they belong among the stars. Drawn into the sky before the clouds go over it. Loaded only when
// somebody looks closer.
import { compile, texture } from "../engine/gl.js";
import { dot, photoFrame } from "./deep.js";

const BALL_VS = `#version 300 es
in vec2 a_pos;
uniform vec2 u_c;      // where its middle is on the screen (clip units) ...
uniform vec2 u_r;      // ... and how large its radius
uniform float u_reach; // how far round it the square goes (its rings), in radii
out vec2 v_p;
void main() { v_p = a_pos * u_reach; gl_Position = vec4(u_c + v_p * u_r, 0.0, 1.0); }`;

const BALL_FS = `#version 300 es
precision highp float;
uniform sampler2D u_map;
uniform sampler2D u_relief;    // the Moon: how steeply it climbs to the east (left half) and to the north (right)
uniform sampler2D u_ring;
uniform mat3 u_axes;           // its own axes as the picture sees them (right, up, toward us)
uniform vec3 u_sun;            // toward the sun, the same way
uniform float u_flat;
uniform float u_px;            // a pixel, in radii
uniform int u_kind;            // 0 a planet, 1 the Moon, 2 a planet with rings, 3 no map (Venus)
uniform vec3 u_gain;
uniform float u_vis;
in vec2 v_p;
out vec4 o;
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
void main() {
  vec3 P = u_axes[2];
  // where the line of sight meets the flattened globe
  float k = 1.0 / ((1.0 - u_flat) * (1.0 - u_flat)) - 1.0, h = dot(v_p, P.xy);
  float a = 1.0 + k * P.z * P.z, b = 2.0 * k * h * P.z, c = dot(v_p, v_p) + k * h * h - 1.0, q = b * b - 4.0 * a * c;
  // (the same with a little to spare, for a smooth edge)
  float edge = clamp(0.5 - c / max(length(vec2(dFdx(c), dFdy(c))), 1e-6), 0.0, 1.0);
  vec4 col = vec4(0.0);
  float z = -1e3;
  if (edge > 0.0) {
    z = (-b + sqrt(max(q, 0.0))) / (2.0 * a);
    vec3 p = vec3(v_p, z), n = normalize(p + k * P * dot(p, P));
    vec3 body = vec3(dot(n, u_axes[0]), dot(n, u_axes[1]), dot(n, u_axes[2]));
    vec3 tex = vec3(0.92, 0.90, 0.82);
    if (u_kind == 1) {
      vec2 m = vec2(dot(p, u_axes[1]), dot(p, P));
      tex = lin(texture(u_map, vec2(0.5, 0.5) + vec2(m.x, -m.y) * 0.5).rgb) * 1.35;
      vec2 uv = vec2(0.5, 0.5) + vec2(m.x, -m.y) * 0.4985;
      vec2 s = (vec2(texture(u_relief, vec2(uv.x * 0.5, uv.y)).r, texture(u_relief, vec2(uv.x * 0.5 + 0.5, uv.y)).r) - 0.502);
      vec3 east = normalize(cross(P, n)), north = cross(n, east);
      n = normalize(n - (east * s.x + north * s.y) * 2.6);
    } else if (u_kind != 3) {
      float lon = atan(body.y, body.x) / 6.2831853 + 0.5, lat = asin(clamp(body.z, -1.0, 1.0));
      // (a level of detail of our own: the map's seam would otherwise pick the smallest)
      float lod = max(0.0, log2(u_px * float(textureSize(u_map, 0).x) / 6.2831853 / max(sqrt(1.0 - min(dot(v_p, v_p), 0.96)), 0.2)));
      tex = lin(textureLod(u_map, vec2(lon, 0.5 - lat / 3.14159265), lod).rgb);
    }
    float mu0 = dot(n, u_sun), mu = max(n.z, 0.02), lit;
    if (u_kind == 1) lit = max(mu0, 0.0) / (max(mu0, 0.0) + mu) * 2.0 * smoothstep(0.0, 0.03, mu0);      // (dust throws light back the way it came: a full Moon has no shaded rim)
    else lit = pow(max(mu0, 0.0), 0.85) * (0.55 + 0.45 * mu);
    if (u_kind == 2) {
      // the rings' shadow on the globe
      float t = -dot(p, P) / dot(u_sun, P);
      if (t > 0.0) { float r = length(p + u_sun * t), i = (r - 1.239) / (2.270 - 1.239); if (i > 0.0 && i < 1.0) lit *= 1.0 - 0.75 * texture(u_ring, vec2(i, 0.5)).a; }
    }
    col = vec4(tex * lit + tex * 0.004, 1.0) * edge;
  }
  if (u_kind == 2) {
    // the rings: where the line of sight goes through their plane, in front of the globe or behind it
    float zr = -h / (abs(P.z) < 1e-3 ? 1e-3 : P.z), r = length(vec3(v_p, zr)), i = (r - 1.239) / (2.270 - 1.239);
    if (i > 0.0 && i < 1.0 && !(edge > 0.99 && zr < z)) {
      float lod = max(0.0, log2(u_px * 1024.0 / 1.03 * max(1.0, abs(v_p.y) / max(length(v_p), 0.1) / max(abs(P.z), 0.05))));
      vec4 g = textureLod(u_ring, vec2(i, 0.5), lod);
      vec3 at = vec3(v_p, zr);
      float behind = dot(at, u_sun), shade = behind < 0.0 && length(at - u_sun * behind) < 0.97 ? 0.04 : 1.0;
      vec4 rc = vec4(lin(g.rgb) * shade * 0.95, 1.0) * g.a;
      col = zr < z ? col + rc * (1.0 - col.a) : rc + col * (1.0 - rc.a);
    }
  }
  o = vec4(col.rgb * u_gain * u_vis, col.a * u_vis);
}`;

const PHOTO_VS = `#version 300 es
in vec2 a_pos;
in vec4 a_clip;
out vec2 v_p;
void main() { v_p = a_pos; gl_Position = a_clip; }`;
const PHOTO_FS = `#version 300 es
precision highp float;
uniform sampler2D u_map;
uniform vec3 u_gain;
uniform float u_vis;
in vec2 v_p;
out vec4 o;
void main() {
  vec3 c = pow(texture(u_map, vec2(0.5 + 0.5 * v_p.x, 0.5 - 0.5 * v_p.y)).rgb, vec3(2.2));
  // it melts into the sky round it, instead of ending at its frame
  vec2 e = smoothstep(vec2(1.0), vec2(0.72), abs(v_p));
  float f = e.x * e.y * smoothstep(1.32, 0.85, length(v_p)) * u_vis;
  // (its own black is the sky's: the lighter it is, the more it covers)
  o = vec4(c * u_gain * f, f * smoothstep(0.0, 0.25, max(c.r, max(c.g, c.b))));
}`;

const DOT_VS = `#version 300 es
in vec3 a_dot;       // clip x, y and how large (pixels)
in vec4 a_col;
out vec4 v_col;
void main() { v_col = a_col; gl_Position = vec4(a_dot.xy, 0.0, 1.0); gl_PointSize = a_dot.z; }`;
const DOT_FS = `#version 300 es
precision highp float;
in vec4 v_col;
out vec4 o;
void main() { vec2 d = gl_PointCoord * 2.0 - 1.0; float r = dot(d, d); o = vec4(v_col.rgb * (exp(-r * 9.0) + 0.06 * exp(-r * 2.5) * (1.0 - r)), 0.0); }`;

const MAPS = { Moon: ["moon", "moon-relief"], Jupiter: ["jupiter"], Saturn: ["saturn", "ring"], Mars: ["mars"], Venus: [] };
const KIND = { Moon: 1, Saturn: 2, Venus: 3 };
// how bright each looks on the screen
const GAIN = { Moon: [0.96, 0.94, 0.90, 0.95], Jupiter: [1, 0.97, 0.92, 1.3], Saturn: [1, 0.95, 0.84, 1.25], Mars: [1, 0.86, 0.74, 1.15], Venus: [1, 0.98, 0.92, 0.85] };

export class Scope {
  constructor(gl) {
    this.gl = gl;
    this.ball = compile(gl, BALL_VS, BALL_FS);
    this.photo = compile(gl, PHOTO_VS, PHOTO_FS);
    this.dots = compile(gl, DOT_VS, DOT_FS);
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.buf = gl.createBuffer();
    this.maps = new Map();       // name -> { tex, at (when it came) } or a promise of it
  }

  // what a thing is drawn from; resolves when it is all there
  load(names) {
    return Promise.all(names.map((n) => {
      if (this.maps.has(n)) return this.maps.get(n).wait;
      const gl = this.gl, m = { tex: null, at: 0 };
      m.wait = fetch(`/img/night/${n}.${n === "ring" ? "png" : "webp"}`).then((r) => { if (!r.ok) throw new Error("No picture"); return r.blob(); })
        .then((b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" })).then((im) => {
          const t = texture(gl, { wrap: ["jupiter", "saturn", "mars"].includes(n) ? gl.REPEAT : gl.CLAMP_TO_EDGE });
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.generateMipmap(gl.TEXTURE_2D);
          im.close?.();
          m.tex = t; m.at = performance.now();
        });
      m.wait.catch(() => this.maps.delete(n));
      this.maps.set(n, m);
      return m.wait;
    }));
  }
  static maps(name) { return MAPS[name] || []; }
  has(names) { return names.every((n) => this.maps.get(n)?.tex); }

  // things: { globe?: a globeAt() or moonAt(), moons?: [{ eq (offset in radii), mag }], photos?: [{ p, vis }] };
  // cam, eq (equatorial to the scene, a 3 x 3 by columns), exposure, iwb (what undoes the white balance), W, H, dpr
  draw(things, { cam, eq, exposure, iwb, H, W, dpr }) {
    const gl = this.gl, asp = W / H, f = 1 / Math.tan(cam.fov / 2);
    const local = (v) => [eq[0] * v[0] + eq[3] * v[1] + eq[6] * v[2], eq[1] * v[0] + eq[4] * v[1] + eq[7] * v[2], eq[2] * v[0] + eq[5] * v[1] + eq[8] * v[2]];
    const R = cam.right, F = cam.fwd, U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const seen = (v) => { const l = local(v); return [dot(l, R), dot(l, U), dot(l, F)]; };          // (right, up, away from us)
    const clip = (q) => [q[0] / q[2] * f / asp, q[1] / q[2] * f];
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const bind = (p, name, unit, tex) => { if (p.uniforms[name] == null) return; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(p.uniforms[name], unit); };
    for (const { p, vis } of things.photos || []) {
      const m = this.maps.get(p.src);
      if (!m?.tex || !(vis > 0.004)) continue;
      const fr = photoFrame(p), out = [];
      let front = true;
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const v = fr.c.map((c, i) => c + fr.right[i] * fr.x * x + fr.up[i] * fr.y * y), q = seen(v);
        if (q[2] < 0.05) front = false;
        out.push(x, y, q[0] * f / asp, q[1] * f, 0, q[2]);
      }
      if (!front) continue;
      const P = this.photo;
      gl.useProgram(P.prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(P.attribs.a_pos); gl.vertexAttribPointer(P.attribs.a_pos, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(P.attribs.a_clip); gl.vertexAttribPointer(P.attribs.a_clip, 4, gl.FLOAT, false, 24, 8);
      bind(P, "u_map", 0, m.tex);
      gl.uniform3fv(P.uniforms.u_gain, iwb.map((x) => x * 1.25 / exposure));
      gl.uniform1f(P.uniforms.u_vis, vis * Math.min(1, (performance.now() - m.at) / 700));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(P.attribs.a_pos); gl.disableVertexAttribArray(P.attribs.a_clip);
    }
    const g = things.globe;
    if (g) {
      const c = seen(g.dir), r = Math.tan(g.size / 2 * Math.PI / 180) * f, px = 2 / (H * r);
      if (c[2] > 0.2) {
        const [cx, cy] = clip(c), names = MAPS[g.name], P = this.ball, u = P.uniforms;
        const dots = (front) => {
          const list = [];
          for (const m of things.moons || []) {
            const q = seen(m.eq), at = [cx + q[0] * r / asp, cy + q[1] * r];           // (its offset is so small that the sky is flat there)
            if ((q[2] < 0) !== front) continue;
            const s = Math.max(5, 11 - 1.1 * (m.mag - 4)) * dpr, k = 2.4 * 10 ** (-0.16 * (m.mag - 5)) / exposure;
            list.push(...at, s, ...iwb.map((x) => x * k), 1);
          }
          if (!list.length) return;
          const Q = this.dots;
          gl.useProgram(Q.prog);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(Q.attribs.a_dot); gl.vertexAttribPointer(Q.attribs.a_dot, 3, gl.FLOAT, false, 28, 0);
          gl.enableVertexAttribArray(Q.attribs.a_col); gl.vertexAttribPointer(Q.attribs.a_col, 4, gl.FLOAT, false, 28, 12);
          gl.drawArrays(gl.POINTS, 0, list.length / 7);
          gl.disableVertexAttribArray(Q.attribs.a_dot); gl.disableVertexAttribArray(Q.attribs.a_col);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        };
        dots(false);
        if (this.has(names)) {
          gl.useProgram(P.prog);
          gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
          gl.enableVertexAttribArray(P.attribs.a_pos); gl.vertexAttribPointer(P.attribs.a_pos, 2, gl.FLOAT, false, 0, 0);
          const flip = (v) => { const q = seen(v); return [q[0], q[1], -q[2]]; }, reach = (KIND[g.name] === 2 ? 2.3 : 1) + 2 * px;
          gl.uniform2f(u.u_c, cx, cy);
          gl.uniform2f(u.u_r, r / asp, r);
          gl.uniform1f(u.u_reach, reach);
          gl.uniformMatrix3fv(u.u_axes, false, g.axes.flatMap(flip));
          gl.uniform3fv(u.u_sun, flip(g.sun));
          gl.uniform1f(u.u_flat, g.f);
          gl.uniform1f(u.u_px, px);
          gl.uniform1i(u.u_kind, KIND[g.name] || 0);
          const k = GAIN[g.name];
          gl.uniform3fv(u.u_gain, [0, 1, 2].map((i) => k[i] * k[3] * iwb[i] / exposure));
          gl.uniform1f(u.u_vis, things.vis ?? 1);
          const map = (n) => this.maps.get(n)?.tex;
          bind(P, "u_map", 0, map(names[0]) || this.none());
          bind(P, "u_relief", 1, g.name === "Moon" ? map("moon-relief") : this.none());
          bind(P, "u_ring", 2, g.name === "Saturn" ? map("ring") : this.none());
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          gl.disableVertexAttribArray(P.attribs.a_pos);
        }
        dots(true);
      }
    }
    gl.disable(gl.BLEND);
  }
  none() {
    if (!this._none) { const gl = this.gl; this._none = texture(gl); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255])); }
    return this._none;
  }
}
