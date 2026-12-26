// GLSL for the Sky view. Units: kilometres, x east, y north, z up, origin on the ground at the point.
//
// How a frame is made (render.js runs the passes, clouds-gl.js has those that draw the clouds):
//   bake      the two model hours being shown are blended (each carried along its own wind), warped off the
//             model's 3 km grid and written into two volumes the size of the model box: the weather
//   light     how much cloud the sun's light has come through, and how open the sky is, everywhere in it
//   shadow    what the clouds leave of the sun on the ground near the point, at cloudlet scale
//   sky       transmittance, multiple scattering and sky-view lookups of a physical atmosphere
//   bg        sky, sun, moon, the Milky Way and the land, at full resolution
//   clouds    one complete, small picture of them every frame, gathered with the ones before into a full one
//   composite haze, light shafts, halos, rainbows, lightning, glare, tone mapping, dither

export const QUAD_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

// ------------------------------------------------------------------ shared scene uniforms and helpers
export const COMMON = /* glsl */ `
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
export const BLUE = /* glsl */ `
uniform sampler2D u_blue;
uniform float u_frame;
uniform float u_cycle;       // how many times the cloud image's 2x2 cycle has come round
float blue(vec2 frag, float k) {
  float b = texelFetch(u_blue, ivec2(mod(frag + k * vec2(17.0, 43.0), 64.0)), 0).r;
  return fract(b + (u_frame + k * 7.0) * 0.61803399);
}
// the same, standing still
float still(vec2 frag) { return texelFetch(u_blue, ivec2(mod(frag, 64.0)), 0).r; }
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
export const DEM = /* glsl */ `
uniform highp sampler2DArray u_dem;
uniform vec3 u_demHalf;      // half-width of each grid, km
uniform vec4 u_demInfo;      // texels per side, mip levels, relief (0 flat .. 1 full), earth curvature 1/(2R) per km
uniform vec3 u_demRange;     // lowest and highest ground, and the level plain beyond the outer grid (km)
uniform float u_demSea;      // sea level in the grids' heights (km; far below everything when not known)
uniform highp int u_demSteps;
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

// the lookups a lit sample needs
export const LIGHTVOL = /* glsl */ `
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
uniform vec2 u_blown;          // how far this height's clouds have drifted
uniform vec4 u_adv;            // xy: how far the earlier hour's clouds have come with the wind, zw: how far the later's still have to go (km)
layout(location = 0) out vec4 o1;
layout(location = 1) out vec4 o2;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float wcDecode(float c) { return c > 0.002 ? exp2(((c * 255.0 - 1.0) * (4.5 / 253.0) - 4.0) * 3.3219281) : 0.0; }
float wcEncode(float v) { return v >= 1e-4 ? (1.0 + 253.0 * clamp((log2(v) * 0.30103 + 4.0) / 4.5, 0.0, 1.0)) / 255.0 : 0.0; }
// (past the box its weather goes on mirrored, as everywhere)
vec3 uvwOf(vec3 p) { return vec3(1.0 - abs(mod(p.xy / BOX + 0.5, 2.0) - 1.0), p.z / ZTOP); }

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
  // (sub-grid, so heights and amounts stay where the model put them). It goes along with the clouds: fixed to
  // the ground, it would push their edges about as they pass.
  vec2 w = xy - u_blown;
  vec3 c1 = vec3(w / 25.6, p.z / 12.8), c2 = vec3(w / 12.8, p.z / 6.4);
  vec4 n = textureLod(u_noise, c1 + vec3(0.37, 0.11, 0.73), 0.0);
  vec4 m = textureLod(u_noise, c2 + vec3(0.71, 0.53, 0.19), 0.0);
  vec4 f = textureLod(u_noise, vec3(w / 4.8, p.z / 4.8) + vec3(0.29, 0.83, 0.47), 1.0);
  // (swells of 6, 3 and 1 km: about 1.5, 0.9 and 0.3 km of displacement)
  vec3 warp = vec3(n.g - 0.5, n.b - 0.5, (m.b - 0.5) * 0.12) * 5.0
            + vec3(m.g - 0.5, m.b - 0.5, (n.g - 0.5) * 0.10) * 2.8
            + vec3(f.g - 0.5, f.b - 0.5, 0.0) * 1.0;
  vec3 q = p + warp;
  vec3 ua = uvwOf(q - vec3(u_adv.xy, 0.0));
  vec4 auxA = texture(u_aux0, ua), volA = texture(u_vol0, ua);
  float cov = auxA.r, base = auxA.b, top = auxA.a;
  float liq = wcDecode(volA.r), ice = wcDecode(volA.g), rain = wcDecode(volA.b), snow = wcDecode(volA.a);
  // (the level at which a deep cloud changes kind wanders by a kilometre or so, on the scale of its turrets)
  float wob = (m.g - 0.5) * 1.9 + (n.b - 0.5) * 0.9;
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
    cov = mix(auxA.r, auxB.r, mx) + 0.3 * mx * (1.0 - mx) * abs(auxA.r - auxB.r);
    kind = kind * wa + kindAt(u_aux1, u_vol1, ub, auxB, volB, wob) * wb;
    base = auxA.b * wa + auxB.b * wb;
    top = auxA.a * wa + auxB.a * wb;
    liq = liq * wa + wcDecode(volB.r) * wb;
    ice = ice * wa + wcDecode(volB.g) * wb;
    rain = mix(rain, wcDecode(volB.b), mx);
    snow = mix(snow, wcDecode(volB.a), mx);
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
uniform vec2 u_anvilAt;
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
    vec2 uv = gl_FragCoord.xy / u_size.xy - u_anvilAt / 120.0, e = 0.5 / u_size.xy;
    vec2 an = texture(u_anvil, uv).rg;
    float g = max(max(an.g, texture(u_anvil, uv + e).g), max(texture(u_anvil, uv - e).g, max(texture(u_anvil, uv + vec2(e.x, -e.y)).g, texture(u_anvil, uv + vec2(-e.x, e.y)).g)));
    float zlo = float(u_layer) * ZTOP / u_size.z, zhi = zlo + ZTOP / u_size.z;
    if (g * u_mammatus > 0.015 && zhi > an.r * ZTOP - 1.8 && zlo < an.r * ZTOP + 0.3) m = 1.0;
  }
  o = vec4(m, 0.0, 0.0, 1.0);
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
uniform float u_limit;       // the faintest that can be seen tonight (magnitude)
uniform float u_large;       // how much larger they are drawn (on the star map, as on any map of the stars)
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
  v_a = min(1.95 * pow(10.0, -0.215 * (m - 1.0)), 5.0) * u_vis * ext * step(0.0, d.z) * tw * smoothstep(u_limit + 0.7, u_limit - 0.9, m);
  v_col = starColor(a_mt.y) * u_iwb;
  v_big = 1.0 - smoothstep(0.6, 3.2, m);
  // (a point at the fifth magnitude, clearly larger at the second, a small sparkling disc at the brightest; sprites smaller
  // than this lose their light to the falloff)
  gl_PointSize = (m < 6.5 ? clamp(4.9 - 0.70 * m, 1.8, 7.0) * (1.0 + 1.7 * v_big) * u_large : mix(2.0, 1.7, min(faint / 4.0, 1.0))) * u_dpr;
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

// The arcs the stars leave while the sky is spun: each turned back about the pole by what it has just gone, fading
export const ARC_VS = /* glsl */ `#version 300 es
in vec3 a_dir;
in vec2 a_mt;
in vec2 a_k;                 // how far back along the arc (0..1), and which side of it
uniform mat4 u_vp;
uniform mat3 u_eq;
uniform vec3 u_camPos;
uniform vec2 u_res;
uniform float u_arc;         // radians
uniform float u_dpr;
uniform float u_vis;
uniform float u_limit;
uniform vec3 u_iwb;
out vec3 v_col;
out float v_side;
vec4 at(float k, out float up) {
  float a = u_arc * k, c = cos(a), s = sin(a);
  vec3 d = u_eq * vec3(a_dir.x * c - a_dir.y * s, a_dir.x * s + a_dir.y * c, a_dir.z);
  up = d.z;
  vec4 p = u_vp * vec4(u_camPos + d * 3000.0, 1.0);
  p.z = p.w * 0.99999;
  return p;
}
vec3 tint(float t) { t = clamp(t, 2500.0, 25000.0) / 100.0; return t < 66.0 ? vec3(1.0, 0.72 + 0.28 * t / 66.0, 0.45 + 0.55 * t / 66.0) : vec3(0.75 + 0.25 * 66.0 / t, 0.85 + 0.15 * 66.0 / t, 1.0); }
void main() {
  float up, u2;
  vec4 p = at(a_k.x, up), q = at(a_k.x + 0.03, u2);
  vec2 t = (q.xy / q.w - p.xy / p.w) * u_res, n = normalize(vec2(-t.y, t.x) + 1e-6);
  float w = clamp(1.5 - 0.22 * a_mt.x, 0.55, 1.5) * u_dpr;
  gl_Position = p;
  gl_Position.xy += n * a_k.y * w * 2.0 / u_res * p.w;
  float near = p.w > 0.0 && q.w > 0.0 ? 1.0 : 0.0;
  v_side = a_k.y;
  v_col = tint(a_mt.y) * u_iwb * near * (1.0 - a_k.x) * (1.0 - a_k.x) * min(1.2 * pow(10.0, -0.20 * (a_mt.x - 1.0)), 2.2) * u_vis * smoothstep(-0.02, 0.10, up) * smoothstep(u_limit + 0.5, u_limit - 1.0, a_mt.x) * 0.075;
}`;
export const ARC_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_depth;
uniform vec2 u_res;
uniform float u_far;
in vec3 v_col;
in float v_side;
out vec4 o;
void main() {
  if (texture(u_depth, gl_FragCoord.xy / u_res).r < u_far * 0.99) discard;
  o = vec4(v_col * (1.0 - v_side * v_side), 0.0);
}`;

// The constellation figures: thin lines between their stars, which stop a little short of them. Each piece of a line is
// a strip a little wider than the line, which fades out across it: smooth at any slant.
export const FIGURE_VS = /* glsl */ `#version 300 es
in vec3 a_dir;   // equatorial unit vector
in vec3 a_to;    // ... and that of the piece's other end
in vec3 a_k;     // 0 at one star .. 1 at the next; which side of the line; which end of the piece
uniform mat4 u_vp;
uniform mat3 u_eq;
uniform vec3 u_camPos;
uniform vec2 u_res;
uniform float u_dpr;
out float v_at;
out float v_up;
out float v_side;
void main() {
  vec3 d = u_eq * a_dir;
  gl_Position = u_vp * vec4(u_camPos + d * 3000.0, 1.0);
  vec4 q = u_vp * vec4(u_camPos + u_eq * a_to * 3000.0, 1.0);
  gl_Position.z = gl_Position.w * 0.99999;
  vec2 t = (q.xy / max(q.w, 1e-3) - gl_Position.xy / max(gl_Position.w, 1e-3)) * u_res * a_k.z;
  vec2 n = normalize(vec2(-t.y, t.x) + 1e-6);
  gl_Position.xy += n * a_k.y * (0.6 * u_dpr + 1.0) * 2.0 / u_res * gl_Position.w;
  v_at = a_k.x; v_up = gl_Position.w > 0.0 && q.w > 0.0 ? d.z : -1.0; v_side = a_k.y * (0.6 * u_dpr + 1.0);
}`;
export const FIGURE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_depth;
uniform vec2 u_res;
uniform float u_far;
uniform vec3 u_col;
uniform float u_dpr;
in float v_at;
in float v_up;
in float v_side;
out vec4 o;
void main() {
  if (texture(u_depth, gl_FragCoord.xy / u_res).r < u_far * 0.99) discard;
  o = vec4(u_col * clamp(0.6 * u_dpr + 0.5 - abs(v_side), 0.0, 1.0) * smoothstep(0.0, 0.12, v_at) * smoothstep(1.0, 0.88, v_at) * smoothstep(-0.01, 0.12, v_up), 0.0);
}`;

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
  o = vec4(texelFetch(u_land, ivec3(gl_FragCoord.xy, int(u_layer)), 0).rgb, smoothstep(0.05, 0.25, green) * (1.0 - smoothstep(0.024, 0.052, l)));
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

// ------------------------------------------------------------------ final image
export const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
${COMMON}
${BLUE}
${LIGHTVOL}
uniform vec2 u_res;
uniform sampler2D u_bg;        // the sky
uniform sampler2D u_land;      // the land, rolled off (ground-gl.js), as much of each pixel as it covers ...
uniform sampler2D u_landCov;   // ... which is this much ...
uniform float u_enc;
uniform sampler2D u_bgDepth;   // ... and how far off it is
uniform sampler2D u_cloud;
uniform sampler2D u_cloudEx;
uniform sampler2D u_shadow;
uniform float u_shadowSpan;
uniform vec3 u_sunDir;
uniform vec3 u_sunCol;
uniform vec3 u_moonDir;
uniform vec3 u_moonCol;
uniform float u_exposure;
uniform vec4 u_flash[3];       // lightning: xyz position (km), w intensity ...
uniform float u_flashLen[3];   // ... and how far it reaches straight down (a channel below the cloud)
uniform vec3 u_flashCol;
uniform sampler2D u_curEx;     // this frame's rays: a = the lightning in the cloud
uniform vec2 u_rayRes;         // how many rays there are of it, and ...
uniform vec2 u_jitter;         // ... where in their cells they went through
uniform float u_flashOn;
uniform float u_rays;          // crepuscular ray strength
uniform float u_far;
uniform vec3 u_glare;          // the sun's place on screen (uv), and whether it is in front of the camera
uniform float u_aspect;
uniform float u_grade;         // how much of the look (contrast, saturation) to apply
uniform vec3 u_wb;             // white balance
uniform float u_aside;         // 1: the clouds are set aside, for the star map or the telescope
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

// This frame's lightning in the cloud, from this frame's rays alone (a flash is over long before a picture could
// be gathered), softened over a few of them: its light is diffuse anyway.
float flashAt(vec2 uv, float sceneT) {
  vec2 f = uv * u_rayRes - u_jitter;
  vec2 i0 = floor(f);
  ivec2 lim = ivec2(u_rayRes) - 1;
  float s = 0.0, ws = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    ivec2 ii = clamp(ivec2(i0) + ivec2(x, y), ivec2(0), lim);
    vec2 dd = vec2(ii) - f;
    float w = exp(-dot(dd, dd) * 0.8);
    s += texelFetch(u_curEx, ii, 0).a * w;
    ws += w;
  }
  return s / ws;
}
// the nearest point of a lightning light: a point in the cloud, or a channel reaching down from it
vec3 flashPoint(int k, vec3 p) { vec4 f = u_flash[k]; return vec3(f.xy, clamp(p.z, f.z - u_flashLen[k], f.z)); }

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec3 rd = rayDir(uv * 2.0 - 1.0);
  vec3 bg = texture(u_bg, uv).rgb;
  float cov = texture(u_landCov, uv).r, landT = texture(u_bgDepth, uv).r;
  vec3 dome = skyDome(), rim = skyRim();
  // The picture of the clouds is whole behind the skyline too (clouds-gl.js): the land is laid over it with its own
  // smooth edge, and only cloud nearer than the land here is laid over the land.
  vec4 cl = texture(u_cloud, uv), ex = texture(u_cloudEx, uv);
  float T = clamp(cl.a, 0.0, 1.0);
  ex.r = T < 0.999 ? ex.r / (1.0 - T) : u_far;
  if (u_aside > 0.0) { float left = 1.0 - u_aside; T = 1.0 - (1.0 - T) * left; cl.rgb *= left; ex.gb *= left; }
  vec3 glow, tr = through(u_camPos, rd, min(ex.r, u_far), glow);
  // (the haze under cloud glows only with what the cloud lets down: dimmer than under open sky, and grey)
  float lit0 = 1.0;
  if (T < 0.998 && glow.g > 0.002) {
    vec3 up = vec3(0.0, 0.0, u_zOff);
    lit0 = airLit(u_camPos - up, u_camPos + rd * min(ex.r, 60.0) - up);
  }
  vec3 col = bg;
  if (T < 0.999) {
    // distant cloud fades into the haze like the ground does: against the sky it takes the sky's own colour there, so
    // far cloud melts into it (but never the brilliance of the sun's or moon's disc behind it)
    // (under a deck there is no sky to melt into: the air there is as bright as what the deck lets down)
    vec3 h = mix(mix(vec3(dot(rim, vec3(0.2126, 0.7152, 0.0722))), rim, 0.3) * 0.9 * u_leak, min(bg, rim * 2.0 + 1e-5), lit0);
    col = bg * T + max(cl.rgb, vec3(0.0)) * tr + h * (1.0 - T) * glow;
  }
  float sceneT = u_far;
  if (cov > 0.002) {
    vec3 e = min(texture(u_land, uv).rgb / cov, vec3(0.998));
    vec3 land = e * e / (1.0 - e * e) / u_enc;
    if (T < 0.999 && ex.r < landT * 1.005) {
      vec3 h = rim * 0.9 + lightColor(1.0) * 0.004;
      h = mix(vec3(dot(h, vec3(0.2126, 0.7152, 0.0722))), h, 0.3 + 0.7 * lit0) * mix(u_leak, 1.0, lit0);
      land = land * T + max(cl.rgb, vec3(0.0)) * tr + h * (1.0 - T) * glow;
    }
    col = mix(col, land, cov);
    if (cov > 0.5) { sceneT = landT; if (ex.r >= landT * 1.005) { ex = vec4(landT, 0.0, 0.0, 0.0); T = 1.0; } }
  }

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
        if (in_ > 0.0) lit1 = mix(lit1, exp(-texture(u_shadow, suv).r), in_);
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
  float n1 = still(gl_FragCoord.xy), n2 = still(gl_FragCoord.xy + 31.0);
  col += (n1 + n2 - 1.0) / 255.0;
  o = vec4(col, 1.0);
}`;

// how open the sky is: the cloud picture's clear share, for a coarse grid that is read back (render.js openAt)
export const OPEN_FS = /* glsl */ `#version 300 es
precision mediump float;
uniform sampler2D u_clouds;
out vec4 o_col;
void main() { o_col = vec4(textureLod(u_clouds, gl_FragCoord.xy / vec2(48.0, 27.0), 0.0).a); }`;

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
  float T = clamp(texture(u_cloud, uv).a, 0.0, 1.0), dc = T < 0.999 ? texture(u_cloudEx, uv).r / (1.0 - T) : 900.0;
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
