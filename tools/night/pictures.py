"""Makes the pictures the Sky's telescope looks at (mammatus/static/img/night) from the originals.

    python tools/night/pictures.py <folder with the originals>

Originals, all free to use with credit (or in the public domain):

  Moon     NASA's CGI Moon Kit, svs.gsfc.nasa.gov/4720: lroc_color_poles_8k.tif as moon8k.tif, ldem_16_uint.tif as ldem16.tif
  Planets  solarsystemscope.com/textures (CC BY 4.0): 2k_jupiter.jpg, 2k_saturn.jpg, 2k_saturn_ring_alpha.png, 2k_mars.jpg
  Photos   ESO, ESA/Hubble and NOIRLab (CC BY 4.0), by their numbers: eso1103a, noao-m45, heic1502b, eso0926a, heic1501a,
           heic1310a, heic0506a, eso1250a, eso1816a. Where each one points is printed on its page, and kept in sky/deep.js.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = Path(sys.argv[1]), Path(__file__).resolve().parents[2] / "mammatus" / "static" / "img" / "night"
OUT.mkdir(parents=True, exist_ok=True)


def save(im: Image.Image, name: str, q: int) -> None:
    im.save(OUT / f"{name}.webp", quality=q, method=6)
    print(f"{name:12s} {im.size} {(OUT / f'{name}.webp').stat().st_size / 1024:6.0f} KB")


def bilinear(a: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = a.shape
    x0, y0 = np.floor(x).astype(int), np.clip(np.floor(y).astype(int), 0, h - 2)
    u, v = (x - x0).astype(np.float32), np.clip(y - y0, 0, 1).astype(np.float32)
    g = lambda j, i: a[j, i % w]  # noqa: E731
    return (g(y0, x0) * (1 - u) + g(y0, x0 + 1) * u) * (1 - v) + (g(y0 + 1, x0) * (1 - u) + g(y0 + 1, x0 + 1) * u) * v


def near_side(size: int):
    """Latitude and longitude (degrees) of every pixel of the Moon's near side, seen from far away, north up."""
    c = (np.arange(size) + 0.5) / size * 2 - 1
    x, y = np.meshgrid(c, -c)
    r2 = x * x + y * y
    k = np.where(r2 > 0.9995, np.sqrt(0.9995 / np.maximum(r2, 1e-9)), 1.0)
    x, y = x * k, y * k
    z = np.sqrt(np.maximum(1 - x * x - y * y, 0))
    return np.degrees(np.arcsin(np.clip(y, -1, 1))), np.degrees(np.arctan2(x, z)), z


def moon() -> None:
    im = Image.open(SRC / "moon8k.tif").convert("L")
    a = np.asarray(im, np.float32)
    h, w = a.shape
    lat, lon, _ = near_side(2048)
    out = bilinear(a, (lon + 180) / 360 * w - 0.5, (90 - lat) / 180 * h - 0.5)
    save(Image.fromarray(np.clip(out * 1.12, 0, 255).astype(np.uint8), "L").convert("RGB"), "moon", 74)
    # the lie of the land, for the long shadows along the edge of the night: how steeply it climbs to the east (left half)
    # and to the north (right half)
    d = np.asarray(Image.open(SRC / "ldem16.tif")).astype(np.float32) * 0.5          # metres, over some level
    h, w = d.shape
    lats = np.radians(90 - (np.arange(h) + 0.5) / h * 180)
    m = 1737400.0 * np.pi / 180 * (360 / w)
    ew = (np.roll(d, -1, 1) - np.roll(d, 1, 1)) / (2 * m * np.maximum(np.cos(lats), 0.05))[:, None]
    ns = -np.gradient(d, axis=0) / m
    lat, lon, _ = near_side(1024)
    px, py = (lon + 180) / 360 * w - 0.5, (90 - lat) / 180 * h - 0.5
    parts = [np.clip(128 + 127 * np.tanh(bilinear(s, px, py) * 2.2), 0, 255) for s in (ew, ns)]
    save(Image.fromarray(np.concatenate(parts, 1).astype(np.uint8), "L").convert("RGB"), "moon-relief", 72)


def planets() -> None:
    for name, size, q in (("jupiter", (1280, 640), 78), ("saturn", (768, 384), 80), ("mars", (1024, 512), 76)):
        save(Image.open(SRC / f"2k_{name}.jpg").convert("RGB").resize(size, Image.LANCZOS), name, q)
    ring = Image.open(SRC / "2k_saturn_ring_alpha.png").convert("RGBA").resize((1024, 1), Image.LANCZOS)
    ring.save(OUT / "ring.png")
    print("ring", (OUT / "ring.png").stat().st_size, "bytes")


def photos() -> None:
    #         original      picture     long side, black point, quality
    for src, name, size, black, q in (
            ("eso1103a", "orion", 1200, 10, 72), ("noao-m45", "pleiades", 1200, 12, 70), ("heic1502b", "andromeda", 1300, 20, 68), ("eso0926a", "eagle", 1100, 12, 66),
            ("heic1501a", "pillars", 1000, 6, 72), ("heic1310a", "ring-nebula", 800, 4, 74), ("heic0506a", "whirlpool", 1100, 8, 72),
            ("eso1250a", "carina", 1200, 14, 64), ("eso1816a", "tarantula", 1200, 14, 62)):
        im = Image.open(SRC / f"{src}.jpg")
        im.draft("RGB", (size * 2, size * 2))
        im = im.convert("RGB")
        if name == "andromeda":          # (the middle 228 by 180 minutes of arc, brightened: the rest is empty sky)
            w, h = im.width * 228 / 362.0, im.height * 180 / 234.12
            im = im.crop((round((im.width - w) / 2), round((im.height - h) / 2), round((im.width + w) / 2), round((im.height + h) / 2)))
        k = size / max(im.size)
        im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
        a = np.asarray(im, np.float32)
        a = np.clip((a - black) * 255 / (255 - black), 0, 255)
        if name == "andromeda":
            a = 255 * (a / 255) ** 0.72
        out = Image.fromarray(a.astype(np.uint8))
        save(out, name, q)
        # (and a small square of its middle, for lists)
        if name != "pillars":
            m = min(out.size) * (0.62 if name in ("andromeda", "tarantula") else 0.9)
            c = (out.width / 2, out.height / 2 if name != "tarantula" else out.height * 0.32)
            save(out.crop((round(c[0] - m / 2), round(c[1] - m / 2), round(c[0] + m / 2), round(c[1] + m / 2))).resize((108, 108), Image.LANCZOS), f"{name}-s", 72)


if __name__ == "__main__":
    moon()
    planets()
    photos()
