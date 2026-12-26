// What everything in Mammatus is, by its true name and in plain words: the clouds, every map, and the ideas behind them.
// The Sky view's cards, the map's legend and tap card, the map list, the search and the Learn pages all read from here,
// so a thing has the same name and the same explanation wherever you meet it. The name shown first is always the one
// meteorologists use (for clouds, the International Cloud Atlas); what people call it at home stands beside it.

// ------------------------------------------------------------------ clouds
// name: its scientific name. like: what it looks like, in a few words. what: what it is. day: what it means for your day.
// fun: worth knowing. also: other names people look for.
export const CLOUDS = {
  Cu: { name: "Cumulus", like: "White heaps with flat bases", height: "low", also: ["fair-weather cloud", "puffy", "heap cloud"],
    what: "Heaps of cloud riding on bubbles of warm air, called thermals. The flat base is where the rising air gets cool enough for its moisture to condense into droplets, so they all start at the same height.",
    day: "Good weather. If they stay small (cumulus humilis), no rain. If they keep growing taller through the afternoon (mediocris, then congestus), watch for showers.",
    fun: "A middling cumulus holds a few hundred tons of water. It stays up because its droplets are so tiny that they fall slower than the air rises." },
  TCu: { name: "Cumulus congestus", like: "Towering cumulus, still growing", height: "low, growing tall", also: ["towering cumulus", "tcu"],
    what: "Cumulus that keeps climbing because the air around it is unstable: a rising bubble stays warmer than its surroundings and goes on rising. Congestus is Latin for piled up. Pilots call it towering cumulus.",
    day: "Showers are possible underneath. Some of these grow into cumulonimbus, thunderstorms, within the hour.",
    fun: "The crisp, cauliflower edges mean it is still made of liquid drops. When the top goes smooth and fuzzy, it has turned to ice: a cumulonimbus is being born." },
  Cb: { name: "Cumulonimbus", like: "The thunderstorm cloud", height: "from low to the top of the weather", also: ["thunderstorm", "thunderhead", "storm cloud", "anvil"],
    what: "The cloud of every thunderstorm, reaching from near the ground to where jets cruise. At the top it meets the tropopause, where the air stops getting colder with height, and spreads out into a flat anvil, the incus.",
    day: "Lightning, downpours and gusts; the big ones bring hail. If you can hear thunder, go indoors.",
    fun: "Mammatus, the clouds this app is named after, hang from the underside of the anvil like pouches." },
  St: { name: "Stratus", like: "A flat, even, gray layer", height: "low", also: ["gray sky", "high fog"],
    what: "A flat, gray sheet with hardly any shape. It forms when a whole layer of moist air is cooled from below or lifted gently.",
    day: "Dull and damp, with drizzle at most. In summer it often burns off by midday.",
    fun: "Fog is a stratus cloud that is touching the ground." },
  Sc: { name: "Stratocumulus", like: "A low layer of lumps and rolls", height: "low", also: ["lumpy low cloud"],
    what: "Low heaps and rolls joined into a layer, with darker and brighter patches and often some blue between them.",
    day: "Mostly dry, now and then a sprinkle or a few flurries.",
    fun: "The most common cloud on Earth: it covers about a fifth of the oceans at any moment." },
  Ns: { name: "Nimbostratus", like: "The dark layer of steady rain", height: "low to middle", also: ["rain cloud", "snow cloud"],
    what: "A thick, dark layer that rains or snows steadily. It is so deep that you can't tell where the sun is.",
    day: "Take the umbrella. The rain is steady rather than hard, and can last for hours.",
    fun: "Usually the arrival of a warm front, where warm air slides up over cold air across hundreds of miles." },
  Ac: { name: "Altocumulus", like: "Small cloudlets at middle heights", height: "middle", also: ["mackerel sky", "sheep", "buttermilk sky"],
    what: "Rows and patches of small cloudlets at middle heights, like a flock of sheep. A sky full of such rows is often called a mackerel sky.",
    day: "Dry for now. On a warm, humid summer morning, ones with little turrets (altocumulus castellanus) hint that thunderstorms may come later.",
    fun: "Hold out your hand: if a cloudlet is about as wide as your thumbnail, it is altocumulus. Smaller, and it is cirrocumulus." },
  As: { name: "Altostratus", like: "A gray sheet that blurs the sun", height: "middle", also: ["frosted glass", "watery sun"],
    what: "A gray or bluish sheet at middle heights. The sun shows through as if through frosted glass: a dim, blurry disc, and no shadow under your feet.",
    day: "Often comes a few hours ahead of steady rain or snow.",
    fun: "If the sun has a ring around it, a halo, the cloud is higher and icy: cirrostratus. Altostratus has no halo." },
  Ci: { name: "Cirrus", like: "Wisps of falling ice", height: "high", also: ["mares' tails", "wispy", "feathers"],
    what: "Thin streaks of ice crystals, falling slowly and combed out by strong wind five to eight miles up. The hooked ones, cirrus uncinus, are what people call mares' tails.",
    day: "Fair weather today. If they thicken and spread over the sky, rain may follow in a day or so.",
    fun: "The hooks point to where the crystals started to fall. The tails are snow that never reaches the ground." },
  Cs: { name: "Cirrostratus", like: "A thin veil of ice, often with a halo", height: "high", also: ["halo", "ring around the sun", "ring around the moon", "milky veil"],
    what: "A thin, white veil of ice crystals across the whole sky, sometimes noticed only by the halo it makes: a ring round the sun or moon.",
    day: "Often means rain or snow within 12 to 24 hours.",
    fun: "The halo is always 22 degrees from the sun: about a hand's span at arm's length. It comes from light bending through six-sided ice crystals." },
  Cc: { name: "Cirrocumulus", like: "Fine ripples and grains, high up", height: "high", also: ["mackerel sky", "fish scales"],
    what: "Tiny ripples and grains high up, like the scales of a fish. They are made of ice, or of supercooled water: droplets far below freezing that haven't frozen yet.",
    day: "Fair, for now. Often a sign of change on the way.",
    fun: "One of the rarest clouds, and short-lived: look up now, it may be gone in ten minutes." },
  Fg: { name: "Fog", like: "A cloud that touches the ground", height: "on the ground", also: ["mist", "stratus on the ground"],
    what: "A cloud you can walk through: droplets so thick that you can see less than five eighths of a mile. Thinner than that, it is called mist.",
    day: "Slow down on the road. Morning fog usually lifts an hour or two after sunrise.",
    fun: "Valley fog is cold, heavy air that has drained downhill overnight and filled the valley like water." },
};
// (not a kind of its own, but the one this app is named after: it has a page like the others)
export const MAMMATUS = { name: "Mammatus", like: "Pouches under a storm's anvil", height: "under a cumulonimbus", also: ["mamma", "pouches", "bubble clouds"],
  what: "Soft, sagging pouches on the underside of a cumulonimbus anvil. Cold air full of ice sinks into the drier air below it, and each pouch is one such parcel on its way down. In low sunlight they glow like lanterns.",
  day: "The storm that made them is close by, or has just gone past. They do no harm themselves, but where they hang, lightning isn't far.",
  fun: "Most clouds are made by rising air. Mammatus is made by sinking air, which is why it looks like a cloud turned upside down. The International Cloud Atlas lists it as mamma." };
// the species of a cloud, the second half of its name
export const SPECIES = { humilis: "wider than it is tall", mediocris: "about as tall as it is wide", congestus: "much taller than it is wide", "capillatus incus": "an icy, streaky top spread out into an anvil" };
export const cloudName = (genus, or = "Cloud") => CLOUDS[genus]?.name || or;
// a layer of the sky by its name (the ice a storm has spread out is part of that storm)
export const layerName = (L) => (L.anvil ? "Cumulonimbus anvil" : cloudName(L.genus, L.name));
// the name with its species, where that is known: Cumulus humilis
export const fullName = (L) => { const n = cloudName(L.genus, L.name); return L.anvil ? "Cumulonimbus incus" : L.species && !n.endsWith(L.species) ? `${n} ${L.species}` : n; };
export const ANVIL = { like: "The anvil of a thunderstorm close by",
  what: "The top of a cumulonimbus, spread out by the wind high above and made of ice. The storm itself stands off to one side: incus, the proper name of this part, is Latin for anvil.",
  day: "The storm may pass you by, but its lightning can strike miles away from the rain. If you can hear thunder, go indoors.",
  fun: "An anvil can reach a hundred miles ahead of its storm. Look along its underside for mammatus." };
export const PHASE = { liquid: "Water droplets", mixed: "Water droplets and ice crystals", ice: "Ice crystals" };

// ------------------------------------------------------------------ maps
// name: what meteorologists call it. short: what that is, in one plain line for lists. read: how to read the map.
// use: when to reach for it. learn: the Learn page that goes deeper. also: everyday names people search for.
export const MAPS = {
  t2m: { name: "Temperature", short: "How warm the air is", read: "Warm colors are warm air, cool colors are cold. The white line is freezing.", use: "Everyday planning, frost, and where a front is: colors change sharply across one.", learn: "fronts", also: ["heat", "cold"] },
  d2m: { name: "Dewpoint", short: "How humid it feels, from dry to muggy", read: "Dewpoint is how far the air would have to cool before dew forms. Greens are humid, browns are dry. Above 65 °F feels sticky, above 70 °F oppressive.", use: "A better guide to comfort than humidity in percent, and to instability in spring and summer.", learn: "moisture", also: ["muggy", "humid", "sticky"] },
  rh2m: { name: "Relative humidity", short: "How close the air is to full", read: "100 % is air holding all the water vapor it can at its temperature: fog and cloud. Under 25 % is dry enough to matter for fire.", use: "Fog, fire weather, drying laundry.", learn: "moisture", also: ["damp", "dry air"] },
  wind10: { name: "Wind", short: "Speed and direction near the ground", read: "Colors show speed, the moving streaks show which way it blows.", use: "Boating, flying a drone, and seeing highs and lows: air spirals in to a low and out of a high.", learn: "pressure" },
  gust: { name: "Wind gusts", short: "The strongest bursts", read: "Gusts are what bend trees and rattle roofs. 45 mph takes down small branches, 60 mph takes down trees and power lines.", use: "Storm days and strong cold fronts.", learn: "pressure" },
  mslp: { name: "Pressure and precipitation", short: "The big picture: highs, lows, rain and snow", read: "H is high pressure: sinking air, settled weather. L is low pressure: rising air, cloud and rain. The lines are isobars; packed closely they mean wind.", use: "The best single map for seeing what is coming this week.", learn: "pressure", also: ["isobars", "big picture"] },
  tcc: { name: "Cloud cover", short: "How much of the sky is cloudy", read: "White is overcast, clear is clear.", use: "Stargazing, photography, solar panels.", learn: "clouds" },
  vis: { name: "Visibility", short: "How far you can see", read: "Bright colors are short distances: fog, heavy snow or smoke.", use: "Driving, flying, and mountain views.", learn: "clouds", also: ["fog"] },
  refc: { name: "Simulated radar", short: "What radar should show in the coming hours", read: "Radar reflectivity as the model expects it. Green is light rain, yellow moderate, red heavy, pink may hold hail.", use: "Seeing where showers and thunderstorms should be, hour by hour. The exact spots will be off; the pattern is what to trust.", learn: "radar", also: ["future radar", "composite reflectivity"] },
  ptype: { name: "Precipitation type", short: "Rain, snow, sleet or ice, and how hard", read: "Green is rain, blue is snow, pink is freezing rain, purple is sleet. Darker is heavier.", use: "Winter storms, when a couple of degrees decide everything.", learn: "winter", also: ["rain or snow"] },
  qpf: { name: "Total precipitation", short: "Rain and melted snow, added up", read: "Snow counts too, as the water it melts to. An inch is a good soaking; three inches in a day can flood.", use: "Gardens, flooding, and how wet a storm will be in all.", learn: "models", also: ["rainfall", "total rain", "qpf"] },
  qpf1: { name: "1-hour precipitation", short: "How much falls in one hour", read: "A tenth of an inch in an hour is steady rain; an inch in an hour is a downpour.", use: "Timing the heavy part.", learn: "models", also: ["rain this hour"] },
  qpf6: { name: "6-hour precipitation", short: "The last six hours added up", read: "The hour on the timeline and the five before it.", use: "Following a storm as it moves through.", learn: "models", also: ["rain in 6 hours"] },
  qpf24: { name: "24-hour precipitation", short: "A day added up", read: "The hour on the timeline and the 23 before it.", use: "Comparing one day with another.", learn: "models", also: ["rain in a day"] },
  snow10: { name: "Snowfall", short: "How deep it would lie, counted three ways", read: "New snow added up since the forecast began, ten inches of it for every inch of water (the usual 10:1 snow-to-liquid ratio).", use: "A first look. Real snow can be half as deep if it is wet, or twice if it is cold and fluffy.", learn: "winter", also: ["10:1", "new snow"] },
  snowku: { name: "Snowfall, Kuchera ratio", short: "Colder air makes deeper, fluffier snow", read: "The same snow, with the depth worked out from how cold the air above is.", use: "Usually the better guess in real cold.", learn: "winter" },
  snownat: { name: "Snowfall, model's own", short: "As the model itself counts it", read: "The model's own bookkeeping, with melting and settling included in some models.", use: "Comparing against the other two: agreement means confidence.", learn: "winter" },
  frzr: { name: "Freezing rain", short: "Ice: rain that freezes where it lands", read: "A tenth of an inch makes roads and steps dangerous. A quarter inch starts bringing down branches and power lines.", use: "The most dangerous winter weather. Take it seriously.", learn: "winter", also: ["ice", "black ice", "glaze"] },
  snod: { name: "Snow depth", short: "How deep the snow on the ground lies", read: "Includes snow that was already there.", use: "Skiing, and how cold the nights will get: snow cover makes them colder.", learn: "winter", also: ["snow on the ground"] },
  sbcape: { name: "Surface-based CAPE", short: "Instability: the energy for thunderstorms", read: "Convective available potential energy: the fuel a thunderstorm could burn. Under 1,000 J/kg is weak instability, 1,000 to 2,500 moderate, over 2,500 strong, over 4,000 extreme. Fuel alone isn't a storm: something has to lift the air.", use: "Spotting where storms could get strong.", learn: "storms", also: ["storm fuel", "instability"] },
  mlcape: { name: "Mixed-layer CAPE", short: "The same, for the lowest half mile as a whole", read: "The same scale as surface-based CAPE, less fooled by a thin damp layer at the ground.", use: "What forecasters trust most in the afternoon.", learn: "storms", also: ["storm fuel", "instability"] },
  mucape: { name: "Most-unstable CAPE", short: "The same, for the most unstable air overhead", read: "The same scale. High here but low on the other two means elevated storms, feeding from above a cool layer.", use: "Night-time and winter thunderstorms.", learn: "storms", also: ["storm fuel", "elevated instability"] },
  srh03: { name: "Helicity, 0–3 km", short: "How much the wind turns with height", read: "Storm-relative helicity: the spin a storm can draw from wind that changes with height. Over 150 m²/s² can make storms rotate, over 300 strongly.", use: "With high CAPE in the same place: a risk of rotating storms, supercells.", learn: "storms", also: ["storm spin", "rotation", "shear", "srh"] },
  srh01: { name: "Helicity, 0–1 km", short: "The same, near the ground", read: "Storm-relative helicity in the lowest 3,300 feet. Over 100 m²/s² together with high CAPE is a tornado ingredient.", use: "Severe-weather days.", learn: "storms", also: ["low-level spin", "tornado", "srh"] },
  uh: { name: "Updraft helicity", short: "Where the model grows rotating storms", read: "Each streak is the track of a rotating updraft in the model. Don't trust the exact line; do trust the neighborhood.", use: "The clearest severe-weather map there is.", learn: "storms", also: ["rotating storms", "supercell", "tornado"] },
  pwat: { name: "Precipitable water", short: "All the vapor overhead, wrung out", read: "How deep the water would be if every bit of vapor above you fell as rain. Over 1.5 inches, downpours are likely if it storms.", use: "Heavy rain and flooding.", learn: "moisture", also: ["water in the air", "pwat"] },
  h500: { name: "500 mb vorticity", short: "Spin in the flow, at 18,000 feet", read: "The lines are 500 mb heights, the path the wind follows. Bright spots are vorticity: ripples in that flow that lift the air ahead of them and set off storms.", use: "What drives the weather below, days ahead.", learn: "jet", also: ["trough", "ridge", "shortwave", "weather makers"] },
  w500: { name: "500 mb wind", short: "The steering wind, at 18,000 feet", read: "Storms drift roughly the way this wind blows, at about half its speed.", use: "Which way weather will move.", learn: "jet", also: ["steering wind"] },
  t850: { name: "850 mb temperature", short: "The air mass itself, at 5,000 feet", read: "Above the day's ups and downs, so it shows the air mass itself. The dashed line is freezing: near it, rain can turn to snow.", use: "Heat waves, cold snaps, and rain or snow.", learn: "fronts", also: ["air mass"] },
  jet250: { name: "Jet stream", short: "The 250 mb wind, at 34,000 feet", read: "The river of fast wind that marks the edge between cold and warm air. Storms form along it.", use: "The pattern for the coming week, and how bumpy a flight may be.", learn: "jet", also: ["250 mb wind", "turbulence"] },
  rh700: { name: "700 mb humidity", short: "Damp or dry air at 10,000 feet", read: "Relative humidity. Green is where cloud and rain can form, brown is dry air.", use: "How wide a storm's cloud and rain will reach.", learn: "moisture", also: ["mid-level moisture"] },
  thick: { name: "1000–500 mb thickness", short: "Cold or warm air: the old rain-snow line", read: "Warm air takes more room, so the depth of the layer between two pressures tells its temperature. The blue line (540) is the old rule of thumb for rain or snow.", use: "A quick look at where cold air sits.", learn: "winter", also: ["540 line", "rain-snow line"] },
  aurora: { name: "Aurora", short: "Northern and southern lights, right now", read: "Green is where the aurora can stand overhead: faint at the edge, strong where it turns yellow and pink. From up to 600 miles away it shows low on the horizon. Fainter here where the sky is still too light to see it.", use: "Deciding whether tonight is worth a drive out of town.", learn: "aurora", also: ["northern lights", "southern lights", "aurora borealis", "aurora australis", "auroral oval"] },
  radar: { name: "Radar", short: "Rain and snow, measured minutes ago", read: "Real echoes from the US radar network. Green is light, red is heavy, pink may hold hail.", use: "What is falling right now, and which way it is moving.", learn: "radar", also: ["radar now", "reflectivity", "mrms"] },
};
const SAT = {
  globalvis: { name: "Visible satellite", short: "What you'd see from up there, by daylight", read: "An ordinary picture: white clouds, blue sea, brown land. The half of the world where it is night is dark.", use: "The texture of storms, fog in valleys, smoke from fires.", learn: "satellite", also: ["satellite by daylight"] },
  globalwv: { name: "Water vapor satellite", short: "Rivers of damp and dry air", read: "White and blue are damp air 4 to 6 miles up, brown is dry. Even where there is no cloud you can see the air flowing.", use: "Following the jet stream and dry air feeding into storms.", learn: "satellite" },
  globalir: { name: "Infrared satellite", short: "Clouds by their warmth, day and night", read: "The camera sees heat, not light, so it works at night. The colder the top, the taller the cloud, and the brighter it is drawn.", use: "Clouds anywhere in the world, right now.", learn: "satellite", also: ["satellite day and night"] },
};
export function mapInfo(src, catalog) {
  if (!src) return null;
  if (src.type === "radar" || src.type === "aurora") return MAPS[src.type];
  if (src.type === "sat") {
    const s = catalog?.satellite?.find((x) => x.id === src.product);
    return SAT[src.product] || { name: s?.name || "Satellite", short: "Clouds from space", read: s?.desc || "What weather satellites see from 22,000 miles up.", use: "Clouds, storms and smoke, right now.", learn: "satellite" };
  }
  const p = catalog?.products?.find((x) => x.id === src.product);
  return MAPS[src.product] || (p ? { name: p.name, short: p.desc, read: p.desc, use: "", learn: "models" } : null);
}

// The map groups, in the order a beginner reaches for them
// Maps that say nearly the same: one map in the list, with the choice between them in its legend
export const FAMILIES = [
  { maps: [["qpf", "In all"], ["qpf24", "24 hours"], ["qpf6", "6 hours"], ["qpf1", "1 hour"]] },
  { maps: [["snow10", "10:1"], ["snowku", "Kuchera"], ["snownat", "Model's own"]] },
  { maps: [["sbcape", "Surface"], ["mlcape", "Mixed layer"], ["mucape", "Most unstable"]] },
  { maps: [["srh03", "0–3 km"], ["srh01", "0–1 km"]] },
];
export const familyOf = (key) => FAMILIES.find((f) => f.maps.some(([k]) => k === key)) || null;
export const GROUPS = [
  { id: "everyday", name: "Everyday", maps: ["t2m", "ptype", "refc", "wind10", "gust", "tcc", "d2m", "rh2m", "vis"] },
  { id: "rain", name: "Precipitation, added up", maps: ["qpf"] },
  { id: "winter", name: "Snow and ice", maps: ["snow10", "frzr", "snod"] },
  { id: "storms", name: "Thunderstorms", maps: ["sbcape", "uh", "srh03", "pwat"] },
  { id: "aloft", name: "Pressure and upper air", maps: ["mslp", "jet250", "w500", "h500", "t850", "rh700", "thick"] },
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
    case "cape": return pick(v, [[0, "Stable: hardly any energy for storms"], [300, "Weak instability"], [1000, "Moderate instability"], [2500, "Strong instability"], [4000, "Extreme instability"]]);
    case "srh": return pick(Math.abs(v), [[0, "The wind hardly turns with height"], [100, "The wind turns a little with height"], [200, "Enough for rotating storms"], [350, "Enough for strongly rotating storms"]]);
    case "aurora": return pick(v, [[-1, "None here"], [3, "Hardly any"], [10, "Faint"], [30, "Easy to see"], [60, "Strong"]]);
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
  ["CAPE", "Convective available potential energy: how much energy a rising bubble of air would gain. It is the fuel of thunderstorms, and the usual measure of instability."],
  ["Helicity", "How much the wind turns and strengthens with height, as a moving storm feels it. Plenty of it can set a storm rotating."],
  ["Updraft helicity", "How strongly the rising air in a model's storms rotates. On the map, each streak is the track of one rotating storm."],
  ["Reflectivity", "How strong the radar echo is, in dBZ. Radar pulses bounce off raindrops, snowflakes and hail: 20 is light rain, 40 heavy, 60 hail."],
  ["Jet stream", "A river of fast wind about seven miles up that steers storms."],
  ["Trough and ridge", "Dips and humps in the flow of wind high above. Troughs bring unsettled weather, ridges bring calm."],
  ["Virga", "Rain or snow that dries up before it reaches the ground: gray streaks under a cloud."],
  ["Cumulus, stratus, cirrus", "The three basic shapes of cloud: heaps, layers and wisps of ice. The names of all ten kinds are put together from them, with alto for middle heights and nimbus for rain."],
  ["Instability", "When a bubble of air, once pushed upward, stays warmer than the air around it and keeps on rising. The more unstable the air, the taller the clouds; CAPE puts a number on it."],
  ["Tropopause", "The top of the weather, six to ten miles up, where the air stops getting colder with height. Thunderstorms flatten out into anvils against it."],
  ["Halo", "A ring round the sun or moon, 22 degrees out, made by the ice crystals in cirrostratus. The bright spots beside the sun are sun dogs, or parhelia."],
  ["Aurora", "The northern lights (aurora borealis) and the southern ones (aurora australis): air 60 to 200 miles up, glowing where particles from the sun hit it."],
  ["Kp", "How disturbed the Earth's magnetism is, from 0 to 9. From 5 on it is a geomagnetic storm, and the aurora comes to places that seldom see it."],
  ["Freezing rain", "Rain that falls into a shallow layer of freezing air and turns to clear ice where it lands."],
  ["Sleet", "Snow that melted on its way down and froze again: small pellets of ice that bounce."],
  ["Inversion", "Warm air lying on top of cold: a lid that traps fog, smoke and cold."],
  ["Sounding", "A measurement of temperature, moisture and wind from the ground up, by weather balloon or taken from a model."],
  ["Watch and warning", "A watch means the ingredients are there: be ready. A warning means it is happening or about to: act now."],
  ["Chance of rain", "The probability of precipitation: a 30 % chance means that on 3 days out of 10 like this one, it rains at your place."],
  ["UTC or Zulu (z)", "The one clock all forecasters use. 00z is 7 PM Eastern in winter and 8 PM in summer."],
  ["Air mass", "A body of air, often as wide as a country, that is equally warm and equally damp all through."],
  ["Anvil", "The flat top of a cumulonimbus, spread out by the wind up there and made of ice. Its proper name is incus, Latin for anvil."],
  ["Ceiling", "The height of the lowest cloud that covers more than half of the sky. Pilots plan by it."],
  ["Feels like", "The apparent temperature: wind makes cold air feel colder (wind chill), dampness makes hot air feel hotter (heat index)."],
  ["Freezing level", "The height where the air drops to 32 °F. Most rain began as snow above it."],
  ["Gust", "A burst of wind lasting a few seconds. It is the gusts that break branches, not the average."],
  ["Hail", "Ice that grew while a storm's rising air held it up. The stronger the storm, the bigger the stones."],
  ["Kuchera ratio", "A way to get snow depth from how warm the air above is, instead of always counting ten to one."],
  ["Lake-effect snow", "Cold air crossing a warm lake picks up water and drops it as narrow, heavy bands of snow on the far shore."],
  ["Lapse rate", "How quickly the air cools with height. The quicker, the more restless the air and the taller the clouds."],
  ["Mammatus", "Soft pouches hanging under the anvil of a cumulonimbus. Rare, harmless in themselves, and where this app got its name."],
  ["Nowcast", "A forecast for the next hour or two, made mostly from what radar shows."],
  ["Precipitable water", "All the water in the air above you, as if it were squeezed out into a puddle. Past an inch and a half, downpours are possible."],
  ["Squall line", "Thunderstorms shoulder to shoulder in a long line, often with a gust of wind ahead of the rain."],
  ["Supercell", "A thunderstorm whose rising air rotates (a mesocyclone). It can last for hours, and most big tornadoes come from one."],
  ["Vorticity", "Spin in the air a few miles up. Air tends to rise just ahead of a patch of it, and rising air makes weather."],
  ["Wind chill", "How cold wind makes bare skin feel. It can't freeze water that the air alone wouldn't."],
  ["Wind shear", "Wind that changes speed or direction with height. It keeps a storm's rain out of its rising air, so the storm lasts."],
];
