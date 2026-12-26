// The Sky view is half of the app's code (its shaders alone are a quarter): it is loaded the first time it
// is wanted (the Sky button is hovered or pressed, the S key, a #sky= link), not on every start. Until then
// app.sky is this stand-in, which answers the questions the rest of the app asks of a closed Sky view.

// The way in from the map: it begins this many km over the place, looking straight down through a lens this wide, where
// the ground is as large as the map draws it. (Kept here because the map needs them before the Sky's code is in.)
export const OVERHEAD = { km: 60, fov: 60 };
const TAN = Math.tan(OVERHEAD.fov / 2 * Math.PI / 180), KM = 111.195;       // (km in a degree of latitude)
// the zoom at which the map draws the ground at the scale it has from so many km up; and how high the map's own scale is
export function zoomFrom(cam, lat, km = OVERHEAD.km) {
  const k = cam.h / (2 * km * TAN) * KM * 180 / Math.PI * (cam.mode === "globe" ? 1 : Math.cos(lat * Math.PI / 180));
  return Math.log2(k * 2 * Math.PI / 512);
}
export function heightFrom(cam) { return cam.h / (2 * TAN) * KM / cam.pxPerDeg(); }

export class LazySky {
  constructor(app) {
    this.app = app;
    this.isOpen = false;
    this.p = null;
  }

  load() {
    this._loading ||= import("./view.js").then(({ SkyView }) => {
      const sky = new SkyView(this.app);
      if (this.app.sky === this) this.app.sky = sky;
      return sky;
    });
    this._loading.catch(() => {
      this._loading = null;   // (offline: try again next time)
      // (or the server has a newer version, without this one's parts: started anew, once, on that)
      try { if (navigator.onLine === false || Date.now() - (+sessionStorage.getItem("mm.anew") || 0) < 60000) return; sessionStorage.setItem("mm.anew", Date.now()); } catch { return; }
      if (this.wanted) location.reload();
    });
    return this._loading;
  }

  prewarm(p) { this.load().then((s) => s.prewarm(p), () => {}); }
  enter(p, how) { this.wanted = true; return this.load().then((s) => s.enter(p, how)); }
  travel(p, how) { return this.enter(p, how); }
  key() { return false; }
  ensure() { return Promise.resolve(); }
  shown() { return Promise.resolve(); }
}
