# Configuration

[Back to the front page](../README.md)

Everything a person might want to change (units, maps, notifications) is in the app's own settings. The variables here
are for whoever runs the server. None is required, but set the first two if the app is reached from outside.

| Variable | Default | |
|---|---|---|
| `MAMMATUS_PUBLIC_URL` | — | External `https://` URL; used for invite links, secure cookies and push |
| `MAMMATUS_CONTACT` | — | Contact email for NOAA/NWS User-Agent and Web Push |
| `MAMMATUS_MODELS` | `hrrr,rrfs,gfs,ecmwf,aifs` | Models to offer. *Surprise me* and *Find one now* need `gfs` |
| `MAMMATUS_CACHE_GB` | `10` | Frame cache size cap |
| `MAMMATUS_SKY_CACHE_GB` | `2` | Sky view cache size cap (3D cloud boxes around viewed points) |
| `MAMMATUS_PARALLEL_DECODE` | auto | Decode GRIB fields on several threads at once (`1`/`0`); by default on when the installed ecCodes says it is thread-safe |
| `MAMMATUS_TERRAIN_URL` | Terrain Tiles on AWS | Elevation tiles for the Sky view's terrain: any Terrarium-encoded `{z}/{x}/{y}` tile server, or `off` |
| `MAMMATUS_TERRAIN_TILE_SIZE` | `256` | Pixels per tile of that server (`256` or `512`) |
| `MAMMATUS_TERRAIN_MAX_ZOOM` | `15` | Deepest zoom that server has |
| `MAMMATUS_TERRAIN_CACHE_GB` | `1` | Terrain cache size cap (tiles and finished patches; about 9 MB per new place) |
| `MAMMATUS_RETENTION_HOURS` | `54` | How long model frames are kept |
| `MAMMATUS_TRUSTED_PROXIES` | private networks | Who may set `X-Forwarded-For/Proto` |
| `MAMMATUS_HSTS` | `false` | Send `Strict-Transport-Security` |
| `MAMMATUS_SESSION_DAYS` | `30` | Session lifetime |
| `MAMMATUS_LIGHTNING` | `east,west` | GOES lightning sources: `east,west`, `east` (covers the lower 48) or `off` |
| `MAMMATUS_LIGHTNING_BACKFILL_MIN` | `30` | History fetched when someone turns lightning on (older radar frames fetch theirs on demand) |
| `MAMMATUS_OPENMETEO_URL` | `https://api.open-meteo.com` | Point forecasts & soundings (self-hosted Open-Meteo works) |
| `MAMMATUS_OPENMETEO_KEY` | — | Optional commercial Open-Meteo key |
| `MAMMATUS_ADMIN_USER` / `_PASSWORD` | — | Create the first admin without the setup code |
| `TZ` | `America/New_York` | The server's own time zone. In the app every place runs on its own clock |
| `PUID` / `PGID` | `99` / `100` | User the app runs as |

## Room on the disk and in memory

Everything lives in one `/data` volume: the database, keys, postcards and the caches. Besides the caps above, the
planet's own forecast behind *Surprise me* and *Find one now* takes some 40 MB for each three-hour step (the last
eight are kept), and is fetched only while somebody uses it: about 18 MB a step.

## Your own terrain tiles

Any Terrarium tile server works: for [Mapterhorn](https://mapterhorn.com) set
`MAMMATUS_TERRAIN_URL=https://tiles.mapterhorn.com/{z}/{x}/{y}.webp`, `MAMMATUS_TERRAIN_TILE_SIZE=512`
and `MAMMATUS_TERRAIN_MAX_ZOOM=12`.
