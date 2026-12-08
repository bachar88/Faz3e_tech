from typing import Protocol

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


class DevLogMailer:
    async def send_code(self, email: str, code: str) -> None:
        log.warning("dev.email_code", to=email, code=code)


def make_mailer(settings: Settings) -> Mailer:
    if settings.resend_api_key:
        return ResendMailer(settings.resend_api_key, settings.email_from)
    if not settings.is_dev:  # pragma: no cover
        raise RuntimeError("RESEND_API_KEY is required outside dev")
    return DevLogMailer()
