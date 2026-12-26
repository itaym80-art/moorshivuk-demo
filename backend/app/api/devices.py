"""Devices installed at sites. "Delete" is deactivation - history is kept."""

import re
from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.api.materials import resolve_scent
from app.deps import DbSession, OperationsManager, bad_request, conflict, not_found, today
from app.enums import DeviceType, Ladder
from app.models import Device, SiteCard
from app.schemas.common import OptionalText, Ref, RequiredText, Schema
from app.services.service_schedule import next_service_date, rounds_until_service

router = APIRouter(prefix="/devices", tags=["devices"])


class DeviceIn(Schema):
    serial_number: RequiredText(50)
    site_id: int | None = None
    location: OptionalText(200) = None
    scent_id: int | None = None  # None = the site's scent
    scent_other: OptionalText(50) = None  # "אחר": a scent typed in (added to the scents if new)
    ladder_required: Ladder = Ladder.NONE
    installation_date: date | None = None
    service_interval_rounds: Literal[1, 2, 3] = 1  # every round / every 2nd / every 3rd


class NextSerialOut(Schema):
    serial_number: str


def next_serial_number(db: DbSession, site_id: int) -> str:
    """The site's next device number: "MS-<site id>-<n>", n = highest used for the site + 1.

    Counts every device carrying the site's prefix (also ones moved elsewhere or
    deactivated) so a generated number never collides with an existing one."""
    prefix = f"MS-{site_id}-"
    pattern = re.compile(rf"^{re.escape(prefix)}(\d+)$", re.IGNORECASE)
    serials = db.scalars(select(Device.serial_number).where(Device.serial_number.ilike(f"{prefix}%")))
    used = [int(m.group(1)) for s in serials if (m := pattern.match(s))]
    return f"{prefix}{max(used, default=0) + 1}"


class DeviceOut(Schema):
    id: int
    serial_number: str
    device_type: DeviceType
    site: Ref | None
    location: str | None
    scent: Ref | None
    effective_scent: str | None
    effective_scent_id: int | None  # the scent the device actually uses (its own, else its site's)
    ladder_required: Ladder
    installation_date: date
    last_treated_at: datetime | None
    is_active: bool
    service_interval_rounds: int
    # Rounds (4 weeks each) until the device is due: 1 = now, <= 0 = overdue, None = never treated
    rounds_until_service: int | None
    next_service_date: date | None


def device_out(d: Device) -> DeviceOut:
    effective = d.effective_scent
    return DeviceOut(
        id=d.id,
        serial_number=d.serial_number,
        device_type=d.device_type,
        site=Ref(id=d.site.id, name=d.site.name) if d.site else None,
        location=d.location,
        scent=Ref(id=d.scent.id, name=d.scent.name) if d.scent else None,
        effective_scent=effective.name if effective else None,
        effective_scent_id=effective.id if effective else None,
        ladder_required=d.ladder_required,
        installation_date=d.installation_date,
        last_treated_at=d.last_treated_at,
        is_active=d.is_active,
        service_interval_rounds=d.service_interval_rounds,
        rounds_until_service=rounds_until_service(d.service_interval_rounds, d.last_treated_at, today()),
        next_service_date=next_service_date(d.service_interval_rounds, d.last_treated_at),
    )


_LOAD = (selectinload(Device.site).selectinload(SiteCard.scent), selectinload(Device.scent))


def _out(db: DbSession, device: Device) -> DeviceOut:
    return device_out(device)


def _get(db: DbSession, device_id: int) -> Device:
    device = db.get(Device, device_id, options=list(_LOAD))
    if device is None:
        raise not_found("המכשיר")
    return device


def _validate(db: DbSession, body: DeviceIn, device_id: int | None = None) -> None:
    query = select(Device.id).where(func.lower(Device.serial_number) == body.serial_number.lower())
    if device_id is not None:
        query = query.where(Device.id != device_id)
    if db.scalar(query) is not None:
        raise conflict(f"כבר קיים מכשיר עם המספר הסידורי {body.serial_number}.")
    if body.site_id is not None and db.get(SiteCard, body.site_id) is None:
        raise bad_request("האתר שנבחר לא נמצא.")


@router.get("", response_model=list[DeviceOut])
def list_devices(
    db: DbSession,
    _: OperationsManager,
    site_id: int | None = None,
    device_status: Literal["active", "inactive", "all"] = Query(default="active", alias="status"),
) -> list[DeviceOut]:
    query = (
        select(Device)
        .options(*_LOAD)
        .outerjoin(Device.site)
        .order_by(SiteCard.route_order, SiteCard.id, Device.id)
    )
    if site_id is not None:
        query = query.where(Device.site_id == site_id)
    if device_status != "all":
        query = query.where(Device.is_active == (device_status == "active"))
    devices = list(db.scalars(query))
    return [device_out(d) for d in devices]


@router.get("/next-serial", response_model=NextSerialOut)
def get_next_serial(site_id: int, db: DbSession, _: OperationsManager) -> NextSerialOut:
    if db.get(SiteCard, site_id) is None:
        raise not_found("האתר")
    return NextSerialOut(serial_number=next_serial_number(db, site_id))


@router.post("", response_model=DeviceOut, status_code=status.HTTP_201_CREATED)
def create_device(body: DeviceIn, db: DbSession, _: OperationsManager) -> DeviceOut:
    _validate(db, body)
    data = body.model_dump(exclude={"scent_other"})
    data["scent_id"] = resolve_scent(db, body.scent_id, body.scent_other)
    data["installation_date"] = data["installation_date"] or today()
    device = Device(**data)
    db.add(device)
    db.commit()
    return _out(db, _get(db, device.id))


@router.put("/{device_id}", response_model=DeviceOut)
def update_device(device_id: int, body: DeviceIn, db: DbSession, _: OperationsManager) -> DeviceOut:
    device = _get(db, device_id)
    _validate(db, body, device_id)
    data = body.model_dump(exclude={"scent_other"})
    data["scent_id"] = resolve_scent(db, body.scent_id, body.scent_other)
    data["installation_date"] = data["installation_date"] or device.installation_date
    for key, value in data.items():
        setattr(device, key, value)
    db.commit()
    db.expire_all()
    return _out(db, _get(db, device_id))


@router.post("/{device_id}/deactivate", response_model=DeviceOut)
def deactivate_device(device_id: int, db: DbSession, _: OperationsManager) -> DeviceOut:
    device = _get(db, device_id)
    device.is_active = False
    db.commit()
    return _out(db, device)


@router.post("/{device_id}/activate", response_model=DeviceOut)
def activate_device(device_id: int, db: DbSession, _: OperationsManager) -> DeviceOut:
    device = _get(db, device_id)
    device.is_active = True
    db.commit()
    return _out(db, device)
