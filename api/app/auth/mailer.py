from email.utils import parseaddr
from typing import Protocol

import httpx
import resend
import structlog

from app.config import Settings

log = structlog.get_logger()


class Mailer(Protocol):
    async def send_code(self, email: str, code: str) -> None: ...


def _text(code: str) -> str:
    return (
        f"Your Faz3a sign-in code is {code}.\n\n"
        "It works for 10 minutes. If you didn't ask for it, you can ignore this email."
    )


class ResendMailer:
    def __init__(self, api_key: str, sender: str) -> None:
        resend.api_key = api_key
        self._sender = sender

    async def send_code(self, email: str, code: str) -> None:
        params: resend.Emails.SendParams = {
            "from": self._sender,
            "to": [email],
            "subject": f"{code} is your Faz3a code",
            "text": _text(code),
        }
        await resend.Emails.send_async(params)


class BrevoMailer:
    """Brevo's transactional API: the sender only has to be a verified address, no DNS."""

    URL = "https://api.brevo.com/v3/smtp/email"

    def __init__(self, api_key: str, sender: str) -> None:
        name, address = parseaddr(sender)
        self._api_key = api_key
        self._sender = {"name": name or "Faz3a", "email": address}

    async def send_code(self, email: str, code: str) -> None:
        async with httpx.AsyncClient(timeout=10.0) as http:
            response = await http.post(
                self.URL,
                headers={"api-key": self._api_key, "accept": "application/json"},
                json={
                    "sender": self._sender,
                    "to": [{"email": email}],
                    "subject": f"{code} is your Faz3a code",
                    "textContent": _text(code),
                },
            )
        if response.is_error:
            log.error("brevo.send_failed", status=response.status_code, body=response.text[:300])
            response.raise_for_status()


class DevLogMailer:
    async def send_code(self, email: str, code: str) -> None:
        log.warning("dev.email_code", to=email, code=code)


def make_mailer(settings: Settings) -> Mailer:
    if settings.brevo_api_key:
        return BrevoMailer(settings.brevo_api_key, settings.email_from)
    if settings.resend_api_key:
        return ResendMailer(settings.resend_api_key, settings.email_from)
    if not settings.is_dev:  # pragma: no cover
        raise RuntimeError("RESEND_API_KEY or BREVO_API_KEY is required outside dev")
    return DevLogMailer()
