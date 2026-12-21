"""The consolidated El Niño Plan of Action – sheet "Summary by Province" → interventions for the action-plan page.

The sheet is an outline, one level per indent of column A:

    ABRA (incl. Sallapadan)                       province (total)
       I. Water Management                        component (total)
          Bangued  |  OPAg (Provincial)           office / LGU (total)
              • Water pump  Qty Unit Location …   one PPA (programme, project or activity) – one intervention

Only the PPA lines are read; the totals above them are not (they are sums of the lines). Places: a municipal LGU is
its municipality; a provincial office (OPAg, PVO, PGO …) covers the municipalities named in its LOCATION, or the whole
province when none is named ("provincewide"). Baguio City is its own entry in the plan but a Benguet municipality on
the map. The TIMELINE text is kept as written and, when it names months or years, read into start and end dates.
"""
from __future__ import annotations

import calendar
import io
import re

from . import reference
from .activities import _blank, _number, _text
from .envi.io_loader import clean_name, match_name

SHEET = "SUMMARY BY PROVINCE"
HEADER = "PROVINCE / COMPONENT / OFFICE-LGU / PPA"
FARMER_UNITS = {"FARMER", "FARMERS", "FARMER BENEFICIARIES", "BENEFICIARIES", "HOUSEHOLDS", "INDIVIDUALS"}
FCA_UNITS = {"FCA", "FCAS", "ASSOCIATION", "ASSOCIATIONS", "COOPERATIVE", "COOPERATIVES", "IA", "IAS", "GROUPS"}
MONTHS = {m.upper(): i for i, m in enumerate(calendar.month_name) if m} | {
    m.upper(): i for i, m in enumerate(calendar.month_abbr) if m} | {"SEPT": 9}
MONTH_RE = "|".join(sorted(MONTHS, key=len, reverse=True))


def is_plan_summary(raw: bytes, filename: str) -> bool:
    if not filename.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(raw), read_only=True)
        return any(n.strip().upper() == SHEET for n in wb.sheetnames)
    except Exception:  # noqa: BLE001
        return False


def _label(v) -> str:
    """'          • Water pump' → 'Water pump' (bullets and outline indent removed)."""
    return re.sub(r"\s+", " ", re.sub(r"^[\s•·\-–]+", "", str(v))).strip()


def _province_name(v: str) -> str:
    """'ABRA (incl. Sallapadan)' → 'Abra', 'MOUNTAIN PROVINCE' → 'Mountain Province'."""
    s = re.sub(r"\(.*?\)", "", v).strip()
    return " ".join(w.capitalize() for w in s.split())


def _several_quantities(qty, unit) -> str | None:
    """A cell with one quantity per line ('900\\n1800', units 'bags\\nliter') → '900 bags, 1800 liter'; else None."""
    amounts = [s.strip() for s in str(qty or "").splitlines() if s.strip()]
    if len(amounts) < 2:
        return None
    units = [s.strip() for s in str(unit or "").splitlines() if s.strip()]
    if len(units) == len(amounts):
        return ", ".join(f"{a} {u}" for a, u in zip(amounts, units))
    return ", ".join(amounts) + (f" ({' / '.join(units)})" if units else "")


def timeline_dates(text: str | None) -> tuple[str | None, str | None]:
    """'October 2026-February 2027' → ('2026-10-01', '2027-02-28'); '2027' → the year; 'Nov 2026' → that month;
    'Immediate', 'Medium', '/' → (None, None). Months without a year take the next year named."""
    if not text:
        return None, None
    s = text.upper()
    tokens = re.findall(rf"(?<![A-Z])({MONTH_RE})(?![A-Z])\.?|(?<!\d)(20\d\d)(?!\d)", s)  # "December2026" too
    seq: list[tuple[str, int]] = []
    for mon, yr in tokens:
        seq.append(("m", MONTHS[mon]) if mon else ("y", int(yr)))
    if not any(k == "y" for k, _ in seq):
        return None, None
    # pair each month with the first year at or after it
    points: list[tuple[int, int]] = []
    years_only: list[int] = []
    pending: list[int] = []
    for k, v in seq:
        if k == "m":
            pending.append(v)
        else:
            if pending:
                points += [(v, m) for m in pending]
                pending = []
            else:
                years_only.append(v)
    if pending and points:
        points += [(points[-1][0], m) for m in pending]
    if not points:
        ys = sorted(years_only)
        return f"{ys[0]}-01-01", f"{ys[-1]}-12-31"
    # "October - December 2026": a month that comes after the end month in the same year belongs to the year before
    fixed = []
    for i, (y, m) in enumerate(points):
        if i + 1 < len(points) and points[i + 1][0] == y and m > points[i + 1][1]:
            y -= 1
        fixed.append((y, m))
    if years_only and max(years_only) > max(y for y, _ in fixed):
        fixed.append((max(years_only), 12))
    (y0, m0), (y1, m1) = min(fixed), max(fixed)
    return f"{y0}-{m0:02d}-01", f"{y1}-{m1:02d}-{calendar.monthrange(y1, m1)[1]:02d}"


def parse(raw: bytes, filename: str) -> dict:
    """→ the same shape as activities.parse: {"ok", "rows", "count", "report"}."""
    from openpyxl import load_workbook

    rep: dict = {"errors": [], "warnings": [], "file": filename, "format": "Plan of Action – summary by province"}
    out = {"type": "activities", "ok": False, "rows": [], "count": 0, "report": rep}
    wb = load_workbook(io.BytesIO(raw), data_only=True)
    ws = next(wb[n] for n in wb.sheetnames if n.strip().upper() == SHEET)
    head = next((r for r in range(1, 15) if clean_name(ws.cell(r, 1).value or "").startswith("PROVINCE")), None)
    if head is None:
        rep["errors"].append(f"Sheet {ws.title}: no header row starting with '{HEADER}'.")
        return out

    gaz = reference.gazetteer()
    muni = gaz.muni
    prov_clean = set(muni.province)
    names_by_prov = {p: [(r.area_key, clean_name(r.municipality), clean_name(r.label)) for r in g.itertuples()]
                     for p, g in muni.groupby("province")}
    baguio = muni[muni.area_key.str.endswith("|BAGUIO")].area_key.tolist()

    def places(province: str, office: str, location: str | None, n: int) -> list[str]:
        pc = clean_name(province)
        if pc == "BAGUIO":
            return baguio
        if pc not in prov_clean:
            rep["warnings"].append(f"Row {n}: province '{province}' is not on the map – row skipped.")
            return []
        m = match_name(office, pc, "municipal", gaz, None, "activities")
        if m["area_key"] and m["method"] != "fuzzy" and m["area_key"].startswith(pc + "|"):
            return [m["area_key"]]
        # a provincial office: the municipalities its LOCATION names, else the whole province
        loc = f" {clean_name(location or '')} "
        named = [k for k, a, b in names_by_prov[pc] if f" {a} " in loc or f" {b} " in loc]
        return named or [k for k, _, _ in names_by_prov[pc]]

    rows, province, component, office = [], None, None, None
    no_cost = 0
    for n in range(head + 1, ws.max_row + 1):
        a = ws.cell(n, 1).value
        if _blank(a):
            continue
        indent = len(str(a)) - len(str(a).lstrip(" "))
        label = _label(a)
        if indent == 0:
            province = None if label.upper().startswith("GRAND TOTAL") else _province_name(label)
            component = office = None
            continue
        if province is None:
            continue
        if indent <= 4:
            component = label
            continue
        if indent <= 8:
            office = label
            continue
        cell = lambda c: ws.cell(n, c).value  # noqa: E731
        qty = None
        several = _several_quantities(cell(2), cell(3))  # not one number: kept in the remarks
        try:
            qty = None if several else _number(cell(2), "quantity")
        except ValueError:
            pass
        unit = None if several else _text(cell(3), 80)
        try:
            cost = _number(cell(7), "cost")
        except ValueError as e:
            rep["warnings"].append(f"Row {n}: {e} – left empty.")
            cost = None
        if cost is None:
            no_cost += 1
        timeline = _text(cell(6), 200)
        if timeline in ("/", "-"):
            timeline = None
        start, end = timeline_dates(timeline)
        location = _text(cell(4), 300)
        keys = places(province, office or province, location, n)
        if not keys:
            continue
        u = clean_name(unit or "")
        ben_type = "individual" if u in FARMER_UNITS else "fca" if u in FCA_UNITS else None
        remarks = _text(cell(9), 1000)
        if remarks and remarks.lower() == "no cost indicated":
            remarks = None
        extra = [f"Location: {location}"] if location else []
        if qty is None and not _blank(cell(2)):
            extra.append(f"Qty: {_text(several, 200) or _text(cell(2), 60)}")
        rows.append({
            "title": _text(label, 300) or "(untitled)", "category": _text(component, 100), "status": "to_conduct",
            "hazard": "envi", "start_date": start, "end_date": end, "units": qty,
            "beneficiary_type": ben_type, "beneficiaries": int(round(qty)) if ben_type and qty is not None else None,
            "budget": cost, "office": _text(office, 200),
            "remarks": " · ".join([*(x for x in [remarks] if x), *extra])[:1000] or None,
            "province": province, "unit_name": unit, "fund_source": _text(cell(5), 200), "timeline": timeline,
            "source_ref": _text(cell(10), 80), "row": n, "area_keys": keys,
            "area_labels": [gaz.label(k) for k in keys],
        })

    if not rows:
        rep["errors"].append("No PPA lines found in the Summary by Province sheet.")
    if no_cost:
        rep["warnings"].append(f"{no_cost} PPA(s) have no cost – they are listed with an empty budget.")
    total = sum(r["budget"] or 0 for r in rows)
    rep["total_budget"] = total
    rep["by_province"] = {p: {"count": sum(r["province"] == p for r in rows),
                              "budget": sum(r["budget"] or 0 for r in rows if r["province"] == p)}
                          for p in dict.fromkeys(r["province"] for r in rows)}
    rep["by_status"] = {"to_conduct": len(rows)}
    rep["municipalities"] = len({k for r in rows for k in r["area_keys"]})
    out.update(ok=not rep["errors"], rows=rows, count=len(rows))
    return out
