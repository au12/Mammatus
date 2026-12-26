// Learn: the weather explained in plain words with moving pictures. A cloud atlas, a guide to every map, short
// lessons, a glossary, and a small game. Everything else in the app links here ("Learn more"), and every page
// leads back out to the real thing: the map, the sky, the forecast.
import { h } from "../util.js";
import { icon } from "./icons.js";
import { CLOUDS, MAMMATUS, MAPS, GROUPS, WORDS, mapInfo } from "../know.js";
import { sceneArt } from "../art.js";
import { clock, dayName, zoneOf } from "../time.js";
import { kinOf, hasMap, swatchOf, nameOf } from "./picker.js";
import { WHERE, whereOn, whereOfWord } from "../where.js";
import { toast, toastError } from "./toast.js";

export const TOPICS = [
  { id: "clouds", title: "How clouds get their shapes", sub: "Cumulus, stratus and cirrus", scene: "clouds", also: ["cloud types", "atlas", "heaps", "layers", "wisps"], body: [
    ["It starts with rising air", "Air cools as it rises, about 5 °F every thousand feet. Cool air can't hold as much water vapor, so at some height the extra condenses into droplets. That height, the condensation level, is the flat bottom of the cloud."],
    ["Three basic shapes", "Air that rises in bubbles makes heaps: cumulus. A whole layer lifted gently makes sheets: stratus. High up it is so cold that clouds are ice, drawn out into wisps: cirrus."],
    ["Ten names", "The names of all ten kinds are built from those three. Alto means middle heights, as in altocumulus. Nimbus means rain, as in nimbostratus and cumulonimbus. Once you know that, a cloud's name tells you what it looks like and where it is."],
    ["Read them like a forecast", "Small, flat cumulus mean settled weather. Cumulus that grow taller all afternoon, into cumulus congestus, mean showers. Cirrus that thickens into a veil of cirrostratus, then into gray altostratus, means rain within a day."],
    ["Mammatus", "Now and then the underside of a cumulonimbus anvil sinks in soft pouches. Those are mammatus: rare, harmless by themselves, and what this app is named after."],
  ], tryIt: [{ label: "See the clouds above you", sky: true }, { label: "Open the cloud atlas", page: "atlas" }, { label: "All about mammatus", page: "cloud:mammatus" }] },
  { id: "models", title: "How forecasts are made", sub: "The air in a computer", scene: "models", also: ["hrrr", "gfs", "ecmwf", "run", "model"], body: [
    ["Cut the air into boxes", "A forecast model divides the atmosphere into millions of boxes. Weather balloons, satellites, planes and stations tell it what is in each one right now."],
    ["Then let physics run", "Every box pushes on its neighbors. The computer works out what that does over the next minute, then the next, for days ahead. One complete go is called a run."],
    ["Small boxes, big boxes", "The HRRR uses 2-mile boxes and sees single storms, but only over the US and only a day or two ahead. The GFS and ECMWF cover the whole world with bigger boxes and reach two weeks."],
    ["Why it is ever wrong", "The start is never known perfectly, and small errors grow. A day ahead, forecasts are excellent. At a week they are useful. Past ten days they are little better than knowing what month it is."],
    ["What Best does", "On the map, Best uses the sharpest model that covers the place for as long as it reaches, then hands over to the global ones. On the Forecast page every number is the middle of all the models."],
  ], tryIt: [{ label: "Compare every model here", tab: "charts" }, { label: "Choose a forecast source", source: true }] },
  { id: "chance", title: "What a 30% chance means", sub: "And how sure the week is", scene: "chance", also: ["chance of rain", "probability", "confidence"], body: [
    ["Think of ten days", "A 30% chance of rain doesn't mean it rains for 30% of the day, or over 30% of town. It means: of ten days that looked like this one, it rained on three. Forecasters call it the probability of precipitation."],
    ["Where the number comes from", "Here it is the share of forecast models that bring rain to your spot. If three of nine do, the chance is about a third."],
    ["The three dots", "The dots beside each day say how much the models agree. Three dots: they all tell the same story. One dot: they don't, and tomorrow's forecast may look different."],
  ], tryIt: [{ label: "See your week", tab: "forecast" }] },
  { id: "fronts", title: "Fronts: where the weather happens", sub: "Warm air meets cold", scene: "fronts", also: ["cold front", "warm front", "air mass"], body: [
    ["Two kinds of air that won't mix", "Cold air is heavier than warm air. When they meet, the cold slides underneath like a wedge and the warm is forced up. Rising air makes clouds and rain, so the weather lines up along the boundary."],
    ["A cold front", "The steep one. A narrow band of showers or cumulonimbus, a gust of wind, then a sharp drop in temperature and clearing sky. On the map: a blue line with triangles."],
    ["A warm front", "The gentle one. Warm air climbs over the cold for hundreds of miles: first cirrus, then a veil of cirrostratus, then gray altostratus, then hours of steady rain from nimbostratus. A red line with half circles."],
    ["Find one yourself", "Look at the temperature map for a place where the colors change quickly. Then check the wind: it blows from different directions on either side."],
  ], tryIt: [{ label: "Show me a front", where: "front" }, { label: "Draw the fronts", layer: "fronts" }] },
  { id: "pressure", title: "Highs, lows and wind", sub: "Why air moves", scene: "pressure", also: ["isobar", "high pressure", "low pressure"], body: [
    ["Air has weight", "The air above you presses down with about 15 pounds on every square inch. Where there is a little more of it, pressure is high. Where there is a little less, it is low."],
    ["It wants to even out", "Air flows from high to low along the ground. That flow is the wind. The closer together the pressure lines on a map, the isobars, the steeper the slope and the harder it blows."],
    ["What goes up, what comes down", "Air flowing into a low has to go somewhere: up. It cools and makes cloud. Over a high, air sinks, warms and dries out, so the sky clears."],
    ["And it spins", "Because the Earth turns, wind doesn't run straight into a low but curls around it: counterclockwise in the northern half of the world, clockwise in the southern. That is the Coriolis effect."],
  ], tryIt: [{ label: "Show me a low", where: "low" }, { label: "Show me a high", where: "high" }, { label: "Where is it windy?", where: "wind" }] },
  { id: "storms", title: "Inside a thunderstorm", sub: "Instability, lift and wind shear", scene: "storms", also: ["cape", "tornado", "helicity", "severe", "lightning", "storm fuel", "supercell", "cumulonimbus"], body: [
    ["Instability: the fuel", "Warm, damp air near the ground with cold air above it is like a coiled spring: the air is unstable. How much energy is stored in it is called CAPE, short for convective available potential energy."],
    ["Lift: the spark", "Something has to push the air up to start it: a front, a mountain slope, the heat of the afternoon. Without lift, a day with high CAPE can stay sunny."],
    ["Updraft and downdraft", "Warm air rushes up, sometimes at 100 mph, and builds a cumulonimbus. Rain and hail fall back down beside it. An ordinary storm lasts under an hour, because its own rain cuts off its fuel."],
    ["Wind shear: the spin", "If the wind changes direction and speeds up with height, the updraft starts to rotate. Up and down are kept apart, and the storm can live for hours. That is a supercell, the kind that brings big hail and most strong tornadoes. Helicity measures how much spin there is to be had."],
    ["Lightning", "Ice and hail rubbing together build up charge until the air breaks down. The channel is five times hotter than the sun's surface, and thunder is the air exploding outward. Count the seconds from flash to bang and divide by five: that is how many miles away it was."],
  ], tryIt: [{ label: "Stand beside a thunderstorm", find: "Cb" }, { label: "Where is CAPE high today?", where: "fuel" }, { label: "Where is it lightning?", where: "lightning" }, { label: "Where is helicity high?", where: "spin" }] },
  { id: "winter", title: "Snow, sleet or freezing rain?", sub: "One warm layer decides", scene: "winter", also: ["snow", "ice", "sleet", "freezing rain"], body: [
    ["Most rain starts as snow", "High up it is below freezing nearly all year, so clouds make snow. What reaches you depends on the air it falls through."],
    ["Four endings", "Cold all the way down: snow. A thin warm layer, then deep cold: it melts and refreezes into sleet. A thick warm layer over a shallow cold one: rain that freezes where it lands. Warm to the ground: plain rain."],
    ["Why it is so hard to forecast", "One degree in one layer can turn eight inches of snow into an inch of ice. That is why snow totals change so much from one run to the next."],
    ["Ten to one, or not", "An inch of rain makes about ten inches of ordinary snow. Wet snow near freezing may give only five, and dry powder in real cold twenty. This is the snow-to-liquid ratio, and the Kuchera map works it out from how cold the air is."],
  ], tryIt: [{ label: "Where is it snowing?", where: "snow" }, { label: "Where is freezing rain?", where: "ice" }, { label: "Precipitation type, on the map", map: "ptype" }] },
  { id: "moisture", title: "Dewpoint, humidity and fog", sub: "How much water air can hold", scene: "moisture", also: ["muggy", "humid", "sticky", "dew"], body: [
    ["Warm air is a bigger glass", "The warmer the air, the more water vapor it can hold: about twice as much for every 20 °F. Relative humidity is how full the glass is, not how much is in it."],
    ["Why dewpoint is the better number", "Dewpoint tells how much water there really is. At 55 °F or lower the air feels fresh, at 65 °F sticky, at 72 °F your sweat hardly dries."],
    ["Fog and dew", "On a clear night the ground cools and the glass shrinks. When it is full (saturated), the extra water settles as dew, or hangs in the air as fog. Fog made this way is called radiation fog."],
  ], tryIt: [{ label: "Where is the dewpoint high?", where: "muggy" }, { label: "Where is there fog?", where: "fog" }] },
  { id: "jet", title: "The jet stream", sub: "The river that steers storms", scene: "jet", also: ["trough", "ridge", "500 mb"], body: [
    ["A river of wind", "Seven miles up, where cold polar air meets warm, wind blows from the west at 100 mph and more, in a band a few hundred miles wide."],
    ["It wanders", "The river swings north and south in slow waves. A dip toward the equator, a trough, brings cold and storms; a hump, a ridge, brings calm, mild weather. The waves drift east over days, and that is why weather mostly comes from the west."],
    ["Blocking", "Sometimes the waves stop moving, held up by a stubborn high. Then it can stay hot, wet or cold for weeks."],
  ], tryIt: [{ label: "Show me the jet stream", where: "jet" }, { label: "Show me a trough", where: "trough" }] },
  { id: "radar", title: "What radar sees", sub: "Echoes from the rain", scene: "radar", also: ["dbz", "reflectivity", "echo"], body: [
    ["A shout and an echo", "A radar sends out a pulse and listens. Raindrops, snowflakes and hail throw a little back. How long it takes tells the distance, how strong it is, the reflectivity, tells how hard it is raining."],
    ["The colors", "Green is light rain, yellow steady, red heavy. Pink usually has hail in it: ice coated with water throws back a great deal."],
    ["What it gets wrong", "The beam rises as it goes out, so far from a radar it can miss low rain, or show virga, rain that dries up before it lands. It can also see birds, bugs and wind farms."],
    ["Radar and simulated radar", "Radar is a measurement, minutes old. Simulated radar is a model's drawing of what radar would show in the hours to come. Trust its pattern, not each spot."],
  ], tryIt: [{ label: "Show me a strong echo", where: "echo" }, { label: "Radar, right now", map: "radar" }, { label: "Simulated radar", map: "refc" }] },
  { id: "satellite", title: "Weather from space", sub: "Heat instead of light", scene: "satellite", also: ["infrared", "geostationary"], body: [
    ["Parked over one spot", "At 22,000 miles up, a satellite circles exactly as fast as the Earth turns, so it hangs over the same place and films the clouds all day. That is a geostationary orbit."],
    ["Seeing in the dark", "An infrared camera sees warmth. The ground is warm, high cloud tops are far below freezing. The colder, the higher, and the brighter we draw it. That works day and night."],
  ], tryIt: [{ label: "Infrared satellite, right now", map: "sat:globalir" }] },
  { id: "colours", title: "Why the sky changes color", sub: "Blue noon, red evening", scene: "colours", also: ["sunset", "sunrise", "blue sky", "golden hour"], body: [
    ["Blue", "Sunlight holds every color. Air scatters blue light about five times more than red, so blue comes at you from all over the sky. This is Rayleigh scattering."],
    ["Red", "At sunset the light crosses some thirty times more air to reach you. By then the blue has been scattered away to make someone else's afternoon, and orange and red are left."],
    ["The best sunsets", "Clear air at the horizon, so the light gets through, and cirrus or altocumulus overhead to catch it. The color is often best ten minutes after the sun has gone."],
    ["The shadow of the Earth", "Right after sunset, look the other way. The dark blue band rising in the east is the Earth's own shadow on the air. The pink above it is called the Belt of Venus."],
  ], tryIt: [{ label: "To a sunset happening now", want: "sunset" }, { label: "Watch tonight's sunset", sky: "set" }] },
  { id: "stars", title: "Finding your way at night", sub: "Stars, planets, the moon", scene: "stars", also: ["planet", "constellation", "moon", "milky way"], body: [
    ["The sky turns", "All the stars wheel around one point, close to the North Star. It is really us that turns. Find the Big Dipper and follow the two stars at the end of its bowl to get there."],
    ["Star or planet?", "Stars twinkle, planets shine steadily. The brightest light after sunset is usually Venus or Jupiter."],
    ["The Milky Way", "From a dark place in summer, look south late in the evening: that pale band is our own galaxy, seen from the inside. The dark patches in it are dust, not gaps."],
    ["A good night for it", "No moon, no cloud, and an hour and a half after sunset. Give your eyes twenty minutes without your phone."],
  ], tryIt: [{ label: "Tonight's stars", sky: "dark" }, { label: "To a clear, dark night now", want: "stars" }] },
  { id: "aurora", title: "The aurora", sub: "Northern and southern lights", scene: "aurora", also: ["northern lights", "southern lights", "aurora borealis", "aurora australis", "kp", "geomagnetic storm"], body: [
    ["The solar wind", "The sun throws off a thin, fast stream of charged particles all the time. After an outburst it is a gale. It takes one to three days to reach us."],
    ["Steered to the poles", "The Earth's magnetism turns most of it aside and leads the rest down to two rings, the auroral ovals, one around each magnetic pole. The northern one glows as the aurora borealis, the southern one as the aurora australis. In a geomagnetic storm the rings widen, and people far from the poles get to see them."],
    ["Why green, why red", "Sixty miles up the particles hit oxygen, which glows green. Oxygen twice as high glows red, and nitrogen adds a purple hem. A neon sign works the same way."],
    ["How to see them", "Get away from town lights, look north (south, if you live down there), and wait until late evening. Faint ones look like gray cloud to the eye. Hold up a phone: its camera shows the green."],
    ["In this app", "The Sky draws them where NOAA measures them, as strong as they are. The next hour is measured; the nights after that are estimated from the forecast of geomagnetic storms."],
  ], tryIt: [{ label: "See them now", want: "aurora" }, { label: "Show me where", where: "aurora" }] },
  { id: "sounding", title: "Reading a sounding", sub: "The air straight above you", scene: "moisture", also: ["skew-t", "balloon", "skewt"], body: [
    ["A balloon's diary", "Twice a day, hundreds of weather balloons rise around the world, measuring as they go. A sounding is that record. Models draw them too, for any place and hour."],
    ["Two lines", "The red line is temperature, the green one is dewpoint, from the ground at the bottom to seven miles up at the top. Where they touch, the air is full: that is cloud. Far apart means dry."],
    ["Will it storm?", "The dashed line is a bubble of air, a parcel, rising from the ground. Where it runs to the right of the red line, the parcel is warmer than the air around it and keeps going up. The area between the two is the CAPE."],
    ["Wind", "The barbs along the side show wind at each height. If they turn and lengthen with height, that is wind shear, and storms can rotate."],
  ], tryIt: [{ label: "Open the sounding here", tab: "sounding" }] },
];
const PAGE = new Map(TOPICS.map((t) => [t.id, t]));
// A cloud as it looks: pictures made with the Sky view itself (tools/pictures.py), so what you learn here is what
// you will see there.
const cloudPic = (g, { small = false, alt = (CLOUDS[g] || MAMMATUS).name } = {}) => `<img src="/img/clouds/${g}${small ? "-s" : ""}.webp" alt="${alt}" loading="lazy" decoding="async" ${small ? 'width="264" height="264"' : 'width="1120" height="630"'}>`;
const ORDER = ["Fg", "St", "Sc", "Cu", "TCu", "Cb", "Ns", "As", "Ac", "Cs", "Ci", "Cc"];

export class Learn {
  constructor(app) {
    this.app = app;
    this.back = [];
    this.el = h("section", { class: "learn", "aria-label": "Learn", hidden: true });
    this.page = h("div", { class: "ln-page" });
    this.el.append(this.page);
    document.getElementById("ui").append(this.el);
  }

  isOpen() { return !this.el.hidden; }

  // id: a lesson, "atlas", "cloud:Cu", "maps", "words", "game" or nothing for the front page
  open(id = "home", detail = null) {
    if (this.isOpen()) this.back.push([this.id, this.el.scrollTop]); else { this.back = []; this.el.hidden = false; requestAnimationFrame(() => this.el.classList.add("open")); }
    this.app.onLearn?.(true);
    this.show(id, detail);
  }

  // Off to the real thing, and the way back: to this very page and line
  leaveFor(fn) {
    const keep = { id: this.id, y: this.el.scrollTop, back: [...this.back] };
    fn(() => { this.open(keep.id); this.back = keep.back; requestAnimationFrame(() => { this.el.scrollTop = keep.y; }); });
  }

  close() {
    if (!this.isOpen()) return;
    this.el.classList.remove("open");
    this.el.hidden = true;
    this.page.replaceChildren();
    this.app.onLearn?.(false);
  }

  goBack() {
    const b = this.back.pop();
    if (!b) { this.close(); return; }                                 // (back to wherever it was opened from)
    this.show(b[0]);
    this.el.scrollTop = b[1];
  }

  show(id, detail) {
    this.id = id;
    this.el.scrollTop = 0;
    const [kind, arg] = id.split(":");
    const kids = kind === "home" ? this.home() : kind === "atlas" ? this.atlas() : kind === "cloud" ? this.cloud(arg) : kind === "maps" ? this.maps() : kind === "words" ? this.words(detail) : kind === "game" ? this.game() : PAGE.has(kind) ? this.topic(PAGE.get(kind)) : this.home();
    this.page.replaceChildren(...kids);
  }

  bar(title) {
    return h("div", { class: "ln-bar" }, h("button", { class: "btn sm", onclick: () => this.goBack() }, h("span", { html: icon("left", 16) }), "Back"), h("b", {}, title));
  }
  link(id, title, sub, art) {
    return h("button", { class: "ln-card", onclick: () => this.open(id) }, h("span", { class: "pic", html: art }), h("span", { class: "tx" }, h("b", {}, title), h("small", {}, sub)));
  }

  home() {
    const sky = this.app.sky?.cur?.head?.layers || [];
    return [
      h("header", { class: "ln-hero" }, h("div", {}, h("h1", {}, "Learn the weather"), h("p", {}, "Short lessons with moving pictures. Plain words, the proper names, no math, and each one ends at the real thing."))),
      h("section", {}, h("h2", {}, "Name that cloud"), h("div", { class: "ln-strip" }, ...ORDER.map((g) => h("button", { class: "ln-cloud", title: CLOUDS[g].like, onclick: () => this.open(`cloud:${g}`) }, h("span", { class: "pic", html: cloudPic(g, { small: true, alt: "" }) }), h("b", {}, CLOUDS[g].name), h("small", {}, sky.some((l) => l.genus === g) ? "In your sky now" : CLOUDS[g].like))),),
        h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => this.open("game") }, h("span", { html: icon("spark", 16) }), "Test yourself"), h("button", { class: "btn", onclick: () => this.open("atlas") }, "The whole atlas"))),
      h("section", {}, h("h2", {}, "How weather works"), h("div", { class: "ln-grid" }, ...TOPICS.map((t) => this.link(t.id, t.title, t.sub, sceneArt(t.scene))))),
      h("section", {}, h("h2", {}, "Look things up"), h("div", { class: "ln-two" },
        h("button", { class: "ln-row", onclick: () => this.open("maps") }, h("span", { class: "ic", html: icon("layers", 22) }), h("span", { class: "tx" }, h("b", {}, "Every map, explained"), h("small", {}, "What it shows, how to read it, when to use it")), h("span", { html: icon("right", 18) })),
        h("button", { class: "ln-row", onclick: () => this.open("words") }, h("span", { class: "ic", html: icon("book", 22) }), h("span", { class: "tx" }, h("b", {}, "Weather words"), h("small", {}, "From air mass to wind shear, in a line or two each")), h("span", { html: icon("right", 18) })),
        h("button", { class: "ln-row", onclick: () => { this.close(); this.app.startTour(); } }, h("span", { class: "ic", html: icon("help", 22) }), h("span", { class: "tx" }, h("b", {}, "Show me around Mammatus"), h("small", {}, "A one-minute tour of the app")), h("span", { html: icon("right", 18) })))),
    ];
  }

  tryButtons(list) {
    const app = this.app;
    return h("div", { class: "ln-try" }, h("b", {}, "Now see it for real"), h("div", { class: "row" }, ...list.filter((t) => (!t.map || hasMap(app, t.map)) && (!t.where || hasMap(app, WHERE[t.where].map)) && (!(t.want || t.find) || app.skies.on)).map((t, i) => h("button", { class: `btn${i ? "" : " primary"}`, onclick: () => {
      if (t.page) { this.open(t.page); return; }
      if (t.want) { this.leaveFor((back) => app.wantSky(t.want, back)); return; }
      if (t.find) { this.goFind(t.find); return; }
      if (t.where) { this.leaveFor((back) => app.showWhere(t.where, back)); return; }
      if (t.sky) { const p = app.homePlace(); this.close(); app.openSky(p, t.sky === true ? {} : { moment: t.sky }); return; }
      this.close();
      if (t.map) { app.go("map"); app.showMap(t.map); }
      else if (t.layer === "fronts") { app.go("map"); app.savePref("fronts", true); app.setFronts(true); }
      else if (t.source) { app.go("map"); app.picker.toggle(true, "source"); }
      else if (t.tab) app.openForecast(t.tab);
    } }, t.label))));
  }

  topic(t) {
    const i = TOPICS.indexOf(t), next = TOPICS[(i + 1) % TOPICS.length];
    return [this.bar("Learn"), h("article", { class: "ln-topic" }, h("div", { class: "stage", html: sceneArt(t.scene) }), h("h1", {}, t.title), ...t.body.flatMap(([a, b]) => [h("h3", {}, a), h("p", {}, b)]),
      this.tryButtons(t.tryIt || []), h("button", { class: "ln-next", onclick: () => this.open(next.id) }, h("small", {}, "Next"), h("b", {}, next.title), h("span", { html: icon("right", 18) })))];
  }

  atlas() {
    const band = (name, note, ids) => h("section", {}, h("h2", {}, name, h("small", {}, note)), h("div", { class: "ln-grid" }, ...ids.map((g) => this.link(`cloud:${g}`, (CLOUDS[g] || MAMMATUS).name, (CLOUDS[g] || MAMMATUS).like, cloudPic(g, { alt: "" })))));
    return [this.bar("Learn"), h("h1", {}, "Cloud atlas"), h("p", { class: "lead" }, "The ten kinds of cloud, called genera, sorted by where they live, plus three more everyone should know: cumulus congestus, fog and mammatus. The names are those of the International Cloud Atlas. Each page can take you to a real one, wherever on Earth it stands right now. In the Sky you can tap any cloud to find out which it is."),
      band("High", "above 20,000 feet, mostly ice", ["Ci", "Cs", "Cc"]), band("Middle", "6,500 to 20,000 feet", ["Ac", "As"]), band("Low", "below 6,500 feet", ["Cu", "Sc", "St", "Fg"]), band("Through all of them", "tall or deep", ["TCu", "Cb", "Ns"]), band("One more", "the one this app is named after", ["mammatus"]),
      h("p", { class: "note" }, "The pictures were made with the Sky view, from made-up weather over real places. Ground: Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0.")];
  }

  cloud(g) {
    const c = CLOUDS[g] || (g === "mammatus" ? MAMMATUS : null);
    if (!c) return this.atlas();
    const i = ORDER.indexOf(g), n = ORDER[(i + 1) % ORDER.length], f = this.finder(g);
    return [this.bar("Cloud atlas"), h("article", { class: "ln-topic" }, h("div", { class: "stage cloud" }, h("span", { class: "pic", html: cloudPic(g) }), f?.button), f?.line, h("h1", {}, c.name), h("p", { class: "lead" }, `${c.like} · ${c.height}`),
      h("h3", {}, "What it is"), h("p", {}, c.what), h("h3", {}, "What it means for your day"), h("p", {}, c.day), h("h3", {}, "Worth knowing"), h("p", {}, c.fun),
      this.tryButtons([{ label: "The sky over you", sky: true }, { label: "Test yourself", page: "game" }]),
      h("button", { class: "ln-next", onclick: () => this.open(`cloud:${n}`) }, h("small", {}, "Next cloud"), h("b", {}, CLOUDS[n].name), h("span", { html: icon("right", 18) })))];
  }

  // ---------------------------------------------------------------- where one stands right now
  // The button on the picture, and the line under it that says beforehand what it will do. The server counts the whole
  // planet's clouds, so there nearly always is one.
  finder(kind) {
    const app = this.app;
    if (!app.skies.on) return null;
    let go = () => this.goFind(kind, button);
    const words = h("b", {}, "Find one now"), button = h("button", { class: "btn primary find", onclick: () => go() }, h("span", { html: icon("balloon", 18) }), words), line = h("p", { class: "find-line num", "aria-live": "polite" }, "Looking over the whole planet…");
    const place = (s) => `${s.name[0].toLowerCase()}${s.name.slice(1)}${s.country ? `, ${s.country}` : ""}`;
    const none = () => { button.remove(); line.textContent = "None anywhere for the next two days. It is a rare one."; };
    app.skies.find(kind).then((r) => {
      const n = r.spots.length;
      if (r.where === "day" && n) { line.textContent = `Right now ${place(r.spots[0])}${n > 1 ? `, and ${n - 1} more place${n > 2 ? "s" : ""}` : ""}.`; return null; }
      line.textContent = n ? "Only on the night side of the Earth just now. Looking ahead…" : "None in the sky just now. Looking ahead…";
      return app.skies.ahead(kind).then((s) => {
        if (!s) { if (!n) none(); else line.textContent = "Only on the night side of the Earth just now."; return; }
        const at = new Date(s.at * 1000), tz = zoneOf(s);
        words.textContent = "Go there then";
        line.textContent = `${n ? "Only on the night side just now." : "None just now."} The next in daylight: ${dayName(at, tz)} ${clock(at, tz)}, ${place(s)}.`;
        go = () => this.leaveFor((back) => app.seekCloud(kind, [s], 0, back));
      });
    }).catch(() => { line.textContent = "Couldn't look just now. Try again in a minute."; });
    return { button, line };
  }
  async goFind(kind, button = null) {
    button?.classList.add("busy");
    try {
      const r = await this.app.skies.find(kind);
      let spots = r.spots;
      if (!spots.length) { const s = await this.app.skies.ahead(kind); if (s) spots = [s]; }
      if (!spots.length) { toast("None anywhere just now", { body: "And none for the next two days. It is a rare one." }); return; }
      if (this.isOpen()) this.leaveFor((back) => this.app.seekCloud(kind, spots, 0, back)); else this.app.seekCloud(kind, spots);
    } catch (err) { toastError(err, "Couldn't look for one"); } finally { button?.classList.remove("busy"); }
  }

  maps() {
    const app = this.app;
    const item = (key) => {
      const i = key.startsWith("sat:") ? mapInfo({ type: "sat", product: key.slice(4) }, app.catalog) : MAPS[key];
      if (!i) return null;
      return h("div", { class: "ln-map" }, h("i", { class: "sw", style: { background: swatchOf(app, key) } }), h("div", {}, h("b", {}, nameOf(app, key), i.short ? h("small", {}, i.short) : null), h("p", {}, i.read), i.use ? h("p", { class: "note" }, `Good for: ${i.use}`) : null),
        h("button", { class: "btn sm", onclick: () => (whereOn(key) ? this.leaveFor((back) => app.showWhere(whereOn(key), back)) : (this.close(), app.go("map"), app.showMap(key))) }, whereOn(key) ? "Show me where" : "Show"));
    };
    return [this.bar("Learn"), h("h1", {}, "Every map, explained"), h("section", {}, h("h2", {}, "Right now, as measured"), ...["radar", "aurora", ...app.catalog.satellite.map((s) => `sat:${s.id}`)].filter((k) => hasMap(app, k)).map(item)),
      ...GROUPS.map((g) => h("section", {}, h("h2", {}, g.name), ...g.maps.flatMap((k) => kinOf(app, k)).map(item)))];
  }

  words(detail) {
    const list = h("dl", { class: "ln-words" }), filter = h("input", { class: "input", type: "search", placeholder: "Find a word", "aria-label": "Find a word", value: detail || "" });
    const draw = () => { const q = filter.value.trim().toLowerCase(); list.replaceChildren(...WORDS.filter(([w, d]) => !q || w.toLowerCase().includes(q) || d.toLowerCase().includes(q)).sort((a, b) => a[0].localeCompare(b[0])).flatMap(([w, d]) => [h("dt", {}, w), h("dd", {}, d, whereOfWord(w) ? h("button", { class: "link", onclick: () => this.leaveFor((back) => this.app.showWhere(whereOfWord(w), back)) }, "Show me where") : null)])); };
    filter.addEventListener("input", draw);
    draw();
    return [this.bar("Learn"), h("h1", {}, "Weather words"), filter, list];
  }

  // which cloud is this? five of them, four answers each
  game() {
    const pick = (list, n) => { const a = [...list], out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]); return out; };
    const asked = pick(ORDER.filter((g) => g !== "Fg"), 5), box = h("article", { class: "ln-topic game" });
    let at = 0, score = 0;
    const round = () => {
      if (at >= asked.length) {
        box.replaceChildren(h("h1", {}, `${score} out of ${asked.length}`), h("p", { class: "lead" }, score === asked.length ? "Every one of them. You could work at a weather station." : score >= 3 ? "Good eye. The high ones are the tricky ones." : "They are hard to tell apart at first. Have a look at the atlas and try again."),
          h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => this.show("game") }, "Play again"), h("button", { class: "btn", onclick: () => this.open("atlas") }, "Cloud atlas")));
        return;
      }
      const g = asked[at], options = pick([g, ...pick(ORDER.filter((x) => x !== g), 3)], 4), say = h("p", { class: "say", "aria-live": "polite" });
      const buttons = options.map((o) => h("button", { class: "opt", onclick: (e) => {
        if (box.dataset.done) return;
        box.dataset.done = "1";
        const ok = o === g;
        if (ok) score++;
        e.currentTarget.classList.add(ok ? "yes" : "no");
        buttons[options.indexOf(g)].classList.add("yes");
        say.textContent = `${ok ? "Yes!" : `That's ${CLOUDS[g].name.toLowerCase()}: ${CLOUDS[g].like[0].toLowerCase()}${CLOUDS[g].like.slice(1)}.`} ${CLOUDS[g].fun}`;
        next.hidden = false; next.focus();
      } }, h("b", {}, CLOUDS[o].name), h("small", {}, CLOUDS[o].like)));
      const next = h("button", { class: "btn primary", hidden: true, onclick: () => { at++; delete box.dataset.done; round(); } }, at === asked.length - 1 ? "How did I do?" : "Next one");
      box.replaceChildren(h("div", { class: "stage cloud", html: cloudPic(g, { alt: "A cloud" }) }), h("h1", {}, "Which cloud is this?"), h("small", { class: "note" }, `${at + 1} of ${asked.length}`), h("div", { class: "answers" }, ...buttons), say, next);
    };
    round();
    return [this.bar("Learn"), box];
  }
}
