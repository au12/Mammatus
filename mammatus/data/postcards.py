"""Sky postcards: the skies people kept. Pictures on disk, one folder a person, and a row each in the database.

A picture is drawn again on arrival (whatever was sent, what is kept is a plain JPEG and nothing else), with a small one
beside it for the shelf. The newest hundred of each person stay.
"""

from __future__ import annotations

import io
import json
import logging
import secrets
import shutil
import time
from pathlib import Path

from ..db import get_db

log = logging.getLogger("mammatus.postcards")

MOST = 100
MAX_BYTES = 6 * 1024 * 1024
MAX_SIDE, SMALL = 2600, 480
KEYS = {"name": 80, "where": 80, "line": 200, "lat": None, "lon": None, "at": None, "look": 24, "alt": None, "w": None, "h": None, "tz": 64}


def clean_info(raw) -> dict:
    """What is written on it, and what it takes to go back there."""
    if not isinstance(raw, dict):
        raise ValueError("Not a postcard")
    out = {}
    for k, most in KEYS.items():
        v = raw.get(k)
        if most and isinstance(v, str) and v.strip():
            out[k] = v.strip()[:most]
        elif most is None and isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) < 1e11:
            out[k] = v
    if not (-90 <= out.get("lat", 0) <= 90 and -180 <= out.get("lon", 0) <= 180):
        raise ValueError("Bad place")
    return out


def redraw(data: bytes) -> tuple[bytes, bytes, tuple[int, int]]:
    """The picture and its small one, both as fresh JPEGs."""
    from PIL import Image

    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.format not in ("JPEG", "PNG", "WEBP") or im.width * im.height > 16_000_000 or min(im.size) < 64:
                raise ValueError("Not a picture this keeps")
            im = im.convert("RGB")
    except ValueError:
        raise
    except Exception as exc:                                   # (Pillow raises a zoo of errors on damaged files)
        raise ValueError("Unreadable picture") from exc
    im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    big, small = io.BytesIO(), io.BytesIO()
    im.save(big, "JPEG", quality=90, optimize=False)
    s = im.copy()
    s.thumbnail((SMALL, SMALL), Image.LANCZOS)
    s.save(small, "JPEG", quality=84)
    return big.getvalue(), small.getvalue(), im.size


class Postcards:
    def __init__(self, data_dir: Path):
        self.root = Path(data_dir) / "postcards"

    def _file(self, uid: int, cid: str, small: bool = False) -> Path:
        return self.root / str(int(uid)) / f"{cid}{'-s' if small else ''}.jpg"

    def add(self, uid: int, info, data: bytes) -> dict:
        info = clean_info(info)
        big, small, size = redraw(data)
        info["w"], info["h"] = size
        cid = secrets.token_hex(12)
        folder = self.root / str(int(uid))
        folder.mkdir(parents=True, exist_ok=True)
        self._file(uid, cid).write_bytes(big)
        self._file(uid, cid, True).write_bytes(small)
        now = int(time.time())
        get_db().execute("INSERT INTO postcards(id, user_id, created_at, info, bytes) VALUES(?,?,?,?,?)", (cid, uid, now, json.dumps(info), len(big) + len(small)))
        for old in get_db().all("SELECT id FROM postcards WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1000 OFFSET ?", (uid, MOST)):
            self.remove(uid, old["id"])
        return {"id": cid, "at": now, **info}

    def all(self, uid: int) -> list[dict]:
        rows = get_db().all("SELECT id, created_at, info FROM postcards WHERE user_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?", (uid, MOST))
        return [{**json.loads(r["info"]), "id": r["id"], "at_": r["created_at"]} for r in rows]

    def picture(self, uid: int, cid: str, small: bool = False) -> Path | None:
        if not get_db().one("SELECT 1 x FROM postcards WHERE id=? AND user_id=?", (cid, uid)):
            return None
        f = self._file(uid, cid, small)
        return f if f.is_file() else None

    def remove(self, uid: int, cid: str) -> bool:
        gone = get_db().execute("DELETE FROM postcards WHERE id=? AND user_id=?", (cid, uid)).rowcount > 0
        if gone:
            for small in (False, True):
                self._file(uid, cid, small).unlink(missing_ok=True)
        return gone

    def forget(self, uid: int) -> None:
        shutil.rmtree(self.root / str(int(uid)), ignore_errors=True)

    def usage(self) -> int:
        r = get_db().one("SELECT COALESCE(SUM(bytes), 0) n FROM postcards")
        return int(r["n"]) if r else 0
