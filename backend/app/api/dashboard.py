"""Home-screen numbers for the operations manager. (The technician's home is the day's work order.)"""

from typing import Annotated

from fastapi import APIRouter, status
from pydantic import Field, StringConstraints
from sqlalchemy import func, select

from app.deps import DbSession, OperationsManager
from app.enums import OPEN_FAULT_STATUSES, RoundStatus, SiteStatus
from app.models import Device, Fault, LoadRecommendation, SiteCard
from app.schemas.common import Schema

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


class OperationsDashboard(Schema):
    pending_rounds: int
    active_sites: int
    active_devices: int
    sites_with_open_faults: int
    open_faults: int


SquareId = Annotated[str, StringConstraints(min_length=1, max_length=30)]


class HomeLayout(Schema):
    """The order of the home squares, by id; None = the default order."""

    figures: list[SquareId] | None = Field(default=None, max_length=30)
    tiles: list[SquareId] | None = Field(default=None, max_length=30)


class SavedHomeLayout(Schema):
    layout: HomeLayout | None  # None = never arranged


@router.get("/operations/layout", response_model=SavedHomeLayout)
def home_layout(manager: OperationsManager) -> SavedHomeLayout:
    return SavedHomeLayout(layout=manager.home_layout)


@router.put("/operations/layout", status_code=status.HTTP_204_NO_CONTENT)
def save_home_layout(body: HomeLayout, db: DbSession, manager: OperationsManager) -> None:
    manager.home_layout = body.model_dump()
    db.commit()


def _count(db: DbSession, query) -> int:  # type: ignore[no-untyped-def]
    return db.scalar(select(func.count()).select_from(query.subquery())) or 0


@router.get("/operations", response_model=OperationsDashboard)
def operations(db: DbSession, _: OperationsManager) -> OperationsDashboard:
    open_fault = Fault.status.in_(OPEN_FAULT_STATUSES)
    faulty_sites = select(Fault.site_id).where(open_fault)
    return OperationsDashboard(
        pending_rounds=_count(
            db, select(LoadRecommendation.id).where(LoadRecommendation.status == RoundStatus.PENDING_REVIEW)
        ),
        active_sites=_count(db, select(SiteCard.id).where(SiteCard.status == SiteStatus.ACTIVE)),
        active_devices=_count(db, select(Device.id).where(Device.is_active)),
        sites_with_open_faults=_count(db, faulty_sites.distinct()),
        open_faults=_count(db, select(Fault.id).where(open_fault)),
    )
