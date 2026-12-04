"""Lightweight pure-Python PDF 1.4 generator for AlignSolar proposals."""

from __future__ import annotations

import textwrap
from typing import Any

from .agreement_terms import (
    AGREEMENT_INTRO,
    AGREEMENT_SECTIONS,
    CONTRACT_DOCUMENTS_TEXT,
    CONTRACTUAL_WARRANTY_TEXT,
    cooling_off_description,
    grid_application_description,
    special_conditions_text,
    strata_approval_description,
)

PAGE_WIDTH = 595
PAGE_HEIGHT = 842
MARGIN_X = 44
CONTENT_WIDTH = PAGE_WIDTH - (MARGIN_X * 2)

_UNICODE_REPLACEMENTS = {
    "\u2212": "-",
    "\u2013": "-",
    "\u2014": "-",
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2022": "*",
    "\u00b7": "|",
    "\u2192": "->",
    "\u00b2": "2",
}


def _clean_text(value: Any) -> str:
    text = str(value if value is not None else "")
    for src, dst in _UNICODE_REPLACEMENTS.items():
        text = text.replace(src, dst)
    # Encode to WinAnsi (cp1252) safely so PDF Type1 Helvetica never breaks.
    return text.encode("cp1252", errors="replace").decode("cp1252")


def _pdf_escape(text: str) -> str:
    cleaned = _clean_text(text)
    return (
        cleaned.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
    )


def _money(value: Any) -> str:
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        amount = 0.0
    sign = "-" if amount < 0 else ""
    return f"{sign}A${abs(amount):,.2f}"


class _PdfCanvas:
    def __init__(self) -> None:
        self.pages: list[list[str]] = [[]]
        self.y = PAGE_HEIGHT - 44

    @property
    def current(self) -> list[str]:
        return self.pages[-1]

    def ensure_space(self, needed: float) -> None:
        if self.y - needed < 48:
            self.pages.append([])
            self.y = PAGE_HEIGHT - 44

    def draw_rect(self, x: float, y: float, w: float, h: float, rgb: tuple[float, float, float]) -> None:
        r, g, b = rgb
        self.current.append(f"{r:.3f} {g:.3f} {b:.3f} rg {x:.1f} {y:.1f} {w:.1f} {h:.1f} re f")

    def draw_line(self, x1: float, y1: float, x2: float, y2: float, rgb=(0.86, 0.85, 0.81)) -> None:
        r, g, b = rgb
        self.current.append(f"0.7 w {r:.3f} {g:.3f} {b:.3f} RG {x1:.1f} {y1:.1f} m {x2:.1f} {y2:.1f} l S")

    def draw_polyline(self, points: list[tuple[float, float]], rgb=(0.08, 0.12, 0.10), width: float = 1.2) -> None:
        if len(points) < 2:
            return
        r, g, b = rgb
        path = " ".join(
            f"{x:.1f} {y:.1f} {'m' if idx == 0 else 'l'}" for idx, (x, y) in enumerate(points)
        )
        self.current.append(f"{width:.1f} w 1 J 1 j {r:.3f} {g:.3f} {b:.3f} RG {path} S")

    def draw_text(
        self,
        x: float,
        y: float,
        text: str,
        *,
        size: float = 10,
        bold: bool = False,
        rgb: tuple[float, float, float] = (0.12, 0.16, 0.14),
    ) -> None:
        font = "F2" if bold else "F1"
        r, g, b = rgb
        escaped = _pdf_escape(text)
        self.current.append(
            f"BT /{font} {size:g} Tf {r:.3f} {g:.3f} {b:.3f} rg 1 0 0 1 {x:.1f} {y:.1f} Tm ({escaped}) Tj ET"
        )

    def start_new_page(self) -> None:
        if self.current:
            self.pages.append([])
            self.y = PAGE_HEIGHT - 44

    def add_subheading(self, title: str) -> None:
        self.ensure_space(26)
        self.y -= 6
        self.draw_text(MARGIN_X, self.y, title, size=11, bold=True, rgb=(0.10, 0.18, 0.14))
        self.y -= 15

    def add_paragraph(
        self,
        text: str,
        *,
        size: float = 8.8,
        bold: bool = False,
        rgb: tuple[float, float, float] = (0.16, 0.20, 0.18),
        width: int = 96,
        after: float = 6.0,
    ) -> None:
        lines = textwrap.wrap(_clean_text(text), width=width) or [""]
        line_step = size + 3.2
        for line in lines:
            self.ensure_space(line_step + 4)
            self.draw_text(MARGIN_X, self.y, line, size=size, bold=bold, rgb=rgb)
            self.y -= line_step
        self.y -= after

    def add_section_heading(self, title: str) -> None:
        self.ensure_space(34)
        self.y -= 10
        self.draw_text(MARGIN_X, self.y, title.upper(), size=9, bold=True, rgb=(0.14, 0.34, 0.25))
        self.y -= 5
        self.draw_line(MARGIN_X, self.y, PAGE_WIDTH - MARGIN_X, self.y)
        self.y -= 14

    def add_kv(self, label: str, value: Any, *, bold_value: bool = False) -> None:
        val_str = _clean_text(value).strip() or "Not provided"
        wrapped = textwrap.wrap(val_str, width=62) or ["Not provided"]
        self.ensure_space(14 * len(wrapped) + 4)
        self.draw_text(MARGIN_X, self.y, f"{label}:", size=9.5, bold=True, rgb=(0.35, 0.40, 0.38))
        for idx, line in enumerate(wrapped):
            self.draw_text(MARGIN_X + 150, self.y, line, size=9.5, bold=bold_value)
            if idx < len(wrapped) - 1:
                self.y -= 13
        self.y -= 15

    def add_line_item(self, text: str, qty: Any) -> None:
        wrapped = textwrap.wrap(_clean_text(text), width=72) or ["-"]
        self.ensure_space(14 * len(wrapped) + 4)
        for idx, line in enumerate(wrapped):
            prefix = "* " if idx == 0 else "  "
            self.draw_text(MARGIN_X + 4, self.y, f"{prefix}{line}", size=9.5)
            if idx == 0:
                self.draw_text(PAGE_WIDTH - MARGIN_X - 45, self.y, f"Qty: {qty}", size=9.5, bold=True)
            if idx < len(wrapped) - 1:
                self.y -= 13
        self.y -= 15

    def build(self) -> bytes:
        objects: list[bytes] = []

        def add_obj(body: bytes) -> int:
            objects.append(body)
            return len(objects)

        font_regular = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        font_bold = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

        pages_id = add_obj(b"")  # placeholder for /Pages object
        page_ids: list[int] = []

        for commands in self.pages:
            stream = "\n".join(commands).encode("cp1252", errors="replace")
            content_id = add_obj(
                f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream"
            )
            page_id = add_obj(
                (
                    f"<< /Type /Page /Parent {pages_id} 0 R "
                    f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] "
                    f"/Resources << /Font << /F1 {font_regular} 0 R /F2 {font_bold} 0 R >> >> "
                    f"/Contents {content_id} 0 R >>"
                ).encode("ascii")
            )
            page_ids.append(page_id)

        kids = " ".join(f"{pid} 0 R" for pid in page_ids)
        objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
        catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii"))

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = [0]
        for idx, obj in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("ascii"))
            out.extend(obj)
            out.extend(b"\nendobj\n")

        xref_offset = len(out)
        out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

        out.extend(
            (
                f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
                f"startxref\n{xref_offset}\n%%EOF\n"
            ).encode("ascii")
        )
        return bytes(out)


_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _num(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _add_monthly_chart(canvas: _PdfCanvas, monthly: list[Any]) -> None:
    values = [_num(v) for v in monthly]
    peak = max(values) if values else 0
    if len(values) != 12 or peak <= 0:
        return
    chart_h = 90
    canvas.ensure_space(chart_h + 40)
    canvas.draw_text(MARGIN_X, canvas.y, "Estimated generation by month (kWh)", size=9, bold=True, rgb=(0.35, 0.40, 0.38))
    canvas.y -= 12
    base_y = canvas.y - chart_h
    slot = CONTENT_WIDTH / 12
    bar_w = min(26.0, slot - 8)
    canvas.draw_line(MARGIN_X, base_y, PAGE_WIDTH - MARGIN_X, base_y)
    for idx, value in enumerate(values):
        h = (value / peak) * (chart_h - 14)
        x = MARGIN_X + idx * slot + (slot - bar_w) / 2
        canvas.draw_rect(x, base_y, bar_w, h, (0.18, 0.35, 0.28))
        canvas.draw_text(x, base_y + h + 3, f"{value:,.0f}", size=6.5, rgb=(0.35, 0.40, 0.38))
        canvas.draw_text(x + 4, base_y - 11, _MONTHS[idx], size=7.5, rgb=(0.35, 0.40, 0.38))
    canvas.y = base_y - 26


def _add_performance_section(canvas: _PdfCanvas, perf: Any) -> None:
    if not isinstance(perf, dict) or _num(perf.get("annual_kwh")) <= 0:
        return
    canvas.add_section_heading("Estimated Generation & Savings")
    annual = _num(perf.get("annual_kwh"))
    canvas.add_kv("Yearly generation", f"{annual:,.0f} kWh (about {_num(perf.get('daily_average_kwh')):g} kWh a day)")
    savings = perf.get("savings") if isinstance(perf.get("savings"), dict) else None
    if savings:
        canvas.add_kv("First-year savings", f"{_money(savings.get('year1_savings'))} (about {_money(savings.get('monthly_savings'))} a month)", bold_value=True)
        credit = _num(savings.get("bill_credit_monthly"))
        after = f"{_money(credit)}/month credit" if credit > 0 else f"{_money(savings.get('bill_after_monthly'))}/month"
        canvas.add_kv("Bill now -> with solar", f"{_money(savings.get('bill_before_monthly'))}/month -> {after}")
        if savings.get("payback_years") is not None:
            canvas.add_kv("Payback period", f"{_num(savings.get('payback_years')):g} years", bold_value=True)
        canvas.add_kv("25-year savings", _money(round(_num(savings.get("savings_25yr")))))
        canvas.add_kv("Usage covered by solar", f"{_num(savings.get('usage_covered_pct')):g}%")
    if perf.get("co2_tonnes_per_year"):
        canvas.add_kv("CO2 avoided each year", f"{_num(perf.get('co2_tonnes_per_year')):g} tonnes")
    _add_monthly_chart(canvas, perf.get("monthly_kwh") or [])
    note = (
        f"Estimates use Clean Energy Regulator zone {perf.get('zone') or '-'} output, roof direction and shading. "
        "Savings assume current tariffs rising each year and 0.5% yearly panel degradation. "
        "Actual results depend on weather, usage habits and retailer rates."
    )
    for line in textwrap.wrap(note, width=110):
        canvas.ensure_space(12)
        canvas.draw_text(MARGIN_X, canvas.y, line, size=7.5, rgb=(0.45, 0.50, 0.48))
        canvas.y -= 11
    canvas.y -= 4


def _add_signature_section(canvas: _PdfCanvas, signature: Any, deposit: Any) -> None:
    if not isinstance(signature, dict):
        return
    canvas.add_section_heading("Signed Agreement")
    box_w, box_h = 220.0, 70.0
    canvas.ensure_space(box_h + 70)
    top = canvas.y
    bottom = top - box_h
    canvas.draw_line(MARGIN_X, bottom, MARGIN_X + box_w, bottom)
    strokes = signature.get("strokes") or []
    if isinstance(strokes, list):
        for stroke in strokes[:60]:
            if not isinstance(stroke, list):
                continue
            pts = []
            for point in stroke[:1500]:
                try:
                    x, y = float(point[0]), float(point[1])
                except (TypeError, ValueError, IndexError):
                    continue
                pts.append((MARGIN_X + x * box_w, bottom + (1 - y) * box_h))
            canvas.draw_polyline(pts)
    canvas.y = bottom - 14
    canvas.add_kv("Signed by", signature.get("signer_name"), bold_value=True)
    signed_at = str(signature.get("signed_at") or "")
    canvas.add_kv("Signed at", signed_at.replace("T", " ")[:19] + (" UTC" if signed_at else ""))
    if signature.get("document_hash"):
        canvas.add_kv("Document fingerprint", f"SHA-256 {signature.get('document_hash')}")
    if isinstance(deposit, dict) and deposit.get("status") == "paid":
        paid_at = str(deposit.get("paid_at") or "").replace("T", " ")[:16]
        canvas.add_kv("Deposit", f"{_money(deposit.get('amount'))} paid online {paid_at}".strip())


def render_proposal_pdf(data: dict[str, Any], *, company: dict[str, Any] | None = None, proposal_url: str = "") -> bytes:
    """Render a proposal dictionary or serialized payload into a downloadable PDF document."""
    canvas = _PdfCanvas()
    company_info = company or data.get("company_profile") or {}
    company_name = company_info.get("name") or "AlignSolar"
    proposal_id = data.get("id")
    ref_label = f"AS-{int(proposal_id):04d}" if proposal_id else "DRAFT"
    status_label = str(data.get("status") or "draft").upper()

    # Header banner
    banner_y = PAGE_HEIGHT - 96
    canvas.draw_rect(0, banner_y, PAGE_WIDTH, 96, (0.11, 0.24, 0.19))
    canvas.draw_text(MARGIN_X, PAGE_HEIGHT - 38, f"{company_name} — Solar Proposal", size=17, bold=True, rgb=(1, 1, 1))
    canvas.draw_text(
        MARGIN_X,
        PAGE_HEIGHT - 58,
        f"Reference: {ref_label}   |   Status: {status_label}   |   Customer: {data.get('customer_name') or 'Not provided'}",
        size=10,
        rgb=(0.82, 0.90, 0.85),
    )
    if proposal_url:
        canvas.draw_text(MARGIN_X, PAGE_HEIGHT - 76, f"Online link: {proposal_url}", size=8.5, rgb=(0.78, 0.94, 0.72))

    canvas.y = banner_y - 20

    # Company
    contact_line = " | ".join(
        str(x)
        for x in (
            f"ABN {company_info['abn']}" if company_info.get("abn") else "",
            company_info.get("contact_name") or "",
            company_info.get("contact_email") or "",
            company_info.get("contact_phone") or "",
        )
        if x
    )
    if contact_line:
        canvas.add_section_heading("Prepared By")
        canvas.add_kv("Provider", company_name, bold_value=True)
        canvas.add_kv("Contact", contact_line)

    # Customer & Site
    system = data.get("system_details") or {}
    roof = system.get("roof") or {}
    pricing = data.get("pricing") or {}

    canvas.add_section_heading("Customer & Installation Site")
    canvas.add_kv("Full name", data.get("customer_name"))
    canvas.add_kv("Email", data.get("customer_email"))
    canvas.add_kv("Phone", data.get("customer_phone"))
    address = ", ".join(
        str(p)
        for p in (
            data.get("installation_address"),
            data.get("suburb"),
            f"{data.get('state') or ''} {data.get('postcode') or ''}".strip(),
        )
        if p
    )
    canvas.add_kv("Site address", address)
    if data.get("monthly_bill"):
        canvas.add_kv("Monthly bill", _money(data.get("monthly_bill")))
    if system.get("electrical_phase"):
        canvas.add_kv("Electrical phase", system.get("electrical_phase"))
    if system.get("storeys"):
        canvas.add_kv("Storey", system.get("storeys"))

    # Roof & Equipment
    canvas.add_section_heading("Roof & System Specifications")
    _SERVICE_LABELS = {
        "solar_pv": "Solar PV",
        "battery": "Battery",
        "ev_charger": "EV charger",
        "heat_pump": "Hot water heat pump",
        "air_con": "Air conditioning",
    }
    services = system.get("services") or []
    if isinstance(services, list) and services:
        canvas.add_kv("Selected services", ", ".join(_SERVICE_LABELS.get(s, str(s)) for s in services))
    if roof.get("roof_type"):
        canvas.add_kv("Roof type", roof.get("roof_type"))
    if roof.get("pitch_direction"):
        canvas.add_kv("Pitch direction", roof.get("pitch_direction"))
    if roof.get("shading"):
        canvas.add_kv("Shading", roof.get("shading"))
    if roof.get("usable_area_m2"):
        canvas.add_kv("Usable roof area", f"{roof.get('usable_area_m2')} m2")
    if system.get("panel_count"):
        canvas.add_kv("No. of panels", system.get("panel_count"))
    if system.get("solar_size_kw"):
        canvas.add_kv("Solar size", f"{system.get('solar_size_kw')} kW")
    panel_desc = " | ".join(str(x) for x in (system.get("panel_brand"), system.get("panel_model")) if x)
    if panel_desc:
        canvas.add_kv("Solar brand / model", panel_desc)
    if system.get("panel_watts"):
        canvas.add_kv("Panel wattage", f"{system.get('panel_watts')} W")
    inverter_desc = " | ".join(str(x) for x in (system.get("inverter_type"), system.get("inverter_model")) if x)
    if inverter_desc:
        canvas.add_kv("Inverter", inverter_desc)
    battery_kwh = float(system.get("battery_capacity_kwh") or 0)
    if battery_kwh > 0 or system.get("battery_model"):
        bat_desc = " | ".join(
            x for x in (f"{battery_kwh:g} kWh" if battery_kwh > 0 else "", system.get("battery_model") or "") if x
        )
        canvas.add_kv("Battery", bat_desc)
    if system.get("ev_charger_model"):
        canvas.add_kv("EV charger", system.get("ev_charger_model"))
    if system.get("heat_pump_model"):
        canvas.add_kv("Hot water heat pump", system.get("heat_pump_model"))
    if system.get("air_con_model"):
        canvas.add_kv("Air conditioning", system.get("air_con_model"))
    site_work = system.get("site_work") or {}
    switchboard = site_work.get("switchboard") or {}
    if switchboard.get("needed"):
        canvas.add_kv("Switchboard upgrade", switchboard.get("description") or "Required")
    subboard = site_work.get("subboard") or {}
    if subboard.get("needed"):
        canvas.add_kv("Sub-board upgrade", subboard.get("description") or "Required")
    if roof.get("layout_notes"):
        canvas.add_kv("Layout notes", roof.get("layout_notes"))

    # Included items (no individual pricing)
    line_items = pricing.get("line_items") or []
    if line_items:
        canvas.add_section_heading("What Is Included")
        for item in line_items:
            label = item.get("label")
            if label:
                canvas.add_line_item(label, item.get("quantity") or 1)

    # Quote summary & Rebates
    system_price = float(pricing.get("system_price", pricing.get("gross", 0)) or 0)
    solar_stc = float(pricing.get("solar_stc_estimate") or 0)
    battery_rebate = float(pricing.get("battery_incentive_estimate") or 0)
    state_rebate = float(pricing.get("state_rebate_estimate") or 0)
    discount = float(pricing.get("discount") or 0)
    gov_loan = float(pricing.get("gov_loan_estimate") or 0)
    gst_included = float(pricing.get("gst_included") or round(system_price / 11.0, 2))
    incentives_total = solar_stc + battery_rebate + state_rebate + discount
    total_incl_loan = float(pricing.get("total_incl_loan") or max(0.0, system_price - incentives_total))
    estimated_total = float(pricing.get("estimated_total") or max(0.0, total_incl_loan - gov_loan))
    deposit_due = float(
        pricing["deposit_due"]
        if pricing.get("deposit_due") is not None
        else (min(200.0, estimated_total) if estimated_total > 0 else 0.0)
    )

    canvas.add_section_heading("Quote Summary")
    canvas.add_kv("Subtotal", _money(system_price))
    if solar_stc > 0:
        canvas.add_kv("Federal Solar STCs", f"-{_money(solar_stc)}")
    if battery_rebate > 0:
        canvas.add_kv("Federal Battery STCs", f"-{_money(battery_rebate)}")
    if state_rebate > 0:
        canvas.add_kv("State rebate (subject to approval)", f"-{_money(state_rebate)}")
    if discount > 0:
        canvas.add_kv("Discount", f"-{_money(discount)}")
    canvas.add_kv("GST included (10%)", _money(gst_included))
    canvas.add_kv("PRICE PAYABLE TO RETAILER", _money(estimated_total), bold_value=True)
    if gov_loan > 0:
        canvas.add_kv("Total incl. govt loan principal", _money(total_incl_loan))
        canvas.add_kv("Interest-free loan (repayable)", f"-{_money(gov_loan)}")
    canvas.add_kv("Deposit due to commence work", _money(deposit_due))

    _add_performance_section(canvas, system.get("performance"))

    # Payment milestones if positive total
    total_num = float(estimated_total or 0)
    if total_num > 0:
        deposit = min(deposit_due, total_num) if deposit_due > 0 else min(200.0, total_num)
        remaining = max(0.0, total_num - deposit)
        stock = round(remaining / 2.0, 2)
        balance = round(remaining - stock, 2)
        finance = pricing.get("finance") if isinstance(pricing.get("finance"), dict) else None
        if pricing.get("payment_type") == "finance" and finance:
            canvas.add_section_heading("Payment Schedule (Finance)")
            canvas.add_kv("Monthly repayment", f"{_money(finance.get('monthly_repayment'))}/month", bold_value=True)
            try:
                months = int(float(finance.get("term_months") or 0))
            except (TypeError, ValueError):
                months = 0
            if months > 0:
                years = months // 12
                tenure = (
                    f"{years} year{'' if years == 1 else 's'} ({months} months)" if months % 12 == 0 else f"{months} months"
                )
                canvas.add_kv("Tenure", tenure)
        else:
            payment_type = "Finance" if pricing.get("payment_type") == "finance" else "Direct payment"
            canvas.add_section_heading(f"Payment Schedule ({payment_type})")
            canvas.add_kv("1. Deposit (on acceptance)", _money(deposit))
            canvas.add_kv("2. When stock arrives", _money(stock))
            canvas.add_kv("3. On installation day", _money(balance))

    if system.get("customer_note"):
        canvas.add_section_heading("Note for Customer")
        canvas.add_kv("Note", system.get("customer_note"))

    if system.get("delivery_mode") != "estimate":
        _add_full_agreement_section(
            canvas,
            data,
            company_info=company_info,
            system=system,
            system_price=system_price,
            stc_incentive=solar_stc + battery_rebate,
            total_payable=estimated_total,
            deposit_due=deposit_due,
        )

    _add_signature_section(canvas, data.get("signature"), data.get("deposit"))

    return canvas.build()


def _add_full_agreement_section(
    canvas: _PdfCanvas,
    data: dict[str, Any],
    *,
    company_info: dict[str, Any],
    system: dict[str, Any],
    system_price: float,
    stc_incentive: float,
    total_payable: float,
    deposit_due: float,
) -> None:
    canvas.start_new_page()
    canvas.draw_text(MARGIN_X, canvas.y, "Full agreement terms.", size=16, bold=True, rgb=(0.10, 0.18, 0.14))
    canvas.y -= 20
    canvas.add_subheading("Interpretation")
    canvas.add_paragraph(AGREEMENT_INTRO, size=9.0, rgb=(0.28, 0.33, 0.30))

    for section in AGREEMENT_SECTIONS:
        canvas.add_subheading(section["title"])
        if section.get("lead"):
            canvas.add_paragraph(section["lead"], size=8.6, rgb=(0.30, 0.36, 0.33), after=5.0)
        for paragraph in section["paragraphs"]:
            canvas.add_paragraph(paragraph, size=8.5, width=98, after=5.5)

    company_name = company_info.get("name") or "Retailer"
    company_address = ", ".join(
        str(x)
        for x in (
            company_info.get("address"),
            company_info.get("suburb"),
            f"{company_info.get('state') or ''} {company_info.get('postcode') or ''}".strip(),
        )
        if x
    )
    retailer_summary = " | ".join(
        str(x)
        for x in (
            company_name,
            f"ABN {company_info['abn']}" if company_info.get("abn") else "",
            company_address,
            company_info.get("contact_email") or "",
            company_info.get("contact_phone") or "",
        )
        if x
    )
    property_address = ", ".join(
        str(x)
        for x in (
            data.get("installation_address"),
            data.get("suburb"),
            f"{data.get('state') or ''} {data.get('postcode') or ''}".strip(),
        )
        if x
    )

    canvas.add_section_heading("Contract details")
    canvas.add_kv("Retailer", retailer_summary)
    canvas.add_kv("Owner", data.get("customer_name"))
    canvas.add_kv("Property", property_address)
    if system.get("valid_from"):
        canvas.add_kv("Agreement valid from", system.get("valid_from"))
    if system.get("valid_until"):
        canvas.add_kv("Agreement valid to", system.get("valid_until"))
    canvas.add_kv("Execution", "Electronic Signature Process")
    canvas.add_kv("Contract documents", CONTRACT_DOCUMENTS_TEXT)
    canvas.add_kv("Grid connection approval", grid_application_description(system.get("grid_application")))
    canvas.add_kv("Strata approval", strata_approval_description(system.get("strata_approval")))
    canvas.add_kv("System Price", _money(system_price))
    if stc_incentive > 0:
        canvas.add_kv("STC Incentive", f"-{_money(stc_incentive)}")
    canvas.add_kv("Total Price Payable", _money(total_payable), bold_value=True)
    canvas.add_kv("Deposit on acceptance", _money(deposit_due))
    canvas.add_kv("Cooling-off period", cooling_off_description(system.get("sale_origin")))
    canvas.add_kv("Contractual Warranty", CONTRACTUAL_WARRANTY_TEXT)

    canvas.add_subheading("Schedule 1 - Special Conditions")
    canvas.add_paragraph(special_conditions_text(system), size=8.8)

    canvas.add_subheading("Schedule 2 - Schedule of Rates")
    canvas.add_paragraph(
        "As set out in the Proposal, or if not, the rack rates and prices charged by the Retailer at the applicable time.",
        size=8.8,
    )

    canvas.add_subheading("Schedule 3 - System Specifications")
    canvas.add_paragraph(
        'As set out in the "System Details" of the Proposal.',
        size=8.8,
    )
