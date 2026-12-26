// The space station and the bright satellites: where they are at a moment, when one passes over a place, and whether it
// could really be seen. The orbits come from the published elements (CelesTrak, by way of the server) through SGP4, the
// standard way to carry them forward; only the near-Earth part of it, which is all that low satellites need.
// Everything here is checked against the published test vectors (tests/test_frontend.py).

const TWO_PI = 2 * Math.PI, D = Math.PI / 180;
const RE = 6378.135, XKE = 0.0743669161331734132, J2 = 0.001082616, J3 = -0.00000253881, J4 = -0.00000165597;      // (WGS-72, what the elements are made with)
const J3OJ2 = J3 / J2, VKM = RE * XKE / 60;

// el: { t (epoch, s since 1970), n (revolutions a day), e, i, node, peri, m (degrees), b (drag term, 1/earth radii) }
export class Orbit {
  constructor(el) {
    const s = this;
    s.epoch = el.t;
    s.bstar = el.b || 0;
    s.ecco = el.e; s.argpo = el.peri * D; s.inclo = el.i * D; s.mo = el.m * D; s.nodeo = el.node * D;
    const no = el.n * TWO_PI / 1440;
    if (!(s.ecco >= 0 && s.ecco < 1) || !(no > 0)) { s.bad = true; return; }
    const ss = 78 / RE + 1, qz = ((120 - 78) / RE) ** 4;
    const ecc2 = s.ecco * s.ecco, om2 = 1 - ecc2, rteo = Math.sqrt(om2), cosi = Math.cos(s.inclo), cosi2 = cosi * cosi;
    const ak = (XKE / no) ** (2 / 3), d1 = 0.75 * J2 * (3 * cosi2 - 1) / (rteo * om2);
    let del = d1 / (ak * ak);
    const adel = ak * (1 - del * del - del * (1 / 3 + 134 * del * del / 81));
    del = d1 / (adel * adel);
    s.no = no / (1 + del);
    const ao = (XKE / s.no) ** (2 / 3), sini = Math.sin(s.inclo), po = ao * om2, con42 = 1 - 5 * cosi2;
    s.con41 = -con42 - cosi2 - cosi2;
    const posq = po * po, rp = ao * (1 - s.ecco);
    if (TWO_PI / s.no >= 225 || rp < 1) { s.bad = true; return; }         // (far out, or already down)
    s.simple = rp < 220 / RE + 1;
    let sfour = ss, qzms24 = qz;
    const perige = (rp - 1) * RE;
    if (perige < 156) { sfour = perige - 78; if (perige < 98) sfour = 20; qzms24 = ((120 - sfour) / RE) ** 4; sfour = sfour / RE + 1; }
    const pinvsq = 1 / posq, tsi = 1 / (ao - sfour);
    s.eta = ao * s.ecco * tsi;
    const etasq = s.eta * s.eta, eeta = s.ecco * s.eta, psisq = Math.abs(1 - etasq), coef = qzms24 * tsi ** 4, coef1 = coef / psisq ** 3.5;
    const cc2 = coef1 * s.no * (ao * (1 + 1.5 * etasq + eeta * (4 + etasq)) + 0.375 * J2 * tsi / psisq * s.con41 * (8 + 3 * etasq * (8 + etasq)));
    s.cc1 = s.bstar * cc2;
    let cc3 = 0;
    if (s.ecco > 1e-4) cc3 = -2 * coef * tsi * J3OJ2 * s.no * sini / s.ecco;
    s.x1mth2 = 1 - cosi2;
    s.cc4 = 2 * s.no * coef1 * ao * om2 * (s.eta * (2 + 0.5 * etasq) + s.ecco * (0.5 + 2 * etasq) - J2 * tsi / (ao * psisq) * (-3 * s.con41 * (1 - 2 * eeta + etasq * (1.5 - 0.5 * eeta)) + 0.75 * s.x1mth2 * (2 * etasq - eeta * (1 + etasq)) * Math.cos(2 * s.argpo)));
    s.cc5 = 2 * coef1 * ao * om2 * (1 + 2.75 * (etasq + eeta) + eeta * etasq);
    const cosi4 = cosi2 * cosi2, t1 = 1.5 * J2 * pinvsq * s.no, t2 = 0.5 * t1 * J2 * pinvsq, t3 = -0.46875 * J4 * pinvsq * pinvsq * s.no;
    s.mdot = s.no + 0.5 * t1 * rteo * s.con41 + 0.0625 * t2 * rteo * (13 - 78 * cosi2 + 137 * cosi4);
    s.argpdot = -0.5 * t1 * con42 + 0.0625 * t2 * (7 - 114 * cosi2 + 395 * cosi4) + t3 * (3 - 36 * cosi2 + 49 * cosi4);
    const xhdot1 = -t1 * cosi;
    s.nodedot = xhdot1 + (0.5 * t2 * (4 - 19 * cosi2) + 2 * t3 * (3 - 7 * cosi2)) * cosi;
    s.omgcof = s.bstar * cc3 * Math.cos(s.argpo);
    s.xmcof = s.ecco > 1e-4 ? -(2 / 3) * coef * s.bstar / eeta : 0;
    s.nodecf = 3.5 * om2 * xhdot1 * s.cc1;
    s.t2cof = 1.5 * s.cc1;
    s.xlcof = -0.25 * J3OJ2 * sini * (3 + 5 * cosi) / (Math.abs(cosi + 1) > 1.5e-12 ? 1 + cosi : 1.5e-12);
    s.aycof = -0.5 * J3OJ2 * sini;
    s.delmo = (1 + s.eta * Math.cos(s.mo)) ** 3;
    s.sinmao = Math.sin(s.mo);
    s.x7thm1 = 7 * cosi2 - 1;
    s.cosi = cosi; s.sini = sini;
    if (!s.simple) {
      const c = s.cc1 * s.cc1;
      s.d2 = 4 * ao * tsi * c;
      const t = s.d2 * tsi * s.cc1 / 3;
      s.d3 = (17 * ao + sfour) * t;
      s.d4 = 0.5 * t * ao * tsi * (221 * ao + 31 * sfour) * s.cc1;
      s.t3cof = s.d2 + 2 * c;
      s.t4cof = 0.25 * (3 * s.d3 + s.cc1 * (12 * s.d2 + 10 * c));
      s.t5cof = 0.2 * (3 * s.d4 + 12 * s.cc1 * s.d3 + 6 * s.d2 * s.d2 + 15 * c * (2 * s.d2 + c));
    }
  }

  // where it is at a moment (s since 1970): km in the true-equator frame of date, or null once it can't be said
  at(time, velocity = false) {
    const s = this;
    if (s.bad) return null;
    const t = (time - s.epoch) / 60, t2 = t * t;
    const xmdf = s.mo + s.mdot * t, argpdf = s.argpo + s.argpdot * t, nodedf = s.nodeo + s.nodedot * t;
    let argpm = argpdf, mm = xmdf, tempa = 1 - s.cc1 * t, tempe = s.bstar * s.cc4 * t, templ = s.t2cof * t2;
    let nodem = nodedf + s.nodecf * t2;
    if (!s.simple) {
      const delomg = s.omgcof * t, delm = s.xmcof * ((1 + s.eta * Math.cos(xmdf)) ** 3 - s.delmo), temp = delomg + delm, t3 = t2 * t, t4 = t3 * t;
      mm = xmdf + temp; argpm = argpdf - temp;
      tempa = tempa - s.d2 * t2 - s.d3 * t3 - s.d4 * t4;
      tempe += s.bstar * s.cc5 * (Math.sin(mm) - s.sinmao);
      templ += s.t3cof * t3 + t4 * (s.t4cof + t * s.t5cof);
    }
    const am = (XKE / s.no) ** (2 / 3) * tempa * tempa, nm = XKE / am ** 1.5;
    let em = s.ecco - tempe;
    if (em >= 1 || em < -0.001) return null;
    em = Math.max(em, 1e-6);
    mm += s.no * templ;
    let xlm = mm + argpm + nodem;
    nodem %= TWO_PI; argpm %= TWO_PI; xlm %= TWO_PI;
    mm = (xlm - argpm - nodem) % TWO_PI;
    // long-period terms, then Kepler
    const axnl = em * Math.cos(argpm), inv = 1 / (am * (1 - em * em)), aynl = em * Math.sin(argpm) + inv * s.aycof;
    const xl = mm + argpm + nodem + inv * s.xlcof * axnl, u = (xl - nodem) % TWO_PI;
    let eo1 = u, d = 9999, sineo1 = 0, coseo1 = 0;
    for (let k = 0; k < 10 && Math.abs(d) >= 1e-12; k++) {
      sineo1 = Math.sin(eo1); coseo1 = Math.cos(eo1);
      d = (u - aynl * coseo1 + axnl * sineo1 - eo1) / (1 - coseo1 * axnl - sineo1 * aynl);
      eo1 += Math.max(-0.95, Math.min(0.95, d));
    }
    const ecose = axnl * coseo1 + aynl * sineo1, esine = axnl * sineo1 - aynl * coseo1, el2 = axnl * axnl + aynl * aynl, pl = am * (1 - el2);
    if (pl < 0) return null;
    const rl = am * (1 - ecose), betal = Math.sqrt(1 - el2), q = esine / (1 + betal);
    const sinu = am / rl * (sineo1 - aynl - axnl * q), cosu = am / rl * (coseo1 - axnl + aynl * q);
    let su = Math.atan2(sinu, cosu);
    const sin2u = 2 * cosu * sinu, cos2u = 1 - 2 * sinu * sinu, w1 = 0.5 * J2 / pl, w2 = w1 / pl;
    const mrt = rl * (1 - 1.5 * w2 * betal * s.con41) + 0.5 * w1 * s.x1mth2 * cos2u;
    su -= 0.25 * w2 * s.x7thm1 * sin2u;
    const xnode = nodem + 1.5 * w2 * s.cosi * sin2u, xinc = s.inclo + 1.5 * w2 * s.cosi * s.sini * cos2u;
    if (mrt < 1) return null;                         // (it has come down)
    const ss = Math.sin(su), cs = Math.cos(su), sn = Math.sin(xnode), cn = Math.cos(xnode), si = Math.sin(xinc), ci = Math.cos(xinc);
    const mx = -sn * ci, my = cn * ci, ux = mx * ss + cn * cs, uy = my * ss + sn * cs, uz = si * ss;
    const r = [mrt * ux * RE, mrt * uy * RE, mrt * uz * RE];
    if (!velocity) return r;
    const rdotl = Math.sqrt(am) * esine / rl, rvdotl = Math.sqrt(pl) / rl;
    const mvt = rdotl - nm * w1 * s.x1mth2 * sin2u / XKE, rvdot = rvdotl + nm * w1 * (s.x1mth2 * cos2u + 1.5 * s.con41) / XKE;
    const vx = mx * cs - cn * ss, vy = my * cs - sn * ss, vz = si * cs;
    return { r, v: [(mvt * ux + rvdot * vx) * VKM, (mvt * uy + rvdot * vy) * VKM, (mvt * uz + rvdot * vz) * VKM] };
  }
}

// ------------------------------------------------------------------ seen from a place
const days = (t) => t / 86400 + 2440587.5 - 2451545;
const gmst = (t) => ((280.46061837 + 360.98564736629 * days(t)) % 360) * D;
// the direction of the sun, in the same frame
export function sunVec(t) {
  const d = days(t), g = (357.528 + 0.9856003 * d) * D, l = (280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, e = 23.439 * D;
  return [Math.cos(l), Math.cos(e) * Math.sin(l), Math.sin(e) * Math.sin(l)];
}
// a place on the ground, ready to look from
export class Site {
  constructor(lat, lon, elev = 0) {
    this.lat = lat; this.lon = lon;
    const f = 1 / 298.257, a = 6378.137, p = lat * D, c = 1 / Math.sqrt(1 - (2 * f - f * f) * Math.sin(p) ** 2);
    this.rxy = (a * c + elev) * Math.cos(p); this.z = (a * c * (1 - f) ** 2 + elev) * Math.sin(p);
    this.sp = Math.sin(p); this.cp = Math.cos(p);
  }
  // azimuth, height (degrees) and distance (km) of a point of that frame; dir: its direction (east, north, up)
  look(r, t) {
    const th = gmst(t) + this.lon * D, st = Math.sin(th), ct = Math.cos(th);
    const x = r[0] - this.rxy * ct, y = r[1] - this.rxy * st, z = r[2] - this.z;
    const e = -st * x + ct * y, n = -this.sp * ct * x - this.sp * st * y + this.cp * z, u = this.cp * ct * x + this.cp * st * y + this.sp * z;
    const km = Math.hypot(e, n, u);
    return { az: (Math.atan2(e, n) / D + 360) % 360, el: Math.asin(u / km) / D, km, dir: [e / km, n / km, u / km] };
  }
}
// how much sunlight reaches it: 1 in the open, 0 in the Earth's shadow, between in the half-light at its edge
export function lit(r, sun) {
  const along = r[0] * sun[0] + r[1] * sun[1] + r[2] * sun[2];
  if (along > 0) return 1;
  const off = Math.sqrt(Math.max(0, r[0] ** 2 + r[1] ** 2 + r[2] ** 2 - along * along)), w = -along * 0.00465;
  return Math.min(1, Math.max(0, (off - (6378 + 12 - w)) / (2 * w + 1)));
}
// its magnitude: m0 is what it has at 1,000 km, half lit; r where it is, q the look() at it
export function brightness(m0, q, sun, site, t) {
  // the angle sun, satellite, observer
  const th = gmst(t) + site.lon * D, st = Math.sin(th), ct = Math.cos(th), [e, n, u] = q.dir;
  const v = [-st * e - site.sp * ct * n + site.cp * ct * u, ct * e - site.sp * st * n + site.cp * st * u, site.cp * n + site.sp * u];
  const b = Math.acos(Math.max(-1, Math.min(1, -(v[0] * sun[0] + v[1] * sun[1] + v[2] * sun[2]))));
  return m0 - 15 + 5 * Math.log10(q.km) - 2.5 * Math.log10(Math.max(1e-6, Math.sin(b) + (Math.PI - b) * Math.cos(b)));
}
// where on Earth it is over
export function under(r, t) {
  const p = Math.hypot(r[0], r[1]);
  return { lat: Math.atan2(r[2], p) / D, lon: ((Math.atan2(r[1], r[0]) - gmst(t)) / D % 360 + 540) % 360 - 180, km: Math.hypot(p, r[2]) - 6371 };
}
// Everything about one at a moment, seen from a place: { az, el, km, dir, sun (how lit), mag }, or null
export function seen(sat, site, t, sun = sunVec(t)) {
  const r = sat.orbit.at(t);
  if (!r) return null;
  const q = site.look(r, t);
  q.r = r;
  q.sun = lit(r, sun);
  q.mag = q.el > -2 ? brightness(sat.m0, q, sun, site, t) : 99;
  return q;
}

// The passes that can be seen from a place between two times: it climbs over `least` degrees somewhere while it is in
// sunlight, under a sky that is dark enough. [{ t0, t1 (while it can be seen), top, tTop, az0, az1, azTop, mag, out (goes
// out in mid-sky, into the shadow) }]
export function passes(sat, site, from, to, { least = 20, sunEl, most = 12 } = {}) {
  const out = [], step = 40, low = 5;
  let was = null;
  for (let t = from; t < to && out.length < most; t += step) {
    const r = sat.orbit.at(t);
    if (!r) return out;
    const el = site.look(r, t).el;
    if (el < low - 3) { was = null; if (el < -35) t += step * 6; continue; }
    if (was || el < low) continue;
    was = t;
    // one is up: go over it closely, from before it rose
    const p = { t0: null, t1: null, top: -9, tTop: t, mag: 99 };
    let q = null, end = t;
    for (let x = t - step - 5; x < t + 1100; x += 5) {
      const s = seen(sat, site, x);
      if (!s) break;
      if (s.el < low) { if (x > t + step) break; continue; }
      end = x;
      if (s.sun < 0.5 || sunEl(x) > -4) { if (p.t0 != null && p.t1 == null) { p.t1 = x; p.out = s.sun < 0.5; } continue; }
      if (p.t0 == null) { p.t0 = x; p.az0 = s.az; p.in = s.el > low + 4; }
      else if (p.t1 != null) continue;
      q = s;
      p.az1 = s.az; p.el1 = s.el;
      if (s.el > p.top) { p.top = s.el; p.tTop = x; p.azTop = s.az; }
      p.mag = Math.min(p.mag, s.mag);
    }
    if (p.t0 != null) { p.t1 ??= end; if (p.top >= least && p.t1 - p.t0 >= 40 && q) out.push(p); }
    t = Math.max(t, end);
  }
  return out;
}
