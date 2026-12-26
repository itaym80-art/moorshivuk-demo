"""Rounds by chosen sites (one round per service date), and their load-recommendation review/approval.

Building a round starts from the devices that are due (by each device's treatment frequency), so
none is missed; approving it puts the sites on the assigned technician's work order for the date."""

from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, status
from pydantic import Field, field_validator
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from app.deps import DbSession, OperationsManager, bad_request, conflict, not_found, today, utcnow
from app.enums import EmployeeStatus, MaterialUnit, Role, RoundStatus, SiteStatus, VisitStatus
from app.models import Employee, LoadItem, LoadRecommendation, SiteCard
from app.schemas.common import OptionalText, Ref, Schema
from app.services import rounds as svc
from app.services import work_order as wo
from app.services.service_schedule import next_service_date

router = APIRouter(prefix="/rounds", tags=["rounds"])


# ============================================================================ schemas


class NeedOut(Schema):
    material: Ref
    unit: MaterialUnit
    device_count: int
    site_count: int
    liters: Decimal


class SiteEquipment(Schema):
    site: Ref
    equipment: str


class DueDeviceOut(Schema):
    id: int
    serial_number: str
    location: str | None
    scent: str | None
    service_interval_rounds: int
    rounds_until_service: int | None  # 1 = due now, <= 0 = overdue, None = never treated
    last_treated_at: datetime | None
    next_service_date: date | None


class SiteDueOut(Schema):
    site: Ref
    city: str
    active_count: int
    due_count: int
    overdue_count: int
    next_due_in: int | None  # nothing due yet: the soonest device comes up in this many rounds
    in_general_round: bool  # off = someone else's site: not chosen by itself for a new round
    devices: list[DueDeviceOut]  # the due ones


class PreviewIn(Schema):
    site_ids: list[int] = Field(max_length=500)


class PreviewOut(Schema):
    needs: list[NeedOut]
    total_liters: Decimal
    device_count: int
    equipment: list[SiteEquipment]  # special items to load for the chosen sites (e.g. a key)
    sites: list[SiteDueOut]  # the chosen sites with their due devices


class RoundIn(Schema):
    service_date: date
    site_ids: list[int] = Field(min_length=1, max_length=500)
    technician_id: int | None = None
    notes: OptionalText(2000) = None

    @field_validator("site_ids")
    @classmethod
    def unique(cls, v: list[int]) -> list[int]:
        return list(dict.fromkeys(v))


class RoundSummary(Schema):
    id: int
    service_date: date
    status: RoundStatus
    site_count: int
    total_recommended: Decimal
    approved_by: str | None
    approved_at: datetime | None
    adjusted: bool
    technician: Ref | None


class ItemOut(Schema):
    id: int
    material: Ref
    unit: MaterialUnit
    recommended_quantity: Decimal
    actual_quantity: Decimal | None
    note: str | None
    device_count: int
    site_count: int


class RoundDetail(RoundSummary):
    sites: list[Ref]
    items: list[ItemOut]
    equipment: list[SiteEquipment]
    notes: str | None
    liters_per_device: Decimal
    # Set by approval: how many of the round's sites were added to the technician's work order
    work_order_added: int | None = None


class RoundsOut(Schema):
    pending: list[RoundSummary]
    history: list[RoundSummary]


class ApproveItem(Schema):
    item_id: int
    actual_quantity: Decimal = Field(ge=0, le=Decimal("99999999.99"), decimal_places=2)
    note: OptionalText(300) = None


class ApproveIn(Schema):
    items: list[ApproveItem]
    notes: OptionalText(2000) = None


# ============================================================================ helpers

_LOAD = (
    selectinload(LoadRecommendation.approved_by),
    selectinload(LoadRecommendation.technician),
    selectinload(LoadRecommendation.sites),
    selectinload(LoadRecommendation.items).selectinload(LoadItem.material),
)


def _summary(r: LoadRecommendation) -> RoundSummary:
    return RoundSummary(
        id=r.id,
        service_date=r.service_date,
        status=r.status,
        site_count=len(r.sites),
        total_recommended=sum((i.recommended_quantity for i in r.items), Decimal(0)),
        approved_by=r.approved_by.full_name if r.approved_by else None,
        approved_at=r.approved_at,
        adjusted=any(
            i.actual_quantity is not None and i.actual_quantity != i.recommended_quantity for i in r.items
        ),
        technician=Ref(id=r.technician.id, name=r.technician.full_name) if r.technician else None,
    )


def _detail(db: DbSession, r: LoadRecommendation) -> RoundDetail:
    needs = {n.material.id: n for n in svc.calculate_scent_needs(db, [s.id for s in r.sites])}
    items = []
    for i in r.items:
        need = needs.get(i.material_id)
        items.append(
            ItemOut(
                id=i.id,
                material=Ref(id=i.material.id, name=i.material.name),
                unit=i.material.unit,
                recommended_quantity=i.recommended_quantity,
                actual_quantity=i.actual_quantity,
                note=i.note,
                device_count=need.device_count if need else 0,
                site_count=need.site_count if need else 0,
            )
        )
    return RoundDetail(
        **_summary(r).model_dump(),
        sites=[Ref(id=s.id, name=s.name) for s in r.sites],
        items=items,
        equipment=_equipment(r.sites),
        notes=r.notes,
        liters_per_device=svc.LITERS_PER_DEVICE,
    )


def _equipment(sites: list[SiteCard]) -> list[SiteEquipment]:
    return [
        SiteEquipment(site=Ref(id=s.id, name=s.name), equipment=s.load_equipment)
        for s in sorted(sites, key=lambda s: (s.route_order, s.id))
        if s.load_equipment
    ]


def _get(db: DbSession, round_id: int) -> LoadRecommendation:
    r = db.get(LoadRecommendation, round_id, options=list(_LOAD))
    if r is None:
        raise not_found("הסבב")
    return r


def _site_due_out(s: svc.SiteDue) -> SiteDueOut:
    return SiteDueOut(
        site=Ref(id=s.site.id, name=s.site.name),
        city=s.site.city,
        active_count=s.active_count,
        due_count=len(s.due),
        overdue_count=s.overdue_count,
        next_due_in=s.next_due_in,
        in_general_round=s.site.in_general_round,
        devices=[
            DueDeviceOut(
                id=d.device.id,
                serial_number=d.device.serial_number,
                location=d.device.location,
                scent=d.device.effective_scent.name if d.device.effective_scent else None,
                service_interval_rounds=d.device.service_interval_rounds,
                rounds_until_service=d.rounds_until_service,
                last_treated_at=d.device.last_treated_at,
                next_service_date=next_service_date(
                    d.device.service_interval_rounds, d.device.last_treated_at
                ),
            )
            for d in s.due
        ],
    )


def _technician(db: DbSession, technician_id: int | None) -> Employee | None:
    if technician_id is None:
        return None
    tech = db.get(Employee, technician_id)
    if tech is None or tech.role != Role.FIELD_TECHNICIAN or tech.status != EmployeeStatus.ACTIVE:
        raise bad_request("יש לבחור טכנאי פעיל.")
    return tech


def _need_out(n: svc.ScentNeed) -> NeedOut:
    return NeedOut(
        material=Ref(id=n.material.id, name=n.material.name),
        unit=n.material.unit,
        device_count=n.device_count,
        site_count=n.site_count,
        liters=n.liters,
    )


# ============================================================================ endpoints


@router.get("", response_model=RoundsOut)
def list_rounds(db: DbSession, _: OperationsManager) -> RoundsOut:
    pending = db.scalars(
        select(LoadRecommendation)
        .where(LoadRecommendation.status == RoundStatus.PENDING_REVIEW)
        .options(*_LOAD)
        .order_by(LoadRecommendation.service_date, LoadRecommendation.id)
    )
    # History: approved rounds, plus any round whose date has passed (a stale round
    # still also appears as pending, since it still needs attention)
    history = db.scalars(
        select(LoadRecommendation)
        .where(
            or_(
                LoadRecommendation.status != RoundStatus.PENDING_REVIEW,
                LoadRecommendation.service_date < today(),
            )
        )
        .options(*_LOAD)
        .order_by(LoadRecommendation.service_date.desc(), LoadRecommendation.id.desc())
        .limit(20)
    )
    return RoundsOut(pending=[_summary(r) for r in pending], history=[_summary(r) for r in history])


@router.get("/due", response_model=list[SiteDueOut])
def due_sites(db: DbSession, _: OperationsManager, include_not_due: bool = False) -> list[SiteDueOut]:
    """Active sites that have devices due in the coming round, in route order. With
    include_not_due, every active site with devices, each saying when its turn comes."""
    return [_site_due_out(s) for s in svc.sites_due(db) if s.due or include_not_due]


@router.post("/preview", response_model=PreviewOut)
def preview_round(body: PreviewIn, db: DbSession, _: OperationsManager) -> PreviewOut:
    needs = svc.calculate_scent_needs(db, body.site_ids)
    return PreviewOut(
        needs=[_need_out(n) for n in needs],
        total_liters=sum((n.liters for n in needs), Decimal(0)),
        device_count=sum(n.device_count for n in needs),
        equipment=_equipment(list(db.scalars(select(SiteCard).where(SiteCard.id.in_(body.site_ids))))),
        sites=[_site_due_out(s) for s in svc.sites_due(db, body.site_ids)],
    )


def _round_sites(db: DbSession, body: RoundIn, current: LoadRecommendation | None = None) -> list[SiteCard]:
    sites = list(db.scalars(select(SiteCard).where(SiteCard.id.in_(body.site_ids))))
    kept = {s.id for s in current.sites} if current else set()
    # A site deactivated since the round was made may stay on it, but not be added anew
    if len(sites) != len(body.site_ids) or any(
        s.status != SiteStatus.ACTIVE and s.id not in kept for s in sites
    ):
        raise bad_request("יש לבחור אתרים פעילים בלבד.")
    if body.service_date < today():
        raise bad_request("תאריך הסבב כבר עבר.")
    return sites


@router.post("", response_model=RoundDetail, status_code=status.HTTP_201_CREATED)
def create_round(body: RoundIn, db: DbSession, employee: OperationsManager) -> RoundDetail:
    sites = _round_sites(db, body)
    tech = _technician(db, body.technician_id)
    needs = svc.calculate_scent_needs(db, body.site_ids)
    r = LoadRecommendation(
        service_date=body.service_date,
        status=RoundStatus.PENDING_REVIEW,
        notes=body.notes,
        created_by_id=employee.id,
        technician_id=tech.id if tech else None,
        generated_at=utcnow(),
    )
    r.sites = sites
    r.items = [LoadItem(material_id=n.material.id, recommended_quantity=n.liters) for n in needs]
    db.add(r)
    db.commit()
    return _detail(db, _get(db, r.id))


@router.put("/{round_id}", response_model=RoundDetail)
def update_round(round_id: int, body: RoundIn, db: DbSession, _: OperationsManager) -> RoundDetail:
    """Edit a round awaiting approval: date, technician, notes and sites. The recommended
    quantities are recalculated for the new sites; quantities already edited are kept."""
    r = _get(db, round_id)
    if r.status != RoundStatus.PENDING_REVIEW:
        raise conflict("הסבב כבר אושר ולא ניתן לערוך אותו.")
    sites = _round_sites(db, body, r)
    tech = _technician(db, body.technician_id)
    r.service_date = body.service_date
    r.technician_id = tech.id if tech else None
    r.notes = body.notes
    r.sites = sites
    needs = {n.material.id: n.liters for n in svc.calculate_scent_needs(db, body.site_ids)}
    existing = {i.material_id: i for i in r.items}
    r.items = [i for i in r.items if i.material_id in needs]
    for material_id, liters in needs.items():
        if material_id in existing:
            existing[material_id].recommended_quantity = liters
        else:
            r.items.append(LoadItem(material_id=material_id, recommended_quantity=liters))
    r.generated_at = utcnow()
    db.commit()
    db.expire_all()
    return _detail(db, _get(db, round_id))


@router.delete("/{round_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_round(round_id: int, db: DbSession, _: OperationsManager) -> None:
    """Delete a round and its load recommendation. Sites an approval already put on a
    technician's work order stay there (the technician can remove them)."""
    db.delete(_get(db, round_id))
    db.commit()


@router.get("/{round_id}", response_model=RoundDetail)
def get_round(round_id: int, db: DbSession, _: OperationsManager) -> RoundDetail:
    return _detail(db, _get(db, round_id))


@router.post("/{round_id}/approve", response_model=RoundDetail)
def approve_round(round_id: int, body: ApproveIn, db: DbSession, employee: OperationsManager) -> RoundDetail:
    """Approve as recommended or with edited quantities."""
    r = _get(db, round_id)
    if r.status != RoundStatus.PENDING_REVIEW:
        raise conflict("הסבב כבר אושר.")
    by_id = {i.id: i for i in r.items}
    if {a.item_id for a in body.items} != set(by_id):
        raise bad_request("יש לשלוח כמות לכל אחד מהחומרים בסבב.")
    for a in body.items:
        item = by_id[a.item_id]
        item.actual_quantity = a.actual_quantity
        item.note = a.note
    if body.notes is not None:
        r.notes = body.notes
    r.status = RoundStatus.APPROVED
    r.approved_by_id = employee.id
    r.approved_at = utcnow()
    added = _plan_work_order(db, r)
    db.commit()
    db.expire_all()
    detail = _detail(db, _get(db, round_id))
    detail.work_order_added = added
    return detail


def _plan_work_order(db: DbSession, r: LoadRecommendation) -> int | None:
    """Puts the round's sites, in route order, after whatever the technician already has planned
    for that day. The technician can then reorder or remove stops as usual."""
    if r.technician is None or r.service_date < today():
        return None
    stops = wo.get_work_order(db, r.technician, r.service_date)
    planned = [v.site_id for v in stops if v.status == VisitStatus.PLANNED]
    taken = {v.site_id for v in stops}
    new = [s.id for s in r.sites if s.id not in taken and s.status == SiteStatus.ACTIVE]
    wo.save_work_order(db, r.technician, r.service_date, planned + new)
    return len(new)
