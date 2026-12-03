"""Paint the Milky Way: an all-sky map for the globe's space backdrop and the Sky view's night sky.

Outputs to mammatus/static/img/:
  milkyway-4k.jpg / milkyway-2k.jpg   equirectangular, equatorial (J2000): x = right ascension 0h..24h
                                      left to right, y = declination +90 (top) .. -90 (bottom)

The colours are matched to a photograph of the galactic core taken from the Blue Ridge (the
reference for this whole look): a peach-white bulge that runs to rust and amber along the band, blue-white
clouds of stars where the dust thins, violet-black lanes of dust laced with filaments, and the pink knots of
glowing hydrogen (the Lagoon, Trifid, Eagle and Omega nebulae near the core). Values are stored as display
(sRGB) colour: the globe shows them as they are, the Sky view turns them back into light.

Everything is placed where it really is on the sky: the band follows the galactic plane, the bulge sits in
Sagittarius, the star clouds (Sagittarius, Scutum, Cygnus, Carina, Norma), the dark nebulae (the Great Rift,
the Pipe, Rho Ophiuchi, the Coalsack) and the bright nebulae, the Magellanic Clouds and Andromeda are at their
catalogue positions. The texture between them is noise read on the sphere itself, so there is no seam.

    python tools/build_milkyway.py [--preview]
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "mammatus" / "static" / "img"

# equatorial (J2000) -> galactic, rows
GAL = np.array([[-0.0548755604, -0.8734370902, -0.4838350155],
                [0.4941094279, -0.4448296300, 0.7469822445],
                [-0.8676661490, -0.1980763734, 0.4559837762]])
D = np.pi / 180


def srgb(c):
    """sRGB 0..255 -> linear."""
    c = np.asarray(c, np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(x):
    x = np.clip(x, 0, None)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


# ---------------------------------------------------------------- noise on the sphere
class Noise:
    """3D gradient noise (improved Perlin) evaluated in numpy."""

    def __init__(self, seed: int):
        rng = np.random.default_rng(seed)
        p = rng.permutation(256)
        self.p = np.concatenate([p, p]).astype(np.int32)
        g = rng.normal(size=(256, 3))
        self.g = (g / np.linalg.norm(g, axis=1, keepdims=True)).astype(np.float32)

    def __call__(self, x, y, z):
        xi, yi, zi = np.floor(x), np.floor(y), np.floor(z)
        xf, yf, zf = (x - xi).astype(np.float32), (y - yi).astype(np.float32), (z - zi).astype(np.float32)
        xi, yi, zi = xi.astype(np.int64) & 255, yi.astype(np.int64) & 255, zi.astype(np.int64) & 255
        u = xf * xf * xf * (xf * (xf * 6 - 15) + 10)
        v = yf * yf * yf * (yf * (yf * 6 - 15) + 10)
        w = zf * zf * zf * (zf * (zf * 6 - 15) + 10)
        p, g = self.p, self.g

        def grad(ix, iy, iz, dx, dy, dz):
            h = p[p[p[ix] + iy] + iz]
            gg = g[h]
            return gg[..., 0] * dx + gg[..., 1] * dy + gg[..., 2] * dz

        n000 = grad(xi, yi, zi, xf, yf, zf)
        n100 = grad(xi + 1, yi, zi, xf - 1, yf, zf)
        n010 = grad(xi, yi + 1, zi, xf, yf - 1, zf)
        n110 = grad(xi + 1, yi + 1, zi, xf - 1, yf - 1, zf)
        n001 = grad(xi, yi, zi + 1, xf, yf, zf - 1)
        n101 = grad(xi + 1, yi, zi + 1, xf - 1, yf, zf - 1)
        n011 = grad(xi, yi + 1, zi + 1, xf, yf - 1, zf - 1)
        n111 = grad(xi + 1, yi + 1, zi + 1, xf - 1, yf - 1, zf - 1)
        x00 = n000 + u * (n100 - n000)
        x10 = n010 + u * (n110 - n010)
        x01 = n001 + u * (n101 - n001)
        x11 = n011 + u * (n111 - n011)
        y0 = x00 + v * (x10 - x00)
        y1 = x01 + v * (x11 - x01)
        return (y0 + w * (y1 - y0)) * 1.15  # roughly -1..1


def _rotations(k=12, seed=99):
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(k):
        q, r = np.linalg.qr(rng.normal(size=(3, 3)))
        out.append(q * np.sign(np.diag(r)))
    return out


ROT = _rotations()


def fbm(n: Noise, P, octaves, lac=2.07, gain=0.5, ridge=False):
    x, y, z = P
    s, a, norm = 0.0, 1.0, 0.0
    for o in range(octaves):
        R = ROT[o % len(ROT)]  # turn every octave so the lattices never line up into a visible grid
        v = n(R[0, 0] * x + R[0, 1] * y + R[0, 2] * z + 17.3 * o, R[1, 0] * x + R[1, 1] * y + R[1, 2] * z - 9.1 * o,
              R[2, 0] * x + R[2, 1] * y + R[2, 2] * z + 4.7 * o)
        if ridge:
            v = 1.0 - np.abs(v)
            v = v * v
        s = s + a * v
        norm += a
        x, y, z = x * lac, y * lac, z * lac
        a *= gain
    return s / norm if ridge else s / norm * 7.5  # plain fbm comes out with a spread of about 1


# ---------------------------------------------------------------- the galaxy
def gauss(l, b, l0, b0, sl, sb=None, rot=0.0):
    """Elliptical gaussian on the sky in galactic degrees (l wraps)."""
    sb = sl if sb is None else sb
    dl = (l - l0 + 180) % 360 - 180
    dl = dl * np.cos(b * D)
    db = b - b0
    if rot:
        c, s = np.cos(rot * D), np.sin(rot * D)
        dl, db = dl * c + db * s, -dl * s + db * c
    return np.exp(-0.5 * ((dl / sl) ** 2 + (db / sb) ** 2))


def sep_eq(ra, dec, ra0, dec0):
    """Angular separation (deg) from an equatorial position given in degrees."""
    c = np.sin(dec * D) * np.sin(dec0 * D) + np.cos(dec * D) * np.cos(dec0 * D) * np.cos((ra - ra0) * D)
    return np.arccos(np.clip(c, -1, 1)) / D


# palette (display sRGB), sampled from the reference photograph
PEACH = srgb([245, 200, 160])     # the bright bulge
CORE = srgb([205, 140, 100])      # bright core glow
RUST = srgb([168, 96, 70])        # the band through the dust's edge
AMBER = srgb([172, 106, 88])      # star fields away from the core
BLUE = srgb([170, 182, 222])      # clouds of young, resolved stars
VIOLET = srgb([88, 72, 104])      # the faint outer glow between the arms
HALPHA = srgb([238, 84, 128])     # glowing hydrogen
OIII = srgb([110, 200, 215])      # the teal heart of the brightest nebulae
REFLECT = srgb([110, 150, 240])   # dust lit by hot stars
ANTARES = srgb([250, 196, 110])   # dust lit by red supergiants
SPACE = srgb([5, 4, 9])           # the dark between
MAUVE = srgb([104, 78, 112])      # faint glow between the lanes
MAUVE_L = float(MAUVE @ np.array([0.2126, 0.7152, 0.0722]))


def galaxy(ra, dec, seed=7):
    """Display-space colour (H, W, 3) for arrays of right ascension / declination in degrees."""
    cr, sr, cd, sd = np.cos(ra * D), np.sin(ra * D), np.cos(dec * D), np.sin(dec * D)
    e = np.stack([cd * cr, cd * sr, sd], -1)
    g = e @ GAL.T
    gx, gy, gz = g[..., 0], g[..., 1], g[..., 2]
    b = np.arcsin(np.clip(gz, -1, 1)) / D
    l = np.arctan2(gy, gx) / D % 360
    ls = (l + 180) % 360 - 180  # -180..180, 0 at the centre
    ab = np.abs(b)

    n1, n2, n3, n4, n5 = (Noise(seed + k) for k in range(5))
    # features run along the plane: squash noise across it
    P = lambda k, zs=1.0: (gx * k, gy * k, gz * k * zs)

    # ---- warp: one field displaces the others, which is what makes clouds look like clouds, not noise
    wx = fbm(n5, P(2.2, 1.6), 3)
    wy = fbm(n5, (gx * 2.2 + 31.0, gy * 2.2, gz * 3.5), 3)
    W = (gx + 0.012 * wx, gy + 0.012 * wy, gz + 0.008 * wx)
    PW = lambda k, zs=1.0: (W[0] * k, W[1] * k, W[2] * k * zs)

    # ---- the disc: brightest from Cygnus through the core to Carina, faint toward the anticentre
    along = (0.30 + 0.70 * np.exp(-0.5 * (ls / 55.0) ** 2)
             + 0.30 * gauss(l, 0, 78, 0, 14, 90) + 0.22 * gauss(l, 0, 290, 0, 18, 90)
             + 0.20 * gauss(l, 0, 322, 0, 14, 90) + 0.10 * gauss(l, 0, 125, 0, 20, 90))
    h = 2.6 + 4.6 * np.exp(-0.5 * (ls / 22.0) ** 2) + 1.2 * gauss(l, 0, 290, 0, 25, 90)
    disc = along * np.exp(-ab / h) * (0.82 + 0.18 * np.exp(-ab / (h * 0.35)))
    thick = 0.075 * along * np.exp(-ab / 16.0)                     # the faint, wide glow
    bulge = 1.25 * gauss(l, b, 0.5, -2.5, 9.5, 7.0) + 0.55 * gauss(l, b, 0.0, -1.5, 22, 12)

    # star clouds (where the dust lets us see deep into the disc)
    clouds_named = (0.80 * gauss(l, b, 2.0, -4.6, 3.2, 2.4)      # Large Sagittarius Star Cloud
                    + 0.45 * gauss(l, b, 12.1, -0.9, 0.9, 0.6)    # Small Sagittarius Star Cloud (M24)
                    + 0.55 * gauss(l, b, 27.5, -2.7, 2.6, 1.9)    # Scutum Star Cloud
                    + 0.45 * gauss(l, b, 77.0, 1.0, 5.0, 2.5)     # Cygnus Star Cloud
                    + 0.35 * gauss(l, b, 330.5, -1.5, 3.5, 2.0)   # Norma Star Cloud
                    + 0.40 * gauss(l, b, 286.5, -1.0, 4.0, 2.0)   # Carina
                    + 0.30 * gauss(l, b, 306.0, -0.5, 4.5, 2.0)   # Crux / Centaurus
                    + 0.18 * gauss(l, b, 135.0, 0.0, 6.0, 2.5))   # Cassiopeia / Perseus

    # clumps of stars on every scale
    clump = fbm(n1, PW(3.0, 1.4), 6)
    clump2 = fbm(n2, PW(11.0, 1.3), 5, gain=0.58)
    grain = fbm(n3, PW(70.0, 1.0), 4, gain=0.72)
    clumpy = np.exp(0.40 * clump + 0.32 * clump2 + 0.20 * grain - 0.18)

    glow = (disc * clumpy + thick * np.exp(0.2 * clump)) + bulge * np.exp(0.25 * clump + 0.15 * clump2) \
        + clouds_named * np.exp(0.35 * clump2 + 0.1 * grain)

    # ---- dust: dark clouds with torn, fractal edges, gathered into a lane along the plane
    big = fbm(n4, PW(3.4, 1.6), 4)                                 # where the clouds are
    mid = fbm(n2, PW(9.5, 1.4), 5, gain=0.55)                                 # their ragged edges
    fine = fbm(n3, PW(28.0, 1.2), 5, gain=0.62)                               # wisps and threads
    wisp = fbm(n4, PW(5.5, 2.2), 4, ridge=True)                   # a few long filaments
    lane_h = 2.8 + 5.0 * np.exp(-0.5 * (ls / 28.0) ** 2)
    layer = np.exp(-0.5 * ((b - 1.2 * np.exp(-0.5 * (ls / 35.0) ** 2) - 0.5 * np.sin(l * D * 2)) / lane_h) ** 2)
    field = 0.75 * big + 0.5 * mid + 0.25 * fine
    tau = np.clip(field + 0.45, 0, None) ** 1.5 * layer * 1.15
    off = np.exp(-ab / 10.0)                                       # clouds drifting off the plane
    tau += np.clip(field - 0.35, 0, None) ** 1.5 * off * 1.0
    tau += np.clip(wisp - 0.86, 0, None) * 7.0 * np.exp(-ab / 8.0) * (0.4 + layer)
    named = (1.6 * gauss(l, b, 30.0, 3.5, 9.0, 2.6, rot=-8)      # Aquila Rift
             + 1.4 * gauss(l, b, 47.0, 2.5, 8.0, 2.2)            # Great Rift through Aquila / Vulpecula
             + 1.5 * gauss(l, b, 72.0, 1.8, 9.0, 2.0)            # Cygnus Rift
             + 1.3 * gauss(l, b, 2.0, 5.2, 1.6, 4.2, rot=35)     # Pipe Nebula (stem)
             + 1.3 * gauss(l, b, 357.0, 7.5, 3.0, 2.0)           # Pipe Nebula (bowl)
             + 1.2 * gauss(l, b, 353.5, 16.5, 3.0, 2.2)          # Rho Ophiuchi
             + 0.9 * gauss(l, b, 6.0, 9.5, 2.0, 5.0, rot=-20)    # dark horse's legs
             + 1.8 * gauss(l, b, 301.0, -1.0, 2.2, 2.0)          # Coalsack
             + 1.0 * gauss(l, b, 174.0, -14.0, 5.0, 3.0)         # Taurus dark clouds
             + 0.9 * gauss(l, b, 340.0, 1.0, 6.0, 1.6))          # Norma / Scorpius lanes
    tau += named * np.clip(1.0 + 0.45 * (mid + 0.4 * fine), 0, None)
    # the star clouds are windows: the dust is thin there
    tau *= 1 - 0.7 * np.clip(clouds_named / 0.6, 0, 1)
    # reddening: blue is lost first, so the edges of the dust glow rust and amber
    trans = np.exp(-tau[..., None] * np.array([0.86, 1.0, 1.2]))

    # ---- colour of the light before the dust
    core_w = np.clip(bulge / 1.25, 0, 1)
    young = np.clip(0.45 + 0.4 * fbm(n1, PW(5.0, 2.0), 4), 0, 1) * np.exp(-ab / 5.0)  # blue clumps in the arms
    young = young * (1 - 0.6 * core_w)
    base = AMBER * (1 - core_w[..., None]) + CORE * core_w[..., None]
    base = base * (1 - 0.55 * young[..., None]) + BLUE * (0.55 * young[..., None])
    hot = np.clip((glow - 1.2) / 2.2, 0, 0.6)                           # the brightest parts burn toward white-peach
    base = base * (1 - hot[..., None]) + PEACH * hot[..., None]
    outer = np.clip(1 - disc / (along * 0.6 + 1e-6), 0, 1) * 0.5      # the faint outskirts lean violet
    base = base * (1 - outer[..., None]) + VIOLET * outer[..., None]
    col = base * glow[..., None] * 0.36
    col += BLUE * clouds_named[..., None] * 0.10                       # star clouds read blue-white in the photo
    col *= trans
    # what dust doesn't swallow it scatters: a faint rust where it is thick
    col += RUST * (np.clip(tau, 0, 2.5) * np.exp(-tau * 0.7))[..., None] * glow[..., None] * 0.018

    # ---- glowing gas (in front of most of the dust)
    neb_tex = np.clip(1.0 + 0.3 * fbm(n5, PW(14.0, 1.0), 4), 0.3, None)
    ha = (1.00 * gauss(l, b, 6.0, -1.2, 0.55, 0.38)          # Lagoon (M8)
          + 0.55 * gauss(l, b, 7.0, -0.25, 0.22)             # Trifid (M20)
          + 0.65 * gauss(l, b, 15.05, -0.68, 0.3, 0.2)       # Omega (M17)
          + 0.45 * gauss(l, b, 17.0, 0.8, 0.35)              # Eagle (M16)
          + 0.20 * gauss(l, b, 351.3, 0.5, 0.8)              # NGC 6357 / 6334
          + 0.18 * gauss(l, b, 343.4, 1.2, 1.2)
          + 0.16 * gauss(l, b, 85.6, -0.8, 1.3, 1.0)         # North America / Pelican
          + 0.05 * gauss(l, b, 78.2, 2.0, 3.0, 2.0)          # Sadr region
          + 0.10 * gauss(l, b, 99.3, 3.7, 1.4)               # IC 1396
          + 0.08 * gauss(l, b, 134.5, 0.9, 1.2, 0.8)         # Heart and Soul
          + 0.95 * gauss(l, b, 287.6, -0.6, 1.0, 0.7)        # Carina Nebula
          + 0.14 * gauss(l, b, 206.3, -2.1, 0.6)             # Rosette
          + 0.12 * gauss(l, b, 160.6, -12.0, 1.6, 0.6, 45)   # California
          + 0.025 * gauss(l, b, 258.0, -2.0, 14.0, 10.0)     # Gum Nebula
          + 0.04 * gauss(l, b, 6.0, 23.0, 4.5)               # zeta Oph
          + 0.04 * gauss(l, b, 195.0, -12.0, 4.0))           # lambda Orionis
    # Barnard's Loop: an arc around Orion's belt
    ring = np.exp(-0.5 * ((np.hypot(((l - 207 + 180) % 360 - 180) * np.cos(b * D), b + 17.0) - 7.0) / 0.7) ** 2)
    ha += 0.035 * ring * np.clip((((l - 207 + 180) % 360 - 180) - 1.0) / 3.0, 0, 1)   # only its eastern arc
    orion = gauss(l, b, 209.0, -19.4, 0.55, 0.45)                    # Orion Nebula: pink with a teal heart
    ha = ha * neb_tex + 0.35 * orion
    col += HALPHA * ha[..., None] * 0.24
    col += OIII * (gauss(l, b, 209.0, -19.4, 0.2) * 0.06 + gauss(l, b, 287.6, -0.6, 0.35) * 0.06
                   + gauss(l, b, 6.0, -1.2, 0.18) * 0.05)[..., None]
    # Rho Ophiuchi's colours: blue reflection by rho Oph, Antares' amber glow, threaded through the dust
    wisps = np.clip(1.0 + 0.6 * clump2, 0, None)
    col += REFLECT * (gauss(l, b, 353.7, 17.7, 1.3, 0.9) * 0.022 * wisps)[..., None]
    col += ANTARES * (gauss(l, b, 351.9, 15.2, 2.4, 1.6) * 0.022 * wisps)[..., None]
    col += REFLECT * (gauss(l, b, 166.6, -23.5, 0.9) * 0.045 * neb_tex)[..., None]   # Pleiades

    # ---- neighbour galaxies
    lmc = np.exp(-0.5 * (sep_eq(ra, dec, 80.9, -69.75) / 2.6) ** 2) * (1 + 0.2 * clump2)
    lmc_bar = np.exp(-0.5 * (sep_eq(ra, dec, 79.0, -69.4) / 0.9) ** 2)
    smc = np.exp(-0.5 * (sep_eq(ra, dec, 13.2, -72.8) / 1.4) ** 2) * (1 + 0.15 * clump2)
    tar = np.exp(-0.5 * (sep_eq(ra, dec, 84.7, -69.1) / 0.35) ** 2)   # Tarantula
    col += (VIOLET * 0.5 + AMBER * 0.5) * (lmc * 0.10 + lmc_bar * 0.12 + smc * 0.08)[..., None]
    col += HALPHA * tar[..., None] * 0.10
    d31 = sep_eq(ra, dec, 10.68, 41.27)
    col += CORE * (np.exp(-0.5 * (d31 / 0.35) ** 2) * 0.10 + np.exp(-0.5 * (d31 / 0.12) ** 2) * 0.12)[..., None]

    # hue follows brightness, as in the photograph: the faint glow is mauve, the bright band salmon and peach
    lum = col @ np.array([0.2126, 0.7152, 0.0722])
    dim = (1 - np.clip((lum - 0.004) / 0.05, 0, 1)) * 0.65
    col = col * (1 - dim[..., None]) + MAUVE * (lum / MAUVE_L)[..., None] * dim[..., None]
    col += SPACE
    # gentle shoulder so the core stays luminous rather than clipping
    col = col / (1 + 0.55 * col)
    out = to_srgb(col)
    # a touch more saturation, the way the photograph renders it
    lum = out @ np.array([0.2126, 0.7152, 0.0722])
    out = lum[..., None] + (out - lum[..., None]) * 1.32
    return np.clip(out, 0, 1)


def render(W: int, seed=7, rows=128):
    H = W // 2
    img = np.zeros((H, W, 3), np.float32)
    ra = (np.arange(W) + 0.5) / W * 360.0
    for y0 in range(0, H, rows):
        y1 = min(H, y0 + rows)
        dec = 90.0 - (np.arange(y0, y1) + 0.5) / H * 180.0
        RA, DEC = np.meshgrid(ra, dec)
        img[y0:y1] = galaxy(RA, DEC, seed)
        print(f"\r{W}: {y1}/{H}", end="", flush=True)
    print()
    return img


def preview(img, path, l0=4.0, b0=-2.0, fov=62.0, w=900, h=1350, roll=-28.0):
    """A gnomonic view centred on galactic (l0, b0), for comparing against the photograph."""
    H, W, _ = img.shape
    f = (w / 2) / np.tan(fov / 2 * D)
    xs, ys = np.meshgrid(np.arange(w) - w / 2 + 0.5, np.arange(h) - h / 2 + 0.5)
    c, s = np.cos(roll * D), np.sin(roll * D)
    xs, ys = xs * c - ys * s, xs * s + ys * c
    # camera basis in galactic coords: forward toward (l0, b0)
    L, B = l0 * D, b0 * D
    fwd = np.array([np.cos(B) * np.cos(L), np.cos(B) * np.sin(L), np.sin(B)])
    up0 = np.array([0, 0, 1.0])
    right = np.cross(fwd, up0); right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    d = fwd[None, None] * f + right[None, None] * (-xs[..., None]) + up[None, None] * (-ys[..., None])
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    e = d @ GAL  # galactic -> equatorial (GAL is orthonormal)
    ra = np.arctan2(e[..., 1], e[..., 0]) / D % 360
    dec = np.arcsin(np.clip(e[..., 2], -1, 1)) / D
    px = np.clip((ra / 360 * W).astype(int), 0, W - 1)
    py = np.clip(((90 - dec) / 180 * H).astype(int), 0, H - 1)
    Image.fromarray((img[py, px] * 255).astype(np.uint8)).save(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true", help="also write previews to /tmp")
    ap.add_argument("--size", type=int, default=4096)
    args = ap.parse_args()
    img = render(args.size)
    im = Image.fromarray((img * 255 + 0.5).astype(np.uint8), "RGB")
    OUT.mkdir(parents=True, exist_ok=True)
    for W, name in ((args.size, "milkyway-4k.jpg"), (args.size // 2, "milkyway-2k.jpg")):
        out = im if W == args.size else im.resize((W, W // 2), Image.LANCZOS)
        out.save(OUT / name, "JPEG", quality=88, optimize=True, progressive=True, subsampling=0)
        print(name, out.size, (OUT / name).stat().st_size // 1024, "KB")
    if args.preview:
        preview(img, "/tmp/mw-core.png")
        preview(img, "/tmp/mw-cygnus.png", l0=60, b0=0, fov=70, roll=0)
        preview(img, "/tmp/mw-carina.png", l0=295, b0=-2, fov=70, roll=0)
        im.resize((2048, 1024), Image.LANCZOS).save("/tmp/mw-allsky.png")


if __name__ == "__main__":
    main()
