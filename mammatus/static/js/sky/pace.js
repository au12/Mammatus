// How finely this device can draw the sky and still draw it smoothly. Found out by drawing, a step at a time, and
// remembered for a fortnight. Pure sums: the view hands over how long frames took and does what it is told.

// d: the picture's pixels against the screen's (render.js DETAIL), k: the cloud picture's pixels to a ray each way,
// n: the most steps a ray may take
export const LEVELS = [
  { d: 0, k: 4.0, n: 60 }, { d: 0, k: 3.4, n: 76 }, { d: 1, k: 3.4, n: 90 }, { d: 1, k: 3.0, n: 104 },
  { d: 2, k: 3.0, n: 118 }, { d: 2, k: 2.6, n: 130 }, { d: 2, k: 2.2, n: 150 }, { d: 2, k: 1.9, n: 170 },
];
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };

export class Pace {
  constructor(level) {
    this.level = Math.max(0, Math.min(LEVELS.length - 1, Math.round(level)));
    this.top = LEVELS.length - 1;    // the finest level still thought possible
    this.gaps = [];                  // ms between the last frames, while they came one after another
    this.gpu = [];                   // ms the graphics took over them, where the browser says
    this.last = this.changed = -1e9;
    this.good = 0;
  }

  // One frame, at `now` (ms); `flowing`: the picture is moving, so frames ought to come at the screen's own rate.
  // `gpu`: how long the graphics took over a recent one (ms), if known. Returns the level to change to, or null.
  frame(now, flowing, gpu = null) {
    const gap = now - this.last;
    this.last = now;
    if (gpu != null) this.gpu.push(gpu);
    if (!flowing || gap > 250) { if (gap > 250) this.gaps.length = 0; return null; }
    this.gaps.push(gap);
    if (this.gaps.length < 24) return null;
    const every = median(this.gaps), work = this.gpu.length > 3 ? median(this.gpu) : null, since = now - this.changed;
    this.gaps.length = 0; this.gpu.length = 0;
    // (a screen that shows 120 a second is not asked for more than 60)
    const slow = work != null ? work > 15.5 && every > 17.5 : every > 21, awful = every > 40 || (work != null && work > 34);
    if (slow && since > 900) {
      this.good = 0;
      if (!this.level) return null;
      // (what was too much a moment after it was tried is too much for good)
      if (since < 15000 && this.rose) this.top = this.level - 1;
      return this._to(this.level - (awful ? 2 : 1), now, false);
    }
    const easy = work != null ? work < 8 : every < 18.5;
    this.good = easy ? this.good + 1 : 0;
    if (this.good >= (work != null ? 3 : 6) && since > (work != null ? 2500 : 7000) && this.level < this.top) return this._to(this.level + 1, now, true);
    return null;
  }

  _to(level, now, up) {
    const v = Math.max(0, Math.min(this.top, level));
    if (v === this.level) return null;
    this.level = v; this.changed = now; this.good = 0; this.rose = up;
    this.gaps.length = 0; this.gpu.length = 0;
    return v;
  }
}

const KEY = "mammatus-sky-pace";
export function kept(start) {
  try { const k = JSON.parse(localStorage.getItem(KEY)); if (k && Date.now() - k.at < 14 * 86400000 && Number.isFinite(k.v)) return k.v; } catch { /* no storage, or nothing in it */ }
  return start;
}
export function keep(v) { try { localStorage.setItem(KEY, JSON.stringify({ v, at: Date.now() })); } catch { /* it is found out again next time */ } }
