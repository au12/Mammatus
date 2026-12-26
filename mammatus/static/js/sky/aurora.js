// The northern lights (and the southern ones): curtains where the ring of them really is tonight, by NOAA's measurement for
// the next hour and its forecast for three days. From under the ring they stand overhead; from three hundred miles off
// they are a green arc low over the horizon; from farther still only the red tops of a great storm show. Their strength is
// NOAA's, never raised. Methods of SkyView, and the pass that draws them.
import { clamp } from "../util.js";
import * as A from "./astro.js";
import { DEG, lerp, smooth, wrapDeg } from "./camera.js";
import { auroraArt } from "../art.js";
import { compile } from "../engine/gl.js";
import { dirWord } from "./words.js";

const REACH = 1700, SIZE = 64, R = 6371;         // km from here to the edge of the patch, its texels, the Earth
const GREEN = 112;                               // km: where the green is brightest
const POLE = [80.8, -72.7];                      // the northern geomagnetic pole

// ------------------------------------------------------------------ the measurement
let kept = null;                                 // { at, promise } of { head, grid }
export function auroraNow() {
  if (kept && Date.now() - kept.at < 14 * 60000) return kept.promise;
  const promise = fetch("/api/sky/aurora", { credentials: "same-origin", headers: { "X-Mammatus": "1" } }).then(async (r) => {
    if (!r.ok) throw new Error("No aurora data");
    const b = new Uint8Array(await r.arrayBuffer()), nl = b.indexOf(10);
    return { head: JSON.parse(new TextDecoder().decode(b.subarray(0, nl))), grid: b.length > nl + 65000 ? b.subarray(nl + 1) : null };
  });
  kept = { at: Date.now(), promise };
  promise.catch(() => { kept = null; });
  return promise;
}
export function magneticLatitude(lat, lon) {
  const p = POLE[0] * DEG, q = lat * DEG;
  return Math.asin(clamp(Math.sin(p) * Math.sin(q) + Math.cos(p) * Math.cos(q) * Math.cos((lon - POLE[1]) * DEG), -1, 1)) / DEG;
}
// how strong they are over a spot (0..100) at a moment: measured, within the hour; after that, a ring as wide as the
// forecast of magnetic storms makes it, brightest around midnight; null when nobody can say
export function auroraOver(data, t) {
  const now = Date.now() / 1000, { head, grid } = data;
  if (grid && Math.abs(t - now) < 3900) {
    return (la, lo) => {
      const y = clamp(la + 90, 0, 179.999), x = ((lo % 360) + 360) % 360, j = Math.floor(y), i = Math.floor(x), v = y - j, u = x - i, at = (a, b) => grid[a * 360 + (b % 360)];
      return (at(j, i) * (1 - u) + at(j, i + 1) * u) * (1 - v) + (at(j + 1, i) * (1 - u) + at(j + 1, i + 1) * u) * v;
    };
  }
  const k = (head.kp || []).filter((r) => r[0] <= t).pop();
  if (!k || t - k[0] > 3.2 * 3600 || t > now + 3 * 86400 || t < now - 3900) return null;
  const kp = k[1], edge = 66.5 - 2 * kp, peak = Math.min(95, 8 + 10 * kp + 0.6 * kp * kp), sun = (0.5 - ((t / 86400) % 1)) * 360;      // (the meridian where it is noon)
  return (la, lo) => {
    const m = Math.abs(magneticLatitude(la, lo)), late = -Math.cos((lo - sun) * DEG), mid = edge + 3.4 - 1.2 * late, w = m < mid ? 2.0 : 3.6;
    return peak * Math.exp(-(((m - mid) / w) ** 2)) * (0.35 + 0.65 * smooth(-0.9, 0.7, late));
  };
}

export const Aurora = {
  newAurora() {
    this.lights = null;
    if (Math.abs(magneticLatitude(this.p.lat, this.p.lon)) < 38) return;       // (never seen from there)
    clearTimeout(this._auT);
    this._auT = setTimeout(() => { if (this.isOpen) auroraNow().then((d) => { if (!this.isOpen) return; this.auroraData = d; this.lights = null; this.dirty = true; this.renderList(); this.renderTitle(); this.kick(); }, () => {}); }, 700);
  },
  // the lights round here at the moment on show: a patch of the ring, which way the magnetic pole is, and how they look
  // from here: { say (0..100, as strong as they look), az, el }
  lightsNow(t) {
    if (!this.auroraData) return null;
    const { lat, lon } = this.p, slot = Math.round(t / 600);
    if (this.lights?.slot === slot && this.lights.lat === lat && this.lights.lon === lon) return this.lights;
    const over = auroraOver(this.auroraData, t), L = (this.lights = { slot, lat, lon, max: 0, say: 0, az: lat >= 0 ? 0 : 180, el: 0, patch: null });
    if (!over) return L;
    const patch = new Uint8Array(SIZE * SIZE), sp = Math.sin(lat * DEG), cp = Math.cos(lat * DEG);
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
      const x = ((i + 0.5) / SIZE * 2 - 1) * REACH, y = ((j + 0.5) / SIZE * 2 - 1) * REACH, d = Math.hypot(x, y), c = d / R, s = Math.sin(c), k = Math.cos(c);
      const la = Math.asin(clamp(k * sp + (d ? y / d : 0) * s * cp, -1, 1)) / DEG, lo = lon + Math.atan2((d ? x / d : 0) * s, cp * k - (d ? y / d : 0) * sp * s) / DEG;
      const p = over(la, lo);
      patch[j * SIZE + i] = Math.round(clamp(p, 0, 100) * 2.55);
      L.max = Math.max(L.max, p);
      // from here: the green foot of a curtain so far off stands this high; the red tops higher
      const el = Math.atan2(GREEN - d * d / (2 * R), d) / DEG, red = Math.atan2(260 - d * d / (2 * R), d) / DEG;
      const w = p * Math.max(smooth(0.5, 7, el), p > 50 ? 0.4 * smooth(2, 10, red) : 0);
      if (w > L.say) { L.say = w; L.az = Math.atan2(x, y) / DEG; L.el = el > 0.5 ? el : red; }
    }
    L.patch = patch;
    // across the ring: the way the magnetic latitude climbs
    const e = 0.5, gx = (Math.abs(magneticLatitude(lat, lon + e)) - Math.abs(magneticLatitude(lat, lon - e))) / Math.max(0.05, cp), gy = Math.abs(magneticLatitude(lat + e, lon)) - Math.abs(magneticLatitude(lat - e, lon)), g = Math.hypot(gx, gy) || 1;
    L.across = [gx / g, gy / g];
    return L;
  },
  // for the picture (view.js env): null when there is nothing of them to see
  auroraEnv(t, sunEl, moonUp) {
    const L = this.closer ? null : this.lightsNow(t.getTime() / 1000);
    if (!L?.patch || L.max < 4) return null;
    const vis = smooth(-8, -12, sunEl) * (1 - 0.35 * moonUp);
    return vis > 0.01 ? { ...L, vis } : null;
  },
  auroraWords(t) {
    const L = this.lightsNow(t);
    if (!L || L.say < 10 || this.elAt(t) > -8) return null;
    const est = Math.abs(t - Date.now() / 1000) > 3900, how = L.say < 30 ? "Faint" : L.say < 60 ? "Easy to see" : "Strong";
    return { name: this.p.lat < 0 ? "Aurora australis" : "Aurora borealis", how, est, say: `${how}, ${L.el > 60 ? "overhead" : `${L.el < 14 ? "low " : ""}in the ${dirWord(L.az)}`}${est ? " · estimated" : ""}` };
  },
  // is that where they are?
  auroraAt(rd) {
    const L = this.lights;
    if (!L?.patch || L.say < 10 || this.elAt(this.t) > -8 || rd[2] < 0.01) return false;
    const tan = rd[2] / Math.hypot(rd[0], rd[1]), d = R * (Math.sqrt(tan * tan + 2 * 130 / R) - tan), a = Math.atan2(rd[0], rd[1]);
    const i = Math.floor((Math.sin(a) * d / REACH + 1) / 2 * SIZE), j = Math.floor((Math.cos(a) * d / REACH + 1) / 2 * SIZE);
    return i >= 0 && j >= 0 && i < SIZE && j < SIZE && L.patch[j * SIZE + i] > 40;
  },
  showAurora() {
    const w = this.auroraWords(this.t), L = this.lights;
    if (!w) return;
    if (this.view.mode !== "side") this.turnTo(L.az, clamp(L.el > 55 ? 52 : L.el + 13, 14, 52), 84, 1400);
    const away = this.p.lat < 0 ? "south" : "north";
    this.showCard({ art: auroraArt(), title: w.name, say: `${w.say}.`, body: [`The ${this.p.lat < 0 ? "southern" : "northern"} lights. Particles from the sun, steered to the poles by the Earth's magnetism, make the air glow like a neon sign, 60 miles up. Green comes from oxygen low down, red from oxygen higher up.`, "To the eye, faint ones look like gray cloud. A phone camera shows the green."],
      day: `Get away from lights, look ${away}, and give your eyes ten minutes.`, learn: "aurora", note: w.est ? "Estimated from NOAA's forecast of geomagnetic storms." : "Measured: NOAA's OVATION, for the next hour." });
  },
};

// ------------------------------------------------------------------ drawing them
// Curtains are thin sheets, hung along the ring and folded. A line of sight is followed over the ground through the
// heights where the air glows; between one step and the next, how much of a sheet it crosses is known exactly (the sheets'
// density has a closed sum), so there is no graininess in it, however few the steps.
const FS = (common) => /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
${common}
uniform vec2 u_res;
uniform sampler2D u_ring;       // how strong they are round here (0..1), REACH km to every side
uniform vec2 u_across;          // toward the magnetic pole
uniform vec4 u_how;             // seconds, how lively, how much red, the height we look from (km)
uniform float u_steps;
out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm2(vec2 p, int oct) { float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { if (i >= oct) break; s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float sheets(float f) { float x = fract(f); return floor(f) + smoothstep(0.40, 0.60, x); }        // the sum of the sheets' density up to here
void main() {
  vec3 rd = rayDir(gl_FragCoord.xy / u_res * 2.0 - 1.0);
  o = vec4(0.0);
  float flat_ = length(rd.xy), tn = rd.z / max(flat_, 1e-3);
  if (tn < -0.02) return;
  vec2 dir = rd.xy / max(flat_, 1e-4), along = vec2(u_across.y, -u_across.x);
  // the distance over the ground at which the line of sight has climbed to a height (the Earth curves away below it)
  float z0 = u_how.w, q = tn * tn;
  float d0 = 6371.0 * (sqrt(q + 2.0 * (94.0 - z0) / 6371.0) - tn), d1 = min(6371.0 * (sqrt(q + 2.0 * (330.0 - z0) / 6371.0) - tn), ${REACH.toFixed(1)});
  if (d1 <= d0) return;
  float T = u_how.x, lively = u_how.y;
  vec3 sum = vec3(0.0);
  float fa = 0.0, ca = 0.0;
  vec2 pa = vec2(0.0);
  float da = d0, n = u_steps;
  for (float i = 0.0; i <= n; i += 1.0) {
    float u = i / n, d = mix(d0, d1, u * (0.55 + 0.45 * u));
    vec2 p = dir * d;
    float s = dot(p, along), a = dot(p, u_across);
    // the folds: great slow ones, small quick ones on them
    float w = 58.0 * (fbm2(vec2(s * 0.0042 + T * 0.004, a * 0.0016 + 3.0), 2) - 0.5) * 2.0
            + (10.0 + 16.0 * lively) * (fbm2(vec2(s * 0.026 - T * (0.012 + 0.05 * lively), a * 0.004 + T * 0.02), 2) - 0.5) * 2.0;
    float f = (a + w) / 92.0, c = sheets(f);
    if (i > 0.5) {
      float df = f - fa, dens = abs(df) > 1e-4 ? abs((c - ca) / df) : 0.0;
      if (dens > 0.0) {
        // where in this step the sheet is
        float mid = floor(max(f, fa)) + 0.5, k = abs(df) > 1e-4 ? clamp((mid - fa) / df, 0.0, 1.0) : 0.5;
        float dm = mix(da, d, k), h = z0 + dm * tn + dm * dm / 12742.0;
        vec2 pm = dir * dm;
        float ring = texture(u_ring, pm / ${(2 * REACH).toFixed(1)} + 0.5).r;
        if (ring > 0.02) {
          float sm = dot(pm, along), id = floor(mid);
          // rays standing in the curtain, and stretches where it is bright or nearly out
          float rays = 0.45 + 0.9 * vnoise(vec2(sm * 0.17 + T * (0.10 + 0.5 * lively), id * 7.0)) * vnoise(vec2(sm * 0.055 - T * 0.05, id * 3.0 + 9.0)) * 2.0;
          float part = smoothstep(0.18, 0.62, fbm2(vec2(sm * 0.0052 + id * 4.7, id * 2.3 + T * 0.006), 2));
          float tall = 20.0 + 26.0 * ring * rays;
          float green = smoothstep(95.0, 107.0, h) * (exp(-max(h - 107.0, 0.0) / tall) + 0.10 * exp(-max(h - 107.0, 0.0) / 70.0));
          float red = smoothstep(170.0, 235.0, h) * exp(-max(h - 235.0, 0.0) / 60.0) * u_how.z;
          float hem = smoothstep(93.0, 98.0, h) * (1.0 - smoothstep(99.0, 107.0, h)) * smoothstep(0.45, 0.85, ring);
          float path = min((d - da) / max(flat_, 0.06), 260.0);
          sum += (vec3(0.16, 1.0, 0.42) * green + vec3(1.0, 0.10, 0.14) * red * 0.6 + vec3(0.75, 0.25, 0.9) * hem * 0.8) * dens * path * pow(ring, 1.35) * rays * part;
        }
      }
    }
    fa = f; ca = c; da = d;
  }
  // (low down they are seen through a great deal of air)
  o = vec4(sum * 0.010 * exp(-0.16 / max(rd.z + 0.02, 0.02)), 1.0);
}`;

export class AuroraPass {
  constructor(r) {
    this.r = r;
    this.scale = r.lowPower ? 4 : 3;
  }
  // renders the curtains at a fraction of the picture's size (they are soft); returns the texture, or null
  draw(s, now) {
    const a = s.env.aurora, r = this.r, gl = r.gl;
    if (!a) return null;
    this.prog ||= compile(gl, r.shaders.QUAD_VS, FS(r.shaders.COMMON));
    const w = Math.max(16, Math.round(r.W / this.scale)), h = Math.max(16, Math.round(r.H / this.scale));
    if (this.w !== w || this.h !== h) {
      if (this.tex) gl.deleteTexture(this.tex);
      this.tex = r._tex2D(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR);
      this.w = w; this.h = h;
    }
    if (this.slot !== a.patch) {
      this.slot = a.patch;
      if (this.ring) gl.deleteTexture(this.ring);
      this.ring = r._tex2D(SIZE, SIZE, gl.R8, gl.RED, gl.UNSIGNED_BYTE, a.patch, gl.LINEAR);
    }
    r._colorFB(this.tex);
    gl.viewport(0, 0, w, h);
    const p = r._use(this.prog), u = p.uniforms;
    r._common?.(p, s);
    gl.uniform2f(u.u_res, w, h);
    r._bind(p, "u_ring", this.ring);
    gl.uniform2f(u.u_across, ...a.across);
    const strong = clamp((a.max - 30) / 50, 0, 1);
    gl.uniform4f(u.u_how, (now / 1000) % 5000, strong, 0.75 * smooth(55, 92, a.max), (s.cam.pos[2] || 0) + (s.env.elev || 0));
    gl.uniform1f(u.u_steps, r.lowPower ? 26 : 40);
    r._draw(p);
    return this.tex;
  }
}
