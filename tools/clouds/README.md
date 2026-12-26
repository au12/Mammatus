# Where the shapes of the clouds come from

The Sky view's clouds are built from two pictures made here once and shipped with the app
(`mammatus/static/img/sky`). None of this runs on the server or in the browser.

| File | Makes | How |
|---|---|---|
| `les.c` | fields of cloud water | A small large-eddy simulation: warm, moist air rising off sunlit ground, condensing where it cools enough, mixing with the drier air around it. 10 km square, 40 m cells, repeating sideways |
| `tile.py` | `heaps.webp`, `heaps.json` | That field as distances to the nearest cloud's surface, 64 levels from base to top, and a table of how far to move the surface for a given cover |
| `patterns.py` | `sheets.webp` | Four flat patterns: convection cells and rolls (Swift-Hohenberg equation), cirrus fibres and hooks (ice falling out of small sources, drawn out by the wind) |
| `light.c` | numbers to check against | Path tracing through one cumulus-shaped cloud: how bright its sunlit side, its shaded side and its base are, which the app's quick lighting is held to |

```bash
# FFTW (single precision) and OpenMP; half an hour on two cores
gcc -O3 -march=native -ffast-math -fopenmp les.c -o les -lfftw3f -lm
mkdir run && cd run && ../les            # ... m_t1500_s_256_96.f32 is the one the app's tile is cut from
cd .. && pip install numpy scipy opencv-python-headless
python tile.py run/m_t1500_s_256_96.f32 256 96 heaps.webp 1250
python patterns.py sheets.webp
gcc -O3 -march=native -ffast-math -fopenmp light.c -o light -lm && ./light
```

`DECK=70 ../les` runs the other case it knows, a cloud deck cooled from above; the cells in `patterns.py` were drawn to look like it.
