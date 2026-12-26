# Mammatus: notes for whoever works on it next

The weather on a living globe, and the sky over any place on Earth as it really is. One goal: somebody opens it, stands under their own sky, and says "wow". The Sky view is the keystone; when time is short, spend it there.

## Settled

- **True names.** Clouds and every other weather phenomenon go by their real, scientific names everywhere: cumulus, not fair-weather clouds; CAPE, not storm fuel; aurora borealis. Plain words describe a thing beside its name, above all in Learn, and never replace it. All of them live in `mammatus/static/js/know.js`; cloud names are those of the International Cloud Atlas. A test holds the server, the words and the sky's own sentence to them. The search still knows the nicknames (`also`).
- **Clouds are the most important thing in the app.** Smooth, whole in every frame, moving or still: no grain, no stutter, nothing that sharpens or smears when the view is left alone. Look at them, zoomed in, before every release.
- **Clouds drift at the wind's own speed, 1x.** Only what somebody starts (Play, Sunset, a pass of the space station, the wheel) runs faster, and then the line under the clock says how much. A chosen hour runs on at 1x, too; only a sunset or a sunrise rests. Play starts at 60x.
- **At rest the clouds are finished pictures of single moments, carried along the wind and faded into each other** (`sky/rest.js`). No jitter, no gathering of rays on the screen while nobody moves. The live picture (`GATHER_FS`) is for a turning eye and for running time, and has to be as sharp: the change from one to the other must not show.
- **Nothing pops.** Trees are planted once, near the viewer, and stay. Every change of view (ground, balloon, side view, trips) is a film that keeps height, direction, zoom and hour.
- **What is drawn is what is there.** Kinds, amounts and heights of clouds, light, stars, planets, satellites and the aurora come from data and are never made stronger. What is made up (the outline of a single cloud, a single tree) is said to be so in `docs/sky-view.md`.
- **Surprise me and Find one now show real skies, as they are at this minute,** over land; one surprise in twenty may be out at sea. Every viewpoint in `mammatus/data/places.json` has been looked at in the Sky view. Look at each new one, too.
- **Easy first, everything still there.** Plain words on top, the full data a tap away. Every setting that can be a good default is one.
- **After a minor or major release** people who know the app are met once by what has changed (`ui/welcome.js`, `NEWS`) and offered a short tour that does things instead of pointing at them (`ui/demo.js`).

## Constraints

- No API keys, no accounts elsewhere, no third-party push. The browser side has no dependencies and no build step in development.
- The content policy is `script-src 'self'`: no inline scripts, no `eval`.
- The Sky has to run on an old phone. It measures itself and picks one of eight levels; a new effect needs a place in them, and the lowest must still look right.
- Drift, and anything else that grows with time, is kept near zero, *either side of it* (`wrap` in `sky/view.js`): graphics count in 32 bits, and far from zero clouds stand and jump. Test the four winds, and time run backward.
- A shader's uniforms fit 224 vectors; a `float[n]` counts as n of them. No more than 16 textures.
- At rest nothing asks for a frame that has nothing to show: `calmRate` says how often, `rest()` sleeps, `covered()` stops. A new effect that moves says how often it needs drawing there and never sets `dirty` by itself.
- What belongs to a device (battery saver, the level of detail) is kept on the device, not in the account.
- Units, clocks and time zones are the place's own. Heights and distances are said the way a person would say them.
- Nothing personal in the repo: demo data, screenshots and tests use made-up weather or public places.

## Working on it

- `docs/development.md` has the commands. `tools/demo_server.py` serves the whole app with made-up weather; `python tools/fuzz_ui.py` plays with it at random; `tools/pictures.py` retakes the cloud atlas and the screenshots.
- **Run the built app before a release,** not only the sources: `node tools/build_frontend.mjs`, then open the page it makes. The sources and the bundle can fail apart.
- Without a graphics card everything can be looked at frame by frame, but not judged for speed. Say so, and ask what it does on a real one.
- A release is one commit on `main` with the version in `mammatus/__init__.py`, its section in `CHANGELOG.md`, the docs, and retaken screenshots for what changed.

## Open, and the owner's call

- The *Ground / Fly / Side view* switch gave way to the balloon in 2.0. It can come back.
