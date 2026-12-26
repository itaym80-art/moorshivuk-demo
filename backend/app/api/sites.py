"""Site cards and the customers linked to them."""

import re
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import EmailStr, Field, field_validator, model_validator, validate_email
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.api.materials import resolve_scent
from app.deps import (
    CurrentEmployee,
    DbSession,
    FieldOrOperations,
    OperationsManager,
    bad_request,
    conflict,
    not_found,
)
from app.enums import (
    GeographicArea,
    Ladder,
    RouteGroup,
    SiteStatus,
    route_for_city,
)
from app.models import Device, SiteCard, SiteCustomer
from app.schemas.common import OptionalText, Ref, RequiredText, Schema
from app.security import is_valid_israeli_phone

router = APIRouter(prefix="/sites", tags=["sites"])

# Letters (Hebrew or English) with spaces, hyphens, apostrophes and periods between them
_PERSON_NAME = re.compile(r"^[A-Za-z֐-׿][A-Za-z֐-׿\s'\".-]*[A-Za-z֐-׿.]$")
_WAZE_URL = re.compile(r"^https://(www\.)?(waze\.com|ul\.waze\.com)/\S+$", re.IGNORECASE)


# ----------------------------------------------------------------------------- schemas


class CustomerIn(Schema):
    name: RequiredText(100)
    email: EmailStr


class CustomerOut(Schema):
    id: int
    name: str
    email: str


class SiteIn(Schema):
    name: RequiredText(100)
    address: OptionalText(300) = None  # street; may be blank for a place known by name
    city: RequiredText(80)
    route_group: RouteGroup | None = None  # None = by the city
    fixed_order_group: OptionalText(50) = None  # same name = kept in order when the route is reversed
    geographic_area: GeographicArea = GeographicArea.CENTRAL
    contact_person_name: OptionalText(50) = None
    contact_person_phone: OptionalText(20) = None
    contact_person_role: OptionalText(50) = None  # e.g. מנהל / מנהל תחזוקה / typed in
    second_contact_name: OptionalText(50) = None
    second_contact_phone: OptionalText(20) = None
    second_contact_role: OptionalText(50) = None
    contact_person_email: OptionalText(254) = None  # the site manager: told about every visit
    scent_id: int | None = None
    scent_other: OptionalText(50) = None  # "אחר": a scent typed in (added to the scents if new)
    access_instructions: OptionalText(2000) = None
    status: SiteStatus = SiteStatus.ACTIVE
    ladder_required: Ladder = Ladder.NONE
    waze_url: OptionalText(300) = None
    load_equipment: OptionalText(300) = None  # e.g. a key - shown when loading for a round
    in_general_round: bool = True  # off = someone else's site: not picked by itself for rounds
    customers: list[CustomerIn] = Field(default_factory=list, max_length=50)

    @field_validator("contact_person_name", "second_contact_name")
    @classmethod
    def check_contact_name(cls, v: str | None) -> str | None:
        if v is not None and (not _PERSON_NAME.match(v) or sum(c.isalpha() for c in v) < 2):
            raise ValueError("שם איש קשר: לפחות 2 אותיות, ללא ספרות.")
        return v

    @field_validator("contact_person_phone", "second_contact_phone")
    @classmethod
    def check_contact_phone(cls, v: str | None) -> str | None:
        if v is not None and not is_valid_israeli_phone(v):
            raise ValueError("מספר טלפון לא תקין: 9-10 ספרות, מותר מקף.")
        return v

    @field_validator("contact_person_email")
    @classmethod
    def check_contact_email(cls, v: str | None) -> str | None:
        if v is None:
            return v
        try:
            return validate_email(v)[1]
        except ValueError:
            raise ValueError("כתובת המייל של מנהל האתר אינה תקינה.") from None

    @model_validator(mode="after")
    def check_scent(self) -> "SiteIn":
        if self.scent_id is None and self.scent_other is None:
            raise ValueError("נדרש לבחור ריח.")
        return self

    @field_validator("waze_url")
    @classmethod
    def check_waze(cls, v: str | None) -> str | None:
        if v is not None and not _WAZE_URL.match(v):
            raise ValueError("קישור Waze לא תקין (לדוגמה https://waze.com/ul/...).")
        return v

    @field_validator("customers")
    @classmethod
    def check_unique_emails(cls, v: list[CustomerIn]) -> list[CustomerIn]:
        emails = [c.email.lower() for c in v]
        if len(emails) != len(set(emails)):
            raise ValueError("אותה כתובת מייל מופיעה פעמיים ברשימת הלקוחות.")
        return v


class SiteListItem(Schema):
    id: int
    name: str
    address: str | None
    city: str
    full_address: str
    route_group: RouteGroup
    status: SiteStatus
    scent: Ref
    ladder_required: Ladder
    contact_person_name: str | None
    contact_person_phone: str | None
    contact_person_role: str | None
    second_contact_name: str | None
    second_contact_phone: str | None
    second_contact_role: str | None
    contact_person_email: str | None
    load_equipment: str | None
    in_general_round: bool
    active_device_count: int
    # Ladders the site's active devices need that differ from the site's own (devices can differ)
    other_device_ladders: list[Ladder]


class SiteDetail(Schema):
    id: int
    name: str
    address: str | None
    city: str
    full_address: str
    route_group: RouteGroup
    fixed_order_group: str | None
    geographic_area: GeographicArea
    contact_person_name: str | None
    contact_person_phone: str | None
    contact_person_role: str | None
    second_contact_name: str | None
    second_contact_phone: str | None
    second_contact_role: str | None
    contact_person_email: str | None
    scent: Ref
    access_instructions: str | None
    status: SiteStatus
    ladder_required: Ladder
    waze_url: str | None
    load_equipment: str | None
    in_general_round: bool
    customers: list[CustomerOut]
    active_device_count: int
    created_at: datetime
    updated_at: datetime


class SiteOrderIn(Schema):
    # The sites in their new route order (all of them, or a part - e.g. only the active ones)
    site_ids: list[int] = Field(min_length=1, max_length=2000)

    @field_validator("site_ids")
    @classmethod
    def unique(cls, v: list[int]) -> list[int]:
        if len(v) != len(set(v)):
            raise ValueError("אתר מופיע פעמיים ברשימה.")
        return v


class SiteOption(Schema):
    id: int
    name: str
    address: str  # street and city, one line
    active_device_count: int


# ----------------------------------------------------------------------------- helpers

GEOGRAPHIC = (SiteCard.route_order, SiteCard.id)


def _active_device_counts(db: DbSession) -> dict[int, int]:
    rows = db.execute(
        select(Device.site_id, func.count())
        .where(Device.is_active, Device.site_id.is_not(None))
        .group_by(Device.site_id)
    )
    return {site_id: count for site_id, count in rows}


def _device_ladders(db: DbSession) -> dict[int, set[Ladder]]:
    rows = db.execute(
        select(Device.site_id, Device.ladder_required)
        .where(Device.is_active, Device.site_id.is_not(None))
        .distinct()
    )
    ladders: dict[int, set[Ladder]] = {}
    for site_id, ladder in rows:
        ladders.setdefault(site_id, set()).add(ladder)
    return ladders


def _get_site(db: DbSession, site_id: int) -> SiteCard:
    site = db.get(SiteCard, site_id, options=[selectinload(SiteCard.customers), selectinload(SiteCard.scent)])
    if site is None:
        raise not_found("האתר")
    return site


def _detail(db: DbSession, site: SiteCard) -> SiteDetail:
    active = db.scalar(
        select(func.count()).select_from(Device).where(Device.site_id == site.id, Device.is_active)
    )
    return SiteDetail(
        id=site.id,
        name=site.name,
        address=site.address,
        city=site.city,
        full_address=site.full_address,
        route_group=site.route_group,
        fixed_order_group=site.fixed_order_group,
        geographic_area=site.geographic_area,
        contact_person_name=site.contact_person_name,
        contact_person_phone=site.contact_person_phone,
        contact_person_role=site.contact_person_role,
        second_contact_name=site.second_contact_name,
        second_contact_phone=site.second_contact_phone,
        second_contact_role=site.second_contact_role,
        contact_person_email=site.contact_person_email,
        scent=Ref(id=site.scent.id, name=site.scent.name),
        access_instructions=site.access_instructions,
        status=site.status,
        ladder_required=site.ladder_required,
        waze_url=site.waze_url,
        load_equipment=site.load_equipment,
        in_general_round=site.in_general_round,
        customers=[CustomerOut.model_validate(c) for c in site.customers],
        active_device_count=active or 0,
        created_at=site.created_at,
        updated_at=site.updated_at,
    )


def _check_name_unique(db: DbSession, name: str, exclude_id: int | None = None) -> None:
    query = select(SiteCard.id).where(func.lower(SiteCard.name) == name.lower())
    if exclude_id is not None:
        query = query.where(SiteCard.id != exclude_id)
    if db.scalar(query) is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            {
                "code": "duplicate_name",
                "message": "כבר קיים אתר בשם הזה.",
                "fields": {"name": "כבר קיים אתר בשם הזה."},
            },
        )


def _apply(db: DbSession, site: SiteCard, body: SiteIn) -> None:
    for key, value in body.model_dump(exclude={"customers", "scent_id", "scent_other"}).items():
        setattr(site, key, value)
    site.scent_id = resolve_scent(db, body.scent_id, body.scent_other)
    if body.route_group is None:
        site.route_group = route_for_city(body.city)
    # The customer list is replaced as a whole: removed ones deleted, new ones added
    existing = {c.email.lower(): c for c in site.customers}
    wanted = {c.email.lower(): c for c in body.customers}
    for email, customer in existing.items():
        if email not in wanted:
            site.customers.remove(customer)
    for email, c in wanted.items():
        if email in existing:
            existing[email].name = c.name
            existing[email].email = c.email
        else:
            site.customers.append(SiteCustomer(name=c.name, email=c.email))


# ----------------------------------------------------------------------------- endpoints


@router.get("", response_model=list[SiteListItem])
def list_sites(
    db: DbSession,
    _: OperationsManager,
    q: str | None = Query(default=None, max_length=100),
    city: str | None = Query(default=None, max_length=80),
    site_status: Literal["active", "inactive", "all"] = Query(default="active", alias="status"),
) -> list[SiteListItem]:
    # Sites are listed in the company's geographic route order (route_order)
    query = select(SiteCard).options(selectinload(SiteCard.scent)).order_by(*GEOGRAPHIC)
    if site_status != "all":
        query = query.where(SiteCard.status == SiteStatus(site_status))
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            func.lower(SiteCard.name).like(pattern)
            | func.lower(SiteCard.address).like(pattern)
            | func.lower(SiteCard.city).like(pattern)
        )
    if city and city.strip():
        query = query.where(SiteCard.city == city.strip())
    devices = _active_device_counts(db)
    ladders = _device_ladders(db)
    order = list(Ladder)
    return [
        SiteListItem(
            id=s.id,
            name=s.name,
            address=s.address,
            city=s.city,
            full_address=s.full_address,
            route_group=s.route_group,
            status=s.status,
            scent=Ref(id=s.scent.id, name=s.scent.name),
            ladder_required=s.ladder_required,
            contact_person_name=s.contact_person_name,
            contact_person_phone=s.contact_person_phone,
            contact_person_role=s.contact_person_role,
            second_contact_name=s.second_contact_name,
            second_contact_phone=s.second_contact_phone,
            second_contact_role=s.second_contact_role,
            contact_person_email=s.contact_person_email,
            load_equipment=s.load_equipment,
            in_general_round=s.in_general_round,
            active_device_count=devices.get(s.id, 0),
            other_device_ladders=sorted(ladders.get(s.id, set()) - {s.ladder_required}, key=order.index),
        )
        for s in db.scalars(query)
    ]


@router.get("/options", response_model=list[SiteOption])
def site_options(db: DbSession, _: CurrentEmployee) -> list[SiteOption]:
    """Active sites, for pickers (work order, visit report, fault report, rounds)."""
    devices = _active_device_counts(db)
    sites = db.scalars(select(SiteCard).where(SiteCard.status == SiteStatus.ACTIVE).order_by(*GEOGRAPHIC))
    return [
        SiteOption(id=s.id, name=s.name, address=s.full_address, active_device_count=devices.get(s.id, 0))
        for s in sites
    ]


@router.get("/cities", response_model=list[str])
def site_cities(db: DbSession, _: OperationsManager) -> list[str]:
    """The cities that have sites, in the geographic route order (for the city filter)."""
    rows = db.execute(select(SiteCard.city).group_by(SiteCard.city).order_by(func.min(SiteCard.route_order)))
    return [city for (city,) in rows]


@router.put("/order", status_code=status.HTTP_204_NO_CONTENT)
def reorder_sites(body: SiteOrderIn, db: DbSession, _: OperationsManager) -> None:
    """Saves a new route order for the given sites. They take over the positions they already
    held between them, so sites not in the list (e.g. inactive ones) keep their place."""
    sites = {s.id: s for s in db.scalars(select(SiteCard).where(SiteCard.id.in_(body.site_ids)))}
    if len(sites) != len(body.site_ids):
        raise bad_request("אחד האתרים לא נמצא. יש לרענן את הדף.")
    positions = sorted(s.route_order for s in sites.values())
    for site_id, position in zip(body.site_ids, positions, strict=True):
        sites[site_id].route_order = position
    db.commit()


class RouteIn(Schema):
    # The route's sites, in the order they are done (may be empty)
    site_ids: list[int] = Field(max_length=2000)

    @field_validator("site_ids")
    @classmethod
    def unique(cls, v: list[int]) -> list[int]:
        if len(v) != len(set(v)):
            raise ValueError("אתר מופיע פעמיים במסלול.")
        return v


@router.put("/routes/{group}", status_code=status.HTTP_204_NO_CONTENT)
def save_route(group: RouteGroup, body: RouteIn, db: DbSession, _: FieldOrOperations) -> None:
    """Saves one of the fixed routes as the technician (or manager) arranged it: these sites, in this order.

    A site added from elsewhere (another route, or none) moves to this route; a site taken off
    leaves the fixed routes (in_general_round off) - it can still be added to a day by hand.
    The sites take over the order positions they held between them, so other routes keep theirs."""
    listed = {s.id: s for s in db.scalars(select(SiteCard).where(SiteCard.id.in_(body.site_ids)))}
    if len(listed) != len(body.site_ids):
        raise bad_request("אחד האתרים לא נמצא. יש לרענן את הדף.")
    members = db.scalars(
        select(SiteCard).where(SiteCard.route_group == group, SiteCard.in_general_round.is_(True))
    )
    for site in members:
        if site.id not in listed:
            site.in_general_round = False
    positions = sorted(s.route_order for s in listed.values())
    for site_id, position in zip(body.site_ids, positions, strict=True):
        site = listed[site_id]
        site.route_order = position
        site.route_group = group
        site.in_general_round = True
    db.commit()


@router.get("/{site_id}", response_model=SiteDetail)
def get_site(site_id: int, db: DbSession, _: FieldOrOperations) -> SiteDetail:
    return _detail(db, _get_site(db, site_id))


@router.post("", response_model=SiteDetail, status_code=status.HTTP_201_CREATED)
def create_site(
    body: SiteIn, db: DbSession, _: OperationsManager, confirm_duplicate_address: bool = False
) -> SiteDetail:
    _check_name_unique(db, body.name)
    if not confirm_duplicate_address:
        duplicate = (
            db.scalar(
                select(SiteCard).where(
                    func.lower(func.trim(SiteCard.address)) == body.address.lower(),
                    func.lower(func.trim(SiteCard.city)) == body.city.lower(),
                    SiteCard.status == SiteStatus.ACTIVE,
                )
            )
            if body.address
            else None
        )
        if duplicate is not None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                {
                    "code": "duplicate_address",
                    "message": f'כבר קיים אתר פעיל בכתובת זו ("{duplicate.name}").',
                    "existing_site_id": duplicate.id,
                },
            )
    site = SiteCard()
    _apply(db, site, body)
    db.add(site)
    db.commit()
    return _detail(db, _get_site(db, site.id))


@router.put("/{site_id}", response_model=SiteDetail)
def update_site(site_id: int, body: SiteIn, db: DbSession, _: OperationsManager) -> SiteDetail:
    site = _get_site(db, site_id)
    _check_name_unique(db, body.name, exclude_id=site_id)
    _apply(db, site, body)
    db.commit()
    db.refresh(site)
    return _detail(db, _get_site(db, site_id))


@router.post("/{site_id}/deactivate", response_model=SiteDetail)
def deactivate_site(site_id: int, db: DbSession, _: OperationsManager, force: bool = False) -> SiteDetail:
    """Deactivation retires the site and keeps its whole history - nothing is deleted."""
    site = _get_site(db, site_id)
    if site.status != SiteStatus.ACTIVE:
        raise conflict("האתר כבר אינו פעיל.")
    active_devices = list(
        db.scalars(select(Device).where(Device.site_id == site_id, Device.is_active).order_by(Device.id))
    )
    if active_devices and not force:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            {
                "code": "active_devices",
                "message": "המכשירים הפעילים הבאים עדיין משויכים לאתר זה.",
                "devices": [d.serial_number for d in active_devices],
            },
        )
    site.status = SiteStatus.INACTIVE
    db.commit()
    return _detail(db, site)


@router.post("/{site_id}/activate", response_model=SiteDetail)
def activate_site(site_id: int, db: DbSession, _: OperationsManager) -> SiteDetail:
    site = _get_site(db, site_id)
    site.status = SiteStatus.ACTIVE
    db.commit()
    return _detail(db, site)
