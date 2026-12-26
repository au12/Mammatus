// GLSL for the clouds of the Sky view: what shape they have, the light in them, and the picture of them.
// Units and axes as in shaders.js (kilometres, x east, y north, z up, origin at the point).
//
// The weather model says where cloud is, how much, between which heights and of what kind, in 3 km cells. What
// a cloud looks like at the size you see it comes from four sources, each made for one job (tools/clouds):
//   heaps     a tile of real convection: a simulation of warm moist air rising off sunlit ground until it
//             condenses, which is what a cumulus is. Its surface then carries domes on domes, down to ten metres.
//   sheets    the cells and rolls a thin layer of cloud breaks into when its top cools
//   cirrus    ice falling out of small sources and drawn out by the wind
//   the rest  (swells, tatters, a storm's lobes) from the noise volume
// All of them slide with the wind and none is ever stretched, so nothing smears however long you watch.
//
// How the picture is made, every frame, whatever the camera does:
//   lit       depth in the cloud toward the sun, and how open the sky is, in two boxes round the viewer that
//             drift with the clouds; far away the sweep through the whole weather box serves (LIGHT_FS)
//   march     one complete, small picture of the clouds: every ray walks up to the cloud's surface and takes
//             short steps from there, so one ray alone is already right, not a noisy guess
//   resolve   those pictures, each through a slightly different spot of every pixel, gathered into one at full
//             size that follows the camera and the wind
import { COMMON, DEM, BLUE, LIGHTVOL } from "./shaders.js";

// ------------------------------------------------------------------ the noise volume
//
//   r  domes: the inside of a packing of balls of three sizes, the largest an eighth of the tile across. Pushed
//      out of a cloud by that much its surface is round heads with sharp creases between: a cauliflower.
//   g, b  smooth noise, two kinds: swells, and the push that keeps finer noise from lining up
//   a  tatters: the thin curled webs that a cloud's edge frays into where it is drying out
export const NOISE3_FS = /* glsl */ `#version 300 es
precision highp float;
uniform float u_slice, u_size;
out vec4 o;
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float balls(vec3 p, float period, float seed) {
  vec3 id = floor(p), f = p - id;
  float d = -9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = mod(id + vec3(x, y, z), period);
    vec3 h = hash33(c + seed);
    vec3 r = vec3(x, y, z) + 0.15 + 0.7 * h - f;
    d = max(d, 0.52 + 0.30 * fract(h.x * 57.0 + h.y * 113.0) - length(r));
  }
  return d;
}
vec3 grad(vec3 c, float s) { return normalize(hash33(c + s) * 2.0 - 1.0 + 1e-4); }
float perlin(vec3 p, float period, float s) {
  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 c = vec3(float(k & 1), float((k >> 1) & 1), float(k >> 2));
    vec3 w = mix(1.0 - u, u, c);
    n += w.x * w.y * w.z * dot(grad(mod(i + c, period), s), f - c);
  }
  return n;
}
float pfbm(vec3 u, float fr, int oct, float gain, float s) {
  float v = 0.0, a = 1.0, n = 0.0;
  for (int i = 0; i < 5; i++) { if (i >= oct) break; v += a * perlin(u * fr, fr, s + float(i) * 7.0); n += a * a; a *= gain; fr *= 2.0; }
  return v / sqrt(n);
}
void main() {
  vec3 u = vec3(gl_FragCoord.xy / u_size, u_slice);
  // (the smaller balls sit where the larger surface has carried them, not on a grid of their own)
  float b1 = balls(u * 8.0, 8.0, 0.0);
  vec3 w = vec3(perlin(u * 8.0, 8.0, 31.0), perlin(u * 8.0, 8.0, 47.0), perlin(u * 8.0, 8.0, 63.0)) * 0.05;
  float b2 = balls((u + w) * 16.0, 16.0, 5.0), b3 = balls((u + w * 1.3) * 32.0, 32.0, 9.0);
  float dome = b1 + 0.5 * b2 + 0.25 * b3;                       // in units of the largest ball's cell
  float s1 = pfbm(u, 4.0, 4, 0.55, 11.0), s2 = pfbm(u, 5.0, 4, 0.55, 83.0);
  vec3 cw = vec3(pfbm(u, 4.0, 3, 0.5, 131.0), pfbm(u, 4.0, 3, 0.5, 157.0), pfbm(u, 4.0, 3, 0.5, 173.0)) * 0.11;
  float t0 = pfbm(u + cw, 6.0, 4, 0.62, 211.0), t1 = 0.5 + 0.8 * (0.46 - sqrt(t0 * t0 + 0.06)) + 0.75 * pfbm(u + cw * 1.6, 9.0, 4, 0.62, 251.0);
  o = vec4(clamp((dome + 0.35) / 1.45, 0.0, 1.0), clamp(s1 * 1.05 + 0.5, 0.0, 1.0), clamp(s2 * 1.05 + 0.5, 0.0, 1.0), clamp(t1, 0.0, 1.0));
}`;

// the simulation's tile: each of its four moments, kept as a picture (8 x 8 slices, the lowest first), into a channel of
// one volume: how far inside the nearest cloud's surface every spot is (from -900 to 500 m)
export const LES_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_src;
uniform float u_z;             // the slice being drawn
out vec4 o;
void main() {
  int k = int(u_z);
  o = vec4(texelFetch(u_src, ivec2(k % 8, k / 8) * 256 + ivec2(gl_FragCoord.xy), 0).r);
}`;

// ------------------------------------------------------------------ the shape of the clouds
export const SHAPE = /* glsl */ `
uniform highp sampler3D u_w1;      // coverage, precipitation (log), layer base / ZTOP, layer top / ZTOP
uniform highp sampler3D u_w2;      // cloud water (log), ice share, convectiveness, snow share
uniform highp sampler3D u_noise;
uniform highp sampler3D u_les;
uniform highp sampler2D u_sheet;   // four patterns side by side in one: cells, rolls, fibres, hooks
uniform sampler2D u_anvil;
uniform float u_rise;              // km the lobes of a storm have climbed
uniform float u_fall;              // km rain has fallen
uniform vec3 u_turn;               // how far round the heads on a cloud have come in turning over (radians): those of half a mile, of 200 m, of 50 m
uniform vec4 u_morph;              // how far the patches of a sheet have changed: the wide ones, the small ones; and those of cirrus
uniform vec4 u_when;               // which of the simulation's four moments it is: a share of each
uniform vec4 u_share[48];          // where its surface has to be put (km) for a share of a level to be cloud: 8 levels by 24 shares, (i / 23) squared
uniform float u_mammatus;
uniform vec2 u_anvilAt;            // (km the anvils have come since the hour of their map)
uniform float u_ext;
uniform float u_appear;            // 0..1: clouds condensing in when a place opens
const mat2 ROT_B = mat2(0.8508, 0.5255, -0.5255, 0.8508), ROT_C = mat2(0.7986, -0.6018, 0.6018, 0.7986);
// the band of height being drawn: how far its clouds have drifted (km; z: along the wind) and which way
vec4 gDrift = vec4(0.0);
vec2 gDir = vec2(1.0, 0.0);
vec2 gTile = vec2(12.8, 25.6);     // km across the simulation's tile and the sheet patterns' tile, in this band
// the weather at a place (weather() fills these)
vec4 gW1, gW2;
float gCov, gRain, gBase, gTop, gThick, gLand;
float gHeap, gCell, gCir;          // how much of a heap, of a broken sheet, of fibrous ice
// what the shape functions leave behind
float gDist;                       // km inside the nearest surface (+); or how far a ray can go before it might meet one (-)
float gFill;                       // the share of the sample's footprint with any cloud in it
float gUp;                         // 0 at a cloud's base .. 1 at its top
float gDense;                      // how dense this part of the cloud is against its kind's usual
float gStep = 0.0;                 // how far apart the samples are taken here: nothing is drawn sharper than they can follow

float wcDecode(float c) { return c > 0.002 ? exp2(((c * 255.0 - 1.0) * (4.5 / 253.0) - 4.0) * 3.3219281) : 0.0; }
vec2 mirrorUV(vec2 u) { return 1.0 - abs(mod(u, 2.0) - 1.0); }
float lodOf(float foot, float tile) { return clamp(log2(foot * 128.0 / tile), 0.0, 7.0); }
float rampInt(float u) { float c = clamp(u, 0.0, 1.0); return 0.5 * c * c + max(u - 1.0, 0.0); }
// the noise's domes as a displacement, in units of their largest cell (an eighth of the tile), even about 0
float domes(float r) { return r * 1.45 - 0.68; }

// The weather at p (in the weather's heights). Beyond the model box its weather goes on, mirrored at each edge
// and thinning, so cloud fields continue toward the horizon as fields.
bool weather(vec3 p) {
  vec2 e = abs(p.xy) - BOX_HALF;
  float off = max(e.x, e.y);
  float fade = off > 0.0 ? (1.0 - 0.45 * smoothstep(0.0, 80.0, off)) * (1.0 - smoothstep(150.0, 200.0, off)) : 1.0;
  vec3 uvw = vec3(mirrorUV(p.xy / BOX + 0.5), p.z / ZTOP);
  gW1 = texture(u_w1, uvw);
  gCov = gW1.r * fade;
  gRain = wcDecode(gW1.g) * fade * u_appear;
  if (gCov < 0.01 && gRain < 1e-4) return false;
  gW2 = texture(u_w2, uvw);
  // a layer that rests on the ground (base 0) runs down to whatever ground it meets
  gLand = 1.0 - smoothstep(0.4 / 255.0, 1.6 / 255.0, gW1.b);
  gBase = gW1.b * ZTOP;
  gTop = max(gW1.a * ZTOP, gBase + 0.12);
  gThick = gTop - gBase;
  float iceF = gW2.g, cum = gW2.b;
  gCir = smoothstep(0.4, 0.75, iceF) * (1.0 - smoothstep(0.3, 0.6, cum));
  gHeap = smoothstep(0.52, 0.8, cum);
  // (what stirs a thin layer well above the ground is its own cooling top: that makes cells, not heaps with their
  // feet on the ground. So does a thin low layer that covers most of the sky.)
  gHeap *= 1.0 - smoothstep(2.0, 3.4, gBase) * (1.0 - smoothstep(1.0, 2.2, gThick));
  gHeap *= 1.0 - smoothstep(0.55, 0.85, gW1.r) * (1.0 - smoothstep(0.55, 1.1, gThick));
  gCell = smoothstep(0.12, 0.5, cum) * (1.0 - gHeap) * (1.0 - smoothstep(0.3, 0.7, iceF) * (1.0 - smoothstep(0.55, 0.8, cum)));
  return true;
}

float cutAt(int j, int i) { int k = j * 24 + i; return u_share[k >> 2][k & 3]; }
float cutFor(float share, float h) {
  float x = sqrt(share) * 23.0, y = clamp(h * 8.0 - 0.5, 0.0, 7.0);
  int i = min(int(x), 22), j = min(int(y), 6);
  vec2 f = vec2(x - float(i), y - float(j));
  return mix(mix(cutAt(j, i), cutAt(j, i + 1), f.x), mix(cutAt(j + 1, i), cutAt(j + 1, i + 1), f.x), f.y);
}

// Heaps: the simulation's clouds, their surface moved out or in to give the cover the model asks for, with domes on it
// from half a mile across down to ten metres.
float heapAt(vec3 p, float foot, int fine) {
  float h = (p.z - gBase) / gThick;
  if (gLand > 0.5) h = max(h, 0.12);
  vec2 q = p.xy - gDrift.xy;
  float deep = smoothstep(2.2, 4.4, gThick);
  // over some miles: how far these clouds have grown, and how ragged they are
  // (on a scale that never falls into step with the simulation's tile: no row of the same cloud to the horizon)
  vec4 big = textureLod(u_noise, vec3(ROT_C * q / 43.0, 0.37), lodOf(foot, 43.0));
  float grown = mix(0.55, 1.14, smoothstep(0.2, 0.75, big.g)), ragged = smoothstep(0.55, 0.95, big.b);
  float zb = p.z - gBase, turned = smoothstep(-0.02, 0.16, zb);
  // How a cumulus lives: a head swells and climbs for some minutes, then slumps and frays while the ones beside it
  // rise. Each has its own turn, and every size its own pace: half a mile in a quarter of an hour, fifty metres in
  // two minutes. (Slid up through the cloud all together, as one, they would run past like a belt.)
  float at = u_turn.x + 14.0 * big.r + 9.0 * big.a, full = sin(at), going = cos(at);      // full: -1 slumped .. 1 at its fullest; going: up, or back
  ragged = clamp(ragged + 0.30 * smoothstep(0.1, 0.9, -going) - 0.12 * smoothstep(0.1, 0.9, going), 0.0, 1.0);
  float climb = 0.11 * full;
  vec3 qr = vec3(ROT_B * q, p.z - climb);
  // (only its larger shapes: read whole, its fine grain would tear the outline)
  vec4 n0 = textureLod(u_noise, qr / 6.4 + vec3(0.11, 0.47, 0.83), max(lodOf(foot, 6.4), 1.7));
  float dS = -9.0, dD = -9.0, fillS = 1.0;
  if (deep < 1.0) {
    float hh = h / grown, T = gTile.x, k = T / 10.24;
    float cov = min(pow(min(gCov, 0.995), 1.24) * mix(1.30, 0.62, smoothstep(0.25, 0.8, big.b)), 0.995) * (0.15 + 0.85 * u_appear);      // (domes and slanting sides cover more than the base does)
    // the share of each level in cloud: most at the base, a few tops reaching the highest
    float t = smoothstep(0.10, 1.0, hh);
    float c = clamp(1.0 - pow(1.0 - cov, mix(1.0, 0.16, t)), 0.0002, 1.0);
    // (pushed about by half a mile's swell, so no outline is as round as the distance field would have it)
    vec2 w = (vec2(n0.g, n0.b) - 0.5) * 0.42;
    float z = (clamp(hh, 0.0, 1.0) * 63.0 + 0.5) / 64.0;
    float v = dot(textureLod(u_les, vec3((q + w) / T, z), clamp(log2(foot * 256.0 / T), 0.0, 8.0)), u_when) * 1.4 - 0.9;
    dS = (v - cutFor(c, clamp(hh, 0.0, 1.0))) * k + (domes(n0.r) * 0.8 * 0.30 + 0.05 * full) * turned - 0.085 * (1.0 - smoothstep(0.0, 0.15, zb));     // (drawn in a little at its foot: no skirts)
    // (a dome over each, and nothing above the highest)
    dS = min(dS, (1.06 - hh) * gThick * 0.75 + 0.05);
    // far off, where one cloud is smaller than the sample, what is left is their mean
    float lost = smoothstep(0.05, 0.18, foot / T);
    if (lost > 0.0) { fillS = mix(1.0, c, lost); dS = mix(dS, 0.25, lost); }
  }
  if (deep > 0.0) {
    // A storm's outline is the model's; on it stand lobes a mile across, with smaller ones on those.
    vec4 A = textureLod(u_noise, vec3(q, p.z - u_rise) / 12.8 + vec3(0.21, 0.63, 0.17), lodOf(foot, 12.8));
    vec4 W = textureLod(u_noise, vec3(ROT_C * q, p.z - 0.7 * u_rise) / 25.6 + vec3(0.43, 0.07, 0.59), max(lodOf(foot, 25.6), 1.4));
    float push = domes(W.r) * 3.2 * 0.70 + domes(A.r) * 1.6 * 0.62 + (A.g - 0.5) * 0.5;
    float side = (gCov * (0.4 + 0.6 * u_appear) - 0.42) * 3.0;
    dD = min(side, (gTop - p.z) * 0.8 + 0.25) + push * smoothstep(-0.05, 0.12, h);
    dD = min(dD, gTop + 0.35 - p.z);
    dD = mix(dD, side * 0.5, smoothstep(0.5, 2.0, foot));
  }
  float d = deep <= 0.0 ? dS : (deep >= 1.0 ? dD : mix(dS, dD, deep));
  gFill = mix(fillS, 1.0, deep);
  // the base: the height where rising air condenses, the same for all of them, so flat and faintly uneven
  if (gLand < 0.5) d = min(d, zb + (big.g - 0.5) * 0.04);
  gUp = clamp(h, 0.0, 1.0);
  if (d < -0.27) { gDist = d < -0.8 ? 0.62 * d + 0.21 : 0.5 * (d + 0.23); return 0.0; }
  // the surface: domes from 200 m down to 10. They stand out of the sides and top; the base stays flat.
  vec3 qn = vec3(ROT_B * q, p.z) + (n0.gbr - 0.5) * 0.16, up1 = vec3(0.0, 0.0, climb + 0.045 * sin(u_turn.y + 11.0 * n0.g + 7.0 * n0.b));
  vec4 n1 = vec4(0.0);
  if (deep < 1.0) n1 = textureLod(u_noise, (qn - up1) / 1.6 + vec3(0.11, 0.47, 0.83), lodOf(foot, 1.6));
  if (deep > 0.0) {
    // (a storm's tower boils up all the time, and what is on it goes along)
    vec4 m1 = textureLod(u_noise, (qn - vec3(0.0, 0.0, u_rise)) / 1.6 + vec3(0.11, 0.47, 0.83), lodOf(foot, 1.6));
    n1 = mix(n1, m1, deep);
    if (deep > 0.5) up1.z = u_rise;
  }
  qn -= up1;
  float amp = mix(1.25, 0.60, ragged) * mix(0.45, 1.0, turned) * (1.0 - 0.35 * deep);
  d += domes(n1.r) * 0.2 * amp + (n1.a - 0.5) * mix(0.02, 0.16, ragged);
  if (fine > 0 && foot < 0.05) {
    vec3 q2 = qn + (n1.gba - 0.5) * 0.07;
    q2.z -= 0.013 * sin(u_turn.z + 9.0 * n1.g + 6.0 * n1.b);
    vec4 n2 = textureLod(u_noise, q2 / 0.4 + vec3(0.71, 0.19, 0.31), lodOf(foot, 0.4));
    d += (domes(n2.r) * 0.05 * amp * 1.3 + (n2.a - 0.5) * mix(0.010, 0.045, ragged)) * (1.0 - smoothstep(0.025, 0.05, foot));
  }
  // (every size of dome adds its own slope, so near the surface the distance can be trusted only a third of the way)
  gDist = d < 0.0 ? 0.30 * d : d;
  // how fast it thickens inward: a hard-edged growing head, or the soft fringe of a dissolving one
  float w = max(mix(0.018, 0.10, ragged) + 0.7 * foot, 1.2 * gStep);
  float x = clamp(d / w, 0.0, 1.0);
  // (a cloud is thin just above its base and thickens upward as more water condenses)
  gDense = mix(0.40, 1.2, smoothstep(0.0, 0.6, zb / 0.9));
  return x * x * (3.0 - 2.0 * x) * gFill;
}

// Sheets: thin layers, whole or broken into cells and rolls. A cell is a lens, thickest in its middle; what is
// left between is a seam of thinner cloud, or a gap.
float sheetAt(vec3 p, float foot, int fine) {
  float h = (p.z - gBase) / gThick;
  vec2 q = p.xy - gDrift.xy;
  // (patches thicken and thin where they are, without going anywhere: the noise is read a little further on)
  vec4 A = textureLod(u_noise, vec3(ROT_C * q / 25.6, 0.13 + 0.03 * h + u_morph.x), lodOf(foot, 25.6));
  vec4 B = textureLod(u_noise, vec3(q / 6.4, 0.61 + 0.06 * h + u_morph.y), max(lodOf(foot, 6.4), 1.5));
  float T = gTile.y, cellKm = T / 30.0;
  float swell = clamp(0.5 + (A.g - 0.5) * 1.35 + (B.g - 0.5) * 0.55, 0.0, 1.0);
  float H = swell, lost = 0.0;
  if (gCell > 0.01) {
    // cells, and in places rolls lying across the wind
    // (turned about the viewer, not about wherever the drift began: a wind that veers a little would throw them for miles)
    vec2 u = (mat2(gDir.x, -gDir.y, gDir.y, gDir.x) * p.xy - vec2(gDrift.z, 0.0) + (vec2(A.g, A.b) - 0.5) * 3.0 * cellKm) / T;
    vec4 S = textureLod(u_sheet, u.yx, clamp(log2(foot * 1024.0 / T), 0.0, 9.0));
    float x = mix(S.r, S.g, smoothstep(0.50, 0.62, A.b * 0.6 + B.b * 0.25 + 0.075));
    // (far off, where a cell is smaller than the sample, what is left is their mean)
    lost = smoothstep(0.35, 1.3, foot / cellKm);
    H = mix(swell, clamp(x * 0.90 + swell * 0.10, 0.0, 1.0), gCell);
  }
  float c = (gCell > 0.5 ? pow(gCov, 1.25) : min(gCov * mix(1.28, 0.92, gCell), 1.0)) * (0.2 + 0.8 * u_appear), thr = 1.0 - c;
  float s = (H - thr) / max(c, 0.30), side = (H - thr) * mix(4.0, cellKm * 0.60, gCell) + 1.5 * smoothstep(0.72, 0.96, c) * (1.0 - gCell);
  if (lost > 0.0) { s = mix(s, 0.45, lost); side = mix(side, 0.3, lost); }
  float lens = mix(smoothstep(0.0, 1.0, s + 0.25), sqrt(clamp(s * 1.7, 0.0, 1.0)), gCell);
  // thin where the layer is thin: seams let light down, the middles of cells are dark from underneath
  float open = mix(0.22, 0.62, gCell);
  // (a cell is no thicker than half its width, however thick the model's layer)
  float thick = mix(gThick, min(gThick, 0.55 * cellKm + 0.04), gCell);
  float zb = gBase + thick * 0.36 * open * (1.0 - lens) + (B.g - 0.5) * min(0.22 * gThick, 0.08) + 0.15 * (gThick - thick);
  float zt = zb + thick * (1.0 - 0.80 * open * (1.0 - lens)) + (B.b - 0.5) * min(0.20 * thick, 0.10);
  if (gLand > 0.0) zb = mix(zb, -9.0, gLand);
  float d = min(min(p.z - zb, zt - p.z), side);
  gUp = clamp(h, 0.0, 1.0);
  gFill = mix(1.0, clamp(c, 0.0, 1.0), lost * gCell);
  if (d < -0.20) { gDist = 0.55 * (d + 0.15); return 0.0; }
  // grain: small heads on the cells, shreds and streaks underneath
  float big = clamp(cellKm / 0.8, 0.25, 1.0), k = mix(0.30, 1.0, gCell) * big;
  vec3 qn = vec3(ROT_B * q, p.z - 0.030 * sin(u_turn.y + 12.0 * B.a)) + (B.gbr - 0.5) * 0.10;
  vec4 n1 = textureLod(u_noise, qn / (big > 0.6 ? 1.6 : 0.4) + vec3(0.31, 0.77, 0.13), lodOf(foot, big > 0.6 ? 1.6 : 0.4));
  d += (domes(n1.r) * 0.2 * 0.34 * gCell + (n1.a - 0.5) * 0.075 + (n1.g - 0.5) * 0.06) * k;
  if (fine > 0 && foot < 0.05 && big > 0.6) {
    vec4 n2 = textureLod(u_noise, (qn + (n1.gba - 0.5) * 0.10) / 0.4 + vec3(0.17, 0.59, 0.93), lodOf(foot, 0.4));
    d += (domes(n2.r) * 0.05 * 0.35 * gCell + (n2.a - 0.5) * 0.028) * (1.0 - smoothstep(0.025, 0.05, foot)) * k;
  }
  gDist = d < 0.0 ? 0.32 * d : d;
  float w = max(mix(clamp(0.45 * gThick, 0.05, 0.28), clamp(0.20 * gThick, 0.03, 0.09), gCell) + 0.8 * foot, 1.2 * gStep);
  gDense = mix(0.55 + 0.9 * swell, 0.60 + 0.8 * lens, gCell);
  float x = clamp(d / w, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x) * gFill;
}

// Cirrus: ice, falling from small sources through wind that slackens below, so every fibre trails back and down.
float cirrusAt(vec3 p, float foot) {
  float h = clamp((p.z - gBase) / gThick, 0.0, 1.0);
  vec2 r = vec2(dot(p.xy, gDir), dot(p.xy, vec2(-gDir.y, gDir.x)));
  r.x -= gDrift.z;
  vec4 A = textureLod(u_noise, vec3(r / 51.2, 0.29 + u_morph.z), lodOf(foot, 51.2)), B = textureLod(u_noise, vec3(r / 12.8, 0.71 + 0.05 * h + u_morph.w), lodOf(foot, 12.8));
  // (the fibres hang: each level's are further behind the higher it is above)
  vec2 u = vec2(r.x + (gTop - p.z) * 2.2, r.y + (gTop - p.z) * 0.35) + (vec2(A.g, A.b) - 0.5) * vec2(6.0, 2.4) + (vec2(B.g, B.b) - 0.5) * vec2(0.9, 0.35);
  float T = 38.4;
  float lod = clamp(log2(foot * 1024.0 / T), 0.0, 9.0);
  vec4 S = textureLod(u_sheet, u / T, lod);
  float hook = textureLod(u_sheet, vec2(u.x, u.y * 1.0) / (T * 0.75) + vec2(0.37, 0.11), lod + 0.4).a;
  float c = clamp(gCov * (0.2 + 0.8 * u_appear), 0.0, 1.0);
  float patch_ = clamp(0.5 + (A.b - 0.5) * 1.7 + (B.g - 0.5) * 0.5, 0.0, 1.0);
  float veil = smoothstep(0.55, 0.98, c);
  // sparse: hooks and separate strands; more: combed sheets; whole: a veil with fibres in it
  float x = mix(mix(hook, S.b, smoothstep(0.12, 0.45, c)), S.b, 0.35);
  x = x * 0.74 + patch_ * 0.26;
  float lost = smoothstep(1.0, 5.0, lod);
  float t = 1.0 - c, hw = max(0.36 * lost, 1e-3), k = 1.0 / 0.52;
  float ua = (x - hw - t) * k, ub = (x + hw - t) * k;
  float strands = (rampInt(ub) - rampInt(ua)) / (ub - ua);
  strands *= mix(0.35 + 0.65 * strands, 1.0, veil);
  float d = mix(strands, 0.42 + 0.45 * patch_ + 0.5 * (S.b - 0.5), veil * 0.85);
  // thin at the top where the crystals form, thickest a third of the way down, then drying out
  float prof = smoothstep(0.0, 0.35, h) * (1.0 - smoothstep(0.62, 1.0, h));
  gFill = 1.0; gUp = h; gDense = 1.0;
  gDist = d * prof > 0.004 ? 0.05 : -0.05;
  return clamp(d, 0.0, 1.0) * prof;
}

// Scud: under a raining deck the wet air condenses into torn shreds that hang and race along beneath it.
float scudAt(vec3 p, float foot) {
  float under = gBase - p.z;
  if (under < 0.02 || under > 0.55 || gHeap > 0.9 || gCir > 0.9 || gCov < 0.5 || gLand > 0.5) return 0.0;
  float wet = smoothstep(0.03, 0.25, gRain) * (1.0 - gHeap) * (1.0 - gCir) * smoothstep(0.5, 0.9, gCov);
  if (wet < 0.02) return 0.0;
  vec3 q = vec3(ROT_C * (p.xy - gDrift.xy * 1.08), p.z - 0.5 * u_rise);
  vec4 A = textureLod(u_noise, vec3(q.xy / 6.4, q.z / 3.2 + 0.2), lodOf(foot, 6.4));
  vec4 n = textureLod(u_noise, vec3(q.xy, q.z * 1.5) / 1.6 + (A.gba - 0.5) * 0.22 + 0.41, lodOf(foot, 1.6));
  float hang = smoothstep(0.55, 0.34, under) * smoothstep(0.02, 0.10, under);
  float x = (A.g - 0.5) * 1.5 + (n.r - 0.55) * 0.9 + (n.a - 0.5) * 0.35 + 0.18 * wet - 0.30 + 0.10 * hang;
  return clamp(x * 4.5, 0.0, 1.0) * hang;
}

// The cloud at p, 0..1 of its kind's full density; foot is the size of what the sample stands for (km). Reads the
// weather that weather() found, which a short way off is still the same.
float cloudAt(vec3 p, float foot, int fine) {
  gDist = -0.6; gFill = 0.0; gUp = 0.0; gDense = 1.0;
  if (gCov < 0.01) return 0.0;
  // nothing above the layer or below it: how far off it is, is how far a ray can go
  float over = p.z - gTop - 0.42, under = gBase - 0.10 - p.z;
  if (over > 0.0) { gDist = -over - 0.02; return 0.0; }
  if (under > 0.0 && gLand < 0.5) {
    float s = scudAt(p, foot);
    gDist = s > 0.0 ? 0.05 : (under < 0.6 && gRain > 0.02 ? -0.04 : -under - 0.02);
    gFill = step(0.001, s); gUp = 0.0; gDense = 0.55;
    return s * 0.8;
  }
  float d = 0.0, dist = -9.0, fill = 0.0, up = 0.0, dn = 0.0, sh = (1.0 - gHeap) * (1.0 - gCir);
  if (gHeap > 0.02) { float x = heapAt(p, foot, fine); d += gHeap * x; dist = max(dist, gDist); fill += gHeap * gFill; up += gHeap * gUp; dn += gHeap * gDense; }
  if (sh > 0.02) { float x = sheetAt(p, foot, fine); d += sh * x; dist = max(dist, gDist); fill += sh * gFill; up += sh * gUp; dn += sh * gDense; }
  if (gCir * (1.0 - gHeap) > 0.02) { float g = gCir * (1.0 - gHeap); float x = cirrusAt(p, foot); d += g * x; dist = max(dist, gDist); fill += g * gFill; up += g * gUp; dn += g * gDense; }
  gDist = dist; gFill = d > 0.0 ? clamp(max(fill, d), 0.0, 1.0) : 0.0; gUp = up; gDense = dn;
  return d;
}

// Extinction (per km) at full density. A model's water is a mean over its cell, cloud and gaps together, far too
// little for any one cumulus: each kind is at least as opaque as it really is.
float sigmaFull() {
  float water = wcDecode(gW2.r);
  float sheet = mix(26.0, 46.0, gCell);
  float s = mix(mix(sheet, 0.55, gCir), 78.0, gHeap);
  return max(130.0 * water * (1.0 - 0.45 * gHeap), s) * gDense * u_ext;
}

// pouches hanging under a storm's anvil
float mammatusAt(vec3 p, float foot) {
  if (u_mammatus < 0.01) return 0.0;
  vec2 an = texture(u_anvil, mirrorUV((p.xy - u_anvilAt) / BOX + 0.5)).rg;
  float s = an.g * u_mammatus;
  if (s < 0.02) return 0.0;
  float below = an.r * ZTOP - p.z;
  if (below < -0.08 || below > 1.5) return 0.0;
  // (each pouch a ball let down from the anvil: the noise's largest domes, about a mile across)
  vec3 q = vec3((p.xy - gDrift.xy) / 12.8, 0.31 + u_rise / 25.6);
  vec4 n = textureLod(u_noise, q, max(lodOf(foot, 12.8), 1.2));
  float ball = clamp((n.r - 0.30) / 0.52, 0.0, 1.0);
  float depth = s * 1.1 * sqrt(ball);
  vec2 e = abs(p.xy) - (BOX_HALF - 1.0);
  return smoothstep(0.0, 0.22, (depth - below) / max(depth, 0.05)) * (1.0 - smoothstep(0.0, 30.0, max(e.x, e.y)));
}

// falling rain and snow: curtains streaked downward, trailing behind the cloud that drops them
vec2 trail(float z) { return gDir * 0.6 * z; }
float curtain(vec3 p, float snow, float foot) {
  float fall = u_fall * mix(1.0, 0.15, snow);
  p.xy -= trail(p.z);
  vec2 q = p.xy - gDrift.xy;
  vec4 a = textureLod(u_noise, vec3(q / 12.8, p.z / 25.6) + vec3(0.13, 0.57, 0.91), lodOf(foot, 12.8));
  vec4 b = textureLod(u_noise, vec3(q / mix(2.4, 4.8, snow), (p.z + fall) / mix(19.2, 6.4, snow)), lodOf(foot, 2.4));
  float edge = exp2(min((a.g - 0.5) * 7.0 + (a.b - 0.5) * 3.0, 0.6));
  return edge * (0.55 + 0.9 * smoothstep(0.25, 0.8, b.g) * (0.6 + 0.8 * b.b));
}
`;

// ------------------------------------------------------------------ light near the viewer
//
// Two boxes of voxels (64 m and 256 m), each height band's part of them drifting with that band's clouds, hold for
// every spot near a cloud, an optical depth t as t / (t + 8):
//   r  all the cloud between it and the light            g  the share of that which is other clouds than its own
//   b  the rest of its own cloud, away from the light    a  how open the sky above it is (0..1)
// (Not its own and the others' apart: where one voxel counts a deck as its own and the next one as another, half way
// between the two would lie in the sun.)
// They are drawn a few slices a frame, over and over, into one copy while the other is in use.
export const LIT_COMMON = /* glsl */ `
uniform vec4 u_litBox[2];          // each box: km across, 1 / that, slices, 1 / all slices
uniform vec4 u_litBand[12];        // box * 6 + band: its middle (drifting frame, km), first slice, slices
uniform vec2 u_litZ[6];            // each band: its lowest height, km covered
`;
export const LIT_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
${COMMON}
${SHAPE}
${LIGHTVOL}
${LIT_COMMON}
uniform float u_n;                 // voxels across
uniform int u_box, u_band;
uniform float u_z, u_dz;           // the slice's height, and how thick it is
uniform vec4 u_sDrift;
uniform vec2 u_sDir, u_sTile, u_sShift;
out vec4 o;
float enc(float t) { return t / (t + 8.0); }
void main() {
  vec4 B = u_litBand[u_box * 6 + u_band];
  float size = u_litBox[u_box].x, vox = size / u_n;
  gDrift = u_sDrift; gDir = u_sDir; gTile = u_sTile;
  vec3 p = vec3((gl_FragCoord.xy / u_n - 0.5) * size + B.xy + gDrift.xy, u_z);
  o = vec4(0.0, 0.0, 0.0, 1.0);
  bool any = weather(p);
  float foot = vox * 0.55;
  float d0 = any ? cloudAt(p, foot, 0) : 0.0;
  // (only what is in a cloud or beside one is ever asked for)
  float cell = max(vox, u_dz);
  if (!any || (gDist < -2.5 * vox - 0.10 && p.z > gBase - 1.6 * u_dz && p.z < gTop + 1.6 * u_dz) || p.z < gBase - 1.6 * u_dz || p.z > gTop + 0.4 + 1.6 * u_dz) {
    // (still say how shaded it is out here: the edge of a cloud reads half way to this)
    vec3 lw; vec4 far = lightVol(vec3(p.xy - u_sShift, p.z), lw);
    float t = mix(lw.x, far.x, u_sunAbove);
    o = vec4(enc(t), t / (t + 0.2), 0.0, (1.4 / (1.0 + 0.16 * far.y) + 4.0 / (1.0 + 0.27 * far.y)) / 5.4);
    return;
  }
  vec3 L = u_light;
  if (L.z < 0.0 && u_sunAbove > 0.5) L.z = 0.0;
  // toward the light: short steps first, the cloud it is in kept apart from the ones beyond
  float own = 0.0, other = 0.0, s0 = 0.0, s1 = vox * 0.8, inside = 1.0;
  // (a voxel just outside a cloud counts as part of it: a sample at the cloud's edge reads half way to it)
  bool out_ = false, been = d0 > 0.02;
  float reach = 1.6 * vox + 1.6 * u_dz / max(abs(L.z), 0.15);
  for (int i = 0; i < 11; i++) {
    float sm = 0.5 * (s0 + s1);
    vec3 q = p + L * sm;
    if (q.z > ZTOP || q.z < -1.0) break;
    float t = 0.0;
    if (weather(q)) {
      float f = max(foot, 0.10 * sm);
      float d = cloudAt(q, f, 0);
      t = (d * sigmaFull() + gRain * mix(1.2, 10.0, gW2.a) * u_ext * 1.4) * (s1 - s0);
      if (d > 0.02) been = true; else if (been ? sm > 2.0 * vox : sm > reach) out_ = true;
    } else if (been || sm > reach) out_ = true;
    if (out_) other += t; else own += t;
    s0 = s1; s1 = s0 * 1.42 + vox * 0.35;
    if (own + other > 90.0) break;
  }
  // what is further off than that, from the sweep through the whole box
  { vec3 lw; vec3 q = p + L * s0; if (q.z < ZTOP) { vec4 far = lightVol(vec3(q.xy - u_sShift, q.z), lw); float t = mix(lw.x, far.x, u_sunAbove); if (out_) other += t; else { own += mix(lw.y, far.z, u_sunAbove); other += mix(lw.z, far.a, u_sunAbove); } } }
  // away from it, through the same cloud
  float back = 0.0;
  s0 = 0.0; s1 = vox * 1.2;
  for (int i = 0; i < 5; i++) {
    float sm = 0.5 * (s0 + s1);
    vec3 q = p - L * sm;
    if (!weather(q)) break;
    float d = cloudAt(q, max(foot, 0.12 * sm), 0);
    if (d < 0.02 && sm > 1.6 * vox + 1.2 * u_dz) break;
    back += d * sigmaFull() * (s1 - s0);
    s0 = s1; s1 = s0 * 1.9 + vox;
  }
  // the sky it can see: up, and to four sides
  float open = 0.0, wsum = 0.0;
  for (int k = 0; k < 5; k++) {
    float a = 1.5708 * float(k) + 0.6;
    vec3 u = k == 4 ? vec3(0.0, 0.0, 1.0) : vec3(cos(a) * 0.80, sin(a) * 0.80, 0.60);
    float t = 0.0, w = k == 4 ? 1.4 : 1.0;
    s0 = 0.0; s1 = vox * 1.1;
    for (int i = 0; i < 4; i++) {
      float sm = 0.5 * (s0 + s1);
      vec3 q = p + u * sm;
      if (weather(q)) t += cloudAt(q, max(foot, 0.25 * sm), 0) * sigmaFull() * (s1 - s0);
      s0 = s1; s1 = s0 * 2.4 + vox;
    }
    if (k == 4) { vec3 lw; vec3 q = p + u * s0; if (q.z < ZTOP) t += lightVol(vec3(q.xy - u_sShift, q.z), lw).y; }
    open += w / (1.0 + 0.16 * t); wsum += w;
  }
  o = vec4(enc(own + other), other / (own + other + 0.2), enc(back), open / wsum);
}`;

// ------------------------------------------------------------------ light through the whole weather box
//
// One slice per draw, from the top down (or, for a light below the horizon, from the ground up). The path of
// light through a slice ends at (xy) and began on the slice's far face at (xy + u_shift); what it had met by
// then comes from the previous slice's result (u_run). So the whole sweep costs one pass over the volume.
//
// A voxel here is the better part of a kilometre: a field of cumulus is inside it, not resolved by it. So
// what is carried is not "the mean cloud" (which would put every cloudlet in its neighbours' shade) but:
//   r  what a beam of light has met: through a voxel that is 40 % cloud, 60 % of it carries on untouched
//   g  the optical depth of cloud overhead, for something that is inside the cloud
//   b  the optical depth of the cloud a sample stands in, back to where the light entered that cloud
//   a  what the beam had met before it entered that cloud (the shade of other clouds on this one)
export const SWEEP_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
${COMMON}
${SHAPE}
uniform sampler2D u_run;
uniform float u_n;
uniform float u_z0, u_dz;
uniform vec2 u_shift;          // km the light path travels sideways across the slice, toward the light
uniform float u_path;          // path length per km of height
uniform float u_up;            // 0 sweeping down from the top, 1 up from the ground
uniform int u_sub;             // samples along the path
uniform float u_first, u_empty;
uniform vec4 u_sDrift;
uniform vec2 u_sDir, u_sTile;
layout(location = 0) out vec4 oRun;
layout(location = 1) out vec4 oVol;
// x: extinction averaged over the voxel, y: the share of the voxel in cloud, z: of rain, snow and mammatus
vec3 mediaAt(vec3 q) {
  bool any = weather(q);
  float mam = mammatusAt(q, 0.75) * 16.0 * u_ext;
  if (!any) return vec3(0.0, 0.0, mam);
  float d = cloudAt(q, 0.62, 0);
  return vec3(d * sigmaFull(), gFill, gRain * mix(1.2, 10.0, gW2.a) * u_ext * 1.4 + mam);
}
// Cloudlets (about LC across) either stand in the beam's way or don't.
const float LC = 0.7;
float beamTau(vec3 m, float s) {
  float f = clamp(m.y, 0.0, 1.0);
  float t = f > 0.01 ? -(s / LC) * log(max(1.0 - f + f * exp(-m.x / f * LC), 1e-6)) : 0.0;
  return t + m.z * s;
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_n;
  vec2 xy = (uv - 0.5) * BOX;
  gDrift = u_sDrift; gDir = u_sDir; gTile = u_sTile;
  float zMid = u_z0 + 0.5 * u_dz;
  float zIn = u_up > 0.5 ? u_z0 : u_z0 + u_dz, zOut = u_up > 0.5 ? u_z0 + u_dz : u_z0;
  float sLen = u_dz * u_path;
  vec3 mC = vec3(0.0);
  float tb = 0.0;
  if (u_empty < 0.5) {
    mC = mediaAt(vec3(xy, zMid));
    if (u_sub <= 1) tb = beamTau(mC, sLen);
    else for (int i = 0; i < 4; i++) {
      if (i >= u_sub) break;
      float s = (float(i) + 0.5) / float(u_sub);
      tb += beamTau(mediaAt(vec3(xy + u_shift * s, mix(zOut, zIn, s))), sLen / float(u_sub));
    }
  }
  float f = clamp(mC.y, 0.0, 1.0);
  float sIn = (f > 0.01 ? mC.x / max(f, 0.08) : 0.0) + mC.z;        // extinction inside the cloud itself
  vec4 r0 = vec4(0.0), rH = vec4(0.0), rV = vec4(0.0);
  if (u_first < 0.5) {
    r0 = texture(u_run, uv + u_shift / BOX);
    rH = texture(u_run, uv + 0.5 * u_shift / BOX);
    rV = texture(u_run, uv);
  }
  float coh = exp(-length(u_shift) / LC);
  float keep = mix(f, 1.0, coh) * step(0.01, f);
  float k0 = keep * sat(r0.b * 4.0), kH = keep * sat(rH.b * 4.0);
  oRun = vec4(r0.r + tb, rV.g + sIn * u_dz, r0.b * keep + sIn * sLen, mix(r0.r, r0.a, k0));
  oVol = vec4(rH.r + 0.5 * tb, rV.g + 0.5 * sIn * u_dz, rH.b * keep + 0.5 * sIn * sLen, mix(rH.r, rH.a, kH));
}`;

// ------------------------------------------------------------------ cloud shadows on the ground near the point
// the sun's-eye view at the size of single clouds, as the optical depth between each spot of ground and the sun
export const SHADE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${SHAPE}
uniform vec2 u_size;
uniform float u_span;
uniform vec4 u_bDrift[6];
uniform vec4 u_bDir[6];
uniform vec2 u_bands[6];
uniform int u_nbands;
uniform sampler2D u_ctot;          // g: the whole column's, from the sweep
out vec4 o;
void main() {
  vec2 xy = (gl_FragCoord.xy / u_size - 0.5) * u_span;
  vec3 L = u_light;
  float lz = max(L.z, 0.07);
  vec3 p = vec3(xy, demH(xy, u_span / u_size.x) - u_zOff);
  float foot = u_span / u_size.x * 0.6;
  float tau = 0.0;
  for (int b = 0; b < 6; b++) {
    if (b >= u_nbands || tau > 12.0) break;
    float z0 = max(u_bands[b].x, p.z), z1 = u_bands[b].y;
    if (z1 <= z0) continue;
    gDrift = u_bDrift[b]; gDir = u_bDir[b].xy; gTile = u_bDir[b].zw;
    int n = int(clamp(ceil((z1 - z0) / 0.14), 3.0, 26.0));
    float dz = (z1 - z0) / float(n);
    for (int i = 0; i < 26; i++) {
      if (i >= n || tau > 12.0) break;
      float z = z0 + dz * (float(i) + 0.5);
      vec3 q = vec3(p.xy + L.xy / lz * (z - p.z), z);
      if (abs(q.x) > BOX_HALF + 200.0 || abs(q.y) > BOX_HALF + 200.0) break;
      if (!weather(q)) continue;
      float d = cloudAt(q, foot, 0);
      tau += (d * sigmaFull() + gRain * mix(1.2, 10.0, gW2.a) * u_ext * 1.4) * dz / lz;
    }
  }
  // (no sunbeam is left after twelve, but how grey the day is depends on all of it)
  if (tau > 9.0) tau = mix(tau, clamp(texture(u_ctot, mirrorUV(xy / BOX + 0.5)).g, tau, 80.0), smoothstep(9.0, 12.0, tau));
  o = vec4(tau, 0.0, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ the march
export const MARCH_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${SHAPE}
${LIGHTVOL}
${LIT_COMMON}
${BLUE}
uniform vec2 u_rayRes;             // rays across and up
uniform vec2 u_jit;                // where in its cell each ray goes through, 0..1
uniform float u_step;              // which of the sequence of pictures this is
uniform highp sampler3D u_lit;
uniform highp sampler3D u_occ;     // the most weather anywhere in each cell of 4 voxels a side, and (its level 2) of 16
uniform vec4 u_occR;               // half a cell of each: across and up (km)
uniform float u_pixAngle;          // radians to a pixel of the finished picture
uniform sampler2D u_sceneDepth;
uniform vec2 u_bands[6];
uniform vec4 u_bDrift[6];
uniform vec4 u_bDir[6];
uniform vec2 u_lShift[6];          // how far each band has drifted since the sweep through the whole box (km)
uniform int u_nbands;
uniform int u_maxSteps;
uniform float u_stride;            // the length of a fine step against the usual (shorter for a picture drawn at leisure)
uniform int u_taps;                // short steps toward the light at a lit sample
uniform float u_fill;              // how much open sky there is around (0 under an overcast)
uniform float u_far;
uniform float u_zLow;              // the lowest ground, in the weather's heights
uniform vec3 u_cityCol;            // light from below at night
uniform vec4 u_flash[3];           // lightning: xyz (km, the scene's heights), w intensity ...
uniform float u_flashLen[3];       // ... and how far it reaches straight down
uniform float u_groundAlb;
layout(location = 0) out vec4 o;   // light, and the share of what is behind that shows
layout(location = 1) out vec4 oEx; // how far off (times the share that is cloud), ice in the sun, rain in the sun, lightning

float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5)); }
// droplets: a sharp forward lobe (the glare round the sun through thin cloud), a broad one, a little back
float phaseWater(float c) { return 0.42 * min(hg(c, 0.90), 6.0) + 0.46 * hg(c, 0.55) + 0.12 * hg(c, -0.25); }
float phaseIce(float c) { return 0.55 * hg(c, 0.75) + 0.35 * hg(c, 0.35) + 0.10 * hg(c, -0.2); }
const float GAM = 0.11;            // 0.75 (1 - g): how fast diffuse light is turned back by cloud
float dec(float x) { return 8.0 * x / max(1.0 - x, 0.012); }

// The light at p: x own cloud toward the light, y other clouds beyond it, z own cloud away from the light, w how
// open the sky is. From the finest box that holds p, each fading into the next.
int gBand = 0;
float gVox = 0.0;                  // ... and how far apart that box's voxels are (km)
vec4 litBox(int b, vec3 p, out float w) {
  vec4 B = u_litBand[b * 6 + gBand], S = u_litBox[b];
  vec2 u = (p.xy - gDrift.xy - B.xy) * S.y;
  float e = max(abs(u.x), abs(u.y));
  // (the outer one gives way slowly and all round, or it shows as a square from high up)
  w = b == 0 ? 1.0 - smoothstep(0.40, 0.485, e) : (1.0 - smoothstep(0.22, 0.48, length(u))) * step(e, 0.485);
  if (w <= 0.0) return vec4(0.0);
  float k = clamp((p.z - u_litZ[gBand].x) / u_litZ[gBand].y * B.w, 0.5, B.w - 0.5) + B.z;
  vec4 v = texture(u_lit, vec3(u + 0.5, k * S.w));
  float t = dec(v.r);
  return vec4(t * (1.0 - v.g), t * v.g, dec(v.b), v.a);
}
vec4 lightAt(vec3 p, vec2 shift, out vec3 raw) {
  float w0, w1;
  vec4 a = litBox(0, p, w0);
  // (from high up the box round the viewer is finer than anything one sees there, and would only show as a square)
  if (u_litBox[0].x < 10.0) w0 *= 1.0 - smoothstep(0.6, 1.1, gStep * 112.0 / u_litBox[0].x);
  vec4 v = a * w0;
  gVox = u_litBox[0].x / 112.0;
  if (w0 < 1.0) {
    vec4 b = litBox(1, p, w1);
    gVox = mix(mix(0.8, u_litBox[1].x / 112.0, w1), gVox, w0);
    vec4 f = vec4(0.0);
    if (w1 < 1.0) {
      vec3 lw; vec4 L = lightVol(vec3(p.xy - shift, p.z), lw);
      float col = columnTau(p.xy - shift), up = min(L.y, col);
      vec3 q = mix(lw, vec3(L.x, L.z, L.a), u_sunAbove);
      f = vec4(q.y, q.z, max(col - up, 0.0), 1.0 / (1.0 + 0.16 * up));
    }
    v += (1.0 - w0) * mix(f, b, w1);
  }
  raw = vec3(v.x + v.y);
  return v;
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 uv = (cell + u_jit) / u_rayRes;
  vec3 rd = rayDir(uv * 2.0 - 1.0);
  vec3 ro = toBox(u_camPos);                         // (marched in the weather's own heights)
  float tScene = texture(u_sceneDepth, uv).r;
  // A ray that meets the ground just under the skyline goes on behind it, if nothing hangs in front: the picture
  // of the clouds is then whole along the skyline, and whatever stands there (a ridge, a tree's twigs) is cut
  // out of it at full size.
  bool past = false;
  if (tScene < u_far * 0.98) {
    vec2 px = 1.6 / u_rayRes;
    float m = max(max(texture(u_sceneDepth, uv + vec2(0.0, px.y)).r, texture(u_sceneDepth, uv + vec2(0.0, 2.6 * px.y)).r),
                  max(texture(u_sceneDepth, uv + vec2(px.x, 0.4 * px.y)).r, texture(u_sceneDepth, uv + vec2(-px.x, 0.4 * px.y)).r));
    past = m > max(tScene * 1.25, tScene + 0.3);
    if (past) past = m > 0.0;
  }
  float tFar = past ? u_far : min(tScene, u_far);
  float tNear = 0.0;
  if (u_cut.w > 0.5) {
    float den = dot(rd.xy, u_cut.xy), num = u_cut.z - dot(ro.xy, u_cut.xy);
    if (abs(den) > 1e-5) {
      float tc = num / den;
      if (den > 0.0) tNear = max(tNear, tc - 3.0 / den); else tFar = min(tFar, tc);
      float ts = (u_slab.x - dot(ro.xy, u_cut.xy)) / den;
      if (den > 0.0) tFar = min(tFar, ts);
    } else if (num > 0.0) tFar = -1.0;
  }
  float M = BOX_HALF + 200.0;
  vec3 inv = 1.0 / (rd + vec3(1e-7));
  vec3 a0 = (vec3(-M, -M, min(u_zLow, 0.0)) - ro) * inv, a1 = (vec3(M, M, ZTOP) - ro) * inv;
  vec3 tmin = min(a0, a1), tmax = max(a0, a1);
  tNear = max(tNear, max(max(tmin.x, tmin.y), tmin.z));
  tFar = min(tFar, min(min(tmax.x, tmax.y), tmax.z));

  vec3 Lsum = vec3(0.0);
  float T = 1.0, dAcc = 0.0, wAcc = 0.0, halo = 0.0, bow = 0.0, Fsum = 0.0;
  float cosT = dot(rd, u_light);
  float phW = phaseWater(cosT), phI = phaseIce(cosT);
  float ph2 = 0.55 * hg(cosT, 0.62) + 0.45 * hg(cosT, 0.15);     // scattered a few times: the glow broadens ...
  float ph3 = 0.75 / (4.0 * PI) + 0.25 * hg(cosT, 0.25);         // ... and evens out
  // (one number per ray, evenly spread among neighbours and from one picture to the next)
  float jit = fract(texelFetch(u_blue, ivec2(mod(cell, 64.0)), 0).r + u_step * 0.61803399);
  vec4 fls[3];
  for (int k = 0; k < 3; k++) fls[k] = vec4(toBox(u_flash[k].xyz), u_flash[k].w);
  bool anyFlash = u_flash[0].w + u_flash[1].w + u_flash[2].w > 0.001;
  float gTopZ = u_demRange.y * u_demInfo.z - u_zOff + 1.5;
  vec3 dome = skyDome(), rim = skyRim();
  // (a cloud gathers its skylight from all round, horizon and lit neighbours too: paler than the blue overhead)
  dome = mix(dome, vec3(dot(dome, vec3(0.2126, 0.7152, 0.0722))), 0.38);
  float mu0 = max(u_light.z, 0.0);
  vec3 ground0 = u_groundAlb * (lightColor(0.0) * mu0 / PI + dome);
  int budget = u_maxSteps;
  float t0m = max(tNear, 0.0);
  float bA[6], bC[6], rest = 0.0;
  for (int b = 0; b < 6; b++) {
    bA[b] = 0.0; bC[b] = -1.0;
    if (b >= u_nbands || tFar <= tNear) continue;
    vec2 band = u_bands[b];
    float a, c;
    if (abs(rd.z) < 1e-5) { if (ro.z < band.x || ro.z > band.y) continue; a = tNear; c = tFar; }
    else { float ta = (band.x - ro.z) / rd.z, tb = (band.y - ro.z) / rd.z; a = max(tNear, min(ta, tb)); c = min(tFar, max(ta, tb)); }
    if (c <= a) continue;
    bA[b] = a; bC[b] = c; rest += c - a;
  }
  bool stop = false;
  if (tFar > tNear) for (int bi = 0; bi < 6; bi++) {
    if (bi >= u_nbands || budget <= 0 || T < 0.006 || stop) break;
    int b = rd.z < 0.0 ? u_nbands - 1 - bi : bi;       // (the nearest band first)
    float a = bA[b], c = bC[b];
    if (c <= a) continue;
    rest -= c - a;
    gBand = b; gDrift = u_bDrift[b]; gDir = u_bDir[b].xy; gTile = u_bDir[b].zw;
    float t = a, lo = -1.0, hi = -1.0;          // the last place known to be clear, and a cloud's face being searched for beyond it
    int look = 0;
    // the first stride is a random part of a whole one, so that no two rays step in time
    float skip = jit;
    for (int i = 0; i < 220; i++) {
      if (budget <= 0 || T < 0.006 || t >= c) break;
      if (past && t > tScene) { if (T < 0.995) { stop = true; break; } }
      budget--;
      float from = t - t0m;
      float foot = max(t * u_pixAngle, 0.002);
      // a fine step: a few metres beside you, a hundredth of the distance further off
      float fineStep = max(0.0085 + 0.0062 * from, 1.1 * foot) * u_stride;
      gStep = fineStep * 0.75;
      vec3 p = ro + rd * t;
      bool any = weather(p);
      float cutF = 1.0;
      if (any && u_cut.w > 0.5) {
        // side view: the slab's faces wander by a kilometre or two, except close to the ground, which is cut straight
        float wander = textureLod(u_noise, vec3(p.xy / 38.4, 0.5), 2.0).g - 0.5;
        if (p.z < gTopZ) wander *= smoothstep(0.08, 1.3, p.z - (demH(p.xy) - u_zOff));
        float pd = planeDist(p.xy) + wander * 5.0;
        cutF = smoothstep(-0.3, 0.3, pd - u_cut.z) * (1.0 - smoothstep(u_slab.x - min(u_slab.y, 1.5), u_slab.x, pd));
        if (cutF < 0.01) any = false;
      }
      float dm = u_mammatus > 0.01 ? mammatusAt(p, foot) * cutF : 0.0;
      if (!any && dm <= 0.0) {
        // nothing here: nor, by the coarse maps, for half a cell around. Stride across that.
        vec3 uvw = vec3(mirrorUV(p.xy / BOX + 0.5), p.z / ZTOP);
        float safe = 0.0;
        if (textureLod(u_occ, uvw, 2.0).r < 0.0079) safe = min(u_occR.z / max(length(rd.xy), 1e-3), u_occR.w / max(abs(rd.z), 1e-3));
        else if (textureLod(u_occ, uvw, 0.0).r < 0.0079) safe = min(u_occR.x / max(length(rd.xy), 1e-3), u_occR.y / max(abs(rd.z), 1e-3));
        t += max(safe, max(3.0 * fineStep, 0.05)) * (skip < 1.0 ? 0.3 + 0.7 * skip : 1.0);
        skip = 1.0; lo = -1.0; look = 0;
        continue;
      }
      float d = any ? cloudAt(p, foot, 1) * cutF : 0.0;
      float sg = sigmaFull(), sCloud = d * sg, dist = gDist, fill = clamp(gFill, 0.0, 1.0), up = gUp, ice = any ? gW2.g : 1.0;
      float heap = gHeap * step(0.01, gCov);
      float sr = 0.0, ss = 0.0;
      if (any && gRain > 1e-4) {
        float sn = gW2.a, pe = gRain * cutF;
        if (sn < 0.92) sr = pe * (1.0 - sn) * 0.9 * curtain(p, 0.0, foot);
        if (sn > 0.08) ss = pe * sn * 9.0 * curtain(p, 1.0, foot);
        // (heavy snow hides everything past a few hundred metres; held to about a kilometre, so there is a place to see)
        float held = 1.0 / (1.0 + (sr + ss) * 2.5 / 3.6);
        sr *= held; ss *= held;
      }
      float sMam = dm * 16.0 * u_ext, sc = sCloud + sMam;
      float se = sc + (sr + ss) * u_ext * 2.5;
      if (dm > 0.0) dist = max(dist, 0.1);
      // ---- Come upon cloud at the end of a stride: where in it the cloud began is not known, and how deep the
      // sample stands decides how it is lit. So first halve the way back to the last clear place, twice.
      bool in_ = se > 1e-3;
      if (in_ && look < 2 && lo >= 0.0 && T > 0.97 && t - lo > 0.3 * fineStep) { hi = t; t = 0.5 * (lo + t); look++; continue; }
      if (!in_) {
        lo = t;
        if (hi > 0.0) { if (look < 2) { t = 0.5 * (t + hi); look++; } else { t = hi; hi = -1.0; look = 3; } continue; }
        look = 0;
      } else hi = -1.0;
      // ---- How far to the next sample. Outside, as far as the nearest cloud can be; at its skin and inside, short
      // steps that no more than half fade what is behind, longer as less and less of it still shows.
      float dt;
      bool wet = sr + ss > 1e-4;
      if (dist < 0.0) {
        dt = any ? max(-dist, fineStep * 0.6) : 3.0 * fineStep;
        if (gCov > 0.01) dt = min(dt, max(0.20 * gThick / max(abs(rd.z), 0.10), fineStep));
        if (wet) dt = min(dt, max(6.0 * fineStep, 0.12));
      } else {
        dt = clamp(0.75 / max(se, 0.1), 0.35 * fineStep, 1.2 * fineStep) + 1.8 * fineStep * (1.0 - T);
        dt = min(dt, max(0.22 * gThick / max(abs(rd.z), 0.12), fineStep * 0.5));
      }
      // (a ray that is running out of steps lengthens its stride: what lies at the far end is softer, but there)
      float starve = (1.0 - smoothstep(0.25, 0.6, float(budget) / float(u_maxSteps))) * (rest + c - t) / float(budget + 1);
      dt = min(max(dt, starve), c - t + 1e-4);
      if (skip < 1.0) { dt *= 0.25 + 0.75 * skip; skip = 1.0; }
      if (!in_) { t += dt; continue; }

      // ---- light
      float own = 0.0, near = 0.0, out_ = 0.0;
      // the cloud right beside the sample toward the light, at its real shape: this is what gives a cloud its
      // relief, each head lit on one side and dark on the other
      if (sc > 1.0 && foot < 0.35 && u_taps > 0) {
        float s0 = 0.0, s1 = max(0.018, 1.5 * foot);
        vec3 lp = p;
        for (int k = 0; k < 4; k++) {
          if (k >= u_taps) break;
          float sm = 0.5 * (s0 + s1);
          float nd = cloudAt(p + u_light * sm, max(foot, 0.12 * sm), k == 0 ? 1 : 0);
          near += nd * sigmaFull() * (s1 - s0);
          out_ = 1.0 - smoothstep(-0.30, 0.04, gDist);        // (by how far: a bare in or out would come out as speckle)
          s0 = s1; s1 *= 2.6;
        }
        own = s0;
      }
      vec3 raw;
      vec4 lt = lightAt(p + u_light * own, u_lShift[b], raw);
      // (once those steps have come out into the open, what a coarse voxel there still says of the cloud is the cloud
      // behind: far off, every small one would stand in its own shade)
      lt.x *= 1.0 - 0.92 * out_ * smoothstep(0.35, 1.1, gVox / max(own, 1e-3));
      vec4 lh = own > 0.0 ? lightAt(p, u_lShift[b], raw) : lt;
      float tauS = lt.x + near, tauB = lh.z, other = lt.y, open = lh.w;
      // (a small heap fills only a part of such a voxel, and would pass for a wisp: under its top it goes down to its base)
      tauB = max(tauB, heap * smoothstep(0.10, 0.30, gVox) * 0.6 * sg * max(p.z - gBase, 0.0) / max(mu0, 0.4));
      vec3 Fs = lightColor(p.z + u_elev);
      float ph1 = mix(phW, phI, ice);
      float whole = tauS + tauB;
      float thick = 1.0 - exp(-0.45 * whole);
      float shade = 1.0 / (1.0 + GAM * other), pass = exp(-min(other, 60.0));
      // Once: straight from the sun. A few times: a softer glow that reaches further in. Many times: diffusing
      // through the cloud from its lit side to its dark one, as light does through milk.
      // (The numbers are fitted to path tracing through model cumulus, tools/clouds/mc.c: a sunlit flank sends back
      // 0.2 of the sun's irradiance, five optical depths in it is under half that, a shaded flank or a base a
      // tenth to a fifth; and whatever light a spot does not get from the sky it gets from the ground.)
      float once = exp(-tauS) * pass;
      float few = (0.62 * exp(-0.30 * tauS) + 0.38 * exp(-0.085 * tauS)) * shade;
      float slant = mix(mix(0.45, 0.80, heap), 1.0, mu0);
      float many = (1.0 + GAM * tauB) / (1.0 + GAM * (whole + other));
      many *= mix(1.0, 0.30 + 0.70 * exp(-0.20 * tauS), heap);
      vec3 sun = Fs * (ph1 * once + thick * (0.55 * ph2 * few + slant * 0.225 * many * (0.92 + 1.6 * ph3)));
      float sky = clamp(open, 0.0, 1.0);
      vec3 under = ground0 * mix(1.0 / (1.0 + 0.8 * GAM * whole), 0.85, u_fill) / (1.0 + GAM * other);      // (nor is the ground bright under a deck)
      vec3 amb = mix(under, mix(dome, rim, 0.30), sky);
      // (thin cloud also lets through what is behind it: only the share it turns aside is its own)
      // (city light reaches the lowest part of a cloud and no further)
      amb += u_cityCol * exp(-up * 3.0) * (0.55 + 0.45 * open);
      float albedo = sc * 0.999 + (sr * 0.94 + ss * 0.97) * u_ext * 2.5;
      vec3 S = albedo * (sun + amb);
      float Tc = fill > 0.996 ? exp(-sCloud * dt) : (fill > 0.004 ? 1.0 - fill + fill * exp(-sCloud / fill * dt) : 1.0);
      float Tr = Tc * exp(-(se - sCloud) * dt);
      Lsum += T * (1.0 - Tr) * S / se;
      if (anyFlash) {
        float fl = 0.0;
        for (int k = 0; k < 3; k++) {
          if (fls[k].w < 0.001) continue;
          float fd = length(p - vec3(fls[k].xy, clamp(p.z, fls[k].z - u_flashLen[k], fls[k].z)));
          fl += fls[k].w * (1.0 / (1.0 + fd * fd * 1.6) + 0.06 * exp(-fd * 0.3));
        }
        Fsum += T * (1.0 - Tr) * albedo / se * fl;
      }
      float sunT = once;
      halo += T * sCloud * dt * smoothstep(0.55, 0.95, ice) * sunT;
      bow += T * sr * u_ext * 2.5 * dt * sunT;
      float w = T * (1.0 - Tr);
      dAcc += t * w; wAcc += w;
      T *= Tr;
      t += dt;
    }
  }
  float dc = wAcc > 1e-5 ? dAcc / wAcc : min(tScene, u_far);
  T = clamp((T - 0.006) / 0.994, 0.0, 1.0);
  o = vec4(Lsum, T);
  oEx = vec4(dc * (1.0 - T), halo, bow, Fsum * 0.012);
}`;

// ------------------------------------------------------------------ gathering the pictures into one
//
// Each frame's rays go through a different spot of every pixel's neighbourhood. Here they are laid into a larger
// picture that is carried from frame to frame: found where it was a frame ago (the camera has turned or moved,
// the cloud has drifted), held within what the new rays say is possible there, and refined by them. A picture
// that has just come into view starts as those rays alone, smoothly drawn out: soft for a moment, never speckled.
export const GATHER_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_cur, u_curEx, u_hist, u_histEx, u_sceneDepth;
uniform mat4 u_invVP, u_prevVP;
uniform vec3 u_camPos, u_prevPos;
uniform vec2 u_res, u_rayRes, u_jit;
uniform float u_alpha;             // how much a ray right on a pixel counts against what is there
uniform float u_floor;             // ... and the least any ray counts
uniform float u_box;               // how far history may stray from the rays round it, in their spread
uniform float u_reset, u_unit, u_far, u_zOff;
uniform vec2 u_bands[6];
uniform vec3 u_bVel[6];            // km each band moved since the last frame
uniform int u_nbands;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
// (compared after rolling off the brightest parts, so one glint can't outvote its neighbours)
vec4 enc(vec4 c) { float l = max(c.r, max(c.g, c.b)); return vec4(c.rgb / (1.0 + l * u_unit), c.a); }
vec4 dec(vec4 c) { float l = max(c.r, max(c.g, c.b)); return vec4(c.rgb / max(1.0 - l * u_unit, 0.02), c.a); }
vec4 cubic(sampler2D s, vec2 uv, vec2 res, out vec4 lo, out vec4 hi) {
  vec2 f = uv * res - 0.5, i = floor(f), t = f - i;
  vec2 w0 = t * (-0.5 + t * (1.0 - 0.5 * t)), w1 = 1.0 + t * t * (-2.5 + 1.5 * t), w2 = t * (0.5 + t * (2.0 - 1.5 * t)), w3 = t * t * (-0.5 + 0.5 * t);
  vec2 w12 = w1 + w2, p0 = (i - 0.5) / res, p3 = (i + 2.5) / res, p12 = (i + 0.5 + w2 / w12) / res;
  vec4 c = texture(s, p12), a = texture(s, vec2(p12.x, p0.y)), b = texture(s, vec2(p0.x, p12.y)), d = texture(s, vec2(p3.x, p12.y)), e = texture(s, vec2(p12.x, p3.y));
  float wc = w12.x * w12.y, wa = w12.x * w0.y, wb = w0.x * w12.y, wd = w3.x * w12.y, we = w12.x * w3.y;
  lo = min(min(min(a, b), min(d, e)), c); hi = max(max(max(a, b), max(d, e)), c);
  return (c * wc + a * wa + b * wb + d * wd + e * we) / (wc + wa + wb + wd + we);
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec2 f = uv * u_rayRes - u_jit;                  // in cells: ray k goes through k + u_jit
  ivec2 i0 = ivec2(floor(f + 0.5)), lim = ivec2(u_rayRes) - 1;
  vec4 sum = vec4(0.0), sumEx = vec4(0.0), m1 = vec4(0.0), m2 = vec4(0.0), own = vec4(0.0);
  float mine = 0.0, ws = 0.0, n = 0.0, best = 0.0, dlo = 1e9, dhi = 0.0;
  float scale = u_res.x / u_rayRes.x;              // pixels of this picture to a ray's cell
  // (along the skyline a ray that ended on the land, in rain or fog, says nothing of the sky just above it, nor the
  // other way round: and a pixel the land covers only in part shows the sky's)
  vec2 e = 1.3 / u_res;
  bool sky = max(max(texture(u_sceneDepth, uv).r, max(texture(u_sceneDepth, uv + vec2(e.x, 0.0)).r, texture(u_sceneDepth, uv - vec2(e.x, 0.0)).r)),
                 max(texture(u_sceneDepth, uv + vec2(0.0, e.y)).r, texture(u_sceneDepth, uv - vec2(0.0, e.y)).r)) > u_far * 0.98;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 k = i0 + ivec2(x, y);
    vec2 d = vec2(k) - f;
    k = clamp(k, ivec2(0), lim);
    vec4 c = enc(texelFetch(u_cur, k, 0)), e = texelFetch(u_curEx, k, 0);
    float like = (texture(u_sceneDepth, (vec2(k) + u_jit) / u_rayRes).r > u_far * 0.98) == sky ? 1.0 : 0.02;
    float w = exp(-2.1 * dot(d, d)) * like;
    sum += c * w; sumEx += e * w; ws += w;
    float mw = exp(-0.6 * dot(d, d)) * like;
    m1 += c * mw; m2 += c * c * mw; n += mw;
    if (c.a < 0.98 && like > 0.5) { float away = e.r / (1.0 - c.a); dlo = min(dlo, away); dhi = max(dhi, away); }
    vec2 q = d * scale;
    best = max(best, exp(-1.6 * dot(q, q)));
    float ow = exp(-1.1 * dot(q, q)) * like;
    own += c * ow; mine += ow;
  }
  vec4 cur = sum / ws, ex = sumEx / ws;
  m1 /= n;
  vec4 sd = sqrt(max(m2 / n - m1 * m1, vec4(0.0)));
  // where this was a frame ago
  vec4 A = u_invVP * vec4(uv * 2.0 - 1.0, 1.0, 1.0), N = u_invVP * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize(A.xyz / A.w - N.xyz / N.w);
  float cloud = 1.0 - cur.a, dist = cloud > 0.002 ? ex.r / cloud : u_far;
  vec3 p = u_camPos + rd * dist;
  if (cloud > 0.002) {
    float z = p.z - u_zOff, bd = 1e9; int bi = 0;
    for (int k = 0; k < 6; k++) {
      if (k >= u_nbands) break;
      float g = max(max(u_bands[k].x - z, z - u_bands[k].y), 0.0);
      if (g < bd) { bd = g; bi = k; }
    }
    p -= u_bVel[bi];
  }
  vec4 q = u_prevVP * vec4(p, 1.0);
  vec2 was = q.xy / q.w * 0.5 + 0.5;
  bool gone = u_reset > 0.5 || q.w <= 0.0 || any(lessThan(was, vec2(0.0))) || any(greaterThan(was, vec2(1.0)));
  if (gone) { o = dec(cur); oEx = vec4(ex.rgb, 0.0); return; }
  vec4 lo, hi, lo2, hi2;
  vec4 h = cubic(u_hist, was, u_res, lo, hi);
  h = enc(max(clamp(h, lo, hi), vec4(0.0)));
  vec4 hx = texture(u_histEx, was);
  // An eye that has come a good part of the way to what it sees, or that is carried off by a film, has a new view of all
  // of it: then the new rays count for every pixel alike, and alone where the picture so far had cloud and they have
  // none. Else the pixels they hit would run ahead of the others, as a pattern of dots, and clouds that have passed
  // would leave a trace.
  float went = length(u_camPos - u_prevPos), even = max(smoothstep(0.01, 0.12, went / max(dist, 0.05)), smoothstep(0.008, 0.05, went));
  vec4 r = sd * mix(u_box, 0.7, even) + 0.0015;
  vec4 hc = clamp(h, m1 - r, m1 + r);
  // (how far off that cloud was had been measured from where the eye was then: rising or falling through the sky it is
  // another distance now, and one that the new rays agree with. Too long a one would put the cloud behind the land.)
  float away = max(hx.r / max(1.0 - h.a, 0.002) + dist - length(p - u_prevPos), 0.0);
  hx.r = (1.0 - hc.a) * (dhi > 0.0 ? clamp(away, dlo, dhi) : away);
  // (history that had to be pulled in a long way is not of this cloud: believe the new rays sooner)
  float off = max(max(abs(h.r - hc.r), abs(h.g - hc.g)), max(abs(h.b - hc.b), abs(h.a - hc.a))) / 0.10;
  // (a pixel with a ray of its own goes by that, not by a blur of its neighbors': else turning the head would soften the clouds)
  vec4 seen = mix(cur, own / max(mine, 1e-4), smoothstep(0.02, 0.2, mine) * (1.0 - even));
  float al = clamp(u_alpha * (u_floor + (1.0 - u_floor) * best) + 0.25 * min(off, 1.0), 0.0, 1.0);
  al = mix(al, mix(max(al, 0.45), 1.0, smoothstep(0.04, 0.16, max(abs(hc.a - cur.a), 0.5 * abs(h.a - cur.a)))), even);
  o = dec(mix(hc, seen, al));
  oEx = mix(hx, ex, al);
}`;

// one moment drawn out in full: the same rays summed, each into the pixels it lands on ...
export const SUM_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_cur, u_curEx, u_sceneDepth;
uniform vec2 u_res, u_rayRes, u_jit;
uniform float u_far;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
void main() {
  vec2 f = gl_FragCoord.xy / u_res * u_rayRes - u_jit, s = u_res / u_rayRes;
  ivec2 i0 = ivec2(floor(f + 0.5)), lim = ivec2(u_rayRes) - 1;
  vec2 uv = gl_FragCoord.xy / u_res, e = 1.3 / u_res;
  bool sky = max(max(texture(u_sceneDepth, uv).r, max(texture(u_sceneDepth, uv + vec2(e.x, 0.0)).r, texture(u_sceneDepth, uv - vec2(e.x, 0.0)).r)),
                 max(texture(u_sceneDepth, uv + vec2(0.0, e.y)).r, texture(u_sceneDepth, uv - vec2(0.0, e.y)).r)) > u_far * 0.98;
  o = vec4(0.0); oEx = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 k = i0 + ivec2(x, y);
    vec2 d = (vec2(k) - f) * s;
    float w = exp(-1.35 * dot(d, d)) + 1e-5 * exp(-dot(d, d) * 0.2);
    if ((texture(u_sceneDepth, (vec2(k) + u_jit) / u_rayRes).r > u_far * 0.98) != sky) w *= 0.01;
    k = clamp(k, ivec2(0), lim);
    o += texelFetch(u_cur, k, 0) * w;
    oEx += vec4(texelFetch(u_curEx, k, 0).rgb, 1.0) * w;
  }
}`;
// ... and shared out
export const SHARE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_sum, u_sumEx;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 e = texelFetch(u_sumEx, p, 0);
  float w = max(e.a, 1e-7);
  o = texelFetch(u_sum, p, 0) / w;
  oEx = vec4(e.rgb / w, 0.0);
}`;

// ------------------------------------------------------------------ at rest: finished pictures, carried along
//
// With the eye still the clouds are drawn as whole pictures of single moments, one after another (rest.js), and what
// shows is the two on either side of now, each carried along the wind to this instant. First, for each: how far
// what is seen at a spot moves in a second (shares of the picture across and up, times 64), times how much cloud
// there is. Its smaller levels speak for the clear air beside a cloud, which the cloud's edge is about to cross.
export const MOTION_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_pic, u_ex;
uniform mat4 u_invVP, u_vp;
uniform vec3 u_camPos;
uniform vec2 u_res;                // of this map: half the picture's
uniform float u_zOff;
uniform vec2 u_bands[6];
uniform vec3 u_bVel[6];            // km a second each band moves
uniform int u_nbands;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_res, px = 0.5 / u_res;
  // (where two clouds overlap the nearer one speaks: its edge is the one that is seen to move)
  float cover = 0.0, ws = 0.0, ds = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 q = uv + vec2(float(k & 1) - 0.5, float(k >> 1) - 0.5) * px;
    float w = 1.0 - texture(u_pic, q).a;
    if (w < 0.004) continue;
    float d = max(texture(u_ex, q).r / w, 0.02), g = w / (d * d);
    cover += w; ws += g; ds += g * d;
  }
  o = vec4(0.0);
  if (ws <= 0.0) return;
  vec4 A = u_invVP * vec4(uv * 2.0 - 1.0, 1.0, 1.0), N = u_invVP * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
  vec3 p = u_camPos + normalize(A.xyz / A.w - N.xyz / N.w) * (ds / ws);
  float z = p.z - u_zOff, near = 1e9; int b = 0;
  for (int k = 0; k < 6; k++) {
    if (k >= u_nbands) break;
    float g = max(max(u_bands[k].x - z, z - u_bands[k].y), 0.0);
    if (g < near) { near = g; b = k; }
  }
  vec4 q0 = u_vp * vec4(p, 1.0), q1 = u_vp * vec4(p + u_bVel[b], 1.0);
  if (q0.w <= 1e-4 || q1.w <= 1e-4) return;
  float w = 0.25 * cover;
  o = vec4((q1.xy / q1.w - q0.xy / q0.w) * 32.0 * w, 0.0, w);
}`;

export const SHOW_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_a, u_aEx, u_aMv, u_b, u_bEx, u_bMv;
uniform vec2 u_res;
uniform vec2 u_t;                  // seconds since the moment each one shows (the newer one's is still to come)
uniform float u_mix;               // 0 the older .. 1 the newer
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
vec2 motion(sampler2D m, vec2 uv) {
  vec4 s = textureLod(m, uv, 0.0);
  if (s.w < 0.5) { vec4 c = textureLod(m, uv, 2.0); s += c * (1.0 - 2.0 * s.w) * 0.5; if (s.w < 0.1) s += textureLod(m, uv, 4.0) * 0.1; if (s.w < 0.01) s += textureLod(m, uv, 6.0) * 0.01; }
  return s.xy / max(s.w, 1e-5) / 64.0;
}
// (read as sharply as it was drawn: a plain read between pixels would soften it by turns as it slides along)
vec4 sharp(sampler2D s, vec2 uv) {
  vec2 f = uv * u_res - 0.5, i = floor(f), t = f - i;
  vec2 w0 = t * (-0.5 + t * (1.0 - 0.5 * t)), w1 = 1.0 + t * t * (-2.5 + 1.5 * t), w2 = t * (0.5 + t * (2.0 - 1.5 * t)), w3 = t * t * (-0.5 + 0.5 * t);
  vec2 w12 = w1 + w2, p0 = (i - 0.5) / u_res, p3 = (i + 2.5) / u_res, p12 = (i + 0.5 + w2 / w12) / u_res;
  vec4 c = texture(s, p12), a = texture(s, vec2(p12.x, p0.y)), b = texture(s, vec2(p0.x, p12.y)), d = texture(s, vec2(p3.x, p12.y)), e = texture(s, vec2(p12.x, p3.y));
  float wc = w12.x * w12.y, wa = w12.x * w0.y, wb = w0.x * w12.y, wd = w3.x * w12.y, we = w12.x * w3.y;
  vec4 lo = min(min(min(a, b), min(d, e)), c), hi = max(max(max(a, b), max(d, e)), c);
  return clamp((c * wc + a * wa + b * wb + d * wd + e * we) / (wc + wa + wb + wd + we), lo, hi);
}
float carried(sampler2D pic, sampler2D ex, sampler2D mv, vec2 uv, float t, out vec4 c, out vec4 e) {
  vec2 q = uv - motion(mv, uv) * t;
  q = uv - motion(mv, q) * t;
  c = sharp(pic, q); e = texture(ex, q);
  // (what has come in over the edge of the screen since is in the other one)
  vec2 m = min(q, 1.0 - q) * u_res;
  return clamp(0.5 * min(m.x, m.y) + 0.75, 0.0, 1.0);
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec4 a, ae;
  float wa = carried(u_a, u_aEx, u_aMv, uv, u_t.x, a, ae);
  if (u_mix > 0.0) {
    vec4 b, be;
    float wb = carried(u_b, u_bEx, u_bMv, uv, u_t.y, b, be) * u_mix + 1e-4;
    wa = wa * (1.0 - u_mix) + 1e-4;
    float k = wb / (wa + wb);
    a = mix(a, b, k); ae = mix(ae, be, k);
  }
  o = a;
  oEx = vec4(ae.rgb, 0.0);
}`;

// The shadows on the land: the two maps on either side of now, each carried along the wind that carries its clouds
export const SHSHOW_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_a, u_b;
uniform vec2 u_size;
uniform vec4 u_off;                // how far the clouds have come since the moment of each (shares of the map)
uniform float u_mix;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  // (mixed as light, not as depth: the edge of a deep cloud's shade would else sit still and then jump)
  float a = exp(-texture(u_a, uv - u_off.xy).r), b = exp(-texture(u_b, uv - u_off.zw).r);
  float ta = texture(u_a, uv - u_off.xy).r, tb = texture(u_b, uv - u_off.zw).r, l = mix(a, b, u_mix);
  o = vec4(l > 2e-3 ? -log(l) : mix(ta, tb, u_mix), 0.0, 0.0, 1.0);
}`;
