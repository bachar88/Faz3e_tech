import stat
from pathlib import Path
from typing import Any

import pytest
from dotenv import dotenv_values

from app.cli import write_env_prod
from app.config import Settings

FILLED_BY_HAND = {
    "RESEND_API_KEY": "re_live_key",
    "TURNSTILE_SECRET": "0x4AAAAAAA-real-secret",
    "GROQ_API_KEY": "gsk_test",
    "TUNNEL_TOKEN": "eyJhIjoi-token",
}


def test_env_prod_generates_every_secret_and_is_valid_once_filled(tmp_path: Path) -> None:
    out = tmp_path / ".env.prod"
    assert write_env_prod("Faz3a.me", out) == 0
    assert stat.S_IMODE(out.stat().st_mode) == 0o600, "secrets readable by the owner only"
    values = {key: value or "" for key, value in dotenv_values(out).items()}
    assert values["COOKIE_DOMAIN"] == ".faz3a.me"
    assert values["CORS_ORIGINS"] == "https://faz3a.me,https://lab.faz3a.me"
    assert values["CLIENT_IP_HEADER"] == "CF-Connecting-IP"
    assert values["POSTGRES_PASSWORD"] in values["DATABASE_URL"]
    assert len(values["SESSION_SECRET"]) >= 32
    assert values["VAPID_PUBLIC_KEY"]
    assert values["VAPID_PRIVATE_KEY"]

    as_read: dict[str, Any] = {key.lower(): value for key, value in values.items()}
    with pytest.raises(ValueError, match="TURNSTILE_SECRET"):
        Settings(_env_file=None, **as_read)
    filled: dict[str, Any] = as_read | {key.lower(): value for key, value in FILLED_BY_HAND.items()}
    settings = Settings(_env_file=None, **filled)
    assert settings.faz3a_env == "prod"
    assert not settings.is_dev


def test_env_prod_never_replaces_the_keys_phones_subscribed_with(tmp_path: Path) -> None:
    out = tmp_path / ".env.prod"
    out.write_text("VAPID_PRIVATE_KEY=keep-me\n")
    assert write_env_prod("faz3a.me", out) == 1
    assert out.read_text() == "VAPID_PRIVATE_KEY=keep-me\n"


@pytest.mark.parametrize("domain", ["localhost", "faz3a", "-x.me", "a b.me", "https://"])
def test_env_prod_wants_a_domain_name(tmp_path: Path, domain: str) -> None:
    assert write_env_prod(domain, tmp_path / ".env.prod") == 2
    assert not (tmp_path / ".env.prod").exists()
