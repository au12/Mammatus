// Show me around: five live stops in the Sky, over your own place, about a minute in all. Nothing is pointed at; each stop
// does the thing, with one short caption, and leaves everything working. Next goes on at once, Stop leaves you where you are.
import { h, reducedMotion } from "../util.js";
import { dayName, clock, dayKey } from "../time.js";
import { heightOne } from "../sky/words.js";
import * as A from "../sky/astro.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function demo(app, from = 0) {
  document.querySelector(".demo")?.remove();
  const title = h("b"), text = h("p"), count = h("small", { class: "num" }), next = h("button", { class: "btn sm primary", onclick: () => go(at + 1) }, "Next");
  const el = h("div", { class: "demo panel", role: "dialog", "aria-live": "polite", "aria-label": "Show me around" }, h("div", { class: "tx" }, title, text), h("div", { class: "row" }, count, h("button", { class: "link", onclick: () => end() }, "Stop"), next));
  let at = -1, run = 0;
  const S = () => app.sky;
  const end = () => { run = -1; el.classList.remove("on"); setTimeout(() => el.remove(), 260); document.removeEventListener("keydown", key, true); app.savePref("seen", app.news); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); end(); } };
  const tell = (a, b) => { title.textContent = a; text.textContent = b; };
  // until something is so, or it takes too long, or somebody has moved on
  const until = async (f, ms, me) => { const t0 = performance.now(); while (run === me && !f() && performance.now() - t0 < ms) await wait(120); return run === me; };
  const settled = (me) => until(() => S().isOpen && !S().arrival && !S().trip?.on && S().visible && S().p, 40000, me);
  const home = app.realHome() || app.homePlace();

  const stops = [
    async (me) => {
      tell("New clouds", "Off to your own sky.");
      const s = S();
      if (!s.isOpen || s.leaving) { app.openSky(home); } else if (s.base) s.goHome(); else if (Math.abs(s.p.lat - home.lat) + Math.abs(s.p.lon - home.lon) > 0.02) s.travel(home);
      if (!(await settled(me))) return;
      app.skies.stock?.(1);
      // Nothing to see just now (clear, dark or overcast)? The next good hours of the ten days, then, as long as the sky
      // itself agrees with the forecast; and when it stays blue over you, off to where the clouds are.
      const cover = () => { const L = S().cur?.head.layers || []; return 1 - L.reduce((a, l) => a * (1 - l.cover), 1); }, good = () => S().elAt(S().t) > 6 && cover() > 0.14 && cover() < 0.93;
      let when = "";
      if (!good()) {
        await until(() => S().fc, 5000, me);
        const f = S().fc, now = Date.now() / 1000, hours = !f ? [] : f.time.map((t, k) => [t, k]).filter(([t, k]) => t > now + 1800 && t < now + 8 * 86400 && S().elAt(t) > 12 && f.cloud[k] > 26 && f.cloud[k] < 82 && !(f.rain[k] > 0.2)).map(([t]) => t);
        for (let k = 0, last = 0; k < 3 && hours.length && run === me && !good(); k++) {
          const t = hours.find((x) => x > last + 5 * 3600);
          if (!t) break;
          last = t;
          S().setTime(t, { sweep: true });
          await wait(900);
          if (!(await until(() => !S().loading && !S().display.morph, 9000, me))) return;
          const d = new Date(t * 1000), tz = S().tz;
          when = `Your sky ${dayKey(d, tz) === dayKey(new Date(), tz) ? "today" : `on ${dayName(d, tz)}`}, ${clock(d, tz).replace(":00", "")}. `;
        }
        if (run === me && !good() && app.skies.on) {
          tell("New clouds", "Nothing much over you for now. Off to where there are some.");
          const found = await app.skies.find("Cu").catch(() => null);
          if (run !== me) return;
          if (found?.spots.length) {
            app.seekCloud("Cu", found.spots, 0);
            await wait(600);
            if (!(await settled(me))) return;
            when = `Over ${S().p.name || "another place"}, right now. `;
          }
        }
      }
      if (run !== me) return;
      S().turnTo(null, 20, 74, 1400);
      tell("New clouds", `${when}Shaped and lit like the real ones, and drifting at their true speed. Drag to look around, tap one to learn its name.`);
      S().stockTrips?.();
    },
    async (me) => {
      const s = S();
      s.closeCard();
      tell("You are the balloon", "Up through them, to where it is always sunny.");
      if ((s.altNow || 0) < 0.5) s.flyUp();
      await wait(reducedMotion() ? 900 : 6200);
      if (run !== me) return;
      tell("You are the balloon", "A step back, and the whole sky lies open like a dollhouse, with a ruler at its side.");
      s.setMode("side");
      await wait(reducedMotion() ? 2500 : 6000);
      if (run !== me) return;
      s.setMode("ground");
      tell("You are the balloon", `Drag it on the right to go higher or lower, up to ${heightOne(13000)}. Side view is right under it.`);
    },
    async (me) => {
      const s = S();
      tell("Surprise me", "Somebody else's sky, as it is at this very minute.");
      if (!app.skies.on) { go(at + 1); return; }
      s.surprise();
      if (!(await settled(me))) return;
      tell("Surprise me", "Another mountain, coast or island each time, picked for its light and its weather. In the cloud atlas, Find one now takes you to a kind of cloud the same way.");
    },
    async (me) => {
      const s = S();
      tell("Look closer", "Back home first, and on to the evening.");
      if (s.base) { s.goHome(); await wait(400); if (!(await settled(me))) return; }
      if ((s.alt || 0) > 0.05) { s.flyTo(0); await wait(1800); }
      if (run !== me) return;
      // what stands best tonight: Jupiter, Saturn, the Moon, else the best of the showpieces
      const { lat, lon } = s.p, t0 = Date.now() / 1000, up = (name, t) => (name === "Moon" ? A.moon(new Date(t * 1000), lat, lon) : A.planets(new Date(t * 1000), lat, lon).find((q) => q.name === name));
      let best = null;
      for (const name of ["Jupiter", "Saturn", "Moon"]) for (let t = t0; t < t0 + 22 * 3600 && !best; t += 1200) if (s.elAt(t) < -9 && up(name, t).el > 16) best = name;
      const name = best || s.bestShow(new Date((s.momentAt("dark").t || t0) * 1000))[0]?.name || "Moon";
      await s.seekThing(name);
      if (run !== me) return;
      await wait(1600);
      if (run !== me) return;
      const cloudy = (s.cur?.head.layers || []).reduce((a, l) => a * (1 - l.cover), 1) < 0.45;
      s.lookCloser(name);
      tell("Look closer", `${cloudy ? "It is cloudy then, so the clouds are set aside. " : ""}${name === "Jupiter" ? "Jupiter, with its moons where they are that night." : name === "Saturn" ? "Saturn, its rings tilted as they are that night." : name === "Moon" ? "The Moon, with the mountains catching the light along its edge." : `The ${name}.`} After dark, tap a planet, the Moon or a nebula.`);
      await wait(reducedMotion() ? 1500 : 4600);
      if (run === me && s.closer?.stops.length > 1 && !s.closer.stop) s.nextStop();
    },
    async (me) => {
      const s = S();
      tell("Keep it", "On to the next sunset over here, played out as the forecast has it.");
      await s.goMoment("set", { at: Date.now() / 1000, quiet: true });
      if (!(await until(() => !s.lapse, 17000, me))) return;
      s.stopLapse();
      s.closeCard();
      tell("Keep it", "The camera makes a postcard of whatever is in front of you.");
      s.postcard();
      await until(() => s.cardOut && !s.cardOut.busy, 9000, me);
      if (run !== me) return;
      tell("Keep it", "It is saved already. They all wait for you in the ⋯ menu, and each can take you back to its sky.");
    },
  ];
  const go = async (n) => {
    if (n >= stops.length) { end(); return; }
    if (at === 4 && n !== 4) S().closePostcard?.();
    at = n;
    const me = ++run;
    count.textContent = `${n + 1} of ${stops.length}`;
    next.textContent = n === stops.length - 1 ? "Done" : "Next";
    try {
      // (every stop but the first needs a sky to stand under: somebody may have gone off to the map)
      if (n && (!S().isOpen || S().leaving)) { app.openSky(home); if (!(await settled(me))) return; }
      await stops[n](me);
    } catch (err) { console.warn("Mammatus: the tour skipped a stop", err); if (run === me) go(n + 1); }
  };
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("on"));
  document.addEventListener("keydown", key, true);
  go(from);
}
