"""What was not treated in a month: every active device whose date (last treatment + 4, 8 or 12
weeks, by its frequency - see service_schedule) fell by the end of the month, and that was still
not treated by then. For the month in progress the cut-off is today, so it can be followed day by
day; a device drops off the list once it is treated. Devices never treated have no date and are
listed apart."""

import calendar
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, time

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.enums import SiteStatus
from app.models import Device, DeviceTreatmentRecord, SiteCard
from app.services.service_schedule import next_service_date


@dataclass
class UntreatedDevice:
    device: Device
    last_treated_at: datetime | None
    due_date: date | None
    days_late: int | None


@dataclass
class UntreatedReport:
    month: str  # YYYY-MM
    start: date
    end: date
    cutoff: date  # the month's last day, or today for the month in progress
    overdue: list[UntreatedDevice]
    never_treated: list[UntreatedDevice]


def month_bounds(month: str) -> tuple[date, date]:
    year, mon = (int(part) for part in month.split("-"))
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


def untreated_report(db: Session, month: str, day: date) -> UntreatedReport:
    """`month` is YYYY-MM, not after `day`'s month; `day` is today."""
    start, end = month_bounds(month)
    cutoff = min(end, day)
    # The end of the cut-off day in Israel: treatments after it do not count for this month
    until = datetime.combine(cutoff, time.max, tzinfo=get_settings().tz)

    devices: Sequence[Device] = db.scalars(
        select(Device)
        .join(Device.site)
        .where(Device.is_active, SiteCard.status == SiteStatus.ACTIVE, Device.installation_date <= cutoff)
        .options(selectinload(Device.scent), selectinload(Device.site).selectinload(SiteCard.scent))
        .order_by(SiteCard.route_order, SiteCard.id, Device.id)
    ).all()
    # Each device's last treatment as of the cut-off (a past month looks at the treatments back then)
    last_by_device: dict[int, datetime] = dict(
        db.execute(
            select(DeviceTreatmentRecord.device_id, func.max(DeviceTreatmentRecord.treated_at))
            .where(DeviceTreatmentRecord.treated_at <= until)
            .group_by(DeviceTreatmentRecord.device_id)
        ).all()
    )

    overdue: list[UntreatedDevice] = []
    never: list[UntreatedDevice] = []
    for d in devices:
        last = last_by_device.get(d.id)
        # Treatments imported from the old system have a date on the device but no record
        if (
            d.last_treated_at is not None
            and d.last_treated_at <= until
            and (last is None or d.last_treated_at > last)
        ):
            last = d.last_treated_at
        if last is None:
            never.append(UntreatedDevice(d, None, None, None))
            continue
        due = next_service_date(d.service_interval_rounds, last)
        assert due is not None
        if due <= cutoff:
            overdue.append(UntreatedDevice(d, last, due, (cutoff - due).days))
    return UntreatedReport(month, start, end, cutoff, overdue, never)
