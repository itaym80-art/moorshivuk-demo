"""Field work: the technician's work order, documenting visits, and visit history."""

import uuid
from datetime import date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import Field, field_validator
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, selectinload
from starlette.concurrency import run_in_threadpool

from app.api.fault_parts import load_parts
from app.config import get_settings
from app.deps import (
    DbSession,
    FieldOrOperations,
    FieldTechnician,
    OperationsManager,
    bad_request,
    not_found,
    today,
    utcnow,
)
from app.enums import (
    OPEN_FAULT_STATUSES,
    EmailStatus,
    FaultSeverity,
    FaultStatus,
    Ladder,
    ReporterType,
    Role,
    RouteGroup,
    SiteStatus,
    VisitStatus,
)
from app.models import (
    Device,
    DeviceTreatmentRecord,
    Employee,
    Fault,
    Photo,
    ServiceVisit,
    SiteCard,
)
from app.schemas.common import OptionalText, Ref, RequiredText, Schema
from app.services import export as export_svc
from app.services import rounds as rounds_svc
from app.services import work_order as wo
from app.services.email import EmailResult, send_visit_emails, site_recipients
from app.services.fault_report import open_fault_counts
from app.services.service_schedule import next_service_date, rounds_until_service

router = APIRouter(tags=["field"])


# ============================================================================ schemas


class StopSite(Schema):
    id: int
    name: str
    address: str
    waze_url: str | None
    ladder_required: Ladder
    contact_person_name: str | None
    contact_person_phone: str | None
    contact_person_role: str | None
    second_contact_name: str | None
    second_contact_phone: str | None
    second_contact_role: str | None
    access_instructions: str | None
    load_equipment: str | None
    scent: str


class StopDevice(Schema):
    id: int
    serial_number: str
    location: str | None
    scent: str | None
    ladder_required: Ladder
    service_interval_rounds: int
    rounds_until_service: int | None  # 1 = due now, 2 = next round, <= 0 = overdue, None = never treated
    last_treated_at: datetime | None
    next_service_date: date | None


class Stop(Schema):
    visit_id: int
    route_order: int
    status: VisitStatus
    site: StopSite
    active_device_count: int
    due_count: int  # devices due for treatment (by their treatment frequency)
    open_faults: int = 0  # faults waiting to be handled at the site


class WorkOrderSite(Schema):
    """A site the technician can add to the work order, with what is due there."""

    id: int
    name: str
    address: str
    city: str
    route_group: RouteGroup
    fixed_order_group: str | None  # kept together, in this order, when the route is reversed
    active_device_count: int
    due_count: int
    overdue_count: int
    in_general_round: bool  # off = someone else's site: the route shortcuts leave it out
    open_faults: int = 0  # faults waiting to be handled at the site
    # Days from today on that this technician already has the site planned (not yet documented)
    planned_days: list[date]


class NextStop(Stop):
    devices: list[StopDevice]


class WorkOrderOut(Schema):
    date: date
    stops: list[Stop]
    next: NextStop | None
    documented: int
    total: int


class WorkOrderIn(Schema):
    site_ids: list[int] = Field(max_length=100)
    day: date | None = None  # None = today; a future day plans ahead


class PlannedDay(Schema):
    date: date
    total: int  # stops planned that day


class TreatmentIn(Schema):
    device_id: int
    notes: OptionalText(2000) = None
    photo_id: uuid.UUID | None = None


class VisitFaultIn(Schema):
    device_id: int | None = None  # None = the site in general
    severity: FaultSeverity
    description: RequiredText(2000)
    photo_id: uuid.UUID | None = None
    part_ids: list[int] = Field(default_factory=list, max_length=50)  # what the fault is in
    # Found and handled on the spot: kept in the site's history, not left open
    handled: bool = False
    resolution: OptionalText(2000) = None  # what was done, when handled


class ResolvedFaultIn(Schema):
    fault_id: int
    resolution: OptionalText(2000) = None  # what was done


class VisitIn(Schema):
    site_id: int
    planned_visit_id: int | None = None
    # Offline work: the phone's id for this report (re-sending it is safe) and when it was
    # documented there - the visit counts for that time and day, not when it reached the server
    client_ref: uuid.UUID | None = None
    documented_at: datetime | None = None
    # The operations manager can document a visit that was not reported on time: the day it
    # took place (earlier than today)
    visit_date: date | None = None
    notes: OptionalText(4000) = None
    treatments: list[TreatmentIn] = Field(default_factory=list, max_length=200)
    faults: list[VisitFaultIn] = Field(default_factory=list, max_length=50)
    resolved_faults: list[ResolvedFaultIn] = Field(default_factory=list, max_length=100)

    @field_validator("treatments")
    @classmethod
    def unique_devices(cls, v: list[TreatmentIn]) -> list[TreatmentIn]:
        ids = [t.device_id for t in v]
        if len(ids) != len(set(ids)):
            raise ValueError("מכשיר סומן פעמיים.")
        return v

    @field_validator("resolved_faults")
    @classmethod
    def unique_faults(cls, v: list[ResolvedFaultIn]) -> list[ResolvedFaultIn]:
        ids = [f.fault_id for f in v]
        if len(ids) != len(set(ids)):
            raise ValueError("תקלה סומנה פעמיים.")
        return v


class VisitEditIn(Schema):
    """The operations manager corrects a documented visit: its day, its notes and which
    devices were treated in it."""

    visit_date: date
    notes: OptionalText(4000) = None
    device_ids: list[int] = Field(default_factory=list, max_length=200)

    @field_validator("device_ids")
    @classmethod
    def unique_ids(cls, v: list[int]) -> list[int]:
        if len(v) != len(set(v)):
            raise ValueError("מכשיר סומן פעמיים.")
        return v


class EmailOutcome(Schema):
    customers: int
    configured: bool
    sent: list[str]
    failures: list[str]


class VisitResult(Schema):
    visit_id: int
    treated_count: int
    fault_count: int
    resolved_fault_count: int
    urgent_fault: bool
    email: EmailOutcome | None
    from_work_order: bool
    next_site: str | None


class VisitListItem(Schema):
    id: int
    completed_at: datetime
    site: Ref
    site_address: str
    technician: str
    treatment_count: int
    fault_count: int
    resolved_fault_count: int
    notes: str | None


class TreatmentOut(Schema):
    device_id: int
    serial_number: str
    location: str | None
    scent: str | None
    notes: str | None
    photo_id: uuid.UUID | None


class VisitFaultOut(Schema):
    id: int
    severity: FaultSeverity
    description: str
    parts: list[str]
    device_serial: str | None
    photo_id: uuid.UUID | None
    reported_at: datetime
    reported_by: str | None
    reporter_type: ReporterType  # customer: opened by the office after a customer called
    status: FaultStatus
    # Set once the fault was handled
    resolution: str | None
    resolved_at: datetime | None
    resolved_by: str | None


class EmailLogOut(Schema):
    recipient_name: str
    recipient_email: str
    status: EmailStatus
    error: str | None
    created_at: datetime


class VisitDetail(VisitListItem):
    treatments: list[TreatmentOut]
    faults: list[VisitFaultOut]  # reported in this visit, with whether they were handled since
    resolved_faults: list[VisitFaultOut]  # reported earlier, handled in this visit
    emails: list[EmailLogOut]  # every e-mail about this visit (site manager and customers)


class SiteDevices(Schema):
    site: StopSite
    devices: list[StopDevice]
    open_faults: list[VisitFaultOut]  # the technician can mark these handled in the visit
    # The site's faults over the last year, newest first - to arrive prepared and spot repeats
    fault_history: list[VisitFaultOut]


# ============================================================================ helpers


def _stop_site(site: SiteCard) -> StopSite:
    return StopSite(
        id=site.id,
        name=site.name,
        address=site.full_address,
        waze_url=site.waze_url,
        ladder_required=site.ladder_required,
        contact_person_name=site.contact_person_name,
        contact_person_phone=site.contact_person_phone,
        contact_person_role=site.contact_person_role,
        second_contact_name=site.second_contact_name,
        second_contact_phone=site.second_contact_phone,
        second_contact_role=site.second_contact_role,
        access_instructions=site.access_instructions,
        load_equipment=site.load_equipment,
        scent=site.scent.name,
    )


def _active_devices(db: Session, site_id: int) -> list[Device]:
    return list(
        db.scalars(
            select(Device)
            .where(Device.site_id == site_id, Device.is_active)
            .options(selectinload(Device.scent), selectinload(Device.site).selectinload(SiteCard.scent))
            .order_by(Device.id)
        )
    )


def _stop_devices(devices: list[Device]) -> list[StopDevice]:
    return [_stop_device(d) for d in devices]


def _stop_device(d: Device) -> StopDevice:
    scent = d.effective_scent
    return StopDevice(
        id=d.id,
        serial_number=d.serial_number,
        location=d.location,
        scent=scent.name if scent else None,
        ladder_required=d.ladder_required,
        service_interval_rounds=d.service_interval_rounds,
        rounds_until_service=rounds_until_service(d.service_interval_rounds, d.last_treated_at, today()),
        last_treated_at=d.last_treated_at,
        next_service_date=next_service_date(d.service_interval_rounds, d.last_treated_at),
    )


# How far ahead a technician can plan a work order
PLAN_AHEAD_DAYS = 90


def _plan_day(day: date | None) -> date:
    """The work-order day asked for: today by default, or a day ahead (not in the past)."""
    if day is None:
        return today()
    if day < today():
        raise bad_request("לא ניתן לתכנן סדר עבודה לתאריך שעבר.")
    if day > today() + timedelta(days=PLAN_AHEAD_DAYS):
        raise bad_request(f"אפשר לתכנן סדר עבודה עד {PLAN_AHEAD_DAYS} יום קדימה.")
    return day


def _work_order_out(db: Session, employee: Employee, day: date | None = None) -> WorkOrderOut:
    day = day or today()
    stops = wo.get_work_order(db, employee, day)
    counts = dict(
        db.execute(
            select(Device.site_id, func.count())
            .where(Device.is_active, Device.site_id.in_([s.site_id for s in stops] or [-1]))
            .group_by(Device.site_id)
        ).all()
    )
    due = {s.site.id: len(s.due) for s in rounds_svc.sites_due(db, [v.site_id for v in stops])}
    faults = open_fault_counts(db, [v.site_id for v in stops])
    out_stops = [
        Stop(
            visit_id=v.id,
            route_order=v.route_order or 0,
            status=v.status,
            site=_stop_site(v.site),
            active_device_count=counts.get(v.site_id, 0),
            due_count=due.get(v.site_id, 0),
            open_faults=faults.get(v.site_id, 0),
        )
        for v in stops
    ]
    nxt = wo.next_planned(stops)
    next_out = None
    if nxt is not None:
        base = next(s for s in out_stops if s.visit_id == nxt.id)
        next_out = NextStop(**base.model_dump(), devices=_stop_devices(_active_devices(db, nxt.site_id)))
    return WorkOrderOut(
        date=day,
        stops=out_stops,
        next=next_out,
        documented=sum(v.status == VisitStatus.COMPLETED for v in stops),
        total=len(stops),
    )


def _check_photos(db: Session, photo_ids: list[uuid.UUID], employee: Employee) -> None:
    if not photo_ids:
        return
    found = set(
        db.scalars(select(Photo.id).where(Photo.id.in_(photo_ids), Photo.uploaded_by_id == employee.id))
    )
    if found != set(photo_ids):
        raise bad_request("אחת התמונות המצורפות לא נמצאה. יש לצרף אותה מחדש.")


def _fault_out(f: Fault) -> VisitFaultOut:
    return VisitFaultOut(
        id=f.id,
        severity=f.severity,
        description=f.description,
        parts=[p.name for p in f.parts],
        device_serial=f.device.serial_number if f.device else None,
        photo_id=f.photo_id,
        reported_at=f.reported_at,
        reported_by=f.reported_by.full_name if f.reported_by else None,
        reporter_type=f.reporter_type,
        status=f.status,
        resolution=f.resolution,
        resolved_at=f.resolved_at,
        resolved_by=f.resolved_by.full_name if f.resolved_by else None,
    )


_FAULT_LOAD = (selectinload(Fault.device), selectinload(Fault.reported_by), selectinload(Fault.resolved_by))


def _open_faults(db: Session, site_id: int) -> list[Fault]:
    return list(
        db.scalars(
            select(Fault)
            .where(Fault.site_id == site_id, Fault.status.in_(OPEN_FAULT_STATUSES))
            .options(*_FAULT_LOAD)
            .order_by(Fault.reported_at, Fault.id)
        )
    )


FAULT_HISTORY_DAYS = 365
FAULT_HISTORY_LIMIT = 50


def _fault_history(db: Session, site_id: int) -> list[Fault]:
    since = utcnow() - timedelta(days=FAULT_HISTORY_DAYS)
    return list(
        db.scalars(
            select(Fault)
            .where(Fault.site_id == site_id, Fault.reported_at >= since)
            .options(*_FAULT_LOAD)
            .order_by(Fault.reported_at.desc(), Fault.id.desc())
            .limit(FAULT_HISTORY_LIMIT)
        )
    )


def _visit_item(v: ServiceVisit, treatments: int, faults: int, resolved: int) -> VisitListItem:
    return VisitListItem(
        id=v.id,
        completed_at=v.completed_at or datetime.combine(v.work_date, datetime.min.time()),
        site=Ref(id=v.site.id, name=v.site.name),
        site_address=v.site.full_address,
        technician=v.employee.full_name,
        treatment_count=treatments,
        fault_count=faults,
        resolved_fault_count=resolved,
        notes=v.notes,
    )


# ============================================================================ work order


@router.get("/work-order", response_model=WorkOrderOut)
def get_work_order(db: DbSession, employee: FieldTechnician, day: date | None = None) -> WorkOrderOut:
    """The work order for a day: today by default, or a day ahead being planned."""
    return _work_order_out(db, employee, _plan_day(day))


@router.put("/work-order", response_model=WorkOrderOut)
def save_work_order(body: WorkOrderIn, db: DbSession, employee: FieldTechnician) -> WorkOrderOut:
    day = _plan_day(body.day)
    try:
        wo.save_work_order(db, employee, day, body.site_ids)
    except wo.WorkOrderError as exc:
        db.rollback()
        raise bad_request(str(exc)) from exc
    db.commit()
    return _work_order_out(db, employee, day)


@router.get("/work-order/days", response_model=list[PlannedDay])
def planned_days(db: DbSession, employee: FieldTechnician) -> list[PlannedDay]:
    """Days from tomorrow on that the technician already planned, soonest first."""
    rows = db.execute(
        select(ServiceVisit.work_date, func.count())
        .where(
            ServiceVisit.employee_id == employee.id,
            ServiceVisit.status == VisitStatus.PLANNED,
            ServiceVisit.route_order.is_not(None),
            ServiceVisit.work_date > today(),
        )
        .group_by(ServiceVisit.work_date)
        .order_by(ServiceVisit.work_date)
    )
    return [PlannedDay(date=d, total=n) for d, n in rows.all()]


@router.get("/work-order/sites", response_model=list[WorkOrderSite])
def work_order_sites(db: DbSession, employee: FieldTechnician) -> list[WorkOrderSite]:
    """Active sites in route order, with how many devices are due at each - for building the day -
    and the days from today on the technician already has each one planned."""
    due = {s.site.id: s for s in rounds_svc.sites_due(db)}
    planned: dict[int, list[date]] = {}
    for site_id, day in db.execute(
        select(ServiceVisit.site_id, ServiceVisit.work_date)
        .where(
            ServiceVisit.employee_id == employee.id,
            ServiceVisit.status == VisitStatus.PLANNED,
            ServiceVisit.route_order.is_not(None),
            ServiceVisit.work_date >= today(),
        )
        .order_by(ServiceVisit.work_date)
    ):
        planned.setdefault(site_id, []).append(day)
    sites = db.scalars(
        select(SiteCard)
        .where(SiteCard.status == SiteStatus.ACTIVE)
        .order_by(SiteCard.route_order, SiteCard.id)
    )
    faults = open_fault_counts(db)
    return [
        WorkOrderSite(
            id=s.id,
            name=s.name,
            address=s.full_address,
            city=s.city,
            route_group=s.route_group,
            fixed_order_group=s.fixed_order_group,
            active_device_count=due[s.id].active_count if s.id in due else 0,
            due_count=len(due[s.id].due) if s.id in due else 0,
            overdue_count=due[s.id].overdue_count if s.id in due else 0,
            in_general_round=s.in_general_round,
            planned_days=planned.get(s.id, []),
            open_faults=faults.get(s.id, 0),
        )
        for s in sites
    ]


@router.post("/work-order/{visit_id}/postpone", response_model=WorkOrderOut)
def postpone_stop(visit_id: int, db: DbSession, employee: FieldTechnician) -> WorkOrderOut:
    try:
        wo.postpone(db, employee, today(), visit_id)
    except wo.WorkOrderError as exc:
        db.rollback()
        raise bad_request(str(exc)) from exc
    db.commit()
    return _work_order_out(db, employee)


@router.get("/sites/{site_id}/devices-for-visit", response_model=SiteDevices)
def site_devices_for_visit(site_id: int, db: DbSession, _: FieldOrOperations) -> SiteDevices:
    site = db.get(SiteCard, site_id, options=[selectinload(SiteCard.scent)])
    if site is None:
        raise not_found("האתר")
    return SiteDevices(
        site=_stop_site(site),
        devices=_stop_devices(_active_devices(db, site_id)),
        open_faults=[_fault_out(f) for f in _open_faults(db, site_id)],
        fault_history=[_fault_out(f) for f in _fault_history(db, site_id)],
    )


# ============================================================================ visits


@router.post("/visits", response_model=VisitResult, status_code=status.HTTP_201_CREATED)
async def document_visit(body: VisitIn, db: DbSession, employee: FieldOrOperations) -> VisitResult:
    """Documents a visit: devices treated (with notes/photo), faults found, earlier faults
    handled; then e-mails the site's manager and customers about it. A technician or the
    operations manager (who also goes out to sites) can document one; work-order stops are the
    technician's own."""
    result, customers = await run_in_threadpool(_save_visit, db, employee, body)
    if customers:
        outcome = await run_in_threadpool(send_visit_emails, db, get_settings(), result.visit_id)
        result.email = _email_outcome(customers, outcome)
    return result


def _email_outcome(customers: int, outcome: EmailResult) -> EmailOutcome:
    return EmailOutcome(
        customers=customers, configured=outcome.configured, sent=outcome.sent, failures=outcome.failures
    )


OFFLINE_MAX_AGE = timedelta(days=7)
CLOCK_SKEW = timedelta(minutes=10)


def _documented_at(value: datetime | None) -> datetime:
    """When the visit was documented: now, or the phone's time for a report sent later."""
    now = utcnow()
    if value is None:
        return now
    if value.tzinfo is None:
        raise bad_request("זמן התיעוד חסר אזור זמן.")
    if value > now + CLOCK_SKEW:
        raise bad_request("זמן התיעוד בעתיד. יש לבדוק את השעון בטלפון.")
    if value < now - OFFLINE_MAX_AGE:
        raise bad_request("הדיווח נשמר בטלפון לפני יותר משבוע ולא ניתן לשלוח אותו. יש לתעד את הביקור מחדש.")
    return min(value, now)


def _already_saved(db: Session, visit: ServiceVisit) -> VisitResult:
    treated = db.scalar(
        select(func.count())
        .select_from(DeviceTreatmentRecord)
        .where(DeviceTreatmentRecord.visit_id == visit.id)
    )
    faults = list(db.scalars(select(Fault).where(Fault.visit_id == visit.id)))
    resolved = db.scalar(select(func.count()).select_from(Fault).where(Fault.resolved_visit_id == visit.id))
    return VisitResult(
        visit_id=visit.id,
        treated_count=treated or 0,
        fault_count=len(faults),
        resolved_fault_count=resolved or 0,
        urgent_fault=any(
            f.severity == FaultSeverity.URGENT and f.status in OPEN_FAULT_STATUSES for f in faults
        ),
        email=None,
        from_work_order=visit.route_order is not None,
        next_site=None,
    )


def _save_visit(db: Session, employee: Employee, body: VisitIn) -> tuple[VisitResult, int]:
    """Saves the visit; returns it and how many people are to be e-mailed about it."""
    site = db.get(SiteCard, body.site_id, options=[selectinload(SiteCard.customers)])
    if site is None:
        raise not_found("האתר")
    if not body.treatments and not body.faults and not body.resolved_faults:
        raise bad_request('יש לסמן "טופל" לפחות במכשיר אחד, או לדווח על תקלה.')

    if body.client_ref is not None:
        existing = db.scalar(select(ServiceVisit).where(ServiceVisit.client_ref == body.client_ref))
        if existing is not None:
            if existing.employee_id != employee.id:
                raise bad_request("מזהה הדיווח כבר בשימוש.")
            return _already_saved(db, existing), 0  # a re-send: nothing new, no second e-mail

    now = _documented_at(body.documented_at)
    if body.visit_date is not None:
        if employee.role != Role.OPERATIONS_MANAGER:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "רק מנהל התפעול יכול לתעד ביקור בתאריך קודם.")
        if body.planned_visit_id is not None:
            raise bad_request("עצירה בסדר העבודה מתועדת ביום שלה.")
        now = _on_day(body.visit_date, now)
    day = now.astimezone(get_settings().tz).date()
    planned: ServiceVisit | None = None
    if body.planned_visit_id is not None:
        planned = db.get(ServiceVisit, body.planned_visit_id)
        if (
            planned is None
            or planned.employee_id != employee.id
            or planned.status != VisitStatus.PLANNED
            or planned.work_date != day
        ):
            raise bad_request("העצירה בסדר העבודה לא נמצאה או שכבר תועדה.")
        if planned.site_id != site.id:
            raise bad_request("עצירה בסדר העבודה מתועדת לאתר שלה בלבד.")
    elif site.status != SiteStatus.ACTIVE:
        raise bad_request("האתר אינו פעיל.")

    site_devices = {d.id: d for d in db.scalars(select(Device).where(Device.site_id == site.id))}
    for t in body.treatments:
        device = site_devices.get(t.device_id)
        if device is None or not device.is_active:
            raise bad_request("אחד המכשירים שסומנו אינו מכשיר פעיל באתר.")
    for f in body.faults:
        if f.device_id is not None and f.device_id not in site_devices:
            raise bad_request("תקלה דווחה על מכשיר שאינו שייך לאתר.")
    open_faults = {f.id: f for f in _open_faults(db, site.id)}
    if any(r.fault_id not in open_faults for r in body.resolved_faults):
        raise bad_request("אחת התקלות שסומנו כטופלו אינה תקלה פתוחה באתר. יש לרענן את הדף.")
    _check_photos(
        db,
        [p for p in [*(t.photo_id for t in body.treatments), *(f.photo_id for f in body.faults)] if p],
        employee,
    )

    visit = planned or ServiceVisit(site_id=site.id, employee_id=employee.id, work_date=day)
    visit.client_ref = body.client_ref
    visit.status = VisitStatus.COMPLETED
    visit.completed_at = now
    visit.work_date = day
    visit.notes = body.notes
    if planned is None:
        db.add(visit)
    db.flush()

    for t in body.treatments:
        db.add(
            DeviceTreatmentRecord(
                visit_id=visit.id, device_id=t.device_id, treated_at=now, notes=t.notes, photo_id=t.photo_id
            )
        )
        site_devices[t.device_id].last_treated_at = now
    for f in body.faults:
        fault = Fault(
            site_id=site.id,
            device_id=f.device_id,
            visit_id=visit.id,
            reported_by_id=employee.id,
            reporter_type=ReporterType.FIELD_TECHNICIAN,
            reported_at=now,
            severity=f.severity,
            description=f.description,
            photo_id=f.photo_id,
        )
        if f.handled:
            fault.status = FaultStatus.RESOLVED
            fault.resolution = f.resolution
            fault.resolved_at = now
            fault.resolved_by_id = employee.id
            fault.resolved_visit_id = visit.id
        fault.parts = load_parts(db, f.part_ids)
        db.add(fault)
    for r in body.resolved_faults:
        fault = open_faults[r.fault_id]
        fault.status = FaultStatus.RESOLVED
        fault.resolution = r.resolution
        fault.resolved_at = now
        fault.resolved_by_id = employee.id
        fault.resolved_visit_id = visit.id
    db.commit()

    next_site = None
    if planned is not None:
        nxt = wo.next_planned(wo.get_work_order(db, employee, day))
        next_site = nxt.site.name if nxt else None

    result = VisitResult(
        visit_id=visit.id,
        treated_count=len(body.treatments),
        fault_count=len(body.faults),
        resolved_fault_count=len(body.resolved_faults),
        urgent_fault=any(f.severity == FaultSeverity.URGENT and not f.handled for f in body.faults),
        email=None,
        from_work_order=planned is not None,
        next_site=next_site,
    )
    return result, len(site_recipients(site))


# How far back a visit can be documented or moved to
BACKDATE_MAX = timedelta(days=366)


def _on_day(day: date, at: datetime) -> datetime:
    """`at`'s time of day (in Israel) on `day` - not later than now. A visit reported late, or
    moved to the day it really took place."""
    if day > today():
        raise bad_request("תאריך הביקור לא יכול להיות בעתיד.")
    if day < today() - BACKDATE_MAX:
        raise bad_request("אפשר לתעד ביקור עד שנה אחורה.")
    tz = get_settings().tz
    return min(datetime.combine(day, at.astimezone(tz).time(), tzinfo=tz), utcnow())


def _refresh_last_treated(db: Session, device: Device, dropped: set[datetime]) -> None:
    """The device's last treatment after its records changed. `dropped` are the times the
    edited visit had before - a date the device holds from elsewhere (an import) is kept."""
    latest = db.scalar(
        select(func.max(DeviceTreatmentRecord.treated_at)).where(DeviceTreatmentRecord.device_id == device.id)
    )
    kept = device.last_treated_at if device.last_treated_at not in dropped else None
    candidates = [t for t in (latest, kept) if t is not None]
    device.last_treated_at = max(candidates) if candidates else None


@router.put("/visits/{visit_id}", response_model=VisitListItem)
def edit_visit(visit_id: int, body: VisitEditIn, db: DbSession, _: OperationsManager) -> VisitListItem:
    """Corrects a documented visit: moves it to the day it took place, fixes its notes, adds a
    device that was treated and not marked, or removes one marked by mistake. The devices'
    last treatment (and so their next date) follows. No e-mail is sent about the change."""
    visit = db.get(
        ServiceVisit,
        visit_id,
        options=[
            selectinload(ServiceVisit.site),
            selectinload(ServiceVisit.employee),
            selectinload(ServiceVisit.treatments),
            selectinload(ServiceVisit.faults),
            selectinload(ServiceVisit.resolved_faults),
        ],
    )
    if visit is None or visit.status != VisitStatus.COMPLETED or visit.completed_at is None:
        raise not_found("הביקור")
    old_at = visit.completed_at
    at = old_at if body.visit_date == visit.work_date else _on_day(body.visit_date, old_at)

    site_devices = {d.id: d for d in db.scalars(select(Device).where(Device.site_id == visit.site_id))}
    current = {t.device_id: t for t in visit.treatments}
    for device_id in body.device_ids:
        if device_id not in site_devices:
            raise bad_request("אחד המכשירים שסומנו אינו שייך לאתר.")
        if device_id not in current and not site_devices[device_id].is_active:
            raise bad_request("אחד המכשירים שסומנו אינו מכשיר פעיל באתר.")
    if not body.device_ids and not visit.faults and not visit.resolved_faults:
        raise bad_request('יש לסמן "טופל" לפחות במכשיר אחד.')

    dropped = {t.treated_at for t in visit.treatments}
    affected = set(current) | set(body.device_ids)
    for device_id, record in current.items():
        if device_id not in body.device_ids:
            db.delete(record)
        else:
            record.treated_at = at
    for device_id in body.device_ids:
        if device_id not in current:
            db.add(DeviceTreatmentRecord(visit_id=visit.id, device_id=device_id, treated_at=at))
    if at != old_at:
        # The faults found and handled in the visit move with it
        for fault in visit.faults:
            fault.reported_at = at
        for fault in visit.resolved_faults:
            fault.resolved_at = at
        visit.work_date = body.visit_date
        visit.route_order = None  # no longer a stop on that day's work order
    visit.completed_at = at
    visit.notes = body.notes
    db.flush()
    for device_id in affected:
        _refresh_last_treated(db, site_devices[device_id], dropped)
    db.commit()
    db.refresh(visit)
    return _visit_item(visit, len(body.device_ids), len(visit.faults), len(visit.resolved_faults))


Period = Literal["30", "90", "all"]


def _visits_query(employee: Employee, site_id: int | None, employee_id: int | None, period: Period) -> Select:
    """Completed visits, newest first, filtered. A technician gets only their own."""
    query = (
        select(ServiceVisit)
        .where(ServiceVisit.status == VisitStatus.COMPLETED)
        .order_by(ServiceVisit.completed_at.desc(), ServiceVisit.id.desc())
    )
    if employee.role == Role.FIELD_TECHNICIAN:
        query = query.where(ServiceVisit.employee_id == employee.id)
    elif employee_id is not None:
        query = query.where(ServiceVisit.employee_id == employee_id)
    if site_id is not None:
        query = query.where(ServiceVisit.site_id == site_id)
    if period != "all":
        query = query.where(ServiceVisit.work_date >= today() - timedelta(days=int(period)))
    return query


@router.get("/visits", response_model=list[VisitListItem])
def list_visits(
    db: DbSession,
    employee: FieldOrOperations,
    site_id: int | None = None,
    employee_id: int | None = None,
    period: Period = "30",
    limit: int = Query(default=300, ge=1, le=1000),
) -> list[VisitListItem]:
    """Completed visits. A technician sees only their own; the manager sees everyone's."""
    query = _visits_query(employee, site_id, employee_id, period).limit(limit)
    visits = list(
        db.scalars(query.options(selectinload(ServiceVisit.site), selectinload(ServiceVisit.employee)))
    )
    ids = [v.id for v in visits] or [-1]
    treatments = dict(
        db.execute(
            select(DeviceTreatmentRecord.visit_id, func.count())
            .where(DeviceTreatmentRecord.visit_id.in_(ids))
            .group_by(DeviceTreatmentRecord.visit_id)
        ).all()
    )
    faults = dict(
        db.execute(
            select(Fault.visit_id, func.count()).where(Fault.visit_id.in_(ids)).group_by(Fault.visit_id)
        ).all()
    )
    resolved = dict(
        db.execute(
            select(Fault.resolved_visit_id, func.count())
            .where(Fault.resolved_visit_id.in_(ids))
            .group_by(Fault.resolved_visit_id)
        ).all()
    )
    return [
        _visit_item(v, treatments.get(v.id, 0), faults.get(v.id, 0), resolved.get(v.id, 0)) for v in visits
    ]


# Rows in one export; more than that is asked by a narrower filter
EXPORT_MAX_VISITS = 20000


@router.get("/visits/export", response_class=Response)
def export_visits(
    db: DbSession,
    employee: FieldOrOperations,
    site_id: int | None = None,
    employee_id: int | None = None,
    period: Period = "30",
) -> Response:
    """The visit history, with the same filters as the list, as an Excel file."""
    query = _visits_query(employee, site_id, employee_id, period).limit(EXPORT_MAX_VISITS)
    visits = list(
        db.scalars(
            query.options(
                selectinload(ServiceVisit.site),
                selectinload(ServiceVisit.employee),
                selectinload(ServiceVisit.treatments)
                .selectinload(DeviceTreatmentRecord.device)
                .options(selectinload(Device.scent), selectinload(Device.site).selectinload(SiteCard.scent)),
                selectinload(ServiceVisit.faults),
                selectinload(ServiceVisit.resolved_faults),
            )
        )
    )
    filename = f"visit-history-{today().isoformat()}.xlsx"
    return Response(
        content=export_svc.visits_workbook(visits),
        media_type=export_svc.XLSX_MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/visits/{visit_id}", response_model=VisitDetail)
def get_visit(visit_id: int, db: DbSession, employee: FieldOrOperations) -> VisitDetail:
    visit = db.get(
        ServiceVisit,
        visit_id,
        options=[
            selectinload(ServiceVisit.site).selectinload(SiteCard.scent),
            selectinload(ServiceVisit.employee),
            selectinload(ServiceVisit.treatments)
            .selectinload(DeviceTreatmentRecord.device)
            .selectinload(Device.scent),
            selectinload(ServiceVisit.faults).options(*_FAULT_LOAD),
            selectinload(ServiceVisit.resolved_faults).options(*_FAULT_LOAD),
            selectinload(ServiceVisit.emails),
        ],
    )
    if visit is None or visit.status != VisitStatus.COMPLETED:
        raise not_found("הביקור")
    if employee.role == Role.FIELD_TECHNICIAN and visit.employee_id != employee.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "אין הרשאה לצפות בביקור זה.")
    item = _visit_item(visit, len(visit.treatments), len(visit.faults), len(visit.resolved_faults))
    treatments = []
    for t in sorted(visit.treatments, key=lambda t: t.device_id):
        scent = t.device.scent or visit.site.scent
        treatments.append(
            TreatmentOut(
                device_id=t.device_id,
                serial_number=t.device.serial_number,
                location=t.device.location,
                scent=scent.name if scent else None,
                notes=t.notes,
                photo_id=t.photo_id,
            )
        )
    return VisitDetail(
        **item.model_dump(),
        treatments=treatments,
        faults=[_fault_out(f) for f in sorted(visit.faults, key=lambda f: f.id)],
        resolved_faults=[_fault_out(f) for f in sorted(visit.resolved_faults, key=lambda f: f.id)],
        emails=[EmailLogOut.model_validate(e) for e in visit.emails],
    )


@router.post("/visits/{visit_id}/emails/resend", response_model=EmailOutcome)
async def resend_visit_emails(visit_id: int, db: DbSession, _: OperationsManager) -> EmailOutcome:
    """Sends the visit e-mail again to the site's manager and customers who did not get it yet."""
    visit = db.get(ServiceVisit, visit_id, options=[selectinload(ServiceVisit.emails)])
    if visit is None or visit.status != VisitStatus.COMPLETED:
        raise not_found("הביקור")
    delivered = {e.recipient_email.lower() for e in visit.emails if e.status == EmailStatus.SENT}
    site = db.get(SiteCard, visit.site_id, options=[selectinload(SiteCard.customers)])
    assert site is not None
    pending = {r.email.lower() for r in site_recipients(site)} - delivered
    if not pending:
        raise bad_request("כל הנמענים של האתר כבר קיבלו את המייל על הביקור.")
    outcome = await run_in_threadpool(send_visit_emails, db, get_settings(), visit_id, pending)
    return _email_outcome(len(pending), outcome)
