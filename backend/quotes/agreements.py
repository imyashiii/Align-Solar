"""E-signature and deposit rules for customer proposals."""

from __future__ import annotations

import hashlib
import json
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone

from .models import DepositPayment, Proposal, SecurityAuditLog
from .payments import to_cents
from .security import log_audit_event

MAX_STROKES = 60
MAX_POINTS_PER_STROKE = 1500
MAX_TOTAL_POINTS = 6000
MIN_TOTAL_POINTS = 8


def clean_signature_strokes(raw) -> list[list[list[float]]]:
    """Validate drawn signature strokes.

    The browser sends strokes as lists of [x, y] points normalised to 0..1 of
    the signature pad, so they can be redrawn at any size (screen and PDF).
    Raises ValueError with a customer-friendly message when invalid.
    """
    if not isinstance(raw, list) or not raw:
        raise ValueError("Please draw your signature.")
    if len(raw) > MAX_STROKES:
        raise ValueError("Signature is too complex. Please clear it and sign again.")
    cleaned: list[list[list[float]]] = []
    total = 0
    for stroke in raw:
        if not isinstance(stroke, list) or len(stroke) > MAX_POINTS_PER_STROKE:
            raise ValueError("Signature could not be read. Please clear it and sign again.")
        points = []
        for point in stroke:
            if not isinstance(point, (list, tuple)) or len(point) != 2:
                raise ValueError("Signature could not be read. Please clear it and sign again.")
            try:
                x, y = float(point[0]), float(point[1])
            except (TypeError, ValueError):
                raise ValueError("Signature could not be read. Please clear it and sign again.") from None
            if not (0 <= x <= 1 and 0 <= y <= 1):
                raise ValueError("Signature could not be read. Please clear it and sign again.")
            points.append([round(x, 4), round(y, 4)])
        if points:
            cleaned.append(points)
            total += len(points)
    if total > MAX_TOTAL_POINTS:
        raise ValueError("Signature is too complex. Please clear it and sign again.")
    if total < MIN_TOTAL_POINTS:
        raise ValueError("Please draw your full signature.")
    return cleaned


def proposal_document_hash(proposal: Proposal) -> str:
    """SHA-256 of the customer-visible proposal content, used as a tamper-evident fingerprint."""
    system = dict(proposal.system_details or {})
    system.pop("internal_note", None)
    pricing = dict(proposal.pricing or {})
    pricing.pop("commission", None)
    content = {
        "id": proposal.id,
        "company_id": proposal.company_id,
        "customer_name": proposal.customer_name,
        "customer_email": proposal.customer_email,
        "installation_address": proposal.installation_address,
        "suburb": proposal.suburb,
        "state": proposal.state,
        "postcode": proposal.postcode,
        "monthly_bill": str(proposal.monthly_bill) if proposal.monthly_bill is not None else None,
        "system_details": system,
        "pricing": pricing,
    }
    canonical = json.dumps(content, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def get_signature(proposal: Proposal):
    try:
        return proposal.signature
    except Proposal.signature.RelatedObjectDoesNotExist:
        return None


def deposit_amount(proposal: Proposal) -> Decimal:
    """Deposit is always taken from the saved proposal, never from the browser."""
    pricing = proposal.pricing or {}
    try:
        if pricing.get("deposit_due") is not None:
            amount = Decimal(str(pricing.get("deposit_due")))
        else:
            total = Decimal(str(pricing.get("estimated_total") or 0))
            amount = min(Decimal("100"), total) if total > 0 else Decimal("0")
    except (InvalidOperation, ValueError):
        return Decimal("0")
    return max(Decimal("0"), amount.quantize(Decimal("0.01")))


def paid_deposit(proposal: Proposal):
    return proposal.deposit_payments.filter(status=DepositPayment.STATUS_PAID).first()


def apply_checkout_session(session: dict, *, ip_address: str | None = None) -> DepositPayment | None:
    """Mark a deposit paid when Stripe reports the session as paid for the expected amount.

    Safe to call repeatedly (webhook retries, page refreshes): only the first
    call changes anything.
    """
    session_id = session.get("id") or ""
    with transaction.atomic():
        payment = (
            DepositPayment.objects.select_for_update()
            .select_related("proposal", "proposal__company")
            .filter(stripe_session_id=session_id)
            .first()
        )
        if payment is None:
            return None
        if payment.status == DepositPayment.STATUS_PAID:
            return payment

        if session.get("status") == "expired":
            payment.status = DepositPayment.STATUS_EXPIRED
            payment.save(update_fields=["status"])
            return payment

        amount_ok = int(session.get("amount_total") or 0) == to_cents(payment.amount)
        currency_ok = (session.get("currency") or "").lower() == payment.currency.lower()
        if session.get("payment_status") != "paid" or not amount_ok or not currency_ok:
            return payment

        payment.status = DepositPayment.STATUS_PAID
        payment.paid_at = timezone.now()
        intent = session.get("payment_intent")
        payment.stripe_payment_intent = intent if isinstance(intent, str) else (intent or {}).get("id", "")
        payment.save(update_fields=["status", "paid_at", "stripe_payment_intent"])

        proposal = payment.proposal
        log_audit_event(
            SecurityAuditLog.EVENT_DEPOSIT_PAID,
            f"Customer paid A${payment.amount} deposit for proposal #{proposal.id}.",
            actor_label="customer",
            target_company=proposal.company,
            ip_address=ip_address,
            metadata={"proposal_id": proposal.id, "stripe_session_id": session_id},
        )
        return payment
