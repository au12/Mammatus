<p align="center">
  <img src="docs/logo.svg" width="128" alt="Mammatus icon">
</p>

<h1 align="center">Mammatus</h1>

<p align="center">
  The weather on a living globe, and the sky over any place on Earth as it really is.<br>
  One container on your own server. No API keys, no accounts with anyone else, no ads.
</p>

<p align="center">
  <img src="docs/screenshots/desktop-sky.jpg" alt="The Sky view: mammatus clouds under a thunderstorm at sunset" width="100%">
</p>

Mammatus takes NOAA's and ECMWF's forecasts and does three things with them: it draws them on a globe that melts into a map as you zoom in, it says in plain words what they mean for your day, and it lets you stand under their clouds. It is made for a family server: put it behind your reverse proxy, invite people with a link, and install it on phones like an app.

## What it does

**The Sky** · [everything about it](docs/sky-view.md)
- Stand on the real land, under the clouds the forecast has: the right kinds, as much of them, at their heights, in the light of the real sun, drifting at the real wind's speed.
- You are the balloon: go up through them to 43,000 feet, or step back and see the whole sky from the side with a ruler beside it.
- Any minute of the next ten days. Watch the sunset, spin the night round, let the day play.
- After dark: 9,000 real stars, a telescope for the Moon, the planets and eight nebulae and galaxies, the space station when it passes (and whether it will be clear), and the aurora where it really is.
- **Surprise me** takes you to somebody else's sky, as it is at this minute: a mountain, a coast, an island, now and then the open sea. **Find one now** takes you to a particular cloud.
- Keep any of it as a postcard.

**The map** · [every map and layer](docs/features.md#the-map)
- Five forecast models on one timeline, 32 maps, each with a line on what it shows and how to read it, live radar and satellite, lightning as it strikes, fronts, warnings and the aurora.
- **Show me where** flies to the nearest front, snow, fog, storm or low there is right now.

**The forecast** · [more](docs/features.md#the-forecast)
- What it is like now, when the rain starts, two days hour by hour, and ten days with how sure they are, from up to nine models at once. Behind it, every model's chart and full soundings.

**Learn** · [more](docs/features.md#learn)
- Fifteen short lessons with moving pictures, a cloud atlas, every map explained, a glossary and a game. Plain words, and the proper name of everything: cumulus, cirrostratus, virga, CAPE.

**Notices** · [set them up](docs/notifications.md)
- Warnings, rain about to start, snow, frost, or any number you choose, on your phone. **Good skies** tells you before a colorful sunset, a clear dark night or the aurora. No third-party push service.

## Why another weather app

Weather apps give you an icon and a number. Model viewers give you everything, in a language for forecasters. This one shows the same data the forecasters use, explains it when you ask, and draws the part everybody looks at anyway: the sky. It runs at home, so nobody learns where you live or what you look at.

## Screenshots

| | |
|---|---|
| ![Temperature on the globe](docs/screenshots/desktop-globe.jpg) | ![A stationary front, found by Show me where](docs/screenshots/desktop-where.jpg) |
| The globe, with its night side and city lights | *Show me where*: the nearest front, with the temperature on either side |
| ![The Sky from the side, with every layer named](docs/screenshots/desktop-sky-side.jpg) | ![Jupiter and its moons through the telescope](docs/screenshots/desktop-sky-jupiter.jpg) |
| The same sky from the side, to scale | Jupiter with its moons where they stand that night |
| ![The aurora borealis over the Isle of Skye](docs/screenshots/desktop-sky-aurora.jpg) | ![A postcard of a sky](docs/screenshots/desktop-postcard.jpg) |
| The aurora borealis, as strong as NOAA measures it | A sky kept as a postcard |

<p align="center">
  <img src="docs/screenshots/mobile-map.jpg" width="19%" alt="The map on a phone">
  <img src="docs/screenshots/mobile-forecast.jpg" width="19%" alt="The forecast on a phone">
  <img src="docs/screenshots/mobile-sky.jpg" width="19%" alt="The Sky on a phone">
  <img src="docs/screenshots/mobile-learn.jpg" width="19%" alt="A lesson on a phone">
  <img src="docs/screenshots/mobile-settings.jpg" width="19%" alt="Settings on a phone">
</p>

[All the screenshots](docs/screenshots.md)

## Install on Unraid

1. **Apps → search "Mammatus"** if the template is listed, or add the template URL
   `https://raw.githubusercontent.com/au12/Mammatus/main/unraid/mammatus.xml` under
   *Docker → Add Container → Template repositories*.
2. Set the **Data** path (default `/mnt/user/appdata/mammatus`) and the **Public URL** you'll use
   (for example `https://wx.example.com`).
3. Start the container and open the log: it prints a one-time **setup code**. Open the web UI, enter the
   code and create the admin account. (Or set `MAMMATUS_ADMIN_USER` / `MAMMATUS_ADMIN_PASSWORD` for the
   first start.)
4. Settings → People → **Create invite link** for each person you want to add.

### Docker Compose

```yaml
services:
  mammatus:
    image: ghcr.io/au12/mammatus:latest
    container_name: mammatus
    restart: unless-stopped
    ports: ["8080:8080"]
    volumes: ["./data:/data"]
    environment:
      MAMMATUS_PUBLIC_URL: https://wx.example.com
      MAMMATUS_CONTACT: you@example.com
      TZ: America/New_York
```

## Remote access

Put Mammatus behind HTTPS (Nginx Proxy Manager, Caddy, Traefik…). HTTPS is required for sign-in from outside, installing the app and push notifications. **[docs/reverse-proxy.md](docs/reverse-proxy.md)** walks through Nginx Proxy Manager and lists what Mammatus does to protect itself: invite-only accounts, two-step sign-in, limits on wrong passwords, a strict content policy and an audit log.

## Configuration

The few things most people set; [every variable](docs/configuration.md) is on its own page.

| Variable | Default | |
|---|---|---|
| `MAMMATUS_PUBLIC_URL` | — | External `https://` URL; used for invite links, secure cookies and push |
| `MAMMATUS_CONTACT` | — | Contact email for NOAA/NWS User-Agent and Web Push |
| `MAMMATUS_MODELS` | `hrrr,rrfs,gfs,ecmwf,aifs` | Models to offer |
| `MAMMATUS_CACHE_GB` | `10` | Frame cache size cap |
| `TZ` | `America/New_York` | The server's own time zone |

## Limits

- The Sky asks a lot of the graphics chip. It finds its own level on each device, but an old phone or an office PC will draw it more coarsely.
- A forecast says "scattered cumulus from 4,000 feet", not where each one stands: the kind, amount and height of the clouds are the forecast's, the outline of each one is made up. [What is real, and what is drawn](docs/sky-view.md#what-is-real-and-what-is-drawn).
- Radar, warnings and the finest models cover the United States; fronts North America; lightning the Americas and the oceans beside them. The global models and the Sky work everywhere.
- Point forecasts and place search come from Open-Meteo's free service, which has a daily limit per address; a busy server can use [its own](docs/configuration.md).

## Credits

Built on open data from NOAA, NASA, ECMWF, ESA and many others, on photographs from ESO, Hubble and NOIRLab, and on satellite pictures from Esri and EOX. [Who made what, and under which license](docs/credits.md).

## License

MIT

## The other pages

| | |
|---|---|
| [Features](docs/features.md) | Every map, layer and page, one by one |
| [The Sky view](docs/sky-view.md) | How to use it, what is real in it, how it is drawn |
| [Notifications](docs/notifications.md) | Phones, rules, Good skies, reminders |
| [Configuration](docs/configuration.md) | Every variable |
| [Reverse proxy and security](docs/reverse-proxy.md) | Nginx Proxy Manager, and what protects a public server |
| [How it works](docs/how-it-works.md) | Where the data comes from and what happens to it |
| [Development](docs/development.md) | Running from source, tests, releases |
| [Credits](docs/credits.md) | Data, pictures, licenses |
| [Changelog](CHANGELOG.md) | What changed, version by version |
