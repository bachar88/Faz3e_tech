import base64
import hashlib
import hmac
from typing import Final

ACK_LENGTH: Final = 22


def ack_token(secret: str, alert_id: int) -> str:
    digest = hmac.new(secret.encode(), str(alert_id).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode()[:ACK_LENGTH]


def ack_valid(secret: str, alert_id: int, ack: str) -> bool:
    return hmac.compare_digest(ack_token(secret, alert_id), ack)
