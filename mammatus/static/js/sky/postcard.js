// Sky postcards: a picture of the sky on the screen, on a card, with where and when it was written underneath, a stamp of
// that sky's own cloud and a postmark. It is kept at once (on the server, so the shelf is the same on every device);
// what is written on it is worked out from the sky, never flattery. Methods of SkyView.
import { h, clamp, isMobile, reducedMotion } from "../util.js";
import * as API from "../api.js";
import { icon } from "../ui/icons.js";
import { toast, toastError } from "../ui/toast.js";
import { clock, longDay, dayLabel } from "../time.js";
import { cloudArt, sunArt, moonArt, planetArt, auroraArt, starsArt } from "../art.js";
import { fmt } from "../units.js";
import * as A from "./astro.js";
import { skyWords, leadLayer } from "./words.js";

const PAPER = "#fbf8f1", INK = "#22283a", FAINT = "#7a7f8d";
const TINT = { day: ["#4f8fdc", "#a9cdf2"], deep: ["#2f66b8", "#7fb0e8"], pale: ["#8fb2dc", "#d9e6f5"], grey: ["#8391a8", "#b9c3d2"], gold: ["#4a3f73", "#f0a35c"], night: ["#0d1430", "#27345f"], storm: ["#3d4a66", "#8493ad"] };

const load = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
// (under a megabyte: as much as many a proxy in front of the server lets through)
async function jpeg(cv) {
  let b = null;
  for (const q of [0.92, 0.86, 0.79, 0.7]) { b = await new Promise((r) => cv.toBlob(r, "image/jpeg", q)); if (b && b.size < 980e3) break; }
  return b;
}
// one of the app's little drawings, as a picture a canvas can hold
function drawn(svg, size) {
  const sky = TINT[(svg.match(/sk-(\w+)/) || [])[1]] || TINT.day;
  const body = svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");
  return load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient></defs><rect width="48" height="48" fill="url(#g)"/>${body}</svg>`)}`);
}

export const Postcard = {
  // ---------------------------------------------------------------- taking one
  async postcard() {
    if (!this.isOpen || !this.visible || !this.p || this.cardOut || this.trip?.on || this.arrival) return;
    this.closeMenu(); this.closeDays(); this.closeCard();
    const info = this.cardWords();
    // the shutter: a soft blink, and the picture as it stands
    if (!reducedMotion()) { const b = h("div", { class: "sky-blink", "aria-hidden": "true" }); document.body.append(b); setTimeout(() => b.remove(), 420); }
    const out = (this.cardOut = { info, busy: true });
    const cv = h("canvas", { "aria-label": `${info.name}. ${info.line}` });
    out.stamp = await drawn(info.art, 220).catch(() => null);
    if (this.cardOut !== out) return;
    this.compose(cv, this.frameNow(), info, out.stamp);
    this.showCardOut(cv, info);
    // it sharpens by itself: the clouds of an hour just picked come in first, then the view holds still until it is
    // drawn as finely as it can
    const until = (ok, ms) => new Promise((res) => { const t0 = performance.now(), f = () => (this.cardOut !== out || !this.isOpen || performance.now() - t0 > ms || ok(performance.now() - t0) ? res() : setTimeout(f, 90)); f(); });
    this.dirty = true; this.kick();
    await until(() => !this.loading && !this.display.morph && !this.vanish && this.appear.v > 0.98, 7000);
    const held = this.held;
    this.held = true;
    await until((ms) => ms > 700 && this.r.settled, 2600);
    this.held = held;
    if (!this.isOpen) return;
    if (this.cardOut === out) {
      const now = this.cardWords();                                     // (and what is written on it is what is in it)
      if (now.art !== info.art) out.stamp = await drawn(now.art, 220).catch(() => out.stamp);
      Object.assign(info, now);
      this.compose(cv, this.frameNow(), info, out.stamp);
    }
    out.blob = await jpeg(cv);
    try {
      const { art, small, ...say } = info;
      const r = await fetch("/api/postcards", { method: "POST", credentials: "same-origin", headers: { "X-Mammatus": "1", "Content-Type": "application/octet-stream" }, body: new Blob([JSON.stringify(say), "\n", out.blob]) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.detail || "The server didn't take it.");
      out.id = (await r.json()).id;
      if (this.cardOut === out) this.cardNote.textContent = "Saved to your postcards.";
    } catch (err) { if (this.cardOut === out) this.cardNote.textContent = `Not saved: ${err.message || "no connection"}. You can still keep the picture.`; }
    out.busy = false;
  },
  // the picture on the canvas at this moment (a canvas of this kind can only be read right after it is drawn)
  frameNow() {
    const c = document.createElement("canvas");
    c.width = this.r.W; c.height = this.r.H;
    this.draw(performance.now(), { moving: false, dataChanged: false, flashes: [], bolts: [] });
    c.getContext("2d").drawImage(this.r.canvas, 0, 0);
    return c;
  },
  // what is written on it: where, when, how warm, and the sky in a few words
  cardWords() {
    const p = this.p, t = this.free ?? this.t ?? Date.now() / 1000, d = new Date(t * 1000), app = this.app, L = this.cur?.head.layers || [], v = this.view;
    const sun = A.sun(d, p.lat, p.lon), moon = A.moon(d, p.lat, p.lon), c = this.closer;
    const where = p.country || app.landOf(p), name = app.savedPoint?.(p)?.name || p.name || "Somewhere";
    const i = this.fcAt?.(t) ?? -1, temp = i >= 0 && !c ? this.fc.temp[i] : null;
    const up = this.altNow || 0;
    let words = c ? "" : this.starry ? "The stars, with the clouds set aside" : skyWords(this.cur.head, sun.el, moon, { ...this.standsOut(), storm: null, up: up * 1000 }).replace(/\.$/, "");
    if (!c && !this.starry) words += sun.el > -1 && sun.el < 9 ? ", low sun" : sun.el <= -1 && sun.el > -7 ? ", after sunset" : "";
    if (up > 0.3) words += `, from ${fmt("height", up * 1000)} up`;
    const title = c ? (c.name === "Jupiter" ? "Jupiter and its four moons" : c.name) : null, big = leadLayer(L);
    const art = c ? (c.show ? starsArt() : c.name === "Moon" ? moonArt(moon.illum, moon.waxing, p.lat) : planetArt(c.name)) : this.auroraEnv?.(d, sun.el, 0) && L.reduce((s, l) => s * (1 - l.cover), 1) > 0.4 ? auroraArt() : !this.starry && sun.el > -6 && this.standsOut().mam?.over > 0.2 ? cloudArt("mammatus") : big && big.cover > 0.12 && !this.starry ? cloudArt(big.anvil ? "Cb" : big.genus) : sun.el > -2 ? sunArt(sun.el) : moon.el > 0 && moon.illum > 0.15 ? moonArt(moon.illum, moon.waxing, p.lat) : starsArt();
    const src = this.cur?.head;
    return { name: title || name, where: title ? `from ${name}` : where && where !== name ? where : "", line: [`${longDay(d, this.tz)}, ${clock(d, this.tz)}`, temp != null ? fmt("temp", temp + 273.15) : null, words].filter(Boolean).join(" · "), lat: p.lat, lon: p.lon, at: Math.round(t),
      look: v.mode === "ground" ? `${Math.round((v.heading % 360 + 360) % 360)},${Math.round(v.look)}` : undefined, alt: up > 0.05 ? +up.toFixed(2) : undefined, tz: this.tz || undefined, art,
      small: c ? `${c.show ? `Photo: ${c.show.credit}` : "Drawn from NASA and JPL data"}` : `Drawn from the ${src?.source || "weather"} forecast. ${this.land?.attribution ? `Land: ${this.land.attribution}` : ""}`,
      mark: dayLabel(d, this.tz).replace(/^\w+, /, "").toUpperCase(), year: String(d.getFullYear()) };
  },
  // the card itself: the picture to three edges, and the writing under it
  compose(cv, pic, info, stamp) {
    const tall = isMobile() || pic.height > pic.width * 1.05, W = tall ? 1200 : 1800, H = tall ? 1500 : 1200, foot = tall ? 262 : 206, ph = H - foot, g = cv.getContext("2d");
    cv.width = W; cv.height = H;
    g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
    const k = Math.max(W / pic.width, ph / pic.height), w = W / k, hh = ph / k, y = clamp((pic.height - hh) * 0.42, 0, pic.height - hh);
    g.imageSmoothingQuality = "high";
    g.drawImage(pic, (pic.width - w) / 2, y, w, hh, 0, 0, W, ph);
    const font = getComputedStyle(document.body).fontFamily, pad = 52, sw = tall ? 150 : 128, sh = sw * 1.2, sx = W - pad - sw, sy = ph + (tall ? 40 : 28), room = sx - pad - (tall ? 60 : 150);
    const fit = (text, size, weight, max) => { let s = size; do { g.font = `${weight} ${s}px ${font}`; s -= 2; } while (g.measureText(text).width > max && s > 18); };
    g.textBaseline = "alphabetic"; g.fillStyle = INK;
    const head = info.where ? `${info.name}, ${info.where}` : info.name;
    fit(info.where?.startsWith("from ") ? `${info.name}, ${info.where}` : head, 50, 720, room);
    g.fillText(head, pad, ph + 76);
    g.fillStyle = "#4a5164";
    // the line under it, in one row or two
    g.font = `500 27px ${font}`;
    const parts = info.line.split(" · "), rows = [];
    for (const q of parts) { const last = rows[rows.length - 1], both = last ? `${last} · ${q}` : q; if (last && g.measureText(both).width > room) rows.push(q); else rows[Math.max(0, rows.length - 1)] = both; }
    rows.slice(0, 3).forEach((r, i) => { fit(r, 27, 500, room); g.fillText(r, pad, ph + 122 + i * 37); });
    g.fillStyle = FAINT; fit(info.small, 16, 450, room + 40);
    g.fillText(info.small, pad, H - 22);
    // the stamp, its edge perforated, and the postmark over its corner
    if (stamp) {
      g.save();
      g.shadowColor = "rgba(30,34,50,.28)"; g.shadowBlur = 7; g.shadowOffsetY = 2; g.fillStyle = "#fffdf8"; g.fillRect(sx, sy, sw, sh);
      g.restore();
      g.fillStyle = PAPER;
      const n = Math.round(sw / 13);
      for (let i = 0; i <= n; i++) for (const yy of [sy, sy + sh]) { g.beginPath(); g.arc(sx + sw * i / n, yy, 3.7, 0, 7); g.fill(); }
      for (let i = 0, m = Math.round(sh / 13); i <= m; i++) for (const xx of [sx, sx + sw]) { g.beginPath(); g.arc(xx, sy + sh * i / m, 3.7, 0, 7); g.fill(); }
      const b = 13;
      g.drawImage(stamp, sx + b, sy + b, sw - 2 * b, sw - 2 * b);
      g.fillStyle = INK; g.textAlign = "center"; g.font = `700 ${Math.round(sw * 0.118)}px ${font}`;
      g.fillText("MAMMATUS", sx + sw / 2, sy + sh - 15);
      g.save();
      g.translate(sx - (tall ? 6 : 30), sy + sh * 0.56); g.rotate(-0.22); g.globalAlpha = 0.72; g.strokeStyle = g.fillStyle = "#39415c"; g.lineWidth = 3;
      const R = tall ? 52 : 50;
      g.beginPath(); g.arc(0, 0, R, 0, 7); g.stroke(); g.lineWidth = 1.6; g.beginPath(); g.arc(0, 0, R - 8, 0, 7); g.stroke();
      g.font = `700 20px ${font}`; g.fillText(info.mark, 0, 0); g.font = `600 17px ${font}`; g.fillText(info.year, 0, 22);
      g.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) { g.beginPath(); for (let x = 0; x <= 96; x += 4) g[x ? "lineTo" : "moveTo"](R + 6 + x, -24 + i * 15 + 4 * Math.sin(x / 9)); g.stroke(); }
      g.restore();
      g.textAlign = "left";
    }
  },

  // ---------------------------------------------------------------- the card in front of you
  showCardOut(cv, info) {
    const out = this.cardOut, phone = isMobile(), file = `${`${info.name} ${info.where}`.normalize("NFD").replace(/[^\w ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "sky"}.jpg`;
    const png = () => new Promise((r) => cv.toBlob(r, "image/png")), jpg = async () => out.blob || jpeg(cv);
    const save = async () => { const url = URL.createObjectURL(await jpg()); const a = h("a", { href: url, download: file }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20000); };
    const share = async () => {
      const f = new File([await jpg()], file, { type: "image/jpeg" });
      if (!navigator.canShare?.({ files: [f] })) { save(); return; }
      try { await navigator.share({ files: [f] }); } catch (err) { if (err?.name !== "AbortError") save(); }
    };
    const copy = async () => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]); toast("Copied", { type: "ok" }); } catch (err) { toastError(err, "This browser can't copy pictures"); } };
    const btn = (label, ic, fn, main) => h("button", { class: `btn${main ? " primary" : ""}`, onclick: fn }, h("span", { html: icon(ic, 17) }), label);
    this.cardNote = h("p", { class: "note", role: "status" }, "Saving…");
    const card = h("div", { class: "pcard" }, cv);
    this.cardEl = h("div", { class: "pcard-back", role: "dialog", "aria-label": "Your postcard", onclick: (e) => { if (e.target === this.cardEl) this.closePostcard(); } }, card,
      h("div", { class: "pcard-foot" }, this.cardNote, h("div", { class: "row" }, ...(phone && navigator.share ? [btn("Share", "share", share, true), btn("Download", "download", save)] : [btn("Download", "download", save, true), btn("Copy", "copy", copy)]), h("button", { class: "btn", onclick: () => this.closePostcard() }, "Done"))));
    this.flick(card, () => this.closePostcard());
    document.body.append(this.cardEl);
    requestAnimationFrame(() => this.cardEl?.classList.add("open"));
  },
  closePostcard() {
    if (this.shelfEl) { this.closeShelf(); return true; }
    if (!this.cardOut) return false;
    this.cardOut = null;
    const el = this.cardEl;
    this.cardEl = null;
    el?.classList.remove("open");
    setTimeout(() => el?.remove(), 260);
    this.lastInteract = performance.now();
    this.kick();
    return true;
  },
  // thrown away with a finger
  flick(el, gone) {
    let x0 = 0, y0 = 0, t0 = 0, on = false;
    el.addEventListener("pointerdown", (e) => { on = true; x0 = e.clientX; y0 = e.clientY; t0 = performance.now(); el.setPointerCapture?.(e.pointerId); el.style.transition = "none"; });
    el.addEventListener("pointermove", (e) => { if (on) el.style.translate = `${e.clientX - x0}px ${e.clientY - y0}px`; });
    const end = (e) => {
      if (!on) return;
      on = false;
      const dx = e.clientX - x0, dy = e.clientY - y0, d = Math.hypot(dx, dy), v = d / Math.max(1, performance.now() - t0);
      el.style.transition = "";
      if (d > 170 || (v > 0.6 && d > 40)) { el.style.translate = `${dx * 4}px ${dy * 4}px`; el.style.opacity = "0"; gone(); } else el.style.translate = "";
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  },

  // ---------------------------------------------------------------- the shelf
  async shelf() {
    this.closeCard(); this.closeDays();
    const grid = h("div", { class: "shelf-g" }), box = h("div", { class: "shelf panel" }, h("div", { class: "mh" }, h("b", {}, "Your postcards"), h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => this.closeShelf() })), grid);
    this.shelfEl?.remove();
    this.shelfEl = h("div", { class: "shelf-back", role: "dialog", "aria-label": "Your postcards", onclick: (e) => { if (e.target === this.shelfEl) this.closeShelf(); } }, box);
    document.body.append(this.shelfEl);
    requestAnimationFrame(() => this.shelfEl?.classList.add("open"));
    grid.append(h("p", { class: "note" }, "Fetching them…"));
    let list;
    try { list = await API.get("/postcards"); } catch (err) { grid.replaceChildren(h("p", { class: "note" }, err.message)); return; }
    if (!this.shelfEl) return;
    if (!list.length) { grid.replaceChildren(h("div", { class: "empty" }, h("p", {}, "Nothing here yet."), h("p", { class: "note" }, "The camera button keeps the sky on your screen as a postcard, with the place and the hour on it."), h("button", { class: "btn primary", onclick: () => { this.closeShelf(); this.postcard(); } }, h("span", { html: icon("camera", 17) }), "Keep this sky"))); return; }
    grid.replaceChildren(...list.map((c) => h("button", { class: "shelf-c", title: `${c.name}. ${c.line || ""}`, onclick: () => this.oneCard(c) }, h("img", { src: `/api/postcards/${c.id}?small=true`, alt: `${c.name}${c.where ? `, ${c.where}` : ""}`, loading: "lazy", decoding: "async", width: 480, height: Math.round(480 * (c.h || 2) / (c.w || 3)) }))));
  },
  closeShelf() { const el = this.shelfEl; this.shelfEl = null; if (!el) return; el.classList.remove("open"); setTimeout(() => el.remove(), 240); this.kick?.(); },
  oneCard(c) {
    const box = this.shelfEl?.firstChild, url = `/api/postcards/${c.id}`, name = `${`${c.name}`.normalize("NFD").replace(/[^\w ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "sky"}.jpg`;
    if (!box) return;
    const get = async () => { const r = await fetch(url, { credentials: "same-origin" }); if (!r.ok) throw new Error("It is gone."); return r.blob(); };
    const share = async () => { try { const f = new File([await get()], name, { type: "image/jpeg" }); if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }); } catch (err) { if (err?.name !== "AbortError") toastError(err, "Couldn't share it"); } };
    const row = h("div", { class: "row" });
    const draw = (sure) => row.replaceChildren(...(sure
      ? [h("span", { class: "note" }, "Throw it away for good?"), h("button", { class: "btn sm danger", onclick: async () => { try { await API.del(`/postcards/${c.id}`); this.shelf(); } catch (err) { toastError(err); } } }, "Throw it away"), h("button", { class: "btn sm", onclick: () => draw(false) }, "Keep")]
      : [h("button", { class: "btn primary", onclick: () => { this.closeShelf(); const [heading, look] = String(c.look || "").split(",").map(Number); this.travel({ lat: c.lat, lon: c.lon, name: c.where?.startsWith("from ") ? c.where.slice(5) : c.name, country: c.where?.startsWith("from ") ? undefined : c.where, tz: c.tz }, { heading: Number.isFinite(heading) ? heading : null, alt: c.alt || null }); if (Number.isFinite(look)) this.onArrive = () => this.turnTo(null, clamp(look, -60, 85), null, 900); } }, h("span", { html: icon("balloon", 17) }), "Go back there"),
        isMobile() && navigator.share ? h("button", { class: "btn", onclick: share }, h("span", { html: icon("share", 17) }), "Share") : h("a", { class: "btn", href: url, download: name }, h("span", { html: icon("download", 17) }), "Download"),
        h("button", { class: "btn", "aria-label": "Throw it away", title: "Throw it away", onclick: () => draw(true) }, h("span", { html: icon("trash", 17) }))]));
    draw(false);
    box.replaceChildren(h("div", { class: "mh" }, h("button", { class: "btn sm", onclick: () => this.shelf() }, h("span", { html: icon("left", 16) }), "All of them"), h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => this.closeShelf() })),
      h("div", { class: "shelf-one" }, h("img", { src: url, alt: `${c.name}. ${c.line || ""}` }), row));
  },
};
