"""The simulation's cloud field, some minutes of it -> the tile the app ships.

What is kept is not the cloud water but how far every spot is inside or outside the nearest cloud's surface, for 64
levels from the clouds' base to the highest tops, at four moments. Between two of them the app goes over from the one
distance to the other, and the clouds grow, lean and shrink as they did in the simulation; after the last it goes back
round to the first. Asking for more cover is then a matter of moving the surface outward by so many metres: the same
clouds, larger and closer, as they are on a moister day. How many metres, for a given share of a given level and time of
the round, is the table written beside it.

    python tile.py heaps 1250 live_t31_s_256_96.f32 live_t122_s_256_96.f32 live_t211_s_256_96.f32 live_t301_s_256_96.f32
    (the pictures' name, how deep the field is: metres, and its four moments, 256 x 256 x 96)
"""
import json
import sys

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, label

name, deep, files = sys.argv[1], float(sys.argv[2]), sys.argv[3:7]
n, nz, Lz, L = 256, 96, 3200.0, 10240.0
dz, dx = Lz / nz, L / n
z = (np.arange(nz) + .5) * dz
LO, HI = -900.0, 500.0                         # metres
kb = None


def distances(f):
    """How far inside a cloud's surface (m) every spot is, 64 levels from the common base up."""
    global kb, lev
    s = np.fromfile(f, np.float32).reshape(nz, n, n)
    s = gaussian_filter(s, (0.6, 1.0, 1.0), mode=("nearest", "wrap", "wrap"))
    if kb is None:
        frac = (s > 0).mean((1, 2))
        kb = int(np.argmax(frac > 0.02))
        zb = z[kb] - 0.5 * dz
        lev = zb + deep * (np.arange(64) + .5) / 64
    inside = s > 0
    # shreds too small to be a cloud by themselves are left to the noise
    lab, m = label(np.pad(inside, ((0, 0), (24, 24), (24, 24)), mode="wrap"))
    keep = np.bincount(lab.ravel()) * dx * dx * dz > 190.0 ** 3
    keep[0] = False
    inside = keep[lab][:, 24:-24, 24:-24]
    print(f, "clouds kept", int(keep.sum()), "of", m, "projected cover", round(float(inside.any(0).mean()), 3))
    # below the base the cloud goes on as it is there, so the base is no surface (the shader cuts it flat)
    inside[:kb + 1] = inside[kb + 1]
    P = 40
    e = np.pad(inside, ((0, 0), (P, P), (P, P)), mode="wrap")
    D = distance_transform_edt(e, sampling=(dz, dx, dx)) - distance_transform_edt(~e, sampling=(dz, dx, dx))
    D = D[:, P:-P, P:-P].astype(np.float32)
    D -= np.sign(D) * dx * 0.5
    D = gaussian_filter(D, (0.7, 0.8, 0.8), mode=("nearest", "wrap", "wrap"))
    V = np.zeros((64, n, n), np.float32)
    for k, zz in enumerate(lev):
        a = zz / dz - .5
        i = int(np.floor(a))
        V[k] = D[i] * (1 - a + i) + D[min(i + 1, nz - 1)] * (a - i)
    return np.clip(V, LO, HI)


V = [distances(f) for f in files]
for i, v in enumerate(V):
    q = np.round((v - LO) / (HI - LO) * 255).astype(np.uint8)
    atlas = np.zeros((2048, 2048), np.uint8)
    for k in range(64):
        atlas[(k // 8) * 256:(k // 8 + 1) * 256, (k % 8) * 256:(k % 8 + 1) * 256] = q[k]
    cv2.imwrite(f"{name}-{i}.webp", atlas, [cv2.IMWRITE_WEBP_QUALITY, 88 if i else 92])
# where to put the surface (km) for a share c of a level: 8 levels by 24 shares, c = (i / 23) ^ 2, at each quarter of the
# way from one moment to the next
c = (np.arange(24) / 23.0) ** 2
cut = []
for i in range(len(V)):
    for t in (0, .25, .5, .75):
        v = V[i] * (1 - t) + V[(i + 1) % len(V)] * t
        cut.append([[round(float(x) / 1000, 3) for x in np.quantile(v[j * 8:j * 8 + 8], 1 - np.clip(c, 1e-4, 1 - 1e-4))] for j in range(8)])
json.dump(cut, open(name + "-cut.json", "w"), separators=(",", ":"))
