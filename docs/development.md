# Development

[Back to the front page](../README.md)

```bash
pip install -r requirements.txt
MAMMATUS_DATA_DIR=./data python -m mammatus          # serves mammatus/static (unbundled) on :8080
cd tools && npm install && npm run build              # production bundle -> mammatus/static-dist
pytest -q
```

No network or model data needed for UI work: `python tools/demo_server.py --port 8099` serves the app
with synthetic models, radar, satellite, lightning, fronts and warnings (sign in as `demo` /
`synthetic-weather-42`). The Sky view's terrain is made up too; `MAMMATUS_DEMO_TERRAIN=real` uses the real
tiles (the one part of the demo that then needs the network).

Fuzzing: `MAMMATUS_FUZZ=20000 pytest tests/test_fuzz.py` runs the parser, rule-engine and API fuzzers
deeper (`MAMMATUS_FUZZ_SEED` picks the seed). Two of them play a hostile upstream: one answers every
route's NOAA, ECMWF, Open-Meteo, NWS, RealEarth and aviationweather requests with damaged JSON, XML,
images and HTML error pages, the other serves real GRIB2 messages and indexes from a fake bucket and then
cuts, shifts and garbles them; every route must answer with a 4xx or a 502, never a crash.
`python tools/fuzz_ui.py --runs 5` drives random
desktop and mobile sessions against the demo server with Playwright, checking that the map keeps
rendering, gestures still reach the map and nothing throws.

Basemap, star and texture assets are prebuilt in `mammatus/static/data` and `mammatus/static/img`
(`tools/fetch_sources.sh`, `tools/build_assets.mjs`, `tools/build_textures.py` regenerate them);
`tools/build_icons.mjs` renders the icon set from the logo source.

Releasing: bump `__version__` in `mammatus/__init__.py`, add its `## X.Y.Z` section to `CHANGELOG.md`
and push to `main`. The Release workflow tags the commit `vX.Y.Z`, publishes the GitHub release with
that changelog section as its notes, and builds the `X.Y.Z` and `X.Y` images on GHCR (`latest` follows
`main` as before). A version without a changelog section fails the tests. To release an older version
from the commit that introduced it, run the workflow by hand with that version.
