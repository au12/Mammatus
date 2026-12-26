"""The flat patterns the Sky view's layer clouds are built from, all tileable.
  cells    broken sheets (altocumulus, stratocumulus): convection cells, from the Swift-Hohenberg equation, which
           describes how a layer heated from below (or cooled from above) breaks up into cells
  rolls    the same with the wind turning over with height: long rolls and ripples
  fibres   cirrus: ice crystals falling out of many small sources and drawn out by the wind
  hooks    cirrus uncinus: fewer, stronger sources, each a head and a long tail
Each is stored as a rank (0..1, evenly spread), so "above 1 - cover" really covers that share of the sky.

    python patterns.py sheets.webp
"""
import numpy as np, cv2
from scipy import fft
N = 1024
rng = np.random.default_rng(7)
kx = fft.fftfreq(N) * N
KX, KY = np.meshgrid(kx, kx)
K2 = KX ** 2 + KY ** 2

def noise(lo, hi, slope=0.0, seed=None):
    r = np.random.default_rng(seed) if seed is not None else rng
    k = np.sqrt(K2); f = fft.fft2(r.standard_normal((N, N)))
    w = np.where((k >= lo) & (k <= hi), np.maximum(k, 1e-3) ** slope, 0)
    x = fft.ifft2(f * w).real
    return (x - x.mean()) / x.std()

def rank(x):
    o = np.argsort(np.argsort(x.ravel(), kind="stable"), kind="stable")
    return (o.reshape(x.shape) + 0.5) / x.size

def warp(x, dx, dy):
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    p = np.pad(x.astype(np.float32), 64, mode="wrap")
    return cv2.remap(p, (xx + dx.astype(np.float32)) % N + 64, (yy + dy.astype(np.float32)) % N + 64, cv2.INTER_CUBIC)

def swift(cells, r, g, steps, roll=0.0, seed=1):
    q = 2 * np.pi / (2 * np.pi * cells) ; k2 = K2 * q * q         # one wavelength to a cell
    kx2 = (KX * q) ** 2
    L = r - (1 - k2) ** 2 - roll * kx2                               # (rolls: the pattern may not vary along x)
    dt = 0.35
    E = 1 / (1 - dt * L)
    u = 0.12 * noise(cells * 0.4, cells * 1.8, seed=seed)
    # how strongly the layer turns over varies from place to place
    rm = 0.14 * noise(1, 5, -1, seed=seed + 50)
    for i in range(steps):
        n = g * u * u - u ** 3 + rm * u
        u = fft.ifft2(E * (fft.fft2(u + dt * n))).real
    return u

def smooth(x, s):
    return fft.ifft2(fft.fft2(x) * np.exp(-0.5 * K2 * (2 * np.pi * s / N) ** 2)).real

def puffs(nx, ny, seed, relax=2, jitter=0.42):
    """Cells of convection seen from above: a packing of rising heads, each pushed about by its neighbours until they
    stand roughly evenly, with sinking lanes between. 1 in the middle of a head, 0 in the lanes."""
    from scipy.spatial import cKDTree
    r = np.random.default_rng(seed)
    j, i = np.mgrid[0:ny, 0:nx]
    p = np.stack([(i + 0.5 * (j % 2) + 0.25 + r.uniform(-jitter, jitter, i.shape)) / nx, (j + 0.5 + r.uniform(-jitter, jitter, i.shape)) / ny], -1).reshape(-1, 2) % 1.0
    sc = np.array([nx, ny * 1.0])                                     # (measured in cells, so stretched cells relax as cells)
    m = 512; gy, gx = np.mgrid[0:m, 0:m]; g = np.stack([(gx + .5) / m, (gy + .5) / m], -1).reshape(-1, 2)
    tile = lambda q: np.concatenate([q + np.array([a, b]) for a in (-1, 0, 1) for b in (-1, 0, 1)])
    for _ in range(relax):
        t = tile(p); _, k = cKDTree(t * sc).query(g * sc, workers=2)
        kk = k % len(p); off = g - t[k]
        cnt = np.bincount(kk, minlength=len(p)); dx = np.bincount(kk, off[:, 0], len(p)) / np.maximum(cnt, 1); dy = np.bincount(kk, off[:, 1], len(p)) / np.maximum(cnt, 1)
        p = (p + 0.7 * np.stack([dx, dy], -1)) % 1.0
    gy, gx = np.mgrid[0:N, 0:N]; g = np.stack([(gx + .5) / N, (gy + .5) / N], -1).reshape(-1, 2)
    t = tile(p); d, k = cKDTree(t * sc).query(g * sc, k=3, workers=2)
    lane = (d[:, 1] - d[:, 0]) / (d[:, 1] + d[:, 0] + 1e-6)
    lane2 = (d[:, 2] - d[:, 0]) / (d[:, 2] + d[:, 0] + 1e-6)
    big = r.uniform(0.80, 1.0, len(p))[k[:, 0] % len(p)]                # some heads stand higher than others
    h = np.minimum(lane, 0.75 * lane2 + 0.08)
    return (np.clip(h, 0, 1) * big).reshape(N, N), lane.reshape(N, N)

def cells():
    a, _ = puffs(30, 34, 3); b, _ = puffs(21, 24, 5); c, _ = puffs(84, 96, 7, 1)
    m = np.clip(0.5 + 0.6 * noise(1, 4, -1, seed=9), 0, 1)
    x = a * m + b * (1 - m)
    # each head is itself a cluster of smaller ones
    x = x * (0.86 + 0.30 * c) + 0.025 * noise(40, 200, -0.8, seed=14)
    x = warp(x, 8 * noise(2, 12, -1, seed=11) + 2.5 * noise(20, 80, -1, seed=15), 8 * noise(2, 12, -1, seed=12) + 2.5 * noise(20, 80, -1, seed=16))
    x += 0.075 * noise(2, 9, -0.8, seed=13)                          # the cover itself is uneven
    return rank(smooth(x, 0.8))

def rolls():
    a, _ = puffs(9, 30, 21, 2, 0.45); c, _ = puffs(70, 90, 27, 1)
    x = a * (0.86 + 0.28 * c) + 0.025 * noise(40, 200, -0.8, seed=28)
    x = warp(x, 10 * noise(2, 9, -1, seed=22), 15 * noise(1, 7, -1, seed=23) + 2.5 * noise(18, 70, -1, seed=26))
    x += 0.075 * noise(2, 7, -0.8, seed=24)
    return rank(smooth(x, 0.8))

def streak(src, length, wav, turn, seed):
    """Each source drawn out down the wind (+x), its trail thinning with distance: a line integral by doubling."""
    v = wav * noise(1, 5, -1.2, seed=seed) + turn * noise(5, 16, -1, seed=seed + 1)
    dx, dy = np.full((N, N), -1.0), v.copy()                         # one pixel back along the stream
    acc = src.astype(np.float32); s = 1
    while s < 6 * length:
        k = np.exp(-s / length)
        acc = acc + k * warp(acc, dx, dy)
        ndx = dx + warp(dx, dx, dy); ndy = dy + warp(dy, dx, dy)
        dx, dy = ndx, ndy; s *= 2
        if s > N: break
    return acc

def fibres():
    src = np.maximum(noise(20, 420, 0.1, seed=31), 0) ** 2.2
    patch = np.clip(0.5 + 0.8 * noise(2, 9, -1, seed=33), 0.02, 2)
    f = streak(src * patch, 95, 0.10, 0.05, 35)
    fine = streak(np.maximum(noise(90, 500, 0, seed=41), 0) ** 3, 48, 0.10, 0.05, 35)
    x = np.log(f / f.mean() + 0.25) + 0.45 * np.log(fine / fine.mean() + 0.35)
    return rank(smooth(x, 0.7))

def hooks():
    n = 210; src = np.zeros((N, N), np.float32); r = np.random.default_rng(43)
    dens = np.clip(noise(1, 5, -1, seed=45), -1, 2)
    put = 0
    while put < n:
        x, y = r.integers(0, N, 2)
        if r.random() > np.clip(0.35 + 0.5 * dens[y, x], 0.03, 1): continue
        put += 1
        a = r.uniform(0.4, 1.4); w = r.uniform(3, 9)
        for _ in range(int(r.integers(6, 18))):                       # a head is a tuft of several small sources
            px, py = int(x + r.normal(0, w * 1.6)) % N, int(y + r.normal(0, w)) % N
            src[py, px] += a * r.uniform(0.3, 1.0)
    src = smooth(src, 1.6)
    t = streak(src * (1 + 0.6 * noise(40, 300, 0, seed=47)).clip(0.05, 3), 120, 0.14, 0.05, 49)
    t = smooth(t, 0.8)
    x = np.log(t / t.max() + 6e-3) + 0.10 * noise(60, 400, -0.3, seed=51) + 0.35 * noise(1, 5, -1, seed=53)
    return rank(x)

if __name__ == "__main__":
    import sys

    # one picture, four squares: cells, rolls; fibres, hooks
    sheet = np.vstack([np.hstack([cells(), rolls()]), np.hstack([fibres(), hooks()])])
    cv2.imwrite(sys.argv[1] if len(sys.argv) > 1 else "sheets.webp", np.round(sheet * 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 88])
