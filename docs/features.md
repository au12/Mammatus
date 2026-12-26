# Features

[Back to the front page](../README.md)

Mammatus pulls model data straight from NOAA and ECMWF open data, renders it on the GPU over a
realistic Earth (day/night terminator, city lights, atmosphere, stars) that morphs into a flat map as you
zoom in, and adds the tools you actually reach for: multi-model meteograms, skew-T soundings with
hodographs, live radar and satellite, NWS warnings, saved places and real push notifications. It is one
Docker container with a single `/data` volume, built for Unraid behind a reverse proxy, with accounts so
family can use it from anywhere.

There are four places, along the side of the screen or along the bottom of a phone: **Map**, **Forecast**, **Sky**
and **Learn**. The Forecast button wears the weather at your place, so the most common question needs no tap at all.

## The map

- **Five models, one timeline.** HRRR and RRFS (3 km CONUS, hourly), GFS (0.25°, to 16 days), ECMWF IFS and
  AIFS (0.25°, open data). **Best forecast** follows the sharpest model for as long as it reaches and then hands
  over to the global ones; a single model, down to a run, is there to choose. New runs appear automatically; a
  toast offers to load them.
- **32 forecast maps**: temperature, dewpoint, wind with animated flow, gusts, pressure & precipitation type
  with isobars and H/L centers, simulated radar, 1/6/24-h and total precipitation, snowfall at 10:1 and
  **Kuchera** ratios (plus each model's own), freezing rain, snow depth, CAPE (SB/ML/MU), helicity,
  updraft helicity, PWAT, 500 mb vorticity & heights, 850 mb temps, 250 mb jet, 700 mb RH, thickness.
  Each goes by the name forecasters use, with a line in plain words beside it, and the search knows both ("storm fuel"
  finds CAPE). Near-twins (four precipitation totals, three kinds of snowfall, three of CAPE) are one map with a small
  choice in its legend.
  Star the maps you use, and drag them into the order you like along the top.
- **What is this?** Every legend explains its map: how to read it, what it is good for, the lesson behind it.
- **Show me where.** From a lesson, a weather word or a legend, straight to the nearest real one on the map: a
  front with the temperatures on either side of it, a low, the strongest wind, snow, freezing rain, fog, the jet
  stream, the last lightning strike. Within a thousand miles of home if there is one, else the best on Earth, and
  if there is none anywhere, when and where the next will be.
- **Globe ↔ map.** A WebGL2 engine draws the data with per-pixel projection (no tile seams), cross-fades
  between hours, decodes frames off the main thread and draws contours and labels without blocking.
- **Satellite base map, street-level sharp.** Esri World Imagery (the same kind of aerial and satellite
  photos as a maps app's satellite view) or EOX's cloud-free Sentinel-2 mosaic, streamed as tiles straight
  from those free services, no API key. The globe keeps its day/night side; zoomed in, the imagery is lit
  like a map. Only the tiles in view are fetched, nothing runs while the map is still, and Classic (Blue
  Marble) and Dark base maps are a tap away in *Settings → Map*.
- **Live radar & satellite.** MRMS composite reflectivity every few minutes; global IR / visible / water
  vapor mosaics that also appear as live clouds on the globe.
- **Aurora.** The northern and southern lights: NOAA's measurement for the next half hour, as a ring round each pole: green where it can
  stand overhead, faint where the sky is still too light to see it.
- **Lightning.** Every flash seen by the GOES-East and GOES-West Geostationary Lightning Mappers, about a
  minute behind real time, drawn as lightning bolts: the newest are the biggest and white-hot, and they
  shrink and cool through gold and amber to crimson over half an hour. New strikes flash as they happen,
  flickering through their return strokes with a bloom and a ring. When storms come into view, their
  bolts flash in the order they struck, and the replay comes back every half minute so active cells
  stay easy to spot. Step or play a radar or satellite loop and the lightning that led up to each
  frame flashes along with it. Tap anywhere for the nearest strike ("Lightning 6 mi away · 3 min ago").
- **Fronts.** NOAA WPC's hand-drawn surface analysis (every 3 hours) and its 12–48 hour forecast fronts,
  matched to the timeline: cold, warm, stationary and occluded fronts with proper symbols, troughs, and
  WPC highs and lows when the map isn't already showing model pressure centers.
- **Tap anywhere:** the weather there now, what comes next, what this map says in words, active NWS alerts and the
  time on the clocks there, with the forecast and the sky a tap away.

## The sky

Press **Sky** (or **S**), or *See this sky* on any place's card. [The Sky view has its own page](sky-view.md): flying
and the side view, sunsets, the night with its telescope and satellites, *Surprise me*, *Find one now*, postcards, and
how all of it is drawn.

## The forecast

- **In plain words.** What it is like now, when the rain starts, two days hour by hour and ten days with one to three
  dots for how sure they are, from the middle of up to nine models. Tap an hour to stand under its sky. Every place
  runs on its own clock.
- **Every model.** A multi-model meteogram (HRRR, RRFS, NBM, GFS, ECMWF, AIFS, ICON, GEM, UKMO) with daily consensus
  highs/lows, model spread, accumulated precip and snow, wind, pressure and cloud cover.
- **Soundings.** Skew-T log-p with surface/mixed-layer/most-unstable parcels (virtual-temperature
  corrected CAPE/CIN, LCL/LFC/EL), PWAT, lapse rates, shear, Bunkers storm motion, SRH, STP/SCP and a
  height-colored hodograph.
- **Warnings** for the place, in the National Weather Service's own words.

## Learn

Fifteen short lessons with moving pictures, from how clouds are made to how to find your way at night; a cloud atlas
with the names of the International Cloud Atlas and pictures made by the Sky view itself, each page with a button to a
real one; every map explained; a glossary;
and a game: which cloud is this? Lessons end in a button that shows the real thing, on the map or in the Sky, and the
way back leads to the same line.

## Alerts that reach your phone

Saved places plus rules: NWS warnings/watches, thresholds ("≥ 4 in of snow in the next 3 days" across models),
"precipitation starting soon", new model runs, and **Good skies**: a colorful sunset, a clear dark night, the
aurora. Delivered with standards-based Web Push (VAPID, RFC 8291), no third-party service.
[Setting them up](notifications.md).

## Search

One field for places, maps, clouds, lessons, weather words, settings, and anything in the sky: type "Jupiter",
"Orion" or "space station" and the Sky opens on it, at the next hour it stands well.

## For the whole family

- **Accounts.** Invite-only users, admin and user roles, TOTP two-step verification, session management,
  password resets by link, an audit log. Places, units, postcards and rules belong to each person and follow them from
  device to device.
- **Installable PWA.** Home-screen app on iOS and Android, offline shell, deep links from notifications.
- **A first minute that asks one thing:** where you are. Then a one-minute tour, if you want it, that does things
  instead of pointing at them.

## Smooth and easy on batteries

Labels and map symbols are drawn on the GPU, pixel-snapped and placed with hysteresis, so nothing flickers or jumps
while you pan. Nothing renders unless something changes; the globe and data field are cached so lightning and wind
frames redraw only what moves; animation idles after 20 s on phones, caps at 30 fps in battery-saver mode or on an
unplugged laptop, and stops entirely in the background, where nothing is downloaded or polled either. The Sky view
measures how fast a device draws and settles on the finest picture it can keep up with; left alone it
draws only as often as the clouds need to look smooth and sleeps in between, and its code only loads when it is opened. Live updates disconnect when the app is hidden. Frames are compact (quantized,
delta-coded, gzip) and cached immutably.

## Keys

| Key | | Key | |
|---|---|---|---|
| `/` | Search | `M` `F` `S` | Map, Forecast, Sky |
| `Space` | Play or pause | `?` | Learn |
| `←` `→` | An hour back or on | `L` | All maps |
| `+` `−` | Zoom | `G` | Globe or flat map |
| `Esc` | Close, or step out of one thing | | [In the Sky](sky-view.md#keys) |
