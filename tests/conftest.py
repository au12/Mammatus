import os
import sys
import tempfile
from pathlib import Path

import pytest

_tmp = tempfile.mkdtemp(prefix="mammatus-test-")
os.environ.setdefault("MAMMATUS_DATA_DIR", _tmp)
os.environ.setdefault("MAMMATUS_BACKGROUND", "0")
os.environ.setdefault("MAMMATUS_LOG_LEVEL", "WARNING")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture
def fresh_db(tmp_path):
    """A database of its own (no users yet, so first-run setup is open), swapped in for one test."""
    from mammatus import db as dbmod

    old = dbmod._db
    new = dbmod.Database(tmp_path / "isolated.sqlite3")
    dbmod.set_db(new)
    try:
        yield new
    finally:
        dbmod.set_db(old)
        new.close()


@pytest.fixture
def no_limits(monkeypatch):
    """Rate limiters out of the way (they are per process, and other tests use them too)."""
    from mammatus import app as app_mod, auth as auth_mod
    from mammatus.security import RateLimiter

    for mod, name in [(app_mod, "api_limiter"), (app_mod, "anon_limiter"), (auth_mod, "login_ip_limiter"),
                      (auth_mod, "login_user_limiter"), (auth_mod, "signup_limiter"), (auth_mod, "totp_limiter"),
                      (auth_mod, "reauth_limiter")]:
        monkeypatch.setattr(mod, name, RateLimiter(10**9, 60), raising=False)
