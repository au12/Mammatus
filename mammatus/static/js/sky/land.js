// What the land looks like: satellite imagery laid over the Sky view's terrain.
//
// Six square pictures of the country around the point, one inside the other (from 1.25 km to each side of it
// to 256), pieced together from the same free tiles the map uses and handed to the renderer as the layers of
// one texture. They are asked for coarsest first, so the land is never bare for long, and kept for the last few
// places. Without them (offline, or a plain base map chosen) the ground keeps the Blue Marble's colours.
import { BASEMAPS } from "../engine/tiles.js";

export const LAND_HALF = [1.25, 3.6, 10.5, 31, 90, 256];
const EARTH = 6371.0, DEG = Math.PI / 180;
const TILE = 256;

// Mercator, scaled to kilometres at the point: x east and y north of it. (Straight lines of the scene's own
// flat x and y bend a little here far from the point; the renderer makes the same correction.)
const worldKm = (lat) => 2 * Math.PI * EARTH * Math.cos(lat * DEG);
const mercU = (lon) => (lon + 180) / 360;
const mercV = (lat) => 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * DEG / 2)) / (2 * Math.PI);

function loadTile(src, z, x, y, signal) {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(null);
  return fetch(src.url(z, ((x % n) + n) % n, y), { signal, mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" })
    .then((r) => (r.ok && (r.headers.get("content-type") || "").startsWith("image") ? r.blob() : null))
    .then((b) => (b ? createImageBitmap(b) : null))
    .catch((e) => { if (e?.name === "AbortError") throw e; return null; });
}

const canvas = (w) => (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, w) : Object.assign(document.createElement("canvas"), { width: w, height: w }));

// the mean colour of a picture, or of the middle part of it
function meanColor(cv, share = 1) {
  const s = canvas(8), g = s.getContext("2d", { willReadFrequently: true }), w = cv.width, d = w * share;
  g.drawImage(cv, (w - d) / 2, (w - d) / 2, d, d, 0, 0, 8, 8);
  const px = g.getImageData(0, 0, 8, 8).data, c = [0, 0, 0];
  for (let i = 0; i < 64; i++) for (let k = 0; k < 3; k++) c[k] += (px[i * 4 + k] / 255) ** 2.2 / 64;
  return c;
}

// One picture: size pixels square, half km to each side of the point. Resolves with null when too little of
// it could be had.
async function picture(src, lat, lon, half, size, signal) {
  const W = worldKm(lat);
  // the zoom whose pixels are about this picture's (a little coarser rather than four times the tiles)
  const z = Math.max(2, Math.min(src.maxZ, Math.round(Math.log2(W / (2 * half) * size / TILE) - 0.15)));
  const n = 2 ** z, u0 = mercU(lon), v0 = mercV(lat), r = half / W;
  const x0 = Math.floor((u0 - r) * n), x1 = Math.floor((u0 + r) * n), y0 = Math.floor((v0 - r) * n), y1 = Math.floor((v0 + r) * n);
  const cv = canvas(size), g = cv.getContext("2d", { alpha: false });
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#3c4634";
  g.fillRect(0, 0, size, size);
  const px = size / (2 * r * n);                 // canvas pixels per tile
  const jobs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push([x, y]);
  // from the middle outward
  const cx = u0 * n - 0.5, cy = v0 * n - 0.5;
  jobs.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
  let got = 0, i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const [x, y] = jobs[i++];
      const im = await loadTile(src, z, x, y, signal);
      if (!im) continue;
      const X = (x - (u0 - r) * n) * px, Y = (y - (v0 - r) * n) * px;
      g.drawImage(im, X, Y, px + 0.6, px + 0.6);
      im.close?.();
      got++;
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
  return got >= jobs.length * 0.6 ? cv : null;
}

const kept = new Map();       // "source@lat,lon" -> pictures of the last few places

export class Land {
  constructor({ lowPower = false } = {}) {
    this.size = lowPower ? 512 : 1024;
    this.lowPower = lowPower;
  }

  // show(layer, picture, gain) is called as each layer comes in, coarsest first
  async load(sourceId, lat, lon, signal, show) {
    const src = BASEMAPS[sourceId];
    if (!src) return;
    const key = `${sourceId}@${lat.toFixed(3)},${lon.toFixed(3)}@${this.size}`;
    let set = kept.get(key);
    if (set) { kept.delete(key); kept.set(key, set); }
    else { set = { pics: LAND_HALF.map(() => null), gain: LAND_HALF.map(() => [1, 1, 1]) }; }
    for (let k = LAND_HALF.length - 1; k >= 0; k--) {
      if (!set.pics[k]) {
        const cv = await picture(src, lat, lon, LAND_HALF[k], this.size, signal);
        if (signal?.aborted) return;
        if (!cv) continue;
        set.pics[k] = cv;
        // Zoom levels are often photographed by different satellites in different light: each picture is
        // brought to the tone of the one around it, so the rim between them doesn't show.
        const up = set.pics[k + 1];
        if (up) {
          const a = meanColor(cv), b = meanColor(up, LAND_HALF[k] / LAND_HALF[k + 1]);
          set.gain[k] = a.map((x, c) => Math.min(1.7, Math.max(0.6, (b[c] + 0.004) / (x + 0.004))) ** 0.8 * set.gain[k + 1][c]);
        }
      }
      show(k, set.pics[k], set.gain[k]);
    }
    kept.set(key, set);
    while (kept.size > (this.lowPower ? 2 : 4)) kept.delete(kept.keys().next().value);
    // what grows here, from the colour of the nearest land: how green (0 desert, rock, water .. 1 woods and fields)
    const near = set.pics[2] || set.pics[3];
    if (near) {
      const [r, g, b] = meanColor(near, 0.3);
      const l = 0.3 * r + 0.59 * g + 0.11 * b;
      set.green = Math.min(1, Math.max(0, (g - 0.5 * (r + b)) / (l + 0.01) * 7 + 0.42 - Math.max(0, r - g) / (l + 0.01) * 4));
      set.mean = [r, g, b];
    }
    return set;
  }
}
