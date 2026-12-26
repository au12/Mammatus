// Satellite base map: web-mercator imagery tiles streamed straight from free, keyless tile services
// into one GPU texture array. The surface shader finds each pixel's tile through a small page table
// (one texel fetch per level tried), so the imagery adds no draw calls and no per-frame CPU work.
//
// Battery: nothing here runs while the view is still. Tiles are planned only after the camera moves
// (at most every PLAN_MS while it does), fetched through a small priority queue that drops tiles the
// view has left, decoded off the main thread (createImageBitmap) and uploaded once; the browser's
// HTTP cache keeps them across visits. The renderer redraws once per batch of arrivals.

const TILE = 256;
const PT = 32;                 // page table window per level (tiles); wraps, so it never needs moving
const LEVELS = 20;             // page table levels 0..19
const PLAN_MS = 140;
const GRID_PX = 64;            // CSS px between planner samples (a tile is never smaller than ~130 px)
const ANCESTOR_UP = 3;         // also fetch the tile this many levels up: a quick blurry first pass
const MAX_LAT = 85.0511;
const DEG = Math.PI / 180;

export const BASEMAPS = {
  esri: {
    label: "Satellite",
    note: "Esri World Imagery: sharp aerial and satellite photos, down to street level",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`,
    maxZ: 19, maxZoom: 16,
    attribution: "Imagery: Esri, Maxar, Earthstar Geographics, GIS User Community",
  },
  s2: {
    label: "Sentinel-2",
    note: "EOX Sentinel-2 cloudless 2024: seamless, cloud-free, even colour (10 m)",
    url: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${z}/${y}/${x}.jpg`,
    maxZ: 14, maxZoom: 13.5,
    attribution: "Imagery: Sentinel-2 cloudless 2024 by EOX IT Services GmbH (contains modified Copernicus Sentinel data)",
  },
};

const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + lat / 2));
const key = (z, x, y) => `${z}/${x}/${y}`;

export class TileLayer {
  constructor(renderer, { slots, concurrency }) {
    this.r = renderer;
    this.gl = renderer.gl;
    this.nSlots = slots;
    this.concurrency = concurrency;
    this.source = null;
    this.atlas = null;
    this.ptab = null;
    this.ptabData = new Uint32Array(PT * PT * LEVELS * 4);
    this.tiles = new Map();      // key -> {z, x, y, slot}
    this.slotKey = [];           // slot -> key | null
    this.slotUsed = new Float64Array(slots);
    this.inflight = new Map();   // key -> AbortController
    this.missing = new Set();    // keys the server has no imagery for
    this.failed = new Map();     // key -> retry-after (ms)
    this.queue = [];
    this.wanted = new Set();
    this.kept = new Set();       // keys fetched whatever the view does (climb)
    this.planId = 0;
    this._planCam = -1;
    this._planAt = 0;
    this._planTimer = 0;
    this.stats = { loaded: 0, errors: 0 };
  }

  get enabled() { return !!this.source; }

  // Device px per imagery texel. A little under the screen's pixel ratio: sharper than a standard
  // web map on high-DPI screens without fetching the 4x tiles true 1:1 would take.
  get texelPx() { return Math.max(1, this.r.camera.dpr * 0.7); }

  // id: a BASEMAPS key, or null to switch the imagery off and free its GPU memory
  setSource(id) {
    const src = id ? BASEMAPS[id] : null;
    if (src === this.source) return;
    this._clear();
    this.source = src;
    this.sourceId = src ? id : null;
    if (src) this._alloc();
    else this._free();
    this._planCam = -1;
    this.r.surfaceVersion++;
    this.r.requestRender();
  }

  _alloc() {
    const gl = this.gl;
    if (!this.atlas) {
      this.atlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, TILE, TILE, this.nSlots);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    if (!this.ptab) {
      this.ptab = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.ptab);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, PT, PT * LEVELS);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    this.ptabData.fill(0);
    this._uploadPtab();
  }

  _free() {
    const gl = this.gl;
    if (this.atlas) gl.deleteTexture(this.atlas);
    if (this.ptab) gl.deleteTexture(this.ptab);
    this.atlas = this.ptab = null;
  }

  _clear() {
    for (const c of this.inflight.values()) c.abort();
    this.inflight.clear();
    this.tiles.clear();
    this.slotKey = new Array(this.nSlots).fill(null);
    this.slotUsed.fill(0);
    this.missing.clear();
    this.failed.clear();
    this.queue = [];
    this.wanted = new Set();
    this.kept.clear();
    clearTimeout(this._planTimer);
    this._planTimer = 0;
  }

  _uploadPtab() {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.ptab);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PT, PT * LEVELS, gl.RGBA_INTEGER, gl.UNSIGNED_INT, this.ptabData);
  }

  _setEntry(z, x, y, value) {
    const col = x & (PT - 1), row = (y & (PT - 1)) + z * PT;
    const o = (row * PT + col) * 4;
    const d = this.ptabData;
    d[o] = value; d[o + 1] = x; d[o + 2] = y; d[o + 3] = 0;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.ptab);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, col, row, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, d.subarray(o, o + 4));
  }

  _entryOwner(z, x, y) {
    const o = (((y & (PT - 1)) + z * PT) * PT + (x & (PT - 1))) * 4;
    const d = this.ptabData;
    return d[o] ? key(z, d[o + 1], d[o + 2]) : null;
  }

  // ------------------------------------------------------------------ uniforms for the surface shader
  // Center of the view in mercator tile units at level 20, split into an exact integer part and a
  // fraction: the shader works relative to it, so imagery stays sharp at street zoom in float32.
  center(cam) {
    const lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, cam.lat)) * DEG;
    const mx = ((cam.lon / 360 + 0.5) % 1 + 1) % 1;
    const my = 0.5 - mercY(lat) / (2 * Math.PI);
    const S = 1 << 20;
    const cx = mx * S, cy = my * S;
    const fx = Math.floor(cx), fy = Math.floor(cy);
    return [fx, fy, cx - fx, cy - fy];
  }

  // ------------------------------------------------------------------ planning
  // Called from every drawn frame; cheap unless the camera moved since the last plan.
  update(cam, d) {
    if (!this.source || cam.version === this._planCam) return;
    const now = performance.now();
    const wait = this._planAt + PLAN_MS - now;
    if (wait > 0) {
      if (!this._planTimer) this._planTimer = setTimeout(() => { this._planTimer = 0; this.update(cam, cam.derived()); }, wait + 1);
      return;
    }
    this._planCam = cam.version;
    this._planAt = now;
    this._plan(cam, d);
  }

  _plan(cam, d) {
    const src = this.source;
    const w = cam.w, h = cam.h, dpr = cam.dpr;
    const nx = Math.ceil(w / GRID_PX) + 1, ny = Math.ceil(h / GRID_PX) + 1;
    const N = nx * ny;
    const mx = new Float64Array(N), my = new Float64Array(N), ok = new Uint8Array(N);
    const xs = new Float64Array(nx), ys = new Float64Array(ny);
    for (let i = 0; i < nx; i++) xs[i] = Math.min(i * GRID_PX, w);
    for (let j = 0; j < ny; j++) ys[j] = Math.min(j * GRID_PX, h);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const p = cam.unproject(xs[i], ys[j], d);
        const k = j * nx + i;
        if (!p || Math.abs(p.lat) >= MAX_LAT) continue;
        mx[k] = p.lon / 360 + 0.5;
        my[k] = 0.5 - mercY(p.lat * DEG) / (2 * Math.PI);
        ok[k] = 1;
      }
    }
    const texel = this.texelPx;
    const want = new Map();   // key -> priority (lower first)
    const cxp = w / 2, cyp = h / 2, diag = Math.hypot(w, h);
    const gradLen = (a, b, px) => {
      let dx = mx[b] - mx[a];
      dx -= Math.round(dx);
      return Math.hypot(dx, my[b] - my[a]) / (px * dpr);
    };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (!ok[k]) continue;
        // mercator units per device px along screen x and y (the shader's fwidth, sampled coarsely)
        let gx = -1, gy = -1;
        if (i + 1 < nx && ok[k + 1] && xs[i + 1] > xs[i]) gx = gradLen(k, k + 1, xs[i + 1] - xs[i]);
        else if (i > 0 && ok[k - 1]) gx = gradLen(k - 1, k, xs[i] - xs[i - 1]);
        if (j + 1 < ny && ok[k + nx] && ys[j + 1] > ys[j]) gy = gradLen(k, k + nx, ys[j + 1] - ys[j]);
        else if (j > 0 && ok[k - nx]) gy = gradLen(k - nx, k, ys[j] - ys[j - 1]);
        const g = Math.max(gx, gy);
        if (!(g > 0)) continue;
        const z = Math.max(0, Math.min(src.maxZ, Math.round(Math.log2(1 / (TILE * g * texel)))));
        const n = 2 ** z;
        const tx = ((Math.floor(mx[k] * n) % n) + n) % n;
        const ty = Math.max(0, Math.min(n - 1, Math.floor(my[k] * n)));
        const dist = Math.hypot(xs[i] - cxp, ys[j] - cyp) / diag;   // 0..0.5
        add(want, z, tx, ty, 1 + dist);
        const up = Math.max(0, z - ANCESTOR_UP);
        if (up < z) add(want, up, tx >> (z - up), ty >> (z - up), dist * 0.5);
      }
    }
    // the world at level 1 is a backstop for anything the view swings to next
    for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) add(want, 1, x, y, -1);

    this.planId++;
    const id = this.planId;
    this.wanted = new Set(want.keys());
    for (const k of this.wanted) {
      const t = this.tiles.get(k);
      if (t) this.slotUsed[t.slot] = id;
    }
    // stop fetching what the view has left
    for (const [k, c] of this.inflight) if (!this.wanted.has(k) && !this.kept.has(k)) { c.abort(); this.inflight.delete(k); }
    const now = performance.now();
    this.queue = [...want.entries()]
      .filter(([k]) => !this.tiles.has(k) && !this.inflight.has(k) && !this._blocked(k, now))
      .sort((a, b) => a[1] - b[1])
      .map(([k]) => k);
    for (const k of this.kept) if (!want.has(k) && !this.tiles.has(k) && !this.inflight.has(k) && !this._blocked(k, now)) this.queue.push(k);
    this._pump();

    function add(m, z, x, y, pri) {
      const kk = key(z, x, y);
      const cur = m.get(kk);
      if (cur === undefined || pri < cur) m.set(kk, pri);
    }
  }

  // All that shows on the way out from a place, or down to it: nine tiles round it at every level, each lot twice as
  // far across as the next, so there is no edge to see between them. `warm`: only into the browser's cache, for later,
  // from the layer the Sky's trips use.
  climb(lat, lon, { from = 10, warm = false } = {}) {
    const src = warm ? BASEMAPS.s2 : this.source, keys = [];
    if (!src || Math.abs(lat) >= MAX_LAT) return;
    const mx = lon / 360 + 0.5, my = 0.5 - mercY(lat * DEG) / (2 * Math.PI);
    for (const z of [6, 7, 5, 8, 4, 9, 3, 10, 2]) {
      const n = 2 ** z, x = Math.floor(mx * n), y = Math.floor(my * n);
      if (z <= from) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (y + j >= 0 && y + j < n) keys.push(key(z, (((x + i) % n) + n) % n, y + j));
    }
    if (warm) {
      const next = async () => { while (keys.length) { const [z, x, y] = keys.shift().split("/").map(Number); await fetch(src.url(z, x, y), { mode: "cors", credentials: "omit", priority: "low" }).then((r) => r.blob()).catch(() => { keys.length = 0; }); } };
      for (let k = 0; k < 3; k++) next();
      return;
    }
    this.kept = new Set(keys);
    const now = performance.now();
    this.queue = [...this.kept].filter((k) => !this.tiles.has(k) && !this.inflight.has(k) && !this._blocked(k, now));
    this._pump();
  }

  // No imagery for this tile or any ancestor (the service said so), or it failed a moment ago.
  _blocked(k, now) {
    const f = this.failed.get(k);
    if (f && f > now) return true;
    let [z, x, y] = k.split("/").map(Number);
    while (z >= 0) {
      if (this.missing.has(key(z, x, y))) return true;
      z--; x >>= 1; y >>= 1;
    }
    return false;
  }

  // ------------------------------------------------------------------ loading
  _pump() {
    while (this.inflight.size < this.concurrency && this.queue.length) {
      const k = this.queue.shift();
      if (this.tiles.has(k) || this.inflight.has(k) || (!this.wanted.has(k) && !this.kept.has(k))) continue;
      this._load(k);
    }
  }

  async _load(k) {
    const src = this.source;
    const [z, x, y] = k.split("/").map(Number);
    const ctrl = new AbortController();
    this.inflight.set(k, ctrl);
    try {
      const res = await fetch(src.url(z, x, y), { mode: "cors", credentials: "omit", signal: ctrl.signal });
      if (res.status === 404 || res.status === 204) { this.missing.add(k); return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (ctrl.signal.aborted || src !== this.source) return;
      let bmp;
      try { bmp = await createImageBitmap(blob, { premultiplyAlpha: "none" }); } catch { bmp = await createImageBitmap(blob); }
      if (bmp.width !== TILE || bmp.height !== TILE) {
        const fit = await createImageBitmap(bmp, { resizeWidth: TILE, resizeHeight: TILE, resizeQuality: "high" });
        bmp.close();
        bmp = fit;
      }
      if (ctrl.signal.aborted || src !== this.source) { bmp.close(); return; }
      this._store(k, z, x, y, bmp);
      bmp.close();
    } catch (err) {
      if (err?.name !== "AbortError" && src === this.source) {
        this.stats.errors++;
        this.failed.set(k, performance.now() + 30000);
      }
    } finally {
      if (this.inflight.get(k) === ctrl) this.inflight.delete(k);
      if (src === this.source) this._pump();
    }
  }

  _victim() {
    let best = -1, bestScore = Infinity;
    for (let s = 0; s < this.nSlots; s++) {
      const k = this.slotKey[s];
      if (k === null) return s;
      if (this.slotUsed[s] >= this.planId) continue;   // on screen now
      // the coarse levels stay a while longer: they back up every view
      const score = this.slotUsed[s] + (Number(k.slice(0, k.indexOf("/"))) <= 3 ? 40 : 0);
      if (score < bestScore) { bestScore = score; best = s; }
    }
    return best;
  }

  _evict(s) {
    const k = this.slotKey[s];
    if (k === null) return;
    const t = this.tiles.get(k);
    if (t && this._entryOwner(t.z, t.x, t.y) === k) this._setEntry(t.z, t.x, t.y, 0);
    this.tiles.delete(k);
    this.slotKey[s] = null;
  }

  _store(k, z, x, y, bmp) {
    const s = this._victim();
    if (s < 0) return;   // every slot is on screen; the coarser tile already covers this one
    this._evict(s);
    // a far-away tile sharing this page table cell (same level, 32 tiles apart) gives way
    const other = this._entryOwner(z, x, y);
    if (other && other !== k) { const o = this.tiles.get(other); if (o) this._evict(o.slot); }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, s, TILE, TILE, 1, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    this.tiles.set(k, { z, x, y, slot: s });
    this.slotKey[s] = k;
    this.slotUsed[s] = this.wanted.has(k) || this.kept.has(k) ? this.planId : this.planId - 1;
    this._setEntry(z, x, y, s + 1);
    this.stats.loaded++;
    this.r.surfaceVersion++;
    this.r.requestRender();
  }
}
