"""Follow-up reports for the operations manager."""

from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Query, Response
from pydantic import AfterValidator

from app.deps import DbSession, OperationsManager, bad_request, today
from app.enums import FaultSeverity, FaultStatus, Ladder, ReporterType, RouteGroup
from app.schemas.common import Ref, Schema
from app.services import export as export_svc
from app.services.fault_report import STALE_DAYS, FaultsReport, faults_report
from app.services.untreated import UntreatedDevice, UntreatedReport, untreated_report

router = APIRouter(prefix="/reports", tags=["reports"])


def _check_month(value: str) -> str:
    try:
        year, month = (int(part) for part in value.split("-"))
        date(year, month, 1)
    except ValueError:
        raise ValueError("חודש לא תקין (YYYY-MM).") from None
    return f"{year:04d}-{month:02d}"


Month = Annotated[str, Query(pattern=r"^\d{4}-\d{1,2}$"), AfterValidator(_check_month)]


class UntreatedDeviceOut(Schema):
    id: int
    serial_number: str
    location: str | None
    scent: str | None
    ladder_required: Ladder
    service_interval_rounds: int
    last_treated_at: date | None
    due_date: date | None
    days_late: int | None


class UntreatedSite(Schema):
    site: Ref
    city: str
    route_group: RouteGroup
    in_general_round: bool
    devices: list[UntreatedDeviceOut]


class UntreatedReportOut(Schema):
    month: str
    start: date
    end: date
    cutoff: date
    in_progress: bool  # the month is not over: the list is as of today
    overdue_count: int
    never_treated_count: int
    overdue: list[UntreatedSite]
    never_treated: list[UntreatedSite]


def _by_site(rows: list[UntreatedDevice]) -> list[UntreatedSite]:
    sites: dict[int, UntreatedSite] = {}
    for row in rows:
        d = row.device
        assert d.site is not None
        scent = d.effective_scent
        site = sites.setdefault(
            d.site.id,
            UntreatedSite(
                site=Ref(id=d.site.id, name=d.site.name),
                city=d.site.city,
                route_group=d.site.route_group,
                in_general_round=d.site.in_general_round,
                devices=[],
            ),
        )
        site.devices.append(
            UntreatedDeviceOut(
                id=d.id,
                serial_number=d.serial_number,
                location=d.location,
                scent=scent.name if scent else None,
                ladder_required=d.ladder_required,
                service_interval_rounds=d.service_interval_rounds,
                last_treated_at=export_svc.local_day(row.last_treated_at),
                due_date=row.due_date,
                days_late=row.days_late,
            )
        )
    return list(sites.values())


def _report(db: DbSession, month: str | None) -> UntreatedReport:
    day = today()
    month = month or f"{day.year:04d}-{day.month:02d}"
    if month > f"{day.year:04d}-{day.month:02d}":
        raise bad_request("אי אפשר להפיק דוח לחודש שעוד לא התחיל.")
    return untreated_report(db, month, day)


@router.get("/untreated", response_model=UntreatedReportOut)
def get_untreated(db: DbSession, _: OperationsManager, month: Month | None = None) -> UntreatedReportOut:
    """Devices whose turn came by the end of the month (today for this month) and were not treated."""
    report = _report(db, month)
    return UntreatedReportOut(
        month=report.month,
        start=report.start,
        end=report.end,
        cutoff=report.cutoff,
        in_progress=report.cutoff < report.end,
        overdue_count=len(report.overdue),
        never_treated_count=len(report.never_treated),
        overdue=_by_site(report.overdue),
        never_treated=_by_site(report.never_treated),
    )


@router.get("/untreated/export", response_class=Response)
def export_untreated(db: DbSession, _: OperationsManager, month: Month | None = None) -> Response:
    report = _report(db, month)
    return Response(
        content=export_svc.untreated_workbook(report),
        media_type=export_svc.XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="untreated-{report.month}.xlsx"'},
    )


# ---------------------------------------------------------------------------- faults (D32)

# The longest period in one report
FAULTS_MAX_MONTHS = 24


def _period(start: str | None, end: str | None) -> tuple[str, str]:
    """The report's months: by default the last 6, this one included."""
    day = today()
    this_month = f"{day.year:04d}-{day.month:02d}"
    end = end or this_month
    if start is None:
        n = int(end[:4]) * 12 + int(end[5:7]) - 1 - 5
        start = f"{n // 12:04d}-{n % 12 + 1:02d}"
    if end > this_month:
        raise bad_request("אי אפשר להפיק דוח לחודש שעוד לא התחיל.")
    if start > end:
        raise bad_request("חודש ההתחלה מאוחר מחודש הסיום.")
    if (int(end[:4]) * 12 + int(end[5:7])) - (int(start[:4]) * 12 + int(start[5:7])) >= FAULTS_MAX_MONTHS:
        raise bad_request(f"אפשר להפיק דוח לתקופה של עד {FAULTS_MAX_MONTHS} חודשים.")
    return start, end


class FaultRowOut(Schema):
    id: int
    site: Ref
    city: str
    device_serial: str | None  # None = the site in general
    severity: FaultSeverity
    status: FaultStatus
    is_open: bool
    description: str
    parts: str | None
    reporter_type: ReporterType
    reported_by: str | None
    reported_at: datetime
    resolution: str | None
    resolved_at: datetime | None
    resolved_by: str | None
    handled_on_the_spot: bool  # reported and handled in the same visit
    days_open: int  # to its handling, or to today while open
    same_place_count: int
    came_back: bool
    recurring: bool


class HandlingOut(Schema):
    severity: FaultSeverity | None  # None = all
    handled: int
    median_days: float | None
    avg_days: float | None


class PartOut(Schema):
    part: str | None  # None: no part given
    faults: int
    handled: int
    avg_days: float | None


class FaultsReportOut(Schema):
    start_month: str
    end_month: str
    months: list[str]
    cutoff: date
    in_progress: bool
    stale_days: int
    open_count: int  # open now, whenever reported
    open_urgent: int
    stale_count: int  # open longer than stale_days
    reported_count: int  # reported in the period
    handled_count: int  # handled in the period
    median_days: float | None  # to handle, in the period
    faults: list[FaultRowOut]
    handling: list[HandlingOut]
    parts: list[PartOut]


def _faults_report(db: DbSession, start: str | None, end: str | None) -> FaultsReport:
    return faults_report(db, *_period(start, end), today())


@router.get("/faults", response_model=FaultsReportOut)
def get_faults_report(
    db: DbSession, _: OperationsManager, start: Month | None = None, end: Month | None = None
) -> FaultsReportOut:
    """The faults reported in the period and every fault still open, with how long each was open
    or took to handle; the time to handle by severity; and the parts that fail most."""
    report = _faults_report(db, start, end)
    open_faults = [f for f in report.faults if f.is_open]
    return FaultsReportOut(
        start_month=report.start_month,
        end_month=report.end_month,
        months=report.months,
        cutoff=report.cutoff,
        in_progress=report.cutoff < report.end,
        stale_days=STALE_DAYS,
        open_count=len(open_faults),
        open_urgent=sum(f.severity == FaultSeverity.URGENT for f in open_faults),
        stale_count=sum(f.days_open > STALE_DAYS for f in open_faults),
        reported_count=report.reported_count,
        handled_count=report.total.handled,
        median_days=report.total.median_days,
        faults=[
            FaultRowOut(
                **{k: v for k, v in vars(f).items() if k not in ("site_id", "site_name")},
                site=Ref(id=f.site_id, name=f.site_name),
                is_open=f.is_open,
                recurring=f.recurring,
            )
            for f in report.faults
        ],
        handling=[HandlingOut(**vars(h)) for h in report.handling],
        parts=[PartOut(**vars(p)) for p in report.parts],
    )


@router.get("/faults/export", response_class=Response)
def export_faults_report(
    db: DbSession, _: OperationsManager, start: Month | None = None, end: Month | None = None
) -> Response:
    report = _faults_report(db, start, end)
    filename = f"faults-{report.start_month}-{report.end_month}.xlsx"
    return Response(
        content=export_svc.faults_workbook(report),
        media_type=export_svc.XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
