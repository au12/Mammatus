# How it works

[Back to the front page](../README.md)

- **Backend:** Python (FastAPI + uvicorn). Run discovery lists the NOAA/ECMWF buckets once per run; frames
  are fetched with HTTP byte ranges using each file's index (only the fields needed), decoded with
  ecCodes, derived (winds rotated to earth-relative, accumulations, Kuchera snow, precip type, vorticity…),
  quantized to 16-bit, delta-coded and gzip-compressed into three levels of detail. Mirrors are tried in
  order (AWS → Google Cloud → NOMADS/ECMWF). Everything lives in SQLite and a size-capped disk cache.
- **Sky view:** [its own page](sky-view.md#how-it-works) has the clouds, the light, the land and the night.
- **Lightning:** GLM publishes 20-second netCDF files (170–360 KB, of which the flashes are a few KB).
  Mammatus only downloads them while someone has the layer on (about 100 MB per hour for both
  satellites, 65 MB for East alone), splits the overlap between the satellites at the longitude
  closest to each one's nadir, and serves 10-minute chunks of 7 bytes per flash. Complete chunks are
  immutable, so browsers download each one once; the live edge is polled for just the newest strikes.
  On the map, frames are only drawn while a visible strike is flashing.
- **Aurora:** NOAA's OVATION nowcast (a one-degree grid, renewed every five minutes) and its three-day forecast of magnetic
  storms, fetched only when somebody looks, at most every fifteen minutes.
- **Satellites:** the orbits of the space station and some hundred and fifty bright satellites from CelesTrak, at most twice a day for
  the whole server, with the last good copy kept for a week. The browser works out the rest.
- **Show me where:** the browser already has the grid it draws, so it finds the peaks itself, near home first, then on the global
  model's coarser copy of the same map.
- **Frontend:** dependency-free ES modules and a custom WebGL2 renderer: an analytic globe/Mercator
  projection with exact inverse per pixel, data textures sampled in-shader on the model's native grid
  (lat/lon or Lambert conformal), perceptual OKLab color ramps, GPU particle advection with transform
  feedback, instanced anti-aliased lines, GPU text from a sprite atlas, signed-distance-field symbols,
  Web Workers for decoding and contouring. The app is about 185 kB gzipped to start; the Sky view's
  180 kB load the first time it is opened.
