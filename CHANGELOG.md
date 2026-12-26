# Changelog

## 2.0.1 — 2026-12-26

The clouds move like clouds now: they glide without a shimmer, live while they drift, and keep to the wind in every direction. The Sky draws far less while you only look, and a long list of small annoyances is gone.

### Changed
- **Clouds glide.** While you stand still the Sky draws whole pictures of single moments and carries them along the wind, one into the next. The faint shimmer at their edges is gone, and so are the small jumps every half minute.
- **Clouds live.** The heads of a cumulus swell, lean and sink on their way across the sky, each in its own time, as they did in the simulation they come from. Layers change more slowly, cirrus hardly at all.
- **They stay sharp while you look round.** Turning the view used to soften them until you stopped.
- **Any hour runs on.** Pick a time and the sun, the stars and the clouds go on from there at their true speed. Only a sunset or a sunrise rests where it is best.
- **Play starts at a minute a second,** the speed at which clouds are at their best. *Whole day* is beside it. It stops by itself when nobody has touched it for a few minutes.
- **Sunset says what to expect before it begins,** and a second tap goes straight to its end.
- **Dragging and zooming hold on to what is under your finger** or pointer, at the edge of the picture, too, and the wheel glides.
- **Battery saver belongs to the device,** no longer to the account: switching it off on a laptop doesn't touch your phone.

### Faster
- **Much less work while you look.** In a test scene of drifting cumulus the drawing work at rest fell to a twelfth on a laptop's settings and to about a fifth on a phone's (measured in software, not yet on a real battery). The land and the sky are redrawn a few times a second instead of with every picture, the page sleeps between two pictures, and under *Learn* or *Settings* it draws nothing. The map rests under *Learn*, too.
- **Phones stay cooler.** Where the browser doesn't say how hard the graphics work (every phone, Firefox, Safari) the Sky stops short of its finest level. A screen of 120 a second is held to sixty.
- **Memory is handed back** a minute after you leave the Sky.

### Fixed
- **Clouds blown west or south stood and jumped** in steps of several meters, with torn edges: any wind from the north or the east.
- **Some Android phones may not have been able to open the Sky at all:** one of its shaders asked for more than their graphics allow.
- **The Sky opened at the map's full hour** instead of now, and after an hour in your pocket "Now" was still the old hour.
- **One lost request switched the forecast to an estimate** until you changed the place. If the clouds can't be fetched it says so, offers *Try again*, and tries by itself.
- **A phone that takes the graphics away** (short of memory, long in the background) ended the Sky until a reload. It comes back where it was.
- **An iPhone in Low Power Mode was taken for a slow one** and got the coarsest picture for two weeks.
- **A black flash** when the level of detail changed.
- **Cirrus jumped once an hour,** cloud shadows moved in steps, and mammatus and lightning stayed behind when their storm moved on.
- **Forecast, pressed in the Sky, closed itself,** and the map went back to an earlier view.
- **Taps that stop something no longer open a card,** a hand that puts the day strip down no longer sets it rolling, Play after *Stars* works at the first press, Space presses the button that has the focus, and Escape leaves one thing at a time.
- **With motion turned off** the controls could stay hidden after arriving, and lightning flickered. It is one soft swell now.
- **After an update** a page still open could no longer open the Sky.
- **Sound that was left on** starts with the first tap in Safari.

## 2.0.0 — 2026-12-25

The sky, redrawn. Clouds are shaped like real ones, lit like real ones and drift at their true speed; the night has a telescope, the space station and the aurora; one button takes you to somebody else's sky, as it is at this minute; and everything goes by its true name.

### Added
- **Surprise me.** The die beside the place's name takes you up through your own clouds, over the globe, and down into another sky as it is right now: one of 180 viewpoints, each picked by hand with the direction to face, chosen for its weather and its light. Mostly mountains, coasts and islands; one trip in twenty goes to the open ocean, if something is going on out there. *Back to* your own place is always there.
- **Find one now.** Each page of the cloud atlas takes you to a real one: the clouds over every piece of land on Earth are named once an hour from NOAA's global forecast, and you land beside one, in daylight if there is any, with a ring on it. When there is none, it says when and where the next will be.
- **Show me where.** Lessons, weather words and legends fly to the nearest real example on the map: a front with the temperatures on either side, a low, snow, freezing rain, fog, the jet stream, the last lightning strike.
- **A telescope.** After dark, tap the Moon, a planet or one of eight nebulae and galaxies and choose *Look closer*. The Moon has a real map with tonight's shadow line, Jupiter its four moons where they stand, Saturn its rings at their tilt.
- **The space station and bright satellites, live.** They cross the sky when they really do and go out as they enter the Earth's shadow. The card lists the next passes, says whether it will be clear, plays one for you, or reminds you ten minutes before.
- **Spin the night.** After dark the strip runs from noon to noon and turns like a wheel: flick it, and the stars draw arcs round the pole.
- **The aurora,** borealis and australis, in the Sky where NOAA measures it and never stronger, and as a map.
- **Postcards.** The camera keeps the sky in front of you as a card with the place, the hour and a stamp of its own cloud. The newest hundred are on your server, on every device you sign in on, and each can take you back.
- **Good skies.** A message before a colorful sunset, a clear dark night or the aurora at your place, one a day at most, with the reason in it. The switch is at the top of Notifications.
- **Mammatus has a page for mammatus** in the cloud atlas, and there is a lesson on the aurora.
- **Search finds the sky:** planets, stars, constellations, showpieces and the space station.

### Changed
- **Everything goes by its true name.** Clouds are called what the International Cloud Atlas calls them, in the Sky, the lessons, the search and on postcards: cumulus, not "fair-weather puffs", and with the species where the forecast shows it (cumulus humilis, cumulonimbus capillatus incus). A storm's anvil is part of its cumulonimbus, not a cirrostratus, a storm on the horizon is in the list of what you can see, and mammatus have a card with a button that flies you up to them. So are the maps: CAPE instead of "storm fuel", precipitation type, dewpoint, helicity. Plain words stand beside the names, above all in Learn, and the search still knows the nicknames.
- **The clouds are new from the ground up.** Cumulus are cut from a simulation of real convection, layered clouds from the cells such layers break into, cirrus from ice drawn out by the wind. The picture is complete in every frame, moving or still, so the grain, the stutter and the specks at their edges are gone.
- **Clouds drift at the wind's own speed.** They ran at four times that until now. Only Play, Sunset and the wheel run faster, and the line under the clock says how much.
- **You are the balloon.** The *Ground / Fly / Side view* switch is gone: the scale at the right does it, from the ground to 43,000 feet, with *Side view* under it. Going up, stepping back to the side view, coming back in and arriving from the map are short films now, and none of them forgets your height, direction, zoom or hour.
- **Sunset is played, not jumped to.** It runs through the color, rests where that is best, and sets later when you are high up.
- **Trees are planted once,** within a couple of miles of you, and stay. They no longer appear, vanish or change while you look round.
- **Smooth edges.** Ridges and treetops are drawn as real shapes with four samples a pixel.
- **The land is truer.** Lakes and seas lie level and mirror the hills and the clouds, woods stand only where they grow, sand and salt stay bare, and towns light up at night, all from ESA's land cover map.
- **Every place on its own clock,** in the Sky, the forecast and on the map, with yours beside it.
- **The first minute asks one thing:** where you are. The tour does things now instead of pointing at them; it is in Learn and Settings, too.
- **The map has less on it.** *All maps* stays put, near-twins (four precipitation totals, three kinds of snowfall, three of CAPE) are one map with a choice in the legend, the legend folds to one line on phones, and the Forecast button wears the weather at your place.
- **Hours of the forecast open the sky.** Tap one to stand under it.
- **Renamed:** *Constellations* is *Star map*, *Save a picture* is *Postcard*, *How to read this* is *What is this?*
- **The README is a short front page.** Everything it held is in `docs/`, brought up to date.

### Fixed
- **Back on a phone closes the top thing** (search, a page, the Sky) instead of leaving the app.
- **Lessons and clouds in the search have their icons back.**
- **One temperature per place.** The card on the map could show two.
- **A place abroad no longer shows your clock** as if it were its own, and the sun on its strip stands where it belongs.
- **Names in the night sky fade behind clouds,** and a full moon no longer makes "a good night for stars".
- **The far north stands at sea level.** Iceland was drawn 65 m (213 ft) too high in the Sky, with a wall along every beach, and Greenland, Svalbard, the Faroes, Alaska and northern Canada were off by what the Earth's shape is there. And slopes no longer run out over fjords and lakes.
- **No sun over a day with six chances in ten of rain.**
- **False towers and pits in the land** (one in Lake Atitlán was seven kilometers high) are leveled.

### Faster
- **The Sky finds its own level** in finer steps while you watch, and keeps to it: eight levels, from an old phone to a large screen.
- **Trips have no wait after the first:** the next two places are fetched while you look at this one.

### Removed
- The *Time zone* setting (every place has its own), *Golden hour* (Sunset plays through it), the switch for measured cloud heights (always on), and tilting the phone.

If a proxy in front of the server limits uploads to 1 MB, postcards still fit; `docs/reverse-proxy.md` now suggests 8 MB. Tested here in Chrome and Firefox with software drawing only, at desktop and phone sizes: how fast the new Sky runs on a real graphics card or phone still has to be seen.

## 1.7.0 — 2026-12-25

Mammatus, rebuilt around three plain questions: what's coming, what am I looking at, and what will the sky look like? The whole interface is new and speaks in everyday words, there are lessons with moving pictures, and the Sky view is drawn afresh: it opens from the ground on the real land, and it no longer dissolves into mush when you stop to look at it.

### Fixed
- **Clouds stay sharp when the Sky view is left alone.** They used to smear into a featureless blur: the view kept averaging frames of clouds that were slowly changing shape. A still view now draws a series of finished pictures and dissolves from one to the next along the wind, so it gets sharper the longer you look. Measured in the same scene, detail used to fall by a third within seconds; now it rises by about half and stays there.
- **The numbers beside a sounding can be read.** They were black on a dark chart, and the topmost was cut in half.

### Added
- **Real land to stand on.** Satellite photos are laid over the surveyed hills, with woods where the photos show woods, a meadow at your feet and the sun's road on the sea. The view from the ground used to sit in a menu, over a dark and bare plain; now the Sky view opens there, just above the treetops, and the side view with its heights is one tap away.
- **Fly.** A slider at the side takes you up to 43,000 feet through the clouds and over them, with every cloud layer marked on it.
- **The day in one strip.** The bottom of the Sky view shows the whole day in its own sky colours, for up to ten days ahead. Drag it, play it as a time-lapse, or jump to sunrise, golden hour, sunset or stars, with a word on what to expect of them.
- **Tap anything to learn what it is:** a cloud, the sun, the moon, a planet, a star, a constellation. Planets, 88 constellations and the names of stars and towns are new.
- **Rain and snow fall around you** when the forecast says so.
- **A forecast in plain words.** What it is like now, when the rain starts, hour by hour, and the days ahead with one to three dots for how sure they are, from up to nine models at once. The charts of every model are a tab away.
- **Best forecast.** One timeline that follows the sharpest model for as long as it reaches and then hands over to the global ones. A single model, down to a run, is still there to choose.
- **Learn.** Fourteen short lessons with moving pictures, a cloud atlas (its pictures are made by the Sky view itself), every map explained, a glossary, and a game: which cloud is this?
- **A short welcome and a one-minute tour,** which can be had again from Learn or Settings.
- **One search for everything:** places, maps, clouds, lessons, weather words and settings.

### Changed
- **Four places instead of a row of small buttons:** Map, Forecast, Sky and Learn, along the side or along the bottom of a phone.
- **Maps have names anyone can use.** "Storm fuel" instead of CAPE, "Rain or snow" instead of precipitation type, with the forecasters' name beside it and "How to read this" on every legend. Star the ones you use and drag them into order.
- **Tapping the map answers in words:** "Light rain", not "28 dBZ".
- **Warnings stay thin outlines on a map of the whole country,** where they used to run together into green blots.
- **Solid, quiet panels** in place of the glassy ones, larger text and larger things to tap.
- **Settings are one short list** that says how each thing stands, with a page behind each row. They save as you change them.
- **The light in the sky is closer to life.** Haze makes the sky glow instead of going navy, clouds are white, distant ridges turn blue and distant thunderheads cream, and the exposure adapts to an overcast, a sunset or a starry night.

### Faster
- **A Sky view left alone does half the work,** the ground is drawn once per picture instead of every frame, and very large screens no longer ask for more pixels than a graphics card can fill. A device that still can't keep up steps down in detail, and remembers it. While the view is moving, the new ground and its trees cost more than the old plain did: about two thirds more work per frame, measured with software drawing.

Tested here in Chrome with software drawing only, at desktop and phone sizes: how fast the new Sky view runs on a real graphics card or phone still has to be seen. More on it in `docs/sky-view.md`.

## 1.6.5 — 2026-12-21

Auto view no longer draws stray lines and colours across the gap that opens where the globe splits
as it unrolls into the flat map.

### Fixes
- **No more lines bridging the split.** While the globe morphs into the flat map, the world tears open along
  the meridian opposite the view, and near the poles that gap is right in the middle of the screen. Isobars,
  contours, fronts and borders that crossed it were drawn as straight streaks from one side of the gap to the
  other, and alert fills and wind particles could smear across it the same way. Anything that spans the split
  is now cut there, on the morphing globe and on the flat map. The 3D globe, which has no split, is unchanged.
- **Overlays stay on the right side of the gap.** The map's tear sits up to a degree off the view centre, but
  overlays and labels wrapped at the view centre, so a thin sliver of them landed on the far side of the gap
  from the land beneath them. They now wrap exactly where the map splits.

## 1.6.4 — 2026-12-19

Fixes for bugs found by fuzzing the whole app: one could freeze every map layer until a restart, one could
crash the server outright, and an invite link could make more than one account.

### Fixes
- **Snowfall could freeze the map for everyone.** A snowfall or freezing-rain total kept one of the server's
  six compute slots while it waited for the hour-by-hour pieces it adds up, and those pieces needed slots too.
  Six totals at once (two people animating snowfall was enough; one person with `MAMMATUS_DECODE_WORKERS=1`)
  took every slot and waited forever, and from then on no new map frame of any layer could be made until the
  container restarted. Totals no longer hold a slot.
- **A cut-off GRIB message could crash the server.** ecCodes segfaults on some truncated messages, taking the
  whole process down. Every message's framing (lengths, sections, end marker) is now checked before ecCodes
  sees it, for model frames, the Sky view and radar.
- **Damaged model data is a 502, and the next mirror is tried.** Bytes that don't decode used to be a server
  error on every retry. Now the next mirror (AWS → Google → NOMADS/ECMWF) is tried, and a cached index that no
  longer matches its file is read again next time.
- **An invite link made one account per simultaneous sign-up.** Four sign-ups sent at once from one link made
  four accounts (admin invites included). The link is now claimed in one step before the password is hashed;
  reset links and the first-run setup code work the same way. Two sign-ups for one username gave a server
  error; the second is now told the name is taken.
- **The 256 KB request limit is enforced for chunked uploads.** It was checked only against Content-Length,
  so a chunked request, even from someone not signed in, could make the server hold any amount in memory.
- **Two-factor codes typed with full-width digits** (some phone keyboards) caused a server error; they're now
  read as the digits they are. Turning two-factor on before setting it up accepted a code anyone could compute
  (from an empty key) and showed two-factor as on; it now asks you to set it up first. A non-ASCII setup code
  was a server error instead of "wrong code".
- **Preferences that couldn't be read back locked an account out.** Saving preferences with NaN, or nested
  about a thousand deep (2 KB), was accepted and then made every page load fail for that account. They're now
  refused, and any already stored read back as none.
- **Change password and turn off two-factor are rate-limited** (10 tries per 15 minutes). A stolen session
  could guess the password there without limit, and each guess cost a tenth of a second of CPU.
- **Upstream hiccups no longer cause server errors.** An HTML error page, a cut-off body or an unexpected
  shape from NWS, Open-Meteo, RealEarth, aviationweather.gov, WPC or a bucket listing now gives a 502 (or just
  skips the bad entry), instead of a 500. Saving a point no longer fails when the elevation lookup misbehaves,
  and the precipitation-soon alert check no longer stops for everyone after one odd answer.
- **A push service outage no longer unsubscribes devices.** Network errors and 429/5xx answers from the push
  service counted toward a subscription's ten strikes, so an outage spanning ten alerts silently removed every
  device. Only answers that mean the subscription itself is broken count now.
- **The frame cache cap counted the Sky view's and terrain's caches** (and lightning's), so model runs were
  deleted to make room for caches that have their own caps. `MAMMATUS_CACHE_GB` now covers frames, radar and
  satellite only, as documented.
- The lightning routes ran on a worker thread and woke the ingest loop from there, which asyncio doesn't allow;
  they now run on the event loop. A live-events connection dropped before its first byte no longer leaves a
  subscriber behind, and clearing the cache no longer touches the Sky view's memory from another thread.

### Tests
- New fuzzers in the suite play a hostile upstream: damaged JSON, XML, images and HTML from every service a
  route reads, and real GRIB2 messages and indexes served from a fake bucket and then cut, shifted and garbled.
- The API route fuzzer now runs in the full suite. It skipped itself whenever another test had already made
  the first admin, which meant CI never ran it.
- A regression test for each bug above; each fails on 1.6.3.

## 1.6.3 — 2026-12-02

The Milky Way behind the globe, at the right scale.

### Changes
- **Seen through a wide lens.** The sky behind the globe was drawn through the globe's own narrow 30° view,
  which blew the Milky Way up to fill the screen. It now has a lens of its own, about 110° across the screen's
  diagonal (the way Google Earth shows it), so the band crosses the view as a ribbon among the stars, and the
  stars are drawn the same way. The map is sharper too, since it's no longer magnified as much.
- **Dimmer**, about halfway between the previous version and Google Earth's: darker lanes and space, the faint
  stars a little softer. The Sky view is unchanged.

## 1.6.2 — 2026-12-02

The Sky view's sounds, rebuilt: quiet when the weather is calm, real wind, rain, snow, surf and thunder when it isn't.

### Changes
- **Calm by default.** A still sky is a soft breath of air in the leaves; on a warm night (above about 15 °C)
  the crickets come out, chirping at the tempo the temperature sets (Dolbear's law), and fall silent in rain,
  wind or cold.
- **Wind** is now a low body, two gusting streams that sweep across the stereo field, trees rustling with every
  gust, and in a gale the howl of air past edges. Gusts swell and ebb on several time scales, sharper in a
  storm's outflow.
- **Rain**: a fine hiss of distant drops, near drops ringing off leaves, ground and stone (and the rising plink
  of a drop into a puddle), and a downpour's roar. Quieter than before, so the thunder stands out.
- **Snow** sounds like snow: it hushes everything else (the treble goes as the ground is blanketed) and adds
  only the faintest whisper of flakes, and soft ticking in a heavy fall.
- **Surf**: near an ocean beach (worked out from the real elevation data), soft waves build, break and wash
  back up the sand, two sets along the beach never quite in step, a little bigger in an onshore wind; gone a
  few km inland or atop a high cliff.
- **Thunder**, rebuilt and far louder. Still worked out from each flash's own channel, but now heard as a deep
  boom and rumble (carried from far), a body that fades with distance, and a crack and tearing heard only close,
  with the rumble rolling on for several seconds. Close strikes rip and boom; distant ones are a low roll. It is
  heard out to about 30 km, near strikes are clearly louder than far ones (the limiter now only touches the
  peaks), and the low end carries overtones so phone and laptop speakers still hear the boom.
- All of these play together and build on each other when the weather calls for it: a windy downpour with
  thunder, snow in a gale, surf under a storm.

### Built for battery
- Each sound is built only when the weather calls for it and torn down once it has faded out, so a calm sky
  runs just the breeze. Thunder is synthesized in a worker, so the animation never waits on it.

### Fixes
- The thunder test no longer fails at random: it seeds the noise and judges the median of nine strikes (it had
  failed the push builds for 1.5.1, 1.6.0 and 1.6.1; the released images were never affected).

## 1.6.1 — 2026-12-02

A brilliant Milky Way behind the globe and across the Sky view's night sky.

### Changes
- **A new Milky Way**, painted to match a photograph of the galactic core taken from the Blue Ridge: a peach-white
  bulge running to rust and amber along the band, violet-black dust lanes with ragged, filamentary edges,
  blue-white star clouds where the dust thins, mauve glow at the edges, and the pink knots of the Lagoon,
  Trifid, Omega and Eagle nebulae near the core. Everything sits where it really is on the sky: the Great Rift,
  the Pipe, Rho Ophiuchi and the Coalsack; the Sagittarius, Scutum, Cygnus and Carina star clouds; the North
  America, Carina, Orion and Rosette nebulae; the Magellanic Clouds and Andromeda.
- **Tens of thousands of faint stars** (magnitude 6.5 to 10.5) make it sparkle: they crowd into the star clouds,
  thin out in the dust and stay sparse toward the galactic poles, in the colours of real stars. The Sky view
  twinkles them near the horizon as before.
- The globe and the Sky view share one map (`img/milkyway-4k.jpg`, from `tools/build_milkyway.py`) and one set
  of faint stars, so it's downloaded and scattered once. In the Sky view it's turned back into light and dimmed
  by the air near the horizon, as the stars are.

### Built for battery
- No new per-frame work: the map replaces the old procedural bake (one texture lookup per sky pixel, at the
  mip level the zoom calls for), and the faint stars go through the existing star buffers and draw call. The
  globe still draws only when something changes. Low-power mode scatters half as many faint stars.

## 1.6.0 — 2026-12-02

A real satellite base map: sharp aerial and satellite imagery from the whole globe down to street level.

### Changes
- **Satellite base map.** The map now sits on Esri World Imagery, the same kind of high-resolution aerial
  and satellite photography as a maps app's satellite view, from the globe down to individual buildings
  (zoom now goes three and a half steps further in, to about 1 m per pixel). It comes straight from Esri's free public
  tile service: no API key, no account, nothing proxied through your server.
- **Pick a base map** at the top of the layers menu: **Satellite** (Esri, the default), **Sentinel-2** (EOX's
  cloud-free 2024 mosaic: seamless, even colour, 10 m), **Classic** (the NASA Blue Marble globe that turns
  into the plain map when zoomed in, as before) or **Dark** (the plain map everywhere; what "Realistic
  earth" off used to be, and that setting carries over).
- On the satellite base maps the globe keeps its night side and city lights; zoomed in to a region the
  imagery is evenly lit, like a map, and the coarse live-cloud layer fades out so it doesn't blur the
  photos (a satellite layer you pick still shows).

### Built for battery
- The imagery adds no draw calls and no work while the map is still. The surface shader finds each pixel's
  tile through a small page table in one pass, at the detail the screen can show (a little under the
  pixel ratio on high-DPI screens). Tiles are planned only after the view moves, fetched in priority
  order (a coarse tile first, then the centre of the screen outward), tiles the view has left are
  cancelled, decoding happens off the main thread, and the browser's cache keeps them for next time.
  Phones keep a smaller tile cache on the GPU. Switching to Classic or Dark frees it entirely.

## 1.5.1 — 2026-12-02

A new layer picker, a phone layout whose pieces no longer run into each other, and controls sized for fingers.

### Changes
- **A new layer picker.** The scrolling row of model tabs over a wall of colour bars is now one organized
  panel. Sources sit in a grid, every model and Live in view at once with its newest run, and the runs to
  choose from under them. The layers are large tiles with a colour swatch, grouped under Surface,
  Precipitation, Winter, Severe and Upper air, and a bar above them jumps to a group and follows as you
  scroll. On a phone the picker is a sheet that slides up over a dimmed map and closes with its X, a drag
  on its header or a tap outside; on a wide screen it is still a popover under the pill.
- **Picking is quicker.** Tapping a model switches the map to it straight away when it has the layer on
  show, and leaves the picker open for the next choice. A layer the model doesn't have is no longer a
  greyed-out dead end: it says which models carry it ("HRRR only") and tapping it goes there. Older runs
  can now be chosen on a phone too.
- **Controls sized for fingers.** On touch screens and phone-width windows the buttons, chips, tabs,
  segmented choices, close buttons and sliders are now 40 to 46 px (many were 24 to 30), the timeline's
  track and handle are larger, and the few that stay compact (the timeline's Now button, the settings
  switches, the legend's "Jump to now") take a larger invisible touch area.
- Settings opens as a full-height sheet on phones, with one units choice per row.

### Fixes
- **Phone panels overlapped.** The layer picker ran under the timeline, so the play button and the
  scrubber showed below it; the zoom buttons sat half behind an open point card; the legend's bottom edge
  was under the timeline; and with lightning and fronts on, the legend grew up into the zoom buttons. The
  offsets were fixed numbers in the stylesheet. The timeline, legend and point card are now measured, and
  whatever sits above them is placed from those heights, so they stack with an even gap at any size.
- Panels are sized to the part of the page you can see. Browsers with a toolbar that slides away (Firefox
  and Chrome on Android, Safari) report a taller page than the visible one, which pushed sheets and menus
  past the bottom edge.
- The point card sits directly on the timeline instead of floating above a gap, and can't grow taller
  than the room under the top bar. On short phones the zoom buttons step aside while it is open.
- Settings no longer leaves the timeline showing through around it on a phone.
- The legend no longer shows through around the open layer picker.
- On narrow phones the pill keeps the layer's name readable: the second line is shortened
  ("MRMS · live") and the chevron gives up its room.
- Text fields are 16 px on touch screens, so iOS doesn't zoom the page in when one takes focus.
- A small phone held sideways lays the zoom buttons out in a row so they clear the top bar.
- Sky view: an observed cloud base's label could print over the freezing-level label, a cloud layer's tag
  or another base's label; it now steps clear of them. The close button no longer sits on top of the open
  options menu or the cloud layer card, the "ECMWF est." choice no longer breaks onto two lines, and the
  options menu stays above the timeline.

## 1.5.0 — 2026-11-30

### New
- **The Sky view's timeline slides to any minute.** With the Sky view open, dragging the timeline no
  longer snaps to the model's hours: it stops on whatever minute you let go at, and the sky follows,
  the clouds blended between the hours either side and the sun and moon placed for that exact moment,
  so you can pin down the last light on a cloud deck at 5:19. The time readout shows the minutes
  ("Hour 6 +19m"), Shift+Left/Right nudges it 5 minutes, and the plain arrow keys go to the next or
  previous whole hour. While you drag, the sky keeps up with the finger instead of easing in over
  two thirds of a second. Playing starts from the nearest hour; the map under the sky, and the timeline
  once the Sky view closes, stay on the model's own steps.

### Fixes
- Arrow keys pressed with the timeline focused moved it two steps instead of one.

## 1.4.1 — 2026-11-30

### Fixes
- **Looking straight up no longer flips the Sky view over.** From the ground, the camera's up direction
  was world up until the view passed about 84 degrees, then switched to a stand-in that pointed the wrong
  way for a camera looking up, so the picture rolled 180 degrees. The camera now uses its own up, which
  turns smoothly through the zenith; the swoop between the side view and the ground had the same fault.

## 1.4.0 — 2026-11-29

Steadier clouds in the Sky view, clouds that sit on the hills, real lightning bolts and real thunder.

### Fixes
- **No more grainy pulsing.** Every second or so the view's frame-rate governor nudged the cloud
  resolution, and each nudge threw away the accumulated image and started it again from noisy single
  samples; flashes did the same. The governor now waits for sustained slowness before changing anything
  (and much longer before stepping back up), a resize carries the old image over instead of discarding
  it, and lightning no longer resets anything. The per-pixel sampling pattern is better spread over time,
  the history is resampled with a sharp Catmull-Rom filter instead of a soft bilinear one, and a light
  edge-aware clean-up pass removes what speckle is left without blurring the cloud texture.
- **Clouds meet the terrain.** Cloud heights were measured from the model's smoothed ground but drawn over
  the real terrain, so they floated above valleys and were sliced off on ridges, and fog and low decks
  faded out just above the model's ground and left a gap. Heights are now matched to the terrain, decks
  that touch the ground carry on down into it (a level base where the deck meets the hills, fog down to
  the valley floor), and cloud edges against hills no longer pick up colour from the slope behind them.
- **The light inside the clouds no longer jumps.** The sunlight through the clouds is now prepared in a
  second buffer and swapped in whole, and follows the clouds' drift while the next one is made.

### Changes
- **Lightning bolts.** About two flashes in three now show a channel, grown like a stepped leader with
  branches that fork and fade, re-lit by each return stroke: cloud-to-ground strikes from the rain's edge,
  powerful positive strikes far out under the anvil, bolts from the blue out of the storm's flank,
  cloud-to-cloud channels, spider lightning crawling under the anvil and short bolts into clear air. The
  rest still light the cloud from inside with no channel. Bolts are drawn as a bright core, a glow and a
  wide bloom, hidden by the terrain and dimmed where heavy rain or cloud stands in front, and their light
  falls on the clouds and the ground around them.
- **Thunder.** Every flash now has its own thunder, made from its channel: each stretch of the bolt sends
  out a shock that reaches you when its distance allows, so you hear the crack from the nearest part, a
  clap where the channel runs square to you, and a rumble from the rest, coming from the bolt's
  direction, with each return stroke adding its own clap. Far thunder loses its treble and comes back off
  the landscape; beyond about 25 km there is none. Sound runs at 3x its real speed, as the sky does, so it
  stays with the flash it belongs to.
- **Better rain and wind.** The rain is a wash of drops with gusts that swell and fade, and the wind
  rises and falls with its gusts.

## 1.3.4 — 2026-11-28

A sharper lightning bolt.

### Changes
- **A thinner, more jagged bolt.** The lightning glyph is redrawn as a slim stroke with two uneven kinks
  that tapers from a pointed top to a pointed tip, closer to a real bolt than the old chunky zigzag. The
  map, the legend's age ramp and the Lightning icons in the layers menu and point card all use it.
- **Bolts no longer flip.** Half the strikes on the map used to be drawn mirrored. Every bolt now keeps the
  same shape; only a slight lean still varies from one to the next.

## 1.3.3 — 2026-11-28

The globe's seams and poles.

### Fixes
- **No more line down the date line.** The equirectangular textures (Earth, night lights, terrain,
  clouds) wrapped their longitude inside the shader, and wherever that wrap fell inside a 2x2 pixel
  block the GPU took it for an enormous footprint and sampled its blurriest mip: a dashed line down the
  antimeridian, and another running off the far side of whichever pole was in view. Longitude is now
  unwrapped per pixel block, so the wrap always lands between blocks, and the one block sitting on the
  pole takes its detail level from latitude instead of averaging half the planet.
- **Satellite clouds meet at the poles smoothly.** Near a pole a pixel of longitude is a sliver of ground,
  so the stretched fill these composites use where geostationary satellites can't see turned into a
  starburst of spikes. Each row is now averaged along longitude over a constant ground width, widening
  over the polar fill, so the clouds close over each pole in one smooth cap.
- **Satellite imagery was the world twice over.** RealEarth's tile grid is square (4 x 4 tiles at the
  zoom used); the stitcher asked for 8 columns, the server wrapped, and the composite held two copies of
  the globe side by side, squeezing the clouds to half width. Stitched images are rebuilt under a new name,
  so stale ones aren't reused.

## 1.3.2 — 2026-11-28

An audit for battery life, stability and polish.

### Easier on batteries
- **Unplugged laptops save power too.** Where the browser reports it (Chrome and Edge on laptops,
  Android), running on battery holds ambient animation to 30 fps, stops the wind particles after 45 s
  without a touch instead of two minutes, and lets lightning animation rest after 10 minutes. Plugged
  back in, everything returns to full rate.
- **The Sky view rests.** Left untouched (5 minutes on phones, 10 on an unplugged laptop, 30 otherwise;
  never in ambient mode) the clouds settle into a finished still picture and the view stops drawing until
  the next touch, key or change of hour. Its idle frame rate drops sooner, too. With reduced motion turned
  on, the view used to keep asking for every display frame without drawing anything; it now draws its
  still picture and stops.
- **Nothing downloads in the background.** Hiding the app now cancels the frames queued ahead of the
  timeline (a playing loop could keep fetching for a minute after the phone was locked), the alerts
  overlay no longer wakes every 30 seconds while hidden, and glancing back at the app no longer costs a
  round trip for model runs and a service-worker check each time (once a minute and once every half hour).
- **The tap marker stops pulsing** after a few rings. The endless ring kept the browser compositing a
  new frame 60 times a second for as long as a point was selected.
- **Lighter glass in battery-saver mode.** The frosted panels are re-blurred on every frame the map moves
  under them; a smaller blur over a denser tint looks nearly the same for a fraction of the GPU time.
- **Half the code to start.** The Sky view (half of the app's JavaScript, its shaders alone a quarter) is
  loaded the first time it is wanted: hovering or pressing Sky, the S key or a `#sky=` link. The app that
  loads on every start went from 425 kB to 213 kB.

### Fixes
- Pressure centers showed their value off to one side and cut off ("99" for 995): the second line of the
  label lost its centering.
- The point card's Alerts button ran past the card's edge on desktop. The four actions are now icon over
  label, as on phones, and always fit.
- A "New run" alert set to *When the first hours arrive* was saved as *when complete*: the server dropped
  the choice. It is kept now, and such a rule notifies as soon as a run's first hours are out.
- Map credits no longer run under the timeline on wide screens (they wrap beside it) and are hidden behind
  an open drawer.
- On phones the layer pill shows the model and cycle without the date, instead of ending in "…"; the
  settings tabs fade at the edge to show they scroll, and the chosen tab scrolls into view.
- Settings → About lists the S key.

## 1.3.1 — 2026-11-27

The four roughest things left in the new Sky view.

### Grain at cloud edges
- **Edges are covered, not dotted.** A ray's sample at the edge of a cloud stands for a footprint that is
  part cloud and part clear air. It was treated as an even haze, and since any trace of a dense cloud is
  opaque, an edge came out solid or missing from one ray to the next: the sparkle around every cumulus,
  the dotted veil where a field thins out. Light now passes the clear part of the footprint and meets
  the cloud's own density in the rest, so an edge is as opaque as it is covered.
- **Each pixel keeps count.** The picture is still built from a quarter of its pixels a frame, but every
  pixel now takes the true mean of the samples it has gathered (up to ten when nothing is moving, the
  last few while it is) instead of always leaning a fixed share toward the newest. While you drag or
  the timeline plays, each new sample is also evened out with its neighbours: the noise is blue, all of
  it between neighbouring pixels, so a little smoothing takes most of it out. A moving view is now soft
  and clean where it was sharp and gritty, and sharpens when it stops.
- **Rays spend their steps on cloud.** Two coarse maps of where the weather volumes hold anything let a
  ray cross empty air in a few long strides; between the clouds of a broken field it steps as far as the
  nearest cloud can be; and when a long step lands in cloud it goes back and finds the cloud's edge, so
  the first sample is on the lit skin, not somewhere inside. A ray that is still running out lengthens
  its stride to reach the far end. In the pulled-back side view this is the difference between a whole
  storm and half of one: rays used to give up 6 km into a 90 km slab, leaving holes and ragged bites
  out of whatever stood behind a field of cumulus.
- History is now judged against the exposure. A run through the timeline from afternoon into night used
  to leave sunlit cloud in the picture as white blocks, because the tolerance was a fixed brightness a
  thousand times the night's.
- The sun's disc no longer shows as a white dot through solid overcast (the haze in front of a cloud
  took the colour of whatever was behind it, the sun included).

### The storm's seam
- A storm changes from boiling tower to smooth anvil where the model's layers say it does: at one level,
  the same right across the cloud, which drew a ruled line through it. In a deep cloud the kind of cloud
  is now read through a kilometre of height about a level that wanders with the cloud's turrets, and a
  cloud that is going over to ice passes through "smooth", not through "cellular", on the way. Real model
  storms had the same line, at the height where the air reaches -30 C.

### The dashed lines beside the storm
- They were mammatus. The height of an anvil's base was stored only under the anvil, zero elsewhere, and
  the texture filter slid it from 9 km to the ground across the one cell at the anvil's edge, hanging a
  curtain of pouches down that slope all round it: seen edge-on, dotted lines. The base height is now
  carried on past the outline, and pouches hang only from solid anvil, not from the veil it frays into.
- Far beyond the back of the side view's slab, the ground now goes off into the backdrop instead of
  ending in a hard dark horizon half way up the picture (most visible at night).

### Overcast from the ground
- **You can see it.** Under cloud there is no sky to set the exposure by, and the view was setting it by
  the sky anyway: a rain deck came out near-black. The eye now adapts to the cloud base itself, worked
  out from the cloud over the point with the renderer's own optics: stratus shows light grey, a deep
  rain cloud a darker one, the belly of a storm darker still, and the ground under them is lit.
- **It has a surface.** A sheet is thicker here and thinner there, and what gets through follows:
  dark under its cells, bright along the seams, with lighter and darker reaches a few kilometres
  across (the large-scale unevenness now runs right up through a deep cloud instead of averaging out).
- **Scud.** Under a deck that is raining, ragged shreds of cloud hang and drift below the base, darker
  than the cloud above them.
- Light reaches a wide deck from its top as well as back along the sun's beam, so decks under a low
  sun are no longer several times too dark, and the ground under them gets what the deck lets through.
  The haze under cloud is lit by the cloud, grey, not by the open sky's blue.
- The 22-degree halo in cirrostratus is far easier to see for the same reason.

### Also
- Seen from above, the nearest band of cloud is drawn first (cirrus used to hide behind the cumulus
  under it).
- The step budget is a little larger (96 from 84; 60 from 52 on phones): few rays need it all now.

## 1.3.0 — 2026-11-27

### The Sky view, redrawn
- **Clouds with form.** The renderer is new from the noise up. Cumulus are heaps with flat grey bases,
  bright sunlit tops and a silver lining toward the sun; altocumulus and stratocumulus are sheets of
  lens-shaped cells; cirrus is brushed out along the wind in feathered wisps you can see the blue
  through; storms are dark underneath with white towers above. Fair-weather heaps share a base but each
  grows to its own height.
- **Light that is worked out, not suggested.** Optical depth toward the sun is swept through the weather
  into a light volume, so every sample of cloud knows how much cloud the sunlight met on its way, how
  deep it sits in its own cloud and what lies above and below it. A field of cumulus is treated as what
  it is (cloud and gaps, the sun reaching the ground between them), a deck shades the deck beneath it by
  what it lets through, and each sample marches a few steps toward the sun through the cloud's real
  shape, which is what gives it lobes that shade one another. Near sunrise and sunset the light is
  followed up from below as well: cloud bases catch fire after the ground has gone dark, the highest
  clouds last.
- **A physical sky.** Transmittance, multiple scattering and sky-view lookups of a real atmosphere
  (Rayleigh, haze and ozone) replace the old approximation: deeper blue overhead, a pale horizon, long
  twilights that go from gold through rose to indigo. The haze follows the humidity. Exposure is set
  the way an eye sets it, from how bright the sky is, and opens up through dusk and under an overcast,
  so twilight, a moonlit night and a starry one are each seen, each darker than the last.
- **No banding.** The side view's backdrop is drawn from a smooth curve through its colours (the old one
  had a flat spot at every stop, which showed as bands), colours are computed in half-float and the
  final dither is blue noise. The tone curve keeps strong colour strong instead of washing a sunset
  out to pale yellow.
- **Movement.** Each band of cloud drifts as one body with its wind, so towers are no longer sheared
  apart and the texture is never stretched; the shapes billow upward and their edges curl and evolve.
  The model's weather stays where the model put it: clouds form on one side of a field and dissolve on
  the other as they pass through.
- **The timeline is smooth.** Between two model hours the view works out how far each band of cloud
  really moved (the shift that best lines one hour's cover up with the next) and carries the clouds that
  far while one hour's cover turns into the other's. They travel, grow and thin; nothing fades out and
  back in, and a layer that exists in only one of the two hours keeps its own height while it goes.
  While the timeline plays, each step takes the whole step, the sun and moon move with it, the next
  hours are fetched ahead, and the play loop waits for the sky instead of running on without it.
- **Another place, another sky.** Moving to a new point evaporates the old clouds at once and clears
  their labels, winds, freezing level and storm cells; only "Condensing … clouds" shows until the new
  sky is there, and then it condenses in from the densest parts outward in under a second (it used to
  show the last place's cloud types until the new ones arrived, then swap).
- **Night.** The Milky Way, in its real place for the time and latitude, with its bright core and dust
  lanes; a moon with its seas; stars that twinkle near the horizon. The side view now has stars too
  (its lens is too long to show them, so they are seen through a wide one looking up the same way).
  Lightning bolts are thinner, with a violet glow.
- **The five rough edges from 1.1.** Standing inside a storm no longer shows grey straight-edged
  shapes (the weather is warped off the model's grid when it is baked, and beyond the model's box the
  sky continues as fields of cloud instead of streaks); thin ice cloud is translucent, so a
  cirrostratus halo stands against blue sky; the diagonal stripes while looking up into thick cloud
  are gone (blue-noise sampling, and noise read no finer than the steps can follow); decks in the side
  view have swelling tops, sagging bases and shaded cells instead of being flat bands, and the side
  view's front is the cloud field's own ragged edge, not a slice; and the side view has its stars.
- **Terrain and clouds together.** Cloud shadows on the land come from a shadow map at cloudlet scale
  near the point and from the light volume beyond it, so a single cumulus darkens its own patch of
  hillside and a deck dims the whole country under it; distant haze dims under cloud instead of
  glowing through rain; light shafts are measured through the same shadows.

### Faster
- **Drawing.** Only a quarter of the cloud image's pixels are marched each frame; the image is rebuilt
  from the frames before, following the camera and the wind. Long strides cross air with no weather in
  it, far clouds are read from the noise's mips (and what the mips average away is put back as an exact
  integral, so a distant field keeps its true opacity and its gaps), and the light is a lookup instead
  of a march of its own. The weather volumes are redrawn only when the hour changes and the light
  sweep is spread over a few frames. Whole frames in software rendering (SwiftShader, 1000×640):
  fair-weather cumulus from the ground 2.4 s → 0.9 s, the side view 1.05 s → 0.4 s, cirrostratus over
  altocumulus 3.6 s → 1.1 s, a stratus overcast 3.3 s → 0.8 s, a thunderstorm 3.6 s → 1.3 s, sunset
  1.85 s → 1.0 s: between 1.8 and 4 times faster than 1.2.0, with far more in every frame.
- **Opening.** The noise is generated a few slices a frame while the camera swoops in instead of in one
  go, and hovering or pressing the Sky button starts fetching the sky before the view opens.
- **"Condensing HRRR clouds…"** A sky frame used to download about 40 MB (some 220 whole-CONUS fields)
  and decode them one at a time. Now: fields the picture never used are not fetched (18 MB of 2D fields
  down to 8), temperature and wind come from one coarse copy per hour that every place shares, the
  model's terrain is fetched once per region, and decoding runs in parallel where the installed ecCodes
  is thread-safe (the PyPI wheels are; `MAMMATUS_PARALLEL_DECODE=0` turns it off). First frame at a new
  place on a cold cache, 2 cores: 4.3 s (was 6 to 10); the next hour 2.7 s; another place in the same
  region 0.2 s. The quick 2D "sketch" that was shown first is gone, and with it the swap from sketch
  to real clouds.

### Also
- A saved view or link that names a product this server doesn't have no longer breaks the legend.
- The UI fuzzer now plays and steps the timeline under the open Sky view, and feeds the sky-frame
  decoder and the cloud-motion estimate junk; new tests cover the estimate, the frame loader, the coarse
  whole-domain fields and the trimmed download list.

## 1.2.0 — 2026-11-27

### Real terrain in the Sky view
- **The ground is the real ground.** The Sky view now draws surveyed terrain for 250 km around the point
  instead of the weather model's 3 km terrain and made-up hills: the cut of the side view shows the true
  profile of the land, real ranges stand behind it in layers of haze, ridges poke through a low cloud
  deck like islands, and from the ground the skyline is the one outside your window. The title shows
  the surveyed elevation of the point.
- **Free, open data, fetched by the server.** Elevation comes from Terrain Tiles on AWS Open Data
  (Mapzen/Tilezen: USGS 3DEP, SRTM, GMTED2010, ETOPO1 and national surveys): no key, no account, and
  the browser never talks to anyone but your server. The first visit to a place downloads about 75
  tiles (7 MB, a couple of seconds); the finished patch (1.8 MB, or 0.6 MB for phones) is then cached
  for good, as are the tiles, which neighbouring places share. `MAMMATUS_TERRAIN_CACHE_GB` caps the
  cache (default 1); `MAMMATUS_TERRAIN_URL` points at any other Terrarium tile server (Mapterhorn
  works, see the README) or turns terrain `off`.
- **Bad data mended.** The tiles' coarse zooms have false needles and pits (a kilometre-high spike on the
  plain near Boulder, a dozen or more around most US places). Each lone spike in the middle grid is
  checked against a finer zoom and replaced only when that zoom shows level ground, so real pinnacles
  and summits are untouched.
- **Three nested grids.** ±16 km at 31 m, ±64 km at 125 m and ±256 km at 500 m, blended at their rims
  so they meet without a seam: fine ground underfoot, whole ranges on the horizon, in 17 MB of GPU memory
  (4 MB on a phone, which gets grids of half the size).
- **Faster than the noise it replaces.** Each grid's mips carry the highest ground of every block, so a
  ray strides over country it clears and only tests the surface where it might touch: about 11 steps a
  pixel instead of up to 96 steps of procedural noise for every pixel, sky included. Whole frames
  measured in software rendering (SwiftShader, 1280×800, clear sky): the true-scale side view about 3×
  faster and the views from the ground 1.5–2.3× faster; the pulled-back view, where every pixel is now
  detailed, shadowed ground, about 1.5× slower.
- **The earth curves.** From the ground, distant country drops behind the horizon as it should (a range
  200 km away stands 2.7 km lower). The side view is a diagram at true scale, so there the ground stays
  level and the altitude ruler stays exact.
- **Lit like land.** Slopes are shaded from the real surface, ridges throw long soft shadows when the sun
  is low, valleys see less of the sky than crests, steep ground shows rock, and the sea is level water:
  dark from above, mirroring the sky toward the horizon, with the sun's glitter.
- **Honest air.** How far you can see along the ground now follows the model's humidity there: about
  180 km in dry air, 60 km at 70 %, under 20 km near saturation.
- **Smooth edges.** The skyline is anti-aliased, and clouds (drawn at reduced resolution) are fitted to
  the ground's outline when they are scaled up, so a ridge in front of a cloud deck has a clean edge.
- **Arrives gracefully.** The view opens on level ground and the land rises into place when its terrain
  is in (at once for places seen before); moving to another point sinks one landscape and raises the
  next. If the tiles can't be reached, the model's own terrain stands in as before.
- Fixed stray light pixels along the screen's diagonal in the Sky view's ground (the ground texture was
  read with undefined derivatives).
- Settings → System shows the terrain cache. The demo server makes up a landscape
  (`MAMMATUS_DEMO_TERRAIN=real` uses the real tiles), and the UI fuzzer now opens, moves and closes the
  Sky view and feeds its terrain decoder junk.

## 1.1.0 — 2026-11-27

### Sky view
- A new **Sky** action on the point card (shortcut **S**) swoops from the map into a 3D side view of the
  atmosphere above the point: a cut-away diorama at true scale from the ground to 52,000 ft, with the
  sky graded from pale blue through violet to the black of space. Pinch or scroll out to about 100 km
  to see neighbouring cells and watch a line of storms arrive; drag to turn; **G** switches to a view
  from the ground. The FAB becomes a single exit button and the timeline keeps working.
- **Real cloud water.** The server reads cloud water, ice, rain, snow and graupel on the model's
  pressure levels (HRRR, then RRFS, then GFS) for a 120 km box and packs a 40×40×64 voxel grid with
  coverage, convectiveness, layer bases and tops, winds and terrain. ECMWF, or an outage, falls back to
  an Open-Meteo profile shown with an *Estimated* badge. Boxes are cached on disk
  (`MAMMATUS_SKY_CACHE_GB`, default 2).
- **Cloud types.** Each layer is classified (cumulus, towering cumulus, cumulonimbus with anvil,
  stratocumulus, stratus, nimbostratus, altocumulus, altostratus, cirrus, cirrostratus, cirrocumulus,
  fog) and labelled with its heights; tap a label for what it means.
- **Rendering.** Volumetric ray marching through tileable Perlin–Worley noise with domain warping,
  cauliflower lobes on towers, fibrous cirrus, ragged sheet and rain-curtain edges, mammatus under
  anvils, multiple-scattering light with a powder term, cloud shadows, light shafts, a physical sky,
  temporal accumulation and an invisible dither. Clouds condense in when the view opens and drift with
  the model's winds at 4× real time; frames cross-fade along the timeline.
- **Storms** are dark and heavy underneath, with lightning: cloud-to-ground bolts with branches and
  return strokes, crawlers under the anvil, and flashes that light the cloud from inside. Real GOES
  strikes near the point are used when they arrive.
- **Optics and night.** 22° halos and sun dogs with chromatic dispersion in thin ice cloud, primary and
  secondary rainbows in sunlit rain, sun and moon discs (the moon in its true phase), the real stars,
  and city glow on cloud bases.
- **Extras** in the ⋯ menu: observed METAR ceilings drawn at their heights, a synthesized soundscape
  (rain, wind, thunder timed to the flashes), tilt parallax on phones, an ambient mode for a spare
  screen (keeps it awake, slows the frame rate) and save as image with a caption.
- Deep links: `#sky=lat,lon` opens the view directly; the back button closes it.

## 1.0.0 — 2026-11-26

First release.

### Models, layers and tools
- HRRR, RRFS, GFS, ECMWF IFS and ECMWF AIFS on one timeline, with 32 products, rendered on a WebGL2
  globe that morphs into a flat map. New runs appear automatically.
- MRMS radar, global infrared / visible / water vapor satellite (also shown as live clouds on the
  globe), NWS warnings and watches.
- **Lightning** from the GOES-East and GOES-West Geostationary Lightning Mappers (NOAA open data),
  drawn as lightning bolts:
  - The newest strikes are the biggest and white-hot; bolts shrink and cool through gold and amber to
    crimson over the 30-minute window.
  - Strikes flash as they happen, replayed in their true rhythm about a minute behind real time, with
    1–4 return strokes, a bloom and an expanding ring.
  - When bolts come into view (turning the layer on, or the map settling somewhere new) they flash in
    the order they happened, oldest first, and that replay comes back every half minute or so to keep
    them noticeable. Busy cells stay readable: only part of a dense cluster flashes and glows dim
    when many go off at once.
  - Radar and satellite loops: stepping or playing flashes the strikes each step reveals.
  - Point card shows the nearest strike ("Lightning 6 mi away · 3 min ago"); the legend shows the
    size and color scale and how many strikes are in view.
  - Server ingests only while someone is viewing, backfills 30 minutes on demand, merges the two
    satellites without double counting, and serves immutable 10-minute chunks.
- **Fronts** from NOAA WPC's coded surface bulletins: the 3-hourly analysis and the 12–48 hour
  forecasts, matched to the timeline, with standard symbols, troughs, drylines and WPC highs/lows.
- Multi-model meteograms, skew-T soundings with hodographs, saved places, alert rules and Web Push.
- Accounts with invites, roles, TOTP two-step verification, session management and an audit log.
- Installable PWA, Unraid template, Docker image on GHCR.
- The icon is the underside of a mammatus deck at sunset, and the logo animates: pouches condense out
  of the cloud base and keep moving like slow fluid (off with reduced motion).

### Map engine
- Place names, contour labels, pressure centers and point values are drawn on the GPU from a sprite
  atlas, snapped to whole pixels, with sticky collision placement and fades. They no longer flicker,
  shimmer or reshuffle while panning and zooming.
- Front lines and symbols are drawn on the GPU in the same pass as the map, so they stay attached to
  the map while it moves.
- Touch gestures were rebuilt: pinch, double-tap zoom, double-tap-and-drag zoom, two-finger tap to zoom
  out, fling with momentum, long press, and recovery from interrupted gestures.

### Performance and battery
- Nothing renders unless something changes; during interaction every frame is drawn, and ambient
  animation (wind particles, lightning flashes) is capped at 30 fps in battery-saver mode.
- The sky, globe and data field are cached between frames, so lightning and particle frames redraw
  only what moves. The Milky Way is baked into a texture once.
- Idle animation stops sooner on phones; lightning animation pauses after 10 minutes without
  interaction on phones (30 on desktop) and follows the system's reduced-motion setting.
- The frames on screen are never evicted from the in-browser cache, and cached contour data is kept
  in compact form.
- The WebGL context is restored automatically if the browser drops it.

### Stability
- Fixed: after switching between globe, map and auto (or opening and closing a menu), panning and
  zooming stopped working. Closed menus were invisible but still caught every touch and click.
- Fixed: a closing dialog, a fading toast or a hidden point card could swallow taps.
- Fixed: deep links to a place (including notification taps) could be overridden by the first-visit
  fly-in.
- Fixed: invalid saved preferences or an old link to a product that no longer exists could stop the
  app from starting; preferences are now validated, and the app retries once in safe mode.
- A one-time fuzzing pass (server parsers, rule engine, every API route, and randomized UI sessions on
  desktop and mobile) found and fixed crashes in ECMWF index parsing, WPC bulletins with unusual
  digits, malformed NWS alerts, Open-Meteo responses, alert rule validation (a bad rule returned a
  server error) and out-of-range ids. `tests/test_fuzz.py` keeps these covered; set `MAMMATUS_FUZZ`
  for deeper runs.
