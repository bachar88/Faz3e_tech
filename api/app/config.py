from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Literal, Self

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEFAULT_SESSION_SECRET = "change-me"  # noqa: S105
TURNSTILE_TEST_SECRET = "1x0000000000000000000000000000000AA"  # noqa: S105


@dataclass(frozen=True)
class AiEndpoint:
    provider: Literal["cloudflare", "groq"]
    base_url: str
    api_key: str
    draft_model: str
    chat_model: str
    configured: bool


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    faz3a_env: Literal["dev", "prod"] = "dev"
    database_url: str = "postgresql+asyncpg://faz3a:faz3a@127.0.0.1:5433/faz3a"
    session_secret: str = DEFAULT_SESSION_SECRET
    cookie_domain: str | None = None
    cookie_secure: bool = False
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]
    google_client_id: str = ""
    resend_api_key: str = ""
    email_from: str = "Faz3a <no-reply@localhost>"
    turnstile_secret: str = TURNSTILE_TEST_SECRET
    ai_provider: Literal["cloudflare", "groq"] = "cloudflare"
    cloudflare_account_id: str = ""
    cloudflare_ai_token: str = ""
    cloudflare_model_draft: str = "@cf/openai/gpt-oss-20b"
    cloudflare_model_chat: str = "@cf/openai/gpt-oss-120b"
    groq_api_key: str = ""
    groq_model_draft: str = "openai/gpt-oss-20b"
    groq_model_chat: str = "openai/gpt-oss-120b"
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = ""
    nominatim_user_agent: str = "Faz3a/0.1"
    client_ip_header: str = ""
    map_style_url: str = "https://tiles.openfreemap.org/styles/positron"
    matching_loop: bool = True
    gc_freeze: bool = True

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip().rstrip("/") for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("cookie_domain", mode="before")
    @classmethod
    def _empty_is_none(cls, value: object) -> object:
        return None if value == "" else value

    @model_validator(mode="after")
    def _prod_needs_real_secrets(self) -> Self:
        if self.faz3a_env == "prod":
            if self.session_secret == DEFAULT_SESSION_SECRET or len(self.session_secret) < 32:
                raise ValueError("SESSION_SECRET must be 32+ random characters in prod")
            if not self.cookie_secure:
                raise ValueError("COOKIE_SECURE must be true in prod")
            if not self.turnstile_secret or self.turnstile_secret.startswith(
                ("1x0000", "2x0000", "3x0000")
            ):
                raise ValueError("TURNSTILE_SECRET must be a real secret in prod, not a test key")
            if not self.resend_api_key:
                raise ValueError("RESEND_API_KEY is required in prod: email codes are never logged")
            # Resend's test sender (onboarding@resend.dev) is accepted: it only reaches the
            # account owner, which is fine while sign-in uses passwords and codes are a fallback.
            if "@" not in self.email_from or any(
                marker in self.email_from for marker in ("localhost", "<domain>")
            ):
                raise ValueError("EMAIL_FROM must be a real sender address in prod")
            if not self.ai_endpoint.configured:
                raise ValueError("The selected AI provider needs its credentials in prod")
        return self

    @property
    def ai_endpoint(self) -> AiEndpoint:
        if self.ai_provider == "groq":
            return AiEndpoint(
                provider="groq",
                base_url="https://api.groq.com/openai/v1",
                api_key=self.groq_api_key,
                draft_model=self.groq_model_draft,
                chat_model=self.groq_model_chat,
                configured=bool(self.groq_api_key),
            )
        account = self.cloudflare_account_id
        return AiEndpoint(
            provider="cloudflare",
            base_url=f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
            api_key=self.cloudflare_ai_token,
            draft_model=self.cloudflare_model_draft,
            chat_model=self.cloudflare_model_chat,
            configured=bool(account and self.cloudflare_ai_token),
        )

    @property
    def is_dev(self) -> bool:
        return self.faz3a_env == "dev"


@lru_cache
def get_settings() -> Settings:
    return Settings()
