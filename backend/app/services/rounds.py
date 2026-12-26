"""Rounds (load recommendations): one service date, the sites it visits, and how much of each
scent to load - 1 liter for every device that is due at those sites (by the device's own scent,
or else its site's).

A device is *due* in the coming round when its treatment frequency says so (a round is 4 weeks):
its date falls by the end of the coming week, it is late, or it was never treated
(see services.service_schedule)."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.deps import today
from app.enums import SiteStatus
from app.models import Device, RawMaterial, SiteCard
from app.services.service_schedule import device_rounds

LITERS_PER_DEVICE = Decimal(1)


@dataclass
class DueDevice:
    device: Device
    rounds_until_service: int | None  # 1 = due next visit, <= 0 = overdue, None = never treated

    @property
    def overdue(self) -> bool:
        return self.rounds_until_service is not None and self.rounds_until_service <= 0


@dataclass
class SiteDue:
    site: SiteCard
    active_count: int
    due: list[DueDevice]
    # When nothing is due yet: in how many rounds the soonest device comes up (None = something is due)
    next_due_in: int | None = None

    @property
    def overdue_count(self) -> int:
        return sum(d.overdue for d in self.due)


@dataclass
class ScentNeed:
    material: RawMaterial
    device_count: int = 0
    liters: Decimal = Decimal(0)
    site_ids: set[int] = field(default_factory=set)

    @property
    def site_count(self) -> int:
        return len(self.site_ids)


def is_due(rounds: int | None) -> bool:
    return rounds is None or rounds <= 1


def sites_due(db: Session, site_ids: Iterable[int] | None = None, day: date | None = None) -> list[SiteDue]:
    """Active sites (all, or the given ones) with their devices due as of `day` (today by default) -
    their date falls by the end of the coming week, or they are late - in route order."""
    query = (
        select(Device)
        .join(Device.site)
        .where(Device.is_active, SiteCard.status == SiteStatus.ACTIVE)
        .options(selectinload(Device.scent), selectinload(Device.site).selectinload(SiteCard.scent))
        .order_by(SiteCard.route_order, SiteCard.id, Device.id)
    )
    if site_ids is not None:
        query = query.where(Device.site_id.in_(list(site_ids)))
    devices = list(db.scalars(query))
    rounds_by_device = device_rounds(devices, day or today())
    by_site: dict[int, SiteDue] = {}
    for d in devices:
        assert d.site is not None
        entry = by_site.setdefault(d.site.id, SiteDue(site=d.site, active_count=0, due=[]))
        entry.active_count += 1
        rounds = rounds_by_device[d.id]
        if is_due(rounds):
            entry.due.append(DueDevice(device=d, rounds_until_service=rounds))
        elif rounds is not None:
            entry.next_due_in = rounds if entry.next_due_in is None else min(entry.next_due_in, rounds)
    for entry in by_site.values():
        if entry.due:
            entry.next_due_in = None
    return list(by_site.values())


def calculate_scent_needs(db: Session, site_ids: list[int]) -> list[ScentNeed]:
    """What to load for the given sites: their due devices, grouped by scent."""
    if not site_ids:
        return []
    needs: dict[int, ScentNeed] = {}
    for site in sites_due(db, site_ids):
        for due in site.due:
            scent = due.device.effective_scent
            if scent is None:
                continue
            need = needs.setdefault(scent.id, ScentNeed(material=scent))
            need.device_count += 1
            need.liters += LITERS_PER_DEVICE
            need.site_ids.add(site.site.id)
    return sorted(needs.values(), key=lambda n: (-n.liters, n.material.name))
