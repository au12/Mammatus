// GLSL for the Sky view. Units: kilometres, x east, y north, z up, origin on the ground at the point.
//
// How a frame is made (render.js runs the passes):
//   bake      the two model hours being shown are blended (each carried along its own wind), warped off the
//             model's 3 km grid and written into two volumes the size of the model box: the weather
//   light     optical depth toward the sun, straight up and straight down, swept through that weather a
//             slice at a time: the light volume, so a cloud sample is lit by one lookup instead of a march
//   shadow    what the clouds leave of the sun on the ground near the point, at cloudlet scale
//   sky       transmittance, multiple scattering and sky-view lookups of a physical atmosphere
//   bg        sky, sun, moon, the Milky Way and the real terrain, at full resolution
//   clouds    ray-marched through the weather with a quarter of the pixels each frame ...
//   resolve   ... and rebuilt to full size from the last frames, following the camera and the wind
//   composite haze, light shafts, halos, rainbows, lightning, glare, tone mapping, dither

export const QUAD_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

// ------------------------------------------------------------------ tileable noise volumes
export const NOISE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform float u_slice;     // 0..1 z of this slice
uniform float u_size;
uniform int u_kind;        // 0 = shape (perlin-worley, worley octaves), 1 = detail (worley octaves, perlin)
out vec4 o;

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
// cellular noise, inverted (1 at the feature points), period in cells
float worley(vec3 p, float period) {
  vec3 id = floor(p), f = fract(p);
  float d = 1e9;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(x, y, z);
    vec3 c = mod(id + o, period);
    vec3 r = o + hash33(c) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - clamp(sqrt(d), 0.0, 1.0);
}
vec3 grad(vec3 c) { return normalize(hash33(c) * 2.0 - 1.0 + 1e-4); }
float perlin(vec3 p, float period) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(grad(mod(i, period)), f);
  float n100 = dot(grad(mod(i + vec3(1, 0, 0), period)), f - vec3(1, 0, 0));
  float n010 = dot(grad(mod(i + vec3(0, 1, 0), period)), f - vec3(0, 1, 0));
  float n110 = dot(grad(mod(i + vec3(1, 1, 0), period)), f - vec3(1, 1, 0));
  float n001 = dot(grad(mod(i + vec3(0, 0, 1), period)), f - vec3(0, 0, 1));
  float n101 = dot(grad(mod(i + vec3(1, 0, 1), period)), f - vec3(1, 0, 1));
  float n011 = dot(grad(mod(i + vec3(0, 1, 1), period)), f - vec3(0, 1, 1));
  float n111 = dot(grad(mod(i + vec3(1, 1, 1), period)), f - vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float pfbm(vec3 uvw, float fr, int oct) {
  float s = 0.0, amp = 1.0, norm = 0.0;
  for (int i = 0; i < 6; i++) { if (i >= oct) break; s += perlin(uvw * fr, fr) * amp; norm += amp; amp *= 0.5; fr *= 2.0; }
  return clamp(s / norm * 0.9 + 0.5, 0.0, 1.0);
}
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }

void main() {
  vec3 uvw = vec3(gl_FragCoord.xy / u_size, u_slice);
  if (u_kind == 0) {
    float pf = pfbm(uvw, 4.0, 6);
    float w1 = worley(uvw * 4.0, 4.0), w2 = worley(uvw * 8.0, 8.0), w3 = worley(uvw * 16.0, 16.0), w4 = worley(uvw * 32.0, 32.0);
    float wf = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
    float pw = clamp(remap(pf, 0.0, 1.0, wf, 1.0), 0.0, 1.0);
    o = vec4(pw, w2 * 0.625 + w3 * 0.25 + w4 * 0.125, w3, w1);
  } else {
    float a = worley(uvw * 4.0, 4.0), b = worley(uvw * 8.0, 8.0), c = worley(uvw * 16.0, 16.0), d = worley(uvw * 32.0, 32.0);
    o = vec4(a * 0.625 + b * 0.25 + c * 0.125, b * 0.625 + c * 0.25 + d * 0.125, pfbm(uvw, 8.0, 3), a);
  }
}`;

// ------------------------------------------------------------------ shared scene uniforms and helpers
const COMMON = /* glsl */ `
#define PI 3.14159265
#define BOX_HALF 60.0
#define BOX 120.0
#define ZTOP 16.0
uniform vec3 u_camPos;
uniform mat4 u_invVP;
uniform vec3 u_light;        // direction to the main light (sun, or the moon at night)
uniform float u_lightI;      // its intensity relative to the noon sun
uniform sampler2D u_sunLUT;  // 64x1: light colour by height 0..20 km (sun dipping below the horizon)
uniform sampler2D u_amb;     // 2x1: mean radiance of the sky dome, and of the sky near the horizon
uniform float u_elev;        // ground height at the point, km above sea level
uniform vec2 u_lat0;         // latitude, longitude of the point (deg)
uniform float u_hazeK;
uniform float u_leak;            // the daylight that comes in from the side under cloud, where the sky beyond it is open       // how hazy the air is (the side view keeps distant ridges readable)
uniform float u_hazeLow;     // ... and its lowest kilometre or two in particular: damp air is hazy, dry air clear
uniform vec4 u_cut;          // side view: xy horizontal forward, z cut distance (in front of the point), w on
uniform vec2 u_slab;         // side view: clouds end this far behind the point (x), fading over y
// The weather's heights are above the model's ground at the point, the scene's above the real ground there
// (the model knows the ground only in 3 km cells): the weather stands this much higher in the scene.
uniform float u_zOff;
vec3 toBox(vec3 p) { return vec3(p.xy, p.z - u_zOff); }
float planeDist(vec2 xy) { return dot(xy, u_cut.xy); }
vec3 boxUVW(vec3 p) { return vec3(p.xy / BOX + 0.5, p.z / ZTOP); }

float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 rayDir(vec2 ndc) {
  vec4 a = u_invVP * vec4(ndc, -1.0, 1.0), b = u_invVP * vec4(ndc, 1.0, 1.0);
  return normalize(b.xyz / b.w - a.xyz / a.w);
}
// sunlight (or moonlight) reaching height z above the point's ground, as irradiance: the noon sun is 1
vec3 lightColor(float z) { return texture(u_sunLUT, vec2(clamp(z / 20.0, 0.0, 1.0), 0.5)).rgb * u_lightI; }
vec3 skyDome() { return texelFetch(u_amb, ivec2(0, 0), 0).rgb; }
vec3 skyRim() { return texelFetch(u_amb, ivec2(1, 0), 0).rgb; }
// air mass along a ray segment for an exponential atmosphere with scale height H (km of sea-level air)
float airDepth(vec3 ro, vec3 rd, float t, float H) {
  float h0 = max(ro.z + u_elev, 0.0), h1 = max(ro.z + rd.z * t + u_elev, 0.0);
  // (nearly level: judged by how far it climbs, not by its angle. A degree is 12 km over the length of the sky.)
  if (abs(h1 - h0) < 0.04 * H) return t * exp(-0.5 * (h0 + h1) / H);
  return H * abs(exp(-h0 / H) - exp(-h1 / H)) / abs(rd.z);
}
// in the side view the air in front of the cut plane is not there either: haze starts at the plane
// (x: the air itself, y: the haze in its lowest kilometres)
vec2 hazeDepths(vec3 ro, vec3 rd, float t) {
  if (u_cut.w > 0.5) {
    float den = dot(rd.xy, u_cut.xy);
    if (den > 1e-6) {
      float tc = clamp((u_cut.z - dot(ro.xy, u_cut.xy)) / den, 0.0, t);
      ro += rd * tc;
      t -= tc;
    }
  }
  return vec2(0.011 * airDepth(ro, rd, t, 8.0), 0.075 * u_hazeLow * airDepth(ro, rd, t, 1.3)) * u_hazeK;
}
// What the air in front of something t away does to it: the share of each colour that gets through, and the share
// of the sky's own glow in that direction that lies in front of it. Air turns blue aside far more readily than
// red, haze takes all colours alike: so a white cloud far off goes cream, and dark hills go blue long before
// they go pale. (Less so than for light scattered only once: what is turned aside is partly made up again.)
vec3 through(vec3 ro, vec3 rd, float t, out vec3 glow) {
  const vec3 R = vec3(0.66, 1.0, 1.55);
  vec2 d = hazeDepths(ro, rd, t), D = hazeDepths(ro, normalize(vec3(rd.xy, max(rd.z, 0.02))), 600.0);
  vec3 a = d.x * R + d.y, all = D.x * R + D.y;
  glow = min((1.0 - exp(-a)) / max(1.0 - exp(-all), vec3(1e-3)), vec3(1.0));
  return exp(-a);
}
`;

// blue noise, moved along a low-discrepancy sequence each frame: the cleanest few-frame average there is
const BLUE = /* glsl */ `
uniform sampler2D u_blue;
uniform float u_frame;
uniform float u_cycle;       // how many times the cloud image's 2x2 cycle has come round
float blue(vec2 frag, float k) {
  float b = texelFetch(u_blue, ivec2(mod(frag + k * vec2(17.0, 43.0), 64.0)), 0).r;
  return fract(b + (u_frame + k * 7.0) * 0.61803399);
}
// For the cloud image's own samples: blue noise over its full-size pixels, carried along the golden-ratio
// sequence by each pixel's own sample count (a pixel gets a sample once a cycle). However many samples a pixel
// keeps, they are as evenly spread over its steps as samples can be. (Stepped once a frame instead, each pixel
// saw every fourth term: offsets 0.47 apart that clump in two, and a mean that wandered for seconds at a time.)
float blueSeq(vec2 px, float k) {
  float b = texelFetch(u_blue, ivec2(mod(floor(px) + k * vec2(17.0, 43.0), 64.0)), 0).r;
  return fract(b + (u_cycle + k * 7.0) * 0.61803399);
}
`;

// The ground: three nested height grids around the point, finest in the middle (terrain.js), in km relative
// to the ground at the point. r = height, g = the highest ground around the texel; the mips hold the mean
// and the maximum, so a ray can step over whole blocks of country that lie below it.
const DEM = /* glsl */ `
uniform highp sampler2DArray u_dem;
uniform vec3 u_demHalf;      // half-width of each grid, km
uniform vec4 u_demInfo;      // texels per side, mip levels, relief (0 flat .. 1 full), earth curvature 1/(2R) per km
uniform vec3 u_demRange;     // lowest and highest ground, and the level plain beyond the outer grid (km)
uniform float u_demSea;      // sea level in the grids' heights (km; far below everything when not known)
uniform int u_demSteps;
// the skyline the last traced ray slipped just over on its way to the sky: where, and how much of the
// pixel it covers
float gEdgeT = -1.0, gEdgeCov = 0.0;

// which grid draws the ground here: the finest one that reaches (each ends half a texel short of its
// edge, where its rim has already become the next grid)
int demLayer(vec2 xy) {
  float m = max(abs(xy.x), abs(xy.y));
  vec3 lim = u_demHalf * (1.0 - 1.0 / u_demInfo.x);
  return m < lim.x ? 0 : (m < lim.y ? 1 : 2);
}
// ground height at xy averaged over a footprint (km); the earth's curve drops distant ground away
float demH(vec2 xy, float foot) {
  int k = demLayer(xy);
  float hw = u_demHalf[k];
  float lod = clamp(log2(max(foot * u_demInfo.x / (2.0 * hw), 1.0)), 0.0, u_demInfo.y - 1.0);
  return textureLod(u_dem, vec3(xy / (2.0 * hw) + 0.5, float(k)), lod).r * u_demInfo.z - u_demInfo.w * dot(xy, xy);
}
float demH(vec2 xy) { return demH(xy, 0.0); }

// Where a ray first meets the ground between t0 and t1 (-1.0 if it doesn't). A walk down the pyramid of
// maxima: a block the ray clears is crossed in one step, a block it might touch is opened into its four
// children, and in the finest cells (or cells smaller than a pixel) the surface itself is tested.
// When the ray reaches the sky, the crest it cleared most narrowly is left in gEdgeT / gEdgeCov (if that
// was by less than a pixel), so the skyline can be drawn smooth.
float demTrace(vec3 ro, vec3 rd, float t0, float t1, float pix) {
  gEdgeT = -1.0; gEdgeCov = 0.0;
  float nearC = 1e9, nearT = 0.0;      // the closest pass so far, in pixels, and where
  float S = u_demInfo.x, relief = u_demInfo.z, curve = u_demInfo.w;
  // nothing stands above the highest ground
  float zTop = max(u_demRange.y * relief, 0.0) + 0.02;
  if (ro.z > zTop) {
    if (rd.z > -1e-6) return -1.0;
    t0 = max(t0, (ro.z - zTop) / -rd.z);
  } else if (rd.z > 1e-6) t1 = min(t1, (zTop - ro.z) / rd.z);
  if (t1 <= t0) return -1.0;
  vec2 rdx = mix(rd.xy, vec2(1e-7), lessThan(abs(rd.xy), vec2(1e-7)));
  vec2 inv = 1.0 / rdx;
  // the stretch of the ray over the outer grid
  float H = u_demHalf.z;
  vec2 ta = (-H - ro.xy) * inv, tb = (H - ro.xy) * inv;
  float tIn = max(min(ta.x, tb.x), min(ta.y, tb.y)), tOut = min(max(ta.x, tb.x), max(ta.y, tb.y));
  float tA = max(t0, tIn), tB = min(t1, tOut);
  bool spent = false;
  if (tB > tA) {
    vec3 o = ro + rd * tA;        // distances are measured from here, so they stay small and exact
    float len = tB - tA, s = 0.0;
    // start with blocks of 8 x 8 texels (most rays begin near the ground, or dive at it) and climb to
    // bigger blocks, up to 4 x 4 to a grid, while the way is clear
    int top = int(u_demInfo.y) - 3, lod = min(3, top);
    float fLast = 0.0;                              // height above the ground where the last cell was left ...
    bool chained = false;                           // ... when this cell follows straight on from it
    spent = true;
    for (int i = 0; i < 256; i++) {
      if (i >= u_demSteps) break;
      if (s >= len) { spent = false; break; }
      vec3 p = o + rd * s;
      int k = demLayer(p.xy);
      float hw = u_demHalf[k];
      float n = float(int(S) >> lod);
      float cw = 2.0 * hw / n;
      // the cell the ray is in or just entering: a ray running along a cell wall (every ray leaving the point
      // due north, east, south or west does) must not flicker between the two sides of it
      vec2 cell = clamp(floor((p.xy + hw) / cw + 2e-4 * sign(rdx)), 0.0, n - 1.0);
      vec2 lo = cell * cw - hw, hi = lo + cw;
      // an inner grid stops where demLayer says it does, so a block never reaches past that
      if (k < 2) { float lim = hw * (1.0 - 1.0 / S); lo = max(lo, vec2(-lim)); hi = min(hi, vec2(lim)); }
      // where the ray leaves this cell
      vec2 tw = (mix(lo, hi, step(0.0, rdx)) - p.xy) * inv;
      float e = min(s + max(min(tw.x, tw.y), 0.0), len);
      // ... and whether that wall is also a wall of the parent block (worth trying the bigger block again)
      float ci = tw.x < tw.y ? cell.x : cell.y, cd = tw.x < tw.y ? rdx.x : rdx.y;
      bool outOfParent = mod(ci, 2.0) == (cd > 0.0 ? 1.0 : 0.0);
      float eps = max(cw * 2e-3, (tA + s) * 1e-6);
      // the highest the ground gets in the cell (the curve drops it at least as much as at its nearest corner)
      vec2 q = clamp(vec2(0.0), lo, hi);
      vec2 hg = texelFetch(u_dem, ivec3(ivec2(cell), k), lod).rg * relief - curve * dot(q, q);
      float zLow = min(p.z, o.z + rd.z * e);
      if (zLow > hg.y + 0.003) {
        s = e + eps;
        if (outOfParent) lod = min(lod + 1, top);
        chained = false;
        continue;
      }
      float foot = lod > 0 && cw < pix * (tA + s) ? cw : 0.0;
      if (lod > 0 && foot == 0.0) { lod--; chained = false; continue; }
      float f0 = chained ? fLast : p.z - demH(p.xy, foot);
      if (f0 < 0.0) return tA + s;
      // Inside a cell the surface is four bilinear pieces that meet along the cell's centre lines, and its
      // texel is the height at the very centre. A ray that stays above that height need only be tested where
      // it leaves; one that dips below it is tested where it crosses the centre lines too, so a crest a
      // single texel wide can't be stepped over.
      vec2 um = zLow < hg.x + 0.003 ? clamp(((cell + 0.5) * cw - hw - p.xy) * inv, 0.0, e - s) : vec2(e - s);
      float a = s, fa = f0;
      for (int j = 0; j < 3; j++) {
        float b = j == 0 ? s + min(um.x, um.y) : (j == 1 ? s + max(um.x, um.y) : e);
        if (b - a < eps * 0.25) continue;
        vec3 pb = o + rd * b;
        float fb = pb.z - demH(pb.xy, foot);
        if (fb < 0.0) {
          // the crossing lies between a (above ground) and b (below): halve the gap a few times, then one
          // straight-line step between the two heights lands on it (exactly, where the ground is flat)
          for (int m = 0; m < 3; m++) {
            float h = 0.5 * (a + b);
            vec3 ph = o + rd * h;
            float fh = ph.z - demH(ph.xy, foot);
            if (fh < 0.0) { b = h; fb = fh; } else { a = h; fa = fh; }
          }
          return tA + a + (b - a) * fa / max(fa - fb, 1e-9);
        }
        // how narrowly the ray clears the ground here, in pixels
        float c = fb / (pix * (tA + b) + 1e-6);
        if (c < nearC) { nearC = c; nearT = tA + b; }
        a = b; fa = fb;
      }
      s = e + eps;
      fLast = fa; chained = foot == 0.0;      // (cells standing in for several texels are read at their own level)
      if (outOfParent && lod < top) { lod++; chained = false; }
    }
    // Out of steps: a ray skimming rough country for kilometres. If it is within a few pixels of the ground,
    // that is the ground; otherwise the rest of the way is walked in plain strides of 3 % of the distance
    // over ground smoothed to match, so the hill it was heading for still stops it.
    if (spent) {
      float t = tA + min(s, len);
      vec3 p = ro + rd * t;
      if (p.z - demH(p.xy) < max(0.01, 4.0 * pix * t)) return t;
      for (int j = 0; j < 48; j++) {
        float tn = min(t * 1.03 + 0.02, tA + len);
        vec3 pn = ro + rd * tn;
        if (pn.z < demH(pn.xy, (tn - t) * 0.5)) {
          float a = t, b = tn;
          for (int m = 0; m < 5; m++) { float h = 0.5 * (a + b); vec3 ph = ro + rd * h; if (ph.z < demH(ph.xy, (tn - t) * 0.25)) b = h; else a = h; }
          return 0.5 * (a + b);
        }
        if (tn >= tA + len) break;
        t = tn;
      }
    }
  }
  // past the outer grid the country is a level plain (curving away with the earth)
  float tS = tB > tA ? tOut : t0;
  float b0 = u_demRange.z * relief;
  float A = curve * dot(rd.xy, rd.xy), B = rd.z + 2.0 * curve * dot(ro.xy, rd.xy), C = ro.z - b0 + curve * dot(ro.xy, ro.xy);
  float tp = -1.0;
  if (A < 1e-9) { if (B < -1e-7) tp = -C / B; }
  else { float disc = B * B - 4.0 * A * C; if (disc >= 0.0) tp = (-B - sqrt(disc)) / (2.0 * A); }
  if (tp > tS && tp < t1) return tp;
  // the ray reached the sky: the crest it cleared by less than a pixel shares that pixel with the sky
  if (nearC < 1.0) { gEdgeCov = 1.0 - nearC; gEdgeT = nearT; }
  return -1.0;
}

// How much of the sun the ground itself leaves: ridges throw long soft shadows when the light is low.
float demSunlit(vec3 p, vec3 n, vec3 L, float foot) {
  float low = 1.0 - smoothstep(0.35, 0.62, L.z);
  if (low <= 0.0 || L.z <= 0.0) return 1.0;
  float zTop = u_demRange.y * u_demInfo.z;
  float lit = 1.0, t = max(foot * 2.0, 0.06);
  vec3 o = p + n * max(foot, 0.01);
  for (int i = 0; i < 9; i++) {
    vec3 q = o + L * t;
    if (q.z > zTop) break;                    // nothing left that could stand in the light
    float d = q.z - demH(q.xy, t * 0.2);
    lit = min(lit, 0.5 + 9.0 * d / t);
    if (lit <= 0.0) break;
    t *= 1.9;
  }
  return mix(1.0, smoothstep(0.0, 1.0, lit), low);
}
`;

// ------------------------------------------------------------------ the weather and the clouds in it
//
// Weather = two volumes over the model box, baked once per change (BAKE_FS):
//   w1: coverage, precipitation (log), layer base / ZTOP, layer top / ZTOP
//   w2: cloud water (log; ice counted at its lower opacity), ice share, convectiveness, snow share
//
// The shape of the clouds comes from noise at three fixed scales (macro 12.8 km, meso 3.2 km and detail
// 0.8 km tiles: lobes of a few km, cloudlets of half a km, turrets and wisps of 50-200 m). Fixed scales,
// and one drift per layer, mean the pattern is only ever slid, never stretched: it cannot smear with time
// or shear a tower apart. Far away, where cloudlets are smaller than a pixel, the noise's mips average them
// out and the variation they lost is put back as an integral (three points of a normal distribution), so a
// distant cumulus field keeps exactly its mean opacity instead of vanishing or turning solid.
const CLOUD = /* glsl */ `
uniform highp sampler3D u_w1;
uniform highp sampler3D u_w2;
uniform highp sampler3D u_noise;
uniform highp sampler3D u_detail;
uniform sampler2D u_anvil;     // 40x40: anvil base / ZTOP, mammatus strength
uniform float u_rise;          // km the shape noise has scrolled upward: clouds billow and evolve in place
uniform float u_evo;           // ... and the detail, faster
uniform float u_fall;          // km rain has fallen
uniform float u_mammatus;
uniform float u_ext;           // extinction scale
#define T_MACRO 12.8
#define T_MESO 3.2
#define T_DET 0.8
const mat2 ROT_B = mat2(0.8508, 0.5255, -0.5255, 0.8508), ROT_C = mat2(0.7986, -0.6018, 0.6018, 0.7986);
vec4 gDrift = vec4(0.0);       // the layer's drift: xy offset (km), z distance run along its wind
vec2 gDir = vec2(1.0, 0.0);    // ... and that wind's direction (cirrus is combed along it)
float gFoot = 0.05;            // km across a pixel (or a voxel) at the sample
float gFill = 0.0;             // set by cloudDensity: the share of that footprint with any cloud in it
float gHeap = 0.0, gCir = 0.0, gCell = 0.0;     // ... and how much of a heap, how fibrous, how cellular the cloud there is
float gThick = 1.0;            // ... and, in a sheet, how thick the cloud is just there against the sheet's average
float gOver = 0.0;             // ... and how much of the same cloud stands right over the sample (km), where the light volume can't know
float gGap = 0.0;              // where there is no cloud at the sample: how far off (km) the nearest can be

float wcDecode(float c) { return c > 0.002 ? exp2(((c * 255.0 - 1.0) * (4.5 / 253.0) - 4.0) * 3.3219281) : 0.0; }

// Weather at p. Beyond the model box there is no data: the box's own weather is carried on, mirrored at each
// edge (so cloud fields continue as fields toward the horizon, not as streaks drawn out from the edge) and
// thinning with distance.
vec2 mirrorUV(vec2 u) { return 1.0 - abs(mod(u, 2.0) - 1.0); }
vec4 weather1(vec3 p, out vec3 uvw, out float fade) {
  vec2 e = abs(p.xy) - BOX_HALF;
  float o = max(e.x, e.y);
  fade = o > 0.0 ? (1.0 - 0.45 * smoothstep(0.0, 80.0, o)) * (1.0 - smoothstep(150.0, 200.0, o)) : 1.0;
  uvw = vec3(mirrorUV(p.xy / BOX + 0.5), p.z / ZTOP);
  return texture(u_w1, uvw);
}

float lodOf(float tile) { return clamp(log2(gFoot * 128.0 / tile), 0.0, 7.0); }
// the integral of clamp(u, 0, 1)
float rampInt(float u) { float c = clamp(u, 0.0, 1.0); return 0.5 * c * c + max(u - 1.0, 0.0); }
// The noise volumes' values, stretched to fill 0..1 about evenly (measured: the raw channels sit in narrow
// ranges), so that "cover 0.4" really leaves about 40 % of the sky in cloud.
float shapeOf(vec4 n) { return sat(((n.r + 1.0 - n.g) / (2.0 - n.g) - 0.715) / 0.215); }      // billows eroded by cells
vec3 cellsOf(vec4 n) { return clamp((n.gba - vec3(0.21, 0.08, 0.13)) / vec3(0.535, 0.79, 0.74), 0.0, 1.0); }

// Cloud density 0..1 at p for coverage cov (already faded and cut), in the layer described by w1, w2.
//   fine = 1: erode the edge with the detail noise (the primary march, close up); 0: light rays and volumes.
//   h returns the height within the layer (0 base .. 1 top).
float cloudDensity(vec3 p, float cov, vec4 w1, vec4 w2, float fine, out float h) {
  h = 0.0;
  gFill = 0.0;
  gThick = 1.0;
  gOver = 0.0;
  gGap = 0.0;
  if (cov < 0.01) return 0.0;
  float iceF = w2.g, cum = w2.b;
  // A layer that rests on the ground (data.js gives it base 0): it runs down to whatever ground it meets, at
  // full strength, instead of fading out above the model's 3 km idea of the ground and leaving a gap of clear
  // air over every slope and valley it should be lying on.
  float grounded = 1.0 - smoothstep(0.4 / 255.0, 1.6 / 255.0, w1.b);
  float base = w1.b * ZTOP, top = max(w1.a * ZTOP, base + 0.12), thick = top - base;
  // what kind of cloud: fibrous ice, heaps, or a sheet (smooth, or broken into cells)
  float cir = smoothstep(0.4, 0.75, iceF) * (1.0 - smoothstep(0.3, 0.6, cum));
  float heap = smoothstep(0.52, 0.8, cum);
  // (cells are a thing of droplet cloud: where ice has taken over, a sheet is smooth or fibrous, and a storm's
  // tower goes over into its anvil without a band of cells between them)
  float cell = smoothstep(0.12, 0.5, cum) * (1.0 - heap) * (1.0 - smoothstep(0.3, 0.7, iceF));
  float deep = sat((thick - 1.0) / 3.0);
  float vary = heap * (1.0 - deep);
  gHeap = heap; gCir = cir; gCell = cell;
  // Scud: under a deck that is raining, the wet air below the base condenses into ragged shreds that hang
  // and race along beneath it, dark against the cloud above (each is lit only from underneath and the side).
  float under = base - p.z;
  if (under > 0.02 && under < 0.5 && heap < 0.9 && cir < 0.9 && cov > 0.5 && grounded < 0.5) {
    float wet = smoothstep(0.03, 0.25, wcDecode(w1.g)) * (1.0 - heap) * (1.0 - cir) * smoothstep(0.5, 0.9, cov);
    if (wet < 0.01) return 0.0;
    vec3 qs = vec3(ROT_C * (p.xy - gDrift.xy), (p.z - 2.0 * u_rise) * 1.6);
    // (torn, not cut: finer noise pushes the shreds' outlines about and frays them, or they would have the
    // straight-sided cells of the noise they are made from)
    vec4 Dw = textureLod(u_detail, vec3(qs.xy, qs.z - u_evo) / 0.8 + vec3(0.37, 0.61, 0.19), clamp(log2(gFoot * 64.0 / 0.8), 0.0, 6.0));
    qs.xy += (vec2(Dw.b, Dw.g) - vec2(0.5, 0.45)) * 0.24;
    float n = shapeOf(textureLod(u_noise, qs / 1.6 + vec3(0.23, 0.71, 0.55), lodOf(1.6)));
    n = n * 0.7 + sat((Dw.b - 0.255) / 0.48) * 0.3 - (fine > 0.5 ? (1.0 - sat((Dw.r - 0.23) / 0.51)) * 0.2 : 0.1);
    float hang = smoothstep(0.5, 0.32, under) * smoothstep(0.02, 0.1, under);
    float u = (n * hang - (1.0 - 0.6 * wet)) * 5.0;
    gFill = step(0.0, u);
    gOver = 0.6 * under;
    return sat(u) * 0.85;
  }
  if ((p.z < base - 0.12 && grounded < 0.5) || p.z > top + 0.2 + 0.3 * thick * vary) return 0.0;
  vec3 q = vec3(p.xy - gDrift.xy, p.z - u_rise);
  // (In a sheet the large noise is read as columns, nearly the same all the way up: a deep rain cloud is then
  // thick here and thin there right through, and lets more light down in one place than another. Read as it
  // is in heaps, a few kilometres of depth would average it to an even grey.)
  vec3 qa = vec3(q.xy, mix(0.2 * q.z + 3.1, q.z, heap));
  float lodA = lodOf(T_MACRO), lodB = lodOf(T_MESO);
  // (two readings of the large noise, at different sizes and angles: either alone would repeat every dozen
  // kilometres, which from above or toward the horizon shows as rows)
  vec4 A = textureLod(u_noise, qa / T_MACRO, lodA);
  vec4 A2 = textureLod(u_noise, vec3(ROT_C * qa.xy, qa.z) / 19.7 + vec3(0.41, 0.77, 0.23), max(lodA - 0.6, 0.0));
  float sA = sat((shapeOf(A) * 0.55 + shapeOf(A2) * 0.45 - 0.55) * 1.35 + 0.55);
  vec3 cA = cellsOf(A);
  // Fair-weather heaps share a base (the condensation level) but not a top: each grows as far as its own
  // thermal carries it.
  vec3 cA2 = cellsOf(A2);
  if (vary > 0.0) {
    thick *= mix(1.0, 0.45 + 0.85 * cA2.z, vary);
    top = base + thick;
  }
  // a sheet's top and base are not planes either: they swell and sag gently over a few kilometres
  if (heap < 1.0) {
    float amp = min(0.3 * thick, 0.2) * (1.0 - heap);
    base += (cA.z - 0.5) * amp * 0.7 * (1.0 - grounded);
    top += (sA - 0.5) * amp * 1.5;
    thick = max(top - base, 0.08);
  }
  if ((p.z < base - 0.02 && grounded < 0.5) || p.z > top + 0.02) return 0.0;
  h = sat((p.z - base) / thick);

  // meso scale: cloudlets, cells and turrets ... or cirrus fibres, long along the layer's wind and hooked
  // where the crystals fall into slower air
  vec4 B = vec4(0.5);
  float sB = 0.5, fib = 0.0;
  if (cir < 0.999) {
    // (read at an angle to the larger noise, and for cells mixed with a second reading at another size and
    // angle: a small tile repeated across a whole sky would otherwise show as rows and lanes ...
    // ... and pushed about by the larger noise, differently in every part of the sky)
    B = textureLod(u_noise, vec3(ROT_B * q.xy + (vec2(cA.z, cA2.z) - 0.5) * 1.4, q.z) / T_MESO + vec3(0.37, 0.11, 0.73), lodB);
    sB = shapeOf(B);
  }
  if (cir > 0.001) {
    vec2 r = vec2(dot(p.xy, gDir), dot(p.xy, vec2(-gDir.y, gDir.x)));
    // ice falls out of the layer into slower air: the streaks trail back below
    r.x += (top - p.z) * 2.6;
    // (they wander and fan with the larger eddies instead of running ruler-straight)
    r += (vec2(cA.z, sA) - 0.5) * vec2(3.5, 0.8);
    // Smooth noise drawn out four to one, three times over at different sizes and at slightly different
    // angles to the wind: brush strokes that cross, branch and feather, never a row of stripes.
    float lodF = clamp(log2(gFoot * 64.0 / 1.6), 0.0, 6.0);
    float zf = p.z - u_rise * 0.25;
    vec2 r1 = mat2(0.9689, -0.2474, 0.2474, 0.9689) * r, r2 = mat2(0.9553, 0.2955, -0.2955, 0.9553) * r;
    float f1 = textureLod(u_detail, vec3((r.x - gDrift.z) / 25.6, r.y / 6.4, zf / 3.2) + vec3(0.19, 0.53, 0.29), max(lodF - 2.0, 0.0)).b;
    float f2 = textureLod(u_detail, vec3((r1.x - gDrift.z) / 12.8, r1.y / 3.2, zf / 1.6) + vec3(0.71, 0.13, 0.47), max(lodF - 1.0, 0.0)).b;
    float f3 = textureLod(u_detail, vec3((r2.x - gDrift.z) / 6.4, r2.y / 1.6, zf / 1.6) + vec3(0.43, 0.87, 0.61), lodF).b;
    fib = sat((f1 * 0.5 + f2 * 0.34 + f3 * 0.16 - 0.34) / 0.32);
  }

  // the shape before coverage: the part known at this scale (c0) plus the meso part (x, with weight cw)
  float c0, cw, x, sd;
  // heaps: small cumulus are meso-sized; deep ones are macro lobes carrying meso turrets
  float hc0 = mix(0.30 * sA, 0.60 * sA + 0.14 * cA.z, deep), hcw = mix(0.70, 0.30, deep);
  // sheets: smooth with large-scale unevenness, or cells (smaller the higher the layer) with gaps between
  float small = sat((base - 2.0) / 3.5);
  vec3 cB = cellsOf(B);
  float cells = mix(cB.z * 0.6 + cA.x * 0.4, cB.x * 0.7 + cB.z * 0.3, small);
  if (cell > 0.01 && cir < 0.999) {
    vec3 c2 = cellsOf(textureLod(u_noise, vec3(ROT_C * q.xy, q.z) / 5.3 + vec3(0.61, 0.27, 0.43), max(lodB - 0.7, 0.0)));
    cells = sat((cells * 0.6 + mix(c2.z, c2.x, small) * 0.4 - 0.5) * 1.3 + 0.5);
  }
  float sc0 = mix(0.62 + 0.30 * sA, 0.30, cell), scw = mix(0.08, 0.70, cell);
  float sx = mix(sB, cells, cell);
  c0 = mix(sc0, hc0, heap); cw = mix(scw, hcw, heap); x = mix(sx, sB, heap);
  sd = mix(mix(0.15, 0.17, cell), 0.15, heap);
  if (cir > 0.001) {
    // a veil where the cover is whole, fibres and hooks where it breaks
    float veil = smoothstep(0.55, 0.95, cov);
    c0 = mix(c0, mix(0.14 + 0.30 * sA, 0.62 + 0.20 * sA, veil), cir);
    cw = mix(cw, mix(0.56, 0.18, veil), cir);
    x = mix(x, fib, cir);
    sd = mix(sd, 0.16, cir);
  }

  // vertical profile: sheets fade in and out gently; heaps have flat bases and domed tops, towers stay full
  float strat = smoothstep(0.0, 0.22, h) * (1.0 - smoothstep(0.6, 1.0, h));
  // (a layer of cells is a layer of lenses: each thickest in its middle, rounding off above and below)
  strat = mix(strat, pow(4.0 * h * (1.0 - h), 0.7), cell);
  float cumu = smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(mix(0.62, 0.86, deep), 1.0, h));
  // (cloud on the ground has no underside: it is full down to where it meets the ground)
  if (grounded > 0.0) {
    float topOnly = 1.0 - smoothstep(0.6, 1.0, h);
    strat = mix(strat, topOnly, grounded);
    cumu = mix(cumu, 1.0 - smoothstep(mix(0.62, 0.86, deep), 1.0, h), grounded);
  }
  float prof = mix(strat, cumu, heap);
  float covH = min(cov * mix(1.12, mix(1.2 - 0.85 * h * h, 1.12 - 0.3 * h * h, deep), heap), 1.0);
  float t = 1.0 - covH;
  // crisp heaps, softer sheets, translucent ice
  float k = mix(mix(3.4, 3.8, cell), 5.5, heap) * mix(1.0, 0.36, cir);
  // sparse heaps are separate, solid cloudlets, not a faint haze: only sheets thin out with coverage
  float thin = mix(mix(sqrt(covH), covH, cir), 1.0, heap);
  // ... and an overcast is not evenly thick: its cells and swells are denser, the seams between them thin,
  // which from underneath is the mottled grey of a real deck
  float uneven = (1.0 - heap) * (1.0 - cir);
  gThick = mix(1.0, (0.3 + 1.4 * x), uneven * 0.9);
  thin *= mix(1.0, 0.4 + 1.0 * x, uneven * mix(0.6, 0.9, cell));
  // ... and over a few kilometres too: the lighter and darker reaches of a grey sky
  thin *= mix(1.0, 0.45 + 1.1 * sA, uneven * 0.8);

  // Fine erosion: wisps at the base, billows on top, fading out with distance on its own mips. (A heap's surface
  // is all lobes, each with smaller ones on it, and deep creases between them: two hundred metres down to
  // twenty, cut about a third as deep as they are wide.)
  float er = 0.0;
  if (fine > 0.5) {
    float lodD = clamp(log2(gFoot * 64.0 / T_DET), 0.0, 6.0);
    vec3 dq = vec3(q.xy, q.z - u_evo) / T_DET;
    // the detail is pushed around by the larger noise, so its edges curl instead of lining up
    dq += (B.gba - 0.4) * 0.35 * (1.0 - cir);
    vec4 D = textureLod(u_detail, dq, lodD);
    float dr = sat((D.r - 0.23) / 0.51), dg = sat((D.g - 0.21) / 0.54);
    float turned = sat(h * 3.5 + grounded);
    float billow = mix(dr, 1.0 - dr, turned);
    er = mix(0.22, 0.30, cell) * mix(billow, sat((D.b - 0.255) / 0.48) * 0.9, cir) * mix(1.0, 0.6, cir);
    if (heap > 0.0) {
      // (the smallest lobes only where they can be seen)
      float hf = dg;
      if (gFoot < 0.02) hf = mix(sat((textureLod(u_detail, dq.yzx * 3.7 + 0.31, clamp(log2(gFoot * 64.0 * 3.7 / T_DET), 0.0, 6.0)).r - 0.23) / 0.51), dg, clamp(gFoot / 0.02, 0.0, 1.0));
      float lobes = (1.0 - dr) * 0.60 + (1.0 - dg) * 0.26 + (1.0 - hf) * 0.14;
      float wisps = dr * 0.55 + dg * 0.45;
      er = mix(er, 0.12 + 0.95 * (mix(wisps, lobes, turned) - 0.42), heap);
    }
    // (the underside of a sheet is finer-grained than its cells: wisps and tatters a hundred metres across)
    gThick *= mix(1.0, 0.7 + 0.6 * dr, uneven * 0.7);
  } else {
    er = mix(0.11, 0.12, heap) * mix(1.0, 0.6, cir);       // the erosion's average, so light and shade agree with the picture
  }

  // Far away (and in the light volume's big voxels) the meso noise has been averaged out by its mips. What
  // it would have been is spread evenly over a range that grows with the blur, and the density is a ramp in
  // it: so the mean density over the footprint, and the share of the footprint with any cloud in it, are
  // exact integrals. A distant cumulus field keeps its true mean opacity and its true gaps.
  // (and even where the noise is still resolved, an edge is never drawn sharper than the footprint is wide:
  // where cover is slight the edges are steep, and would otherwise break up into sparkling specks)
  float lost = clamp(mix(max(smoothstep(1.2, 4.2, lodB), gFoot / 0.6), gFoot / 0.35, cir), 0.0, 1.0);
  float gain = k / max(covH, 0.02);
  float u0 = ((c0 + cw * x) * prof - t) * gain - er * k;
  float hw = max(0.5 * lost * cw * prof * gain, 1e-3);
  float ua = u0 - hw, ub = u0 + hw;
  float d = (rampInt(ub) - rampInt(ua)) / (ub - ua);
  gFill = (max(ub, 0.0) - max(ua, 0.0)) / (ub - ua);
  // No cloud here: the shape would have to rise by this much for there to be, and the noise that makes it
  // takes about 350 m to run through its range (cover and height change it too, more slowly).
  if (ub < 0.0) gGap = min(-ub / gain / (cw * prof + 0.15) * 0.35, 0.4);
  return d * thin;
}

// pouches hanging under a storm's anvil
float mammatusDensity(vec3 p) {
  if (u_mammatus < 0.01) return 0.0;
  vec2 an = texture(u_anvil, mirrorUV(p.xy / BOX + 0.5)).rg;
  float s = an.g * u_mammatus;
  if (s < 0.02) return 0.0;
  float base = an.r * ZTOP;
  float below = base - p.z;
  if (below < -0.08 || below > 1.5) return 0.0;
  vec3 q = vec3((p.xy - gDrift.xy) / 6.4, 0.31 + u_rise / 25.6);
  float c = textureLod(u_noise, q, 0.0).a;              // single-octave cells, about 1.6 km
  // round pouches: a hemisphere over each cell (the cell value falls off linearly with distance)
  float r = sat((1.0 - c) / 0.62);
  float depth = s * 1.05 * sqrt(max(0.0, 1.0 - r * r));
  float lobe = sat((depth - below) / max(depth, 0.05));
  vec2 e = abs(p.xy) - (BOX_HALF - 1.0);
  return smoothstep(0.0, 0.18, lobe) * (1.0 - smoothstep(0.0, 30.0, max(e.x, e.y)));
}

// falling rain and snow: curtains streaked downward, with ragged edges, trailing behind the cloud that drops them
vec2 trail(float z) { return gDir * 0.6 * z; }
float precipStreak(vec3 p, float snow) {
  float fall = u_fall * mix(1.0, 0.25, snow);
  p.xy -= trail(p.z);
  vec3 q = vec3((p.xy - gDrift.xy) / mix(1.6, 3.2, snow), (p.z + fall) / mix(12.8, 3.2, snow));
  float s = sat((textureLod(u_noise, q, lodOf(1.6)).r - 0.54) / 0.35);
  float fine = sat((textureLod(u_detail, vec3((p.xy - gDrift.xy) / 0.8, (p.z + fall * 1.25) / 3.2), clamp(log2(gFoot * 64.0 / 0.8), 0.0, 6.0)).g - 0.21) / 0.54);
  return smoothstep(0.3, 0.8, s) * (0.55 + 0.45 * fine);
}

// extinction (per km) of cloud with this density and water: droplets (about 10 um) are far more opaque per
// gram than ice crystals (about 60 um), which the baked water already accounts for
// (A model's water is a mean over its grid cell, cloud and gaps together, so what it gives for a field of
// cumulus is far too little for any one of them: heaps and sheets are at least as opaque as they really are.)
float cloudSigma(float d, float water) { return d * max(150.0 * water, mix(mix(mix(10.0, 22.0, gCell), 0.3, gCir), 50.0, gHeap)) * u_ext; }
`;

// the lookups a lit sample needs
const LIGHTVOL = /* glsl */ `
uniform highp sampler3D u_lv;   // for a light above the horizon. r: optical depth a beam from it has met (it slips through
                                // the gaps in broken cloud), g: of the cloud straight overhead, b: of this cloud alone
                                // between here and where the light entered it, a: what the beam had met before that
uniform highp sampler3D u_lv2;  // r, b, a: the same for a light below the horizon (sunrise and sunset only)
uniform sampler2D u_ctot;       // g: optical depth of the whole column of cloud
uniform float u_sunAbove;       // 1 the light comes from above, 0 from below the horizon, between at sunrise and sunset
vec4 lightVol(vec3 p, out vec3 below) {
  // (beyond the box the weather is the box's, mirrored: so is its light)
  vec2 m = 1.0 - abs(mod(p.xy / BOX + 0.5, 2.0) - 1.0);
  vec3 u = vec3(m, clamp(p.z, 0.0, ZTOP) / ZTOP);
  vec4 a = texture(u_lv, u);
  below = u_sunAbove < 0.996 ? texture(u_lv2, u).rba : a.rba;
  return a;
}
float columnTau(vec2 xy) { return texture(u_ctot, 1.0 - abs(mod(xy / BOX + 0.5, 2.0) - 1.0)).g; }
// How much daylight the air along a stretch of view gets, 1 under open sky (a to b, in the weather's heights).
// Taken here and there along it and to both sides: haze is lit from all round, and one or two samples would draw
// every gap in a distant field of cumulus as a bright bar down to the horizon.
float airLit(vec3 a, vec3 b) {
  vec2 d = b.xy - a.xy, side = vec2(-d.y, d.x) / max(length(d), 1e-3);
  float s = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 p = mix(a, b, (float(i) + 0.5) / 6.0), lw;
    p.xy += side * (mod(float(i), 2.0) * 2.0 - 1.0) * (1.5 + 1.1 * float(i));
    s += 1.0 / (1.0 + 0.11 * min(lightVol(vec3(p.xy, clamp(p.z, 0.05, ZTOP)), lw).y, columnTau(p.xy)));
  }
  return s / 6.0;
}
`;

// ------------------------------------------------------------------ bake: the weather volumes
export const BAKE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
#define BOX 120.0
#define ZTOP 16.0
uniform highp sampler3D u_vol0;
uniform highp sampler3D u_aux0;
uniform highp sampler3D u_vol1;
uniform highp sampler3D u_aux1;
uniform highp sampler3D u_noise;
uniform float u_n;             // voxels per side
uniform float u_z;             // height of this slice, km
uniform float u_mix;           // 0 = the earlier hour, 1 = the later
uniform vec4 u_adv;            // xy: how far the earlier hour's clouds have come with the wind, zw: how far the later's still have to go (km)
uniform float u_appear;        // 0..1 condensing in (1 = all there)
layout(location = 0) out vec4 o1;
layout(location = 1) out vec4 o2;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float wcDecode(float c) { return c > 0.002 ? exp2(((c * 255.0 - 1.0) * (4.5 / 253.0) - 4.0) * 3.3219281) : 0.0; }
float wcEncode(float v) { return v >= 1e-4 ? (1.0 + 253.0 * clamp((log2(v) * 0.30103 + 4.0) / 4.5, 0.0, 1.0)) / 255.0 : 0.0; }
vec3 uvwOf(vec3 p) { return vec3(p.xy / BOX + 0.5, p.z / ZTOP); }

// What kind of cloud is here: x how cumuliform, y the share of its water that is ice. A deep cloud changes
// kind with height (a storm's boiling tower, its glaciating crown, the anvil), and the model says where: at
// one of its levels, the same right across the cloud, which drawn as it stands is a ruled line through the
// storm. So in a deep cloud the kind is read through a kilometre of height about a level that wanders (wob,
// km): turrets push up into the anvil, the change is gradual, and no level shows.
vec2 kindAt(highp sampler3D aux, highp sampler3D vol, vec3 u, vec4 a0, vec4 v0, float wob) {
  float liq = wcDecode(v0.r), ice = wcDecode(v0.g);
  vec2 k0 = vec2(a0.g, ice / (ice + liq + 1e-5));
  if (a0.r < 0.004 || (a0.a - a0.b) * ZTOP < 2.0) return k0;
  vec2 k = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    vec3 ut = vec3(u.xy, u.z + (wob + (i == 0 ? -0.55 : 0.55)) / ZTOP);
    vec4 a = texture(aux, ut);
    // (only the same cloud speaks: not the clear air past its top, nor another layer)
    if (a.r < 0.004 || abs(a.b - a0.b) > 0.03) { k += k0; continue; }
    vec4 v = texture(vol, ut);
    float l = wcDecode(v.r), c = wcDecode(v.g);
    k += vec2(a.g, c / (c + l + 1e-5));
  }
  return 0.5 * k;
}

void main() {
  vec2 xy = (gl_FragCoord.xy / u_n - 0.5) * BOX;
  vec3 p = vec3(xy, u_z);
  // A large-scale warp of where the weather is read: it hides the model's 3 km grid in organic shapes
  // (sub-grid, so heights and amounts stay where the model put them). It stays put: the weather is where
  // the model says, and the clouds drift through it, forming on one side and dissolving on the other.
  vec3 c1 = vec3(xy / 25.6, p.z / 12.8), c2 = vec3(xy / 12.8, p.z / 6.4);
  vec4 n = textureLod(u_noise, c1 + vec3(0.37, 0.11, 0.73), 0.0), n2 = textureLod(u_noise, c1 + vec3(0.83, 0.59, 0.21), 0.0);
  vec4 m = textureLod(u_noise, c2 + vec3(0.71, 0.53, 0.19), 0.0), m2 = textureLod(u_noise, c2 + vec3(0.17, 0.91, 0.67), 0.0);
  vec4 f = textureLod(u_noise, vec3(xy / 3.2, p.z / 3.2) + vec3(0.29, 0.83, 0.47), 1.0);
  // (cells of 6.4, 3.2 and 0.8 km: about 1.5, 0.9 and 0.3 km of displacement)
  vec3 warp = vec3(n.a - 0.48, n2.a - 0.48, (n.g - 0.475) * 0.14) * 4.0
            + vec3(m.a - 0.48, m2.a - 0.48, (m.g - 0.475) * 0.12) * 2.4
            + vec3(f.g - 0.475, f.a - 0.48, 0.0) * 1.2;
  vec3 q = p + warp;
  vec3 ua = uvwOf(q - vec3(u_adv.xy, 0.0));
  vec4 auxA = texture(u_aux0, ua), volA = texture(u_vol0, ua);
  float cov = auxA.r, base = auxA.b, top = auxA.a;
  float liq = wcDecode(volA.r), ice = wcDecode(volA.g), rain = wcDecode(volA.b), snow = wcDecode(volA.a);
  // (the level at which a deep cloud changes kind wanders by a kilometre or so, on the scale of its turrets)
  float wob = (clamp((m2.a - 0.13) / 0.74, 0.0, 1.0) - 0.5) * 1.7 + (clamp((n.b - 0.08) / 0.79, 0.0, 1.0) - 0.5) * 0.7;
  vec2 kind = kindAt(u_aux0, u_vol0, ua, auxA, volA, wob);
  if (u_mix > 0.001) {
    vec3 ub = uvwOf(q + vec3(u_adv.zw, 0.0));
    vec4 auxB = texture(u_aux1, ub), volB = texture(u_vol1, ub);
    float mx = u_mix;
    // each hour speaks for the cloud it has: a layer that exists in only one of them keeps its own height
    // and character while its cover fades, instead of sliding toward "nothing" at height zero
    float wa = (1.0 - mx) * (auxA.r + 0.02), wb = mx * (auxB.r + 0.02), ws = wa + wb;
    wa /= ws; wb /= ws;
    // where the two hours disagree, cloud lingers a little past the half-way point and arrives a little
    // before it, so the sky never thins out in the middle of a change
    cov = mix(auxA.r, auxB.r, mx) + 0.7 * mx * (1.0 - mx) * abs(auxA.r - auxB.r);
    kind = kind * wa + kindAt(u_aux1, u_vol1, ub, auxB, volB, wob) * wb;
    base = auxA.b * wa + auxB.b * wb;
    top = auxA.a * wa + auxB.a * wb;
    liq = liq * wa + wcDecode(volB.r) * wb;
    ice = ice * wa + wcDecode(volB.g) * wb;
    rain = mix(rain, wcDecode(volB.b), mx);
    snow = mix(snow, wcDecode(volB.a), mx);
  }
  // condensing in: every cloud grows from its densest part outward, low cloud a beat before high, and no
  // two places at quite the same moment
  if (u_appear < 0.999) {
    float ap = sat(u_appear * 1.7 - 0.38 * sat((m.r - 0.54) / 0.35) - 0.32 * (p.z / ZTOP));
    ap = ap * ap * (3.0 - 2.0 * ap);
    cov *= ap;
    rain *= ap; snow *= ap;
  }
  float water = liq + 0.1733 * ice;
  // (ice counts once it outweighs the droplets: 0 below a 3:8 share, 1 above about 3:4)
  float iceF = sat(2.56 * kind.y - 0.96);
  float precip = rain + snow;
  o1 = vec4(sat(cov), wcEncode(precip), base, top);
  o2 = vec4(wcEncode(water), iceF, kind.x, precip > 1e-5 ? snow / precip : 0.0);
}`;

// ------------------------------------------------------------------ where there is any weather at all
//
// Two coarse maps of the weather volumes (cells of 4 voxels a side, and of 16): the most cover or
// precipitation anywhere in each cell. Read with linear filtering they say "nothing within half a cell of
// here", which lets a ray cross the empty reaches of the box in a few long strides instead of feeling its
// way: its steps are then spent on the clouds.
export const OCC_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
#define ZTOP 16.0
uniform highp sampler3D u_src;     // the weather volume (level 0) or the finer map (level 1)
uniform sampler2D u_anvil;
uniform float u_mammatus;
uniform int u_level;
uniform int u_layer;               // the layer of the map being drawn
uniform vec3 u_size;               // the map's size, texels
out vec4 o;
void main() {
  ivec3 c = ivec3(ivec2(gl_FragCoord.xy), u_layer) * 4;
  ivec3 lim = textureSize(u_src, 0) - 1;
  float m = 0.0;
  for (int z = 0; z < 4; z++) for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec4 v = texelFetch(u_src, min(c + ivec3(x, y, z), lim), 0);
    m = max(m, u_level == 0 ? max(v.r, v.g) : v.r);
  }
  if (u_level == 0 && u_mammatus > 0.01) {
    // (pouches hang in the clear air under an anvil, where the volumes hold nothing)
    vec2 uv = gl_FragCoord.xy / u_size.xy, e = 0.5 / u_size.xy;
    vec2 an = texture(u_anvil, uv).rg;
    float g = max(max(an.g, texture(u_anvil, uv + e).g), max(texture(u_anvil, uv - e).g, max(texture(u_anvil, uv + vec2(e.x, -e.y)).g, texture(u_anvil, uv + vec2(-e.x, e.y)).g)));
    float zlo = float(u_layer) * ZTOP / u_size.z, zhi = zlo + ZTOP / u_size.z;
    if (g * u_mammatus > 0.015 && zhi > an.r * ZTOP - 1.8 && zlo < an.r * ZTOP + 0.3) m = 1.0;
  }
  o = vec4(m, 0.0, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ light: optical depth swept through the weather
//
// One slice per draw, from the top down (or, for a light below the horizon, from the ground up). The path of
// light through a slice ends at (xy) and began on the slice's far face at (xy + u_shift); what it had met by
// then comes from the previous slice's result (u_run). So the whole sweep costs one pass over the volume,
// and shadows soften with distance as they should.
//
// A voxel here is the better part of a kilometre: a field of cumulus is inside it, not resolved by it. So
// what is carried is not "the mean cloud" (which would put every cloudlet in its neighbours' shade, the sun
// never reaching the ground through a broken sky) but three things:
//   r  what a beam of light has met: through a voxel that is 40 % cloud, 60 % of it carries on untouched
//   g  the optical depth of cloud overhead, for something that is inside the cloud
//   b  the optical depth of the cloud a sample stands in, back to where the light entered that cloud
//   a  what the beam had met before it entered that cloud (the shade of other clouds on this one)
export const LIGHT_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
${COMMON}
${CLOUD}
uniform sampler2D u_run;
uniform float u_n;
uniform float u_z0;            // bottom of the slice, km
uniform float u_dz;
uniform vec2 u_shift;          // km the light path travels sideways across the slice, toward the light
uniform float u_path;          // path length per km of height
uniform float u_up;            // 0 sweeping down from the top, 1 up from the ground
uniform int u_sub;             // samples along the path
uniform float u_first;
uniform float u_empty;         // nothing in this slice: just carry the result through
uniform vec4 u_sDrift;
uniform vec2 u_sDir;
layout(location = 0) out vec4 oRun;
layout(location = 1) out vec4 oVol;

// what is here. x: extinction of the cloud, averaged over the voxel, y: the share of the voxel in cloud,
// z: of rain, snow and mammatus (spread evenly)
vec3 mediaAt(vec3 q) {
  vec3 uvw; float fade;
  vec4 w1 = weather1(q, uvw, fade);
  float pr = wcDecode(w1.g);
  float mam = mammatusDensity(q) * 16.0 * u_ext;
  if (w1.r < 0.01 && pr < 1e-4) return vec3(0.0, 0.0, mam);
  vec4 w2 = texture(u_w2, uvw);
  float h;
  float d = cloudDensity(q, w1.r, w1, w2, 0.0, h);
  // rain and snow dim the light too (snow, flake for flake, far more)
  return vec3(cloudSigma(d, wcDecode(w2.r)), gFill, pr * mix(1.2, 10.0, w2.a) * u_ext * 1.4 + mam);
}
// The optical depth a beam meets over a length s of that. Cloudlets (about LC across) either stand in the
// beam's way or don't: a stretch of several is that many independent chances of slipping through.
const float LC = 0.7;
float beamTau(vec3 m, float s) {
  float f = clamp(m.y, 0.0, 1.0);
  float t = f > 0.01 ? -(s / LC) * log(max(1.0 - f + f * exp(-m.x / f * LC), 1e-6)) : 0.0;
  return t + m.z * s;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_n;
  vec2 xy = (uv - 0.5) * BOX;
  gDrift = u_sDrift; gDir = u_sDir;
  gFoot = BOX / u_n;
  float zMid = u_z0 + 0.5 * u_dz;
  float zIn = u_up > 0.5 ? u_z0 : u_z0 + u_dz, zOut = u_up > 0.5 ? u_z0 + u_dz : u_z0;
  float sLen = u_dz * u_path;
  vec3 mC = vec3(0.0);
  float tb = 0.0;
  if (u_empty < 0.5) {
    mC = mediaAt(vec3(xy, zMid));
    if (u_sub <= 1) tb = beamTau(mC, sLen);
    else {
      for (int i = 0; i < 4; i++) {
        if (i >= u_sub) break;
        float s = (float(i) + 0.5) / float(u_sub);
        tb += beamTau(mediaAt(vec3(xy + u_shift * s, mix(zOut, zIn, s))), sLen / float(u_sub));
      }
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
  // The cloud a sample stands in reaches back toward the light as far as cloud is continuous: straight up a
  // cloud's own column it nearly always is; along a slanting path across a broken field, only by chance.
  float coh = exp(-length(u_shift) / LC);
  float keep = mix(f, 1.0, coh) * step(0.01, f);
  float k0 = keep * sat(r0.b * 4.0), kH = keep * sat(rH.b * 4.0);
  oRun = vec4(r0.r + tb, rV.g + sIn * u_dz, r0.b * keep + sIn * sLen, mix(r0.r, r0.a, k0));
  oVol = vec4(rH.r + 0.5 * tb, rV.g + 0.5 * sIn * u_dz, rH.b * keep + 0.5 * sIn * sLen, mix(rH.r, rH.a, kH));
}`;

// ------------------------------------------------------------------ cloud shadows on the ground near the point
//
// The light volume knows the clouds at the scale of its voxels (about a kilometre): right for light inside
// cloud, too soft for the shadow of one cumulus on a field. This is the sun's-eye view at cloudlet scale,
// stored as the optical depth between each spot of ground and the sun.
export const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${CLOUD}
${BLUE}
uniform vec2 u_size;
uniform float u_span;
uniform vec4 u_bDrift[6];
uniform vec2 u_bDir[6];
uniform vec2 u_bands[6];
uniform int u_nbands;
out vec4 o;
void main() {
  vec2 xy = (gl_FragCoord.xy / u_size - 0.5) * u_span;
  vec3 L = u_light;
  float lz = max(L.z, 0.07);
  // (the ground, in the weather's own heights)
  vec3 p = vec3(xy, demH(xy, u_span / u_size.x) - u_zOff);
  gFoot = u_span / u_size.x;
  float tau = 0.0;
  float j = texelFetch(u_blue, ivec2(mod(gl_FragCoord.xy, 64.0)), 0).r;       // (the same every time: shadows that don't shimmer)
  for (int b = 0; b < 6; b++) {
    if (b >= u_nbands || tau > 12.0) break;
    vec2 band = u_bands[b];
    float z0 = max(band.x, p.z), z1 = band.y;
    if (z1 <= z0) continue;
    gDrift = u_bDrift[b]; gDir = u_bDir[b];
    int n = int(clamp(ceil((z1 - z0) / 0.3), 2.0, 10.0));
    float dz = (z1 - z0) / float(n);
    for (int i = 0; i < 10; i++) {
      if (i >= n) break;
      float z = z0 + dz * (float(i) + j);
      vec3 q = vec3(p.xy + L.xy / lz * (z - p.z), z);
      if (abs(q.x) > BOX_HALF + 200.0 || abs(q.y) > BOX_HALF + 200.0) break;
      vec3 uvw; float fade;
      vec4 w1 = weather1(q, uvw, fade);
      float pr = wcDecode(w1.g);
      if (w1.r * fade < 0.01 && pr < 1e-4) continue;
      vec4 w2 = texture(u_w2, uvw);
      float h;
      float d = cloudDensity(q, w1.r * fade, w1, w2, 0.0, h);
      tau += (cloudSigma(d, wcDecode(w2.r)) + pr * mix(1.2, 10.0, w2.a) * u_ext * 1.4) * dz / lz;
    }
  }
  o = vec4(tau, 0.0, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ the atmosphere (after Hillaire 2020)
//
// Three small lookups: the transmittance of the air between any height and space, the light that has been
// scattered more than once (which is what keeps twilight and the shadowed sky bright), and from those the
// radiance of the whole sky as seen from the camera's height. Rayleigh air, Mie haze and the ozone layer,
// in km and per-km units; radiance is per unit of the sun's irradiance.
const ATMOS = /* glsl */ `
const float RG = 6360.0, RT = 6460.0;
const vec3 BR = vec3(5.802, 13.558, 33.1) * 1e-3;
// (haze scatters blue a little more than red, which is what reddens a low sun beyond what the air alone does)
const vec3 HAZE_TINT = vec3(0.80, 1.0, 1.32);
const float BMS = 3.996e-3, BME = 4.40e-3;
const vec3 BO = vec3(0.650, 1.881, 0.085) * 1e-3;
uniform float u_mie;            // haze amount: 1 is an optical depth of 0.005 looking straight up; clear days have 5 to 15, muggy ones 25
float rayOut(vec3 ro, vec3 rd, float r) {      // distance to where the ray leaves a sphere it is inside (or crosses), -1 if it misses
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, d = b * b - c;
  if (d < 0.0) return -1.0;
  return -b + sqrt(d);
}
float rayIn(vec3 ro, vec3 rd, float r) {       // distance to where the ray first meets a sphere it is outside of, -1 if it doesn't
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, d = b * b - c;
  if (d < 0.0 || b > 0.0) return -1.0;
  return -b - sqrt(d);
}
void media(float h, out vec3 sR, out vec3 sM, out vec3 ext) {
  float r = exp(-h / 8.0), m = exp(-h / 1.2) * u_mie, oz = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  sR = BR * r; sM = BMS * m * HAZE_TINT;
  ext = sR + BME * m * HAZE_TINT + BO * oz;
}
vec2 lutUV(float h, float mu) { return vec2(0.5 + 0.5 * mu, clamp(h / (RT - RG), 0.0, 1.0)); }
`;

export const TRANS_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
#define PI 3.14159265
${ATMOS}
uniform vec2 u_size;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float mu = uv.x * 2.0 - 1.0, h = uv.y * (RT - RG);
  vec3 ro = vec3(0.0, 0.0, RG + h), rd = vec3(sqrt(max(0.0, 1.0 - mu * mu)), 0.0, mu);
  if (rayIn(ro, rd, RG) > 0.0) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float len = rayOut(ro, rd, RT);
  vec3 tau = vec3(0.0);
  const int N = 40;
  float t = 0.0;
  for (int i = 0; i < N; i++) {
    float nt = (float(i) + 0.3) / float(N) * len, dt = nt - t;
    t = nt;
    vec3 sR, sM, ext;
    media(length(ro + rd * t) - RG, sR, sM, ext);
    tau += ext * dt;
  }
  o = vec4(exp(-tau), 1.0);
}`;

export const MSCAT_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
#define PI 3.14159265
${ATMOS}
uniform vec2 u_size;
uniform sampler2D u_trans;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float mus = uv.x * 2.0 - 1.0, h = clamp(uv.y, 0.002, 0.998) * (RT - RG);
  vec3 pos = vec3(0.0, 0.0, RG + h), sun = vec3(sqrt(max(0.0, 1.0 - mus * mus)), 0.0, mus);
  vec3 lum = vec3(0.0), fms = vec3(0.0);
  const int SQ = 8, STEPS = 20;
  for (int i = 0; i < SQ; i++) for (int j = 0; j < SQ; j++) {
    float th = PI * (float(i) + 0.5) / float(SQ) * 2.0, ph = acos(clamp(1.0 - 2.0 * (float(j) + 0.5) / float(SQ), -1.0, 1.0));
    vec3 rd = vec3(sin(ph) * cos(th), sin(ph) * sin(th), cos(ph));
    float tg = rayIn(pos, rd, RG), ta = rayOut(pos, rd, RT);
    float tMax = tg > 0.0 ? tg : ta;
    vec3 L = vec3(0.0), F = vec3(0.0), T = vec3(1.0);
    float t = 0.0;
    for (int s = 0; s < STEPS; s++) {
      float nt = (float(s) + 0.3) / float(STEPS) * tMax, dt = nt - t;
      t = nt;
      vec3 p = pos + rd * t;
      float r = length(p);
      vec3 sR, sM, ext;
      media(r - RG, sR, sM, ext);
      vec3 Ts = exp(-ext * dt);
      vec3 sc = sR + sM;
      F += T * (sc - sc * Ts) / ext;
      vec3 sunT = texture(u_trans, lutUV(r - RG, dot(p, sun) / r)).rgb;
      vec3 ins = sc * sunT / (4.0 * PI);
      L += T * (ins - ins * Ts) / ext;
      T *= Ts;
    }
    if (tg > 0.0) {
      vec3 hit = normalize(pos + rd * tg);
      L += T * 0.3 / PI * max(dot(hit, sun), 0.0) * texture(u_trans, lutUV(0.0, dot(hit, sun))).rgb;
    }
    lum += L / float(SQ * SQ);
    fms += F / float(SQ * SQ);
  }
  o = vec4(lum / (1.0 - fms), 1.0);
}`;

export const SKYVIEW_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
#define PI 3.14159265
${ATMOS}
uniform vec2 u_size;
uniform sampler2D u_trans;
uniform sampler2D u_ms;
uniform vec3 u_sunDir;       // direction to the light (only its elevation matters: azimuth 0 is toward it)
uniform float u_h0;          // observer height above sea level (km)
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float az = uv.x * PI;
  float v = uv.y * 2.0 - 1.0;
  float el = sign(v) * v * v * PI * 0.5;
  float sunEl = asin(clamp(u_sunDir.z, -1.0, 1.0));
  vec3 sd = vec3(0.0, cos(sunEl), sin(sunEl));
  vec3 rd = vec3(sin(az) * cos(el), cos(az) * cos(el), sin(el));
  vec3 ro = vec3(0.0, 0.0, RG + max(u_h0, 0.005));
  float tg = rayIn(ro, rd, RG), ta = rayOut(ro, rd, RT);
  float tMax = tg > 0.0 ? tg : ta;
  float mu = dot(rd, sd);
  float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float g = 0.8;
  float pm = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 L = vec3(0.0), T = vec3(1.0);
  const int N = 32;
  float t = 0.0;
  for (int i = 0; i < N; i++) {
    // more of the steps near the eye, where the air is thick
    float f = (float(i) + 0.4) / float(N);
    float nt = tMax * f * f, dt = nt - t;
    t = nt;
    vec3 p = ro + rd * t;
    float r = length(p), h = r - RG;
    vec3 sR, sM, ext;
    media(h, sR, sM, ext);
    float mus = dot(p, sd) / r;
    vec3 sunT = texture(u_trans, lutUV(h, mus)).rgb;
    vec3 ms = texture(u_ms, lutUV(h, mus)).rgb;
    vec3 S = (sR * pr + sM * pm) * sunT + (sR + sM) * ms;
    vec3 Ts = exp(-ext * dt);
    L += T * (S - S * Ts) / ext;
    T *= Ts;
  }
  o = vec4(max(L, vec3(0.0)), 1.0);
}`;

// the light the sky gives a cloud: the mean radiance of the dome (sun's and moon's sky together), and of
// the ring just above the horizon
export const AMBIENT_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
#define PI 3.14159265
uniform sampler2D u_skyLUT;
uniform sampler2D u_moonLUT;
uniform float u_moonK;
uniform vec3 u_night;        // airglow and what the city lights put into the air
uniform vec4 u_stDome;       // side view: the backdrop's own light (rgb) and how much of the picture it is (a)
uniform vec3 u_stRim;
out vec4 o;
vec3 lut(sampler2D s, float az, float el) { return texture(s, vec2(az / PI, 0.5 + 0.5 * sqrt(clamp(el / (PI * 0.5), 0.0, 1.0)))).rgb; }
void main() {
  vec3 c = vec3(0.0);
  float w = 0.0;
  bool rim = gl_FragCoord.x > 1.0;
  for (int i = 0; i < 8; i++) for (int j = 0; j < 5; j++) {
    float az = PI * (float(i) + 0.5) / 8.0;
    float el = rim ? radians(1.0 + 2.5 * float(j)) : asin((float(j) + 0.5) / 5.0);
    float k = rim ? 1.0 : sin(el);          // the dome is weighed by how squarely each part shines down
    c += (lut(u_skyLUT, az, el) + lut(u_moonLUT, az, el) * u_moonK) * k;
    w += k;
  }
  // in the side view the sky behind the clouds is the drawn backdrop: the clouds stand in its light
  o = vec4(mix(c / w + u_night, rim ? u_stRim : u_stDome.rgb, u_stDome.a), 1.0);
}`;

// ------------------------------------------------------------------ background: sky, sun, moon, terrain
export const BG_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${BLUE}
${LIGHTVOL}
uniform vec2 u_res;
uniform float u_pix;             // radians per pixel
uniform float u_clock;           // seconds, for the waves
uniform sampler2D u_skyLUT;
uniform sampler2D u_moonLUT;
uniform sampler2D u_ramp;        // side view backdrop: colour by altitude (x) away from / toward the sun (y), as shown on screen
uniform float u_rampK;           // ... over the exposure
uniform sampler2D u_milky;       // the Milky Way (milkyway.js): equatorial, display colour
uniform float u_milkyW;          // ... its width in texels
uniform sampler2D u_day;
uniform highp sampler2DArray u_land;   // satellite pictures of the land (land.js), each a square around the point
uniform float u_landHalf[6];     // ... how far each reaches (km)
uniform vec4 u_landGain[6];      // ... its tone against the others, and whether it is there (a)
uniform float u_landPx;          // ... and its width in texels
uniform sampler2D u_nightTex;
uniform sampler2D u_shadow;      // optical depth of cloud between the ground and the sun, near the point
uniform float u_shadowSpan;
uniform vec3 u_sunDir;           // the sun itself (u_light may be the moon)
uniform vec3 u_sunCol;           // sun colour at the camera
uniform vec3 u_moonDir;
uniform vec3 u_moonCol;
uniform float u_moonIllum;
uniform float u_moonK;           // moonlit sky relative to the sunlit one
uniform float u_night;           // 0 day .. 1 night
uniform float u_stylize;         // side view: the sky is drawn by altitude
uniform float u_refDist;         // distance to the point's vertical plane
uniform float u_refZ;            // camera height (for the altitude of a background pixel)
uniform float u_snow;            // ground whitening
uniform float u_cityGlow;        // light pollution 0..1
uniform float u_far;
uniform mat3 u_eqInv;            // local sky -> equatorial (for the Milky Way)
uniform mat3 u_starCam;          // side view: the frame the night sky is seen in (the diorama's lens is too long to show it)
uniform float u_starVis;
uniform float u_milkyK;
uniform vec3 u_nightAir;
uniform vec4 u_flash[3];         // lightning: where (km) and how bright ...
uniform float u_flashLen[3];     // ... and how far its channel reaches down
uniform vec3 u_flashCol;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oDepth;

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm2(vec2 p, int oct) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { if (i >= oct) break; s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }

vec2 lonlat(vec2 xy) {
  float lat = u_lat0.x + xy.y / 111.195;
  float lon = u_lat0.y + xy.x / (111.195 * max(cos(radians(u_lat0.x)), 0.05));
  return vec2(lon, lat);
}

vec3 lutAt(sampler2D s, vec3 rd, vec3 l) {
  float el = asin(clamp(rd.z, -1.0, 1.0));
  vec2 a = normalize(rd.xy + 1e-6), b = normalize(l.xy + 1e-6);
  float az = acos(clamp(dot(a, b), -1.0, 1.0));
  float v = 0.5 + 0.5 * sign(el) * sqrt(abs(el) / (PI * 0.5));
  return texture(s, vec2(az / PI, v)).rgb;
}

// the physical sky: the sun's, the moon's (the same air lit a few hundred thousand times dimmer), airglow
// and the glow of a city on the haze
vec3 physicalSky(vec3 rd) {
  vec3 c = (lutAt(u_skyLUT, rd, u_sunDir) + lutAt(u_moonLUT, rd, u_moonDir) * u_moonK) * 1.25;
  // airglow, and a town's light on the haze (brightest low down)
  c += u_nightAir * (0.6 + 2.4 * exp(-max(rd.z, 0.0) * 9.0));
  return c;
}

// The side view's backdrop: the colours of the atmosphere by altitude, from the air near the ground through
// deep blue and violet to the black of space, warm toward a low sun and cool away from it.
vec3 backdrop(vec3 rd) {
  // the altitude this pixel sits at on the point's plane
  float z = u_refZ + u_refDist * max(rd.z, -0.01) / max(length(rd.xy), 1e-3);
  vec2 a = normalize(rd.xy + 1e-6), b = normalize(u_sunDir.xy + 1e-6);
  float toward = 0.5 + 0.5 * dot(a, b);
  vec3 g = texture(u_ramp, vec2(clamp(z / 18.0, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.25 + 0.5 * toward)).rgb * u_rampK;
  // the sun's aureole still shows through
  float cs = max(dot(rd, u_sunDir), 0.0);
  g += u_sunCol * (0.012 * pow(cs, 14.0) + 0.08 * pow(cs, 260.0));
  return g;
}

vec3 skyColor(vec3 rd) {
  vec3 c = physicalSky(rd);
  if (u_stylize > 0.0) c = mix(c, backdrop(rd), u_stylize);
  return c;
}

// sun and moon discs
vec3 discs(vec3 rd) {
  vec3 col = vec3(0.0);
  float cs = dot(rd, u_sunDir);
  float r = acos(clamp(cs, -1.0, 1.0)) / 0.00465;   // in solar radii
  if (r < 1.0) {
    float mu = sqrt(1.0 - r * r);
    vec3 limb = vec3(0.397, 0.503, 0.652);
    vec3 dark = 1.0 - (1.0 - limb) * (1.0 - pow(vec3(mu), vec3(0.65, 0.75, 0.85)));
    // (through the side view's long lens the sun is a great disc: there it is drawn as bright as the screen can
    // show and no brighter, so it keeps its colour and its darker limb)
    col += u_sunCol * mix(420.0, 2.6 * u_rampK, u_stylize) * dark * smoothstep(1.0, 0.92, r);
  }
  float cm = dot(rd, u_moonDir);
  float rm = acos(clamp(cm, -1.0, 1.0)) / 0.0045;
  if (rm < 1.0 && u_moonDir.z > -0.02) {
    // the moon as a sphere lit by the sun: phase and orientation come out right on their own
    vec3 m = u_moonDir;
    vec3 ex = normalize(cross(m, vec3(0.0, 0.0, 1.0) + 1e-4));
    vec3 ey = cross(ex, m);
    vec2 uv = vec2(dot(rd - m * cm, ex), dot(rd - m * cm, ey)) / 0.0045;
    float zz = sqrt(max(0.0, 1.0 - dot(uv, uv)));
    vec3 n = normalize(uv.x * ex + uv.y * ey - m * zz);
    float lit = max(dot(n, u_sunDir), 0.0);
    // the seas: dark basalt plains on the near side, roughly where the real ones lie
    float mare = 0.0;
    mare = max(mare, 1.0 - length((uv - vec2(-0.28, 0.42)) / vec2(0.30, 0.26)));    // Imbrium
    mare = max(mare, 1.0 - length((uv - vec2(0.18, 0.36)) / vec2(0.17, 0.19)));     // Serenitatis
    mare = max(mare, 1.0 - length((uv - vec2(0.36, 0.10)) / vec2(0.24, 0.19)));     // Tranquillitatis
    mare = max(mare, 1.0 - length((uv - vec2(0.69, 0.25)) / vec2(0.10, 0.13)));     // Crisium
    mare = max(mare, 1.0 - length((uv - vec2(0.58, -0.10)) / vec2(0.13, 0.19)));    // Fecunditatis
    mare = max(mare, 1.0 - length((uv - vec2(0.38, -0.25)) / vec2(0.10, 0.10)));    // Nectaris
    mare = max(mare, 1.0 - length((uv - vec2(-0.20, -0.35)) / vec2(0.22, 0.15)));   // Nubium
    mare = max(mare, 1.0 - length((uv - vec2(-0.50, -0.38)) / vec2(0.10, 0.11)));   // Humorum
    mare = max(mare, 1.0 - length((uv - vec2(-0.62, 0.10)) / vec2(0.26, 0.48)));    // Procellarum
    mare = max(mare, 1.0 - length((uv - vec2(-0.02, 0.72)) / vec2(0.46, 0.07)));    // Frigoris
    float rough = fbm2(uv * 7.0 + 4.0, 4);
    float alb = mix(1.0, 0.52, smoothstep(0.0, 0.35, mare + (rough - 0.5) * 0.5));
    // bright young craters and their rays
    float tycho = exp(-dot(uv - vec2(-0.10, -0.68), uv - vec2(-0.10, -0.68)) / 0.003);
    float cop = exp(-dot(uv - vec2(-0.33, 0.16), uv - vec2(-0.33, 0.16)) / 0.002);
    alb += 0.35 * tycho + 0.22 * cop + 0.10 * (rough - 0.5);
    float edge = smoothstep(1.0, 0.94, rm);
    // (no limb darkening to speak of: the dusty surface throws light back the way it came)
    col += u_moonCol * (pow(lit, 0.75) * alb + 0.0015 * alb) * edge;
  }
  // the moon's aureole in the air around it
  if (u_moonDir.z > -0.05) {
    float rr = max(rm - 1.0, 0.0);
    col += u_moonCol * u_moonIllum * u_night * (0.05 * exp(-rr / 2.5) + 0.012 * exp(-rr / 18.0) + 0.003 * exp(-rr / 70.0));
  }
  return col;
}

// What cloud leaves of the direct sun at a point on or near the ground, and of the light that comes down
// through the cloud diffusely (the first vanishes under a cumulus, the second never quite does).
vec2 cloudLight(vec3 p) {
  vec2 suv = p.xy / u_shadowSpan + 0.5;
  vec3 lw;
  vec4 lv = lightVol(toBox(p), lw);
  float tauCoarse = mix(lw.x, lv.x, u_sunAbove);
  float tau = tauCoarse;
  if (all(greaterThan(suv, vec2(0.01))) && all(lessThan(suv, vec2(0.99)))) {
    // (near the point the fine map; it fades into the light volume toward its rim)
    vec2 e = abs(suv - 0.5) * 2.0;
    tau = mix(texture(u_shadow, suv).r, tauCoarse, smoothstep(0.75, 0.97, max(e.x, e.y)));
  }
  // (what comes down diffusely crosses the cloud overhead, a far shorter way through a wide deck under a low
  // sun than the beam's slanting one; through a broken sky the beam's gaps count)
  return vec2(exp(-tau), 1.0 / (1.0 + 0.11 * min(tau, columnTau(p.xy))));
}

// aerial perspective: boundary-layer haze and air between the camera and something t away. The haze glows
// with the light that reaches it, so under a storm or a solid deck the far country goes dull instead of
// shining through the rain like a clear day's horizon.
vec3 hazed(vec3 col, vec3 ro, vec3 rd, float t) {
  vec3 glow, tr = through(ro, rd, t, glow);
  float t0 = 0.0;
  if (u_cut.w > 0.5) { float den = dot(rd.xy, u_cut.xy); if (den > 1e-6) t0 = clamp((u_cut.z - dot(ro.xy, u_cut.xy)) / den, 0.0, t); }
  float lit = airLit(toBox(ro + rd * t0), toBox(ro + rd * t));
  vec3 air = skyColor(normalize(vec3(rd.xy, max(rd.z, 0.02))));
  air = mix(vec3(dot(air, vec3(0.2126, 0.7152, 0.0722))), air, 0.3 + 0.7 * lit) * mix(u_leak, 1.0, lit);
  return col * tr + air * glow;
}

// An eye takes in the land and the sky above it at once, a camera set for the sky does not: the land is lifted,
// most when the sun is low and the sky far outshines it.
uniform float u_lift;
uniform vec3 u_lid;               // an overcast goes on past the edge of the weather: how closed it is, the slope to its base there, its light
uniform float u_bounce;          // sunlit clouds standing round a broken sky light the shade between them: how much of that there is

// The Blue Marble's colour for a place. (Read at an explicit level: implicit derivatives are undefined
// after the trace's loops and early returns, and show up as stray pixels along the screen's diagonal. The
// texture's texels are kilometres wide.)
vec3 imagery(vec2 tuv) { return textureLod(u_day, tuv, 0.0).rgb; }
// (the pictures are in Mercator, at the point's scale: north of it a little stretched, south a little squeezed)
vec2 landXY(vec2 xy) {
  float d = xy.y / 6371.0, tl = tan(radians(u_lat0.x));
  return vec2(xy.x, xy.y + 6371.0 * (0.5 * tl * d * d + (1.0 + 2.0 * tl * tl) / 6.0 * d * d * d));
}
// The land itself, as the satellites see it: display colour turned to light. foot is a pixel's width on the
// ground, and along (km) how far it is stretched away from the eye where the ground is seen at a slant: read
// at a few places along that, so the land stays sharp across the view and doesn't shimmer.
// a: 1 where there is a picture, fading out past the last one
vec4 landAt(vec2 xy, float foot, vec2 along) {
  vec2 m = landXY(xy);
  float r = max(abs(m.x), abs(m.y));
  vec4 acc = vec4(0.0);
  float left = 1.0;
  for (int k = 0; k < 6; k++) {
    float H = u_landHalf[k];
    if (u_landGain[k].a <= 0.0 || r > H * 0.985) continue;
    float w = u_landGain[k].a * (k == 5 ? 1.0 - smoothstep(H * 0.8, H * 0.98, r) : 1.0 - smoothstep(H * 0.72, H * 0.97, r));
    float lod = max(0.0, log2(foot * u_landPx / (2.0 * H)));
    vec3 c = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      vec2 uv = (m + along * (float(i) - 1.0) * 0.33) / (2.0 * H) + 0.5;
      vec3 t = textureLod(u_land, vec3(uv.x, 1.0 - uv.y, float(k)), lod).rgb;
      c += t * t * (0.35 + 0.65 * t);
    }
    acc += vec4(c / 3.0 * u_landGain[k].rgb, 1.0) * (w * left);
    left *= 1.0 - w;
    if (left < 0.01) break;
  }
  return acc;
}
// what the ground reflects: those colours (which run dark), lifted to plausible albedos
vec3 albedoOf(vec3 tex) { return 1.0 - exp(-2.0 * pow(tex, vec3(1.05))); }

// Woods. Where the pictures show trees there are trees: crowns standing on the terrain, from a small pattern of
// them (woods.js) laid over the country again and again and thinned to what the picture has. Seen from a
// little above the treetops they are what gives the land its scale, and the skyline its ragged edge.
uniform sampler2D u_crowns;      // r: how high the leaves reach (of the tallest tree), g: which tree (0..1), ba: the way from its trunk (+-10 m)
uniform vec4 u_woods;            // how much of them to draw, the tallest tree (km), how far they are drawn (km), how conical they are
const float CROWN_TILE = 0.2048; // km
uniform int u_woodSteps;
uniform float u_woodStride;      // 1, or a little more while the view is moving
// How wooded a place is, 0..1: worked out from each picture when it came in (WOODMASK_FS) and kept in its alpha,
// for it is asked at every step of every ray.
float wooded(vec2 xy, float foot) {
  // (a clearing round whoever is looking, its edge as uneven as a wood's is)
  float r = length(xy), open = 1.0;
  if (r < 0.12) return 0.0;
  if (r < 0.33) {
    open = smoothstep(0.15, 0.24, r + 0.10 * (vnoise(xy * 14.0) - 0.5) + 0.04 * (vnoise(xy * 60.0) - 0.5));
    if (open <= 0.0) return 0.0;
  }
  // the finest picture that reaches this far (while it fades in, the one under it as well)
  vec2 m = landXY(xy);
  float far = max(abs(m.x), abs(m.y)), sum = 0.0, left = 1.0;
  for (int k = 0; k < 6; k++) {
    float H = u_landHalf[k], a = u_landGain[k].a;
    if (a <= 0.0 || far > H * 0.92) continue;
    vec2 uv = m / (2.0 * H) + 0.5;
    sum += left * a * textureLod(u_land, vec3(uv.x, 1.0 - uv.y, float(k)), max(0.0, log2(foot * u_landPx / (2.0 * H)))).a;
    left *= 1.0 - a;
    if (left < 0.01) break;
  }
  return sum * open;
}
// The tree whose crown is over a point. Near by, each is one tree or none: whether it stands is asked where its
// trunk is, so none is cut in half at a wood's edge. Far off, where a tree is less than a pixel, the pattern's
// mips give the mean height of the crowns.
struct Tree { float top; float under; float id; float trunk; float cover; vec2 off; };
Tree treeAt(vec2 xy, float foot) {
  Tree T = Tree(0.0, 0.0, 0.0, 1.0, 0.0, vec2(1.0));
  vec2 uv = xy / CROWN_TILE;
  float lod = min(log2(max(foot * 512.0 / CROWN_TILE, 1.0)), 5.0);
  bool one = lod < 1.6;
  vec4 c = one ? texelFetch(u_crowns, ivec2(fract(uv) * 512.0), 0) : textureLod(u_crowns, uv, lod);
  if (one && c.r < 0.004) return T;                 // between the crowns: no tree, and so no trunk near
  vec2 d = one ? (c.ba - 0.502) * 0.020 : vec2(0.0);
  T.id = c.g;
  T.off = d;
  T.trunk = one ? length(d) : 0.004;
  T.cover = wooded(xy - d, foot);
  if (T.cover < 0.02) return T;
  float h = one ? textureLod(u_crowns, uv, lod).r : c.r;
  // (a tree there is only just wood enough for is a small one. If it stood or didn't by a hair, the rounding of where
  // its trunk is would decide it anew from point to point, and draw it as a cloud of dots.)
  T.top = u_woods.y * h * (one ? clamp((T.cover - c.g * 0.98) / 0.07, 0.0, 1.0) : smoothstep(T.cover + 0.04, T.cover - 0.04, c.g * 0.98));
  // (the hem of a crown, where its outermost leaves run out, would trail to the ground like threads)
  if (one && T.top < 0.17 * u_woods.y) T.top = 0.0;
  // a crown starts some way up its trunk, higher at its rim than at its middle, and a bush close to the ground
  float rr = min(T.trunk / 0.0048, 1.0);
  T.under = min(u_woods.y * (0.09 + 0.17 * rr * rr), 0.4 * T.top) * (1.0 - smoothstep(0.0010, 0.0030, foot));
  return T;
}
// Where a ray meets the crowns before tEnd (-1.0 if it doesn't). Strides while it is well above them.
float woodsTrace(vec3 ro, vec3 rd, float tEnd) {
  float H = u_woods.y, far = min(tEnd, u_woods.z);
  // Nothing stands in the clearing. Past it, the first place a crown could be is where the ray comes within a
  // tree's height of the ground, and the terrain's own trace finds that in a few strides.
  float t = max(0.05, (0.12 - length(ro.xy)) / max(length(rd.xy), 1e-3));
  if (t >= far) return -1.0;
  float eT = gEdgeT, eC = gEdgeCov;
  t = demTrace(ro - vec3(0.0, 0.0, H), rd, t, far, u_pix);
  gEdgeT = eT; gEdgeCov = eC;
  if (t < 0.0) return -1.0;
  float tp = t;
  for (int i = 0; i < 90; i++) {
    if (i >= u_woodSteps || t >= far) break;
    vec3 p = ro + rd * t;
    float up = p.z - demH(p.xy);
    if (up > H) {
      if (rd.z > 0.35 || (rd.z > 0.0 && up > 0.4)) break;
      tp = t;
      // (ground no steeper than about 40 degrees against the ray)
      t += max((up - H) / (0.85 + max(-rd.z, 0.0)), 0.004 + 0.006 * t);
      continue;
    }
    float foot = max(t * u_pix, 0.0004);
    Tree T = treeAt(p.xy, foot);
    float c = up - T.top;
    if (c < 0.0 && up < T.under) {
      // under the crown: only its trunk can be in the way, and where the ray passes that is known exactly
      float s = clamp(-dot(T.off, rd.xy) / max(dot(rd.xy, rd.xy), 1e-6), -0.006, 0.006);
      if (T.top > 0.42 * H && length(T.off + rd.xy * s) < 0.00022) return t + s;
      c = 0.0015;
    }
    if (c < 0.0) {
      // between the last clear step and here
      float a = tp, b = t;
      for (int k = 0; k < 4; k++) {
        float m = 0.5 * (a + b);
        vec3 q = ro + rd * m;
        Tree Q = treeAt(q.xy, foot);
        float uq = q.z - demH(q.xy);
        if (uq < Q.top && uq >= Q.under) b = m; else a = m;
      }
      return b;
    }
    tp = t;
    // (steps of a metre or two near by, growing with distance; longer over open ground)
    t += u_woodStride * max(0.0016 + 0.0065 * t, T.cover < 0.02 ? 0.006 + 0.01 * t : 0.35 * c);
  }
  return -1.0;
}

// Lightning's light on the ground: a channel standing over the land lights it like a lamp, a flash in the
// cloud through the cloud's base, broadly and more softly.
vec3 flashOnGround(vec3 p, vec3 n) {
  vec3 e = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    if (u_flash[k].w < 0.001) continue;
    vec3 f = u_flash[k].xyz;
    float L = u_flashLen[k];
    vec3 dv = vec3(f.xy, clamp(p.z, f.z - L, f.z)) - p;
    float fd = max(length(dv), 1e-3);
    float facing = max(dot(n, dv / fd), 0.0) * 0.75 + 0.25;
    float g = L > 0.0 ? 1.0 / (1.0 + fd * fd * 1.2) + 0.15 / (1.0 + fd * fd * 0.05) : 0.3 / (1.0 + fd * fd * 0.025);
    e += u_flash[k].w * g * facing;
  }
  return e * u_flashCol * 0.02;
}

// the crowns where the ray meets them
vec3 woodsColor(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  float foot = max(t * u_pix, 0.0004), e = max(0.0008, foot);
  Tree T = treeAt(p.xy, foot);
  float lod = min(log2(max(foot * 512.0 / CROWN_TILE, 1.0)), 5.0);
  vec2 g = (vec2(textureLod(u_crowns, (p.xy + vec2(e, 0.0)) / CROWN_TILE, lod).r, textureLod(u_crowns, (p.xy + vec2(0.0, e)) / CROWN_TILE, lod).r)
            - textureLod(u_crowns, p.xy / CROWN_TILE, lod).r) * u_woods.y;
  vec2 gg = vec2(demH(p.xy + vec2(0.03, 0.0)) - demH(p.xy - vec2(0.03, 0.0)), demH(p.xy + vec2(0.0, 0.03)) - demH(p.xy - vec2(0.0, 0.03))) / 0.06;
  // (crowns are clumps of leaves, not smooth domes: their slopes are broken up, and never quite walls)
  vec2 sl = clamp(g / e, -2.2, 2.2) * (1.0 - smoothstep(0.004, 0.014, foot));
  float rag = 1.0 - smoothstep(0.0008, 0.0045, foot);
  // (the clumps are read from above and from two sides, by which way the crown faces here, or they would smear
  // into brush strokes down its flanks)
  float ruffle = 0.0;
  if (rag > 0.0) {
    vec3 w = vec3(abs(sl.x), abs(sl.y), 0.55);
    w = w * w / dot(w, w);
    if (w.x > 0.06) ruffle += w.x * fbm2(p.yz * 780.0 + 3.0, 3);
    if (w.y > 0.06) ruffle += w.y * fbm2(p.xz * 780.0 + 11.0, 3);
    if (w.z > 0.06) ruffle += w.z * fbm2(p.xy * 780.0, 3);
    ruffle = ruffle / max(dot(w, step(vec3(0.06), w)), 0.5) - 0.45;
  }
  vec3 n = normalize(vec3(-gg - sl * 0.75 - vec2(ruffle, 0.7 * ruffle) * 2.4 * rag, 1.0));
  // Near by, a crown is a round thing on a trunk, and is lit like one: its flanks turn away from its middle, its top
  // faces the sky and its skirts the grass. (By the pattern's heights alone its sides would be striped walls.)
  float round_ = 1.0 - smoothstep(0.0007, 0.0012, foot);
  if (round_ > 0.0) {
    vec3 nd = vec3(T.off / 0.0042, ((p.z - demH(p.xy)) / u_woods.y - 0.40) * 2.4);
    n = normalize(mix(n, normalize(nd + vec3(ruffle, -0.8 * ruffle, 0.9 * ruffle) * 2.8), 0.8 * round_));
  }
  vec4 pic = landAt(p.xy, max(foot, 0.004), vec2(0.0));
  vec3 alb = 1.0 - exp(-2.6 * pic.rgb / max(pic.a, 1e-3));
  // (a picture's texel is several trees wide, roofs and roads among them: part of the way to the colour of leaves)
  float la = dot(alb, vec3(0.30, 0.59, 0.11));
  alb = mix(alb * min(1.0, 0.13 / max(la, 1e-3)), clamp(la, 0.03, 0.13) * mix(vec3(0.72, 1.18, 0.38), vec3(0.66, 1.16, 0.62), u_woods.w), 0.62);
  // no two trees quite the same green
  alb *= mix(vec3(0.72, 0.80, 0.80), vec3(1.36, 1.18, 0.95), fract(T.id * 7.31)) * mix(1.0, 0.45 + 1.25 * (ruffle + 0.45), rag);
  float hgt = clamp((p.z - demH(p.xy)) / max(u_woods.y * 0.75, 1e-4), 0.0, 1.0);
  float deep = mix(0.16, 1.0, smoothstep(0.18, 0.95, hgt));           // light doesn't get down between the crowns
  float trunk = (1.0 - smoothstep(0.0006, 0.0010, T.trunk)) * (1.0 - smoothstep(0.16, 0.24, hgt)) * rag;
  alb = mix(alb, vec3(0.050, 0.048, 0.036), trunk);
  deep = mix(deep, 0.34, trunk);
  vec2 cl = cloudLight(p);
  vec3 sun = lightColor(p.z + u_elev), dome = skyDome();
  float sh = cl.x * demSunlit(p, n, u_light, max(foot, 0.03));
  // leaves let a third of the light through: a crown against the sun glows at its edge
  float back = pow(max(dot(rd, u_light), 0.0), 3.0) * 0.55;
  float lit = max(dot(n, u_light), 0.0) * 0.8 + 0.2 * max(u_light.z, 0.0) + back;
  vec3 E = sun * (lit * sh * deep + max(u_light.z, 0.0) * (max(cl.y - cl.x, 0.0) * 0.8 + u_bounce * (0.4 + 0.6 * deep))) + dome * PI * (0.5 + 0.5 * n.z) * deep * mix(u_leak + 0.03, 1.0, cl.y);
  alb = mix(alb, vec3(0.75, 0.78, 0.82), u_snow * 0.75 * smoothstep(0.35, 0.8, n.z + 0.3 * ruffle));
  vec3 col = alb * E / PI;
  if (u_flash[0].w > 0.001) col += alb * flashOnGround(p, n);
  return hazed(col * u_lift, ro, rd, t);
}

// the ground where the ray meets it, t along the ray
vec3 groundColor(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  // the slope, measured over a texel (or a pixel, when that is larger) each way: smooth, not faceted
  float foot = t * u_pix;
  float e = max(2.0 * u_demHalf[demLayer(p.xy)] / u_demInfo.x, foot);
  vec3 n = normalize(vec3(demH(p.xy - vec2(e, 0), foot) - demH(p.xy + vec2(e, 0), foot),
                          demH(p.xy - vec2(0, e), foot) - demH(p.xy + vec2(0, e), foot), 2.0 * e));
  float steep = smoothstep(0.16, 0.42, 1.0 - n.z);          // from about 33 degrees
  // texture finer than the grid, close up: in the shading only, the outline stays the measured ground
  float close = 1.0 - smoothstep(0.004, 0.03, foot);
  if (close > 0.0) {
    float g0 = fbm2(p.xy * 9.0, 3);
    vec2 g = vec2(fbm2(p.xy * 9.0 + vec2(0.35, 0.0), 3), fbm2(p.xy * 9.0 + vec2(0.0, 0.35), 3)) - g0;
    n = normalize(n + vec3(-g, 0.0) * close * (0.35 + 1.4 * steep));
  }
  vec2 ll = lonlat(p.xy);
  vec2 tuv = vec2((ll.x + 180.0) / 360.0, (90.0 - ll.y) / 180.0);
  vec3 tex = imagery(tuv);
  vec2 cl = cloudLight(p);
  vec3 sun = lightColor(p.z + u_elev);
  vec3 dome = skyDome();
  // The sea: ground at sea level that the imagery doesn't show as land (basins below sea level are land).
  // Dark from above, a mirror of the sky toward the horizon, with the sun's glitter on it.
  float asl = (demH(p.xy) + u_demInfo.w * dot(p.xy, p.xy)) / max(u_demInfo.z, 1e-3) - u_demSea;
  bool land = max(tex.r, tex.g) > tex.b + 0.06 && tex.r + tex.g + tex.b > 0.54;
  if (asl < 0.0008 && !land) {
    float fres = 0.02 + 0.6 * pow(1.0 - clamp(-rd.z, 0.0, 1.0), 5.0);       // (waves keep it short of a perfect mirror)
    // (waves near enough to see tilt the mirror; the rest are a roughness)
    float wv = 1.0 - smoothstep(0.0008, 0.012, foot);
    vec2 wt = vec2(0.0);
    if (wv > 0.0) {
      float w0 = fbm2(p.xy * vec2(70.0, 120.0) + u_clock * 0.02, 3);
      wt = vec2(fbm2(p.xy * vec2(70.0, 120.0) + vec2(0.4, 0.0) + u_clock * 0.02, 3), fbm2(p.xy * vec2(70.0, 120.0) + vec2(0.0, 0.4) + u_clock * 0.02, 3)) - w0;
    }
    vec3 wn = normalize(vec3(-wt * 0.5 * wv, 1.0));
    vec3 refl = reflect(rd, wn);
    vec3 mirror = skyColor(normalize(vec3(refl.xy, max(refl.z, 0.03)))) * mix(0.35, 1.0, cl.y);
    vec3 sea = vec3(0.008, 0.026, 0.05) * (sun * max(u_light.z, 0.0) * (cl.x + 0.5 * (cl.y - cl.x)) / PI + dome * cl.y) * 4.0 + mirror * fres * 0.8;
    // the sun's road on the water: every wave that happens to face right flashes it (Cox and Munk's slopes)
    if (u_light.z > -0.01) {
      vec3 hv = normalize(normalize(vec3(u_light.xy, max(u_light.z, 0.004))) - rd);
      float t2 = dot(hv.xy - wn.xy * hv.z, hv.xy - wn.xy * hv.z) / max(hv.z * hv.z, 1e-3), sg = 0.022;
      float glint = exp(-t2 / sg) / (3.1416 * sg) / (4.0 * max(-rd.z, 0.02) * pow(max(hv.z, 0.05), 4.0));
      float f2 = 0.02 + 0.98 * pow(1.0 - clamp(dot(-rd, hv), 0.0, 1.0), 5.0);
      sea += sun * cl.x * min(glint * f2, 6.0) * 0.30;
    }
    return hazed(sea, ro, rd, t);
  }
  vec3 alb = albedoOf(tex);
  float grain = fbm2(p.xy * 1.7, 3);
  float slant = clamp(dot(-rd, n), 0.03, 1.0);
  vec4 pic = landAt(p.xy, foot / sqrt(slant), normalize(rd.xy + 1e-6) * foot / slant);
  float real = pic.a;
  // land the imagery paints as sea (its texels are 10 km wide: small islands, the shore) takes an earth tone
  alb = mix(alb, vec3(0.085, 0.095, 0.055), clamp((tex.b - max(tex.r, tex.g)) * 6.0, 0.0, 1.0));
  alb *= 0.75 + 0.5 * grain;
  // steep ground is bare rock
  alb = mix(alb, vec3(0.2, 0.185, 0.165) * (0.7 + 0.7 * grain), steep * 0.7);
  // where there are pictures of the land, that is its colour (they run dark: lifted to what the ground reflects)
  if (real > 0.0) alb = mix(alb, 1.0 - exp(-2.2 * pic.rgb / max(real, 1e-3)), real);
  if (close > 0.0) alb *= mix(1.0, 0.72 + 0.56 * fbm2(p.xy * 37.0, 3), close);     // fields and woods underfoot
  // what the pictures are too coarse for on a slope: ribs of rock and scree running down it
  float ribs = steep * (1.0 - smoothstep(0.006, 0.03, foot));
  if (ribs > 0.0) {
    // (two sets, one for slopes facing east or west and one for north or south, blended by which way this one faces.
    // One set turned with the slope would be drawn into rings wherever the slope turns.)
    vec2 w = pow(abs(n.yx) + 1e-4, vec2(3.0)), wr = p.yx * 6.0;
    w /= w.x + w.y;
    vec2 k = vec2(0.5), d = vec2(0.0);
    if (w.x > 0.03) { vec2 q = vec2(p.x * 70.0, p.z * 26.0) + wr; k.x = fbm2(q, 4); d.x = fbm2(q + vec2(0.5, 0.0), 3) - k.x; }
    if (w.y > 0.03) { vec2 q = vec2(p.y * 70.0 + 31.7, p.z * 26.0) + wr; k.y = fbm2(q, 4); d.y = fbm2(q + vec2(0.5, 0.0), 3) - k.y; }
    alb *= mix(1.0, 0.42 + 1.25 * dot(k, w), ribs);
    n = normalize(n + vec3(d * w * 1.6 * ribs, 0.0));
  }
  // The clearing round the viewer: too close for the pictures (their texels are metres wide), so it takes their
  // colour over a wide patch and its texture from here: drifts, tussocks and blades, finer the nearer.
  float near = u_woods.x * (1.0 - smoothstep(0.0012, 0.0070, foot)) * (1.0 - smoothstep(0.20, 0.42, length(p.xy)));
  if (near > 0.0) {
    vec4 wide = landAt(p.xy, 0.075, vec2(0.0));
    vec3 field = mix(alb, 1.0 - exp(-2.2 * wide.rgb / max(wide.a, 1e-3)), wide.a);
    float lf = dot(field, vec3(0.30, 0.59, 0.11)), veg = smoothstep(-0.05, 0.12, (field.g - 0.55 * field.r - 0.45 * field.b) / (lf + 0.004));
    field = mix(field, clamp(lf, 0.045, 0.16) * mix(vec3(1.05, 1.0, 0.70), vec3(0.95, 1.16, 0.46), veg), 0.7);
    float drift = fbm2(p.xy * 60.0, 3), tuss = fbm2(p.xy * 640.0 + drift * 4.0, 3), blade = vnoise(vec2(p.x + p.y, p.y - p.x) * 4200.0);
    float fine = 1.0 - smoothstep(0.0003, 0.0016, foot);
    field *= mix(vec3(0.80, 0.88, 0.80), vec3(1.30, 1.16, 1.02), smoothstep(0.25, 0.70, drift)) * (0.66 + 0.76 * tuss) * mix(1.0, 0.78 + 0.44 * blade, fine);
    alb = mix(alb, field, near);
    vec2 tg = vec2(fbm2((p.xy + vec2(0.0005, 0.0)) * 640.0 + drift * 4.0, 3), fbm2((p.xy + vec2(0.0, 0.0005)) * 640.0 + drift * 4.0, 3)) - tuss;
    n = normalize(n + vec3(-tg * 1.3 * smoothstep(-0.05, 0.45, u_light.z), 0.0) * near);
  }
  alb = mix(alb, vec3(0.8, 0.83, 0.87), u_snow * smoothstep(0.35, 0.75, n.z));
  float sh = cl.x * demSunlit(p, n, u_light, max(e, foot));
  if (u_woods.x > 0.0 && foot < 0.004) {          // the floor of a wood
    float fade = 1.0 - smoothstep(0.002, 0.004, foot);
    Tree S = treeAt(p.xy + u_light.xy / max(u_light.z, 0.25) * 0.008, max(foot, 0.0004));
    sh *= 1.0 - 0.85 * fade * smoothstep(0.05, 0.35, S.top / u_woods.y);
    alb *= 1.0 - 0.45 * fade * S.cover;
  }
  // direct sun on the slope, the sun's light diffused down through cloud, and the sky (less of it seen from a
  // valley floor than from a ridge, and less again under a deck)
  float open = clamp(1.0 + 2.2 * (p.z - demH(p.xy, max(8.0 * e, 1.5))), 0.6, 1.12);
  vec3 E = sun * (max(dot(n, u_light), 0.0) * sh + max(u_light.z, 0.0) * (max(cl.y - cl.x, 0.0) * 0.8 + u_bounce))
         + dome * PI * (0.5 + 0.5 * n.z) * open * mix(u_leak + 0.03, 1.0, cl.y);
  vec3 col = alb * E / PI * u_lift;
  if (u_flash[0].w > 0.001) col += alb * flashOnGround(p, n);
  // city lights at night: warm points scattered through the lit area, not a glowing sheet
  if (u_night > 0.005) {
    float lit = pow(textureLod(u_nightTex, tuv, 0.0).r, 2.2);
    float pts = smoothstep(0.58, 0.82, fbm2(p.xy * 9.0, 3)) * (0.4 + 0.6 * smoothstep(0.3, 0.7, fbm2(p.xy * 1.3 + 7.0, 2)));
    col += vec3(1.0, 0.62, 0.32) * lit * (0.004 + 0.11 * pts) * u_night * u_rampK;      // (as bright on screen whatever the exposure)
  }
  return hazed(col, ro, rd, t);
}

// the sky in a direction: air, sun and moon, and at night the Milky Way and the unresolved starlight (the stars
// themselves are drawn as points)
vec3 skyAt(vec3 rd, vec2 ndc) {
  vec3 col = skyColor(rd) + discs(rd);
  if (u_starVis > 0.003) {
    vec3 sd = u_stylize > 0.5 ? normalize(u_starCam * vec3(ndc * vec2(u_res.x / u_res.y, 1.0) * 0.55, 1.0)) : rd;
    if (sd.z > -0.02) {
      vec3 eq = u_eqInv * sd;
      vec2 muv = vec2(fract(atan(eq.y, eq.x) / (2.0 * PI)), 0.5 - asin(clamp(eq.z, -1.0, 1.0)) / PI);
      float ext = exp(-0.25 / max(sd.z + 0.04, 0.03));
      // (explicit level: the wrap of right ascension would otherwise pick the smallest mip along a seam)
      float lod = max(0.0, log2(u_pix * (u_stylize > 0.5 ? 0.55 : 1.0) * u_milkyW / (2.0 * PI)));
      vec3 mw = textureLod(u_milky, muv, lod).rgb;
      mw = mix(vec3(dot(mw, vec3(0.2126, 0.7152, 0.0722))), mw, 0.62);   // the photograph's colour, a little calmer to the eye
      col += mw * mw * (0.35 + 0.65 * mw) * u_milkyK * u_starVis * ext;     // display colour back to light
    }
  }
  return col;
}

void main() {
  vec2 ndc = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  vec3 rd = rayDir(ndc);
  vec3 ro = u_camPos;
  float tHit = -1.0;
  bool face = false;
  // side view: everything in front of the cut plane is removed; looking at the plane below the
  // ground shows the earth's cut face
  float tCut = 0.0;
  if (u_cut.w > 0.5) {
    float den = dot(rd.xy, u_cut.xy);
    if (den > 1e-6) {
      tCut = (u_cut.z - planeDist(ro.xy)) / den;
      vec3 pc = ro + rd * tCut;
      if (tCut > 0.0 && pc.z < demH(pc.xy)) { tHit = tCut; face = true; }
    }
  }
  vec3 col;
  float depth;
  if (face) {
    vec3 p = ro + rd * tHit;
    float below = demH(p.xy) - p.z;
    // soil over rock, with faint strata; a lit rim of ground along the top
    vec3 soil = vec3(0.060, 0.042, 0.030), rock = vec3(0.026, 0.022, 0.021);
    vec3 earth = mix(soil, rock, smoothstep(0.02, 0.35, below));
    float strata = 0.85 + 0.15 * sin((p.z + fbm2(p.xy * 0.4, 2) * 0.06) * 140.0);
    vec3 sun = lightColor(u_elev), dome = skyDome();
    vec3 lit = sun * max(u_light.z, 0.0) * 0.12 + dome * 4.5 + vec3(0.004);
    col = earth * strata * lit;
    vec2 ll = lonlat(p.xy);
    vec3 grass = albedoOf(imagery(vec2((ll.x + 180.0) / 360.0, (90.0 - ll.y) / 180.0)));
    vec2 cl = cloudLight(vec3(p.xy, demH(p.xy)));
    col = mix(col, grass * (sun * max(u_light.z, 0.0) * (cl.x + 0.8 * max(cl.y - cl.x, 0.0)) + dome * PI * cl.y) / PI, smoothstep(0.012, 0.0, below));
    col = hazed(col, ro, rd, tHit);
    depth = tHit;
  } else {
    tHit = demTrace(ro, rd, max(tCut, 0.0), u_far, u_pix);
    float tw = u_woods.x > 0.0 ? woodsTrace(ro, rd, tHit > 0.0 ? tHit : u_far) : -1.0;
    if (tw > 0.0) {
      col = woodsColor(ro, rd, tw); depth = tw;
    }
    else if (tHit > 0.0) {
      col = groundColor(ro, rd, tHit); depth = tHit;
      // The side view draws its air thin, so the scene on the table stays crisp; but seen from the diagram's
      // height the country beyond would then run on to a hard, dark horizon half way up the picture. Far
      // past the back of the table it goes over instead into the backdrop it meets there.
      if (u_stylize > 0.0 && u_cut.w > 0.5) {
        float den = dot(rd.xy, u_cut.xy);
        float away = den > 1e-6 ? u_stylize * smoothstep(150.0, 500.0, tHit - (u_slab.x - dot(ro.xy, u_cut.xy)) / den) : 0.0;
        if (away > 0.0) col = mix(col, skyAt(normalize(vec3(rd.xy, max(rd.z, 0.0))), ndc), away);
      }
    }
    else {
      col = skyAt(rd, ndc);
      depth = u_far;
      // (low down, most of what shines is the air of the last few dozen kilometres: under a wide deck it is in shade)
      if (u_stylize < 0.01 && rd.z < 0.16) col = mix(col, hazed(col, ro, rd, 55.0), smoothstep(0.16, 0.07, rd.z));
      if (u_lid.x > 0.0) col = mix(col, vec3(u_lid.z), u_lid.x * (1.0 - smoothstep(u_lid.y * 0.9, u_lid.y * 1.7, rd.z)));
      // a skyline this ray cleared by less than a pixel covers part of the pixel: no stair-steps against the
      // sky. Its colour is the slope facing the camera, a texel and a half short of the crest.
      if (gEdgeCov > 0.0) {
        float tEdge = gEdgeT, cov = gEdgeCov;
        vec3 pc = ro + rd * tEdge;
        float back = 3.0 * u_demHalf[demLayer(pc.xy)] / u_demInfo.x;
        col = mix(col, groundColor(ro, rd, max(tEdge - back, tEdge * 0.5)), cov);
        if (cov > 0.5) depth = tEdge;
      }
    }
  }
  o = vec4(max(col, vec3(0.0)), 1.0);
  oDepth = vec4(depth, 0.0, 0.0, 1.0);
}`;

// stars, drawn as points over the sky
export const STAR_VS = /* glsl */ `#version 300 es
in vec3 a_dir;   // equatorial unit vector
in vec2 a_mt;    // magnitude, colour temperature (K)
uniform mat4 u_vp;
uniform mat3 u_eq;   // equatorial -> local (x east, y north, z up) for this place and time
uniform vec3 u_camPos;
uniform float u_dpr;
uniform float u_vis;
uniform float u_twinkle;     // seconds
uniform vec3 u_iwb;          // what undoes the picture's white balance (starlight is white to an eye used to the dark)
out vec3 v_col;
out float v_a;
out float v_big;
vec3 starColor(float t) {
  t = clamp(t, 2500.0, 25000.0) / 100.0;
  vec3 c;
  c.r = t <= 66.0 ? 1.0 : clamp(1.293 * pow(t - 60.0, -0.1332), 0.0, 1.0);
  c.g = t <= 66.0 ? clamp(0.390 * log(t) - 0.6318, 0.0, 1.0) : clamp(1.1298 * pow(t - 60.0, -0.0755), 0.0, 1.0);
  c.b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : clamp(0.5432 * log(t - 10.0) - 1.1962, 0.0, 1.0));
  return mix(vec3(1.0), c, 0.8);
}
void main() {
  vec3 d = u_eq * a_dir;
  gl_Position = u_vp * vec4(u_camPos + d * 3000.0, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;   // on the far plane, never clipped by it
  float m = a_mt.x;
  // fainter stars drown in haze near the horizon, where the air also makes them twinkle
  float ext = exp(-0.25 / max(d.z + 0.03, 0.03));
  float tw = 1.0 + 0.22 * (1.0 - smoothstep(0.1, 0.7, d.z)) * sin(u_twinkle * (3.0 + fract(a_dir.x * 91.7) * 5.0) + a_dir.y * 311.0);
  // Each magnitude is 2.5 times fainter than the last; an eye squeezes that to about 1.6. The bright ones are
  // drawn larger as well, with a glow, and past the catalogue the faint stars of milkyway.js are fine, dim
  // points that crowd the Milky Way.
  float faint = max(m - 6.5, 0.0);
  v_a = min(1.75 * pow(10.0, -0.205 * (m - 1.0)), 4.0) * u_vis * ext * step(0.0, d.z) * tw;
  v_col = starColor(a_mt.y) * u_iwb;
  v_big = 1.0 - smoothstep(0.5, 2.6, m);
  gl_PointSize = (m < 6.5 ? clamp(4.6 - 0.85 * m, 1.7, 7.0) * (1.0 + 1.5 * v_big) : mix(2.0, 1.7, min(faint / 4.0, 1.0))) * u_dpr;   // (smaller sprites lose their light to the falloff)
}`;

export const STAR_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_depth;
uniform sampler2D u_bgCol;
uniform vec2 u_res;
uniform float u_far;
in vec3 v_col;
in float v_a;
in float v_big;
out vec4 o;
void main() {
  if (texture(u_depth, gl_FragCoord.xy / u_res).r < u_far * 0.99) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  // a bright star is a hot white core in a faint glow of its own colour
  float core = exp(-r2 * mix(3.5, 26.0, v_big)), glow = v_big * 0.10 * exp(-r2 * 4.0) * (1.0 - r2 * 0.5);
  o = vec4((mix(v_col, vec3(dot(v_col, vec3(0.333))), 0.5 * v_big * core) * core * mix(1.0, 1.5, v_big) + v_col * glow) * v_a * 0.16, 0.0);
}`;

// The constellation figures: thin lines between their stars, which stop a little short of them
export const FIGURE_VS = /* glsl */ `#version 300 es
in vec3 a_dir;   // equatorial unit vector
in float a_at;   // 0 at one star .. 1 at the next
uniform mat4 u_vp;
uniform mat3 u_eq;
uniform vec3 u_camPos;
out float v_at;
out float v_up;
void main() {
  vec3 d = u_eq * a_dir;
  gl_Position = u_vp * vec4(u_camPos + d * 3000.0, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
  v_at = a_at; v_up = d.z;
}`;
export const FIGURE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_depth;
uniform vec2 u_res;
uniform float u_far;
uniform vec3 u_col;
in float v_at;
in float v_up;
out vec4 o;
void main() {
  if (texture(u_depth, gl_FragCoord.xy / u_res).r < u_far * 0.99) discard;
  o = vec4(u_col * smoothstep(0.0, 0.12, v_at) * smoothstep(1.0, 0.88, v_at) * smoothstep(-0.01, 0.12, v_up), 0.0);
}`;

// ------------------------------------------------------------------ volumetric clouds
//
// A quarter of the pixels each frame (RESOLVE_FS rebuilds the rest), each ray stepped through the height
// bands that hold anything: long strides through clear air, short ones in cloud, growing with distance.
// A sample is lit by the light volume (optical depth to the sun through everything in the way, and how much
// cloud lies above and below) plus a short march of its own for the shading of its nearest lobes:
//   - sunlight that has scattered once (the phase function: the silver lining toward the sun)
//   - sunlight that has diffused through the cloud: bright where the sun enters, falling off only slowly
//     with depth (two-stream), which is what gives real cumulus their white tops, grey bodies and dark bases
//   - the sky from above and the ground's light from below, each dimmed by the cloud in between
export const CLOUD_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${CLOUD}
${LIGHTVOL}
${BLUE}
uniform vec2 u_res;
uniform highp sampler3D u_occ;   // the most weather anywhere in each cell of 4 voxels a side ...
uniform highp sampler3D u_occ2;  // ... and of 16
uniform vec4 u_occR;             // half a cell of each: across and up (km)
uniform vec2 u_jitter;           // which of the 2x2 full-size pixels this frame's rays go through, and sub-pixel jitter
uniform float u_pixAngle;        // radians per cloud pixel
uniform float u_grain;           // the share of a step the noise is averaged over: less when many rays will be summed
uniform sampler2D u_sceneDepth;
uniform vec2 u_bands[6];
uniform vec4 u_bDrift[6];
uniform vec2 u_bDir[6];
uniform vec2 u_lShift[6];        // how far each band's clouds have drifted since the light was swept through them (km)
uniform int u_nbands;
uniform int u_maxSteps;
uniform int u_lightSteps;
uniform float u_fill;             // how much open sky there is around (0 under an overcast)
uniform float u_far;
uniform float u_zLow;             // the lowest ground, in the weather's heights (cloud resting on the ground reaches down to it)
uniform vec3 u_cityCol;          // light from below at night (city lights on cloud bases)
uniform vec4 u_flash[3];         // lightning: xyz (km, the scene's heights), w intensity ...
uniform float u_flashLen[3];     // ... and how far it reaches straight down (a channel below the cloud's base)
uniform float u_groundAlb;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
vec2 gLShift = vec2(0.0);
// the light swept through the weather, read where this band's clouds were when it was swept
vec4 lightAt(vec3 p, out vec3 below) { return lightVol(vec3(p.xy - gLShift, p.z), below); }

float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5)); }
// droplets: a sharp forward lobe (the glare around the sun through thin cloud), a broad one, a little back
float phaseWater(float c) { return 0.42 * min(hg(c, 0.90), 6.0) + 0.46 * hg(c, 0.55) + 0.12 * hg(c, -0.25); }
// ice: smoother crystals' lobe (the halo is added where it belongs, in the composite)
float phaseIce(float c) { return 0.55 * hg(c, 0.75) + 0.35 * hg(c, 0.35) + 0.10 * hg(c, -0.2); }

const float GAM = 0.11;          // 0.75 (1 - g): how fast diffuse light is turned back by cloud

void main() {
  vec2 frag = (floor(gl_FragCoord.xy) * 2.0 + u_jitter + 0.5);       // in full-size cloud pixels
  vec2 uv = frag / u_res;
  vec3 rd = rayDir(uv * 2.0 - 1.0);
  // (marched in the weather's own heights: distances along the ray are the same in both)
  vec3 ro = toBox(u_camPos);
  float tScene = texture(u_sceneDepth, uv).r;
  float tFar = min(tScene, u_far);
  float tNear = 0.0;
  if (u_cut.w > 0.5) {
    float den = dot(rd.xy, u_cut.xy);
    float num = u_cut.z - dot(ro.xy, u_cut.xy);
    if (abs(den) > 1e-5) {
      float tc = num / den;
      if (den > 0.0) tNear = max(tNear, tc - 3.0 / den); else tFar = min(tFar, tc);
      float ts = (u_slab.x - dot(ro.xy, u_cut.xy)) / den;
      if (den > 0.0) tFar = min(tFar, ts);
    }
    else if (num > 0.0) tFar = -1.0;
  }
  // the cloud box (and the edge values carried on toward the horizon)
  float M = BOX_HALF + 200.0;
  vec3 inv = 1.0 / (rd + vec3(1e-7));
  vec3 t0 = (vec3(-M, -M, min(u_zLow, 0.0)) - ro) * inv, t1 = (vec3(M, M, ZTOP) - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  tNear = max(tNear, max(max(tmin.x, tmin.y), tmin.z));
  tFar = min(tFar, min(min(tmax.x, tmax.y), tmax.z));

  vec3 Lsum = vec3(0.0);
  float T = 1.0, dAcc = 0.0, wAcc = 0.0, halo = 0.0, bow = 0.0, Fsum = 0.0;
  float cosT = dot(rd, u_light);
  float phW = phaseWater(cosT), phI = phaseIce(cosT);
  float phM = 0.6 * hg(cosT, 0.35) + 0.4 / (4.0 * PI);        // light that has scattered a few times: nearly even
  float jit = blueSeq(frag, 0.0);
  float jl = blueSeq(frag, 1.0);
  // lightning, in the weather's heights
  vec4 fls[3];
  for (int k = 0; k < 3; k++) fls[k] = vec4(toBox(u_flash[k].xyz), u_flash[k].w);
  bool anyFlash = u_flash[0].w + u_flash[1].w + u_flash[2].w > 0.001;
  // (the side view cuts the clouds at the same straight plane as the ground, close to the ground: see below)
  float gTop = u_demRange.y * u_demInfo.z - u_zOff + 1.5;
  vec3 dome = skyDome(), rim = skyRim();
  // (a cloud gathers its skylight from all round, horizon and lit neighbours too: paler than the blue overhead)
  dome = mix(dome, vec3(dot(dome, vec3(0.2126, 0.7152, 0.0722))), 0.45);
  float mu0 = max(u_light.z, 0.0);
  // the light the ground sends back up: sunlit and skylit earth (snow far more)
  vec3 ground0 = u_groundAlb * (lightColor(0.0) * mu0 / PI + dome);
  int budget = u_maxSteps;
  float t0m = max(tNear, 0.0);          // steps grow with distance from where the march starts, not from the camera
  // the stretch of the ray inside each band of cloud, and how far there is to march in all
  float bA[6], bC[6];
  float rest = 0.0;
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
  int refs = 0;
  if (tFar > tNear) {
    for (int bi = 0; bi < 6; bi++) {
      if (bi >= u_nbands || budget <= 0 || T < 0.01) break;
      // (nearest band first: from above, that is the highest)
      int b = rd.z < 0.0 ? u_nbands - 1 - bi : bi;
      float a = bA[b], c = bC[b];
      if (c <= a) continue;
      rest -= c - a;                      // (now: what lies beyond this band)
      gDrift = u_bDrift[b]; gDir = u_bDir[b]; gLShift = u_lShift[b];
      float t = a, empty = 0.0, cap = 1e3, skin = 0.0, rainy = 0.0, gap = 0.0;
      // the last place known to be clear, and the nearer end of a stretch being searched for a cloud's edge
      float lo = a, hi = -1.0;
      int nref = 0;
      for (int i = 0; i < 160; i++) {
        if (budget <= 0 || T < 0.01 || t >= c) break;
        budget--;
        // Steps: 45 m plus 1.1 % of the distance marched, and never much finer than a pixel is wide there.
        // Through air with no weather in it, strides as long as the weather's own grain allows; through the
        // clear air between clouds, as far as the nearest cloud can be; and inside cloudy air, until the ray
        // is well into a cloud, short ones: the lit skin of a cloud is where its look is decided.
        float base = max(0.045 + 0.011 * (t - t0m), 1.2 * t * u_pixAngle);
        float stride = empty > 1.5 ? max(2.6, min(0.6, 0.2 / max(abs(rd.z), 0.05)) / base) : 1.0;
        float nat = min(max(base * (skin > 0.0 ? mix(1.0, 0.45 + 0.55 * (1.0 - T), skin) : max(stride, 1.0 + rainy)), gap), cap);
        // A ray has only so many steps. One that is using them up (a long way through thin cloud, or through
        // a field of cumulus without meeting one) lengthens its stride so that they last to the far end:
        // what lies there is then drawn more softly, but it is drawn.
        float starve = (1.0 - smoothstep(0.35, 0.7, float(budget) / float(u_maxSteps))) * (rest + c - t) / float(budget + 1);
        float dt = min(max(nat, starve), c - t + 1e-4);
        // (searching: the middle of the stretch between clear air and cloud)
        float ts = hi > 0.0 ? 0.5 * (lo + hi) : t + dt * jit;
        vec3 p = ro + rd * ts;
        // (the noise is read no finer than the steps can follow: a sample stands for its whole step)
        gFoot = max(max(ts * u_pixAngle, u_grain * (hi > 0.0 ? min(dt, hi - lo) : dt)), 0.006);
        vec3 uvw; float fade;
        vec4 w1 = weather1(p, uvw, fade);
        float precip = wcDecode(w1.g);
        float cov = w1.r * fade;
        // side view: the slab's front and back are not planes but wander by a kilometre or two, and clouds
        // there are cut clean through, whole: what faces the viewer is a cloud's own inside, lit as cloud,
        // along a surface no straighter than the cloud's
        float cutF = 1.0;
        if (u_cut.w > 0.5) {
          // (... except near the ground, which the view cuts along the straight plane: there the cloud is cut
          // along it too, so fog, low cloud and rain meet the ground's cut face instead of hanging out over
          // nothing in front of it or standing back from it)
          float wander = textureLod(u_noise, vec3(p.xy / 25.6, 0.5), 1.0).a - 0.48;
          if (p.z < gTop) wander *= smoothstep(0.08, 1.3, p.z - (demH(p.xy) - u_zOff));
          float pd = planeDist(p.xy) + wander * 4.5;
          cutF = smoothstep(-0.3, 0.3, pd - u_cut.z) * (1.0 - smoothstep(u_slab.x - min(u_slab.y, 1.5), u_slab.x, pd));
          if (cutF < 0.01) { cov = 0.0; precip = 0.0; }
        }
        float dm = u_mammatus > 0.01 ? mammatusDensity(p) * cutF : 0.0;
        bool weather = !(cov < 0.01 && precip < 1e-4 && dm <= 0.0);
        float se = 0.0, d = 0.0, sCloud = 0.0, sMam = 0.0, sc = 0.0, sr = 0.0, ss = 0.0, water = 0.0, h = 0.0;
        float fillC = 0.0, thickV = 1.0, overV = 0.0;
        vec4 w2 = vec4(0.0);
        if (weather) {
          w2 = texture(u_w2, uvw);
          d = cloudDensity(p, cov, w1, w2, 1.0, h) * cutF;
          // (how much of this sample's footprint has cloud in it at all: see the transmittance below)
          fillC = clamp(gFill, 0.0, 1.0);
          thickV = gThick; overV = gOver;
          // (how far off the nearest cloud can be, when there is none here; a ray climbing or sinking through
          // a layer meets its base or top sooner than that)
          gap = d > 0.0 || cov < 0.01 ? 0.0 : min(gGap, 0.1 * (w1.a - w1.b) * ZTOP / max(abs(rd.z), 0.05));
          water = wcDecode(w2.r);
          sCloud = cloudSigma(d, water); sMam = dm * 16.0 * u_ext;
          sc = sCloud + sMam;
          if (precip > 1e-4) {
            // curtains with ragged edges: the model's amounts fade over a 3 km cell, noise in the (logarithmic)
            // amount keeps a shaft from having straight walls
            float rn = sat((textureLod(u_noise, vec3((p.xy - trail(p.z) - gDrift.xy) / 6.4, p.z / 12.8) + vec3(0.13, 0.57, 0.91), lodOf(6.4)).r - 0.54) / 0.35);
            float pe = exp2(min((rn - 0.5) * 5.5, 0.6)) * cutF * fade;
            if (w2.a < 0.92) sr = precip * (1.0 - w2.a) * pe * 0.9 * (0.5 + 0.9 * precipStreak(p, 0.0));
            if (w2.a > 0.08) ss = precip * w2.a * pe * 9.0 * (0.3 + 1.1 * precipStreak(p, 1.0));
          }
          // (heavy snow really does hide everything past a few hundred metres; held to about a kilometre, so
          // there is still a place to look at)
          float sp = (sr + ss) * 2.5;
          float held = 1.0 / (1.0 + sp / 3.6);
          sr *= held; ss *= held;
          se = sc + (sr + ss) * u_ext * 2.5;
        }
        bool hit = se >= 2e-3;
        if (hi > 0.0) {
          // searching for the edge: halve the stretch, three times; then march on from its clear end
          if (hit) hi = ts; else lo = ts;
          nref++;
          if (nref >= 3) { t = lo; hi = -1.0; empty = 0.0; gap = 0.0; skin = cov >= 0.01 ? gHeap : skin; }
          continue;
        }
        if (!hit) {
          lo = ts;
          if (!weather) {
            cap = 1e3; skin = 0.0; rainy = 0.0; gap = 0.0;
            // nothing here: nor, by the coarse maps, for half a cell around? Then stride straight across that
            float safe = 0.0;
            if (texture(u_occ2, uvw).r < 0.0079) safe = min(u_occR.z / max(length(rd.xy), 1e-3), u_occR.w / max(abs(rd.z), 1e-3));
            else if (texture(u_occ, uvw).r < 0.0079) safe = min(u_occR.x / max(length(rd.xy), 1e-3), u_occR.y / max(abs(rd.z), 1e-3));
            if (ts + safe > t + dt) { t = ts + safe; lo = t; empty = 0.0; continue; }
            empty += 1.0;
          }
          else {
            // (cloudy air, a gap in it)
            empty = 0.0;
            // a thin layer is not stepped over: at least three samples through it (it would sparkle otherwise)
            cap = cov >= 0.01 ? max(0.3 * (w1.a - w1.b) * ZTOP, 0.5 * base) : 1e3;
            rainy = cov < 0.01 ? 1.0 : 0.0;          // (falling rain alone is smooth: twice the stride)
            skin = cov >= 0.01 ? gHeap : 0.0;
          }
          t += dt;
          continue;
        }
        // Come upon cloud at the end of a long step: where in that step it began is anyone's guess, and a
        // sample that lands deep inside shows none of the cloud's lit face. Go back and find its edge.
        if (ts - lo > 1.8 * base && refs < 4 && sCloud > 0.0) { hi = ts; nref = 0; refs++; continue; }
        empty = 0.0;
        cap = cov >= 0.01 ? max(0.3 * (w1.a - w1.b) * ZTOP, 0.5 * base) : 1e3;
        rainy = cov < 0.01 ? 1.0 : 0.0;
        skin = cov >= 0.01 ? gHeap : 0.0;
        gap = 0.0;
        lo = ts + dt * (1.0 - jit);

        // ---- light
        // The cloud between here and the light, at its real shape: a few steps, each longer than the last (from
        // ten metres to a few hundred), seen ever more coarsely. This is what gives a cloud its form: lobes that
        // shade one another, a lit flank and a dark one. Beyond their reach the light volume takes over.
        float tauL = 0.0, reach = 0.25;
        // (Thin cloud casts no shade on itself worth marching for, and a sheet has less form than a heap.)
        int nl = sc < 2.5 || gFoot > 0.6 ? 0 : (gHeap > 0.4 ? u_lightSteps : 2);
        if (nl > 0) {
          float f0 = gFoot, s0 = 0.0, s1 = nl == 2 ? 0.17 + 0.05 * jl : max(0.022 + 0.010 * jl, 0.4 * f0), grow = nl == 2 ? 3.0 : 2.35;
          for (int k = 0; k < 6; k++) {
            if (k >= nl) break;
            float sm = mix(s0, s1, 0.35 + 0.3 * jl), h2;
            gFoot = max(f0 * 0.7, 0.10 * sm);
            tauL += cloudSigma(cloudDensity(p + u_light * sm, cov, w1, w2, k < 3 ? 1.0 : 0.0, h2), water) * (s1 - s0);
            s0 = s1; s1 *= grow;
          }
          gFoot = f0;
          reach = s0;
        }
        vec3 lw, lw0;
        vec4 lv = lightAt(p + u_light * reach, lw);
        // (the cloud overhead and underfoot are read here, not out where the light comes from)
        float ctot = columnTau(p.xy - gLShift);
        float tauUp = min(lightAt(p, lw0).y, ctot), tauDn = max(ctot - tauUp, 0.0);
        vec3 Fs = lightColor(p.z + u_elev);
        float ice = w2.g;
        float ph1 = mix(phW, phI, ice);
        // how much light has been scattered more than once here: none in a thin veil, all of it in a cumulus
        float thick = 1.0 - exp(-0.5 * (tauUp + tauDn + tauL));
        vec3 sunTerm = vec3(0.0);
        // (a shred of scud stands in the light the deck above lets down: its own thickness over the sample,
        // which the light volume is too coarse to hold, shades its underside)
        float ownShade = overV > 0.0 ? 1.0 / (1.0 + 1.3 * GAM * sCloud / max(fillC, 0.2) * overV) : 1.0;
        for (int k = 0; k < 2; k++) {
          float wgt = k == 0 ? u_sunAbove : 1.0 - u_sunAbove;
          if (wgt < 0.004) continue;
          // what the beam has met on its way here, and how deep in its own cloud the sample is
          float beam = (k == 0 ? lv.x : lw.x) + tauL;
          // (in a sheet, the cloud between here and the light is as much thicker or thinner than the light
          // volume's even layer as the sheet is just here: dark under its cells, bright along the seams)
          float depth = ((k == 0 ? lv.z : lw.y) + tauL) * thickV;
          // a light below the horizon enters through the cloud's base, so "beyond" is the cloud above
          float beyond = k == 0 ? tauDn : tauUp;
          float direct = exp(-beam);
          // two-stream: 1 where the light enters, 1 / (1 + GAM tau) on the far side of the whole cloud
          // (other clouds' shade falls on the whole of this one)
          float shade = 1.0 / (1.0 + GAM * (k == 0 ? lv.a : lw.z));      // (what a deck above lets through, diffused)
          float slant = mix(mix(0.42, 0.66, gHeap), 1.0, mu0);            // towers and flanks catch a low sun that flat tops don't
          // (in a heap the near cloud counts for more than that: light that enters a lobe leaks out of its sides
          // long before it has crossed it, so a lobe's far side is far darker than a slab as thick would be)
          float far = mix(depth, (k == 0 ? lv.z : lw.y) * thickV, gHeap);
          float form = mix(1.0, 0.60 * exp(-0.33 * tauL) + 0.38 * exp(-0.09 * tauL) + 0.25 * exp(-0.02 * tauL), gHeap);
          float diffuse = (1.0 + GAM * beyond) / (1.0 + GAM * (far + beyond)) * form;
          // Light also comes straight down from the cloud's top, which under a low sun is a far shorter way
          // through a wide deck than back along the beam (but the top catches that sun at a glancing angle).
          if (k == 0) diffuse = max(diffuse, mix(1.0, 0.55, gHeap) * max(mu0, 0.06) / slant * (1.0 + GAM * tauDn) / (1.0 + GAM * ((tauUp + tauL) * thickV + tauDn)));
          diffuse *= shade * ownShade;
          float few = exp(-0.28 * depth) * shade;
          sunTerm += wgt * (ph1 * direct + thick * (phM * 0.55 * few + slant * diffuse * mix(0.22, 0.30, few)));
        }
        // sky from above, the ground's light from below; each crosses the cloud between diffusely
        float den = 1.0 + GAM * (tauUp * thickV + tauDn);
        // (the ground under a whole deck gets only what the deck lets through; under a broken sky, sun between the clouds)
        vec3 amb = (dome * (1.0 + GAM * tauDn) * ownShade + ground0 / (1.0 + GAM * mix(1.0, 0.6, u_fill) * ctot) * (1.0 + GAM * tauUp * thickV)) / den;
        // the horizon's glow on the flanks of anything thin enough to see sideways through
        amb += rim * 0.25 * (1.0 - thick);
        // The face of a cloud that we see is turned toward us, and so toward the sky behind us: its fill light.
        amb += mix(rim, dome, 0.5) * (0.55 * u_fill / (1.0 + GAM * 2.0 * -log(max(T, 1e-3))));
        // city lights on the cloud base at night
        amb += u_cityCol * (1.0 + GAM * tauUp) / den;
        vec3 inScatter = Fs * sunTerm + amb;
        // droplets and crystals scatter nearly all the light that meets them; rain and snow a little less
        float albedo = sc * 0.999 + (sr * 0.62 + ss * 0.9) * u_ext * 2.5;
        vec3 S = albedo * inScatter;
        // What gets through this step. A sample at a cloud's edge stands for a footprint that is part cloud,
        // part clear air: light passes the clear part untouched and meets the cloud's own density in the rest.
        // (Taken as an even haze of the mean density instead, any trace of a dense cloud is opaque, so an edge
        // is drawn solid or not at all from one ray to the next: the sparkle around every cumulus.)
        float Tc = fillC > 0.996 ? exp(-sCloud * dt) : (fillC > 0.004 ? 1.0 - fillC + fillC * exp(-sCloud / fillC * dt) : 1.0);
        float Tr = Tc * exp(-(se - sCloud) * dt);
        Lsum += T * (1.0 - Tr) * S / se;
        // Lightning: light from the channel, diffused by the droplets around it, so a flash blooms through
        // the cloud's own structure: blinding beside the channel, a glow through the whole storm. It is kept
        // apart from the rest (oEx.a): the picture is built up over many frames, a flash lasts a few, and the
        // composite adds this frame's flash light straight in.
        if (anyFlash) {
          float fl = 0.0;
          for (int k = 0; k < 3; k++) {
            if (fls[k].w < 0.001) continue;
            float fd = length(p - vec3(fls[k].xy, clamp(p.z, fls[k].z - u_flashLen[k], fls[k].z)));
            fl += fls[k].w * (1.0 / (1.0 + fd * fd * 1.6) + 0.06 * exp(-fd * 0.3));
          }
          Fsum += T * (1.0 - Tr) * albedo / se * fl;
        }
        // what the halo and the rainbow need: thin, sunlit ice and rain on this ray
        float sunT = exp(-(mix(lw.x, lv.x, u_sunAbove) + tauL));
        halo += T * cloudSigma(d, water) * dt * smoothstep(0.55, 0.95, ice) * sunT;
        bow += T * sr * u_ext * 2.5 * dt * sunT;
        float w = T * (1.0 - Tr);
        dAcc += ts * w; wAcc += w;
        T *= Tr;
        t += dt;
      }
    }
  }
  // aerial perspective over the clouds. (Where there is none the distance is the ground's behind it, not
  // "infinitely far": scaled up next to real cloud, that would haze the cloud's edge to sky brightness and
  // draw a bright rim along every ridge standing in front of a storm.)
  float dc = wAcc > 1e-4 ? dAcc / wAcc : min(tScene, u_far);
  // (the march stops at 1 % left: that last 1 % is taken as none, or the sun's disc, a hundred thousand
  // times the sky, would still show as a point through a thundercloud)
  T = clamp((T - 0.01) / 0.99, 0.0, 1.0);
  o = vec4(Lsum, T);
  oEx = vec4(dc, halo, bow, Fsum * 0.012);
}`;

// ------------------------------------------------------------------ temporal reconstruction
//
// The cloud pass fills one pixel of every 2x2 block each frame. Here the full-size image is rebuilt: a
// pixel that was just marched is averaged into what that pixel has gathered so far; the others are carried
// over from the last frame, found where they were then (the camera may have moved, and the cloud has
// drifted with its wind), and kept within what the new low-resolution picture allows so nothing can smear
// or ghost.
//
// One ray through a cloud is a noisy measure of it (where along its step the sample fell decides how deep in
// the cloud's lit skin it landed). So each pixel keeps count of the samples it stands for and takes the
// true mean of them, up to a limit set by how fast the picture is changing: a still view goes on refining,
// a moving one keeps to the last few and smooths each new sample with its neighbours instead (the noise is
// blue: it is all between neighbouring pixels, and a little smoothing removes most of it).
//
// Two things keep it sharp and whole:
//   - the history is read with a Catmull-Rom filter. The clouds drift a fraction of a pixel a frame, and
//     history re-read bilinearly every frame is blurred a little more each time, along the wind: noise drawn
//     out into streaks, and texture softened.
//   - where the ground's outline passes (a ridge in front of a cloud deck), only what saw this pixel's own
//     ground counts: a neighbour whose ray stopped on the ridge knows nothing of the cloud beyond it, and
//     mixed in it leaves a gap of clear sky along every ridge, or cloud smeared over it.
export const RESOLVE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_cur;       // this frame: half size in each direction
uniform sampler2D u_curEx;
uniform sampler2D u_hist;
uniform sampler2D u_histEx;    // a: how many of its own samples a pixel's value stands for, / 32
uniform sampler2D u_sceneDepth;     // distance to the ground (or the far sky) behind each screen pixel
uniform mat4 u_invVP;
uniform mat4 u_prevVP;
uniform vec3 u_camPos;
uniform vec2 u_res;            // full-size cloud image
uniform vec2 u_jitter;         // this frame's pixel within each 2x2 block
uniform float u_alpha;         // the least a fresh sample counts for (its inverse: the most samples a pixel remembers)
uniform float u_keep;          // how firmly to hold on to the other pixels' history
uniform float u_clamp;         // how tightly history is held to what the new samples allow (1 while things move)
uniform float u_soft;          // how far a fresh sample is evened out with its neighbours (while things move)
uniform float u_unit;          // the radiance that shows as mid-grey at this exposure (tolerances are in these units)
uniform float u_reset;
uniform float u_zOff;          // the weather's heights against the scene's
uniform vec2 u_bands[6];
uniform vec3 u_bVel[6];        // how far each layer moved since the last frame (km)
uniform int u_nbands;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;

float sceneAt(vec2 uv) { return texture(u_sceneDepth, uv).r; }
// whether two distances to what lies behind are the same surface (1) or not (toward 0)
// Do two places in the picture lie as far away? (More loosely with distance: along the horizon the ground of one
// row is miles beyond the next, and held to that each would be left with a ray or two of its own, a dotted line.)
float agree(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
// where this frame's ray for low-resolution texel i went
vec2 rayUV(ivec2 i) { return (vec2(i) * 2.0 + u_jitter + 0.5) / u_res; }

// Catmull-Rom, in five bilinear reads (the four corner taps, which weigh almost nothing, left out)
vec4 catmull(sampler2D tex, vec2 uv, vec2 size) {
  vec2 sp = uv * size, t1 = floor(sp - 0.5) + 0.5, f = sp - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t12 = (t1 + w2 / w12) / size, t0 = (t1 - 1.0) / size, t3 = (t1 + 2.0) / size;
  vec4 r = texture(tex, vec2(t0.x, t12.y)) * (w0.x * w12.y) + texture(tex, vec2(t12.x, t0.y)) * (w12.x * w0.y)
         + texture(tex, t12) * (w12.x * w12.y)
         + texture(tex, vec2(t3.x, t12.y)) * (w3.x * w12.y) + texture(tex, vec2(t12.x, t3.y)) * (w12.x * w3.y);
  return r / (w0.x * w12.y + w12.x * w0.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / u_res;
  ivec2 lo = px / 2;
  ivec2 lim = textureSize(u_cur, 0) - 1;
  bool fresh = all(equal(px - lo * 2, ivec2(u_jitter)));
  float dS = sceneAt(uv);
  // this frame's value here: its own ray, or its neighbours' (their rays pass half a pixel away), counted by how
  // near they pass and whether they saw the same ground
  vec4 c, ce;
  float have = 1.0;
  if (fresh) { c = texelFetch(u_cur, min(lo, lim), 0); ce = texelFetch(u_curEx, min(lo, lim), 0); }
  else {
    vec2 f = (gl_FragCoord.xy - 0.5 - u_jitter) * 0.5;
    ivec2 i0 = ivec2(floor(f));
    vec2 w = f - vec2(i0);
    c = vec4(0.0); ce = vec4(0.0);
    float ws = 0.0, wa = 0.0;
    for (int k = 0; k < 4; k++) {
      ivec2 d = ivec2(k & 1, k >> 1);
      ivec2 ii = clamp(i0 + d, ivec2(0), lim);
      float bw = (d.x == 1 ? w.x : 1.0 - w.x) * (d.y == 1 ? w.y : 1.0 - w.y);
      float a = agree(sceneAt(rayUV(ii)), dS);
      float wt = bw * (a + 1e-4);
      c += texelFetch(u_cur, ii, 0) * wt; ce += texelFetch(u_curEx, ii, 0) * wt;
      ws += wt; wa += bw * a;
    }
    c /= ws; ce /= ws;
    have = clamp(wa * 2.0, 0.0, 1.0);
  }
  float one = fresh ? 1.0 / 32.0 : 0.0;
  if (u_reset > 0.5) { o = c; oEx = vec4(ce.rgb, one); return; }
  // where this bit of cloud was a frame ago
  vec2 ndc = uv * 2.0 - 1.0;
  vec4 a = u_invVP * vec4(ndc, -1.0, 1.0), b = u_invVP * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize(b.xyz / b.w - a.xyz / a.w);
  vec3 p = u_camPos + rd * min(ce.r, 400.0);
  float pz = p.z - u_zOff;
  // (only cloud drifts: where this pixel shows the ground or the sky, it stays put)
  float drifts = smoothstep(0.997, 0.94, c.a);
  for (int i = 0; i < 6; i++) { if (i >= u_nbands) break; if (pz >= u_bands[i].x - 0.1 && pz <= u_bands[i].y + 0.1) { p -= u_bVel[i] * drifts; break; } }
  vec4 pc = u_prevVP * vec4(p, 1.0);
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
  bool lost = any(lessThan(puv, vec2(0.0))) || any(greaterThan(puv, vec2(1.0))) || pc.w <= 0.0;
  if (lost) { o = c; oEx = vec4(ce.rgb, one); return; }
  // The history there. Its four nearest texels say whether it saw this pixel's ground; where they all did, it
  // is read sharp (and kept within those four, so the filter can't ring); where some didn't, only those
  // that did are used.
  vec2 hs = vec2(textureSize(u_hist, 0));
  vec2 hp = puv * hs - 0.5;
  ivec2 h0 = ivec2(floor(hp));
  vec2 hw = hp - vec2(h0);
  vec4 hb = vec4(0.0), heb = vec4(0.0), hmn = vec4(1e9), hmx = vec4(-1e9);
  float hbw = 0.0, agMin = 1.0, agSum = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 d = ivec2(k & 1, k >> 1);
    ivec2 ii = clamp(h0 + d, ivec2(0), ivec2(hs) - 1);
    float bw = (d.x == 1 ? hw.x : 1.0 - hw.x) * (d.y == 1 ? hw.y : 1.0 - hw.y);
    float ag = agree(sceneAt((vec2(ii) + 0.5) / hs), dS);
    vec4 hv = texelFetch(u_hist, ii, 0);
    hmn = min(hmn, hv); hmx = max(hmx, hv);
    float wt = bw * (ag + 1e-4);
    hb += hv * wt; heb += texelFetch(u_histEx, ii, 0) * wt; hbw += wt;
    agMin = min(agMin, ag); agSum += bw * ag;
  }
  vec4 he = heb / hbw;
  vec4 h = agMin > 0.7 ? clamp(catmull(u_hist, puv, hs), hmn, hmx) : hb / hbw;
  float histOK = clamp(agSum * 2.0, 0.0, 1.0);
  // the range the neighbourhood allows (of the rays that saw the same ground), and its mean
  vec4 mn = c, mx = c, sum = c;
  float sn = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 ii = clamp(lo + ivec2(x, y), ivec2(0), lim);
    if (agree(sceneAt(rayUV(ii)), dS) < 0.3) continue;
    vec4 s = texelFetch(u_cur, ii, 0);
    mn = min(mn, s); mx = max(mx, s); sum += s; sn += 1.0;
  }
  if (fresh && u_soft > 0.0) c = mix(c, sum / sn, u_soft);
  // (with nothing moving the history is right and is left alone: held to the coarse new picture it would
  // lose the detail it has gathered, in blocks)
  // (... nor the thin bright rim of a cloud against the sun, which most frames' rays pass either side of)
  // (The slack is measured against the exposure: at night a fixed one would be a thousand times the whole
  // picture, and yesterday afternoon's sunlit cloud, left in the history by a run through the timeline, would
  // pass for tonight's.)
  float slack = mix(0.08, 0.012, u_clamp);
  vec4 ext = (mx - mn) * mix(3.0, 0.5, u_clamp) + vec4(vec3(slack * u_unit), slack) + max(mx, vec4(0.0)) * (0.6 * (1.0 - u_clamp));
  vec4 hc = clamp(h, mn - ext, mx + ext);
  // history that had to be pulled far back into range was wrong: trust the new picture more there
  float off = clamp(length(h - hc) / (length(ext) + 1e-4), 0.0, 1.0);
  float n = he.a * 32.0 * (1.0 - off) * histOK;
  float alpha, n1;
  if (fresh) {
    // the mean of the samples so far ...
    alpha = max(1.0 / (n + 1.0), u_alpha);
    n1 = min(n + 1.0, 1.0 / u_alpha);
  } else {
    // ... and until a pixel has a sample of its own, its neighbours' speak for it (if they saw its ground)
    alpha = max(1.0 - u_keep, 0.5 * (1.0 - smoothstep(0.0, 1.0, n))) * have;
    n1 = min(n, 1.0 / u_alpha);
  }
  alpha = max(alpha, off * 0.6 * have);
  // (nothing here can be trusted: neither the history nor a neighbour saw this ground. The neighbours' guess
  // is the better one; the pixel's own ray comes round within the cycle.)
  if (!fresh && histOK < 0.05 && have < 0.05) alpha = 1.0;
  o = mix(hc, c, alpha);
  oEx = vec4(mix(he.r, ce.r, max(alpha, 0.3 * have)), mix(he.gb, ce.gb, max(alpha, 0.12 * have)), n1 / 32.0);
}`;

// The cloud image as it is shown: what grain is left after the build-up, smoothed out where neighbouring
// pixels agree to within a few percent (and saw the same ground), while edges, the cloud's own texture and
// anything brighter or darker than that stay as they are. Only the copy that is shown: the build-up itself
// keeps every sample as it was, so nothing is blurred twice.
export const TIDY_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_cloud;
uniform sampler2D u_cloudEx;
uniform sampler2D u_sceneDepth;
uniform vec2 u_res;
uniform float u_exposure;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
float agree(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 lim = textureSize(u_cloud, 0) - 1;
  vec4 c0 = texelFetch(u_cloud, px, 0);
  vec4 e0 = texelFetch(u_cloudEx, px, 0);
  oEx = e0;
  if (c0.a > 0.995) { o = c0; return; }               // (no cloud here)
  float d0 = texture(u_sceneDepth, gl_FragCoord.xy / u_res).r;
  float l0 = dot(c0.rgb, LUM) * u_exposure;
  // (looser while the pixel still stands for few samples of its own, and is noisier)
  float tol = mix(0.11, 0.045, clamp(e0.a * 32.0 / 12.0, 0.0, 1.0));
  vec4 s = c0;
  float ws = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    if (x == 0 && y == 0) continue;
    ivec2 q = clamp(px + ivec2(x, y), ivec2(0), lim);
    vec4 c = texelFetch(u_cloud, q, 0);
    float dl = (dot(c.rgb, LUM) * u_exposure - l0) / (tol * (l0 + 0.04) + 0.003);
    float dt = (c.a - c0.a) / 0.05;
    float w = exp(-0.5 * (dl * dl + dt * dt)) * (x == 0 || y == 0 ? 0.6 : 0.36);
    w *= agree(texture(u_sceneDepth, (vec2(q) + 0.5) / u_res).r, d0);
    s += c * w; ws += w;
  }
  o = s / ws;
}`;

// The cloud image again at another size (the view adapting its resolution): the history is carried over
// instead of started afresh, so a change of size never shows as a burst of grain.
// A satellite picture of the land, with how wooded each spot of it is put into its alpha: dark and green means trees.
export const WOODMASK_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray u_land;
uniform float u_layer;
uniform float u_lod;              // looked at a few metres at a time
uniform vec3 u_gain;
uniform float u_size;
out vec4 o;
void main() {
  vec3 t = textureLod(u_land, vec3(gl_FragCoord.xy / u_size, u_layer), u_lod).rgb;
  vec3 c = t * t * (0.35 + 0.65 * t) * u_gain;
  float l = dot(c, vec3(0.30, 0.59, 0.11));
  float green = (c.g - 0.55 * c.r - 0.45 * c.b) / (l + 0.004);
  o = vec4(texelFetch(u_land, ivec3(gl_FragCoord.xy, int(u_layer)), 0).rgb, smoothstep(0.02, 0.17, green) * (1.0 - smoothstep(0.045, 0.115, l)));
}`;

export const COPY_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform vec2 u_res;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  o = texture(u_a, uv);
  vec4 e = texture(u_b, uv);
  // (a resampled pixel stands for fewer samples of its own: new ones refine it quickly)
  oEx = vec4(e.rgb, e.a * 0.5);
}`;

// ------------------------------------------------------------------ the picture of a still view
//
// Building a picture up over frames while the clouds in it move cannot be both clean and sharp: either it
// remembers few samples (grain), or it remembers many and each is a little out of place (smear, and the more
// so the longer nobody touches the view). So a view that is being held still is not built up that way. Time
// inside the picture stands still instead: every ray of one picture (a "key") is marched through the clouds
// as they will be at one moment a second or so from now, from a different spot in its pixel each frame, and
// summed (ACC_FS). Finished, it is evened out once (KEY_FS). What is shown is always two finished keys, each
// slid along its clouds' own drift to the present moment and dissolved from the one into the next (MIX_FS).
// Nothing is ever resampled twice, so nothing can blur, however long the view is left alone.
export const ACC_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_cur;          // this frame's rays: light and transmittance ...
uniform sampler2D u_curEx;        // ... distance, halo, rainbow, (lightning)
uniform sampler2D u_sceneDepth;
uniform vec2 u_curRes;            // rays across and up
uniform vec2 u_res;               // the picture's size
uniform vec2 u_off;               // where in its cell every ray went this frame (0..1)
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
float agree(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
void main() {
  vec2 pc = gl_FragCoord.xy;
  ivec2 i = ivec2(floor(pc / u_res * u_curRes - u_off + 0.5));
  if (any(lessThan(i, ivec2(0))) || any(greaterThanEqual(i, ivec2(u_curRes)))) discard;
  vec2 ray = (vec2(i) + u_off) / u_curRes;
  vec2 d = ray * u_res - pc;
  float w = exp(-dot(d, d) * 2.4);           // (a small soft brush: a ray speaks for the pixel it went through)
  if (w < 0.012) discard;
  // (a ray that stopped on a ridge says nothing of the cloud beside it)
  w *= agree(texture(u_sceneDepth, ray).r, texture(u_sceneDepth, pc / u_res).r) + 5e-4;
  vec4 c = texelFetch(u_cur, i, 0), e = texelFetch(u_curEx, i, 0);
  o = c * w;
  oEx = vec4(min(e.r, 500.0) * w * (1.0 - c.a), e.g * w, e.b * w, w);
}`;

export const KEY_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_acc;
uniform sampler2D u_accEx;
uniform sampler2D u_sceneDepth;
uniform vec2 u_res;
uniform float u_exposure;
uniform float u_tol;              // how different a neighbour may be and still be taken for grain
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
float agree(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
// brightness as it will be seen
float tone(vec3 c) { float l = dot(c, LUM) * u_exposure; return sqrt(l / (l + 0.35)); }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy), lim = textureSize(u_acc, 0) - 1;
  float dS = texture(u_sceneDepth, gl_FragCoord.xy / u_res).r;
  vec4 a = texelFetch(u_acc, px, 0), e = texelFetch(u_accEx, px, 0);
  // (a pixel no ray came near, or none that saw its ground: its neighbours speak for it)
  if (e.a < 0.25) {
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      ivec2 q = clamp(px + ivec2(x, y), ivec2(0), lim);
      float w = exp(-float(x * x + y * y) * 0.5) * 0.25 * (agree(texture(u_sceneDepth, (vec2(q) + 0.5) / u_res).r, dS) + 1e-3);
      a += texelFetch(u_acc, q, 0) * w; e += texelFetch(u_accEx, q, 0) * w;
    }
  }
  vec4 c0 = a / max(e.a, 1e-5);
  // (a lone pixel unlike every one around it is a ray that slipped between two wisps, not a thing in the sky)
  {
    vec4 lo = vec4(1e9), hi = vec4(-1e9);
    float n = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      ivec2 q = clamp(px + ivec2(x, y), ivec2(0), lim);
      float wq = texelFetch(u_accEx, q, 0).a;
      if (wq < 0.05 || agree(texture(u_sceneDepth, (vec2(q) + 0.5) / u_res).r, dS) < 0.5) continue;
      vec4 c = texelFetch(u_acc, q, 0) / wq;
      lo = min(lo, c); hi = max(hi, c); n += 1.0;
    }
    if (n > 4.0) c0 = clamp(c0, lo, hi);
  }
  float l0 = tone(c0.rgb);
  vec4 s = c0; vec4 se = e; float ws = 1.0;
  if (c0.a < 0.997 && u_tol > 0.0) {
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      if (x == 0 && y == 0 || x * x + y * y > 5) continue;
      ivec2 q = clamp(px + ivec2(x, y), ivec2(0), lim);
      vec4 eq = texelFetch(u_accEx, q, 0);
      if (eq.a < 0.05) continue;
      vec4 c = texelFetch(u_acc, q, 0) / eq.a;
      float dl = (tone(c.rgb) - l0) / u_tol, dt = (c.a - c0.a) / (1.6 * u_tol);
      float w = exp(-0.5 * (dl * dl + dt * dt) - float(x * x + y * y) * 0.32);
      w *= agree(texture(u_sceneDepth, (vec2(q) + 0.5) / u_res).r, dS);
      s += c * w; ws += w;
    }
  }
  o = s / ws;
  float op = max(e.a - a.a, 0.0);           // the weight of cloud in the sum
  oEx = vec4(op > 0.006 * e.a ? min(e.r / op, dS) : dS, e.g / max(e.a, 1e-5), e.b / max(e.a, 1e-5), 1.0);
}`;

export const MIX_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_k0;           // the key being left ...
uniform sampler2D u_k0Ex;
uniform sampler2D u_k1;           // ... and the one being entered
uniform sampler2D u_k1Ex;
uniform sampler2D u_sceneDepth;
uniform mat4 u_invVP;
uniform mat4 u_vp;
uniform vec3 u_camPos;
uniform vec2 u_res;
uniform vec3 u_t;                 // seconds from each key's moment to now, and how far the dissolve has come
uniform float u_zOff;
uniform vec2 u_bands[6];
uniform vec3 u_bVel[6];           // each layer's drift, km/s
uniform int u_nbands;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oEx;
float agree(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
// Catmull-Rom in five reads, held to the four nearest texels so it can't ring
vec4 sharp(sampler2D tex, vec2 uv) {
  vec2 size = u_res, sp = uv * size, t1 = floor(sp - 0.5) + 0.5, f = sp - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t12 = (t1 + w2 / w12) / size, t0 = (t1 - 1.0) / size, t3 = (t1 + 2.0) / size;
  vec4 r = texture(tex, vec2(t0.x, t12.y)) * (w0.x * w12.y) + texture(tex, vec2(t12.x, t0.y)) * (w12.x * w0.y)
         + texture(tex, t12) * (w12.x * w12.y)
         + texture(tex, vec2(t3.x, t12.y)) * (w3.x * w12.y) + texture(tex, vec2(t12.x, t3.y)) * (w12.x * w3.y);
  r /= w0.x * w12.y + w12.x * w0.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  ivec2 b = ivec2(t1), lim = ivec2(size) - 1;
  vec4 p0 = texelFetch(tex, clamp(b, ivec2(0), lim), 0), p1 = texelFetch(tex, clamp(b + ivec2(1, 0), ivec2(0), lim), 0);
  vec4 p2 = texelFetch(tex, clamp(b + ivec2(0, 1), ivec2(0), lim), 0), p3 = texelFetch(tex, clamp(b + ivec2(1, 1), ivec2(0), lim), 0);
  vec4 lo = min(min(p0, p1), min(p2, p3)), hi = max(max(p0, p1), max(p2, p3)), sl = (hi - lo) * 0.15;
  return clamp(r, lo - sl, hi + sl);
}
// where the cloud now at this pixel stood dt seconds ago
vec2 cameFrom(vec3 rd, float dist, float dt) {
  vec3 p = u_camPos + rd * min(dist, 400.0);
  float z = p.z - u_zOff;
  for (int i = 0; i < 6; i++) { if (i >= u_nbands) break; if (z >= u_bands[i].x - 0.1 && z <= u_bands[i].y + 0.1) { p -= u_bVel[i] * dt; break; } }
  vec4 c = u_vp * vec4(p, 1.0);
  return c.w > 0.0 ? c.xy / c.w * 0.5 + 0.5 : vec2(-1.0);
}
// a key as it looks from now: x its colour (and transmittance), ex the rest; returns how far it can be trusted here
float look(sampler2D k, sampler2D kx, vec2 uv, vec3 rd, float dS, float dt, out vec4 c, out vec4 ex) {
  ex = texture(kx, uv);
  vec2 q = cameFrom(rd, ex.r, dt);
  // (looked up again with the distance found there: at the edge of a near cloud the first guess is the sky's)
  if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0)))) q = cameFrom(rd, texture(kx, q).r, dt);
  vec2 e = 0.5 / u_res;
  bool off = any(lessThan(q, e)) || any(greaterThan(q, 1.0 - e));
  float ok = off ? 0.0 : agree(texture(u_sceneDepth, q).r, dS);
  if (ok < 0.3) { c = texture(k, uv); return off ? 0.02 : 0.15; }
  c = sharp(k, q); ex = texture(kx, q);
  return ok;
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_res, ndc = uv * 2.0 - 1.0;
  vec4 a = u_invVP * vec4(ndc, -1.0, 1.0), b = u_invVP * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize(b.xyz / b.w - a.xyz / a.w);
  float dS = texture(u_sceneDepth, uv).r;
  vec4 c0, e0, c1, e1;
  float w0 = 0.0, w1 = 0.0;
  c0 = e0 = c1 = e1 = vec4(0.0);
  if (u_t.z < 0.999) w0 = look(u_k0, u_k0Ex, uv, rd, dS, u_t.x, c0, e0) * (1.0 - u_t.z);
  if (u_t.z > 0.001) w1 = look(u_k1, u_k1Ex, uv, rd, dS, u_t.y, c1, e1) * u_t.z;
  float s = w0 + w1;
  o = (c0 * w0 + c1 * w1) / max(s, 1e-5);
  oEx = (e0 * w0 + e1 * w1) / max(s, 1e-5);
}`;

// two backgrounds, dissolved
export const FADE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform float u_s;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o = u_s <= 0.0 ? texelFetch(u_a, p, 0) : (u_s >= 1.0 ? texelFetch(u_b, p, 0) : mix(texelFetch(u_a, p, 0), texelFetch(u_b, p, 0), u_s));
}`;

// ------------------------------------------------------------------ final image
export const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
${COMMON}
${BLUE}
${LIGHTVOL}
uniform vec2 u_res;
uniform vec2 u_cloudRes;
uniform sampler2D u_bg;
uniform sampler2D u_bgDepth;
uniform sampler2D u_cloud;
uniform sampler2D u_cloudEx;
uniform sampler2D u_shadow;
uniform sampler2D u_shadowB;   // (a still view's shadows dissolve from one map into the next)
uniform float u_shMix;
uniform float u_shadowSpan;
uniform vec3 u_sunDir;
uniform vec3 u_sunCol;
uniform vec3 u_moonDir;
uniform vec3 u_moonCol;
uniform float u_exposure;
uniform vec4 u_flash[3];       // lightning: xyz position (km), w intensity ...
uniform float u_flashLen[3];   // ... and how far it reaches straight down (a channel below the cloud)
uniform vec3 u_flashCol;
uniform sampler2D u_curEx;     // this frame's quarter of the cloud image: a = the lightning in the cloud
uniform vec2 u_curRes;
uniform vec2 u_rayRes;         // the size of the picture those rays were marched for, and ...
uniform vec2 u_jitter;         // ... which pixel of each 2x2 block of it they went through
uniform float u_flashOn;
uniform float u_rays;          // crepuscular ray strength
uniform float u_far;
uniform vec3 u_glare;          // the sun's place on screen (uv), and whether it is in front of the camera
uniform float u_aspect;
uniform float u_grade;         // how much of the look (contrast, saturation) to apply
uniform vec3 u_wb;             // white balance
uniform vec4 u_fall;           // round the viewer: how hard it rains, how hard it snows, seconds, and pixels per radian
uniform vec2 u_fallWind;       // the wind it falls through (m/s, toward east and north)
out vec4 o;

// What falls close by, too near for the weather's boxes: drops and flakes on a few upright sheets standing
// round the viewer at growing distances. A sheet's drops sit in columns; each column falls at its own pace.
// Looking up they stream out of one point overhead, as they do.
float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 falling(vec3 rd, float sceneT) {
  float across = length(rd.xy), az = atan(rd.x, rd.y) / 6.2831853 + 0.5, up = rd.z / max(across, 1e-3);
  float level = across * 1.6;                                   // (the sheets thin out toward straight up and down)
  vec2 side = vec2(rd.y, -rd.x) / max(across, 1e-3);            // to the right along the sheet
  float drift = clamp(dot(u_fallWind, side), -8.0, 8.0);
  float rain = 0.0, snow = 0.0;
  for (int i = 0; i < 6; i++) {
    float D = 2.6 * pow(1.72, float(i));                        // metres
    if (D * 0.001 > sceneT * across) break;
    float h = D * up, pix = D / (u_fall.w * across);            // height on the sheet, and a pixel there
    if (u_fall.x > 0.0) {
      float cols = floor(6.2831853 * D / (0.085 + 0.012 * D));
      float speed = 8.0, x = az * cols - h * drift / speed * cols / (6.2831853 * D);
      float col = floor(x), fx = x - col;
      float seed = h1(vec2(mod(col, cols), float(i) * 17.0 + 3.0));
      float y = (h + u_fall.z * speed * (0.85 + 0.3 * seed)) / 3.2 + seed * 31.0, row = floor(y);
      float k = h1(vec2(mod(col, cols) + 7.0, row + float(i) * 53.0));
      if (k < u_fall.x) {
        float wcol = 6.2831853 * D / cols, w = max(0.0016, 0.55 * pix);
        float dx = (fx - 0.2 - 0.6 * h1(vec2(row, col + 11.0))) * wcol, len = 0.075 + 0.075 * seed;      // (of the row's height)
        float yy = fract(y);
        rain += exp(-dx * dx / (w * w)) * smoothstep(0.0, 0.3 * len, yy) * smoothstep(len, 0.75 * len, yy) * min(1.0, 0.0022 / w) * exp(-D * 0.018);
      }
    }
    if (u_fall.y > 0.0) {
      float cell = 0.26 + 0.055 * D, cols = floor(6.2831853 * D / cell), speed = 1.05 + 0.12 * float(i);
      float y = (h + u_fall.z * speed) / cell + float(i) * 7.3, row = floor(y);
      // (the whole flake is where the wind has taken it by now: it stays round)
      float hc = (row + 0.5 - float(i) * 7.3) * cell - u_fall.z * speed;
      float side1 = hc * clamp(drift, -3.5, 3.5) / speed + 0.16 * sin(u_fall.z * 0.9 + row * 2.4 + float(i));
      float x = az * cols - side1 * cols / (6.2831853 * D), col = floor(x);
      float k = h1(vec2(mod(col, cols) + 3.0, row + float(i) * 71.0));
      if (k < u_fall.y) {
        vec2 c = vec2(0.25 + 0.5 * h1(vec2(row, col + 5.0)), 0.25 + 0.5 * h1(vec2(row + 9.0, col)));
        vec2 dv = (vec2(x - col, y - row) - c) * cell;
        float r = max(0.0034 * (0.6 + 1.0 * fract(k * 57.0)), 0.75 * pix) + 0.007 * exp(-D * 0.35);        // (the nearest are out of focus)
        snow += exp(-dot(dv, dv) / (r * r)) * min(1.0, 0.0046 / r) * exp(-D * 0.012);
      }
    }
  }
  return vec2(rain, snow) * clamp(level, 0.0, 1.0);
}

// Tone curve: straight through the mid tones, a short toe (shadows stay open) and a long shoulder (a sunlit
// cloud keeps its modelling almost up to white). Applied to the brightness and to each channel, and blended:
// the per-channel curve alone washes strong colour out toward white (a sunset goes pale yellow), the
// brightness curve alone keeps hue and saturation; between them highlights roll off without losing the colour.
float curve1(float x) {
  const float a = 1.05, m = 0.22, l0 = 0.297, S0 = 0.517, S1 = 0.532, k = 2.244;
  float toe = m * pow(max(x, 0.0) / m, 1.16), lin = m + a * (x - m), sh = 1.0 - (1.0 - S1) * exp(-k * (x - S0));
  float w0 = 1.0 - smoothstep(0.0, m, x), w2 = step(S0, x);
  return clamp(toe * w0 + lin * (1.0 - w0 - w2) + sh * w2, 0.0, 1.0);
}
vec3 curve(vec3 x) { return vec3(curve1(x.r), curve1(x.g), curve1(x.b)); }
vec3 tonemap(vec3 c) {
  float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-5);
  vec3 byLum = c * (curve1(l) / l);
  vec3 byCh = curve(c);
  // bright things still go to white (the sun, a lit cloud top), strong colours in the mid tones stay strong
  return mix(byCh, min(byLum, vec3(1.0)), 0.5 * (1.0 - smoothstep(0.55, 1.6, l)));
}

// a ring of light at radius r0 (deg) with width w, coloured by wavelength
vec3 ring(float ang, vec3 r0, float w) {
  vec3 d = (vec3(ang) - r0) / w;
  return exp(-d * d);
}

// The clouds are drawn smaller than the screen, each of their texels marched as far as the ground at its
// centre. Where the ground's outline crosses a texel (a ridge against a cloud deck) plain filtering would
// smear cloud over the ridge and leave a blocky gap around it, so there the four nearest texels are weighed
// by how well the ground they saw agrees with the ground at this pixel.
float agreeD(float a, float b) { float m = min(a, b), r = abs(a - b) / max(m + 0.06 * m * m, 0.1); return 1.0 / (1.0 + 900.0 * r * r); }
vec4 cloudAt(vec2 uv, float sceneT, out vec4 ex) {
  vec2 f = uv * u_cloudRes - 0.5;
  vec2 i0 = floor(f), w = f - i0;
  vec2 c00 = (i0 + 0.5) / u_cloudRes, c11 = (i0 + 1.5) / u_cloudRes;
  vec4 d = vec4(texture(u_bgDepth, c00).r, texture(u_bgDepth, vec2(c11.x, c00.y)).r,
                texture(u_bgDepth, vec2(c00.x, c11.y)).r, texture(u_bgDepth, c11).r);
  vec4 m = min(d, vec4(sceneT)), r = abs(d - sceneT) / max(m + 0.06 * m * m, vec4(0.1));       // (as agreeD)
  if (all(lessThan(r, vec4(0.03)))) { ex = texture(u_cloudEx, uv); return texture(u_cloud, uv); }
  vec4 ag = 1.0 / (1.0 + 900.0 * r * r);
  ivec2 lim = ivec2(u_cloudRes) - 1;
  // None of the four saw this pixel's ground (a sliver of sky between ridges, a crest thinner than a texel):
  // the nearest texel a little further out that did. Weighed regardless, they put a seam of the wrong thing
  // all along the outline: clear sky round a ridge standing in cloud, or cloud over it.
  if (max(max(ag.x, ag.y), max(ag.z, ag.w)) < 0.3) {
    float best = -1e9;
    ivec2 bi = clamp(ivec2(i0), ivec2(0), lim);
    for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
      ivec2 ii = clamp(ivec2(i0) + ivec2(x, y), ivec2(0), lim);
      vec2 off = vec2(ii) - f;
      float sc = agreeD(texture(u_bgDepth, (vec2(ii) + 0.5) / u_cloudRes).r, sceneT) - 0.03 * dot(off, off);
      if (sc > best) { best = sc; bi = ii; }
    }
    ex = texelFetch(u_cloudEx, bi, 0);
    return texelFetch(u_cloud, bi, 0);
  }
  vec4 k = vec4((1.0 - w.x) * (1.0 - w.y), w.x * (1.0 - w.y), (1.0 - w.x) * w.y, w.x * w.y) * ag + 1e-6;
  k /= k.x + k.y + k.z + k.w;
  ivec2 a = clamp(ivec2(i0), ivec2(0), lim), b = clamp(ivec2(i0) + 1, ivec2(0), lim);
  ex = k.x * texelFetch(u_cloudEx, a, 0) + k.y * texelFetch(u_cloudEx, ivec2(b.x, a.y), 0)
     + k.z * texelFetch(u_cloudEx, ivec2(a.x, b.y), 0) + k.w * texelFetch(u_cloudEx, b, 0);
  return k.x * texelFetch(u_cloud, a, 0) + k.y * texelFetch(u_cloud, ivec2(b.x, a.y), 0)
       + k.z * texelFetch(u_cloud, ivec2(a.x, b.y), 0) + k.w * texelFetch(u_cloud, b, 0);
}

// This frame's lightning in the cloud, from the quarter of the cloud image marched this frame (a flash is over
// long before the picture could build up over frames), softened over a few texels (its light is diffuse
// anyway) and only from rays that saw this pixel's ground.
float flashAt(vec2 uv, float sceneT) {
  vec2 f = (uv * u_rayRes - 0.5 - u_jitter) * 0.5;
  vec2 i0 = floor(f);
  ivec2 lim = ivec2(u_curRes) - 1;
  float s = 0.0, ws = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    ivec2 ii = clamp(ivec2(i0) + ivec2(x, y), ivec2(0), lim);
    vec2 dd = vec2(ii) - f;
    float bw = exp(-dot(dd, dd) * 0.8);
    float wt = bw * (agreeD(texture(u_bgDepth, (vec2(ii) * 2.0 + u_jitter + 0.5) / u_rayRes).r, sceneT) + 1e-4);
    s += texelFetch(u_curEx, ii, 0).a * wt;
    ws += wt;
  }
  return s / ws;
}
// the nearest point of a lightning light: a point in the cloud, or a channel reaching down from it
vec3 flashPoint(int k, vec3 p) { vec4 f = u_flash[k]; return vec3(f.xy, clamp(p.z, f.z - u_flashLen[k], f.z)); }

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec3 rd = rayDir(uv * 2.0 - 1.0);
  vec3 bg = texture(u_bg, uv).rgb;
  float sceneT = texture(u_bgDepth, uv).r;
  vec4 ex;
  vec4 cl = cloudAt(uv, sceneT, ex);
  float T = clamp(cl.a, 0.0, 1.0);
  vec3 dome = skyDome(), rim = skyRim();
  // distant cloud fades into the haze like the ground does
  // (against the sky it takes the sky's own colour there, so far cloud melts into it; but never the brilliance
  // of the sun's or moon's disc or a star behind the cloud, which would shine through as if nothing were there)
  vec3 hazeCol = sceneT >= u_far * 0.99 ? min(bg, rim * 2.0 + 1e-5) : rim * 0.9 + lightColor(1.0) * 0.004;
  vec3 glow, tr = through(u_camPos, rd, min(ex.r, u_far), glow);
  // (and the haze under cloud glows only with what the cloud lets down: dimmer than under open sky, and grey)
  if (T < 0.998 && glow.g > 0.002) {
    vec3 up = vec3(0.0, 0.0, u_zOff);
    float lit = airLit(u_camPos - up, u_camPos + rd * min(ex.r, 60.0) - up);
    hazeCol = mix(vec3(dot(hazeCol, vec3(0.2126, 0.7152, 0.0722))), hazeCol, 0.3 + 0.7 * lit) * mix(u_leak, 1.0, lit);
  }
  vec3 col = bg * T + max(cl.rgb, vec3(0.0)) * tr + hazeCol * (1.0 - T) * glow;

  // light shafts through gaps in the cloud: the haze of the lowest few kilometres, sunlit or in shadow, along
  // the part of the ray that is in it and over the ground the shadow map covers
  if (u_rays > 0.001) {
    float tEnd = min(min(sceneT, ex.r), 60.0);
    if (rd.z > 1e-3) tEnd = min(tEnd, max(4.0 - u_camPos.z, 0.0) / rd.z);
    float t0 = rd.z < -1e-3 && u_camPos.z > 4.0 ? (u_camPos.z - 4.0) / -rd.z : 0.0;
    if (tEnd > t0 + 0.2) {
      float cs = dot(rd, u_light);
      float mie = 0.0716 * (1.0 - 0.76 * 0.76) / pow(1.0 + 0.5776 - 1.52 * cs, 1.5) + 0.06;
      float acc = 0.0, wsum = 0.0;
      float j = texelFetch(u_blue, ivec2(mod(gl_FragCoord.xy, 64.0)), 0).r;
      // (closest together near by, where a shaft is wide in the view. Beams dozens of kilometres off run into one
      // another behind all that haze: there the light volume's broad idea of the shade is the truer one)
      for (int i = 0; i < 10; i++) {
        float u = (float(i) + j) / 10.0, t = mix(t0, tEnd, u * u);
        vec3 p = u_camPos + rd * t;
        // trace down the sun's direction to the ground and read the shadow there
        vec2 g = p.xy - u_light.xy / max(u_light.z, 0.07) * max(p.z, 0.0);
        vec2 suv = g / u_shadowSpan + 0.5;
        float dens = exp(-max(p.z + u_elev, 0.0) / 1.4 - 0.05 * t) * u;
        vec2 e = abs(suv - 0.5) * 2.0;
        float in_ = (1.0 - smoothstep(0.8, 1.0, max(e.x, e.y))) * (1.0 - smoothstep(7.0, 20.0, t));
        float lit1 = 0.0;
        if (in_ < 1.0) { vec3 lw; vec4 lv = lightVol(vec3(g, 0.1), lw); lit1 = mix(exp(-mix(lw.x, lv.x, u_sunAbove)), 0.6, smoothstep(12.0, 32.0, t)); }
        if (in_ > 0.0) lit1 = mix(lit1, mix(exp(-texture(u_shadow, suv).r), exp(-texture(u_shadowB, suv).r), u_shMix), in_);
        acc += lit1 * dens; wsum += dens;
      }
      float lit = wsum > 0.0 ? acc / wsum : 0.6;
      float amount = (1.0 - exp(-(tEnd - t0) * 0.03)) * u_rays;
      col = max(col + lightColor(1.0) * mie * (lit - 0.6) * amount * T * 0.08, col * 0.6);
    }
  }

  // 22-degree halo and sun dogs in thin ice cloud, primary and secondary rainbows in sunlit rain
  float halo = 1.0 - exp(-ex.g * 1.6);
  if (halo > 0.002) {
    vec3 hl = u_light;
    float ang = degrees(acos(clamp(dot(rd, hl), -1.0, 1.0)));
    // red on the inside (it is bent least), a sharp inner edge and a long bluish-white fade outward
    vec3 r0 = vec3(21.75, 21.95, 22.2);
    vec3 in1 = smoothstep(r0 - 0.5, r0 + 0.15, vec3(ang));
    vec3 h = in1 * exp(-max(vec3(ang) - r0, 0.0) / vec3(1.7, 1.95, 2.3)) * vec3(1.0, 0.96, 0.92);
    // the sky inside the ring is a little darker than outside it
    float inner = smoothstep(21.6, 12.0, ang) * 0.10;
    // parhelia at the halo's distance either side, at the light's elevation
    float el = asin(clamp(hl.z, -1.0, 1.0)), re = asin(clamp(rd.z, -1.0, 1.0));
    float daz = acos(clamp(dot(normalize(rd.xy + 1e-6), normalize(hl.xy + 1e-6)), -1.0, 1.0));
    float dogAz = radians(22.0) / max(cos(el), 0.3);
    float dE = degrees(re - el);
    vec3 dA = degrees(daz - dogAz) - vec3(-0.5, 0.0, 0.6);
    vec3 dogs = exp(-dA * dA / 0.5 - dE * dE / 1.6) * smoothstep(45.0, 20.0, degrees(el)) * 2.2;
    dogs += exp(-max(dA, 0.0) / 3.5 - dE * dE / 1.2) * step(0.0, dA.g) * 0.5 * smoothstep(45.0, 20.0, degrees(el));    // their tails, pointing away
    col += lightColor(10.0) * (h + dogs - inner) * halo * 0.2;
  }
  float bow = min(ex.b, 1.0);
  if (bow > 0.002 && u_light.z > -0.02) {
    float ang = degrees(acos(clamp(dot(rd, -u_light), -1.0, 1.0)));
    vec3 p1 = ring(ang, vec3(42.3, 41.6, 40.7), 0.7);
    vec3 p2 = ring(ang, vec3(50.6, 51.6, 53.0), 1.1) * 0.42;
    float alex = smoothstep(42.6, 43.5, ang) * (1.0 - smoothstep(49.5, 50.4, ang));
    col += lightColor(1.0) * ((p1 + p2) * 0.12 - alex * 0.012) * bow;
  }

  // lightning: the cloud lit from within by this frame's flashes, and the air and rain round the channel
  if (u_flashOn > 0.5) {
    col += u_flashCol * flashAt(uv, sceneT);
    for (int i = 0; i < 3; i++) {
      vec4 f = u_flash[i];
      if (f.w < 0.001) continue;
      // (the ray's nearest pass by the light: by a point, or by a channel standing straight down)
      vec3 toF = f.xyz - u_camPos;
      float tc = max(dot(toF, rd), 0.0);
      if (u_flashLen[i] > 0.0) {
        // closest approach between the ray and the channel standing below the cloud, by a few steps along it
        // (and only where the ray gets that far: not through the ground in front)
        float best = 1e9;
        for (int k = 0; k <= 8; k++) {
          vec3 q = vec3(f.xy, f.z - u_flashLen[i] * float(k) / 8.0) - u_camPos;
          float tq = dot(q, rd);
          if (tq <= 0.0 || tq > sceneT + 0.05) continue;
          best = min(best, length(q - rd * tq));
        }
        float air = (exp(-best * best / 0.3) * 0.025 + exp(-best / 2.0) * 0.003) * T;
        col += u_flashCol * f.w * air * 0.22;
        continue;
      }
      if (tc > sceneT + 0.05) continue;
      float miss = length(toF - rd * tc);
      float air = (exp(-miss * miss / 2.0) * 0.002 + exp(-miss / 4.0) * 0.0004) * T;
      col += u_flashCol * f.w * air * 0.22;
    }
  }

  // rain or snow falling close by, lit by the sky all round it
  if (u_fall.x + u_fall.y > 0.0) {
    vec2 f = falling(rd, sceneT);
    vec3 air = mix(dome, rim, 0.6) + vec3(dot(bg * T + cl.rgb, vec3(0.2126, 0.7152, 0.0722))) * 0.35;
    col += air * 0.55 * f.x;
    col = mix(col, air * 1.5, min(f.y, 1.0) * 0.85);
  }

  // the sun's glare in the eye (or the lens): what is left of the disc after the cloud in front of it
  if (u_glare.z > 0.5) {
    vec2 d = (uv - u_glare.xy) * vec2(u_aspect, 1.0);
    float r2 = dot(d, d);
    float vis = clamp(texture(u_cloud, u_glare.xy).a, 0.0, 1.0);
    vis *= texture(u_bgDepth, u_glare.xy).r >= u_far * 0.99 ? 1.0 : 0.0;
    col += u_sunCol * vis * (0.0020 / (r2 + 0.0016) + 0.018 * exp(-r2 * 22.0));
  }

  // (white balance: sunlight as it is on an ordinary afternoon is what looks white, not sunlight in space)
  col = max(col, vec3(0.0)) * u_exposure * u_wb;
  col = tonemap(col);
  // the look: a touch of contrast and saturation in the mid tones
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.0 + 0.10 * u_grade);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.10 * min(u_grade, 1.0));
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  // dither (triangular, one 8-bit step, blue noise): no banding in the long smooth gradients
  float n1 = blue(gl_FragCoord.xy, 4.0), n2 = blue(gl_FragCoord.xy + 31.0, 5.0);
  col += (n1 + n2 - 1.0) / 255.0;
  o = vec4(col, 1.0);
}`;

// ------------------------------------------------------------------ lightning bolts
// Each path of a flash's channel is a strip, mitred at its joints in screen space so that, added on to the
// picture, no joint is lit twice (that drew a bead at every kink). The leader reveals the channel from where
// it began; the strokes light the main channel, the branches, and a fork to a second contact, each by itself.
export const BOLT_VS = /* glsl */ `#version 300 es
in vec3 a_prev;
in vec3 a_cur;
in vec3 a_next;
in vec4 a_attr;      // side (-1, 1), width, class (0 main channel, 1 branch, 2 fork to the ground), km along the channel
in float a_tip;      // 0 where this path leaves its parent .. 1 at its end
uniform mat4 u_vp;
uniform vec2 u_res;
uniform float u_width;       // half-width, px
uniform vec3 u_camPos;
uniform vec2 u_push;         // side view: a storm in the cut-away part flashes on the face of the cut
out float v_side;
out float v_cls;
out float v_s;
out float v_tip;
out float v_dist;
out float v_dead;
vec2 scr(vec4 c) { return c.xy / c.w * u_res * 0.5; }
// Channel close to the eye or behind it: each point is brought forward along its path to 50 m in front, and
// a point with nothing in front of it on either side is dropped (the triangles it belongs to are discarded):
// projected as they stand, they would be drawn as slivers across the whole picture.
const float NEAR_W = 0.05;
vec4 clipTo(vec4 a, vec4 b) { return mix(a, b, (NEAR_W - a.w) / (b.w - a.w)); }
void main() {
  vec3 pv = a_prev, cu = a_cur, nx = a_next;
  pv.xy += u_push; cu.xy += u_push; nx.xy += u_push;
  vec4 cp = u_vp * vec4(pv, 1.0), cc = u_vp * vec4(cu, 1.0), cn = u_vp * vec4(nx, 1.0);
  v_dead = 0.0;
  if (cc.w < NEAR_W) {
    if (cn.w >= NEAR_W) cc = clipTo(cc, cn);
    else if (cp.w >= NEAR_W) cc = clipTo(cc, cp);
    else { v_dead = 1.0; gl_Position = vec4(0.0, 0.0, 2.0, 1.0); v_side = 0.0; v_cls = 0.0; v_s = 0.0; v_tip = 0.0; v_dist = 0.0; return; }
  }
  if (cp.w < NEAR_W) cp = clipTo(cp, cc);
  if (cn.w < NEAR_W) cn = clipTo(cn, cc);
  vec2 sp = scr(cp), sc = scr(cc), sn = scr(cn);
  vec2 d0 = sc - sp, d1 = sn - sc;
  float l0 = length(d0), l1 = length(d1);
  d0 = l0 > 1e-3 ? d0 / l0 : (l1 > 1e-3 ? d1 / l1 : vec2(1.0, 0.0));
  d1 = l1 > 1e-3 ? d1 / l1 : d0;
  vec2 tg = d0 + d1;
  tg = length(tg) > 1e-3 ? normalize(tg) : d0;
  vec2 nrm = vec2(-tg.y, tg.x);
  float miter = 1.0 / max(dot(nrm, vec2(-d0.y, d0.x)), 0.45);
  vec4 c = cc;
  c.xy += nrm * (a_attr.x * u_width * a_attr.y * miter) / (u_res * 0.5) * c.w;
  gl_Position = c;
  v_side = a_attr.x;
  v_cls = a_attr.z;
  v_s = a_attr.w;
  v_tip = a_tip;
  v_dist = length(cu - u_camPos);
}`;

export const BOLT_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec3 u_col;
uniform float u_i;
uniform float u_pass;        // 0 bloom, 1 glow, 2 core
uniform vec4 u_bright;       // main channel, branches, fork, the leader's tip
uniform vec2 u_reveal;       // how far along the channel the leader has come (km), and how long its bright tip is
uniform vec2 u_res;
uniform float u_hazeK;
uniform float u_stylize;     // the side view's diagram: the channel shows faintly through the cloud's cut face
uniform sampler2D u_depth;   // the ground's distance behind each pixel
uniform sampler2D u_cloud;   // a: what the cloud on this line of sight lets through
uniform sampler2D u_cloudEx; // r: how far off that cloud is
in float v_side;
in float v_cls;
in float v_s;
in float v_tip;
in float v_dist;
in float v_dead;
out vec4 o;
void main() {
  if (v_dead > 1e-4 || v_s > u_reveal.x) discard;
  vec2 uv = gl_FragCoord.xy / u_res;
  if (v_dist > texture(u_depth, uv).r * 1.002 + 0.03) discard;        // behind the ground
  // whole in front of the cloud on this line of sight; inside or behind it, what the cloud lets through
  float T = clamp(texture(u_cloud, uv).a, 0.0, 1.0), dc = texture(u_cloudEx, uv).r;
  // (rain is spread along the line of sight, much of it behind the channel: a bolt shows through a curtain of
  // rain, dimmed, and is lost only in the body of the cloud)
  float vis = mix(1.0, sqrt(T), smoothstep(dc - 0.5, dc + 0.4, v_dist));
  vis = max(vis, 0.3 * u_stylize);
  float b = v_cls < 0.5 ? u_bright.x : (v_cls < 1.5 ? u_bright.y : u_bright.z);
  // the leader's tip is its brightest part while it steps down
  if (u_reveal.y > 0.0) b += u_bright.w * smoothstep(u_reveal.x - u_reveal.y, u_reveal.x, v_s);
  // (a branch dims toward its end)
  b *= mix(1.0, 0.3, v_tip * v_tip * step(0.5, v_cls) * step(v_cls, 1.5));
  float d = abs(v_side);
  float prof = u_pass < 0.5 ? exp(-d * d * 4.0) * (1.0 - d) : (u_pass < 1.5 ? exp(-d * d * 5.5) : smoothstep(1.0, 0.3, d));
  // (a branch passing a stone's throw from the eye: its bloom, drawn a fixed width on the screen, would lay a
  // wide wedge of light over everything)
  if (u_pass < 0.5) prof *= smoothstep(0.1, 0.7, v_dist);
  // farther through more air: dimmer
  float air = mix(0.35, 1.0, exp(-v_dist * 0.012 * u_hazeK));
  o = vec4(u_col * prof * b * vis * air * u_i, 0.0);
}`;
