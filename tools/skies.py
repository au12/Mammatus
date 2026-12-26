"""One made-up sky for each kind of cloud: the weather of the Learn pages' atlas pictures (tools/pictures.py).

The demo server serves them as the scenes "atlas-Cu", "atlas-Cb" and so on. Each is a box of air with that
cloud in it, at its usual height and thickness, over the real ground of a place that suits it.
"""

from __future__ import annotations

import numpy as np

AVL, PLAINS, LAKES, SMOKY, BOULDER = (35.6, -82.55), (38.42, -99.62), (54.55, -3.15), (35.655, -83.52), (40.0, -105.27)

# where to stand; how high the sun is (degrees) and whether it is on its way down; where to look (from: degrees from
# the sun, or to: a compass heading), how far up, how wide a view; how far above the ground (km)
VIEWS = {
    "Cu": dict(at=AVL, sun=42, down=True, off=110, look=16, fov=64),
    "TCu": dict(at=PLAINS, sun=30, down=True, to=88, look=8, fov=38),
    "Cb": dict(at=PLAINS, sun=20, down=True, to=92, look=10, fov=54),
    "St": dict(at=LAKES, sun=50, down=True, off=120, look=13, fov=66),
    "Sc": dict(at=AVL, sun=40, down=True, off=95, look=18, fov=68),
    "Ns": dict(at=AVL, sun=35, down=True, off=80, look=12, fov=66),
    "Ac": dict(at=AVL, sun=34, down=True, off=70, look=26, fov=70),
    "As": dict(at=PLAINS, sun=24, down=True, off=8, look=17, fov=66),
    "Ci": dict(at=BOULDER, sun=44, down=True, off=95, look=24, fov=70),
    "Cs": dict(at=PLAINS, sun=33, down=True, off=0, look=26, fov=78),
    "Cc": dict(at=AVL, sun=44, down=True, off=80, look=34, fov=62),
    "Fg": dict(at=SMOKY, sun=9, down=False, off=75, look=2, fov=60, up=0.40),
    "mammatus": dict(at=PLAINS, sun=3.2, down=True, off=128, look=27, fov=72),
}
NAMES = tuple(f"atlas-{g}" for g in VIEWS)


def box(sky, scene: str, lat: float, terrain, elev: float):
    """The air for one of NAMES (``sky`` is mammatus.data.sky)."""
    g = scene.removeprefix("atlas-")
    if g == "Ns":
        return sky.synth_box("front", 0.0, lat, terrain, elev)
    n, km, z = sky.N, sky.CELL_KM, sky.ZC
    noise, smooth = sky._fbm2, sky.smoothstep
    ground = {"Fg": 281.0}.get(g, 293.0)
    b = sky.empty_box(ground, elev)
    j, i = np.mgrid[0:n, 0:n].astype(np.float32)
    x, y = (i - (n - 1) / 2) * km, (j - (n - 1) / 2) * km
    b.terrain = np.zeros((n, n), np.float32) if terrain is None else (np.asarray(terrain, np.float32) - elev).astype(np.float32)
    b.u = (5.0 + 16.0 * smooth(0.0, 11000.0, z)).astype(np.float32)
    b.v = (2.0 + 4.0 * np.sin(z / 4000.0)).astype(np.float32)
    sfc = {"t2m": ground + 1.5, "d2m": ground - 12.0, "psfc": 985.0, "vis": 40000.0, "cape": 0.0, "pbl": 900.0}
    maps: dict = {}

    def slab(z0, z1, cover, **kw):
        sky.add_slab(b, z0, z1, cover, **kw)

    def base(height):
        maps["cbase"] = np.full((n, n), height, np.float32)

    if g == "Cu":
        slab(1300.0, 2050.0, 0.10 + 0.34 * noise(3, 0.11), liq=0.5, cum=1.0, ramp=True)
        base(1300.0)
        sfc.update(cape=400.0, pbl=1500.0)
    elif g == "TCu":
        # three towers some 30 km to the east, and nothing overhead to hide them
        slab(1100.0, 1700.0, (0.08 + 0.26 * noise(3, 0.11)) * (x > 12), liq=0.5, cum=1.0, ramp=True)
        for cx, cy, r, top in ((26.0, -1.0, 2.7, 6300.0), (31.0, 8.0, 2.4, 4700.0), (33.0, -9.5, 2.6, 5300.0)):
            d = np.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r)))
            slab(1100.0, top, np.clip(d * 1.6, 0, 1) * (d > 0.22), liq=1.2, cum=1.0, ramp=True)
        base(1100.0)
        sfc.update(cape=1400.0, pbl=1400.0)
    elif g == "Cb":
        # a storm 38 km to the east, its anvil spread north and south across the view, the sun behind the viewer
        cx, cy = 38.0, 4.0
        tower = np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 6.5 ** 2))
        core = np.clip(tower * 1.6, 0, 1) * (tower > 0.2)
        slab(1100.0, 1700.0, (0.05 + 0.24 * noise(3, 0.11)) * (x > 16), liq=0.5, cum=1.0, ramp=True)
        slab(1000.0, 9600.0, core, liq=1.4, cum=1.0, ramp=True)
        along = -(y - cy) / 34.0
        wide = 9.0 + 12.0 * np.clip(np.abs(along), 0, 1)
        anvil = np.clip(np.exp(-((x - cx) / wide) ** 2) * smooth(-0.65, -0.1, along) * (1 - smooth(0.75, 1.1, along)), 0, 1)
        slab(9200.0, 12300.0, np.maximum(anvil, core), ice=0.35, cum=0.1)
        for k in range(sky.NZ):
            if 6500.0 < z[k] < 9800.0:
                b.ice[k] = np.where(b.frac[k] * (tower > 0.2) > 0, 0.5, b.ice[k])
        sky.add_precip(b, 5000.0, 38.0 * np.clip(tower * 1.3 - 0.25, 0, 1))
        maps["refc"] = (62.0 * np.clip(tower * 1.25, 0, 1) - 5.0).astype(np.float32)
        maps["ltng"] = (4.0 * np.clip(tower - 0.4, 0, 1)).astype(np.float32)
        base(1000.0)
        sfc.update(cape=2800.0, pbl=1300.0)
    elif g == "mammatus":
        # the same kind of storm going away to the east, its anvil right overhead with nothing under it, the sun low behind
        cx, cy = 34.0, 6.0
        tower = np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 6.5 ** 2))
        core = np.clip(tower * 1.6, 0, 1) * (tower > 0.2)
        slab(1000.0, 9600.0, core, liq=1.4, cum=1.0, ramp=True)
        anvil = np.clip(1.25 - (((x - 14.0) / 36.0) ** 2 + ((y - 2.0) / 40.0) ** 2), 0, 1)
        slab(8000.0, 11600.0, np.maximum(anvil, core), ice=0.35, cum=0.1)
        sky.add_precip(b, 5000.0, 38.0 * np.clip(tower * 1.3 - 0.25, 0, 1))
        maps["refc"] = (62.0 * np.clip(tower * 1.25, 0, 1) - 5.0).astype(np.float32)
        maps["ltng"] = (4.0 * np.clip(tower - 0.4, 0, 1)).astype(np.float32)
        base(1000.0)
        sfc.update(cape=2800.0, pbl=1300.0)
    elif g == "St":
        slab(420.0, 900.0, 0.94 + 0.06 * noise(3, 0.05), liq=0.26, cum=0.08)
        base(420.0)
        sfc.update(vis=9000.0, d2m=ground - 2.0, pbl=500.0)
    elif g == "Sc":
        slab(1300.0, 1800.0, 0.62 + 0.34 * noise(3, 0.10), liq=0.3, cum=0.50)
        base(1300.0)
    elif g == "Ac":
        slab(3900.0, 4350.0, 0.40 + 0.32 * noise(9, 0.08), liq=0.11, cum=0.95)
    elif g == "As":
        slab(4000.0, 4500.0, 0.97 + 0.03 * noise(9, 0.05), liq=0.0022, cum=0.0)
    elif g == "Ci":
        slab(8800.0, 10300.0, 0.46 * smooth(0.30, 0.72, noise(5, 0.06)), ice=0.020, cum=0.15)
    elif g == "Cs":
        slab(8600.0, 9900.0, 0.94 + 0.06 * noise(5, 0.04), ice=0.007, cum=0.03)
    elif g == "Cc":
        slab(8400.0, 8650.0, 0.60 * smooth(0.30, 0.70, noise(5, 0.07)), ice=0.012, cum=1.0)
    elif g == "Fg":
        slab(0.0, 210.0, 0.96, liq=0.2, cum=0.05)
        base(0.0)
        sfc.update(vis=300.0, d2m=ground + 1.0, pbl=200.0)
    under = (z[:, None, None] + sky.DZ / 2) < b.terrain[None]
    for a in (b.liq, b.ice, b.rain, b.snow, b.frac):
        a[under] = 0.0
    maps.setdefault("cape", np.full((n, n), sfc["cape"], np.float32))
    b.sfc, b.maps = sfc, maps
    return b
