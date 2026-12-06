"""Pure-Python PDF 1.4 generator for AlignSolar proposals.

No third-party packages: pages use the built-in Helvetica font and vector shapes, so the file stays
small and needs nothing beyond the Django app. Text is written as literal strings, so the wording
stays searchable and the tests can check it.
"""

from __future__ import annotations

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
HERO_HEIGHT = 214
CARD_PAD = 16
TOP_Y = PAGE_HEIGHT - 66  # first baseline on a page that follows the running header
BOTTOM_Y = 66  # body text stops above the footer rule
VALUE_SIZE = 8.8
LABEL_SIZE = 7.2

_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

_SERVICE_LABELS = {
    "solar_pv": "Solar PV",
    "battery": "Battery",
    "ev_charger": "EV charger",
    "heat_pump": "Hot water heat pump",
    "air_con": "Air conditioning",
}


def _rgb(hex_code: str) -> tuple[float, float, float]:
    code = hex_code.lstrip("#")
    return tuple(int(code[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


# Colours are the tokens from frontend/src/index.css, so the PDF matches the web proposal.
GREEN_950 = _rgb("0e1f18")
GREEN_800 = _rgb("1d4034")
GREEN_700 = _rgb("2d5a48")
GREEN_INK = _rgb("2f6b45")
LIME = _rgb("b9ed7a")
LIME_SOFT = _rgb("f2f9e8")
LIME_LINE = _rgb("d7eeb8")
INK = _rgb("15231c")
INK_SOFT = _rgb("4a5a51")
MUTED = _rgb("7a867e")
RULE = _rgb("e6e2d6")
WHITE = (1.0, 1.0, 1.0)
HERO_TEXT = _rgb("e8f3ea")
HERO_SUB = _rgb("9fb8aa")

_UNICODE_REPLACEMENTS = {
    "−": "-",
    "–": "-",
    "—": "-",
    "‘": "'",
    "’": "'",
    "“": '"',
    "”": '"',
    "•": "*",
    "·": "|",
    "→": "->",
    "²": "2",
}


def _clean_text(value: Any) -> str:
    text = str(value if value is not None else "")
    for src, dst in _UNICODE_REPLACEMENTS.items():
        text = text.replace(src, dst)
    # Encode to WinAnsi (cp1252) safely so PDF Type1 Helvetica never breaks.
    return text.encode("cp1252", errors="replace").decode("cp1252")


def _pdf_escape(text: str) -> str:
    cleaned = _clean_text(text)
    return cleaned.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _money(value: Any) -> str:
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        amount = 0.0
    sign = "-" if amount < 0 else ""
    return f"{sign}A${abs(amount):,.2f}"


def _optional_amount(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return None


def _num(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _has_text(value: Any) -> bool:
    return _clean_text(value).strip() != ""


def _direct_payment_schedule(total: float, deposit_due: float, pricing: dict[str, Any]) -> tuple[float, float, float]:
    """Deposit, stock delivery and balance for direct payment.

    Mirrors buildPaymentSchedule in the frontend: the default is the deposit then an even split of
    what is left. An entered stock delivery or balance replaces its default, and the other takes the rest.
    """
    schedule = pricing.get("payment_schedule") if isinstance(pricing.get("payment_schedule"), dict) else {}
    stock_override = _optional_amount(schedule.get("stock_delivery"))
    balance_override = _optional_amount(schedule.get("balance"))
    deposit = min(max(0.0, deposit_due), total)
    remaining = round(total - deposit, 2)
    if stock_override is None and balance_override is None:
        stock = round(remaining / 2.0, 2)
        balance = round(remaining - stock, 2)
    elif balance_override is None:
        stock = stock_override
        balance = round(remaining - stock, 2)
    elif stock_override is None:
        balance = balance_override
        stock = round(remaining - balance, 2)
    else:
        stock, balance = stock_override, balance_override
    return deposit, stock, balance


# Helvetica and Helvetica-Bold advance widths for ASCII 32-126, in 1/1000 em. They let text be
# right-aligned and wrapped by measured width instead of by character count.
_REGULAR_WIDTHS = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611,
    722, 667, 944, 667, 667, 611,
    278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278,
    556, 500, 722, 500, 500, 500,
    334, 260, 334, 584,
]
_BOLD_WIDTHS = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611,
    722, 667, 944, 667, 667, 611,
    333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333,
    611, 556, 778, 556, 556, 500,
    389, 280, 389, 584,
]
_WIDTH_TABLES = {
    False: dict(zip(range(32, 127), _REGULAR_WIDTHS)),
    True: dict(zip(range(32, 127), _BOLD_WIDTHS)),
}


def text_width(value: Any, size: float, bold: bool = False) -> float:
    table = _WIDTH_TABLES[bool(bold)]
    return sum(table.get(ord(ch), 556) for ch in _clean_text(value)) * size / 1000.0


def _break_word(word: str, size: float, bold: bool, max_width: float) -> list[str]:
    """Split a single unbroken token (a hash, a URL) into pieces that each fit the width."""
    if text_width(word, size, bold) <= max_width:
        return [word]
    pieces: list[str] = []
    current = ""
    for ch in word:
        if current and text_width(current + ch, size, bold) > max_width:
            pieces.append(current)
            current = ch
        else:
            current += ch
    pieces.append(current)
    return pieces


def wrap_text(value: Any, size: float, bold: bool, max_width: float) -> list[str]:
    lines: list[str] = []
    current = ""
    for word in _clean_text(value).split():
        for piece in _break_word(word, size, bold, max_width):
            candidate = f"{current} {piece}" if current else piece
            if current and text_width(candidate, size, bold) > max_width:
                lines.append(current)
                current = piece
            else:
                current = candidate
    if current or not lines:
        lines.append(current)
    return lines


def _c(rgb: tuple[float, float, float]) -> str:
    r, g, b = rgb
    return f"{r:.3f} {g:.3f} {b:.3f}"


def _op_text(
    x: float,
    y: float,
    value: Any,
    *,
    size: float = 9.0,
    bold: bool = False,
    color: tuple[float, float, float] = INK,
    spacing: float = 0.0,
) -> str:
    font = "F2" if bold else "F1"
    return (
        f"BT /{font} {size:g} Tf {spacing:.2f} Tc {_c(color)} rg 1 0 0 1 {x:.2f} {y:.2f} Tm "
        f"({_pdf_escape(str(value))}) Tj 0 Tc ET"
    )


def _op_rect(x: float, y: float, w: float, h: float, fill: tuple[float, float, float]) -> str:
    return f"{_c(fill)} rg {x:.2f} {y:.2f} {w:.2f} {h:.2f} re f"


def _rounded_path(x: float, y: float, w: float, h: float, r: float) -> str:
    r = max(0.0, min(r, w / 2, h / 2))
    k = 0.5523 * r
    return " ".join(
        [
            f"{x + r:.2f} {y:.2f} m",
            f"{x + w - r:.2f} {y:.2f} l",
            f"{x + w - r + k:.2f} {y:.2f} {x + w:.2f} {y + r - k:.2f} {x + w:.2f} {y + r:.2f} c",
            f"{x + w:.2f} {y + h - r:.2f} l",
            f"{x + w:.2f} {y + h - r + k:.2f} {x + w - r + k:.2f} {y + h:.2f} {x + w - r:.2f} {y + h:.2f} c",
            f"{x + r:.2f} {y + h:.2f} l",
            f"{x + r - k:.2f} {y + h:.2f} {x:.2f} {y + h - r + k:.2f} {x:.2f} {y + h - r:.2f} c",
            f"{x:.2f} {y + r:.2f} l",
            f"{x:.2f} {y + r - k:.2f} {x + r - k:.2f} {y:.2f} {x + r:.2f} {y:.2f} c",
            "h",
        ]
    )


def _op_rounded(
    x: float,
    y: float,
    w: float,
    h: float,
    r: float,
    *,
    fill: tuple[float, float, float] | None = None,
    stroke: tuple[float, float, float] | None = None,
    stroke_w: float = 0.8,
) -> str:
    path = _rounded_path(x, y, w, h, r)
    if fill is not None and stroke is not None:
        return f"{_c(fill)} rg {_c(stroke)} RG {stroke_w:.2f} w {path} B"
    if fill is not None:
        return f"{_c(fill)} rg {path} f"
    return f"{_c(stroke or RULE)} RG {stroke_w:.2f} w {path} S"


def _op_line(
    x1: float, y1: float, x2: float, y2: float, color: tuple[float, float, float] = RULE, width: float = 0.7
) -> str:
    return f"{width:.2f} w {_c(color)} RG {x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S"


def _op_polyline(points: list[tuple[float, float]], color: tuple[float, float, float] = INK, width: float = 1.2) -> str:
    path = " ".join(f"{x:.2f} {y:.2f} {'m' if idx == 0 else 'l'}" for idx, (x, y) in enumerate(points))
    return f"{width:.2f} w 1 J 1 j {_c(color)} RG {path} S"


def _write_pdf(streams: list[bytes]) -> bytes:
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    font_regular = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    font_bold = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    pages_id = add_obj(b"")  # placeholder, filled in once the page ids are known
    page_ids: list[int] = []
    for stream in streams:
        content_id = add_obj(f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream")
        page_ids.append(
            add_obj(
                (
                    f"<< /Type /Page /Parent {pages_id} 0 R "
                    f"/MediaBox [0 0 {PAGE_WIDTH} {PAGE_HEIGHT}] "
                    f"/Resources << /Font << /F1 {font_regular} 0 R /F2 {font_bold} 0 R >> >> "
                    f"/Contents {content_id} 0 R >>"
                ).encode("ascii")
            )
        )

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


class _PdfCanvas:
    """Collects drawing commands page by page. Layout runs top-down; PDF space runs bottom-up."""

    def __init__(self, *, brand: str, reference: str) -> None:
        self.pages: list[list[str]] = [[]]
        self.y = PAGE_HEIGHT - HERO_HEIGHT - 26
        self.brand = brand
        self.reference = reference

    @property
    def current(self) -> list[str]:
        return self.pages[-1]

    def add(self, op: str) -> None:
        self.current.append(op)

    def new_page(self) -> None:
        self.pages.append([])
        self.y = TOP_Y

    def start_new_page(self) -> None:
        if self.current:
            self.new_page()

    def ensure_space(self, needed: float) -> None:
        if self.y - needed < BOTTOM_Y:
            self.new_page()

    def heading(self, title: str, keep: float = 84) -> None:
        # `keep` is how much room the heading needs to stay with the block it introduces.
        self.ensure_space(keep)
        self.y -= 14
        self.add(_op_text(MARGIN_X, self.y, title.upper(), size=8.2, bold=True, color=GREEN_700, spacing=0.9))
        self.y -= 18

    def subheading(self, title: str) -> None:
        self.ensure_space(40)
        self.y -= 8
        self.add(_op_text(MARGIN_X, self.y, title, size=10, bold=True, color=INK))
        self.y -= 15

    def paragraph(
        self,
        value: Any,
        *,
        size: float = 8.6,
        bold: bool = False,
        color: tuple[float, float, float] = INK_SOFT,
        after: float = 6.0,
        leading: float = 1.45,
    ) -> None:
        step = size * leading
        for line in wrap_text(value, size, bold, CONTENT_WIDTH):
            self.ensure_space(step)
            self.add(_op_text(MARGIN_X, self.y, line, size=size, bold=bold, color=color))
            self.y -= step
        self.y -= after

    def tiles(self, items: list[tuple[str, str, str]]) -> None:
        if not items:
            return
        gap = 10
        width = (CONTENT_WIDTH - gap * (len(items) - 1)) / len(items)
        height = 64
        self.ensure_space(height + 12)
        top = self.y
        for idx, (label, value, sub) in enumerate(items):
            x = MARGIN_X + idx * (width + gap)
            self.add(_op_rounded(x, top - height, width, height, 10, fill=LIME_SOFT, stroke=LIME_LINE))
            self.add(_op_text(x + 12, top - 18, label.upper(), size=6.6, bold=True, color=GREEN_700, spacing=0.5))
            self.add(_op_text(x + 12, top - 38, value, size=13, bold=True, color=INK))
            if sub:
                self.add(_op_text(x + 12, top - 52, sub, size=7.0, color=INK_SOFT))
        self.y = top - height - 14

    def kv_card(self, pairs: list[tuple[str, Any]]) -> None:
        """Label/value pairs in a two-column card. Empty values are skipped."""
        cells = [(label, value) for label, value in pairs if _has_text(value)]
        if not cells:
            return
        col_w = (CONTENT_WIDTH - 2 * CARD_PAD) / 2
        rows: list[tuple[list[tuple[str, list[str]]], float]] = []
        for start in range(0, len(cells), 2):
            laid = [
                (label, wrap_text(value, VALUE_SIZE, False, col_w - 14))
                for label, value in cells[start : start + 2]
            ]
            lines = max(len(values) for _, values in laid)
            rows.append((laid, 26 + 12 * (lines - 1) + 12))

        total = 8 + sum(height for _, height in rows) + 2
        if total <= TOP_Y - BOTTOM_Y - 40:
            self.ensure_space(total + 12)
            top = self.y
            self.add(_op_rounded(MARGIN_X, top - total, CONTENT_WIDTH, total, 10, fill=WHITE, stroke=RULE))
            self._draw_rows(top - 8, rows, pad=CARD_PAD, col_w=col_w)
            self.y = top - total - 12
        else:
            # Too tall for one card: draw the rows plainly so they can flow across pages.
            for row in rows:
                self.ensure_space(row[1])
                self._draw_rows(self.y, [row], pad=0, col_w=col_w)
                self.y -= row[1]
            self.y -= 8

    def _draw_rows(
        self,
        top: float,
        rows: list[tuple[list[tuple[str, list[str]]], float]],
        *,
        pad: float,
        col_w: float,
    ) -> None:
        for laid, height in rows:
            for col, (label, values) in enumerate(laid):
                x = MARGIN_X + pad + col * col_w
                self.add(_op_text(x, top - 11, label, size=LABEL_SIZE, color=MUTED))
                for k, line in enumerate(values):
                    self.add(_op_text(x, top - 25 - 12 * k, line, size=VALUE_SIZE, color=INK))
            top -= height

    def note_card(self, value: str) -> None:
        lines = wrap_text(value, 9.0, False, CONTENT_WIDTH - 2 * CARD_PAD)
        height = 14 + 13 * len(lines) + 10
        if height > TOP_Y - BOTTOM_Y - 40:
            self.paragraph(value, size=9.0, color=INK)
            return
        self.ensure_space(height + 12)
        top = self.y
        self.add(_op_rounded(MARGIN_X, top - height, CONTENT_WIDTH, height, 10, fill=LIME_SOFT, stroke=LIME_LINE))
        for k, line in enumerate(lines):
            self.add(_op_text(MARGIN_X + CARD_PAD, top - 19 - 13 * k, line, size=9.0, color=INK))
        self.y = top - height - 12

    def build(self) -> bytes:
        total_pages = len(self.pages)
        streams: list[bytes] = []
        for idx, commands in enumerate(self.pages):
            ops = list(commands)
            if idx > 0:
                ops.append(
                    _op_text(
                        MARGIN_X,
                        PAGE_HEIGHT - 32,
                        f"{self.brand}  |  Solar proposal {self.reference}",
                        size=7.2,
                        color=MUTED,
                    )
                )
                ops.append(_op_line(MARGIN_X, PAGE_HEIGHT - 40, PAGE_WIDTH - MARGIN_X, PAGE_HEIGHT - 40))
            ops.append(_op_line(MARGIN_X, 42, PAGE_WIDTH - MARGIN_X, 42))
            ops.append(_op_text(MARGIN_X, 28, f"{self.brand}  |  Reference {self.reference}", size=7.2, color=MUTED))
            powered = "Powered by alignsolar-au.site"
            ops.append(
                _op_text(
                    PAGE_WIDTH - MARGIN_X - text_width(powered, 7.2, bold=True),
                    16,
                    powered,
                    size=7.2,
                    bold=True,
                    color=MUTED,
                )
            )
            page_label = f"Page {idx + 1} of {total_pages}"
            ops.append(
                _op_text(
                    PAGE_WIDTH - MARGIN_X - text_width(page_label, 7.2),
                    28,
                    page_label,
                    size=7.2,
                    color=MUTED,
                )
            )
            streams.append("\n".join(ops).encode("cp1252", errors="replace"))
        return _write_pdf(streams)


def _fit_size(value: str, size: float, bold: bool, max_width: float, min_size: float) -> float:
    while size > min_size and text_width(value, size, bold) > max_width:
        size -= 1
    return size


def _hero_pill(canvas: _PdfCanvas, text: str, right: float, *, fill: tuple[float, float, float], ink: tuple[float, float, float]) -> float:
    width = text_width(text, 7.4, True) + 0.3 * len(text) + 22
    left = right - width
    canvas.add(_op_rounded(left, PAGE_HEIGHT - 66, width, 20, 10, fill=fill))
    canvas.add(_op_text(left + 11, PAGE_HEIGHT - 60, text, size=7.4, bold=True, color=ink, spacing=0.3))
    return left


def _draw_hero(
    canvas: _PdfCanvas,
    *,
    company_name: str,
    ref_label: str,
    status_label: str,
    customer_name: str,
    site_line: str,
    proposal_url: str,
) -> None:
    top = PAGE_HEIGHT
    canvas.add(_op_rect(0, top - HERO_HEIGHT, PAGE_WIDTH, HERO_HEIGHT, GREEN_950))

    canvas.add(_op_rounded(MARGIN_X, top - 70, 30, 30, 8, fill=LIME))
    canvas.add(
        _op_text(
            MARGIN_X + 15 - text_width("A", 13, True) / 2,
            top - 60,
            "A",
            size=13,
            bold=True,
            color=GREEN_950,
        )
    )
    canvas.add(_op_text(MARGIN_X + 42, top - 50, company_name, size=12.5, bold=True, color=WHITE))
    canvas.add(_op_text(MARGIN_X + 42, top - 64, "Solar proposal", size=7.8, color=HERO_SUB))

    right = _hero_pill(canvas, ref_label, PAGE_WIDTH - MARGIN_X, fill=GREEN_800, ink=LIME)
    _hero_pill(canvas, status_label, right - 8, fill=LIME, ink=GREEN_950)

    canvas.add(_op_text(MARGIN_X, top - 112, "PREPARED FOR", size=7.4, bold=True, color=LIME, spacing=1.0))
    name_size = _fit_size(customer_name, 25, True, CONTENT_WIDTH, 16)
    canvas.add(_op_text(MARGIN_X, top - 140, customer_name, size=name_size, bold=True, color=WHITE))
    if site_line:
        canvas.add(_op_text(MARGIN_X, top - 162, site_line, size=9.5, color=HERO_SUB))
    if proposal_url:
        canvas.add(_op_text(MARGIN_X, top - 186, f"View this proposal online: {proposal_url}", size=7.6, color=LIME))


def _add_monthly_chart(canvas: _PdfCanvas, monthly: list[Any]) -> None:
    values = [_num(v) for v in monthly]
    peak = max(values) if values else 0
    if len(values) != 12 or peak <= 0:
        return
    chart_h = 84
    card_h = chart_h + 70
    canvas.ensure_space(card_h + 12)
    top = canvas.y
    canvas.add(_op_rounded(MARGIN_X, top - card_h, CONTENT_WIDTH, card_h, 10, fill=WHITE, stroke=RULE))
    canvas.add(
        _op_text(
            MARGIN_X + CARD_PAD,
            top - 22,
            "Estimated generation by month (kWh)",
            size=8.4,
            bold=True,
            color=INK,
        )
    )
    base = top - card_h + 26
    slot = (CONTENT_WIDTH - 2 * CARD_PAD) / 12
    bar_w = min(20.0, slot - 10)
    canvas.add(_op_line(MARGIN_X + CARD_PAD, base, PAGE_WIDTH - MARGIN_X - CARD_PAD, base, RULE, 0.6))
    peak_idx = values.index(peak)
    for idx, value in enumerate(values):
        bar_h = (value / peak) * chart_h
        x = MARGIN_X + CARD_PAD + idx * slot + (slot - bar_w) / 2
        if bar_h > 0:
            canvas.add(_op_rect(x, base, bar_w, bar_h, GREEN_950 if idx == peak_idx else GREEN_700))
        label = _MONTHS[idx]
        canvas.add(_op_text(x + (bar_w - text_width(label, 7.2)) / 2, base - 12, label, size=7.2, color=MUTED))
    peak_label = f"{peak:,.0f}"
    peak_x = MARGIN_X + CARD_PAD + peak_idx * slot + slot / 2
    canvas.add(
        _op_text(
            peak_x - text_width(peak_label, 7.2, True) / 2,
            base + chart_h + 4,
            peak_label,
            size=7.2,
            bold=True,
            color=INK,
        )
    )
    canvas.y = top - card_h - 14


def _add_performance_section(canvas: _PdfCanvas, perf: dict[str, Any], savings: dict[str, Any] | None) -> None:
    annual = _num(perf.get("annual_kwh"))
    co2 = _num(perf.get("co2_tonnes_per_year"))
    canvas.heading("Estimated Generation & Savings")

    items = [
        ("Yearly generation", f"{annual:,.0f} kWh", f"about {_num(perf.get('daily_average_kwh')):g} kWh a day"),
    ]
    if savings:
        items += [
            (
                "First-year savings",
                _money(savings.get("year1_savings")),
                f"about {_money(savings.get('monthly_savings'))} a month",
            ),
            ("25-year savings", _money(round(_num(savings.get("savings_25yr")))), "with rising tariffs"),
            ("Usage covered", f"{_num(savings.get('usage_covered_pct')):g}%", "of household usage"),
        ]
    elif co2 > 0:
        items.append(("CO2 avoided", f"{co2:g} t", "each year"))
    canvas.tiles(items)

    if savings:
        before = _num(savings.get("bill_before_monthly"))
        credit = _num(savings.get("bill_credit_monthly"))
        after = (
            f"{_money(credit)}/month credit"
            if credit > 0
            else f"{_money(savings.get('bill_after_monthly'))}/month"
        )
        canvas.kv_card(
            [
                ("Monthly bill now", f"{_money(before)}/month" if before else ""),
                ("Monthly bill with solar", after),
                ("CO2 avoided each year", f"{co2:g} tonnes" if co2 > 0 else ""),
            ]
        )

    _add_monthly_chart(canvas, perf.get("monthly_kwh") or [])
    note = (
        f"Estimates use Clean Energy Regulator zone {perf.get('zone') or '-'} output, roof direction and shading. "
        "Savings assume current tariffs rising each year and 0.5% yearly panel degradation. "
        "Actual results depend on weather, usage habits and retailer rates."
    )
    canvas.paragraph(note, size=7.4, color=MUTED, after=2)


def _add_quote_summary(
    canvas: _PdfCanvas,
    *,
    rows: list[tuple[str, str, tuple[float, float, float]]],
    estimated_total: float,
    extras: list[tuple[str, str, bool]],
) -> None:
    row_h = 22
    card_h = len(rows) * row_h + 12
    box_h = 54
    canvas.ensure_space(card_h + box_h + 24 + 20 * len(extras) + 14)
    top = canvas.y
    right_x = PAGE_WIDTH - MARGIN_X - CARD_PAD

    canvas.add(_op_rounded(MARGIN_X, top - card_h, CONTENT_WIDTH, card_h, 10, fill=WHITE, stroke=RULE))
    for idx, (label, amount, color) in enumerate(rows):
        row_top = top - 6 - idx * row_h
        base = row_top - 15
        canvas.add(_op_text(MARGIN_X + CARD_PAD, base, label, size=9, color=INK_SOFT))
        canvas.add(_op_text(right_x - text_width(amount, 9, True), base, amount, size=9, bold=True, color=color))
        if idx < len(rows) - 1:
            divider = row_top - row_h
            canvas.add(_op_line(MARGIN_X + CARD_PAD, divider, right_x, divider, RULE, 0.5))

    box_top = top - card_h - 10
    canvas.add(_op_rounded(MARGIN_X, box_top - box_h, CONTENT_WIDTH, box_h, 12, fill=GREEN_950))
    canvas.add(
        _op_text(
            MARGIN_X + CARD_PAD,
            box_top - 22,
            "PRICE PAYABLE TO RETAILER",
            size=7.6,
            bold=True,
            color=LIME,
            spacing=0.9,
        )
    )
    canvas.add(_op_text(MARGIN_X + CARD_PAD, box_top - 40, "Includes GST", size=7.6, color=HERO_SUB))
    amount = _money(estimated_total)
    canvas.add(
        _op_text(right_x - text_width(amount, 17, True), box_top - 36, amount, size=17, bold=True, color=WHITE)
    )

    canvas.y = box_top - box_h - 6
    for label, amount_text, bold in extras:
        canvas.y -= 18
        canvas.add(_op_text(MARGIN_X + CARD_PAD, canvas.y, label, size=8.8, color=INK_SOFT))
        canvas.add(
            _op_text(
                right_x - text_width(amount_text, 8.8, bold),
                canvas.y,
                amount_text,
                size=8.8,
                bold=bold,
                color=INK,
            )
        )
    canvas.y -= 14


def _tenure_label(months: int) -> str:
    years = months // 12
    if months % 12 == 0:
        return f"{years} year{'' if years == 1 else 's'} ({months} months)"
    return f"{months} months"


def _add_payment_schedule(canvas: _PdfCanvas, pricing: dict[str, Any], total: float, deposit_due: float) -> None:
    if total <= 0:
        return
    finance = pricing.get("finance") if isinstance(pricing.get("finance"), dict) else None
    if pricing.get("payment_type") == "finance" and finance:
        try:
            months = int(float(finance.get("term_months") or 0))
        except (TypeError, ValueError):
            months = 0
        canvas.heading("Payment schedule (finance)", keep=120)
        tiles = [("Monthly repayment", f"{_money(finance.get('monthly_repayment'))}/month", "")]
        if months > 0:
            tiles.append(("Tenure", _tenure_label(months), ""))
        canvas.tiles(tiles)
        return

    deposit, stock, balance = _direct_payment_schedule(total, deposit_due, pricing)
    heading = "Payment schedule (finance)" if pricing.get("payment_type") == "finance" else "Payment schedule (direct payment)"
    canvas.heading(heading, keep=120)
    canvas.tiles(
        [
            ("Step 1: deposit", _money(deposit), "On acceptance"),
            ("Step 2: stock", _money(stock), "When stock arrives"),
            ("Step 3: installation", _money(balance), "On installation day"),
        ]
    )


def _add_included(canvas: _PdfCanvas, line_items: list[Any]) -> None:
    rows: list[tuple[str, str]] = []
    for item in line_items:
        if not isinstance(item, dict) or not item.get("label"):
            continue
        if item.get("unit") == "m":
            qty = f"Length: {item.get('quantity') or 1} m"
        else:
            qty = f"Qty: {item.get('quantity') or 1}"
        rows.append((str(item.get("label")), qty))
    if not rows:
        return

    canvas.heading("What is included")
    label_w = CONTENT_WIDTH - 110
    for label, qty in rows:
        lines = wrap_text(label, 9.0, False, label_w)
        row_h = 12 * len(lines) + 22
        canvas.ensure_space(row_h)
        base = canvas.y
        canvas.add(_op_rounded(MARGIN_X, base - 0.5, 6, 6, 3, fill=GREEN_700))
        for k, line in enumerate(lines):
            canvas.add(_op_text(MARGIN_X + 14, base - 12 * k, line, size=9.0, color=INK))
        canvas.add(_op_text(PAGE_WIDTH - MARGIN_X - text_width(qty, 8.2, True), base, qty, size=8.2, bold=True, color=MUTED))
        divider = base - 12 * (len(lines) - 1) - 9
        canvas.add(_op_line(MARGIN_X, divider, PAGE_WIDTH - MARGIN_X, divider, RULE, 0.5))
        canvas.y = divider - 14
    canvas.y -= 6


def _add_signature_section(canvas: _PdfCanvas, signature: Any, deposit: Any) -> None:
    if not isinstance(signature, dict):
        return
    canvas.heading("Signed agreement")

    signed_at = str(signature.get("signed_at") or "")
    details: list[tuple[str, str]] = [
        ("Signed by", str(signature.get("signer_name") or "")),
        ("Signed at", signed_at.replace("T", " ")[:19] + (" UTC" if signed_at else "") if signed_at else ""),
    ]
    if signature.get("document_hash"):
        details.append(("Document fingerprint", f"SHA-256 {signature.get('document_hash')}"))
    if isinstance(deposit, dict) and deposit.get("status") == "paid":
        paid_at = str(deposit.get("paid_at") or "").replace("T", " ")[:16]
        details.append(("Deposit", f"{_money(deposit.get('amount'))} paid online {paid_at}".strip()))
    details = [(label, value) for label, value in details if _has_text(value)]

    box_w, box_h = 210.0, 72.0
    text_x = MARGIN_X + CARD_PAD + box_w + 24
    text_w = PAGE_WIDTH - MARGIN_X - CARD_PAD - text_x
    laid = [(label, wrap_text(value, VALUE_SIZE, False, text_w)) for label, value in details]
    stack_h = sum(22 + 12 * (len(lines) - 1) + 10 for _, lines in laid)
    card_h = max(box_h + 40, 14 + stack_h + 8)

    canvas.ensure_space(card_h + 12)
    top = canvas.y
    canvas.add(_op_rounded(MARGIN_X, top - card_h, CONTENT_WIDTH, card_h, 10, fill=WHITE, stroke=RULE))

    box_x = MARGIN_X + CARD_PAD
    box_top = top - 14
    box_bottom = box_top - box_h
    canvas.add(_op_line(box_x, box_bottom, box_x + box_w, box_bottom, MUTED, 0.6))
    canvas.add(_op_text(box_x, box_bottom - 12, "Signature", size=7.2, color=MUTED))
    strokes = signature.get("strokes") or []
    if isinstance(strokes, list):
        for stroke in strokes[:60]:
            if not isinstance(stroke, list):
                continue
            pts: list[tuple[float, float]] = []
            for point in stroke[:1500]:
                try:
                    px, py = float(point[0]), float(point[1])
                except (TypeError, ValueError, IndexError):
                    continue
                pts.append((box_x + px * box_w, box_bottom + (1 - py) * box_h))
            canvas.add(_op_polyline(pts))

    cursor = top - 14
    for label, lines in laid:
        canvas.add(_op_text(text_x, cursor - 9, label, size=LABEL_SIZE, color=MUTED))
        for k, line in enumerate(lines):
            canvas.add(_op_text(text_x, cursor - 22 - 12 * k, line, size=VALUE_SIZE, color=INK))
        cursor -= 22 + 12 * (len(lines) - 1) + 10
    canvas.y = top - card_h - 12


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
    canvas.add(_op_text(MARGIN_X, canvas.y, "Full agreement terms.", size=17, bold=True, color=INK))
    canvas.y -= 20
    canvas.paragraph(
        "These terms apply once the agreement is accepted. Read them alongside the quote summary.",
        size=8.4,
        color=MUTED,
        after=8,
    )

    canvas.subheading("Interpretation")
    canvas.paragraph(AGREEMENT_INTRO, size=8.5, after=6)
    for section in AGREEMENT_SECTIONS:
        canvas.subheading(section["title"])
        if section.get("lead"):
            canvas.paragraph(section["lead"], size=8.5, color=INK_SOFT, after=4)
        for paragraph in section["paragraphs"]:
            canvas.paragraph(paragraph, size=8.3, after=5)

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

    canvas.heading("Contract details")
    canvas.kv_card(
        [
            ("Retailer", retailer_summary),
            ("Owner", data.get("customer_name")),
            ("Property", property_address),
            ("Agreement valid from", system.get("valid_from")),
            ("Agreement valid to", system.get("valid_until")),
            ("Execution", "Electronic Signature Process"),
            ("Contract documents", CONTRACT_DOCUMENTS_TEXT),
            ("Grid connection approval", grid_application_description(system.get("grid_application"))),
            ("Strata approval", strata_approval_description(system.get("strata_approval"))),
            ("System Price", _money(system_price)),
            ("STC Incentive", f"-{_money(stc_incentive)}" if stc_incentive > 0 else ""),
            ("Total Price Payable", _money(total_payable)),
            ("Deposit on acceptance", _money(deposit_due)),
            ("Cooling-off period", cooling_off_description(system.get("sale_origin"))),
            ("Contractual Warranty", CONTRACTUAL_WARRANTY_TEXT),
        ]
    )

    canvas.subheading("Schedule 1 - Special Conditions")
    canvas.paragraph(special_conditions_text(system), size=8.5)

    canvas.subheading("Schedule 2 - Schedule of Rates")
    canvas.paragraph(
        "As set out in the Proposal, or if not, the rack rates and prices charged by the Retailer at the applicable time.",
        size=8.5,
    )

    canvas.subheading("Schedule 3 - System Specifications")
    canvas.paragraph('As set out in the "System Details" of the Proposal.', size=8.5)


def render_proposal_pdf(data: dict[str, Any], *, company: dict[str, Any] | None = None, proposal_url: str = "") -> bytes:
    """Render a proposal dictionary or serialized payload into a downloadable PDF document."""
    company_info = company or data.get("company_profile") or {}
    company_name = company_info.get("name") or "AlignSolar"
    proposal_id = data.get("id")
    ref_label = f"AS-{int(proposal_id):04d}" if proposal_id else "DRAFT"
    status_label = str(data.get("status") or "draft").replace("_", " ").upper()
    canvas = _PdfCanvas(brand=company_name, reference=ref_label)

    system = data.get("system_details") or {}
    roof = system.get("roof") or {}
    pricing = data.get("pricing") or {}
    services = system.get("services") or []
    service_list = services if isinstance(services, list) else []
    # Roof details only appear when solar panels are part of the proposal.
    has_solar = ("solar_pv" in service_list) if service_list else True
    battery_kwh = float(system.get("battery_capacity_kwh") or 0)
    has_battery = ("battery" in service_list) or battery_kwh > 0 or bool(system.get("battery_model"))

    # Prices. Same fallbacks as before: the frontend sends the figures, these fill any gaps.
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
        else (min(100.0, estimated_total) if estimated_total > 0 else 0.0)
    )
    stc_incentive = solar_stc + battery_rebate

    perf = system.get("performance")
    has_perf = isinstance(perf, dict) and _num(perf.get("annual_kwh")) > 0
    savings = perf.get("savings") if has_perf and isinstance(perf.get("savings"), dict) else None

    address = ", ".join(
        str(p)
        for p in (
            data.get("installation_address"),
            data.get("suburb"),
            f"{data.get('state') or ''} {data.get('postcode') or ''}".strip(),
        )
        if p
    )

    # Hero: brand, reference, status and the customer.
    name_text = str(data.get("customer_name") or "Customer")
    _draw_hero(
        canvas,
        company_name=company_name,
        ref_label=ref_label,
        status_label=status_label,
        customer_name=name_text,
        site_line=address,
        proposal_url=proposal_url,
    )

    # Headline figures.
    hero_tiles = [
        ("Price payable", _money(estimated_total), "after rebates" if incentives_total > 0 else "before rebates"),
        ("Deposit due", _money(deposit_due), "paid on acceptance"),
    ]
    panels = system.get("panel_count")
    if has_solar and system.get("solar_size_kw"):
        hero_tiles.append(
            ("Solar system", f"{system.get('solar_size_kw')} kW", f"{panels} panels" if panels else "")
        )
    elif battery_kwh > 0:
        hero_tiles.append(("Battery", f"{battery_kwh:g} kWh", ""))
    hero_tiles.append(("GST included", _money(gst_included), "10% of the price"))
    canvas.tiles(hero_tiles)

    canvas.heading("Customer & site")
    canvas.kv_card(
        [
            ("Full name", data.get("customer_name")),
            ("Email", data.get("customer_email")),
            ("Phone", data.get("customer_phone")),
            ("Site address", address),
            ("Monthly bill", _money(data.get("monthly_bill")) if data.get("monthly_bill") else ""),
            ("Electrical phase", system.get("electrical_phase")),
            ("Storey", system.get("storeys")),
        ]
    )

    # Your system: only the parts that apply to this proposal.
    panel_desc = " | ".join(str(x) for x in (system.get("panel_brand"), system.get("panel_model")) if x)
    inverter_desc = " | ".join(str(x) for x in (system.get("inverter_type"), system.get("inverter_model")) if x)
    battery_desc = " | ".join(
        x for x in (f"{battery_kwh:g} kWh" if battery_kwh > 0 else "", system.get("battery_model") or "") if x
    )
    switchboard = (system.get("site_work") or {}).get("switchboard") or {}
    subboard = (system.get("site_work") or {}).get("subboard") or {}
    specs: list[tuple[str, Any]] = []
    if service_list:
        specs.append(("Selected services", ", ".join(_SERVICE_LABELS.get(s, str(s)) for s in service_list)))
    if has_solar:
        specs += [
            ("Roof type", roof.get("roof_type")),
            ("Shading", roof.get("shading")),
            ("Usable roof area", f"{roof.get('usable_area_m2')} m2" if roof.get("usable_area_m2") else ""),
            ("No. of panels", system.get("panel_count")),
            ("Solar size", f"{system.get('solar_size_kw')} kW" if system.get("solar_size_kw") else ""),
            ("Solar brand / model", panel_desc),
            ("Panel wattage", f"{system.get('panel_watts')} W" if system.get("panel_watts") else ""),
        ]
    # An inverter only belongs to a proposal with solar or a battery.
    if inverter_desc and (has_solar or has_battery):
        specs.append(("Inverter", inverter_desc))
    specs += [
        ("Battery", battery_desc),
        ("EV charger", system.get("ev_charger_model")),
        ("Hot water heat pump", system.get("heat_pump_model")),
        ("Air conditioning", system.get("air_con_model")),
        ("Switchboard upgrade", (switchboard.get("description") or "Required") if switchboard.get("needed") else ""),
        ("Sub-board upgrade", (subboard.get("description") or "Required") if subboard.get("needed") else ""),
        ("Layout notes", roof.get("layout_notes")),
    ]
    canvas.heading("Your system")
    canvas.kv_card(specs)

    if has_perf:
        _add_performance_section(canvas, perf, savings)

    canvas.heading("Quote summary")
    rows: list[tuple[str, str, tuple[float, float, float]]] = [("Subtotal", _money(system_price), INK)]
    for label, amount in (
        ("Federal Solar STCs", solar_stc),
        ("Federal Battery STCs", battery_rebate),
        ("State rebate (subject to approval)", state_rebate),
        ("Discount", discount),
    ):
        if amount > 0:
            rows.append((label, f"-{_money(amount)}", GREEN_INK))
    rows.append(("GST included (10%)", _money(gst_included), INK_SOFT))
    extras: list[tuple[str, str, bool]] = []
    if gov_loan > 0:
        extras.append(("Total incl. govt loan principal", _money(total_incl_loan), False))
        extras.append(("Interest-free loan (repayable)", f"-{_money(gov_loan)}", False))
    extras.append(("Deposit due to commence work", _money(deposit_due), True))
    _add_quote_summary(canvas, rows=rows, estimated_total=estimated_total, extras=extras)

    _add_payment_schedule(canvas, pricing, estimated_total, deposit_due)
    _add_included(canvas, pricing.get("line_items") or [])

    if system.get("customer_note"):
        canvas.heading("Note for customer")
        canvas.note_card(str(system.get("customer_note")))

    if any(company_info.get(key) for key in ("abn", "contact_name", "contact_email", "contact_phone")):
        canvas.heading("Prepared by")
        canvas.kv_card(
            [
                ("Provider", company_name),
                ("ABN", company_info.get("abn")),
                ("Contact", company_info.get("contact_name")),
                ("Email", company_info.get("contact_email")),
                ("Phone", company_info.get("contact_phone")),
            ]
        )

    if system.get("delivery_mode") != "estimate":
        _add_full_agreement_section(
            canvas,
            data,
            company_info=company_info,
            system=system,
            system_price=system_price,
            stc_incentive=stc_incentive,
            total_payable=estimated_total,
            deposit_due=deposit_due,
        )

    _add_signature_section(canvas, data.get("signature"), data.get("deposit"))

    return canvas.build()
