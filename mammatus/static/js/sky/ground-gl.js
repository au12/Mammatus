// GLSL for the land of the Sky view: the terrain as a mesh, the trees standing on it, and the sky behind them.
// Units and axes as in shaders.js (kilometres, x east, y north, z up, origin at the point).
//
//   sky     air, sun, moon, the Milky Way: every pixel
//   land    nested square grids round the point, each twice as coarse as the one inside it, lifted onto the
//           terrain: what stands against the sky is an edge of real geometry, smoothed by the hardware
//   trees   every tree within a couple of miles is planted once, when the place loads, and stays where it is;
//           each is a picture of a whole tree, taken here from sixteen sides when the view first opens
//   canopy  the shade they throw on the ground, seen from the sun
import { COMMON, DEM, LIGHTVOL } from "./shaders.js";

// ------------------------------------------------------------------ what the sky and the land share
const SCENE = /* glsl */ `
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

uniform float u_clear;           // 1 with the sun clear of the skyline .. 0 behind a mountain
// aerial perspective: boundary-layer haze and air between the camera and something t away. The haze glows
// with the light that reaches it, so under a storm or a solid deck the far country goes dull instead of
// shining through the rain like a clear day's horizon.
vec3 hazed(vec3 col, vec3 ro, vec3 rd, float t) {
  vec3 glow, tr = through(ro, rd, t, glow);
  float t0 = 0.0;
  if (u_cut.w > 0.5) { float den = dot(rd.xy, u_cut.xy); if (den > 1e-6) t0 = clamp((u_cut.z - dot(ro.xy, u_cut.xy)) / den, 0.0, t); }
  float lit = airLit(toBox(ro + rd * t0), toBox(ro + rd * t));
  vec3 air = skyColor(normalize(vec3(rd.xy, max(rd.z, 0.02 * (1.0 - u_stylize)))));       // (the slice's far country goes over into the backdrop just above it)
  air = mix(min(air, skyRim() * 1.1), air, u_clear);       // (behind a mountain, no glare of the sun's in the air on this side of it)
  air = mix(vec3(dot(air, vec3(0.2126, 0.7152, 0.0722))), air, 0.3 + 0.7 * lit) * mix(u_leak, 1.0, lit) * glow;
  // Looking down from far up, the veil over the land is what the sun lights in the air below, and has nothing to do with
  // the sky at eye level (which up there is black).
  float down = smoothstep(4.0, 13.0, ro.z) * smoothstep(-0.06, -0.32, rd.z);
  if (down > 0.0) { float mu = dot(rd, u_light); air = mix(air, (1.0 - tr) * lightColor(5.0) * 0.022 * (1.0 + mu * mu), down); }
  return col * tr + air;
}

// An eye takes in the land and the sky above it at once, a camera set for the sky does not: the land is lifted,
// most when the sun is low and the sky far outshines it.
uniform float u_lift;
uniform vec3 u_lid;               // an overcast goes on past the edge of the weather: how closed it is, the slope to its base there
uniform float u_bounce;          // sunlit clouds standing round a broken sky light the shade between them: how much of that there is

`;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${DEM}
${LIGHTVOL}
${SCENE}`;

// ------------------------------------------------------------------ the sky
export const SKY_FS = /* glsl */ `${HEAD}
layout(location = 0) out vec4 o;
uniform sampler2D u_aurora;      // the northern lights (aurora.js), at a fraction of the size
uniform float u_auroraK;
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
  vec3 rd = rayDir(ndc), ro = u_camPos;
  vec3 col = skyAt(rd, ndc);
  if (u_auroraK > 0.0) col += texture(u_aurora, gl_FragCoord.xy / u_res).rgb * u_auroraK;
  // (low down, most of what shines is the air of the last few dozen kilometres: under a wide deck it is in shade)
  if (u_stylize < 0.01 && rd.z < 0.16) col = mix(col, hazed(col, ro, rd, 55.0), smoothstep(0.16, 0.07, rd.z));
  if (u_lid.x > 0.0) {
    vec3 rim = skyRim();
    col = mix(col, mix(vec3(dot(rim, vec3(0.2126, 0.7152, 0.0722))), rim, 0.3) * 0.9 * u_leak, u_lid.x * (1.0 - smoothstep(u_lid.y * 0.9, u_lid.y * 1.7, rd.z)));
  }
  o = vec4(max(col, vec3(0.0)), 1.0);
}`;

// ------------------------------------------------------------------ the land
// Colours go into eight bits a channel, rolled off so that a glint keeps its place above white: four samples a
// pixel of these cost what one of the usual kind would. u_enc: how bright "white" is.
const ENCODE = /* glsl */ `
uniform float u_enc;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oCov;
void put(vec3 c, float a, float cov) {
  vec3 x = max(c, vec3(0.0)) * u_enc;
  float d = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  o = vec4((sqrt(x / (1.0 + x)) + d / 255.0) * cov, a);        // (as the samples that missed it count for nothing, so does the part of it that has faded)
  oCov = vec4(cov, 0.0, 0.0, 1.0);
}`;

const TREES = /* glsl */ `
uniform vec4 u_trees;            // are there any (0..1, while they grow in), how far they stand (km), the tallest (km), conifers (0..1)
uniform sampler2D u_canopy;      // r: the shade trees throw on the ground, g: how much wood stands there; u_trees.y to each side
vec2 canopyAt(vec2 xy, float foot) {
  vec2 uv = xy / (2.0 * u_trees.y) + 0.5;
  float r = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  if (r > 0.5) return vec2(0.0);
  float lod = max(log2(foot * float(textureSize(u_canopy, 0).x) / (2.0 * u_trees.y)), 0.0);
  return textureLod(u_canopy, uv, lod).rg * u_trees.x * (1.0 - smoothstep(0.44, 0.5, r));
}
`;

const COVER = /* glsl */ `
// What covers the ground (data/landcover.py): how much of a spot is water (r), trees (g), bare (b), built up (a). Four
// squares round the point, each coarser than the one inside it.
uniform highp sampler2DArray u_cover;
uniform float u_coverOn;
const vec4 COVER_HALF = vec4(4.0, 16.0, 64.0, 256.0);
vec4 coverAt(vec2 xy, float foot) {
  float r = max(abs(xy.x), abs(xy.y)), left = 1.0;
  vec4 acc = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    float H = COVER_HALF[k];
    if (r > H * 0.99 && k < 3) continue;
    float w = k == 3 ? 1.0 : 1.0 - smoothstep(H * 0.90, H * 0.985, r);
    acc += textureLod(u_cover, vec3(xy / (2.0 * H) + 0.5, float(k)), max(0.0, log2(foot * 256.0 / H))) * (w * left);
    left *= 1.0 - w;
    if (left < 0.01) break;
  }
  return acc;
}
`;

const WOODED = /* glsl */ `
// How wooded a place is, 0..1: from the map of what covers it, or worked out from each picture when it came in
// (WOODMASK_FS) and kept in its alpha.
float wooded(vec2 xy, float foot) {
  if (u_coverOn > 0.5) return coverAt(xy, foot).g;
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
  return sum;
}
`;

export const LAND_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
in vec2 a_at;                    // a corner of the tile's grid, 0..n
in vec4 a_tile;                  // its south-west corner, the spacing, and how far its level reaches (km)
uniform mat4 u_vp;
uniform vec2 u_lat0;
uniform float u_wall;            // drawing the cut face of the earth instead: a_at.x along the cut, a_at.y 1 at the top
uniform vec4 u_cutLine;          // ... where: a point on it, its direction (km)
uniform vec4 u_trees;
uniform highp sampler2DArray u_land;
uniform float u_landHalf[6];
uniform vec4 u_landGain[6];
uniform float u_landPx;
out vec3 v_p;
out float v_raise;
${DEM}
vec2 landXY(vec2 xy) {
  float d = xy.y / 6371.0, tl = tan(radians(u_lat0.x));
  return vec2(xy.x, xy.y + 6371.0 * (0.5 * tl * d * d + (1.0 + 2.0 * tl * tl) / 6.0 * d * d * d));
}
${COVER}
${WOODED}
void main() {
  if (u_wall > 0.5) {
    vec2 xy = u_cutLine.xy + u_cutLine.zw * (a_at.x - 0.5);
    float top = demH(xy);
    v_p = vec3(xy, mix(top - 9.0, top, a_at.y)); v_raise = 0.0;
    gl_Position = u_vp * vec4(v_p, 1.0);
    return;
  }
  float s = a_tile.z, H = a_tile.w;
  vec2 xy = a_tile.xy + a_at * s;
  // toward its rim a level turns into the next one: every other corner slides onto its neighbour, and heights are read
  // as that one reads them, so the two meet without a crack and nothing jumps
  float m = smoothstep(0.72, 0.96, max(abs(xy.x), abs(xy.y)) / H);
  vec2 odd = mod(floor(xy / s + 0.5), 2.0);
  xy -= odd * s * m;
  float z = demH(xy, s * mix(1.0, 2.0, m));
  // past the last planted tree the woods go on as a raised, ragged cover
  v_raise = 0.0;
  if (u_trees.x > 0.0) {
    float r = length(xy), far = smoothstep(0.86, 0.99, r / u_trees.y) * (1.0 - smoothstep(18.0, 30.0, r));
    if (far > 0.0) { v_raise = far * u_trees.x * smoothstep(0.25, 0.75, wooded(xy, max(s, 0.03))) * u_trees.z * 0.72; z += v_raise; }
  }
  v_p = vec3(xy, z);
  gl_Position = u_vp * vec4(v_p, 1.0);
}`;

export const LAND_FS = /* glsl */ `${HEAD}
${ENCODE}
uniform float u_wall;
in vec3 v_p;
in float v_raise;
uniform sampler2D u_cloud;       // the clouds as they were last drawn, for the water to mirror ...
uniform float u_cloudK;          // ... if there are any
uniform mat4 u_vpS;              // where a direction lies on the screen
${TREES}
${COVER}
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

// the land as a mirror shows it: the colours of the pictures, lit, and no more
vec3 glimpse(vec3 q, float foot) {
  float e = max(2.0 * u_demHalf[demLayer(q.xy)] / u_demInfo.x, foot);
  vec3 n = normalize(vec3(demH(q.xy - vec2(e, 0), foot) - demH(q.xy + vec2(e, 0), foot), demH(q.xy - vec2(0, e), foot) - demH(q.xy + vec2(0, e), foot), 2.0 * e));
  vec4 pic = landAt(q.xy, foot, vec2(0.0));
  vec3 alb = mix(vec3(0.10, 0.11, 0.07), 1.0 - exp(-2.2 * pic.rgb / max(pic.a, 1e-3)), pic.a);
  alb = mix(alb, vec3(0.8, 0.83, 0.87), u_snow * smoothstep(0.35, 0.75, n.z));
  vec2 cl = cloudLight(q);
  vec3 E = lightColor(q.z + u_elev) * (max(dot(n, u_light), 0.0) * cl.x + max(u_light.z, 0.0) * max(cl.y - cl.x, 0.0) * 0.8)
         + skyDome() * PI * (0.5 + 0.5 * n.z) * mix(u_leak + 0.03, 1.0, cl.y);
  return alb * E / PI * u_lift;
}

// Water: dark from above, a mirror toward the horizon. It shows the sky, the clouds as they stand in the picture, and
// the hills across it; the wind ruffles the open sea, a lake or a fjord lies stiller.
vec3 waterColor(vec3 p, vec3 ro, vec3 rd, float t, float foot, float inland, vec3 sun, vec3 dome, vec2 cl) {
  // (waves large enough to see from here tilt the mirror, the rest are a roughness: at a slant a pixel is long, and
  // takes in many of them)
  float span = foot / sqrt(max(-rd.z, 0.004)), wv = 1.0 - smoothstep(0.0008, 0.0065, span);
  vec2 wt = vec2(0.0);
  if (wv > 0.0) {
    int oct = span < 0.0009 ? 3 : span < 0.0022 ? 2 : 1;
    vec2 w = p.xy * vec2(70.0, 120.0) + u_clock * 0.02;
    float w0 = fbm2(w, oct);
    wt = vec2(fbm2(w + vec2(0.4, 0.0), oct), fbm2(w + vec2(0.0, 0.4), oct)) - w0;
  }
  vec3 wn = normalize(vec3(-wt * mix(0.5, 0.075, inland) * wv, 1.0));
  float grey = 1.0 - clamp(dot(-rd, wn), 0.0, 1.0), fres = 0.02 + mix(0.62, 0.95, inland) * pow(grey, 5.0);
  vec3 rf = reflect(rd, wn);
  rf = normalize(vec3(rf.xy, max(rf.z, 0.004) + (1.0 - inland) * (0.015 + 0.07 * (1.0 - wv))));      // (a rough sea shows the sky from higher up)
  // the sky, and what clouds stand in it
  vec3 sky = skyColor(rf), mirror = sky * mix(0.35, 1.0, cl.y);
  if (u_cloudK > 0.0) {
    vec4 c = u_vpS * vec4(u_camPos + rf * 400.0, 1.0);
    vec2 uv = c.xy / max(c.w, 1e-3) * 0.5 + 0.5;
    float in_ = c.w > 0.0 ? smoothstep(0.0, 0.08, min(uv.x, 1.0 - uv.x)) * smoothstep(0.0, 0.10, 1.0 - uv.y) * step(0.0, uv.y) : 0.0;
    if (in_ > 0.0) { vec4 k = textureLod(u_cloud, uv, 0.0); mirror = mix(mirror, sky * clamp(k.a, 0.0, 1.0) + max(k.rgb, vec3(0.0)) * 0.9, in_ * u_cloudK); }
  }
  // the country beyond it
  if (foot < 0.15 && fres > 0.03 && u_cut.w < 0.5) {
    vec3 from = vec3(p.xy, max(p.z, demH(p.xy)) + 0.002);
    float th = demTrace(from, rf, 0.015, 60.0, u_pix * 2.0);
    vec3 q = from + rf * th;
    bool leaf = false;
    // (trees on the near shore stand higher than its ground)
    if (foot < 0.03 && u_coverOn > 0.5) {
      float s = 0.03 * (1.0 + 0.5 * hash12(floor(p.xy * 400.0)));
      for (int i = 0; i < 9; i++) {
        if (th > 0.0 && s > th) break;
        vec3 w = from + rf * s;
        if (w.z - demH(w.xy, s * 0.1) < 0.017 * coverAt(w.xy, 0.02).g) { th = s; q = w; leaf = true; break; }
        s *= 1.55;
      }
    }
    if (th > 0.0) {
      vec3 g = glimpse(q, max(foot, th * 0.002));
      mirror = hazed(leaf ? g * 0.55 : g, from, rf, th);
    }
  }
  // What comes up out of it: the deep blue of the sea, a lake's darker green, and where the pictures show more (a lagoon,
  // the milk of a glacier) that
  vec4 pic = landAt(p.xy, max(foot, 0.03), vec2(0.0));
  vec3 up = mix(vec3(0.032, 0.104, 0.20), vec3(0.018, 0.050, 0.062), inland), seen = 1.0 - exp(-2.2 * pic.rgb / max(pic.a, 1e-3));
  float milk = pic.a * smoothstep(0.05, 0.20, max(seen.g, seen.b) - 0.6 * seen.r);
  up = mix(up, seen * vec3(0.62, 0.92, 0.95), milk * 0.85);
  vec3 sea = up * (sun * max(u_light.z, 0.0) * (cl.x + 0.5 * (cl.y - cl.x)) / PI + dome * cl.y) + mirror * fres * mix(0.8, 1.0, inland);
  // the sun's road on the water: every wave that happens to face right flashes it (Cox and Munk's slopes)
  if (u_light.z > -0.01) {
    vec3 hv = normalize(normalize(vec3(u_light.xy, max(u_light.z, 0.004))) - rd);
    float t2 = dot(hv.xy - wn.xy * hv.z, hv.xy - wn.xy * hv.z) / max(hv.z * hv.z, 1e-3), sg = mix(0.022, 0.0045, inland);
    float glint = exp(-t2 / sg) / (3.1416 * sg) / (4.0 * max(-rd.z, 0.02) * pow(max(hv.z, 0.05), 4.0));
    float f2 = 0.02 + 0.98 * pow(1.0 - clamp(dot(-rd, hv), 0.0, 1.0), 5.0);
    sea += sun * cl.x * min(glint * f2, 6.0) * 0.30;
  }
  return hazed(sea, ro, rd, t);
}

// Lamps where there are houses, at night: one to a cell, each its own warmth. Seen from farther off the cells grow, and
// the lamps in them run together.
vec3 lamps(vec2 xy, float foot, float houses) {
  vec3 sum = vec3(0.0);
  float l = max(log2(max(foot, 1e-5) * 3.2 / 0.055), 0.0), k0 = floor(l);
  for (int i = 0; i < 2; i++) {
    float c = 0.055 * exp2(k0 + float(i)), w = i == 0 ? 1.0 - (l - k0) : l - k0;
    vec2 g = xy / c, id = floor(g);
    float h = hash12(id + 0.37 * (k0 + float(i)));
    vec2 at = 0.5 + 0.55 * (vec2(hash12(id + 7.1), hash12(id + 19.7)) - 0.5);
    float d = length(g - id - at) * c, r = max(0.0045, foot * 0.75);
    vec3 warm = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.84, 0.62), step(0.62, fract(h * 53.0)));
    sum += warm * w * step(h, 1.35 * houses) * (0.55 + 0.9 * fract(h * 17.0)) * exp(-d * d / (r * r));
  }
  return sum;
}

// the ground at a spot the camera sees, t away along rd
vec3 groundColor(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  // the slope, measured over a texel (or a pixel, when that is larger) each way: smooth, not faceted
  float foot = t * u_pix;
  vec2 ll = lonlat(p.xy);
  vec2 tuv = vec2((ll.x + 180.0) / 360.0, (90.0 - ll.y) / 180.0);
  vec3 tex = imagery(tuv);
  vec2 cl = cloudLight(p);
  vec3 sun = lightColor(p.z + u_elev);
  vec3 dome = skyDome();
  // Water: where the map of what covers the land says so. Without one, ground at sea level that the imagery doesn't show
  // as land (basins below sea level are land).
  float out_ = max(abs(p.x), abs(p.y));
  bool known = u_coverOn > 0.5 && out_ < 250.0;
  vec4 cover = known ? coverAt(p.xy, foot) : vec4(0.0);
  float wet = 0.0, shore = 0.0;
  vec3 water = vec3(0.0);
  if (known) {
    float cell = 2.0 * (out_ < 3.9 ? 4.0 : out_ < 15.7 ? 16.0 : out_ < 63.0 ? 64.0 : 256.0) / 512.0, soft = clamp(0.6 * foot / cell, 0.045, 0.5);
    float x = cover.r + (fbm2(p.xy * 55.0, 3) - 0.44) * 0.42 * (1.0 - smoothstep(0.004, 0.02, foot)) * step(0.02, cover.r) * step(cover.r, 0.98);
    wet = smoothstep(0.5 - soft, 0.5 + soft, x);
    // (water lies level: where a cliff's foot reaches into it, that is rock)
    if (wet > 0.004 && coverAt(p.xy, max(foot, 0.15)).r < 0.985) {
      float h = max(2.0 * u_demHalf[demLayer(p.xy)] / u_demInfo.x, 0.5 * foot);
      wet *= 1.0 - smoothstep(0.10, 0.28, length(vec2(demH(p.xy + vec2(h, 0), foot) - demH(p.xy - vec2(h, 0), foot), demH(p.xy + vec2(0, h), foot) - demH(p.xy - vec2(0, h), foot))) / (2.0 * h));
    }
    shore = smoothstep(0.10, 0.5, x) * (1.0 - wet);
  } else {
    float asl = (demH(p.xy) + u_demInfo.w * dot(p.xy, p.xy)) / max(u_demInfo.z, 1e-3) - u_demSea;
    bool land = max(tex.r, tex.g) > tex.b + 0.06 && tex.r + tex.g + tex.b > 0.54;
    wet = asl < 0.0008 && !land ? 1.0 : 0.0;
  }
  if (wet > 0.004) {
    float inland = known ? 1.0 - smoothstep(0.42, 0.95, coverAt(p.xy, 5.0).r) : 0.0;
    water = waterColor(p, ro, rd, t, foot, inland, sun, dome, cl);
    if (wet > 0.996) return water;
  }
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
  float near = u_trees.x * (1.0 - smoothstep(0.0012, 0.0070, foot)) * (1.0 - smoothstep(0.30, 0.75, length(p.xy)));
  if (near > 0.0) {
    vec4 wide = landAt(p.xy, 0.075, vec2(0.0));
    vec3 field = mix(alb, 1.0 - exp(-2.2 * wide.rgb / max(wide.a, 1e-3)), wide.a);
    float lf = dot(field, vec3(0.30, 0.59, 0.11)), veg = smoothstep(-0.05, 0.12, (field.g - 0.55 * field.r - 0.45 * field.b) / (lf + 0.004));
    // (sand, rock, salt and snow keep the colour the pictures give them)
    float bare = smoothstep(0.30, 0.75, cover.b);
    vec3 stone = field;
    field = mix(field, clamp(lf, 0.045, 0.16) * mix(vec3(1.05, 1.0, 0.70), vec3(0.95, 1.16, 0.46), veg), 0.7);
    float drift = fbm2(p.xy * 60.0, 3), tuss = fbm2(p.xy * 640.0 + drift * 4.0, 3), blade = vnoise(vec2(p.x + p.y, p.y - p.x) * 4200.0);
    float fine = 1.0 - smoothstep(0.0003, 0.0016, foot);
    field *= mix(vec3(0.80, 0.88, 0.80), vec3(1.30, 1.16, 1.02), smoothstep(0.25, 0.70, drift)) * (0.66 + 0.76 * tuss) * mix(1.0, 0.78 + 0.44 * blade, fine);
    if (bare > 0.0) {
      // ripples the wind has drawn, and grit
      float rip = sin(dot(p.xy, vec2(0.8, 0.6)) * 9000.0 + drift * 26.0 + 5.0 * vnoise(p.xy * 900.0));
      field = mix(field, stone * (0.86 + 0.28 * drift) * (0.90 + 0.20 * tuss) * (1.0 + 0.07 * rip * fine), bare);
    }
    alb = mix(alb, field, near);
    vec2 tg = vec2(fbm2((p.xy + vec2(0.0005, 0.0)) * 640.0 + drift * 4.0, 3), fbm2((p.xy + vec2(0.0, 0.0005)) * 640.0 + drift * 4.0, 3)) - tuss;
    n = normalize(n + vec3(-tg * mix(1.3, 0.35, bare) * smoothstep(-0.05, 0.45, u_light.z), 0.0) * near);
  }
  // (along the water's edge the ground is wet, and darker)
  alb *= 1.0 - 0.38 * shore;
  alb = mix(alb, vec3(0.8, 0.83, 0.87), u_snow * smoothstep(0.35, 0.75, n.z));
  float sh = cl.x * demSunlit(p, n, u_light, max(e, foot));
  // under trees: the shade they throw, and the dimness of a wood's floor
  float shy = 0.0;
  if (u_trees.x > 0.0) {
    vec2 cv = canopyAt(p.xy, foot);
    sh *= 1.0 - 0.88 * cv.x;
    shy = cv.y;
    alb *= 1.0 - 0.40 * cv.y;
  }
  // direct sun on the slope, the sun's light diffused down through cloud, and the sky (less of it seen from a
  // valley floor than from a ridge, and less again under a deck)
  float open = clamp(1.0 + 2.2 * (p.z - demH(p.xy, max(8.0 * e, 1.5))), 0.6, 1.12);
  vec3 E = sun * (max(dot(n, u_light), 0.0) * sh + max(u_light.z, 0.0) * (max(cl.y - cl.x, 0.0) * 0.8 + u_bounce))
         + dome * PI * (0.5 + 0.5 * n.z) * open * (1.0 - 0.55 * shy) * mix(u_leak + 0.03, 1.0, cl.y);
  vec3 col = alb * E / PI * u_lift;
  if (u_flash[0].w > 0.001) col += alb * flashOnGround(p, n);
  // city lights at night: where there are houses, a lamp here and there; without the map, warm points scattered through
  // the area that is lit from space
  if (u_night > 0.005) {
    float lit = pow(textureLod(u_nightTex, tuv, 0.0).r, 2.2);
    vec3 glowing;
    // (none on the grass at your feet: a pool of light without its lamp is a riddle; from a few hundred yards on it is a street)
    if (known) glowing = lamps(p.xy, foot, cover.a) * (0.38 + 0.85 * smoothstep(0.02, 0.4, lit)) * smoothstep(0.12, 0.6, t) + vec3(1.0, 0.52, 0.20) * cover.a * (0.008 + 0.045 * lit);
    else glowing = vec3(1.0, 0.62, 0.32) * lit * (0.004 + 0.11 * smoothstep(0.58, 0.82, fbm2(p.xy * 9.0, 3)) * (0.4 + 0.6 * smoothstep(0.3, 0.7, fbm2(p.xy * 1.3 + 7.0, 2))));
    col += glowing * u_night * u_rampK;      // (as bright on screen whatever the exposure)
  }
  col = hazed(col, ro, rd, t);
  return wet > 0.004 ? mix(col, water, wet) : col;
}


void main() {
  vec3 p = v_p;
  // side view: everything in front of the cut is taken away
  if (u_wall < 0.5 && u_cut.w > 0.5 && planeDist(p.xy) < u_cut.z) discard;
  vec3 ro = u_camPos, d = p - ro;
  float t = length(d);
  vec3 rd = d / t;
  if (u_wall > 0.5) {
    float below = demH(p.xy) - p.z, along = dot(p.xy, vec2(-u_cut.y, u_cut.x));
    // soil, then beds of rock that rise and fall with the country above them, darker the deeper; a lit rim of ground
    // along the top
    float warp = (fbm2(vec2(along * 0.05, 3.1), 3) - 0.5) * 0.9 + (fbm2(vec2(along * 0.4, below * 3.0), 3) - 0.5) * 0.10;
    float bed = (below + warp * smoothstep(0.03, 0.6, below)) * 7.0, k = floor(bed), f = bed - k, w = clamp(fwidth(bed) * 1.5, 0.05, 0.5);
    float tone = mix(hash12(vec2(k, 7.0)), hash12(vec2(k + 1.0, 7.0)), smoothstep(1.0 - w, 1.0, f));
    float grain = 0.80 + 0.40 * fbm2(vec2(along * 2.2, bed * 1.6), 4);
    vec3 rock = mix(vec3(0.050, 0.043, 0.042), vec3(0.118, 0.080, 0.054), tone) * grain;
    vec3 earth = mix(vec3(0.112, 0.068, 0.038), rock, smoothstep(0.015, 0.07, below)) * mix(1.0, 0.30, smoothstep(0.05, 1.5, below));
    vec3 sun = lightColor(u_elev), dome = skyDome();
    vec3 lit = sun * max(u_light.z, 0.0) * 0.16 + dome * 4.0 + vec3(0.004);
    vec3 col = earth * mix(lit, vec3(dot(lit, vec3(0.2126, 0.7152, 0.0722))), 0.8);       // (its own colours, whatever the sky's)
    vec2 ll = lonlat(p.xy);
    vec3 grass = albedoOf(imagery(vec2((ll.x + 180.0) / 360.0, (90.0 - ll.y) / 180.0)));
    vec2 cl = cloudLight(vec3(p.xy, demH(p.xy)));
    col = mix(col, grass * (sun * max(u_light.z, 0.0) * (cl.x + 0.8 * max(cl.y - cl.x, 0.0)) + dome * PI * cl.y) / PI, smoothstep(0.012, 0.0, below));
    put(hazed(col, ro, rd, t), 1.0, 1.0);
    return;
  }
  p.z -= v_raise;
  vec3 col = groundColor(ro, (p - ro) / t, t);
  // The side view draws its air thin, so the scene on the table stays crisp; but seen from the diagram's height the
  // country beyond would then run on to a hard, dark horizon half way up the picture. Far past the back of the
  // table it goes over instead into the backdrop it meets there.
  float cov = 1.0;
  if (u_stylize > 0.0 && u_cut.w > 0.5) {
    float den = dot(rd.xy, u_cut.xy);
    if (den > 1e-6) cov = 1.0 - u_stylize * smoothstep(150.0, 500.0, t - (u_slab.x - dot(ro.xy, u_cut.xy)) / den);
  }
  put(col, 1.0, cov);
}`;

// ------------------------------------------------------------------ the pictures of the trees
// Every model of tree, drawn from four sides at four heights of the eye (level, from a little above, steeply, from
// overhead), a cell each: r how bright its leaves are (their own shade included), gb which way they face as the
// picture sees it, a where there is tree.
export const TREEPIC_VS = /* glsl */ `#version 300 es
in vec2 a_corner;                // -1..1
in vec4 a_leaf;                  // where the clump is (tree heights; the trunk's foot at 0), its size
in vec4 a_face;                  // which way it faces, how bright
in vec4 a_how;                   // turned by, drawn out by, kind (0 leaves, 1 needles, 2 wood, 3 frond), seed
uniform vec4 u_cell;             // the cell's middle and half-size in the picture (-1..1)
uniform vec2 u_eye;              // the eye's bearing and height (radians)
out vec2 v_q;
out vec3 v_n;
out float v_lum;
flat out vec2 v_kind;
void main() {
  float ca = cos(u_eye.x), sa = sin(u_eye.x), ce = cos(u_eye.y), se = sin(u_eye.y);
  vec3 toEye = vec3(ca * ce, sa * ce, se), right = vec3(-sa, ca, 0.0), up = cross(toEye, right);
  vec3 c = a_leaf.xyz - vec3(0.0, 0.0, 0.5);
  vec2 at = vec2(dot(c, right), dot(c, up));
  vec3 n = a_face.xyz;
  if (a_how.z > 0.5) {
    // wood, sprays and fronds lie along a_face: as long as they look from here, always as wide as they are
    vec3 ax = a_face.xyz;
    vec2 a2 = vec2(dot(ax, right), dot(ax, up));
    float l = length(a2);
    vec2 n2 = l > 1e-3 ? vec2(-a2.y, a2.x) / l : vec2(1.0, 0.0);
    at += a2 * a_corner.y * a_how.y + n2 * a_corner.x * a_leaf.w;
    n = normalize(vec3(ax.xy * 0.75, 0.70));
  } else {
    float cr = cos(a_how.x), sr = sin(a_how.x);
    vec2 q = a_corner * vec2(a_how.y, 1.0) * a_leaf.w;
    at += vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
  }
  float depth = dot(c, toEye) + (a_how.z > 0.5 ? dot(a_face.xyz, toEye) * a_corner.y * a_how.y : 0.0);
  v_q = a_corner; v_kind = a_how.zw; v_lum = a_face.w;
  v_n = vec3(dot(n, right), dot(n, up), dot(n, toEye));
  gl_Position = vec4(u_cell.xy + at / 0.62 * u_cell.zw, -depth * 0.8, 1.0);
}`;
export const TREEPIC_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_q;
in vec3 v_n;
in float v_lum;
flat in vec2 v_kind;
out vec4 o;
float h1(float n) { return fract(sin(n * 91.17 + 3.1) * 43758.5453); }
void main() {
  float lum = v_lum;
  vec3 n = v_n;
  if (v_kind.x < 0.5) {
    // a clump: a handful of leaves, each an ellipse turned its own way, the nearest on top
    bool hit = false;
    for (int i = 6; i >= 0; i--) {
      float s = v_kind.y * 57.0 + float(i) * 3.7, a = h1(s) * 6.283, r = 0.62 * sqrt(h1(s + 1.0)), t = h1(s + 2.0) * 6.283;
      vec2 d = v_q - vec2(cos(a), sin(a)) * r, e = vec2(d.x * cos(t) + d.y * sin(t), -d.x * sin(t) + d.y * cos(t)) / vec2(0.42, 0.24);
      if (dot(e, e) < 1.0) { hit = true; lum *= 0.72 + 0.56 * h1(s + 3.0); n += 0.55 * vec3(cos(t + 1.0), sin(t + 1.0), 0.0) * (h1(s + 4.0) - 0.3); break; }
    }
    if (!hit) discard;
  } else if (v_kind.x < 1.5) {
    // needles: a flat spray, combed outward
    float y = v_q.y * 0.5 + 0.5, w = (1.0 - y) * 0.9 + 0.06, k = abs(v_q.x) / w;
    if (k > 1.0 || fract(v_q.x * 5.5 + y * 7.0 * sign(v_q.x)) > 0.70) discard;
    lum *= 0.70 + 0.45 * y;
  } else if (v_kind.x < 2.5) {
    n = vec3(v_q.x, 0.0, sqrt(max(0.0, 1.0 - v_q.x * v_q.x)));
  } else {
    // a palm's frond: leaflets either side of a rib
    float k = abs(v_q.x), y = v_q.y * 0.5 + 0.5;
    if (k > 0.09 && (fract((y + k * 0.35) * 26.0) > 0.62 || k > 1.0 - 0.8 * y * y)) discard;
  }
  n = normalize(n + vec3(0.0, 0.0, 0.15));
  o = vec4(clamp(lum, 0.0, 1.0), n.xy * 0.5 + 0.5, 1.0);
}`;

// ------------------------------------------------------------------ the trees where they stand
export const TREE_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;
in vec2 a_corner;                // -1..1
in vec4 a_tree;                  // where it stands (km), how tall (km), which model + its side / 4
in vec4 a_tint;                  // its colour, how crowded it stands
uniform mat4 u_vp;
uniform vec3 u_camPos;
uniform vec4 u_trees;
uniform float u_shadowSpan;
uniform sampler2D u_shadow;
uniform vec3 u_light, u_sunDir, u_moonDir, u_nightAir;
uniform float u_moonK, u_leak, u_zOff, u_clear;
uniform highp sampler2D u_amb;
uniform sampler2D u_skyLUT, u_moonLUT, u_ctot;
uniform highp sampler3D u_lv;
uniform float u_gone;            // trees past this far are not drawn yet (km)
${DEM}
out vec2 v_uv;
flat out vec3 v_cell;            // the layer, and the two rows of pictures it lies between
flat out float v_mix;
flat out vec4 v_tint;
flat out vec3 v_right;
flat out vec3 v_up;
flat out vec3 v_to;
flat out vec3 v_lit;             // sun that reaches it, daylight through cloud, how far (km)
flat out vec3 v_haze;            // the light of the air toward it
out float v_high;
// (the land's haze, as hazed() has it, from two samples in place of six)
vec3 lutAt(sampler2D s, vec3 rd, vec3 l) {
  float el = asin(clamp(rd.z, -1.0, 1.0)), az = acos(clamp(dot(normalize(rd.xy + 1e-6), normalize(l.xy + 1e-6)), -1.0, 1.0));
  return textureLod(s, vec2(az / 3.14159265, 0.5 + 0.5 * sign(el) * sqrt(abs(el) / 1.57079633)), 0.0).rgb;
}
float litAt(vec3 p) {
  vec2 m = 1.0 - abs(mod(p.xy / 120.0 + 0.5, 2.0) - 1.0);
  return 1.0 / (1.0 + 0.11 * min(textureLod(u_lv, vec3(m, clamp(p.z - u_zOff, 0.05, 16.0) / 16.0), 0.0).g, textureLod(u_ctot, m, 0.0).g));
}
void main() {
  vec2 xy = a_tree.xy;
  float r = length(xy), h = a_tree.z * u_trees.x;
  if (r > u_gone || h <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float g = demH(xy) - 0.0006;
  vec3 mid = vec3(xy, g + 0.5 * h), to = u_camPos - mid;
  float dist = length(to); to /= dist;
  vec3 right = normalize(vec3(-to.y, to.x, 0.0) + vec3(1e-6, 0.0, 0.0)), up = cross(to, right);
  float side = fract(a_tree.w) * 4.0;
  vec2 c = a_corner;
  vec3 p = mid + (right * c.x + up * c.y) * h * 0.62;
  gl_Position = u_vp * vec4(p, 1.0);
  // the pictures were taken from 0, 22, 50 and 88 degrees up
  float el = degrees(asin(clamp(to.z, -1.0, 1.0)));
  float row = el < 22.0 ? max(el, 0.0) / 22.0 : el < 50.0 ? 1.0 + (el - 22.0) / 28.0 : min(2.0 + (el - 50.0) / 38.0, 3.0);
  float r0 = min(floor(row), 2.0);
  v_mix = smoothstep(0.25, 0.75, row - r0);
  v_uv = c * 0.5 + 0.5;
  v_cell = vec3(floor(a_tree.w), side, r0);
  v_tint = vec4(a_tint.rgb * a_tint.rgb, a_tint.a);
  v_right = right; v_up = up; v_to = to;
  v_high = c.y * up.z * 0.62 + 0.5;
  vec2 suv = (xy + u_light.xy * 0.0) / u_shadowSpan + 0.5;
  float tau = texture(u_shadow, suv).r;
  v_lit = vec3(exp(-tau), 1.0 / (1.0 + 0.11 * tau), dist);
  vec3 rd = normalize(vec3(-to.xy, max(-to.z, 0.02)));
  v_haze = (lutAt(u_skyLUT, rd, u_sunDir) + lutAt(u_moonLUT, rd, u_moonDir) * u_moonK) * 1.25 + u_nightAir * (0.6 + 2.4 * exp(-rd.z * 9.0));
  v_haze = mix(min(v_haze, texelFetch(u_amb, ivec2(1, 0), 0).rgb * 1.1), v_haze, u_clear);
  float air = 0.5 * (litAt(mix(u_camPos, mid, 0.25)) + litAt(mix(u_camPos, mid, 0.75)));
  v_haze = mix(vec3(dot(v_haze, vec3(0.2126, 0.7152, 0.0722))), v_haze, 0.3 + 0.7 * air) * mix(u_leak, 1.0, air);
}`;
export const TREE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
${COMMON}
${ENCODE}
uniform sampler2DArray u_pics;
uniform float u_lift, u_snow, u_bounce, u_a2c;
uniform vec4 u_flash[3];
uniform vec3 u_flashCol;
uniform vec4 u_trees;
in vec2 v_uv;
flat in vec3 v_cell;
flat in float v_mix;
flat in vec4 v_tint;
flat in vec3 v_right;
flat in vec3 v_up;
flat in vec3 v_to;
flat in vec3 v_lit;
flat in vec3 v_haze;
in float v_high;
void main() {
  vec2 cell = vec2(v_cell.y, v_cell.z);
  vec2 uv = v_uv * 0.25, dx = dFdx(uv), dy = dFdy(uv);
  vec4 a = textureGrad(u_pics, vec3(uv + cell * 0.25, v_cell.x), dx, dy);
  if (v_mix > 0.01) a = mix(a, textureGrad(u_pics, vec3(uv + vec2(cell.x, cell.y + 1.0) * 0.25, v_cell.x), dx, dy), v_mix);
  // (smaller pictures of a tree thin out as their edges blur: brought back to its real cover)
  float size = float(textureSize(u_pics, 0).x), lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)) * size * size));
  float al = a.a * (1.0 + 0.28 * lod);
  al = u_a2c > 0.5 ? clamp((al - 0.5) / max(fwidth(al), 0.02) + 0.5, 0.0, 1.0) : step(0.5, al);
  if (al < 0.02) discard;
  vec3 tex = a.rgb / max(a.a, 0.05);
  vec2 nn = tex.gb * 2.0 - 1.0;
  vec3 n = normalize(v_right * nn.x + v_up * nn.y + v_to * sqrt(max(0.05, 1.0 - dot(nn, nn))));
  float lum = tex.r, high = clamp(v_high, 0.0, 1.0);
  // light doesn't get far down between trees standing close
  float deep = mix(1.0, mix(0.20, 1.0, smoothstep(0.12, 0.88, high)), v_tint.a);
  vec3 alb = v_tint.rgb * (0.40 + 1.15 * lum);
  alb = mix(alb, vec3(0.75, 0.78, 0.82), u_snow * 0.8 * smoothstep(0.15, 0.7, n.z + 0.4 * lum));
  // leaves let some of the light through: a crown against the sun glows at its edge
  float nl = dot(n, u_light), day = max(u_light.z, 0.0);
  float back = pow(max(-dot(v_to, u_light), 0.0), 3.0) * 0.55 * lum;
  float lit = max(nl, 0.0) * 0.85 + max(0.35 * nl + 0.25, 0.0) * 0.30 + back;
  float own = mix(0.35, 1.0, smoothstep(0.15, 0.75, lum));                      // (a crown shades its own inside)
  float up = u_light.z > -0.03 ? smoothstep(-0.03, 0.03, u_light.z) : 0.0;
  vec3 dome = skyDome(), rim = skyRim();
  vec3 E = lightColor(0.1 + u_elev) * up * (lit * v_lit.x * deep * own + day * (max(v_lit.y - v_lit.x, 0.0) * 0.8 + u_bounce * (0.4 + 0.6 * deep)))
         + mix(dome, rim, 0.3) * PI * (0.45 + 0.55 * clamp(n.z * 0.6 + 0.4, 0.0, 1.0)) * deep * (0.35 + 0.65 * lum) * mix(u_leak + 0.03, 1.0, v_lit.y);
  vec3 col = alb * E / PI * u_lift;
  if (u_flash[0].w > 0.001) for (int k = 0; k < 3; k++) { vec3 dv = u_flash[k].xyz - (u_camPos - v_to * v_lit.z); float fd = length(dv); col += alb * u_flashCol * u_flash[k].w * 0.012 / (1.0 + fd * fd * 0.05) * (0.4 + 0.6 * max(dot(n, dv / fd), 0.0)); }
  // the air in between
  vec3 glow, tr = through(u_camPos, -v_to, v_lit.z, glow);
  col = col * tr + v_haze * glow;
  put(col, al, 1.0);
}`;

// The shade trees throw, seen from straight above: each tree's outline laid out along the ground away from the sun.
export const CANOPY_VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_corner;
in vec4 a_tree;
in vec4 a_tint;
uniform vec4 u_trees;
uniform vec3 u_light;
uniform float u_what;            // 0 the shade, 1 how much wood there is
out vec2 v_q;
out float v_k;
void main() {
  float h = a_tree.z, r = h * mix(0.30, 0.20, u_trees.w);
  vec2 L = u_light.xy / max(length(u_light.xy), 1e-4);
  float long_ = min(length(u_light.xy) / max(u_light.z, 0.09), 5.0) * h * 0.55;
  vec2 c = a_corner, p = a_tree.xy;
  if (u_what < 0.5) p += -L * long_ * (0.95 + 0.0 * c.y) + (-L * c.y * (r + long_ * 0.62) + vec2(-L.y, L.x) * c.x * r) * 1.1;
  else p += c * r * 2.6;
  v_q = c; v_k = u_what < 0.5 ? 1.0 : 0.34;
  gl_Position = vec4(p / u_trees.y, 0.0, 1.0);
}`;
export const CANOPY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_q;
in float v_k;
uniform float u_what;
out vec4 o;
void main() {
  float a = (1.0 - smoothstep(0.55, 1.0, length(v_q))) * v_k;
  o = u_what < 0.5 ? vec4(a, 0.0, 0.0, a) : vec4(0.0, a, 0.0, a);
}`;

// how far off the land is at every pixel, from the depth the mesh left (one sample of four: where that one missed
// an edge, the nearest neighbour that has it)
export const DIST_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D u_z, u_cov;
uniform vec4 u_nf;               // near, far, the same for "no land here", unused
uniform mat4 u_invVP;
uniform vec3 u_camPos;
uniform vec2 u_res;
out vec4 o;
float at(ivec2 p) { return texelFetch(u_z, clamp(p, ivec2(0), ivec2(u_res) - 1), 0).r; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float c = texelFetch(u_cov, p, 0).r;
  if (c < 0.02) { o = vec4(u_nf.z, 0.0, 0.0, 1.0); return; }
  float z = at(p);
  if (z >= 1.0) { for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) z = min(z, at(p + ivec2(x, y))); }
  if (z >= 1.0) { o = vec4(u_nf.z, 0.0, 0.0, 1.0); return; }
  vec4 q = u_invVP * vec4(gl_FragCoord.xy / u_res * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  o = vec4(min(length(q.xyz / q.w - u_camPos), u_nf.z), 0.0, 0.0, 1.0);
}`;
