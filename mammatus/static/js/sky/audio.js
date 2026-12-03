// Weather sounds for the Sky view, synthesized (no audio files).
//
// The sky is quiet unless the weather says otherwise: a soft breeze in the leaves, and on a warm night the
// crickets (chirping at the rate the temperature sets). Everything else builds on that as the weather warrants,
// all at once if need be:
//   - wind: a low body and a gusting whoosh that sweeps across the stereo field, trees rustling with every
//     gust, and in a gale the howl of air past edges
//   - rain: a hiss of drops too many to tell apart, the near drops themselves (ticks on leaves, splats on the
//     ground, plinks into puddles), and under a downpour a deep roar
//   - snow: snowfall is a hush; it softens everything else (a snowy landscape swallows the treble) and adds
//     only the faintest whisper of flakes landing
//   - surf: near an ocean beach, waves that build, break and wash back up the sand, one after another
//   - thunder, worked out from each flash's own channel (see synthThunder below)
//
// Each sound is built when the weather first calls for it and its sources stopped once it has faded out, so a
// calm sky costs only the breeze.

const C_KM = 0.343;          // km/s
const TIME_LAPSE = 3;        // how much faster than sound the thunder is brought to the listener
const SPREAD_LAPSE = 2;      // ... and how much its rumble is gathered in (the rumble keeps more of its length)
const CTRL_SR = 3000;        // sample rate of the slow control signals (gusts, waves)
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// A smooth random curve through knots `step` seconds apart (Catmull-Rom), -1..1 at the knots
function spline(len, sr, step, out, amp = 1) {
  const n = Math.ceil(len / (step * sr)) + 3, v = [];
  for (let i = 0; i < n; i++) v.push(Math.random() * 2 - 1);
  v[n - 3] = v[0]; v[n - 2] = v[1]; v[n - 1] = v[2];   // (so the loop closes on itself)
  const per = step * sr;
  for (let i = 0; i < len; i++) {
    const x = i / per, k = Math.floor(x), u = x - k;
    const p0 = v[(k + n - 1) % n], p1 = v[k % n], p2 = v[(k + 1) % n], p3 = v[(k + 2) % n];
    out[i] += amp * 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  }
  return out;
}

// RBJ biquad, run over an array in place
function biquad(x, sr, type, f, q = 0.707) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, cw = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === "lp") { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
  else if (type === "hp") { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
  else { b0 = al; b1 = 0; b2 = -al; }                     // band-pass, 0 dB peak
  const a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
  const B0 = b0 / a0, B1 = b1 / a0, B2 = b2 / a0, A1 = a1 / a0, A2 = a2 / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i], y = B0 * xi + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function whiteArr(n) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = Math.random() * 2 - 1; return a; }

// One sound of the scene: its graph is built when it is first wanted and torn down once it has faded out.
class Layer {
  constructor(amb, out, build) {
    this.amb = amb; this.build = build; this.live = null; this.timer = 0;
    this.gain = amb.ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(out);
  }
  set(v, cond, tc = 1.6) {
    const ctx = this.amb.ctx, t = ctx.currentTime;
    clearTimeout(this.timer);
    if (v > 1e-4) {
      if (!this.live) this.live = this.build.call(this.amb, this.gain, cond);
      this.live.update?.(cond, t);
    } else if (this.live) {
      this.timer = setTimeout(() => this.kill(), tc * 6000 + 300);
    }
    this.gain.gain.setTargetAtTime(Math.max(0, v), t, tc);
  }
  kill() {
    if (!this.live) return;
    for (const s of this.live.sources) { try { s.stop(); } catch { /* not started */ } s.disconnect(); }
    for (const n of this.live.nodes || []) n.disconnect();
    this.live = null;
  }
}

export class Ambience {
  constructor() {
    this.ctx = null;
    this.on = false;
    this.cond = null;
    this.bufs = {};
  }

  async start() {
    if (this.on) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("Sound isn't available in this browser");
    if (!this.ctx) this._build(new AC({ latencyHint: "playback" }));
    await this.ctx.resume();
    this.on = true;
    this.master.gain.setTargetAtTime(0.9, this.ctx.currentTime, 0.6);
    if (this.cond) this.set(this.cond);
  }

  // build on a given context (an OfflineAudioContext, to render the sounds for checking)
  attach(ctx) {
    this._build(ctx);
    this.on = true;
    this.master.gain.value = 0.9;
  }

  stop() {
    if (!this.on || !this.ctx) return;
    this.on = false;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    setTimeout(() => { if (!this.on) this.ctx?.suspend(); }, 1200);
  }

  // ---------------------------------------------------------------- building blocks
  _noiseBuf(seconds, kind, channels = 2) {
    const key = `${kind}${channels}`;
    if (this.bufs[key]) return this.bufs[key];
    const ctx = this.ctx, sr = ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(channels, len, sr);
    for (let ch = 0; ch < channels; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === "brown") { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        else if (kind === "pink") {
          // (Paul Kellet's filter)
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        } else d[i] = w * 0.6;
      }
      // (the loop's ends faded into each other, so it never clicks)
      const fade = Math.min(len >> 3, Math.floor(sr * 0.05));
      for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * k + d[len - fade + i] * (1 - k); }
    }
    return (this.bufs[key] = buf);
  }

  // a slow control signal, made by `fill(array, sampleRate)`; looped and fed into AudioParams
  _ctrl(seconds, fill) {
    const len = Math.floor(CTRL_SR * seconds);
    const buf = this.ctx.createBuffer(1, len, CTRL_SR);
    fill(buf.getChannelData(0), CTRL_SR);
    return buf;
  }

  // Gusts, 0..1: lulls and surges on several time scales (the long swell of the wind, gusts within it, and the
  // quick flurries within those), with the surges sharper than the lulls, as real gusts are
  _gustBuf(key) {
    if (this.bufs[key]) return this.bufs[key];
    return (this.bufs[key] = this._ctrl(97, (d, sr) => {
      spline(d.length, sr, 9, d, 0.55); spline(d.length, sr, 3.1, d, 0.35); spline(d.length, sr, 0.85, d, 0.16);
      for (let i = 0; i < d.length; i++) d[i] = Math.pow(clamp(0.5 + 0.55 * d[i], 0, 1), 1.6);
    }));
  }

  // Leaves fluttering: a quick, uneven amplitude signal (0..1)
  _flutterBuf() {
    if (this.bufs.flutter) return this.bufs.flutter;
    return (this.bufs.flutter = this._ctrl(23, (d, sr) => {
      spline(d.length, sr, 0.09, d, 0.5); spline(d.length, sr, 0.031, d, 0.35); spline(d.length, sr, 0.6, d, 0.4);
      for (let i = 0; i < d.length; i++) d[i] = Math.pow(clamp(0.45 + 0.6 * d[i], 0, 1), 1.4);
    }));
  }

  _loop(buf, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(0, Math.random() * buf.duration);
    return s;
  }

  // a control signal driving an AudioParam: param = its own value + depth * signal
  _mod(sig, param, depth) {
    const g = this.ctx.createGain();
    g.gain.value = depth;
    sig.connect(g).connect(param);
    return g;
  }

  _filter(type, f, q = 0.707, gain = 0) {
    const b = this.ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain;
    return b;
  }

  _gainNode(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  _pan(v) {
    if (this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = v; return p; }
    return this._gainNode(1);
  }

  _build(ctx) {
    this.ctx = ctx;
    // master: everything through a limiter that only touches the peaks (a close strike over heavy rain), so
    // the difference between near and far thunder survives
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -4; comp.knee.value = 4; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.3;
    this.master.connect(comp).connect(ctx.destination);
    // the outdoors: the weather's own sounds go through a lowpass that closes as snow blankets the ground
    this.hush = this._filter("lowpass", 18000, 0.5);
    this.hush.connect(this.master);
    // the landscape's echoes (thunder only): a long, dark, decaying tail
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._echoes(ctx, 6);
    this.verbIn = this._gainNode(1);
    this.verbIn.connect(this.verb).connect(this.master);

    this.layers = {
      wind: new Layer(this, this.hush, this._windLayer),
      gale: new Layer(this, this.hush, this._galeLayer),
      rain: new Layer(this, this.hush, this._rainLayer),
      snow: new Layer(this, this.hush, this._snowLayer),
      surf: new Layer(this, this.hush, this._surfLayer),
      crickets: new Layer(this, this.hush, this._cricketLayer),
    };
  }

  // ---------------------------------------------------------------- wind (from a breath of air to a gale)
  _windLayer(out) {
    const nodes = [], sources = [];
    const gL = this._loop(this._gustBuf("gustA")), gR = this._loop(this._gustBuf("gustB")), gC = this._loop(this._gustBuf("gustA"));
    sources.push(gL, gR, gC);
    // the body: low, broad, rising and falling with the gusts
    const body = this._loop(this._noiseBuf(8.3, "brown"));
    const bodyBP = this._filter("bandpass", 190, 0.55), bodyLP = this._filter("lowpass", 520, 0.6);
    const bodyG = this._gainNode(0);
    body.connect(bodyBP).connect(bodyLP).connect(bodyG).connect(out);
    const bodyM = this._mod(gC, bodyG.gain, 0);
    const bodyF = this._mod(gC, bodyLP.frequency, 0);
    sources.push(body); nodes.push(bodyBP, bodyLP, bodyG, bodyM, bodyF);
    // the whoosh: two streams, one from each side, each with its own gusts, so the wind moves across the field
    const pink = this._noiseBuf(9.1, "pink");
    const sides = [[gL, -0.75], [gR, 0.75]].map(([g, pan]) => {
      const src = this._loop(pink, rnd(0.93, 1.07));
      const split = this.ctx.createChannelSplitter(2);
      const bp = this._filter("bandpass", 500, 1.1), lp = this._filter("lowpass", 3200, 0.5);
      const gn = this._gainNode(0), p = this._pan(pan);
      src.connect(split); split.connect(bp, pan < 0 ? 0 : 1);
      bp.connect(lp).connect(gn).connect(p).connect(out);
      const mA = this._mod(g, gn.gain, 0), mF = this._mod(g, bp.frequency, 0);
      sources.push(src); nodes.push(split, bp, lp, gn, p, mA, mF);
      return { bp, gn, mA, mF };
    });
    // the trees: leaves rustling, hissing and fluttering with every gust
    const white = this._loop(this._noiseBuf(5.3, "white"));
    const fl = this._loop(this._flutterBuf(), rnd(0.9, 1.1));
    const rHP = this._filter("highpass", 1700, 0.6), rLP = this._filter("lowpass", 7500, 0.5);
    const rPk = this._filter("peaking", 3800, 0.8, 4);
    const rFl = this._gainNode(0), rG = this._gainNode(0);
    white.connect(rHP).connect(rPk).connect(rLP).connect(rFl).connect(rG).connect(out);
    const rFlM = this._mod(fl, rFl.gain, 1);         // flutter: 0..1 times the gain
    const rGM = this._mod(gC, rG.gain, 0);
    sources.push(white, fl); nodes.push(rHP, rPk, rLP, rFl, rG, rFlM, rGM);

    return {
      sources, nodes,
      update: (c, t) => {
        const s = c.windEff, W = smooth(0.5, 17, s);
        const T = 2.5;
        // (a still night keeps a breath of air; a gale fills the field)
        const bodyBase = 0.035 + 0.3 * W ** 1.25;
        bodyG.gain.setTargetAtTime(bodyBase * 0.35, t, T);
        bodyM.gain.setTargetAtTime(bodyBase * (0.9 + 0.5 * c.gusty), t, T);
        bodyLP.frequency.setTargetAtTime(260 + 360 * W, t, T);
        bodyF.gain.setTargetAtTime(160 + 700 * W, t, T);
        for (const sd of sides) {
          const base = 0.012 + 0.19 * W ** 1.15;
          sd.gn.gain.setTargetAtTime(base * 0.2, t, T);
          sd.mA.gain.setTargetAtTime(base * (1 + 0.6 * c.gusty), t, T);
          sd.bp.frequency.setTargetAtTime(240 + 520 * W, t, T);
          sd.mF.gain.setTargetAtTime(180 + 1100 * W, t, T);
        }
        const leaves = (0.02 + 0.07 * smooth(0.5, 12, s)) * (c.snowing ? 0.35 : 1);
        rG.gain.setTargetAtTime(leaves * 0.25, t, T);
        rGM.gain.setTargetAtTime(leaves * 1.1, t, T);
      },
    };
  }

  // the howl of a gale: air across edges, wires and chimneys, pitched by the gusts
  _galeLayer(out) {
    const nodes = [], sources = [];
    const g = this._loop(this._gustBuf("gustB"));
    const white = this._noiseBuf(5.3, "white");
    sources.push(g);
    for (const [f, q, pan] of [[430, 22, -0.4], [690, 26, 0.35], [1040, 30, 0.1]]) {
      const src = this._loop(white);
      const bp = this._filter("bandpass", f, q), gn = this._gainNode(0), p = this._pan(pan);
      src.connect(bp).connect(gn).connect(p).connect(out);
      const mA = this._mod(g, gn.gain, 0.5), mF = this._mod(g, bp.frequency, f * 0.45);
      sources.push(src); nodes.push(bp, gn, p, mA, mF);
    }
    return { sources, nodes };
  }

  // ---------------------------------------------------------------- rain
  // Seconds of near drops: each a short burst ringing in a small resonance (a leaf, the ground, a stone),
  // most faint and a few close and clear, and now and then the rising plink of a drop into a puddle
  _dropsBuf(key, seconds, n) {
    if (this.bufs[key]) return this.bufs[key];
    const ctx = this.ctx, sr = ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const count = Math.floor(n * seconds);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < count; i++) {
      const t0 = Math.floor(Math.random() * len);
      const near = Math.random() ** 2.2;                  // most drops are far
      const amp = 0.02 + 0.24 * near ** 3;
      const pan = Math.random() * 2 - 1, gl = Math.sqrt(0.5 * (1 - pan)), gr = Math.sqrt(0.5 * (1 + pan));
      const kind = Math.random();
      if (kind < 0.07 && near > 0.25) {
        // into water: the bubble's note rises as it closes (Minnaert)
        const f0 = rnd(900, 2600), dec = rnd(0.012, 0.035), m = Math.floor(dec * 5 * sr);
        let ph = 0;
        for (let k = 0; k < m; k++) {
          const t = k / sr;
          ph += 2 * Math.PI * f0 * (1 + 6 * t) / sr;
          const v = amp * 0.7 * Math.exp(-t / dec) * Math.sin(ph) * Math.min(1, k / 12);
          const j = (t0 + k) % len; L[j] += v * gl; R[j] += v * gr;
        }
      }
      // the impact: a click of noise through a resonance, brighter for a hard surface, duller for soil
      const f = kind < 0.5 ? rnd(2200, 6500) : rnd(700, 2600), q = rnd(1.2, 5);
      const w = 2 * Math.PI * f / sr, r = Math.exp(-w / (2 * q));
      const c1 = 2 * r * Math.cos(w), c2 = -r * r;
      const burst = Math.floor(rnd(0.0006, 0.0025) * sr), m = Math.min(Math.floor(sr * 0.03), burst + Math.floor(q * 6 * sr / f) + 8);
      let y1 = 0, y2 = 0;
      const norm = (1 - r) * 2.2;
      for (let k = 0; k < m; k++) {
        const x = k < burst ? (Math.random() * 2 - 1) * (1 - k / burst) : 0;
        const y = c1 * y1 + c2 * y2 + x * norm;
        y2 = y1; y1 = y;
        const v = amp * (y * 3 + (k < burst ? x * 0.25 : 0));
        const j = (t0 + k) % len; L[j] += v * gl; R[j] += v * gr;
      }
    }
    return (this.bufs[key] = buf);
  }

  _rainLayer(out) {
    const nodes = [], sources = [];
    // the wash: countless drops at every distance, a soft broadband hiss with its weight around 2-5 kHz
    const wash = this._loop(this._noiseBuf(9.1, "pink"), 1.0);
    const hp = this._filter("highpass", 380, 0.5), pk = this._filter("peaking", 3200, 0.7, 4), lp = this._filter("lowpass", 10500, 0.5);
    const washG = this._gainNode(0);
    wash.connect(hp).connect(pk).connect(lp).connect(washG).connect(out);
    // ... swelling a little with the gusts
    const g = this._loop(this._gustBuf("gustA"));
    const washM = this._mod(g, washG.gain, 0);
    // the near drops, sparse and dense
    const light = this._loop(this._dropsBuf("dropsL", 9.7, 90)), heavy = this._loop(this._dropsBuf("dropsH", 7.3, 900));
    const lightG = this._gainNode(0), heavyG = this._gainNode(0);
    light.connect(lightG).connect(out); heavy.connect(heavyG).connect(out);
    // a downpour's roar: water hitting everything at once
    const roar = this._loop(this._noiseBuf(8.3, "brown"), 1.6);
    const rb = this._filter("bandpass", 480, 0.5), rl = this._filter("lowpass", 1400, 0.5);
    const roarG = this._gainNode(0);
    roar.connect(rb).connect(rl).connect(roarG).connect(out);
    sources.push(wash, g, light, heavy, roar);
    nodes.push(hp, pk, lp, washG, washM, lightG, heavyG, rb, rl, roarG);
    return {
      sources, nodes,
      update: (c, t) => {
        const lv = c.rainLevel, T = 2;
        washG.gain.setTargetAtTime(0.03 + 0.19 * lv, t, T);
        washM.gain.setTargetAtTime(0.04 * lv * (0.4 + c.gusty), t, T);
        lp.frequency.setTargetAtTime(7000 + 4500 * lv, t, T);
        lightG.gain.setTargetAtTime(0.55 * (1 - 0.55 * lv), t, T);
        heavyG.gain.setTargetAtTime(0.32 * smooth(0.15, 0.8, lv), t, T);
        roarG.gain.setTargetAtTime(0.2 * smooth(0.45, 1, lv), t, T);
      },
    };
  }

  // ---------------------------------------------------------------- snow
  // falling snow is nearly silent: a faint whisper of flakes settling on leaves and snow, and in a heavy fall
  // the soft ticking of pellets
  _snowLayer(out) {
    const nodes = [], sources = [];
    const w = this._loop(this._noiseBuf(5.3, "white"));
    const hp = this._filter("highpass", 3400, 0.5), lp = this._filter("lowpass", 9000, 0.5);
    const sG = this._gainNode(0);
    w.connect(hp).connect(lp).connect(sG).connect(out);
    const g = this._loop(this._gustBuf("gustB"));
    const sM = this._mod(g, sG.gain, 0);
    const ticks = this._loop(this._dropsBuf("dropsL", 9.7, 90), 1.8);
    const tHP = this._filter("highpass", 4500, 0.7), tG = this._gainNode(0);
    ticks.connect(tHP).connect(tG).connect(out);
    sources.push(w, g, ticks); nodes.push(hp, lp, sG, sM, tHP, tG);
    return {
      sources, nodes,
      update: (c, t) => {
        sG.gain.setTargetAtTime(0.006 + 0.03 * c.snowLevel, t, 3);
        sM.gain.setTargetAtTime(0.012 * c.snowLevel, t, 3);
        tG.gain.setTargetAtTime(0.06 * smooth(0.5, 1, c.snowLevel), t, 3);
      },
    };
  }

  // ---------------------------------------------------------------- surf
  // Waves on a beach, as slow envelopes driving filtered noise: each wave's roar builds as it rises and
  // steepens, it breaks with a crash, and its foam washes up the sand and drains back with a fizz. Two sets of
  // waves, a little apart along the beach, never quite in step; under it the sea's constant low rumble.
  _wavesBuf(key) {
    if (this.bufs[key]) return this.bufs[key];
    const ctx = this.ctx, len = Math.floor(CTRL_SR * 131);
    const buf = ctx.createBuffer(2, len, CTRL_SR);         // channel 0: the wave's roar, 1: the foam's fizz
    const roar = buf.getChannelData(0), fizz = buf.getChannelData(1);
    const sr = CTRL_SR;
    let t = rnd(1, 4);
    while (t < 131 - 2) {
      const size = rnd(0.55, 1) * (Math.random() < 0.15 ? 1.25 : 1);
      const build = rnd(1.8, 3.2), wash = rnd(3.5, 6.5);
      const tc = t + build;                                  // the moment it breaks
      for (let i = Math.max(0, Math.floor(t * sr)); i < len && i < (tc + wash + 2) * sr; i++) {
        const x = i / sr;
        let r = 0, f = 0;
        if (x < tc) { const u = (x - t) / build; r = size * 0.55 * u * u * u; }
        else {
          const d = x - tc;
          r = size * (0.55 + 0.45 * Math.exp(-d / 0.18)) * Math.exp(-d / 1.3);           // the crash, then the rush
          f = size * (1 - Math.exp(-d / 0.12)) * Math.exp(-d / (wash * 0.42));           // the foam washing up and back
        }
        roar[i % len] += r; fizz[i % len] += f;
      }
      t = tc + rnd(4.5, 9);
    }
    // the foam bubbles as it drains
    const bub = spline(len, sr, 0.07, new Float32Array(len), 1);
    for (let i = 0; i < len; i++) fizz[i] *= 0.75 + 0.3 * bub[i];
    return (this.bufs[key] = buf);
  }

  _surfLayer(out) {
    const nodes = [], sources = [];
    const brown = this._noiseBuf(8.3, "brown"), pink = this._noiseBuf(9.1, "pink");
    // the sea's constant rumble beyond the breakers
    const bed = this._loop(brown, 0.8);
    const bedLP = this._filter("lowpass", 420, 0.5), bedG = this._gainNode(0.12);
    bed.connect(bedLP).connect(bedG).connect(out);
    sources.push(bed); nodes.push(bedLP, bedG);
    for (const [key, pan, k] of [["wavesA", -0.4, 1], ["wavesB", 0.45, 0.7]]) {
      const env = this._loop(this._wavesBuf(key));
      const split = this.ctx.createChannelSplitter(2);
      env.connect(split);
      const p = this._pan(pan);
      p.connect(out);
      // the roar: low and full, opening up as the wave breaks
      const r = this._loop(brown, rnd(1.1, 1.4));
      const rLP = this._filter("lowpass", 300, 0.6), rG = this._gainNode(0);
      r.connect(rLP).connect(rG).connect(p);
      const rA = this._gainNode(0.55 * k), rF = this._gainNode(1500);
      split.connect(rA, 0); rA.connect(rG.gain);
      split.connect(rF, 0); rF.connect(rLP.frequency);
      // the fizz of the foam
      const f = this._loop(pink, rnd(0.95, 1.05));
      const fHP = this._filter("highpass", 1100, 0.5), fLP = this._filter("lowpass", 9000, 0.5), fG = this._gainNode(0);
      f.connect(fHP).connect(fLP).connect(fG).connect(p);
      const fA = this._gainNode(0.32 * k);
      split.connect(fA, 1); fA.connect(fG.gain);
      sources.push(env, r, f); nodes.push(split, p, rLP, rG, rA, rF, fHP, fLP, fG, fA);
    }
    return { sources, nodes };
  }

  // ---------------------------------------------------------------- crickets
  // A summer night's crickets: a few close ones, each chirping at the rate the temperature sets (Dolbear's
  // law), and a soft chorus of distant ones. Rebuilt when the temperature moves enough to change the tempo.
  _crickets(tempC) {
    const ctx = this.ctx, sr = Math.min(ctx.sampleRate, 24000), seconds = 14, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    const F = tempC * 9 / 5 + 32;
    const perMin = clamp(4 * (F - 50) + 40, 40, 200);     // chirps a minute
    const add = (t0, f, amp, pan) => {
      const gl = Math.sqrt(0.5 * (1 - pan)), gr = Math.sqrt(0.5 * (1 + pan));
      // a chirp: three or four pulses of a pure note, each ~12 ms
      const pulses = Math.random() < 0.6 ? 3 : 4;
      for (let p = 0; p < pulses; p++) {
        const s0 = Math.floor((t0 + p * 0.034) * sr), m = Math.floor(0.013 * sr);
        for (let k = 0; k < m; k++) {
          const e = Math.sin(Math.PI * k / m) ** 2;
          const v = amp * e * Math.sin(2 * Math.PI * f * k / sr);
          const j = (s0 + k) % len; L[j] += v * gl; R[j] += v * gr;
        }
      }
    };
    // the close ones
    for (let c = 0; c < 4; c++) {
      const f = rnd(4100, 4900), amp = rnd(0.12, 0.35) * (c === 0 ? 1 : 0.6), pan = rnd(-0.9, 0.9);
      const period = 60 / (perMin * rnd(0.93, 1.07));
      // (it stops now and then, and starts again)
      for (let t = rnd(0, period); t < seconds; t += period * rnd(0.97, 1.03)) {
        if (Math.random() < 0.06) { t += rnd(1, 3); continue; }
        add(t, f, amp, pan);
      }
    }
    // the far chorus: many, faint, out of step, softened by distance
    const far = new Float32Array(len), farR = new Float32Array(len);
    for (let c = 0; c < 26; c++) {
      const f = rnd(3900, 5100), amp = rnd(0.015, 0.05), pan = rnd(-1, 1);
      const gl = Math.sqrt(0.5 * (1 - pan)), gr = Math.sqrt(0.5 * (1 + pan));
      const period = 60 / (perMin * rnd(0.9, 1.1));
      for (let t = rnd(0, period); t < seconds; t += period * rnd(0.95, 1.05)) {
        for (let p = 0; p < 3; p++) {
          const s0 = Math.floor((t + p * 0.034) * sr), m = Math.floor(0.013 * sr);
          for (let k = 0; k < m; k++) {
            const v = amp * Math.sin(Math.PI * k / m) ** 2 * Math.sin(2 * Math.PI * f * k / sr);
            const j = (s0 + k) % len; far[j] += v * gl; farR[j] += v * gr;
          }
        }
      }
    }
    biquad(far, sr, "lp", 4600, 0.5); biquad(farR, sr, "lp", 4600, 0.5);
    for (let i = 0; i < len; i++) { L[i] += far[i]; R[i] += farR[i]; }
    return buf;
  }

  _cricketLayer(out) {
    const g = this._gainNode(1);
    g.connect(out);
    const live = { sources: [], nodes: [g], temp: null };
    live.update = (c) => {
      if (live.temp != null && Math.abs(c.tempC - live.temp) < 1.5) return;
      live.temp = c.tempC;
      const old = live.sources.pop();
      const src = this._loop(this._crickets(c.tempC));
      src.connect(g);
      live.sources.push(src);
      if (old) { try { old.stop(this.ctx.currentTime + 0.05); } catch { /* */ } }
    };
    return live;
  }

  // the echoes of a landscape: dense, decaying, darker as it goes, different in each ear
  _echoes(ctx, seconds) {
    const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        // (a few distinct echoes off hillsides in the first two seconds, then a smooth tail)
        const w = Math.random() * 2 - 1;
        const k = 0.55 + 0.42 * Math.min(1, t / 1.5);         // darker with time
        lp += (w - lp) * (1 - k);
        d[i] = lp * Math.exp(-t / 1.6) * Math.min(1, t / 0.04);
      }
      for (let e = 0; e < 9; e++) {
        const at = Math.floor(rnd(0.15, 2.2) * sr), g = rnd(0.2, 0.6) * Math.exp(-at / sr / 1.4);
        let y = 0;
        for (let k = 0; k < sr * 0.08 && at + k < len; k++) { y += ((Math.random() * 2 - 1) - y) * 0.15; d[at + k] += g * 3 * y * Math.exp(-k / (sr * 0.025)); }
      }
    }
    return buf;
  }

  // ---------------------------------------------------------------- the weather
  // rain and snow rates (mm/h of water), surface wind (m/s), a storm about, the temperature (°C), how dark it
  // is (0 day .. 1 night) and how close the surf is (0 none .. 1 on the beach)
  set({ rain = 0, snow = 0, wind = 0, storm = false, tempC = 15, night = 0, surf = 0 } = {}) {
    this.cond = { rain, snow, wind, storm, tempC, night, surf };
    if (!this.ctx || !this.on) return;
    const rainLevel = rain > 0.05 ? Math.min(1, Math.sqrt(rain / 25)) : 0;    // 1 at a 25 mm/h downpour
    const snowLevel = snow > 0.02 ? Math.min(1, Math.sqrt(snow / 4)) : 0;     // 1 at 4 mm/h of water (heavy snow)
    const c = {
      rainLevel, snowLevel, snowing: snowLevel > 0, tempC,
      windEff: wind + (storm ? 3 : 0), gusty: storm ? 1 : smooth(4, 14, wind) * 0.6,
    };
    const L = this.layers, t = this.ctx.currentTime;
    // snow blankets the landscape: the treble goes, and the world goes quiet
    this.hush.frequency.setTargetAtTime(c.snowing ? 9000 - 6000 * snowLevel : 18000, t, 3);
    L.wind.set(1, c, 2.5);
    L.gale.set(0.05 * smooth(11, 22, c.windEff), c, 3);
    L.rain.set(rainLevel > 0 ? 1 : 0, c, 2);
    L.snow.set(snowLevel > 0 ? 1 : 0, c, 3);
    // waves louder with an onshore swell (wind), a little softened under rain
    L.surf.set(0.7 * surf * (0.75 + 0.4 * smooth(2, 14, wind)) * (1 - 0.3 * rainLevel), c, 3);
    // crickets: warm, dark, dry and not too windy (they fall silent in a cold snap, in rain and in a gale)
    const crk = smooth(0.5, 0.9, night) * smooth(12, 17, tempC) * (1 - smooth(0, 0.08, rainLevel)) * (1 - smooth(5, 9, c.windEff)) * (c.snowing ? 0 : 1);
    L.crickets.set(0.22 * crk, c, 4);
  }

  // ---------------------------------------------------------------- thunder
  // The thunder of a flash, heard by a listener at `ear` (km, the scene's coordinates) facing `heading`
  // (radians, clockwise from north). The flash's main stroke is `delay` seconds from now. Worked out in a
  // worker (it takes a tenth of a second or more), so the animation never waits on it.
  thunder(flash, ear, { heading = 0, delay = 0 } = {}) {
    if (!this.on || !this.ctx) return;
    const tStrike = this.ctx.currentTime + delay;
    // (made at 16 kHz, a third of the work: thunder has little above 6 kHz, and the buffer is resampled as it plays)
    const sampleRate = Math.min(this.ctx.sampleRate, 16000);
    const w = this._worker();
    if (w) {
      const id = ++this.thunderId;
      this.pending.set(id, (th) => { if (th && this.on) this._play(th, tStrike, sampleRate); });
      w.postMessage({ id, flash: slimFlash(flash), ear, heading, sampleRate });
      return;
    }
    setTimeout(() => {
      try { const th = synthThunder(flash, ear, { heading, sampleRate }); if (th) this._play(th, tStrike, sampleRate); } catch (err) { console.warn("Mammatus: thunder", err); }
    }, 0);
  }

  _worker() {
    if (this.tw !== undefined) return this.tw;
    this.thunderId = 0;
    this.pending = new Map();
    try {
      // eslint-disable-next-line no-undef
      const url = typeof __THUNDER_WORKER_URL__ !== "undefined" ? __THUNDER_WORKER_URL__ : new URL("./thunder-worker.js", import.meta.url);
      this.tw = new Worker(url, { type: "module" });
      this.tw.onmessage = (e) => { const cb = this.pending.get(e.data.id); this.pending.delete(e.data.id); cb?.(e.data.th); };
      this.tw.onerror = () => { this.tw.terminate(); this.tw = null; for (const cb of this.pending.values()) cb(null); this.pending.clear(); };
    } catch { this.tw = null; }
    return this.tw;
  }

  _play(th, tStrike, sr) {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(2, th.L.length, sr);
    buf.getChannelData(0).set(th.L);
    buf.getChannelData(1).set(th.R);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const hp = this._filter("highpass", 24, 0.7);
    // (weight in the low end: real thunder's energy is mostly under 100 Hz)
    const body = this._filter("lowshelf", 110, 0.7, 3);
    const dry = this._gainNode(0.85);
    const wet = this._gainNode(0.25 + 0.4 * Math.min(1, th.rMin / 8));
    src.connect(hp).connect(body);
    body.connect(dry).connect(this.master);
    body.connect(wet).connect(this.verbIn);
    const when = Math.max(ctx.currentTime + 0.01, tStrike + th.delay);
    src.start(when);
    src.onended = () => { src.disconnect(); hp.disconnect(); body.disconnect(); dry.disconnect(); wet.disconnect(); };
    return when;
  }
}

// what of a flash the thunder is made from (a plain copy, to send to the worker)
function slimFlash(f) {
  const path = (p) => p && { pts: p.pts, cls: p.cls, w: p.w };
  return { kind: f.kind, energy: f.energy, strokes: f.strokes?.map((s) => ({ t: s.t, i: s.i })), inside: path(f.inside), paths: (f.paths || []).map(path) };
}


// The thunder of a flash as two channels of samples, heard at `ear` facing `heading`: null when it is too far
// to hear. Also how far the nearest of the channel is (km), how long after the stroke it arrives (s), and how
// loud it was made. (Kept apart from the Web Audio plumbing so it can be checked on its own.)
//
// It is worked out from the flash's own channel, the way thunder is made: every few tens of metres of channel
// gives off a shock that reaches the listener when its distance allows. The nearest part arrives first; the
// rest arrives over the following seconds, so the channel's shape is the thunder's shape: a stretch lying
// square to the listener arrives all at once as a clap, a long run straight away rolls on as a rumble. What
// arrives is heard in three bands, each as noise shaped by the energy arriving in it: the deep boom and
// rumble (carried from far), the body (fading with distance), and the crack and tearing (heard only close,
// the air takes the treble first). Close by, the nearest stretch of channel adds its own ripping shocks, and
// each return stroke of the flash adds another clap down the main channel. Sound travels at 3x its real speed
// here: the sky itself runs fast (its clouds drift at 4x), and real delays of half a minute would leave the
// thunder long behind the flash it belongs to.
export function synthThunder(flash, ear, { heading = 0, sampleRate = 48000 } = {}) {
  const sr = sampleRate;
  // the channel in pieces of about 30 m
  const pcs = [];
  const paths = flash.kind === "ic" ? [flash.inside] : flash.paths || [];
  for (const p of paths) {
    if (!p) continue;
    // (the main channel carries the current; branches far less; the hidden channel in the cloud a lot of it)
    const e = p.cls === 0 ? 1 : p.cls === 2 ? 0.8 : flash.kind === "ic" ? 0.7 : 0.28 + 0.5 * (p.w - 0.2);
    for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], b = p.pts[i];
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const L = Math.hypot(dx, dy, dz);
      if (!(L > 0)) continue;
      const m = Math.max(1, Math.round(L / 0.03));
      for (let k = 0; k < m; k++) {
        const u = (k + Math.random()) / m;
        pcs.push({ x: a[0] + dx * u, y: a[1] + dy * u, z: a[2] + dz * u, ux: dx / L, uy: dy / L, uz: dz / L, len: L / m, e, main: p.cls !== 1 || flash.kind === "ic" });
      }
    }
  }
  if (!pcs.length) return null;
  let rMin = Infinity, rMax = 0;
  for (const q of pcs) {
    q.dx = q.x - ear[0]; q.dy = q.y - ear[1]; q.dz = q.z - ear[2];
    q.r = Math.max(0.03, Math.hypot(q.dx, q.dy, q.dz));
    rMin = Math.min(rMin, q.r); rMax = Math.max(rMax, q.r);
  }
  // too far to hear at all (thunder fades out past 20-30 km: the air bends it up and away)
  if (rMin > 31) return null;
  const energy = flash.energy || 1;
  const strokes = flash.strokes?.length ? flash.strokes : [{ t: 0, i: 1 }];
  const s0 = strokes[0].t;
  const lastStroke = Math.min(strokes.length, 5);
  const spread = (rMax - rMin) / (C_KM * SPREAD_LAPSE) + (strokes[lastStroke - 1].t - s0);
  // (the rumble rolls on after the last arrival: the sound has spread out along its way)
  const tail = 1.6 + 0.12 * rMin;
  const dur = Math.min(16, spread + tail + 0.3);
  const len = Math.floor(sr * dur);

  // energy arriving in each band, each ear, on a 1 ms grid
  const CR = 1000, nC = Math.ceil(dur * CR) + 2;
  const bands = [0, 1, 2].map(() => [new Float32Array(nC), new Float32Array(nC)]);
  for (let si = 0; si < lastStroke; si++) {
    const st = strokes[si];
    const late = st.t - s0, gain = si === 0 ? 1 : st.i * 0.75;
    for (const q of pcs) {
      if (si > 0 && !q.main) continue;
      // square to the line of sight it is loudest (the shock is a cylinder round the channel)
      const cosA = (q.ux * q.dx + q.uy * q.dy + q.uz * q.dz) / q.r;
      const dir = 0.25 + 0.75 * (1 - cosA * cosA);
      // (energy falls off a little slower than the square of the distance: the ground and the air's layers
      // keep returning some of it, which is what lets a rumble roll on for many seconds)
      const a = gain * q.e * q.len * 30 * dir * rnd(0.6, 1.4);
      const E = a * a / Math.pow(q.r + 0.25, 1.35);
      const at = late + (q.r - rMin) / (C_KM * SPREAD_LAPSE);
      const az = Math.atan2(q.dx, q.dy) - heading;
      const pan = Math.sin(az) * 0.8;
      const gl = 0.5 * (1 - pan) + 0.15, gr = 0.5 * (1 + pan) + 0.15;
      // how each band carries over the distance, and how far its sound has smeared out on the way
      const w = [1, 0.4 + 0.6 * Math.exp(-q.r / 9), Math.exp(-q.r / 2.6)];
      const smear = [0.05 + 0.025 * q.r, 0.025 + 0.012 * q.r, 0.008 + 0.006 * q.r];
      for (let b = 0; b < 3; b++) {
        if (w[b] < 0.01) continue;
        const i0 = Math.floor(at * CR), n = Math.min(nC - i0, Math.ceil(smear[b] * 4 * CR));
        const tauN = smear[b] * CR, eb = E * w[b] / tauN;
        const [bl, br] = bands[b];
        for (let k = 0; k < n; k++) {
          const v = eb * Math.min(1, (k + 1) / 3) * Math.exp(-k / tauN);
          bl[i0 + k] += v * gl; br[i0 + k] += v * gr;
        }
      }
    }
  }
  // the rumble's long roll after the arrivals end
  for (const [bl, br] of bands.slice(0, 2)) {
    for (const ch of [bl, br]) {
      let acc = 0;
      const k = Math.exp(-1 / (tail * 0.5 * CR));
      for (let i = 0; i < nC; i++) { acc = Math.max(acc * k, 0); acc += ch[i] * 0.01; ch[i] += acc; }
    }
  }
  // rolling: the rumble surges and ebbs as it comes (the ground, the air in layers, the channel's knots)
  const roll = spline(nC, CR, 0.22, new Float32Array(nC), 0.6);
  spline(nC, CR, 0.07, roll, 0.25);

  // each band: noise of its own colour (scaled to the same strength whatever its width), shaped by the energy
  // arriving in it. Thunder's weight is deep: the boom carries most of it, the body less, the crack least.
  const L = new Float32Array(len), R = new Float32Array(len);
  const spec = [[30, 120, 1.0], [120, 450, 0.55], [700, 6000, 0.38]];
  let envPk = 1e-12;
  for (const [bl, br] of bands) for (let i = 0; i < nC; i++) envPk = Math.max(envPk, bl[i], br[i]);
  for (let b = 0; b < 3; b++) {
    const [lo, hi, g] = spec[b];
    for (let ch = 0; ch < 2; ch++) {
      const n = whiteArr(len);
      biquad(biquad(biquad(n, sr, "hp", lo, 0.7), sr, "lp", hi, 0.7), sr, "lp", hi * 1.3, 0.6);
      let ss = 0;
      for (let i = 0; i < len; i++) ss += n[i] * n[i];
      const norm = g / Math.sqrt(ss / len + 1e-12) / Math.sqrt(envPk);
      const env = bands[b][ch];
      const out = ch ? R : L;
      // speakers that can't make the lowest notes still hear the boom: the low band is rounded a little,
      // which gives it overtones an octave or two up
      const shape = b === 0;
      for (let i = 0; i < len; i++) {
        const x = i * CR / sr, k = Math.floor(x), u = x - k;
        const e = env[k] * (1 - u) + env[k + 1] * u;
        const rl = b < 2 ? clamp(1 + roll[k], 0.15, 2) : 1;
        let v = n[i] * norm * Math.sqrt(Math.max(0, e)) * rl;
        if (shape) v = Math.tanh(v * 1.4) / 1.4 * 1.15;
        out[i] += v;
      }
    }
  }

  // close by: the nearest stretch of the channel tears the air (a fast run of sharp shocks), then the boom
  if (rMin < 6) {
    const near = pcs.filter((q) => q.r < rMin + 0.9);
    const ck = (1 - rMin / 6) ** 1.2;
    const crk = new Float32Array(len), crkR = new Float32Array(len);
    for (const q of near) {
      const at = (q.r - rMin) / (C_KM * SPREAD_LAPSE) + rnd(-0.003, 0.003);
      const i0 = Math.floor(at * sr);
      const tau = Math.floor((0.0009 + 0.0007 * q.r) * sr * rnd(0.6, 1.4)) + 2;
      if (i0 < 0 || i0 + tau >= len) continue;
      const az = Math.atan2(q.dx, q.dy) - heading, pan = Math.sin(az) * 0.8;
      const a = q.e * q.len * 30 / (q.r + 0.1) * rnd(0.4, 1.6);
      for (let k = 0; k < tau; k++) {
        const v = a * (1 - 2 * k / tau);                 // the N-wave
        crk[i0 + k] += v * (1 - pan) * 0.5; crkR[i0 + k] += v * (1 + pan) * 0.5;
      }
    }
    biquad(crk, sr, "hp", 600, 0.7); biquad(crkR, sr, "hp", 600, 0.7);
    let cp = 1e-9;
    for (let i = 0; i < len; i++) cp = Math.max(cp, Math.abs(crk[i]), Math.abs(crkR[i]));
    const kc = 0.8 * ck / cp;
    for (let i = 0; i < len; i++) { L[i] += crk[i] * kc; R[i] += crkR[i] * kc; }
    // the boom: the whole near channel's pressure arriving as one deep shove
    const bl = Math.floor(0.45 * sr), f = rnd(38, 55);
    for (let k = 0; k < bl; k++) {
      const t = k / sr, v = 0.75 * ck * Math.sin(2 * Math.PI * f * t * (1 - 0.6 * t)) * (1 - Math.exp(-t / 0.006)) * Math.exp(-t / 0.13);
      L[k] += v; R[k] += v;
    }
  }
  // a breath of fade at the very end
  const fo = Math.min(len >> 2, Math.floor(0.4 * sr));
  for (let i = 0; i < fo; i++) { const k = i / fo; L[len - 1 - i] *= k; R[len - 1 - i] *= k; }

  // loudness: by distance and strength
  let peak = 1e-9, bad = 0;
  for (let i = 0; i < len; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (!(a < 1e9 && b < 1e9)) bad++; peak = Math.max(peak, a, b); }
  if (bad) return null;
  const fade = rMin > 20 ? Math.max(0, (31 - rMin) / 11) : 1;
  const loud = Math.min(1, 1.3 * Math.sqrt(energy) / (1 + rMin / 4)) * (flash.kind === "ic" ? 0.75 : 1) * fade;
  if (!(loud > 0.003)) return null;
  // scaled so the body of the sound (not its single highest peak) sets the loudness, the few peaks above it
  // rounded off softly, as a close strike's are in the ear
  const mags = new Float32Array(Math.ceil(len / 7));
  for (let i = 0, j = 0; i < len; i += 7, j++) mags[j] = Math.max(Math.abs(L[i]), Math.abs(R[i]));
  mags.sort();
  const body = Math.max(mags[Math.floor(mags.length * 0.997)], peak * 0.25);
  const k = 0.8 * loud / body;
  for (let i = 0; i < len; i++) { L[i] = loud * Math.tanh(L[i] * k / loud); R[i] = loud * Math.tanh(R[i] * k / loud); }
  return { L, R, rMin, rMax, delay: rMin / (C_KM * TIME_LAPSE), loud };
}
