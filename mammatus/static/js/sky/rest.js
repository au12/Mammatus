// The Sky view left alone, which is how it spends most of its time: the eye is still, and only the wind moves anything.
//
// The clouds are then drawn as finished pictures, one after another, each of a single moment a little ahead of now. A
// picture takes its rays a few frames apart and is whole before anyone sees it. What shows is the two on either side
// of this instant, each carried along the wind to it, the older going over into the newer at an even pace. So nothing
// on the screen waits for rays and nothing shimmers; the light, the shade and the weather can change between one
// picture and the next without a step; and the clouds glide at whatever rate frames are drawn, on a fraction of the
// work. (The same rays go through the same spots of every picture: what little they miss is missed alike each time.)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Rest {
  constructor(clouds) {
    this.c = clouds;
    this.on = false;
    this.a = this.b = null;          // what shows: { pic, mv, at }, at: the moment it is of (s on the drift's clock)
    this.work = null;                // the next one
    this.third = null;               // (with the live view's two pictures: one that shows, one coming, one to put them in)
    this.maps = [];
    this.shown = null;
  }

  // a picture needs this many rays to each cell to be whole
  get rays() { const k = this.c.ratio; return clamp(Math.round(1.5 * k * k), 8, 20); }
  // How long one lasts (s): until what the wind doesn't account for, the clouds' own swelling and slumping at about a metre
  // a second, comes to a pixel. (That is what goes over from one picture into the next.) Less among the clouds, which
  // are close by there.
  every(s) { const px = this.c.pic[0].h / s.cam.fov; return clamp((s.near ?? 1.5) * 1000 / px, 0.8, 2.4); }

  // The eye has come to rest: the live picture is the first of the run.
  begin(s, now) {
    const C = this.c, gl = C.gl, r = C.r, [w, h] = [C.pic[0].w, C.pic[0].h];
    if (this.third && (this.third.w !== w || this.third.h !== h)) this.drop();
    this.third ||= r._target(w, h, [gl.RGBA16F, gl.RGBA16F]);
    C.sum ||= r._target(w, h, [gl.RGBA16F, gl.RGBA16F], "nearest");
    while (this.maps.length < 2) this.maps.push(this._map(Math.max(2, w >> 1), Math.max(2, h >> 1)));
    this.on = true;
    this.a = { pic: C.pic[C.hist], mv: this.maps[0], at: s.weather.at };
    this.b = null;
    this.into = C.pic[1 - C.hist];
    this.coming = { pic: this.third, mv: this.maps[1], at: 0 };
    this.shown = null;
    this.work = null;
    this.done = false;
    this.from = this.till = now;
    this._motion(this.a, s);
  }

  // Something moved: the live view goes on from the picture that shows.
  end() {
    if (!this.on) return;
    const C = this.c, all = [this.a.pic, (this.b || this.coming).pic, this.into], out = this.shown || this.a.pic, rest = all.filter((p) => p !== out);
    C.pic = [out, rest[0]]; C.hist = 0;
    this.third = rest[1];
    this.on = false;
    this.a = this.b = this.work = this.shown = null;
  }

  // (another size: everything is made again)
  drop() {
    const { r } = this.c;
    this.end();
    r._free(this.third); this.third = null;
    for (const m of this.maps) r._free(m);
    this.maps = [];
  }

  _map(w, h) {
    const gl = this.c.gl, t = this.c.r._target(w, h, [gl.RGBA16F]);
    gl.bindTexture(gl.TEXTURE_2D, t.tex[0]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    return t;
  }

  // the first picture is still on its way: worth a frame as soon as there can be one
  get hurry() { return this.on && !this.b; }
  // nothing moves, and the last picture is all there
  get settled() { return this.on && !!this.b?.last && performance.now() >= this.till && !this.work; }

  // Some work on the next picture, shared out evenly over the time there is for it, so that no frame has more to do than
  // another: the weather brought up to date, some of the light, or a small picture's worth of rays.
  step(s, now) {
    const W = this.work, gap = Math.max(8, now - (this.was || now));
    this.was = now;
    const left = W && this.b ? Math.ceil((W.n - W.i + (W.stage === "rays" ? 0 : 5)) / Math.max(1, (this.till - now) / gap)) : 1;
    for (let k = clamp(left, 1, 3); k > 0; k--) this._piece(s, now);
  }

  _piece(s, now) {
    const C = this.c, t = s.weather.at, flash = (s.flashes || []).some((f) => f.i > 0.001);
    let W = this.work, marched = false;
    // (nothing more to draw with everything at a standstill, or in a sky without a cloud)
    if (!W && !(this.b?.last && (!s.going || !s.weather.bands.length))) {
      const first = !this.b, lead = !s.going ? 0 : first ? 1.0 : Math.max(this.b.at + this.every(s) - t, 0.4);
      W = this.work = { at: t + lead, s: s.ahead(lead), i: 0, n: s.going ? this.rays : 24, last: !s.going || !s.weather.bands.length, stage: first && C.lightDrift && C.front ? "rays" : "weather" };
    }
    // (light is asked for once by a new weather, not again by every piece of the work on it)
    const fresh = !!W?.baked && W.stage === "light";
    if (fresh) W.baked = false;
    if (W?.stage === "weather") {
      W.stage = "light";
      if (C.r.weatherFor(W.s, now)) W.baked = true;
    } else if (W?.stage === "light" && !C.lightFor(W.s, now, fresh)) { /* (some more of it next time) */ } else if (W && W.stage !== "whole") {
      if (W.stage === "light") W.stage = "rays";
      W.s.flashes = s.flashes;
      if (!W.i) C.clearSum();
      C.addTo(W.s, W.i);
      marched = true;
      if (++W.i >= W.n) W.stage = "whole";
    }
    // (lightning in a cloud is seen by this very frame's rays)
    if (flash && !marched) C.march(s, C.jitter(0));
    if (W?.stage === "whole" && now >= this.till) this._next(W, s, now);
  }

  // The one that was coming shows; the next begins to come through it.
  _next(W, s, now) {
    const slot = this.b ? this.a : this.coming;
    if (this.b) this.a = this.b;
    this.c.share(slot.pic);
    slot.at = W.at; slot.last = W.last;
    this._motion(slot, W.s);
    this.b = slot;
    this.done = false;
    this.from = now;
    this.till = now + 1000 * clamp(W.at - s.weather.at, 0.35, 5);
    this.work = null;
  }

  _motion(p, s) {
    const C = this.c, gl = C.gl, r = C.r, w = s.weather, q = r._use(C._prog("motion", C.shaders.MOTION_FS)), u = q.uniforms;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, p.mv.fb);
    gl.viewport(0, 0, p.mv.w, p.mv.h);
    r._bind(q, "u_pic", p.pic.tex[0]);
    r._bind(q, "u_ex", p.pic.tex[1]);
    gl.uniformMatrix4fv(u.u_invVP, false, s.cam.invVP);
    gl.uniformMatrix4fv(u.u_vp, false, s.cam.vp);
    gl.uniform3fv(u.u_camPos, s.cam.pos);
    gl.uniform2f(u.u_res, p.mv.w, p.mv.h);
    gl.uniform1f(u.u_zOff, s.zOff || 0);
    C._bands(q, s);
    const vel = new Float32Array(18);
    w.drift.slice(0, 6).forEach((d, i) => { vel[i * 3] = d.sx || 0; vel[i * 3 + 1] = d.sy || 0; });
    gl.uniform3fv(u.u_bVel, vel);
    r._draw(q);
    gl.bindTexture(gl.TEXTURE_2D, p.mv.tex[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  // this instant, from the two on either side of it
  show(s, now) {
    if (this.shown && this.b?.last && now > this.till && this.done) return;
    this.done = !!this.b?.last && now > this.till;
    const C = this.c, gl = C.gl, r = C.r, { a, b, into } = this, t = s.weather.at, p = r._use(C._prog("show", C.shaders.SHOW_FS)), u = p.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    gl.viewport(0, 0, into.w, into.h);
    const n = b || a;
    r._bind(p, "u_a", a.pic.tex[0]); r._bind(p, "u_aEx", a.pic.tex[1]); r._bind(p, "u_aMv", a.mv.tex[0]);
    r._bind(p, "u_b", n.pic.tex[0]); r._bind(p, "u_bEx", n.pic.tex[1]); r._bind(p, "u_bMv", n.mv.tex[0]);
    gl.uniform2f(u.u_res, into.w, into.h);
    gl.uniform2f(u.u_t, t - a.at, t - n.at);
    gl.uniform1f(u.u_mix, b ? clamp((now - this.from) / Math.max(1, this.till - this.from), 0, 1) : 0);
    r._draw(p);
    this.shown = into;
  }
}
