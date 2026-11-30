// Weather sounds for the Sky view, synthesized (no audio files): rain, wind and thunder.
//
// Thunder is worked out from each flash's own channel, the way thunder is made: every few tens of metres of
// the channel gives off a shock (an N-wave, a few milliseconds long, longer for a stronger channel and
// stretched further the farther it travels), which reaches the listener when its distance allows. The part of
// the channel nearest arrives first, as the crack; the rest arrives over the following seconds, as the rumble;
// a stretch of channel lying square to the listener arrives all at once, as a clap. Air takes the treble out
// of distant thunder, the landscape returns its echoes, and each return stroke of a flash adds its own
// clap down the main channel. Sound travels at 3x its real speed here: the sky itself runs fast (its clouds
// drift at 4x), and real delays of half a minute would leave the thunder long behind the flash it belongs to.

const C_KM = 0.343;          // km/s
const TIME_LAPSE = 3;        // how much faster than sound the thunder is brought to the listener
const SPREAD_LAPSE = 2;      // ... and how much its rumble is gathered in (the rumble keeps more of its length)
const rnd = (a, b) => a + Math.random() * (b - a);

export class Ambience {
  constructor() {
    this.ctx = null;
    this.on = false;
    this.rate = 0;
    this.windSpeed = 0;
  }

  async start() {
    if (this.on) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("Sound isn't available in this browser");
    if (!this.ctx) this._build(new AC({ latencyHint: "playback" }));
    await this.ctx.resume();
    this.on = true;
    this.master.gain.setTargetAtTime(0.9, this.ctx.currentTime, 0.6);
  }

  stop() {
    if (!this.on || !this.ctx) return;
    this.on = false;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    setTimeout(() => { if (!this.on) this.ctx?.suspend(); }, 1200);
  }

  // ---------------------------------------------------------------- building blocks
  _noise(ctx, seconds, kind = "white", channels = 1) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(channels, len, ctx.sampleRate);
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
        } else d[i] = w;
      }
      // (the loop's ends faded into each other, so it never clicks)
      const fade = Math.min(len >> 3, Math.floor(ctx.sampleRate * 0.05));
      for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * k + d[len - fade + i] * (1 - k); }
    }
    return buf;
  }

  // Seconds of rain drops: thousands of impacts, each a tick and a short ring (on leaves, roofs, puddles), most
  // faint and a few close and clear; `n` drops a second.
  _drops(ctx, seconds, n) {
    const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const count = Math.floor(n * seconds);
      for (let i = 0; i < count; i++) {
        const t0 = Math.floor(Math.random() * len);
        const near = Math.random();
        const amp = 0.04 + 0.5 * near ** 6;
        const f = 900 * Math.exp(Math.random() * 2.1);          // 0.9 - 7 kHz
        const dec = rnd(0.0012, 0.006) * (0.6 + near);
        const ph = Math.random() * 6.283;
        const m = Math.min(Math.floor(dec * 6 * sr), 900);
        for (let k = 0; k < m; k++) {
          const t = k / sr;
          d[(t0 + k) % len] += amp * Math.exp(-t / dec) * (Math.sin(6.2832 * f * t + ph) + (k < 3 ? 0.8 : 0));
        }
        // (now and then the deeper plop of a drop into water)
        if (near > 0.93) {
          const f2 = rnd(280, 700), d2 = rnd(0.012, 0.03), m2 = Math.floor(d2 * 5 * sr);
          for (let k = 0; k < m2; k++) { const t = k / sr; d[(t0 + k) % len] += amp * 0.5 * Math.exp(-t / d2) * Math.sin(6.2832 * f2 * t * (1 + 2.5 * t)); }
        }
      }
    }
    return buf;
  }

  // a slow random signal (-1..1), for gusts: smooth bumps a few seconds apart
  _gusts(ctx, seconds) {
    const sr = 3000, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const knots = Math.ceil(seconds / 2.2) + 1, v = [];
    for (let i = 0; i < knots; i++) v.push(Math.random() ** 1.6 * 2 - 1);
    v[knots - 1] = v[0];
    for (let i = 0; i < len; i++) {
      const x = i / len * (knots - 1), k = Math.floor(x), u = x - k, s = u * u * (3 - 2 * u);
      d[i] = v[k] * (1 - s) + v[Math.min(knots - 1, k + 1)] * s;
    }
    return buf;
  }

  _loop(buf, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(0, Math.random() * buf.duration);
    return s;
  }

  _build(ctx) {
    this.ctx = ctx;
    // master: everything through a gentle limiter, so a close strike over heavy rain never clips
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.35;
    this.master.connect(comp).connect(ctx.destination);
    // the landscape's echoes (thunder only): a long, dark, decaying tail
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._echoes(ctx, 5.5);
    this.verbIn = ctx.createGain(); this.verbIn.gain.value = 1;
    this.verbIn.connect(this.verb).connect(this.master);

    // rain: a wash of fine drops too many to tell apart, the drops themselves (sparse and dense), and under a
    // downpour a low roar
    const pink = this._noise(ctx, 7, "pink", 2), brown = this._noise(ctx, 6, "brown");
    const wash = this._loop(pink);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 500; hp.Q.value = 0.5;
    const pk = ctx.createBiquadFilter(); pk.type = "peaking"; pk.frequency.value = 3800; pk.Q.value = 0.6; pk.gain.value = 5;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 11000;
    this.washG = ctx.createGain(); this.washG.gain.value = 0;
    wash.connect(hp).connect(pk).connect(lp).connect(this.washG).connect(this.master);
    this.dropsLight = ctx.createGain(); this.dropsLight.gain.value = 0;
    this.dropsHeavy = ctx.createGain(); this.dropsHeavy.gain.value = 0;
    this._loop(this._drops(ctx, 9.3, 140)).connect(this.dropsLight).connect(this.master);
    this._loop(this._drops(ctx, 7.1, 1300)).connect(this.dropsHeavy).connect(this.master);
    const roar = this._loop(brown, 1.7);
    const rb = ctx.createBiquadFilter(); rb.type = "bandpass"; rb.frequency.value = 520; rb.Q.value = 0.45;
    this.roarG = ctx.createGain(); this.roarG.gain.value = 0;
    roar.connect(rb).connect(this.roarG).connect(this.master);
    // the rain comes and goes a little with the gusts
    const gust = this._loop(this._gusts(ctx, 61));
    this.rainSwell = ctx.createGain(); this.rainSwell.gain.value = 0;
    gust.connect(this.rainSwell);
    this.rainSwell.connect(this.washG.gain);

    // wind: brown noise through a lowpass that opens with each gust, and a hollow whistle in strong wind
    const ws = this._loop(this._noise(ctx, 8, "brown", 2));
    this.windLP = ctx.createBiquadFilter(); this.windLP.type = "lowpass"; this.windLP.frequency.value = 380; this.windLP.Q.value = 0.8;
    this.wind = ctx.createGain(); this.wind.gain.value = 0;
    ws.connect(this.windLP).connect(this.wind).connect(this.master);
    const g2 = this._loop(this._gusts(ctx, 47));
    this.gustF = ctx.createGain(); this.gustF.gain.value = 220;
    this.gustA = ctx.createGain(); this.gustA.gain.value = 0;
    g2.connect(this.gustF).connect(this.windLP.frequency);
    g2.connect(this.gustA).connect(this.wind.gain);
    const wh = this._loop(this._noise(ctx, 5, "white", 1));
    this.whistleBP = ctx.createBiquadFilter(); this.whistleBP.type = "bandpass"; this.whistleBP.frequency.value = 900; this.whistleBP.Q.value = 9;
    this.whistle = ctx.createGain(); this.whistle.gain.value = 0;
    wh.connect(this.whistleBP).connect(this.whistle).connect(this.master);
    const g3 = this._loop(this._gusts(ctx, 37));
    const wf = ctx.createGain(); wf.gain.value = 380;
    g3.connect(wf).connect(this.whistleBP.frequency);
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
        // (a few distinct echoes off hillsides in the first second and a half, then a smooth tail)
        const w = Math.random() * 2 - 1;
        const k = 0.35 + 0.6 * Math.min(1, t / 1.5);         // darker with time
        lp += (w - lp) * (1 - k);
        d[i] = lp * Math.exp(-t / 1.4) * Math.min(1, t / 0.03);
      }
      for (let e = 0; e < 7; e++) {
        const at = Math.floor(rnd(0.12, 1.6) * sr), g = rnd(0.25, 0.7) * Math.exp(-at / sr / 1.2);
        for (let k = 0; k < sr * 0.02 && at + k < len; k++) d[at + k] += g * (Math.random() * 2 - 1) * Math.exp(-k / (sr * 0.006));
      }
    }
    return buf;
  }

  // rain rate (mm/h), surface wind (m/s), is it snowing, is there a storm about
  set({ rain = 0, wind = 0, snow = false, storm = false } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rate = rain; this.windSpeed = wind;
    const r = snow ? 0 : Math.max(rain, 0);
    const level = Math.min(1, Math.sqrt(r / 25));                 // 0 .. 1 at a 25 mm/h downpour
    this.washG.gain.setTargetAtTime(snow ? Math.min(0.03, rain * 0.01) : 0.04 + 0.42 * level * (r > 0.05 ? 1 : 0), t, 1.5);
    this.rainSwell.gain.setTargetAtTime(r > 0.05 ? 0.12 * level : 0, t, 1.5);
    this.dropsLight.gain.setTargetAtTime(r > 0.05 ? 0.5 * (1 - level * 0.6) : 0, t, 1.5);
    this.dropsHeavy.gain.setTargetAtTime(r > 0.05 ? 0.42 * level : 0, t, 1.5);
    this.roarG.gain.setTargetAtTime(r > 0.05 ? 0.28 * Math.max(0, level - 0.3) : 0, t, 2);
    // wind, gustier in a storm's outflow
    const w = Math.max(wind - 1.5, 0) + (storm ? 4 : 0);
    const base = Math.min(0.42, 0.025 + w * 0.02);
    this.wind.gain.setTargetAtTime(base, t, 2.0);
    this.gustA.gain.setTargetAtTime(base * (storm ? 0.75 : 0.45), t, 2.0);
    this.gustF.gain.setTargetAtTime(160 + w * 30, t, 2.0);
    this.windLP.frequency.setTargetAtTime(260 + w * 28, t, 2.0);
    this.whistle.gain.setTargetAtTime(w > 9 ? Math.min(0.05, (w - 9) * 0.006) : 0, t, 3.0);
  }

  // ---------------------------------------------------------------- thunder
  // The thunder of a flash, heard by a listener at `ear` (km, the scene's coordinates) facing `heading`
  // (radians, clockwise from north). The flash's main stroke is `delay` seconds from now.
  thunder(flash, ear, { heading = 0, delay = 0 } = {}) {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    // (worked out a moment later, so the frame that drew the flash isn't held up by it)
    setTimeout(() => {
      try { this._thunder(flash, ear, heading, t0 + delay); } catch (err) { console.warn("Mammatus: thunder", err); }
    }, 0);
  }

  _thunder(flash, ear, heading, tStrike) {
    const ctx = this.ctx;
    // (made at 24 kHz, half the work: thunder has little above 10 kHz, and the buffer is resampled as it plays)
    const sr = Math.min(ctx.sampleRate, 24000);
    const th = synthThunder(flash, ear, { heading, sampleRate: sr });
    if (!th) return;
    const buf = ctx.createBuffer(2, th.L.length, sr);
    buf.getChannelData(0).set(th.L);
    buf.getChannelData(1).set(th.R);
    // the air's treble loss for this distance, and nothing below what speakers can make anything of
    const src = ctx.createBufferSource(); src.buffer = buf;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 220 + 9000 * Math.exp(-th.rMin / 1.3); lp.Q.value = 0.5;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 22;
    // (a little weight in the low end: real thunder's energy is mostly under 100 Hz)
    const body = ctx.createBiquadFilter(); body.type = "lowshelf"; body.frequency.value = 120; body.gain.value = 5;
    const dry = ctx.createGain(); dry.gain.value = 1;
    const wet = ctx.createGain(); wet.gain.value = 0.3 + 0.35 * Math.min(1, th.rMin / 8);
    src.connect(hp).connect(body).connect(lp);
    lp.connect(dry).connect(this.master);
    lp.connect(wet).connect(this.verbIn);
    const when = Math.max(ctx.currentTime + 0.01, tStrike + th.delay);
    src.start(when);
    src.onended = () => { src.disconnect(); lp.disconnect(); dry.disconnect(); wet.disconnect(); };
  }
}


// The thunder of a flash as two channels of samples, heard at `ear` facing `heading`: null when it is too far
// to hear. Also how far the nearest of the channel is (km), how long after the stroke it arrives (s), and how
// loud it was made. (Kept apart from the Web Audio plumbing so it can be checked on its own.)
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
  // too far to hear at all (thunder fades out past 20-25 km: the air bends it up and away)
  if (rMin > 26) return null;
  const spread = (rMax - rMin) / (C_KM * SPREAD_LAPSE);
  const dur = Math.min(14, spread + 0.4);
  const len = Math.floor(sr * dur);
  const L = new Float32Array(len), R = new Float32Array(len);
  const energy = flash.energy || 1;
  // the strokes after the first add their own clap, down the main channel only
  const strokes = flash.strokes?.length ? flash.strokes : [{ t: 0, i: 1 }];
  const s0 = strokes[0].t;
  for (const st of strokes.slice(0, 5)) {
    const late = st.t - s0, gain = st === strokes[0] ? 1 : st.i * 0.75;
    for (const q of pcs) {
      if (st !== strokes[0] && !q.main) continue;
      // square to the line of sight it is loudest (the shock is a cylinder round the channel)
      const cosA = (q.ux * q.dx + q.uy * q.dy + q.uz * q.dz) / q.r;
      const dir = 0.2 + 0.8 * (1 - cosA * cosA);
      const amp = gain * q.e * q.len * 30 * dir / (q.r + 0.15) * rnd(0.6, 1.4);
      // the N-wave: a few ms at the channel, stretched by the way (the air's own nonlinearity), its fronts
      // rounded off the farther it went (the treble the air takes)
      const tau = (q.main ? 0.0034 : 0.0016) * Math.sqrt(energy) * rnd(0.7, 1.35) * (1 + 0.55 * Math.log1p(q.r / 0.25));
      const rise = 0.00006 + 0.0007 * q.r;
      const at = late + (q.r - rMin) / (C_KM * SPREAD_LAPSE) + rnd(-0.004, 0.004);
      const i0 = Math.floor(at * sr);
      const n = Math.floor((tau + rise) * sr);
      if (i0 < 0 || i0 + n >= len) continue;
      // which way it comes from: panned between the ears
      const az = Math.atan2(q.dx, q.dy) - heading;
      const pan = Math.sin(az) * 0.85;
      const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
      const riseN = Math.max(1, rise * sr), tauN = tau * sr;
      for (let k = 0; k < n; k++) {
        // from +1 down to -1 over tau, its edges eased in and out
        const v = 1 - 2 * Math.min(k, tauN) / tauN;
        const edge = Math.min(1, k / riseN) * Math.min(1, (n - k) / riseN);
        const sm = amp * v * edge;
        L[i0 + k] += sm * gl; R[i0 + k] += sm * gr;
      }
    }
  }
  // loudness: by distance and strength, whatever the sum came to
  let peak = 1e-9;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const loud = Math.min(1, 1.5 * Math.sqrt(energy) / (1 + rMin / 1.6)) * (flash.kind === "ic" ? 0.7 : 1) * (rMin > 18 ? Math.max(0, (26 - rMin) / 8) : 1);
  const k = loud / peak;
  for (let i = 0; i < len; i++) { L[i] *= k; R[i] *= k; }
  return { L, R, rMin, rMax, delay: rMin / (C_KM * TIME_LAPSE), loud };
}
