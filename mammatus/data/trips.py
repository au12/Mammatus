"""*Surprise me*: which sky to show somebody next.

The places are hand-picked viewpoints (places.json: each one looked at, with the direction to face). Which of them is
worth a trip right now is worked out from the planet's file: how good the weather is to stand under, how good the light,
how fine the land. The kinds of place are dealt like cards, not rolled like dice, so there are no streaks: in every
twenty trips seven go to the mountains, five to coasts and lakes, four to islands, three to plains and deserts, and one
to the open ocean, wherever something is going on out there.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import time
from pathlib import Path

import numpy as np

from . import aurora as AU
from . import planet as PL
from . import sky as SKY

log = logging.getLogger("mammatus.trips")

DECK = ["mountain"] * 7 + ["coast"] * 5 + ["island"] * 4 + ["plain"] * 3 + ["ocean"]
MEMORY = 50                     # trips before a place may come up again
NIGHTS = (8, 2)                 # of so many trips in a row at most so many are nights
GOOD, FAIR = 0.5, 0.35          # a sky worth a trip; and what will do when there is nothing better
# the clouds each kind of sky is about: which of them it really is there is looked up in the frame that will be drawn
CLOUDS = {"mackerel": ("Ac", "Cc"), "tails": ("Ci",), "towers": ("TCu",), "puffs": ("Cu", "Sc"), "over": ("Fg", "St", "Sc")}


def light_of(el: float) -> str:
    return "low" if -4 <= el <= 10 else "day" if el > 10 else "dusk" if el > -13 else "night"


class TripService:
    def __init__(self, planet: PL.PlanetService, aurora: AU.AuroraService, db):
        self.planet, self.aurora, self.db = planet, aurora, db
        self.places = json.loads((Path(__file__).parent / "places.json").read_text(encoding="utf-8"))
        self._lat = np.array([p["lat"] for p in self.places])
        self._lon = np.array([p["lon"] for p in self.places])
        self._z = np.array([float(p.get("z") or 0) for p in self.places])
        self.random = random.Random()
        self.stats = {"trips": 0}

    # -- how good each place is right now ----------------------------------------
    async def rate(self, t: float) -> list[dict]:
        run, fa, fb, mix = self.planet.around(t)
        a, b = await asyncio.gather(self.planet.step(run, fa), self.planet.step(run, fb))
        lights = await self.aurora.now()
        return await asyncio.get_running_loop().run_in_executor(self.planet.sky.pool, self._rate, a, b, mix, t, lights and lights[0])

    def _rate(self, a: PL.Step, b: PL.Step, mix: float, t: float, lights) -> list[dict]:
        main, other = (b, a) if mix > 0.5 else (a, b)
        wm = max(mix, 1 - mix)
        cols, f2 = PL.pick(main, self._lat, self._lon)
        cover = cols["frac"] * wm
        if other is not main and wm < 0.97:
            cover = cover + PL.pick(other, self._lat, self._lon)[0]["frac"] * (1 - wm)
        s = PL.survey(cols, f2, cover)
        s["snowing"] = cols["snow"][0] > cols["rain"][0]
        el = np.asarray(PL.astro.sun(t, self._lat, self._lon)[1])
        stand = np.maximum(self._z - f2["orog"], 0.0) + 20.0             # (over the model's ground, which is smoother than the real one)
        low = PL.weather(s, t, self._lat, self._lon, el, stand)
        # over a low deck, where one closes the sky: up there it is a sea of clouds
        r, m = 0, np.arange(len(self.places))
        flat = np.isin(s["kind"][r], [PL.KIND.index(g) for g in ("Fg", "St", "Sc")]) & (s["cover"][r] > 0.8) & (s["top"][r] < 2600) & (s["top"][r] > stand)
        over = np.where(flat, s["top"][r] + 420.0, stand)
        high = PL.weather(s, t, self._lat, self._lon, el, over)
        up = flat & (high["score"] > low["score"])
        glow = AU.in_sight(lights, self._lat, self._lon) if lights is not None else np.zeros(len(self.places))
        out = []
        for k in m:
            w, p = high if up[k] else low, self.places[k]
            what, weather, veto = str(w["what"][k]), float(w["weather"][k]), bool(w["veto"][k])
            q = {"i": int(k), "what": what, "el": float(el[k]), "alt": round(float(over[k] - stand[k] + 20.0) / 1000.0, 2) if up[k] else 0.0, "face": p["face"], "lights": int(glow[k])}
            cloud = 1.0 - (1.0 - float(w["deck"][k])) * (1.0 - 0.6 * float(w["high"][k]))
            if glow[k] >= 25 and el[k] < -8 and cloud < 0.35:
                q["what"], weather, veto, q["face"] = "aurora", 1.0, False, 0 if p["lat"] >= 0 else 180
            elif s["storms"][k] > 0.15 and el[k] > -6:
                storm = self._storm(main, other if other is not main else None, p, t)
                if storm and w["deck"][k] < 0.7:
                    q["what"], weather, veto, q["face"] = "storm", 1.0, False, storm
            q["score"] = 0.0 if veto else 0.45 * weather + 0.35 * float(w["light"][k]) + 0.2 * p["score"]
            out.append(q)
        return out

    def _storm(self, main: PL.Step, other: PL.Step | None, p: dict, t: float) -> int | None:
        """The direction of a thunderstorm to be watched from there: ten to thirty miles off, in both of the hours."""
        sets = []
        for st in filter(None, (main, other)):
            rate = lambda x, y, st=st: float(SKY.bilinear(st.block.f2["cprat"], *PL._at(st, [PL._off(p["lat"], p["lon"], x, y)]))[0]) * 3600.0  # noqa: E731
            sets.append(SKY.storm_sites(p["lat"], p["lon"], st.valid // PL.HOUR, rate, 60.0))
        hits = [q for q in sets[0] if 14.0 < (d := float(np.hypot(q["x"], q["y"]))) < 48.0 and d and (len(sets) < 2 or any(abs(q["x"] - o["x"]) + abs(q["y"] - o["y"]) < 0.5 for o in sets[1]))]
        if not hits or any(np.hypot(q["x"], q["y"]) < 10.0 for q in sets[0]):
            return None
        q = max(hits, key=lambda q: q["w"])
        return int(round(float(np.degrees(np.arctan2(q["x"], q["y"]))) % 360.0))

    # -- the deck -------------------------------------------------------------------
    def _book(self, uid: int) -> dict:
        b = self.db.get_meta(f"trips:{uid}")
        b = b if isinstance(b, dict) else {}
        return {"deck": [k for k in b.get("deck") or [] if k in DECK], "seen": [str(x) for x in b.get("seen") or []][-MEMORY:], "lights": [str(x) for x in b.get("lights") or []][-NIGHTS[0]:], "region": str(b.get("region") or "")}

    def forget(self, uid: int) -> None:
        self.db.execute("DELETE FROM meta WHERE key=?", (f"trips:{uid}",))

    async def deal(self, uid: int, t: float | None = None) -> dict:
        """The next trip for a person."""
        t = time.time() if t is None else t
        rated, census = await asyncio.gather(self.rate(t), self.planet.census(t))
        book, rnd = self._book(uid), self.random
        for least, strict in ((GOOD, True), (GOOD, False), (FAIR, False), (0.0, False)):
            for _ in range(2 * len(DECK)):
                if not book["deck"]:
                    book["deck"] = DECK[:]
                    rnd.shuffle(book["deck"])
                kind = book["deck"].pop(0)
                trip = await self._draw(kind, rated, census, book, t, least, strict)
                if trip:
                    light = light_of(trip["sunEl"])
                    book["seen"] = (book["seen"] + [trip["id"]])[-MEMORY:]
                    book["lights"] = (book["lights"] + [light])[-NIGHTS[0]:]
                    book["region"] = trip.get("region") or ""
                    self.db.set_meta(f"trips:{uid}", book)
                    self.stats["trips"] += 1
                    return trip
                book["deck"].append(kind)            # (nothing good enough of that kind just now: back under the deck)
                if len(set(book["deck"])) == 1:
                    book["deck"] = []
        raise SKY.NotAvailable("No sky to show just now")

    async def pick(self, uid: int, want: str, t: float | None = None) -> dict:
        """The best sky of a kind right now ("stars", "sunset", "aurora"), outside the deck."""
        t = time.time() if t is None else t
        rated, census = await asyncio.gather(self.rate(t), self.planet.census(t))
        book = self._book(uid)
        fits = {"stars": lambda q: q["el"] < -13 and q["what"] in ("stars", "aurora", "moonlight"), "aurora": lambda q: q["what"] == "aurora",
                "sunset": lambda q: -3.5 < q["el"] < 5 and float(PL.astro.sun(t + 600, self.places[q["i"]]["lat"], self.places[q["i"]]["lon"])[1]) < q["el"]}[want]
        rows = [q for q in rated if q["score"] > 0 and fits(q)]
        rows.sort(key=lambda q: -(q["score"] + (0.2 if want == "stars" and q["what"] == "stars" else 0.0) - (0.3 if self.places[q["i"]]["id"] in book["seen"] else 0.0)))
        for q in rows[:6]:
            trip = await self._trip(q, census, t)
            if trip:
                book["seen"] = (book["seen"] + [trip["id"]])[-MEMORY:]
                self.db.set_meta(f"trips:{uid}", book)
                return trip
        raise SKY.NotAvailable({"stars": "No clear, dark sky on the list just now", "sunset": "No sunset worth a trip just now", "aurora": "No aurora worth a trip just now"}[want])

    async def _trip(self, q: dict, census: PL.Census, t: float) -> dict | None:
        p = self.places[q["i"]]
        trip = {k: p[k] for k in ("id", "name", "country", "kind", "lat", "lon", "tz", "region", "view")} | {
            "face": q["face"], "what": q["what"], "alt": q["alt"], "score": round(q["score"], 2), "lights": q["lights"]}
        return trip if await self._checked(trip, census, t) else None

    async def _draw(self, kind: str, rated: list, census: PL.Census, book: dict, t: float, least: float, strict: bool) -> dict | None:
        nights = sum(x == "night" for x in book["lights"][-(NIGHTS[0] - 1):])
        last = book["lights"][-1] if book["lights"] else ""

        def fits(el: float) -> bool:
            light = light_of(el)
            return not (light == "night" and nights >= NIGHTS[1]) and not (strict and light == last)

        if kind == "ocean":
            for score, lat, lon, what, el in census.sea:
                pid = f"sea:{lat:.0f},{lon:.0f}"
                now = float(PL.astro.sun(t, lat, lon)[1])
                if score + 0.12 >= least and pid not in book["seen"] and fits(now) and abs(now - el) < 12:
                    trip = {"id": pid, "kind": "ocean", "sea": True, "lat": lat, "lon": lon, "what": what, "alt": 0.0, "score": round(score + 0.12, 2)}
                    if await self._checked(trip, census, t):
                        return trip
            return None
        rows = [q for q in rated if q["score"] >= least and fits(q["el"]) and self.places[q["i"]]["id"] not in book["seen"]
                and not (strict and self.places[q["i"]]["region"] == book["region"])]
        lit = [q for q in rows if q["what"] == "aurora"]
        rows = lit if kind == "mountain" and lit else [q for q in rows if self.places[q["i"]]["kind"] == kind]
        rows = sorted(rows, key=lambda q: -q["score"])[:10 if kind == "mountain" else 5]
        self.random.shuffle(rows)
        for q in rows:
            trip = await self._trip(q, census, t)
            if trip:
                return trip
        return None

    async def _checked(self, trip: dict, census: PL.Census, t: float) -> bool:
        """The last word: the very frames the browser will draw there are built (and kept for it), and must not be a gray wall."""
        loop, planet = asyncio.get_running_loop(), self.planet
        steps = [census.main] + ([census.a if census.main is census.b else census.b] if 0.03 < census.mix < 0.97 else [])
        head = (await asyncio.gather(*(loop.run_in_executor(planet.sky.pool, planet.head, st, trip["lat"], trip["lon"]) for st in steps)))[0]
        up, open_ = 1000.0 * trip["alt"], 1.0
        for ly in head["layers"]:
            if ly["top"] > up + 80 and ly["genus"] not in ("Ci", "Cs", "Cc"):
                open_ *= 1.0 - ly["cover"]
        el = float(PL.astro.sun(t, trip["lat"], trip["lon"])[1])
        trip |= {"run": census.a.run, "at": int(t), "sunEl": round(el, 1)}
        named = [ly for ly in head["layers"] if ly["genus"] in CLOUDS.get(trip["what"], ())]
        if named:
            trip["cloud"] = max(named, key=lambda ly: ly["cover"])["genus"]
        if trip["what"] in ("storm",) and not head["cells"]:
            return False
        return trip["what"] == "snow" or open_ > (0.6 if el < -13 else 0.15)
