"""Excel workbooks (Hebrew, right-to-left): the visit history - one sheet of visits, one of the
devices treated in them - and the monthly report of what was not treated."""

import io
from collections.abc import Sequence
from datetime import date, datetime

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from app.config import get_settings
from app.models import ServiceVisit
from app.services.fault_report import FaultsReport
from app.services.untreated import UntreatedDevice, UntreatedReport

XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

_HEADER_FONT = Font(bold=True, color="FFFFFF")
_HEADER_FILL = PatternFill("solid", fgColor="1F4E79")


def _local(value: datetime | None) -> datetime | None:
    # Excel has no time zones: write the Israel wall-clock time
    return value.astimezone(get_settings().tz).replace(tzinfo=None) if value else None


def local_day(value: datetime | None) -> date | None:
    return value.astimezone(get_settings().tz).date() if value else None


def _sheet(ws: Worksheet, headers: list[str], rows: list[list[object]], widths: list[int]) -> None:
    ws.sheet_view.rightToLeft = True
    ws.append(headers)
    for cell in ws[1]:
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center")
    for row in rows:
        ws.append(row)
    for i, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width
    for row_cells in ws.iter_rows(min_row=2):
        for cell in row_cells:
            if isinstance(cell.value, datetime):
                cell.number_format = "dd/mm/yyyy hh:mm"
            elif isinstance(cell.value, date):
                cell.number_format = "dd/mm/yyyy"
            cell.alignment = Alignment(vertical="top", wrap_text=isinstance(cell.value, str))
    ws.freeze_panes = "A2"
    if rows:
        ws.auto_filter.ref = ws.dimensions


def visits_workbook(visits: Sequence[ServiceVisit]) -> bytes:
    """`visits` need site, employee, treatments -> device -> scent (and site scent), faults loaded."""
    wb = Workbook()
    ws_visits = wb.active
    assert ws_visits is not None
    ws_visits.title = "ביקורים"
    _sheet(
        ws_visits,
        [
            "תאריך ושעה",
            "אתר",
            "עיר",
            "כתובת",
            "טכנאי",
            "מכשירים שטופלו",
            "תקלות שדווחו",
            "תקלות שטופלו",
            "הערות",
        ],
        [
            [
                _local(v.completed_at),
                v.site.name,
                v.site.city,
                v.site.full_address,
                v.employee.full_name,
                len(v.treatments),
                len(v.faults),
                len(v.resolved_faults),
                v.notes or "",
            ]
            for v in visits
        ],
        [18, 28, 14, 34, 18, 14, 13, 13, 40],
    )

    ws_treatments = wb.create_sheet("טיפולים במכשירים")
    treatment_rows: list[list[object]] = []
    for v in visits:
        for t in sorted(v.treatments, key=lambda t: t.device_id):
            scent = t.device.effective_scent
            treatment_rows.append(
                [
                    _local(t.treated_at),
                    v.site.name,
                    v.site.city,
                    v.employee.full_name,
                    t.device.serial_number,
                    t.device.location or "",
                    scent.name if scent else "",
                    t.notes or "",
                    v.notes or "",
                ]
            )
    _sheet(
        ws_treatments,
        ["תאריך ושעה", "אתר", "עיר", "טכנאי", "מספר סידורי", "מיקום", "ריח", "הערות למכשיר", "הערות לביקור"],
        treatment_rows,
        [18, 28, 14, 18, 16, 24, 16, 34, 34],
    )

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


_INTERVAL = {1: "כל סבב", 2: "כל 2 סבבים", 3: "כל 3 סבבים"}


def _untreated_rows(rows: list[UntreatedDevice]) -> list[list[object]]:
    out: list[list[object]] = []
    for row in rows:
        d = row.device
        assert d.site is not None
        scent = d.effective_scent
        out.append(
            [
                d.site.name,
                d.site.city,
                d.serial_number,
                d.location or "",
                scent.name if scent else "",
                _INTERVAL.get(d.service_interval_rounds, str(d.service_interval_rounds)),
                local_day(row.last_treated_at),
                row.due_date,
                row.days_late,
            ]
        )
    return out


def untreated_workbook(report: UntreatedReport) -> bytes:
    """`report` devices need site and scent (and the site's scent) loaded."""
    headers = [
        "אתר",
        "עיר",
        "מספר סידורי",
        "מיקום",
        "ריח",
        "תדירות",
        "טופל לאחרונה",
        "מועד הטיפול",
        "ימי איחור",
    ]
    widths = [28, 14, 16, 24, 16, 13, 14, 14, 11]
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "לא טופלו"
    _sheet(ws, headers, _untreated_rows(report.overdue), widths)
    _sheet(
        wb.create_sheet("טרם טופלו מעולם"),
        headers[:5],
        [r[:5] for r in _untreated_rows(report.never_treated)],
        widths[:5],
    )
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


_SEVERITY = {"low": "נמוכה", "medium": "בינונית", "urgent": "דחופה"}


def faults_workbook(report: FaultsReport) -> bytes:
    """The fault report: every fault of the period (and every open one), and the parts."""
    headers = [
        "תאריך דיווח",
        "אתר",
        "עיר",
        "מכשיר",
        "חומרה",
        "חלקים",
        "תיאור",
        'דווחה ע"י',
        "סטטוס",
        "טופלה בתאריך",
        'טופלה ע"י',
        "מה נעשה",
        "ימים",
        "חוזרת",
    ]
    rows: list[list[object]] = [
        [
            _local(f.reported_at),
            f.site_name,
            f.city,
            f.device_serial or "כללי - האתר",
            _SEVERITY.get(f.severity, f.severity),
            f.parts,
            f.description,
            ("דיווח לקוח - " if f.reporter_type == "customer" else "") + (f.reported_by or ""),
            "פתוחה" if f.is_open else ("טופלה במקום" if f.handled_on_the_spot else "טופלה"),
            _local(f.resolved_at),
            f.resolved_by,
            f.resolution,
            f.days_open,
            "כן" if f.recurring else "",
        ]
        for f in report.faults
    ]
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "תקלות"
    _sheet(ws, headers, rows, [16, 24, 12, 14, 10, 18, 40, 22, 12, 16, 16, 30, 7, 8])
    _sheet(
        wb.create_sheet("חלקים"),
        ["חלק", "תקלות", "טופלו", "ממוצע ימים לטיפול"],
        [[p.part or "לא צוין", p.faults, p.handled, p.avg_days] for p in report.parts],
        [24, 10, 10, 18],
    )
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
