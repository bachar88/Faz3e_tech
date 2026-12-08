import argparse
import asyncio
import base64
import re
import secrets
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import get_settings


async def make_admin(nickname: str, database_url: str | None = None) -> int:
    engine = create_async_engine(database_url or get_settings().database_url)
    try:
        async with engine.begin() as conn:
            found = await conn.scalar(
                text("UPDATE users SET is_admin = true WHERE nickname = :n RETURNING nickname"),
                {"n": nickname},
            )
    finally:
        await engine.dispose()
    if found is None:
        sys.stderr.write(f"No user is called {nickname}. Sign in once first, then retry.\n")
        return 1
    sys.stdout.write(f"{found} is now an admin.\n")
    return 0


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def vapid_keys() -> tuple[str, str]:
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    private = key.private_numbers().private_value.to_bytes(32, "big")
    return _b64url(public), _b64url(private)


def print_vapid() -> int:
    public, private = vapid_keys()
    sys.stdout.write(
        f"VAPID_PUBLIC_KEY={public}\nVAPID_PRIVATE_KEY={private}\n\n"
        "Put these two lines in .env, replacing the empty ones, then restart the API (make dev).\n"
        "Generate them once: new keys cut off every device already subscribed.\n"
    )
    return 0


ENV_PROD = """\
FAZ3A_ENV=prod
POSTGRES_PASSWORD={db_password}
DATABASE_URL=postgresql+asyncpg://faz3a:{db_password}@db:5432/faz3a
SESSION_SECRET={session_secret}
COOKIE_DOMAIN=.{domain}
COOKIE_SECURE=true
CORS_ORIGINS=https://{domain},https://lab.{domain}
CLIENT_IP_HEADER=CF-Connecting-IP
GOOGLE_CLIENT_ID=
RESEND_API_KEY=
EMAIL_FROM=Faz3a <no-reply@{domain}>
TURNSTILE_SECRET=
AI_PROVIDER=cloudflare
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_AI_TOKEN=
CLOUDFLARE_MODEL_DRAFT=@cf/openai/gpt-oss-20b
CLOUDFLARE_MODEL_CHAT=@cf/openai/gpt-oss-120b
GROQ_API_KEY=
GROQ_MODEL_DRAFT=openai/gpt-oss-20b
GROQ_MODEL_CHAT=openai/gpt-oss-120b
VAPID_PUBLIC_KEY={vapid_public}
VAPID_PRIVATE_KEY={vapid_private}
VAPID_SUBJECT=https://lab.{domain}
NOMINATIM_USER_AGENT=Faz3a/0.1 (+https://lab.{domain})
MAP_STYLE_URL=https://tiles.openfreemap.org/styles/positron
TUNNEL_TOKEN=
"""

DOMAIN = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


def write_env_prod(domain: str, out: Path) -> int:
    domain = domain.strip().lower().removeprefix("https://").rstrip("/")
    if not DOMAIN.match(domain):
        sys.stderr.write(f"{domain!r} isn't a domain name like faz3a.me.\n")
        return 2
    if out.exists():
        sys.stderr.write(
            f"{out} exists already. It holds the VAPID keys phones subscribed with: "
            "edit it instead, or move it away first.\n"
        )
        return 1
    vapid_public, vapid_private = vapid_keys()
    out.write_text(
        ENV_PROD.format(
            domain=domain,
            db_password=secrets.token_hex(24),
            session_secret=secrets.token_urlsafe(48),
            vapid_public=vapid_public,
            vapid_private=vapid_private,
        )
    )
    out.chmod(0o600)
    sys.stdout.write(f"Wrote {out} for {domain}. Fill in its empty values next.\n")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    admin = commands.add_parser("admin", help="make a user an admin")
    admin.add_argument("nickname")
    commands.add_parser("vapid", help="generate a Web Push (VAPID) key pair")
    env_prod = commands.add_parser("env-prod", help="write a .env.prod with generated secrets")
    env_prod.add_argument("domain")
    env_prod.add_argument("out", type=Path)
    args = parser.parse_args()
    if args.command == "vapid":
        return print_vapid()
    if args.command == "env-prod":
        return write_env_prod(args.domain, args.out)
    return asyncio.run(make_admin(args.nickname))


if __name__ == "__main__":
    sys.exit(main())
