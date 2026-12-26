// The drawings: a portrait of every cloud, weather icons that move, and the animated scenes of the Learn pages.
// Plain SVG as text, animated by css/art.css (which holds still for anyone who prefers less motion).
import { CLOUDS } from "./know.js";

const f1 = (x) => +x.toFixed(1);
// a small repeatable random, so a drawing is the same every time
const rnd = (seed) => { let a = seed * 9301 + 49297; return () => ((a = (a * 9301 + 49297) % 233280) / 233280); };

// ------------------------------------------------------------------ clouds
// A cumulus: a heap of lobes on a flat base, lit from the upper left. x, y: the middle of its base. s: size.
// tall: past 1.2 it towers. (Lobes are [across, up, radius], none hanging below the base; the first two are its ends.)
const PUFF = [[-8.6, 3.5, 3.5], [8.2, 3.9, 3.9], [-3.9, 6.3, 5], [3.1, 7.7, 5.9]];
const TOWER = [[-7.6, 3.4, 3.4], [7.6, 3.8, 3.8], [-3.6, 6.4, 4.9], [3.4, 7.2, 5.4], [-2.8, 12, 4.7], [2.9, 13.4, 5], [-1, 18, 4.3], [2.6, 19.2, 3.5]];
function heap(x, y, s, { top = "#ffffff", side = "#cfdbee", base = "#9fb1cd", tall = 1 } = {}) {
  const high = tall > 1.2, up = high ? tall / 1.7 : tall, X = (d) => f1(x + d * s), Y = (d) => f1(y - d * s);
  const lobes = (high ? TOWER : PUFF).map(([cx, cy, r]) => [cx, Math.max(r, cy * up), r]);
  const [[lx, , lr], [rx, , rr]] = lobes, wide = (r) => Math.sqrt(r * r - (r - 1.7) ** 2);
  const dots = (k, dx, dy, fill) => lobes.map(([cx, cy, r]) => `<circle cx="${X(cx - dx * r)}" cy="${Y(cy + dy * r)}" r="${f1(r * k * s)}" fill="${fill}"/>`).join("");
  const body = (fill, z0, z1) => `<path d="M${X(lx)} ${Y(z0)}H${X(rx)}V${Y(z1)}H${X(lx)}z" fill="${fill}"/>`;
  return `<g>${dots(1, 0, 0, side)}${body(side, 0, 4.4)}${dots(0.84, 0.1, 0.1, top)}${body(top, 2.4, 4.6)}
    <path d="M${X(lx - wide(lr))} ${Y(1.7)}Q${X(lx - lr * 0.62)} ${Y(0)} ${X(lx)} ${Y(0)}H${X(rx)}Q${X(rx + rr * 0.62)} ${Y(0)} ${X(rx + wide(rr))} ${Y(1.7)}Q${X(0)} ${Y(3.6)} ${X(lx - wide(lr))} ${Y(1.7)}z" fill="${base}"/></g>`;
}
const wisps = (x, y, s, n = 3) => Array.from({ length: n }, (_, i) => `<path d="M${x + i * 3 * s} ${y + i * 6 * s}q${9 * s}-${5 * s} ${20 * s}-${3.6 * s}q${6 * s} ${1 * s} ${8 * s}-${2 * s}" fill="none" stroke="#fff" stroke-width="${f1((2.2 - i * 0.4) * s)}" stroke-linecap="round" opacity="${0.95 - i * 0.2}"/>`).join("");
const drops = (x0, x1, y0, y1, n, cls = "a-rain", col = "#bfe0ff") => { const r = rnd(n + x0); return `<g class="${cls}" stroke="${col}" stroke-width="1.3" stroke-linecap="round">${Array.from({ length: n }, (_, i) => { const x = x0 + (x1 - x0) * (i + 0.2 + 0.6 * r()) / n; return `<line x1="${f1(x)}" y1="${y0}" x2="${f1(x - 1.4)}" y2="${f1(y0 + 5)}" style="--d:${f1(-r() * 1.2)}s;--f:${y1 - y0}px"/>`; }).join("")}</g>`; };
const flakes = (x0, x1, y0, y1, n, r0 = 1.1) => { const r = rnd(n * 3 + x0); return `<g class="a-snow" fill="#fff">${Array.from({ length: n }, (_, i) => `<circle cx="${f1(x0 + (x1 - x0) * (i + 0.2 + 0.6 * r()) / n)}" cy="${y0}" r="${f1(r0 * (0.7 + 0.6 * r()))}" style="--d:${f1(-r() * 4)}s;--f:${y1 - y0}px;--w:${f1(3 - 6 * r())}px"/>`).join("")}</g>`; };
const bolt = (x, y, s) => `<path class="a-bolt" d="M${x} ${y}l${-4 * s} ${7 * s}h${3.6 * s}l${-2.6 * s} ${7 * s} ${8 * s}-${9.4 * s}h-${3.8 * s}l${2.4 * s}-${4.6 * s}z" fill="#ffe27a"/>`;
const hill = `<path d="M0 41q10-4 22-2t26-3v12H0z" fill="#3f6b4c"/>`;

const PORTRAIT = {
  Cu: ["day", () => `<g class="a-drift">${heap(17, 30, 0.72)}${heap(36, 24, 0.5)}</g>${hill}`],
  TCu: ["day", () => `<g class="a-swell">${heap(25, 36, 0.95, { tall: 1.7 })}${heap(24, 22, 0.62, { tall: 1.5, base: "#cfdbee" })}</g>${hill}`],
  Cb: ["storm", () => `<path d="M3 13q3-5 12-5h20q9 0 11 4-3 4-11 4H13Q5 17 3 13z" fill="#eef3fb"/><path d="M14 16h20q-1 5 1 9t2 9H11q0-5 2-9t1-9z" fill="#c3cfe3"/>${heap(24, 34, 0.98, { top: "#d6dfee", side: "#aebcd3", base: "#5d6c88" })}${bolt(24, 32, 0.9)}${drops(13, 21, 34, 44, 4)}${drops(29, 36, 34, 44, 3)}<path d="M0 44h48v4H0z" fill="#2c4636"/>`],
  mammatus: ["gold", () => `<path d="M0 0h48v14H0z" fill="#5d5468"/>${[[0, 0, 13, 7.6], [1, 7, 20, 6.4], [2, 0, 26, 4.8], [3, 4, 30.5, 3.4]].map(([r, dx, y, s]) => Array.from({ length: 5 + r * 2 }, (_, i) => { const x = f1(dx - 6 + i * s * 1.86); return `<circle cx="${x}" cy="${y}" r="${s}" fill="#ffc98f"/><circle cx="${f1(+x - s * 0.16)}" cy="${f1(y - s * 0.24)}" r="${f1(s * 0.94)}" fill="${["#6d6278", "#7a6c80", "#8a7787", "#9a828b"][r]}"/>`; }).join("")).join("")}${hill}`],
  St: ["grey", () => `<g class="a-drift slow"><path d="M-6 12h62v13q-10 3-20 1.5T16 27 -6 25z" fill="#c6ceda"/><path d="M-6 18h62v9q-9 3-19 1.4T17 29-6 27z" fill="#aeb8c8" opacity=".8"/></g>${hill}`],
  Sc: ["grey", () => `<g class="a-drift slow">${[[4, 22, 0.55], [17, 25, 0.62], [31, 22, 0.56], [43, 26, 0.6], [11, 16, 0.42], [25, 15, 0.44], [38, 15, 0.42]].map(([x, y, s]) => heap(x, y, s, { top: "#e7ecf4", side: "#c2ccdb", base: "#8f9db4" })).join("")}</g>${hill}`],
  Ns: ["dark", () => `<path d="M0 6h48v17q-6 5-12 2.5T23 27t-12-1.5T0 25z" fill="#7d899d"/><path d="M0 14h48v9q-6 5-12 2.5T23 27t-12-1.5T0 25z" fill="#66728a"/>${drops(3, 46, 26, 42, 9)}<path d="M0 41q10-4 22-2t26-3v12H0z" fill="#2f4f3c"/>`],
  Ac: ["day", () => `<g class="a-drift slow">${[0, 1, 2, 3].flatMap((r) => Array.from({ length: 6 - (r % 2) }, (_, i) => `<ellipse cx="${4 + i * 8.4 + (r % 2) * 4}" cy="${9 + r * 6}" rx="${3.3 - r * 0.3}" ry="${1.9 - r * 0.15}" fill="#fff"/><ellipse cx="${4.8 + i * 8.4 + (r % 2) * 4}" cy="${10.3 + r * 6}" rx="${2.6 - r * 0.3}" ry="1" fill="#c8d5ea"/>`)).join("")}</g>${hill}`],
  As: ["grey", () => `<circle cx="29" cy="17" r="5" fill="#fff3cf" opacity=".85"/><circle cx="29" cy="17" r="9" fill="#fff3cf" opacity=".22"/><path d="M0 4h48v28q-12 3-24 1T0 34z" fill="#c5cfdf" opacity=".62"/>${hill}`],
  Ci: ["deep", () => `<g class="a-drift slow">${wisps(3, 14, 0.9)}${wisps(20, 24, 0.7, 2)}</g>${hill}`],
  Cs: ["pale", () => `<circle cx="24" cy="18" r="4.4" fill="#fffbe6"/><circle class="a-halo" cx="24" cy="18" r="13" fill="none" stroke="#fff" stroke-width="1.5" opacity=".85"/><rect width="48" height="48" fill="#fff" opacity=".18"/>${hill}`],
  Cc: ["deep", () => `<g class="a-drift slow" fill="#fff">${[0, 1, 2, 3, 4, 5].flatMap((r) => Array.from({ length: 9 }, (_, i) => `<ellipse cx="${2 + i * 5.6 + (r % 2) * 2.6}" cy="${8 + r * 3.9 + Math.sin(i) * 0.8}" rx="1.7" ry=".95" opacity="${0.95 - r * 0.08}"/>`)).join("")}</g>${hill}`],
  Fg: ["pale", () => `<path d="M8 40V24l4-6 4 6v16zM30 40V26l3.4-5 3.4 5v14z" fill="#6f8a7c"/><g class="a-drift slow" fill="#f2f5f9"><rect x="-6" y="24" width="60" height="5" rx="2.5" opacity=".7"/><rect x="-2" y="30.5" width="56" height="5" rx="2.5" opacity=".85"/><rect x="-8" y="37" width="64" height="12" opacity=".95"/></g>`],
};
export function cloudArt(genus) {
  const p = PORTRAIT[genus] || PORTRAIT.Cu;
  return `<svg class="art sk-${p[0]}" viewBox="0 0 48 48" role="img" aria-label="${CLOUDS[genus]?.name || (genus === "mammatus" ? "Mammatus" : "Cloud")}" preserveAspectRatio="xMidYMid slice">${p[1]()}</svg>`;
}
export function sunArt(el = 40) {
  const low = el < 8;
  return `<svg class="art sk-${low ? "gold" : "day"}" viewBox="0 0 48 48" aria-hidden="true">${low ? "" : `<g class="a-spin" stroke="#ffe9a8" stroke-width="2" stroke-linecap="round">${Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6; return `<line x1="${f1(24 + Math.cos(a) * 13)}" y1="${f1(24 + Math.sin(a) * 13)}" x2="${f1(24 + Math.cos(a) * 17)}" y2="${f1(24 + Math.sin(a) * 17)}"/>`; }).join("")}</g>`}<circle cx="24" cy="${low ? 32 : 24}" r="9" fill="${low ? "#fff0c2" : "#fff3c4"}"/>${low ? `<path d="M0 36h48v12H0z" fill="#3b2a3d"/>` : ""}</svg>`;
}
export function moonArt(illum = 0.5, waxing = true, lat = 40) {
  // the lit part: half a disc plus or minus half an ellipse; it leans the other way in the south
  const R = 12, k = 1 - 2 * illum, lit = waxing === lat >= 0 ? 1 : 0;
  const d = `M24 ${24 - R}A${R} ${R} 0 0 ${lit} 24 ${24 + R}A${f1(Math.abs(k) * R)} ${R} 0 0 ${(k > 0) === !!lit ? 0 : 1} 24 ${24 - R}z`;
  return `<svg class="art sk-night" viewBox="0 0 48 48" aria-hidden="true"><circle cx="8" cy="10" r=".8" fill="#fff"/><circle cx="40" cy="14" r="1" fill="#fff"/><circle cx="36" cy="39" r=".7" fill="#fff"/><circle cx="24" cy="24" r="${R}" fill="#26304c"/><path d="${d}" fill="#f1f3fb"/></svg>`;
}
export function planetArt(name) {
  const c = { Mercury: "#cbbfae", Venus: "#fff1cf", Mars: "#f08a5a", Jupiter: "#f0d3a8", Saturn: "#f2dfa8" }[name] || "#fff";
  return `<svg class="art sk-night" viewBox="0 0 48 48" aria-hidden="true"><circle cx="9" cy="33" r=".8" fill="#fff"/><circle cx="39" cy="11" r=".9" fill="#fff"/>${name === "Saturn" ? `<ellipse cx="24" cy="24" rx="17" ry="4.4" fill="none" stroke="#d9c48e" stroke-width="2.4" transform="rotate(-18 24 24)"/>` : ""}<circle cx="24" cy="24" r="${name === "Jupiter" ? 11 : name === "Saturn" ? 9 : 7.5}" fill="${c}"/>${name === "Jupiter" ? `<path d="M13.6 21h20.8M13.6 27.4h20.8" stroke="#cf9f6d" stroke-width="2.2"/>` : ""}</svg>`;
}

const nightSky = `<circle cx="8" cy="11" r=".8" fill="#fff"/><circle cx="40" cy="9" r="1" fill="#fff"/><circle cx="37" cy="38" r=".7" fill="#fff"/><circle cx="11" cy="37" r=".9" fill="#fff"/>`;
export function stationArt() {
  return `<svg class="art sk-night" viewBox="0 0 48 48" aria-hidden="true">${nightSky}<path d="M4 41Q20 33 42 8" fill="none" stroke="#7fd8c0" stroke-width="1" stroke-dasharray="1.5 3" opacity=".7"/><g transform="rotate(-30 24 24)"><path d="M7 18.5h8v11H7zM33 18.5h8v11h-8z" fill="#5b7fd6"/><path d="M11 18.5v11M37 18.5v11M7 24h8M33 24h8" stroke="#26365f" stroke-width=".8"/><path d="M15 24h18" stroke="#dfe5f2" stroke-width="2.2"/><rect x="20" y="19" width="8" height="10" rx="2" fill="#f1f3fb"/></g></svg>`;
}
export function starsArt() {
  // (Orion)
  const p = [[16, 11, 2.1, "#ffc9a0"], [31, 13, 1.5, "#fff"], [21, 24, 1.3, "#fff"], [24, 23, 1.3, "#fff"], [27, 22, 1.3, "#fff"], [18, 37, 1.5, "#fff"], [33, 36, 2.2, "#cfe0ff"]];
  return `<svg class="art sk-night" viewBox="0 0 48 48" aria-hidden="true"><path d="M16 11 21 24 18 37M31 13l-4 9 6 14M21 24l6-2" fill="none" stroke="#7f9be0" stroke-width=".7" opacity=".7"/>${p.map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join("")}</svg>`;
}
export function auroraArt() {
  return `<svg class="art sk-night" viewBox="0 0 48 48" aria-hidden="true">${nightSky}<g fill="none" stroke-linecap="round"><path d="M3 31C12 22 16 35 25 26S38 17 46 23" stroke="#3ff0a0" stroke-width="7" opacity=".35"/><path d="M3 31C12 22 16 35 25 26S38 17 46 23" stroke="#7dffc4" stroke-width="2"/><path d="M8 26V12M14 27V9M21 28V11M28 23V7M35 19V6M41 20V9" stroke="#52e6a8" stroke-width="2.6" opacity=".4"/></g><path d="M0 41 12 36l9 4 13-6 14 6v8H0z" fill="#0a1020"/></svg>`;
}

// Your balloon, as you see it when the view backs away from it: 100 units tall, hanging by the middle of its basket
export function balloonArt() {
  const gore = (a, b, fill) => `<path d="M50 4C${50 + a * 40} 4 ${50 + a * 44} 46 ${50 + a * 11} 70H${50 + b * 11}C${50 + b * 44} 46 ${50 + b * 40} 4 50 4z" fill="${fill}"/>`;
  return `<svg viewBox="0 0 100 100" width="100" height="100" aria-hidden="true"><path d="M41 69 45 86M59 69 55 86M50 70v16" stroke="#5b4636" stroke-width="1.1"/>${gore(-1, 1, "#f2683c")}${gore(-0.62, 0.62, "#ffd9a0")}${gore(-0.24, 0.24, "#f2683c")}<path d="M50 4C90 4 94 46 61 70h-6C80 48 78 10 50 4z" fill="#3a1408" opacity=".2"/><path d="M38.5 66.6h23L61 70H39z" fill="#8c3218"/><path d="M44 86h12l-1.2 9.4a1.6 1.6 0 0 1-1.6 1.4h-6.4a1.6 1.6 0 0 1-1.6-1.4z" fill="#9a6b42"/><path d="M43.4 85h13.2v2.6H43.4z" fill="#6e4828"/></svg>`;
}

// ------------------------------------------------------------------ weather icons
// flat, two-tone, readable at 24 px; they move gently where .live is set on something around them
export function wxArt(code, night = false, size = 32) {
  const cl = (x, y, s, dark) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M7.4 19h12a5 5 0 0 0 .7-9.9A7 7 0 0 0 6.8 8.3 5.4 5.4 0 0 0 7.4 19z" fill="${dark ? "#8f9db6" : "#e6ecf6"}"/><path d="M7.4 19h12a5 5 0 0 0 4.9-4q-6 2.4-12.4 1.4T2.2 14.6A5.4 5.4 0 0 0 7.4 19z" fill="${dark ? "#74829d" : "#c2cde0"}"/></g>`;
  const sun = (x, y, r) => (night
    ? `<path d="M${x - r * 0.1} ${y - r}a${r} ${r} 0 1 0 ${r * 1.05} ${r * 1.5}a${r * 0.86} ${r * 0.86} 0 0 1-${r * 1.05}-${r * 1.5}z" fill="#dfe5ff"/>`
    : `<g class="a-spin" style="transform-origin:${x}px ${y}px" stroke="#ffb84a" stroke-width="2" stroke-linecap="round">${Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4; return `<line x1="${f1(x + Math.cos(a) * r * 1.45)}" y1="${f1(y + Math.sin(a) * r * 1.45)}" x2="${f1(x + Math.cos(a) * r * 1.85)}" y2="${f1(y + Math.sin(a) * r * 1.85)}"/>`; }).join("")}</g><circle cx="${x}" cy="${y}" r="${r}" fill="#ffc45c"/>`);
  const rain = (n, col = "#64a9ff") => drops(8, 25, 22, 31, n, "a-rain", col);
  let b;
  if (code === 0) b = sun(16, 16, 6.4);
  else if (code === 1) b = sun(14, 13.5, 6) + `<g class="a-drift">${cl(13, 15, 0.62)}</g>`;
  else if (code === 2) b = sun(11.5, 11, 5) + `<g class="a-drift">${cl(5, 7, 0.98)}</g>`;
  else if (code === 45) b = cl(4, 1, 0.92) + `<g class="a-drift" stroke="#b7c2d6" stroke-width="2.2" stroke-linecap="round"><path d="M5 23h18M9 27.5h18"/></g>`;
  else if (code === 95) b = cl(3, 1, 1, true) + bolt(17, 16, 0.92) + drops(8, 13, 22, 31, 2, "a-rain", "#64a9ff");
  else if (code === 73 || code === 75) b = cl(3, 1, 1) + flakes(7, 26, 21, 31, code === 75 ? 6 : 4, 1.5);
  else if (code === 66) b = cl(3, 1, 1) + rain(3, "#ff9ccf") + flakes(12, 24, 22, 31, 2, 1.3);
  else if (code === 61) b = cl(3, 1, 1) + rain(3);
  else if (code === 63) b = cl(3, 1, 1, true) + rain(5);
  else b = `<g class="a-drift">${cl(9, 3, 0.72, true)}</g>` + cl(2.5, 7, 0.98);
  return `<svg class="wx" viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">${b}</svg>`;
}

// ------------------------------------------------------------------ scenes for the Learn pages (640 x 300)
const T = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size || 15}" fill="${o.fill || "#eef2f8"}" text-anchor="${o.a || "middle"}" font-weight="${o.w || 600}"${o.op ? ` opacity="${o.op}"` : ""}>${s}</text>`;
const flow = (d, col, w = 3, dur = 3, cls = "") => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="10 14" class="a-flow ${cls}" style="--t:${dur}s"/>`;
const tip = (x, y, a, col, s = 1) => `<path d="M0 0l-9-5v10z" fill="${col}" transform="translate(${x} ${y}) rotate(${a}) scale(${s})"/>`;
const ground = (c = "#35523f", y = 262) => `<path d="M0 ${y}q120-12 260-6t380-8v60H0z" fill="${c}"/>`;
const stars = (n, h = 300) => { const r = rnd(n); return Array.from({ length: n }, () => `<circle cx="${f1(r() * 640)}" cy="${f1(r() * h)}" r="${f1(0.5 + r() * 1.3)}" fill="#fff" opacity="${f1(0.4 + r() * 0.6)}"/>`).join(""); };

export const SCENES = {
  clouds: () => ["day3", `
    <path d="M0 100h640M0 190h640" stroke="#fff" stroke-dasharray="3 7" opacity=".35"/>
    ${T(16, 26, "High · ice", { a: "start", size: 13, op: 0.85 })}${T(16, 122, "Middle · droplets and ice", { a: "start", size: 13, op: 0.85 })}${T(16, 212, "Low · droplets", { a: "start", size: 13, op: 0.85 })}
    <g class="a-drift slow">${wisps(130, 52, 2.4)}${wisps(420, 46, 2, 2)}</g>
    <g class="a-drift">${[0, 1, 2].flatMap((r) => Array.from({ length: 9 - r }, (_, i) => `<ellipse cx="${250 + i * 25 + r * 12}" cy="${132 + r * 16}" rx="10" ry="5.5" fill="#fff"/><ellipse cx="${253 + i * 25 + r * 12}" cy="${136 + r * 16}" rx="8" ry="3" fill="#c8d5ea"/>`)).join("")}</g>
    <g class="a-drift">${heap(166, 242, 2.6)}${heap(282, 236, 1.7)}</g>
    <path d="M452 58q10-16 42-16h72q34 0 42 14-12 14-44 14h-74q-28 0-38-12z" fill="#eef3fb"/><path d="M490 70h72q-4 30 4 56t8 60h-92q0-36 6-58t2-58z" fill="#c9d5e8"/>${heap(528, 236, 4.4, { top: "#e3eaf5", side: "#b6c4db", base: "#64738f" })}
    ${bolt(520, 236, 2)}${drops(480, 575, 240, 268, 12)}${ground()}
    ${T(268, 60, "Cirrus")}${T(352, 184, "Altocumulus")}${T(226, 288, "Cumulus")}${T(526, 288, "Cumulonimbus")}`],
  fronts: () => ["day", `
    <path d="M0 0h640v300H0z" fill="#ffb38a" opacity=".32"/>
    <g class="a-front"><path d="M-260 300V96q170 4 330 88 90 50 150 116z" fill="#4f8fe0" opacity=".82"/>
      ${flow("M-60 236q120 6 200 34", "#dcebff", 3, 2.4)}${tip(146, 273, 18, "#dcebff")}
      ${flow("M330 268q-70-26-140-74t-120-100", "#fff0df", 3, 2.6)}${tip(70, 92, 232, "#fff0df")}
      <g>${heap(150, 150, 2.6, { top: "#f3f6fb", side: "#bccae0", base: "#6b7a96", tall: 1.5 })}${heap(98, 128, 2, { top: "#f3f6fb", side: "#bccae0", base: "#8492ac" })}</g>${drops(116, 190, 156, 252, 10)}
      <text x="-10" y="262" font-size="20" font-weight="700" fill="#fff">Cold, heavy air</text></g>
    ${T(520, 230, "Warm, light air", { size: 20, w: 700, fill: "#5a2a12" })}${ground("#3d5a45", 276)}`],
  pressure: () => ["day", `
    ${flow("M150 236H470", "#ffffff", 3.4, 2.2)}${tip(474, 236, 0, "#fff", 1.2)}
    ${flow("M490 226V92", "#ffd9b8", 3.4, 2.4)}${tip(490, 86, -90, "#ffd9b8", 1.2)}
    ${flow("M474 74H168", "#ffffff", 3.4, 3)}${tip(160, 74, 180, "#fff", 1.2)}
    ${flow("M140 88V218", "#cfe4ff", 3.4, 2.4)}${tip(140, 226, 90, "#cfe4ff", 1.2)}
    <circle cx="140" cy="254" r="21" fill="#2f6fd0"/>${T(140, 261, "H", { size: 22, w: 800 })}
    <circle cx="490" cy="254" r="21" fill="#d2493f"/>${T(490, 261, "L", { size: 22, w: 800 })}
    <g class="a-spin" style="transform-origin:140px 34px" stroke="#ffe3a0" stroke-width="4" stroke-linecap="round">${Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5; return `<line x1="${f1(140 + Math.cos(a) * 21)}" y1="${f1(34 + Math.sin(a) * 21)}" x2="${f1(140 + Math.cos(a) * 28)}" y2="${f1(34 + Math.sin(a) * 28)}"/>`; }).join("")}</g><circle cx="140" cy="34" r="15" fill="#ffd36e"/>
    ${heap(500, 116, 3, { top: "#eef3fa", side: "#bccae0", base: "#6b7a96" })}${drops(466, 540, 122, 200, 9)}
    ${T(254, 140, "sinks, warms, dries out", { size: 14, op: 0.95 })}${T(376, 190, "rises, cools, makes cloud", { size: 14, op: 0.95 })}${T(312, 224, "wind", { size: 14, op: 0.95 })}`],
  radar: () => ["storm2", `
    ${heap(470, 128, 4.6, { top: "#dfe7f3", side: "#aebcd3", base: "#5f6e8a" })}${drops(420, 526, 138, 250, 18, "a-rain", "#9ed0ff")}
    <path d="M86 262l12-64h10l12 64z" fill="#90a0bb"/><g transform="rotate(-20 103 188)"><path d="M88 168q26 20 0 42z" fill="#e6ecf6"/><circle cx="110" cy="189" r="4" fill="#ff9d5c"/></g>
    <g fill="none" stroke="#ff9d5c" stroke-width="3" class="a-ping">${[0, 1, 2, 3].map((i) => `<path d="M${130} ${150}q18 36 0 72" style="--d:${i * 0.55}s"/>`).join("")}</g>
    <g fill="none" stroke="#7cf0b0" stroke-width="2.4" class="a-pong">${[0, 1, 2].map((i) => `<path d="M${400} ${160}q-14 28 0 56" style="--d:${1 + i * 0.7}s"/>`).join("")}</g>
    ${T(240, 128, "a pulse goes out", { size: 14, fill: "#ffc79c" })}${T(262, 252, "the rain sends some back", { size: 14, fill: "#a6f7ca" })}
    ${ground("#22362c", 270)}`],
  models: () => ["map", `
    ${Array.from({ length: 6 }, (_, r) => Array.from({ length: 12 }, (_, c) => { const v = Math.exp(-(((c - 5.5) / 2.6) ** 2 + ((r - 2.4) / 1.5) ** 2)); return `<rect x="${32 + c * 26}" y="${54 + r * 26}" width="24" height="24" rx="4" class="a-cell" style="--d:${f1((c + r) * 0.09)}s" fill="${v > 0.75 ? "#e2574c" : v > 0.5 ? "#f2a94a" : v > 0.26 ? "#e9d95a" : v > 0.1 ? "#57b86a" : "#2c3b54"}"/>`; }).join("")).join("")}
    ${T(188, 38, "The air, cut into boxes", { size: 15 })}${T(188, 238, "each box works out what its neighbors", { size: 13, op: 0.8 })}${T(188, 256, "will do to it in the next minute", { size: 13, op: 0.8 })}
    <path d="M392 214H616M392 214V60" stroke="#8fa0bd" stroke-width="1.5" fill="none"/>
    ${[["#6db3ff", 0], ["#ff9d5c", 1], ["#7cf0b0", 2], ["#e6a6ff", 3], ["#ffe27a", 4]].map(([c, i]) => `<path class="a-draw" style="--d:${f1(0.3 + i * 0.12)}s" pathLength="1" d="M392 150C440 146 470 ${140 + i * 3} 504 ${128 + i * 9}S580 ${74 + i * 32} 616 ${66 + i * 32}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`).join("")}
    ${T(504, 38, "Several models, one future", { size: 15 })}${T(434, 236, "tomorrow", { size: 13, op: 0.8 })}${T(584, 236, "next week", { size: 13, op: 0.8 })}`],
  moisture: () => ["dawn", `
    <g transform="translate(84 58)"><path d="M0 0h118l-10 170H10z" fill="#ffffff" opacity=".12" stroke="#fff" stroke-width="2"/><path d="M5 92h108l-5 78H10z" fill="#5fa8ff" opacity=".8" class="a-fill"/></g>${T(143, 252, "Warm air: a big glass", { size: 14 })}
    ${T(143, 48, "half full: 50 %", { size: 13, op: 0.85 })}
    <path d="M236 142h40" stroke="#fff" stroke-width="3" stroke-linecap="round"/>${tip(284, 142, 0, "#fff", 1.2)}${T(260, 126, "cools", { size: 13 })}
    <g transform="translate(316 116)"><path d="M0 0h74l-6 112H6z" fill="#ffffff" opacity=".12" stroke="#fff" stroke-width="2"/><path d="M0 4h74l-6 108H6z" fill="#5fa8ff" opacity=".85"/><g class="a-spill" fill="#8cc4ff"><circle cx="-4" cy="6" r="4"/><circle cx="79" cy="8" r="3.4"/></g></g>${T(353, 252, "Cool air: a small one", { size: 14 })}${T(353, 104, "full: 100 %", { size: 13, op: 0.85 })}
    <path d="M428 170h34" stroke="#fff" stroke-width="3" stroke-linecap="round"/>${tip(470, 170, 0, "#fff", 1.2)}
    <g>${Array.from({ length: 13 }, (_, i) => `<path d="M${492 + i * 10} 232q${i % 2 ? 5 : -5}-26 ${i % 3 - 1}-${44 + (i * 7) % 20}" stroke="#6fae6a" stroke-width="3.4" fill="none" stroke-linecap="round"/><circle class="a-dew" style="--d:${f1(i * 0.18)}s" cx="${492 + i * 10 + (i % 3 - 1)}" cy="${190 - (i * 7) % 20}" r="3.4" fill="#dff0ff"/>`).join("")}</g>${T(552, 252, "The rest: dew, fog", { size: 14 })}`],
  storms: () => ["storm2", `
    ${ground("#22362c", 270)}
    <g class="a-swell">${heap(112, 236, 2.6, { tall: 1.5 })}</g>${flow("M112 266V176", "#ffb48a", 4, 1.8)}${tip(112, 168, -90, "#ffb48a", 1.2)}${T(112, 281, "1  Cumulus stage", { size: 14 })}${T(112, 295, "warm air rises", { size: 11.5, op: 0.85, w: 500 })}
    <path d="M226 74q10-18 44-18h96q36 0 44 16-14 14-44 14h-98q-30 0-42-12z" fill="#eef3fb"/><path d="M270 86h92q-4 34 4 62t8 66H258q0-38 8-62t4-66z" fill="#c4d0e4"/>${heap(316, 238, 4.4, { top: "#d9e2f0", side: "#aebcd3", base: "#53627e" })}
    ${flow("M300 250V100", "#ffb48a", 5, 1.5)}${tip(300, 92, -90, "#ffb48a", 1.4)}${flow("M350 130V252", "#8cc4ff", 5, 1.6)}${tip(350, 258, 90, "#8cc4ff", 1.4)}${bolt(322, 230, 2.4)}${drops(338, 376, 240, 270, 7)}${T(316, 281, "2  Mature stage", { size: 14 })}${T(316, 295, "updraft and downdraft side by side", { size: 11.5, op: 0.85, w: 500 })}
    <g opacity=".85"><path d="M470 86q12-16 44-16h70q30 0 38 14-12 12-40 12h-76q-26 0-36-10z" fill="#dfe6f1"/><path d="M506 96h64q0 24 3 40t-4 32h-66q4-20 4-34t-1-38z" fill="#b3c0d6" opacity=".6"/></g>${flow("M540 150V250", "#8cc4ff", 5, 2.2)}${tip(540, 256, 90, "#8cc4ff", 1.4)}${drops(506, 574, 176, 262, 9)}${T(544, 281, "3  Dissipating stage", { size: 14 })}${T(544, 295, "its own rain chokes it", { size: 11.5, op: 0.85, w: 500 })}`],
  winter: () => ["cold", `
    ${[["Snow", 0, 0, "#eaf3ff"], ["Sleet", 1, 26, "#d9c6ff"], ["Freezing rain", 2, 66, "#ff9ccf"], ["Rain", 3, 170, "#7cc0ff"]].map(([n, i, warm, c]) => { const x = 20 + i * 154, top = 92, y0 = i === 3 ? 110 : top; return `
      <rect x="${x}" y="24" width="138" height="230" rx="10" fill="#0f1a2c" opacity=".5"/>
      ${warm ? `<rect x="${x}" y="${y0}" width="138" height="${i === 3 ? 144 : warm}" fill="#e2574c" opacity=".55"${i === 3 ? ` rx="0"` : ""}/>` : ""}
      ${flakes(x + 14, x + 124, 32, 62, 6, 2.6)}
      ${i === 0 ? flakes(x + 14, x + 124, 70, 180, 8, 2.8) : drops(x + 16, x + 126, y0 + 6, y0 + (i === 3 ? 134 : warm + 26), 7, "a-rain", "#a9d6ff")}
      ${i === 1 ? `<g class="a-hail" fill="#e8dcff">${[0, 1, 2, 3, 4, 5].map((k) => `<rect x="${x + 16 + k * 19}" y="${top + 50}" width="6" height="6" rx="1.5" style="--d:${f1(-k * 0.23)}s"/>`).join("")}</g>` : ""}
      ${i === 2 ? `<path d="M${x + 6} 250q10-9 22-3t24-2 26 3 24-3 28 4v5H${x + 6}z" fill="#dff1ff" opacity=".95"/>` : ""}
      ${T(x + 69, 280, n, { size: 15, fill: c })}`; }).join("")}
    ${T(632, 18, "red = air above freezing", { a: "end", size: 12, fill: "#ffb0a8" })}`],
  jet: () => ["map", `
    <path d="M0 0h640v120C540 40 460 40 380 130S240 250 160 180 60 90 0 130z" fill="#3b78c9" opacity=".6"/><path d="M0 300h640V120C540 40 460 40 380 130S240 250 160 180 60 90 0 130z" fill="#e08a4e" opacity=".5"/>
    <path d="M0 130C60 90 80 110 160 180S300 220 380 130 540 40 640 120" fill="none" stroke="#fff" stroke-width="22" opacity=".18"/>
    ${flow("M0 130C60 90 80 110 160 180S300 220 380 130 540 40 640 120", "#ffffff", 5, 1.3)}
    ${T(90, 50, "Cold", { size: 22, w: 700 })}${T(430, 262, "Warm", { size: 22, w: 700 })}
    <circle cx="300" cy="222" r="19" fill="#d2493f"/>${T(300, 229, "L", { size: 20, w: 800 })}${T(232, 262, "Trough: storms form ahead of it", { size: 14 })}${T(520, 38, "Ridge: calm and mild", { size: 14 })}`],
  satellite: () => ["space", `${stars(40, 180)}
    <path d="M-40 330Q320 130 680 330z" fill="#2b5fa8"/><path d="M120 262q60-40 130-34t60 34-80 40H150z" fill="#4c7f56"/><path d="M400 250q50-20 100 0t70 60H430z" fill="#4c7f56"/>
    <g fill="#fff" opacity=".92"><ellipse cx="330" cy="236" rx="62" ry="13"/><ellipse cx="370" cy="226" rx="44" ry="12"/><ellipse cx="206" cy="262" rx="40" ry="8" opacity=".6"/></g>
    <g class="a-float"><rect x="292" y="46" width="56" height="34" rx="5" fill="#e6ecf6"/><rect x="222" y="50" width="62" height="24" rx="2" fill="#3f6fc0"/><rect x="356" y="50" width="62" height="24" rx="2" fill="#3f6fc0"/><circle cx="320" cy="88" r="9" fill="#ff9d5c"/></g>
    <path d="M320 98l-86 150M320 98l92 146" stroke="#ff9d5c" stroke-dasharray="4 6" opacity=".8"/><g fill="none" stroke="#ffd0ab" stroke-width="2.6" class="a-heat">${[0, 1, 2].map((i) => `<path d="M${304 + i * 16} 214q-5-9 0-18t0-18" style="--d:${i * 0.4}s"/>`).join("")}</g>
    ${T(476, 116, "22,000 miles up, it never looks away", { size: 14 })}${T(118, 196, "Cold cloud tops glow least", { size: 14 })}`],
  colours: () => ["night2", `
    <path d="M-60 330Q320 120 700 330z" fill="#6aa8ef" opacity=".32"/><path d="M-20 340Q320 176 660 340z" fill="#2e4c3d"/>
    <circle cx="320" cy="20" r="17" fill="#fff6d0"/>${["#6d7dff", "#5ab0ff", "#6de08a", "#ffe36a", "#ff9a4d", "#ff5a4d"].map((c, i) => `<path d="M${312 + i * 3.2} 38V${236 + Math.abs(i - 2.5)}" stroke="${c}" stroke-width="3" class="a-flow" stroke-dasharray="12 8" style="--t:1.8s"/>`).join("")}${T(428, 76, "Noon: a short way down", { size: 14 })}
    <circle cx="26" cy="236" r="17" fill="#ffc07a"/>${["#6d7dff", "#5ab0ff", "#6de08a", "#ffe36a", "#ff9a4d", "#ff5a4d"].map((c, i) => { const e = [110, 150, 196, 236, 290, 300][i]; return `<path d="M44 ${229 + i * 2.8}H${e}" stroke="${c}" stroke-width="3" class="a-flow" stroke-dasharray="12 8" style="--t:1.8s"/>${i < 3 ? `<path d="M${e} ${229 + i * 2.8}l${18 + i * 4}-${34 - i * 6}M${e} ${229 + i * 2.8}l${26}-${12}" stroke="${c}" stroke-width="2.4" stroke-linecap="round" class="a-scatter"/>` : ""}`; }).join("")}${T(160, 172, "Sunset: the blue is scattered away", { size: 14 })}
    <g transform="translate(320 246)"><circle cx="0" cy="-12" r="5" fill="#eef2f8"/><path d="M0-7v14M0-2l-6 5M0-2l6 5M0 7l-4 9M0 7l4 9" stroke="#eef2f8" stroke-width="2.6" stroke-linecap="round"/></g>`],
  stars: () => ["night2", `<g class="a-pole" style="transform-origin:320px 110px">${(() => { const r = rnd(11); return Array.from({ length: 90 }, () => { const R = 20 + r() * 330, a = r() * 6.283; return `<circle cx="${f1(320 + Math.cos(a) * R)}" cy="${f1(110 + Math.sin(a) * R)}" r="${f1(0.7 + r() * 1.5)}" fill="#fff" opacity="${f1(0.4 + r() * 0.6)}"/>`; }).join(""); })()}
      <g stroke="#7fa8ff" stroke-width="1.4" opacity=".8" fill="none"><path d="M402 176l22 26 30 8 26 22 34 2 6 34-40 4-20-40"/></g><g fill="#fff">${[[402, 176], [424, 202], [454, 210], [480, 232], [514, 234], [520, 268], [480, 272]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/>`).join("")}</g></g>
    <circle cx="320" cy="110" r="4.4" fill="#ffeec4"/>${T(320, 92, "The North Star holds still", { size: 14 })}<path d="M0 262q70-22 150-14t140-8 170 10 180-8v60H0z" fill="#0a1019"/>`],
  aurora: () => ["night2", `${stars(60, 210)}
    <circle cx="96" cy="356" r="150" fill="#1d3a66"/><path d="M-20 262q60-30 120-26t92 18" fill="none" stroke="#2c5a48" stroke-width="16" opacity=".7"/>
    ${[["#3ff0a0", 0, 0.5], ["#7dffc4", 1, 0.9]].map(([c, i, o]) => `<path d="M30 212Q96 188 164 214" fill="none" stroke="${c}" stroke-width="${i ? 3 : 14}" stroke-linecap="round" opacity="${o}" class="a-glow"/>`).join("")}
    ${[0, 1, 2, 3].map((i) => flow(`M632 ${64 + i * 24}C470 ${58 + i * 24} 300 ${70 + i * 18} ${188 - i * 9} ${196 + i * 6}`, "#ffd27a", 2.4, 2.4 + i * 0.25)).join("")}
    ${T(490, 46, "Solar wind: particles from the sun", { size: 14 })}${T(214, 268, "steered to the poles", { size: 14, a: "start" })}${T(40, 178, "the air glows", { size: 14, a: "start", fill: "#9dffd2" })}
    <g transform="translate(380 128)">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const h = 58 + 22 * Math.sin(i * 1.7); return `<path d="M${20 + i * 27} ${150 - 10 * Math.sin(i * 0.9)}V${150 - h}" stroke="#48e8a2" stroke-width="15" stroke-linecap="round" opacity="${f1(0.20 + 0.16 * (i % 3))}" class="a-glow" style="--d:${f1(i * 0.35)}s"/>`; }).join("")}<path d="M8 150q56-22 108-4t100-8" fill="none" stroke="#8dffcd" stroke-width="4" stroke-linecap="round" class="a-glow"/><path d="M-30 178q70-22 130-10t170-8v40H-30z" fill="#0a1019"/></g>`],
  chance: () => ["map", `${T(320, 44, "“30 % chance of rain” means:", { size: 18, w: 700 })}${T(320, 70, "of 10 days like this one, 3 turn out wet at your place", { size: 14, op: 0.85 })}
    ${Array.from({ length: 10 }, (_, i) => { const x = 50 + (i % 5) * 116, y = 92 + Math.floor(i / 5) * 98, wet = [2, 5, 8].includes(i); return `<g class="a-pop" style="--d:${f1(i * 0.08)}s"><rect x="${x}" y="${y}" width="76" height="84" rx="12" fill="${wet ? "#27466f" : "#33455f"}"/><svg x="${x + 14}" y="${y + 16}" width="48" height="48" viewBox="0 0 32 32">${wxArt(wet ? 61 : 1).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</svg></g>`; }).join("")}`],
};
export function sceneArt(id) {
  const s = (SCENES[id] || SCENES.clouds)();
  return `<svg class="scene sk-${s[0]}" viewBox="0 0 640 300" role="img" aria-hidden="true" preserveAspectRatio="xMidYMid slice">${s[1]}</svg>`;
}
