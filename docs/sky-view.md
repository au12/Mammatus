# The Sky view

Stand under the forecast's own clouds. The Sky view takes what a weather model says about the air above one
place, at one moment, and draws it as you would see it from the ground there: the right kind of cloud, as much
of it as forecast, at its real height, in the light of the real sun, over the real land.

Open it from the bar (**Sky**, or the **S** key), or from the card of any place you tap on the map. It opens at
your place, now.

## Looking around

- **Drag** to look around, **scroll or pinch** to zoom. The compass turns with you; tap it to face the best way.
- **Ground** stands you a little above the treetops. **Fly** takes you up: the slider at the side is a scale
  of heights to 43,000 feet with each cloud layer marked on it, so you can stop under a cloud, inside it, or above
  it. **Side view** cuts the air open and looks at it from the side, to scale, with every layer labelled, the
  freezing level, and the wind at each height.
- **Tap anything** to learn what it is: a cloud, the sun, the moon, a planet, a star, a constellation. **What you
  can see** lists it all; pick something in the list and the view turns to it.
- **Esc** goes back to the map, at the hour you were looking at.

| Key | |
|---|---|
| `←` `→` | An hour back or on (with `Shift`, five minutes) |
| `Space` | Play the day as a time-lapse, or stop |
| `↑` `↓` | Higher, lower |
| `F` | Fly over the clouds, and back down |
| `G` | Ground or side view |
| `N` | Now |
| `C` | Constellations |
| `H` | Hide the controls |
| `+` `−` | Zoom |

## Any moment of the next ten days

The strip along the bottom is the day in the colours its sky will have, with the sun's path across it and the
hours of rain marked. Drag along it, press play, or jump to **Sunrise**, **Golden hour**, **Sunset** or **Stars**.
The days under it go as far ahead as the forecast does. For sunsets and starry nights it also says what to expect
of them, worked out from the forecast's clouds: high cloud and a clear horizon make the colourful ones.

At **Now** the sky keeps up with the clock.

## In the ⋯ menu

Save a picture. **Live sky** follows the real time with the controls hidden, for a spare screen. Names of planets,
stars and towns; constellation lines; sound (wind, rain, surf and thunder); the cloud heights measured at the
nearest airport; tilting the phone to look around; and which model the clouds come from.

## What is real, and what is drawn

**From the forecast:** which clouds there are, how much of the sky they cover, their bases and tops, their water
and ice, how heaped or how flat they are, the rain and snow under them, the wind that carries them, and the haze
(from the humidity). It comes from the HRRR (3 km detail) where that reaches, then the RRFS, then the GFS (25 km).
Where a model has no cloud water to give (ECMWF, or during an outage) heights are worked out from humidity instead
and marked *Estimated*.

**Measured:** the shape of the land for 250 km around, its colours (satellite photos), the positions of the sun,
moon, planets and 9,000 stars, the moon's phase, city lights, and, when storms are near, real lightning strikes.

**Made up:** the outline of each single cloud. A forecast says "scattered cumulus from 4,000 feet", not where each
one is, so the cloud over your house will not be the one on the screen. The trees are made up too, one by one,
though woods stand only where the photos show woods, and the ground at your feet is made of grass from its colour.

What follows from the physics is worked out rather than painted: sunsets redden because the light has crossed more
air, clouds shade one another and the land, thin ice cloud puts a 22° ring round the sun, sunlit rain makes a
rainbow opposite it, distant ridges turn blue and distant thunderheads cream.

## On a slow device

The view measures how long a frame takes and draws the clouds more coarsely when it falls behind, then the whole
picture, then leaves out the trees; it remembers the level that worked. Left alone, it works half as hard and then,
after half an hour (sooner on a battery), holds the picture still. *Settings → This device → Battery saver* starts
it at the lighter level.

With *Classic* or *Dark* as the map's base there are no satellite photos under the sky: the land keeps its shape
and takes its colour from NASA's Blue Marble.

## How it works

- **The weather.** For a point, the server byte-ranges the model's hydrometeor mixing ratios (cloud water,
  ice, rain, snow, graupel) on pressure levels for a 120 km box, places them by hypsometric height, and
  packs a 40×40×64 voxel grid (3 km × 250 m) with coverage, convectiveness and layer base/top, plus a
  cloud classification, storm cells and the nearest METAR. Temperature and wind come from one coarse copy
  of the whole domain per hour, shared by every place. In the browser the two hours either side of the
  shown time are blended (each band of cloud carried by how far it really moved between them) into
  weather volumes, and optical depth toward the sun is swept through those into a light volume.
- **The clouds** are ray-marched through mipmapped Perlin–Worley noise and lit from that volume. While anything
  moves, a quarter of the cloud image's pixels are marched each frame and the rest rebuilt from the frames before.
  Once the view is left alone it changes method: it draws a series of finished pictures, each of one frozen moment
  and summed from dozens of rays per cell, and dissolves from one to the next while sliding both along the wind. So a
  still view gets sharper the longer you look at it. (Until 1.7 it went on averaging frames of clouds that were
  slowly changing shape, which is what used to smear them.)
- **The sky** is a physical atmosphere (transmittance, multiple-scattering and sky-view lookups after Hillaire),
  with an exposure and a white balance that adapt to the light the way an eye does.
- **The land.** The first time a place is opened the server fetches about 75 open elevation tiles
  ([Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/): free, no key),
  and resamples them into three nested 1024² height grids around the point: ±16 km at 31 m, ±64 km at
  125 m and ±256 km at 500 m, each blended into the next so they meet without a seam. (The pyramid's
  coarse zooms carry a few false needles and pits, a dozen or so around most US places; each lone spike
  is checked against a finer zoom and mended only if that zoom disagrees, so real pinnacles stay.) That patch
  (1.8 MB; 0.6 MB at 512² for phones) is cached for good, on the server and in the browser. The GPU
  holds the grids as one array texture whose mips carry the mean and the *highest* ground of each block,
  so a ray crosses country it clears in a few steps and only tests the surface where it might touch:
  about 11 steps per pixel. From the ground the earth's curve
  drops distant ranges behind the horizon; the side view, a diagram at true scale, keeps the ground
  level. If the tiles can't be reached the model's own coarse terrain stands in.
- **Its colours** are six nested satellite pictures, from 1.25 km to 256 km each way, pieced together in the browser
  from the same tiles as the map's base map and brought to one tone. Where they are dark and green there are
  woods: a small repeating pattern of crowns standing on the terrain, each tree there or not by the colour at its
  own trunk.
- **Your own tiles.** Any Terrarium tile server works for the terrain: for [Mapterhorn](https://mapterhorn.com) set
  `MAMMATUS_TERRAIN_URL=https://tiles.mapterhorn.com/{z}/{x}/{y}.webp`, `MAMMATUS_TERRAIN_TILE_SIZE=512`
  and `MAMMATUS_TERRAIN_MAX_ZOOM=12`.
