"""The simulation's cloud field -> the tile the app ships.

What is kept is not the cloud water but how far every spot is inside or outside the nearest cloud's surface, for 64
levels from the clouds' base to the highest tops. Asking for more cover is then a matter of moving the surface
outward by so many metres: the same clouds, larger and closer, as they are on a moister day. How many metres, for a
given share of a given level, is the small table written beside it.

    python tile.py <run>_s_256_96.f32 256 96 heaps.webp 1250     (field, its size, its levels, the tile, how deep: metres)
"""
import sys, json, numpy as np, cv2
from scipy.ndimage import gaussian_filter, distance_transform_edt, label
f, n, nz, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
Lz, L = 3200.0, 10240.0
s = np.fromfile(f, np.float32).reshape(nz, n, n)
if n > 256: k = n // 256; s = s.reshape(nz, 256, k, 256, k).mean((2, 4)); n = 256
dz, dx = Lz / nz, L / n
z = (np.arange(nz) + .5) * dz
s = gaussian_filter(s, (0.6, 1.0, 1.0), mode=("nearest", "wrap", "wrap"))
frac = (s > 0).mean((1, 2)); kb = int(np.argmax(frac > 0.02)); zb = z[kb] - 0.5 * dz
zt = zb + float(sys.argv[5]) if len(sys.argv) > 5 else z[np.where(frac > 0.0012)[0].max()] + dz
inside = s > 0
# shreds too small to be a cloud by themselves are left to the noise
pad = np.pad(inside, ((0, 0), (24, 24), (24, 24)), mode="wrap")
lab, m = label(pad); vol = np.bincount(lab.ravel()); keep = vol * dx * dx * dz > (float(sys.argv[6]) if len(sys.argv) > 6 else 190.0) ** 3; keep[0] = False
inside = keep[lab][:, 24:-24, 24:-24]
print("clouds kept", int(keep.sum()), "of", m, "projected cover", round(float(inside.any(0).mean()), 3), "base", zb, "top", zt)
# below the base the cloud goes on as it is there, so the base is no surface (the shader cuts it flat)
ext = inside.copy(); ext[:kb + 1] = inside[kb + 1]
P = 40; e = np.pad(ext, ((0, 0), (P, P), (P, P)), mode="wrap")
D = distance_transform_edt(e, sampling=(dz, dx, dx)) - distance_transform_edt(~e, sampling=(dz, dx, dx))
D = D[:, P:-P, P:-P].astype(np.float32); D -= np.sign(D) * dx * 0.5
D = gaussian_filter(D, (0.7, 0.8, 0.8), mode=("nearest", "wrap", "wrap"))
lev = zb + (zt - zb) * (np.arange(64) + .5) / 64
V = np.zeros((64, 256, 256), np.float32)
for k, zz in enumerate(lev):
    a = zz / dz - .5; i = int(np.floor(a)); t = a - i
    V[k] = D[i] * (1 - t) + D[min(i + 1, nz - 1)] * t
LO, HI = -900.0, 500.0                         # metres
q = np.round(np.clip((V - LO) / (HI - LO), 0, 1) * 255).astype(np.uint8)
atlas = np.zeros((2048, 2048), np.uint8)
for k in range(64): atlas[(k // 8) * 256:(k // 8 + 1) * 256, (k % 8) * 256:(k % 8 + 1) * 256] = q[k]
cv2.imwrite(out, atlas, [cv2.IMWRITE_WEBP_QUALITY, 92])
# where to put the surface (km) for a share c of a level: 16 levels by 24 shares, c = (i / 23) ^ 2
c = (np.arange(24) / 23.0) ** 2
tab = np.zeros((16, 24))
for j in range(16):
    a = V[j * 4:j * 4 + 4].ravel() / 1000
    tab[j] = np.quantile(a, 1 - np.clip(c, 1e-4, 1 - 1e-4))
json.dump([[round(float(x), 3) for x in r] for r in tab], open(out.rsplit(".", 1)[0] + ".json", "w"))
print("cut at base for 5, 15, 30, 60 %:", [round(float(np.quantile(V[1], 1 - x))) for x in (.05, .15, .3, .6)])
