"""Minimal Stripe Checkout client for proposal deposits.

Talks to Stripe's REST API directly with the standard library so no extra
package is needed. Only three calls are used: create a Checkout Session,
retrieve one, and verify webhook signatures.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.conf import settings

STRIPE_API_BASE = "https://api.stripe.com/v1"
WEBHOOK_TOLERANCE_SECONDS = 300


class StripeError(Exception):
    """Raised when Stripe is not configured or a Stripe request fails."""


def stripe_enabled() -> bool:
    return bool(getattr(settings, "STRIPE_SECRET_KEY", ""))


def to_cents(amount: Decimal | float | str) -> int:
    return int((Decimal(str(amount)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _flatten(prefix: str, value: Any, out: list[tuple[str, str]]) -> None:
    if isinstance(value, dict):
        for key, inner in value.items():
            _flatten(f"{prefix}[{key}]" if prefix else key, inner, out)
    elif isinstance(value, (list, tuple)):
        for idx, inner in enumerate(value):
            _flatten(f"{prefix}[{idx}]", inner, out)
    elif value is not None:
        out.append((prefix, str(value).lower() if isinstance(value, bool) else str(value)))


def _request(method: str, path: str, params: dict | None = None, *, idempotency_key: str = "") -> dict:
    if not stripe_enabled():
        raise StripeError("Online payment is not set up yet.")
    data = None
    url = f"{STRIPE_API_BASE}{path}"
    if params:
        pairs: list[tuple[str, str]] = []
        _flatten("", params, pairs)
        encoded = urllib.parse.urlencode(pairs)
        if method == "GET":
            url = f"{url}?{encoded}"
        else:
            data = encoded.encode("ascii")
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {settings.STRIPE_SECRET_KEY}")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    if idempotency_key:
        req.add_header("Idempotency-Key", idempotency_key)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            message = json.loads(exc.read().decode("utf-8")).get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            message = ""
        raise StripeError(message or f"Stripe returned HTTP {exc.code}.") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise StripeError("Could not reach Stripe. Please try again.") from exc


def create_checkout_session(
    *,
    amount: Decimal,
    description: str,
    customer_email: str,
    success_url: str,
    cancel_url: str,
    metadata: dict[str, str],
    idempotency_key: str,
) -> dict:
    params = {
        "mode": "payment",
        "success_url": success_url,
        "cancel_url": cancel_url,
        "customer_email": customer_email or None,
        "client_reference_id": metadata.get("proposal_id"),
        "metadata": metadata,
        "payment_intent_data": {"metadata": metadata, "description": description},
        "line_items": [
            {
                "quantity": 1,
                "price_data": {
                    "currency": getattr(settings, "STRIPE_CURRENCY", "aud"),
                    "unit_amount": to_cents(amount),
                    "product_data": {"name": description},
                },
            }
        ],
        # Checkout sessions expire after 30 minutes so stale links cannot be paid later.
        "expires_at": int(time.time()) + 30 * 60,
    }
    return _request("POST", "/checkout/sessions", params, idempotency_key=idempotency_key)


def retrieve_checkout_session(session_id: str) -> dict:
    return _request("GET", f"/checkout/sessions/{urllib.parse.quote(session_id, safe='')}")


def verify_webhook(payload: bytes, signature_header: str, *, now: float | None = None) -> dict:
    """Validate a Stripe-Signature header and return the parsed event."""
    secret = getattr(settings, "STRIPE_WEBHOOK_SECRET", "")
    if not secret:
        raise StripeError("Stripe webhook secret is not configured.")
    timestamp = None
    signatures: list[str] = []
    for part in (signature_header or "").split(","):
        key, _, value = part.strip().partition("=")
        if key == "t":
            timestamp = value
        elif key == "v1":
            signatures.append(value)
    if not timestamp or not signatures:
        raise StripeError("Missing Stripe signature.")
    try:
        ts = int(timestamp)
    except ValueError as exc:
        raise StripeError("Invalid Stripe signature timestamp.") from exc
    current = now if now is not None else time.time()
    if abs(current - ts) > WEBHOOK_TOLERANCE_SECONDS:
        raise StripeError("Stripe signature timestamp is too old.")
    signed = f"{timestamp}.".encode("ascii") + payload
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    if not any(hmac.compare_digest(expected, sig) for sig in signatures):
        raise StripeError("Stripe signature does not match.")
    try:
        return json.loads(payload.decode("utf-8"))
    except ValueError as exc:
        raise StripeError("Invalid webhook payload.") from exc
