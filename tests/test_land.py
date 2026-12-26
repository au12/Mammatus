"""What covers the land, the mending of the terrain, and the map of the northern lights: no network, made-up files."""

from __future__ import annotations

import asyncio
import gzip
import json
import struct
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest

from mammatus.data import aurora, landcover as LC, terrain as T


def tiff(levels: list[np.ndarray], tile: int = 256) -> bytes:
    """A tiled, deflated, one-byte TIFF with its pictures one after the other, the way the real files are laid out."""
    ifds, blobs, at = [], [], 0
    for a in levels:
        h, w = a.shape
        rows, cols = -(-h // tile), -(-w // tile)
        pad = np.zeros((rows * tile, cols * tile), np.uint8)
        pad[:h, :w] = a
        off, size = [], []
        for r in range(rows):
            for c in range(cols):
                b = zlib.compress(pad[r * tile:(r + 1) * tile, c * tile:(c + 1) * tile].tobytes())
                off.append(at)
                size.append(len(b))
                blobs.append(b)
                at += len(b)
        ifds.append((w, h, off, size))
    head = 8 + sum(2 + 12 * 8 + 4 + 8 * len(o) for _, _, o, _ in ifds)
    out, pos = bytearray(b"II" + struct.pack("<HI", 42, 8)), 8
    for k, (w, h, off, size) in enumerate(ifds):
        n = len(off)
        table = pos + 2 + 12 * 8 + 4
        nxt = table + 8 * n if k + 1 < len(ifds) else 0
        tags = [(256, 4, 1, w), (257, 4, 1, h), (258, 3, 1, 8), (259, 3, 1, 8), (322, 3, 1, tile), (323, 3, 1, tile),
                (324, 4, n, table if n > 1 else head + off[0]), (325, 4, n, table + 4 * n if n > 1 else size[0])]
        out += struct.pack("<H", len(tags)) + b"".join(struct.pack("<HHII", *t) for t in tags) + struct.pack("<I", nxt)
        out += b"".join(struct.pack("<I", head + o) for o in off) + b"".join(struct.pack("<I", s) for s in size)
        pos = table + 8 * n
    assert len(out) == head
    return bytes(out) + b"".join(blobs)


@pytest.fixture
def cover(tmp_path, monkeypatch):
    # one file of 3 degrees: lake in the west, woods in the east, a town in the middle; its neighbours don't exist (the sea)
    big = np.full((1536, 1536), 10, np.uint8)
    big[:, :768] = 80
    big[700:836, 700:836] = 50
    files = {LC.tile_name(46.5, 7.5): tiff([big, big[::2, ::2], big[::4, ::4]])}
    asked = []

    async def get_bytes(url, **kw):
        name = url.split("v200_")[1].split("_Map")[0]
        asked.append(name)
        return files[name][:LC.HEADER] if name in files else None

    async def fetch_ranges(url, ranges, gap=0, **kw):
        b = files[url.split("v200_")[1].split("_Map")[0]]
        return [b[a:z + 1] for a, z in ranges]

    monkeypatch.setattr(LC, "get_bytes", get_bytes)
    monkeypatch.setattr(LC, "fetch_ranges", fetch_ranges)
    s = LC.LandCoverService(tmp_path, ThreadPoolExecutor(2), True)
    s.asked, s.files = asked, files
    return s


def test_land_cover_of_a_place(cover):
    head, maps = LC.unpack(asyncio.run(cover.patch(46.5, 7.5)))
    assert head["size"] == LC.SIZE and head["half"] == [4, 16, 64, 256] and "WorldCover" in head["attribution"]
    assert len(maps) == 4 and maps[0].shape == (4, LC.SIZE, LC.SIZE)
    m, n = maps[1], LC.SIZE
    assert m[LC.WATER][n // 8, n // 8] == 255 and m[LC.TREES][n // 8, -n // 8] == 255, "west is west"
    assert m[LC.BUILT][n // 2, n // 2] == 255 and m[LC.TREES][n // 2, n // 2] == 0
    # the widest square reaches past the file: open sea there
    assert maps[3][LC.WATER][4, 4] == 255 and maps[3][LC.TREES][4, 4] == 0
    # and it is kept: the second time nothing is fetched
    before = len(cover.asked)
    again = asyncio.run(cover.patch(46.5, 7.5))
    assert len(cover.asked) == before and LC.unpack(again)[0] == head


def test_land_cover_where_there_is_none(cover):
    for lat in (-75.0, 84.5):
        head, maps = LC.unpack(asyncio.run(cover.patch(lat, 10.0)))
        assert head["off"] is True and maps == []
    assert not cover.asked


def test_no_woods_past_the_tree_line():
    bare = {"Ilulissat": (69.2, -51.1), "Jan Mayen": (71.0, -8.4), "Longyearbyen": (78.2, 15.6), "Grytviken": (-54.3, -36.5),
            "Utqiagvik": (71.3, -156.8), "Iqaluit": (63.7, -68.5), "Stanley": (-51.7, -57.9), "Port-aux-Francais": (-49.4, 70.2)}
    wooded = {"Vik": (63.4, -19.0), "Tromso": (69.6, 19.0), "Fairbanks": (64.8, -147.7), "Yellowknife": (62.5, -114.4), "Ushuaia": (-54.8, -68.3),
              "Rovaniemi": (66.5, 25.7), "Yakutsk": (62.0, 129.7), "Torshavn": (62.0, -6.8), "Asheville": (35.6, -82.6), "Milford Sound": (-44.6, 167.9)}
    assert [n for n, p in bare.items() if not LC.treeless(*p)] == [] and [n for n, p in wooded.items() if LC.treeless(*p)] == []


def test_damaged_land_cover_files_are_refused_not_drawn(cover):
    from mammatus.data.http import FetchError

    name = LC.tile_name(46.5, 7.5)
    whole = cover.files[name]
    for bad in (b"<html>busy</html>", whole[:40], b"II\x2b\x00" + whole[4:], whole[:8] + b"\xff" * 400 + whole[408:]):
        cover.files[name] = bad
        cover._heads.clear()
        with pytest.raises(FetchError):
            asyncio.run(cover.patch(46.5, 7.501))


def test_names_of_the_files():
    assert LC.tile_name(46.5, 7.5) == "N45E006" and LC.tile_name(-0.1, -0.1) == "S03W003" and LC.tile_name(0, 0) == "N00E000"
    assert LC.tile_name(10, 181) == LC.tile_name(10, -179)


def test_needles_go_and_ridges_stay():
    y, x = np.mgrid[0:200, 0:200].astype(np.float32)
    a = 400 + 300 * np.exp(-((x - y) / 9) ** 2) + 2 * x                # a sharp ridge across a slope
    clean = a.copy()
    a[50, 120] += 900                                                  # a tower, and a pit
    a[150, 40:42] -= 700
    fixed = T.despike(a, 0.03125)
    assert fixed >= 2 and np.abs(a - clean).max() < 60
    b = clean.copy()
    T.despike(b, 0.03125)
    assert np.abs(b - clean).max() < 12, "what is really there stays"


def test_patches_of_a_mask():
    m = np.zeros((9, 12), bool)
    m[1:4, 1:5] = m[3:8, 4] = m[6, 4:10] = True                        # one winding shape
    m[1, 8:11] = True                                                  # and one apart
    lab = T.label(m)
    assert (lab > 0).sum() == m.sum() and len(set(lab[m])) == 2 and lab[1, 1] == lab[6, 9] != lab[1, 9]


def test_hills_in_a_lake_are_put_on_its_level():
    a = np.full((240, 240), 500.0, np.float32)
    a[:, 160:] = 900.0
    water = np.zeros_like(a)
    water[40:200, 20:140] = 1.0
    a[40:200, 20:140] = 433.0
    a[100:110, 60:70] = 640.0                                          # a false hill standing in the water
    T.level_water(a, water)
    assert np.abs(a[41:199, 21:139] - 433.0).max() < 6.0
    assert (a[:, 160:] == 900.0).all()


def test_the_sea_runs_flat_to_the_foot_of_a_cliff():
    y, x = np.mgrid[0:480, 0:480].astype(np.float32)
    water = (x < 240).astype(np.float32)
    a = np.where(x < 240, np.clip((x - 170) * 6.0, 0, None), 420 + (x - 240)).astype(np.float32)
    moved, sea = T.level_water(a, water)                               # (the source's slope ran 170 cells out to sea)
    assert moved > 25000 and (a[:, :240] == 0).all() and (a[:, 240:] >= 420).all()
    assert sea[:, :230].all() and not sea[:, 240:].any()


def test_a_waterfall_keeps_both_its_levels():
    a = np.full((480, 480), 300.0, np.float32)
    water = np.zeros_like(a)
    water[200:260, :] = 1.0
    a[200:260, :250], a[200:260, 250:] = 160.0, 99.0                   # a broad river that drops 61 m
    a[210:250, 60:80] += 25.0                                          # with a false hill in it above the falls
    T.level_water(a, water)
    assert np.abs(a[200:260, :250] - 160.0).max() <= 2.0 and np.abs(a[200:260, 250:] - 99.0).max() <= 2.0


def test_a_mountain_stream_is_left_as_measured():
    y, x = np.mgrid[0:240, 0:240].astype(np.float32)
    a = (200 + 5.0 * x).astype(np.float32)
    water = np.zeros_like(a)
    water[118:121, :] = 1.0
    before = a.copy()
    T.level_water(a, water)
    assert (a == before).all()


def test_the_coarser_map_knows_a_fjord_for_the_sea():
    water = np.ones((240, 240), np.float32)
    a = np.full((240, 240), 16.0, np.float32)                          # (nothing in it lies at sea level)
    T.level_water(a, water)
    assert (a == 16.0).all()
    T.level_water(a, water, np.ones((240, 240), bool))
    assert (a == 0.0).all()


def test_the_geoid_and_who_needs_it():
    for lat, lon, metres in ((63.4, -19.0, 64.8), (69.2, -51.0, 25.3), (62.45, -114.4, -26.8), (56.3, 160.8, 19.5)):
        assert abs(T.geoid(lat, lon) - metres) < 2.5
    assert abs(T.geoid(70.0, 179.99) - T.geoid(70.0, -179.99)) < 0.1 and T.geoid(34.8, -82.4) == 0.0
    assert [T._holds(m) for m in ("", "eudem/a.tif, etopo1/b.tif", "kartverket/a.tif, pgdc_5m/b.tif",
                                  "pgdc_5m/a.tif, eudem/b.tif", "pgdc_5m/a.tif, pgdc_5m/b.tif")] == [0, 0, 1, 2, 3]


def test_heights_above_the_ellipsoid_come_down_to_the_sea():
    rng = np.random.default_rng(3)
    y, x = np.mgrid[0:512, 0:512].astype(np.float32)
    true = np.clip((x - 200) * 0.25, 0, None) + 30 * np.exp(-((x - 400) ** 2 + (y - 300) ** 2) / 4000)
    fine = (true + rng.normal(0, 0.4, true.shape)).astype(np.float32)
    coarse = true.reshape(128, 4, 128, 4).mean(axis=(1, 3)).astype(np.float32)
    high = x >= 230                                                    # the beach itself comes from another survey ...
    high[100:200, 330:420] = False                                     # ... and so does what fills a hole in it
    fine[high] += 65.0
    raw = fine.copy()
    held = np.full((128, 128), 2)
    assert abs(T.above_the_sea(fine, coarse, 65.0, held) / high.sum() - 1.0) < 0.05
    off = np.abs(fine - true)
    assert np.percentile(off, 99) < 3.0 and (off > 20).mean() < 0.002
    left = raw.copy()
    assert T.above_the_sea(left, coarse, 65.0, np.zeros((128, 128), int)) == 0 and (left == raw).all()
    only = (true + 65.0).astype(np.float32)
    T.above_the_sea(only, coarse, 65.0, np.full((128, 128), 3))
    assert np.abs(only - true).max() < 0.01


def test_the_lights_as_a_map():
    grid = np.zeros((181, 360), np.uint8)
    grid[152:162, :] = 60                                              # a ring round the north
    t = 1798243200.0                                                   # 2026-12-26 00:00 UTC
    raw = gzip.decompress(aurora.make_frame(grid, t))
    assert raw[:4] == b"MMF1"
    n = int.from_bytes(raw[4:8], "little")
    head = json.loads(raw[8:8 + n])
    assert head["grid"]["wrap"] and (head["w"], head["h"]) == (720, 361) and head["kind"] == "scalar"
    assert head["max"] <= 60.01 and head["max"] > 50
    # at midnight UTC in December: dark over Iceland (as strong as it was measured), light over the Bering Sea (fainter)
    from mammatus.data.frames import _untransform

    v = _untransform(raw[8 + n:], 361, 720).astype(float) * head["scale"]
    j = round((90 - 66) * 2)
    assert v[j, 340 * 2] > 50 and v[j, 180 * 2] < 0.45 * v[j, 340 * 2] and v[j + 60, 340 * 2] < 1
