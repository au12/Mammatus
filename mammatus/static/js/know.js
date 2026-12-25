// What everything in Mammatus is, in plain words: the clouds, every map, and the ideas behind them. The Sky
// view's cards, the map's legend and tap card, the map list, the search and the Learn pages all read from here,
// so a thing is explained the same way wherever you meet it.

// ------------------------------------------------------------------ clouds
// nick: what you'd call it without a book. what: what it is. day: what it means for your day. fun: worth knowing.
export const CLOUDS = {
  Cu: { name: "Cumulus", nick: "Fair-weather puffs", height: "low",
    what: "Heaps of cloud riding on bubbles of warm air. The flat base is where the rising air gets cool enough for its moisture to turn into droplets, so they all start at the same height.",
    day: "Good weather. If they stay small, no rain. If they keep growing taller through the afternoon, watch for showers.",
    fun: "A middling cumulus holds a few hundred tons of water. It stays up because its droplets are so tiny that they fall slower than the air rises." },
  TCu: { name: "Towering cumulus", nick: "Growing towers", height: "low, growing tall",
    what: "Cumulus that keeps climbing because the air around it is unstable: a rising bubble stays warmer than its surroundings and goes on rising.",
    day: "Showers are possible underneath. Some of these grow into thunderstorms within the hour.",
    fun: "The crisp, cauliflower edges mean it is still made of liquid drops. When the top goes smooth and fuzzy, it has turned to ice: a thunderstorm is being born." },
  Cb: { name: "Cumulonimbus", nick: "Thunderstorm", height: "from low to the top of the weather",
    what: "A thunderstorm cloud, reaching from near the ground to where jets cruise. At the top it hits a lid of warmer air and spreads out into a flat anvil.",
    day: "Lightning, downpours and gusts; the big ones bring hail. If you can hear thunder, go indoors.",
    fun: "Mammatus, the clouds this app is named after, hang from the underside of the anvil like pouches." },
  St: { name: "Stratus", nick: "Low gray blanket", height: "low",
    what: "A flat, gray sheet with hardly any shape. It forms when a whole layer of moist air is cooled from below or lifted gently.",
    day: "Dull and damp, with drizzle at most. In summer it often burns off by midday.",
    fun: "Fog is a stratus cloud that is touching the ground." },
  Sc: { name: "Stratocumulus", nick: "Lumpy low cloud", height: "low",
    what: "Low heaps and rolls joined into a layer, with darker and brighter patches and often some blue between them.",
    day: "Mostly dry, now and then a sprinkle or a few flurries.",
    fun: "The most common cloud on Earth: it covers about a fifth of the oceans at any moment." },
  Ns: { name: "Nimbostratus", nick: "Rain blanket", height: "low to middle",
    what: "A thick, dark layer that rains or snows steadily. It is so deep that you can't tell where the sun is.",
    day: "Take the umbrella. The rain is steady rather than hard, and can last for hours.",
    fun: "Usually the arrival of a warm front, where warm air slides up over cold air across hundreds of miles." },
  Ac: { name: "Altocumulus", nick: "Mackerel sky", height: "middle",
    what: "Rows and patches of small cloudlets at middle heights, like a flock of sheep.",
    day: "Dry for now. On a warm, humid summer morning they hint that storms may come later.",
    fun: "Hold out your hand: if a cloudlet is about as wide as your thumbnail, it is altocumulus. Smaller, and it is cirrocumulus." },
  As: { name: "Altostratus", nick: "Frosted-glass sky", height: "middle",
    what: "A gray or bluish sheet at middle heights. The sun shows through as a dim, blurry disc with no shadow under your feet.",
    day: "Often comes a few hours ahead of steady rain or snow.",
    fun: "If the sun has a ring around it, the cloud is higher and icy (cirrostratus). Altostratus has no ring." },
  Ci: { name: "Cirrus", nick: "Wispy mares' tails", height: "high",
    what: "Thin streaks of ice crystals, falling slowly and combed out by strong wind five to eight miles up.",
    day: "Fair weather today. If they thicken and spread over the sky, rain may follow in a day or so.",
    fun: "The hooks point to where the crystals started to fall. The tails are snow that never reaches the ground." },
  Cs: { name: "Cirrostratus", nick: "Milky veil", height: "high",
    what: "A thin, white veil of ice crystals across the whole sky, sometimes noticed only by the ring it puts round the sun or moon.",
    day: "Often means rain or snow within 12 to 24 hours.",
    fun: "The ring is always 22 degrees from the sun: about a hand's span at arm's length. It comes from light bending through six-sided ice crystals." },
  Cc: { name: "Cirrocumulus", nick: "Fish scales", height: "high",
    what: "Tiny ripples and grains high up, made of ice or of water far below freezing that hasn't frozen yet.",
    day: "Fair, for now. Often a sign of change on the way.",
    fun: "One of the rarest clouds, and short-lived: look up now, it may be gone in ten minutes." },
  Fg: { name: "Fog", nick: "Cloud on the ground", height: "on the ground",
    what: "A cloud you can walk through: droplets so thick that you can't see half a mile.",
    day: "Slow down on the road. Morning fog usually lifts an hour or two after sunrise.",
    fun: "Valley fog is cold, heavy air that has drained downhill overnight and filled the valley like water." },
};
export const PHASE = { liquid: "Water droplets", mixed: "Water droplets and ice crystals", ice: "Ice crystals" };

// ------------------------------------------------------------------ maps
// name: plain name. short: one line for lists. read: how to read the map. use: when to reach for it.
// learn: the Learn page that goes deeper. pro: the forecaster's name, when it differs.
export const MAPS = {
  t2m: { name: "Temperature", short: "How warm the air is", read: "Warm colors are warm air, cool colors are cold. The white line is freezing.", use: "Everyday planning, frost, and where a front is: colors change sharply across one.", learn: "fronts" },
  d2m: { name: "Muggy or dry", pro: "Dewpoint", short: "How humid it feels", read: "Dewpoint is how far the air would have to cool before dew forms. Greens are humid, browns are dry. Above 65 °F feels sticky, above 70 °F oppressive.", use: "A better guide to comfort than humidity in percent, and to storm fuel in spring and summer.", learn: "moisture" },
  rh2m: { name: "Relative humidity", pro: "Humidity", short: "How close the air is to full", read: "100 % is air holding all the water vapor it can at its temperature: fog and cloud. Under 25 % is dry enough to matter for fire.", use: "Fog, fire weather, drying laundry.", learn: "moisture" },
  wind10: { name: "Wind", short: "Speed and direction near the ground", read: "Colors show speed, the moving streaks show which way it blows.", use: "Boating, flying a drone, and seeing highs and lows: air spirals in to a low and out of a high.", learn: "pressure" },
  gust: { name: "Wind gusts", short: "The strongest bursts", read: "Gusts are what bend trees and rattle roofs. 45 mph takes down small branches, 60 mph takes down trees and power lines.", use: "Storm days and strong cold fronts.", learn: "pressure" },
  mslp: { name: "The big picture", pro: "Pressure and precipitation", short: "Highs, lows, rain and snow", read: "H is high pressure: sinking air, settled weather. L is low pressure: rising air, cloud and rain. Lines packed closely mean wind.", use: "The best single map for seeing what is coming this week.", learn: "pressure" },
  tcc: { name: "Cloud cover", short: "How much of the sky is cloudy", read: "White is overcast, clear is clear.", use: "Stargazing, photography, solar panels.", learn: "clouds" },
  vis: { name: "Visibility", short: "How far you can see", read: "Bright colors are short distances: fog, heavy snow or smoke.", use: "Driving, flying, and mountain views.", learn: "clouds" },
  refc: { name: "Future radar", pro: "Simulated radar", short: "What radar should look like", read: "Green is light rain, yellow moderate, red heavy, pink may hold hail.", use: "Seeing where showers and storms should be, hour by hour. The exact spots will be off; the pattern is what to trust.", learn: "radar" },
  ptype: { name: "Rain or snow", pro: "Precipitation type", short: "Which kind, and how hard", read: "Green is rain, blue is snow, pink is freezing rain, purple is sleet. Darker is heavier.", use: "Winter storms, when a couple of degrees decide everything.", learn: "winter" },
  qpf: { name: "Total rain", pro: "Total precipitation", short: "Added up since the forecast began", read: "Snow counts too, as the water it melts to. An inch is a good soaking; three inches in a day can flood.", use: "Gardens, flooding, and how wet a storm will be in all.", learn: "models" },
  qpf1: { name: "Rain this hour", pro: "1-hour precipitation", short: "How much falls in one hour", read: "A tenth of an inch in an hour is steady rain; an inch in an hour is a downpour.", use: "Timing the heavy part.", learn: "models" },
  qpf6: { name: "Rain in 6 hours", pro: "6-hour precipitation", short: "The last six hours added up", read: "The hour on the timeline and the five before it.", use: "Following a storm as it moves through.", learn: "models" },
  qpf24: { name: "Rain in 24 hours", pro: "24-hour precipitation", short: "A day added up", read: "The hour on the timeline and the 23 before it.", use: "Comparing one day with another.", learn: "models" },
  snow10: { name: "Snowfall", pro: "Snowfall, 10:1", short: "Assumes an inch of rain is 10 of snow", read: "Snow added up since the forecast began, at the usual ratio.", use: "A first look. Real snow can be half as deep if it is wet, or twice if it is cold and fluffy.", learn: "winter" },
  snowku: { name: "Snowfall, fluff counted", pro: "Snowfall, Kuchera", short: "Colder air makes deeper snow", read: "The same snow, with the depth worked out from how cold the air above is.", use: "Usually the better guess in real cold.", learn: "winter" },
  snownat: { name: "Snowfall, model's own", pro: "Model snowfall", short: "As the model itself counts it", read: "The model's own bookkeeping, with melting and settling included in some models.", use: "Comparing against the other two: agreement means confidence.", learn: "winter" },
  frzr: { name: "Ice", pro: "Freezing rain", short: "Rain that freezes where it lands", read: "A tenth of an inch makes roads and steps dangerous. A quarter inch starts bringing down branches and power lines.", use: "The most dangerous winter weather. Take it seriously.", learn: "winter" },
  snod: { name: "Snow on the ground", pro: "Snow depth", short: "How deep it lies now", read: "Includes snow that was already there.", use: "Skiing, and how cold the nights will get: snow cover makes them colder.", learn: "winter" },
  sbcape: { name: "Storm fuel", pro: "Surface CAPE", short: "Energy for thunderstorms", read: "Under 500 is little, 1,000 to 2,500 is plenty, over 4,000 is extreme. Fuel alone isn't a storm: something has to light it.", use: "Spotting where storms could get strong.", learn: "storms" },
  mlcape: { name: "Storm fuel, steadier", pro: "Mixed-layer CAPE", short: "Averaged over the lowest half mile", read: "The same scale as storm fuel, less fooled by a thin damp layer at the ground.", use: "What forecasters trust most in the afternoon.", learn: "storms" },
  mucape: { name: "Storm fuel, any level", pro: "Most-unstable CAPE", short: "Counts fuel above the ground too", read: "The same scale. High here but low on the other two means storms feeding from above a cool layer.", use: "Night-time and winter thunderstorms.", learn: "storms" },
  srh03: { name: "Storm spin", pro: "0-3 km helicity", short: "How much the wind turns with height", read: "Over 150 can make storms rotate, over 300 strongly.", use: "With storm fuel in the same place: a risk of rotating storms.", learn: "storms" },
  srh01: { name: "Low-level spin", pro: "0-1 km helicity", short: "The same, near the ground", read: "Over 100 with plenty of fuel is a tornado ingredient.", use: "Severe-weather days.", learn: "storms" },
  uh: { name: "Rotating storms", pro: "Updraft helicity", short: "Where the model grows spinning storms", read: "Each streak is the track of a rotating storm in the model. Don't trust the exact line; do trust the neighborhood.", use: "The clearest severe-weather map there is.", learn: "storms" },
  pwat: { name: "Water in the air", pro: "Precipitable water", short: "All the vapor overhead, wrung out", read: "How deep the water would be if every drop of vapor above you fell. Over 1.5 inches, downpours are likely if it storms.", use: "Heavy rain and flooding.", learn: "moisture" },
  h500: { name: "Weather makers aloft", pro: "500 mb vorticity", short: "Spin at 18,000 feet", read: "The lines are the path the wind follows. Bright spots are ripples in it that lift the air and set off storms.", use: "What drives the weather below, days ahead.", learn: "jet" },
  w500: { name: "Steering winds", pro: "500 mb wind", short: "Wind at 18,000 feet", read: "Storms drift roughly the way this wind blows, at about half its speed.", use: "Which way weather will move.", learn: "jet" },
  t850: { name: "Air mass", pro: "850 mb temperature", short: "Temperature at 5,000 feet", read: "Above the day's ups and downs, so it shows the air mass itself. The dashed line is freezing: near it, rain can turn to snow.", use: "Heat waves, cold snaps, and rain or snow.", learn: "fronts" },
  jet250: { name: "Jet stream", pro: "250 mb jet", short: "Fast wind at 34,000 feet", read: "The river of fast wind that marks the edge between cold and warm air. Storms form along it.", use: "The pattern for the coming week, and how bumpy a flight may be.", learn: "jet" },
  rh700: { name: "Mid-level moisture", pro: "700 mb humidity", short: "Damp or dry at 10,000 feet", read: "Green is where cloud and rain can form, brown is dry air.", use: "How wide a storm's cloud and rain will reach.", learn: "moisture" },
  thick: { name: "Cold or warm column", pro: "Thickness and pressure", short: "The rain-snow line, the classic way", read: "Warm air takes more room, so the depth of a layer tells its temperature. The blue line (540) is the old rule of thumb for rain or snow.", use: "A quick look at where cold air sits.", learn: "winter" },
  radar: { name: "Radar now", pro: "MRMS radar", short: "Rain and snow, measured", read: "Real echoes from the US radar network, a few minutes old. Green is light, red is heavy, pink may hold hail.", use: "What is falling right now, and which way it is moving.", learn: "radar" },
};
const SAT = {
  globalvis: { name: "Satellite, by daylight", short: "What you'd see from up there", read: "An ordinary picture: white clouds, blue sea, brown land. The half of the world where it is night is dark.", use: "The texture of storms, fog in valleys, smoke from fires.", learn: "satellite" },
  globalwv: { name: "Water vapor from space", short: "Rivers of damp and dry air", read: "White and blue are damp air 4 to 6 miles up, brown is dry. Even where there is no cloud you can see the air flowing.", use: "Following the jet stream and dry air feeding into storms.", learn: "satellite" },
  globalir: { name: "Satellite, day and night", short: "Clouds by their warmth", read: "The camera sees heat, not light, so it works at night. The colder the top, the taller the cloud, and the brighter it is drawn.", use: "Clouds anywhere in the world, right now.", learn: "satellite" },
};
export function mapInfo(src, catalog) {
  if (!src) return null;
  if (src.type === "radar") return MAPS.radar;
  if (src.type === "sat") {
    const s = catalog?.satellite?.find((x) => x.id === src.product);
    return SAT[src.product] || { name: s?.name || "Satellite", short: "Clouds from space", read: s?.desc || "What weather satellites see from 22,000 miles up.", use: "Clouds, storms and smoke, right now.", learn: "satellite" };
  }
  const p = catalog?.products?.find((x) => x.id === src.product);
  return MAPS[src.product] || (p ? { name: p.name, short: p.desc, read: p.desc, use: "", learn: "models" } : null);
}

// The map groups, in the order a beginner reaches for them
export const GROUPS = [
  { id: "everyday", name: "Everyday", maps: ["t2m", "ptype", "refc", "wind10", "gust", "tcc", "d2m", "rh2m", "vis"] },
  { id: "rain", name: "Rain, added up", maps: ["qpf", "qpf1", "qpf6", "qpf24"] },
  { id: "winter", name: "Snow and ice", maps: ["snow10", "snowku", "snownat", "frzr", "snod"] },
  { id: "storms", name: "Thunderstorms", maps: ["sbcape", "mlcape", "mucape", "uh", "srh03", "srh01", "pwat"] },
  { id: "aloft", name: "High above", maps: ["mslp", "jet250", "w500", "h500", "t850", "rh700", "thick"] },
];

// ------------------------------------------------------------------ a value in plain words
const pick = (v, steps) => { let out = steps[0][1]; for (const [lim, txt] of steps) if (v >= lim) out = txt; return out; };
const F = (k) => (k - 273.15) * 9 / 5 + 32;
const MPH = 2.23694;
// kind: the colour map's unit; v in the server's units
export function inWords(kind, v, product = "") {
  if (v == null || !Number.isFinite(v)) return "";
  switch (kind) {
    case "refl": return pick(v, [[-99, "Nothing falling"], [5, "A few drops at most"], [20, "Light rain"], [30, "Steady rain"], [40, "Heavy rain"], [50, "A downpour, maybe with hail"], [60, "Hail is likely"]]);
    case "temp": return product === "d2m"
      ? pick(F(v), [[-200, "Very dry air"], [30, "Dry air"], [50, "Comfortable"], [60, "Getting humid"], [65, "Sticky"], [70, "Muggy"], [75, "Oppressively humid"]])
      : product === "t850" ? pick(v - 273.15, [[-200, "Deep cold overhead"], [-10, "Cold air mass"], [0, "Cool air mass"], [10, "Mild air mass"], [18, "Hot air mass"]])
        : pick(F(v), [[-200, "Dangerously cold"], [0, "Bitterly cold"], [20, "Very cold"], [32, "Chilly, above freezing"], [50, "Cool: a jacket"], [62, "Mild"], [72, "Warm"], [84, "Hot"], [95, "Very hot"], [105, "Dangerously hot"]]);
    case "wind": return pick(v * MPH, product === "jet250" || product === "w500"
      ? [[0, "Light for this height"], [50, "A steady flow"], [90, "The jet stream"], [140, "A very strong jet"]]
      : [[0, "Calm"], [4, "A light breeze"], [13, "Breezy: leaves and flags move"], [19, "Windy: small trees sway"], [31, "Strong: hard to hold an umbrella"], [39, "Near gale: twigs break"], [55, "Damaging wind"], [74, "Hurricane force"]]);
    case "precip": return pick(v / 25.4, [[-1, "Dry"], [0.01, "Barely wet"], [0.1, "Light"], [0.5, "A good soaking"], [1.5, "Very wet"], [3, "Flooding is possible"], [6, "Serious flooding is possible"]]);
    case "snow": return pick(v / 25.4, [[-1, "No snow"], [0.1, "A dusting"], [1, "Enough to shovel"], [4, "A good snowfall"], [8, "A big snowstorm"], [16, "Crippling snow"]]);
    case "cape": return pick(v, [[0, "Hardly any storm fuel"], [300, "A little storm fuel"], [1000, "Plenty of storm fuel"], [2500, "Strong storms possible"], [4000, "Extreme storm fuel"]]);
    case "srh": return pick(Math.abs(v), [[0, "Little spin"], [100, "Some spin"], [200, "Storms could rotate"], [350, "Strong spin"]]);
    case "vis": return pick(v / 1609.34, [[0, "Dense fog"], [0.3, "Foggy"], [1, "Poor"], [3, "Hazy"], [6, "Good"], [10, "Clear"]]);
    case "pwat": return pick(v / 25.4, [[0, "Dry air"], [0.6, "Average"], [1.1, "Moist"], [1.6, "Downpours possible"], [2.1, "Tropical: flooding rain possible"]]);
    case "pct": return product === "tcc" ? sky(v)
      : pick(v, [[0, "Very dry"], [25, "Dry"], [40, "Comfortable"], [65, "Damp"], [90, "Close to fog"]]);
    default: return "";
  }
}
export const sky = (pct) => pick(pct, [[0, "Clear"], [12, "Mostly clear"], [35, "Partly cloudy"], [65, "Mostly cloudy"], [90, "Overcast"]]);

// ------------------------------------------------------------------ glossary
export const WORDS = [
  ["Forecast model", "A computer simulation of the atmosphere. It starts from today's measurements and works out, step by step, what the air should do next."],
  ["Run", "One complete forecast from a model. New ones start every hour (HRRR) or every six (GFS, ECMWF)."],
  ["HRRR", "The US model with the finest detail: 3 km squares, refreshed every hour, out to 18 or 48 hours. Best for today's storms."],
  ["RRFS", "NOAA's newer high-detail model for North America, being readied to take over from the HRRR."],
  ["GFS", "The US global model: 16 days ahead, in coarser squares of about 25 km."],
  ["ECMWF", "The European global model, on the whole the most accurate beyond a couple of days."],
  ["AIFS", "ECMWF's model that learned from forty years of weather instead of solving the physics."],
  ["Dewpoint", "The temperature at which dew would form. The higher it is, the more water is in the air and the stickier it feels."],
  ["Front", "The line where one air mass pushes another aside. Weather happens along it."],
  ["High (H)", "High pressure: air sinks, warms and dries. Settled weather."],
  ["Low (L)", "Low pressure: air flows in and rises, making cloud and rain."],
  ["Isobar", "A line joining places with the same pressure. Close together means windy."],
  ["CAPE", "Storm fuel: how much energy a rising bubble of air would gain."],
  ["Helicity", "How much the wind twists with height, which can set a storm spinning."],
  ["Radar echo", "Radar pulses bounce off raindrops and snowflakes. The stronger the echo (dBZ), the harder it is raining."],
  ["dBZ", "The unit of radar echoes. 20 is light rain, 40 heavy, 60 hail."],
  ["Jet stream", "A river of fast wind about seven miles up that steers storms."],
  ["Trough and ridge", "Dips and humps in the wind high above. Troughs bring unsettled weather, ridges bring calm."],
  ["Virga", "Rain or snow that dries up before it reaches the ground: gray streaks under a cloud."],
  ["Inversion", "Warm air lying on top of cold: a lid that traps fog, smoke and cold."],
  ["Sounding", "A measurement of temperature, moisture and wind from the ground up, by weather balloon or taken from a model."],
  ["Watch and warning", "A watch means the ingredients are there: be ready. A warning means it is happening or about to: act now."],
  ["Chance of rain", "A 30 % chance means that on 3 days out of 10 like this one, it rains at your place."],
  ["UTC or Zulu (z)", "The one clock all forecasters use. 00z is 7 PM Eastern in winter and 8 PM in summer."],
  ["Air mass", "A body of air, often as wide as a country, that is equally warm and equally damp all through."],
  ["Anvil", "The flat top of a thunderstorm, spread out by the wind up there. It is made of ice."],
  ["Ceiling", "The height of the lowest cloud that covers more than half of the sky. Pilots plan by it."],
  ["Feels like", "What the temperature does to bare skin: wind makes cold air feel colder, dampness makes hot air feel hotter."],
  ["Freezing level", "The height where the air drops to 32 °F. Most rain began as snow above it."],
  ["Gust", "A burst of wind lasting a few seconds. It is the gusts that break branches, not the average."],
  ["Hail", "Ice that grew while a storm's rising air held it up. The stronger the storm, the bigger the stones."],
  ["Kuchera ratio", "A way to get snow depth from how warm the air above is, instead of always counting ten to one."],
  ["Lake-effect snow", "Cold air crossing a warm lake picks up water and drops it as narrow, heavy bands of snow on the far shore."],
  ["Lapse rate", "How quickly the air cools with height. The quicker, the more restless the air and the taller the clouds."],
  ["Mammatus", "Soft pouches hanging under a storm's anvil. Rare, harmless in themselves, and where this app got its name."],
  ["Nowcast", "A forecast for the next hour or two, made mostly from what radar shows."],
  ["Precipitable water", "All the water in the air above you, as if it were squeezed out into a puddle. Past an inch and a half, downpours are possible."],
  ["Squall line", "Thunderstorms shoulder to shoulder in a long line, often with a gust of wind ahead of the rain."],
  ["Supercell", "A thunderstorm whose rising air spins. It can last for hours, and most big tornadoes come from one."],
  ["Vorticity", "Spin in the air a few miles up. Air tends to rise just ahead of a patch of it, and rising air makes weather."],
  ["Wind chill", "How cold wind makes bare skin feel. It can't freeze water that the air alone wouldn't."],
  ["Wind shear", "Wind that changes speed or direction with height. It keeps a storm's rain out of its rising air, so the storm lasts."],
];
