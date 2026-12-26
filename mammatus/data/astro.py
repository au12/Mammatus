"""Where the sun and the moon stand, for the parts of the server that care about light: the search for skies worth
seeing and the notices of good evenings. The same low-precision formulas as the browser's (static/js/sky/astro.js):
about 0.01 degrees for the sun, 0.3 for the moon. Everything takes numbers or arrays; times are seconds since 1970.
"""

from __future__ import annotations

import math

import numpy as np

D = math.pi / 180.0


def _days(t):
    return np.asarray(t, np.float64) / 86400.0 + 2440587.5 - 2451545.0


def _horizontal(ra, dec, lat, lon, d):
    """Right ascension and declination (degrees) to azimuth (from north, clockwise) and height."""
    ha = (280.46061837 + 360.98564736629 * d + lon - ra) * D
    phi, de = np.asarray(lat) * D, dec * D
    el = np.arcsin(np.clip(np.sin(phi) * np.sin(de) + np.cos(phi) * np.cos(de) * np.cos(ha), -1.0, 1.0))
    az = np.arctan2(-np.sin(ha) * np.cos(de), np.cos(phi) * np.sin(de) - np.sin(phi) * np.cos(de) * np.cos(ha))
    return (az / D) % 360.0, el / D


def _equatorial(lam, beta, d):
    eps = (23.439 - 0.0000004 * d) * D
    la, b = lam * D, beta * D
    ra = np.arctan2(np.sin(la) * np.cos(eps) - np.tan(b) * np.sin(eps), np.cos(la))
    dec = np.arcsin(np.sin(b) * np.cos(eps) + np.cos(b) * np.sin(eps) * np.sin(la))
    return (ra / D) % 360.0, dec / D


def _sun_longitude(d):
    g = (357.528 + 0.9856003 * d) * D
    return (280.460 + 0.9856474 * d + 1.915 * np.sin(g) + 0.020 * np.sin(2 * g)) % 360.0


def sun(t, lat, lon):
    """Azimuth and height of the sun, degrees; refraction lifts it near the horizon."""
    d = _days(t)
    ra, dec = _equatorial(_sun_longitude(d), 0.0 * d, d)
    az, el = _horizontal(ra, dec, lat, lon, d)
    with np.errstate(all="ignore"):
        lift = 1.02 / np.tan((el + 10.3 / (el + 5.11)) * D) / 60.0
    return az, el + np.where(el > -1.5, lift, 0.0)


def moon(t, lat, lon):
    """Azimuth and height of the moon, how much of it is lit (0..1), and whether it is waxing."""
    d = _days(t)
    m, f = (134.963 + 13.064993 * d) * D, (93.272 + 13.229350 * d) * D
    ms, dm = (357.529 + 0.98560028 * d) * D, (297.850 + 12.190749 * d) * D
    lam = 218.316 + 13.176396 * d + 6.289 * np.sin(m) + 1.274 * np.sin(2 * dm - m) + 0.658 * np.sin(2 * dm) - 0.186 * np.sin(ms) + 0.214 * np.sin(2 * m)
    beta = 5.128 * np.sin(f)
    ra, dec = _equatorial(lam, beta, d)
    az, el = _horizontal(ra, dec, lat, lon, d)
    el = el - np.arcsin(6378.14 / (385001.0 - 20905.0 * np.cos(m))) / D * np.cos(el * D)
    s = _sun_longitude(d)
    return az, el, (1.0 - np.cos(beta * D) * np.cos((lam - s) * D)) / 2.0, (lam - s) % 360.0 < 180.0


def crossing(t: float, lat: float, lon: float, el: float, rising: bool, span: float = 90000.0) -> float | None:
    """The next time the sun crosses a height, rising or setting; None if it doesn't within ``span`` seconds."""
    ts = t + np.arange(0.0, span + 600.0, 600.0)
    f = sun(ts, lat, lon)[1] - el
    hit = np.nonzero((f[:-1] < 0) & (f[1:] >= 0) if rising else (f[:-1] >= 0) & (f[1:] < 0))[0]
    if not len(hit):
        return None
    lo, hi = float(ts[hit[0]]), float(ts[hit[0] + 1])
    for _ in range(14):
        mid = (lo + hi) / 2
        if (float(sun(mid, lat, lon)[1]) < el) == rising:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def ahead(lat: float, lon: float, azimuth: float, km: float) -> tuple[float, float]:
    """The place so many km away in a direction, along the great circle."""
    a, b, la = km / 6371.0, azimuth * D, lat * D
    la2 = math.asin(math.sin(la) * math.cos(a) + math.cos(la) * math.sin(a) * math.cos(b))
    lo2 = lon * D + math.atan2(math.sin(b) * math.sin(a) * math.cos(la), math.cos(a) - math.sin(la) * math.sin(la2))
    return la2 / D, (lo2 / D + 540.0) % 360.0 - 180.0


def distance(lat1, lon1, lat2, lon2):
    """Kilometres between places."""
    p1, p2 = np.asarray(lat1) * D, np.asarray(lat2) * D
    h = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin((np.asarray(lon2) - np.asarray(lon1)) * D / 2) ** 2
    return 2 * 6371.0 * np.arcsin(np.sqrt(np.clip(h, 0, 1)))


def bearing(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """The direction from the first place toward the second."""
    p1, p2, dl = lat1 * D, lat2 * D, (lon2 - lon1) * D
    return math.degrees(math.atan2(math.sin(dl) * math.cos(p2), math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl))) % 360.0
