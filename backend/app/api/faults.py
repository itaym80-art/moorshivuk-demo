"""Faults outside a visit: a technician's standalone report, a fault the operations manager opens
for a site after a customer called, and the manager marking a fault handled. Faults found during
a visit are saved with the visit."""

import uuid
from datetime import date, datetime, timedelta

from fastapi import APIRouter, status
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.fault_parts import load_parts
from app.config import get_settings
from app.deps import (
    DbSession,
    FieldTechnician,
    OperationsManager,
    bad_request,
    not_found,
    today,
    utcnow,
)
from app.enums import OPEN_FAULT_STATUSES, FaultSeverity, FaultStatus, ReporterType, SiteStatus
from app.models import Device, Employee, Fault, Photo, SiteCard
from app.schemas.common import OptionalText, Ref, RequiredText, Schema
from app.services.fault_report import open_fault_counts

router = APIRouter(prefix="/faults", tags=["faults"])


class FaultIn(Schema):
    site_id: int
    device_id: int | None = None  # None = the site in general
    severity: FaultSeverity
    description: RequiredText(2000)
    photo_id: uuid.UUID | None = None
    part_ids: list[int] = Field(default_factory=list, max_length=50)  # what the fault is in


class FaultOut(Schema):
    id: int
    site: Ref
    site_address: str
    device_serial: str | None
    reported_at: datetime
    days_open: int
    severity: FaultSeverity
    status: FaultStatus
    description: str
    parts: list[str]
    reporter_type: ReporterType
    reported_by: str | None
    resolution: str | None
    resolved_at: datetime | None
    resolved_by: str | None
    photo_id: uuid.UUID | None


_LOAD = (
    selectinload(Fault.site),
    selectinload(Fault.device),
    selectinload(Fault.reported_by),
    selectinload(Fault.resolved_by),
)


def fault_out(f: Fault) -> FaultOut:
    reported_day = f.reported_at.astimezone(get_settings().tz).date()
    return FaultOut(
        id=f.id,
        site=Ref(id=f.site.id, name=f.site.name),
        site_address=f.site.full_address,
        device_serial=f.device.serial_number if f.device else None,
        reported_at=f.reported_at,
        days_open=max(0, (today() - reported_day).days),
        severity=f.severity,
        status=f.status,
        description=f.description,
        parts=[p.name for p in f.parts],
        reporter_type=f.reporter_type,
        reported_by=f.reported_by.full_name if f.reported_by else None,
        resolution=f.resolution,
        resolved_at=f.resolved_at,
        resolved_by=f.resolved_by.full_name if f.resolved_by else None,
        photo_id=f.photo_id,
    )


class ResolveIn(Schema):
    resolution: OptionalText(2000) = None  # what was done
    resolved_on: date | None = None  # None = now; a day it was handled before today


class OpenFaultsAtSite(Schema):
    site: Ref
    city: str
    open_faults: int
    urgent: int
    oldest_reported_at: datetime


def _create(db: Session, body: FaultIn, employee: Employee, reporter: ReporterType) -> FaultOut:
    site = db.get(SiteCard, body.site_id)
    if site is None or site.status != SiteStatus.ACTIVE:
        raise bad_request("יש לבחור אתר פעיל.")
    if body.device_id is not None:
        device = db.get(Device, body.device_id)
        if device is None or device.site_id != site.id or not device.is_active:
            raise bad_request("המכשיר שנבחר אינו מכשיר פעיל באתר.")
    if body.photo_id is not None:
        photo = db.get(Photo, body.photo_id)
        if photo is None or photo.uploaded_by_id != employee.id:
            raise bad_request("התמונה המצורפת לא נמצאה. יש לצרף אותה מחדש.")
    fault = Fault(
        site_id=site.id,
        device_id=body.device_id,
        reported_by_id=employee.id,
        reporter_type=reporter,
        reported_at=utcnow(),
        severity=body.severity,
        description=body.description,
        photo_id=body.photo_id,
    )
    fault.parts = load_parts(db, body.part_ids)
    db.add(fault)
    db.commit()
    return fault_out(db.get(Fault, fault.id, options=list(_LOAD)))  # type: ignore[arg-type]


@router.post("", response_model=FaultOut, status_code=status.HTTP_201_CREATED)
def report_fault(body: FaultIn, db: DbSession, employee: FieldTechnician) -> FaultOut:
    """A technician reports a fault outside a visit."""
    return _create(db, body, employee, ReporterType.FIELD_TECHNICIAN)


@router.post("/customer", response_model=FaultOut, status_code=status.HTTP_201_CREATED)
def open_customer_fault(body: FaultIn, db: DbSession, employee: OperationsManager) -> FaultOut:
    """The operations manager opens a fault for a site after a customer reported it from afar. It
    stays open - and the site is flagged in the work order and the weekly plan - until it is
    handled, normally at the next visit."""
    return _create(db, body, employee, ReporterType.CUSTOMER)


@router.post("/{fault_id}/resolve", response_model=FaultOut)
def resolve_fault(fault_id: int, body: ResolveIn, db: DbSession, employee: OperationsManager) -> FaultOut:
    """The operations manager marks an open fault handled - handled by phone, or handled in a
    visit without being marked."""
    fault = db.get(Fault, fault_id, options=list(_LOAD))
    if fault is None:
        raise not_found("התקלה")
    if fault.status not in OPEN_FAULT_STATUSES:
        raise bad_request("התקלה כבר סומנה כטופלה.")
    now = utcnow()
    tz = get_settings().tz
    at = now
    if body.resolved_on is not None and body.resolved_on != today():
        reported_day = fault.reported_at.astimezone(tz).date()
        if body.resolved_on > today():
            raise bad_request("תאריך הטיפול לא יכול להיות בעתיד.")
        if body.resolved_on < reported_day:
            raise bad_request("תאריך הטיפול מוקדם מהדיווח על התקלה.")
        # Noon of that day - and never before the report itself
        at = max(
            datetime.combine(body.resolved_on, datetime.min.time(), tzinfo=tz) + timedelta(hours=12),
            fault.reported_at,
        )
    fault.status = FaultStatus.RESOLVED
    fault.resolution = body.resolution
    fault.resolved_at = at
    fault.resolved_by_id = employee.id
    db.commit()
    return fault_out(db.get(Fault, fault.id, options=list(_LOAD)))  # type: ignore[arg-type]


@router.get("/open-by-site", response_model=list[OpenFaultsAtSite])
def open_faults_by_site(db: DbSession, _: OperationsManager) -> list[OpenFaultsAtSite]:
    """The sites with an open fault - so they are not forgotten when planning the week."""
    faults = list(
        db.scalars(
            select(Fault)
            .where(Fault.status.in_(OPEN_FAULT_STATUSES))
            .options(selectinload(Fault.site))
            .order_by(Fault.reported_at)
        )
    )
    counts = open_fault_counts(db)
    out: dict[int, OpenFaultsAtSite] = {}
    for f in faults:
        site = out.setdefault(
            f.site_id,
            OpenFaultsAtSite(
                site=Ref(id=f.site.id, name=f.site.name),
                city=f.site.city,
                open_faults=counts[f.site_id],
                urgent=0,
                oldest_reported_at=f.reported_at,
            ),
        )
        site.urgent += f.severity == FaultSeverity.URGENT
    return list(out.values())
