"""A technician's work order: the day's stops in order. Each stop is a PLANNED
ServiceVisit with a route_order; documenting it completes that same visit."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.enums import SiteStatus, VisitStatus
from app.models import Employee, ServiceVisit, SiteCard


class WorkOrderError(ValueError):
    pass


def get_work_order(db: Session, employee: Employee, day: date) -> list[ServiceVisit]:
    """Every stop on the day's work order - documented and still planned - in route order."""
    return list(
        db.scalars(
            select(ServiceVisit)
            .where(
                ServiceVisit.employee_id == employee.id,
                ServiceVisit.work_date == day,
                ServiceVisit.route_order.is_not(None),
                ServiceVisit.status.in_((VisitStatus.PLANNED, VisitStatus.COMPLETED)),
            )
            .options(selectinload(ServiceVisit.site).selectinload(SiteCard.scent))
            .order_by(ServiceVisit.route_order, ServiceVisit.id)
        )
    )


def next_planned(stops: list[ServiceVisit]) -> ServiceVisit | None:
    return next((v for v in stops if v.status == VisitStatus.PLANNED), None)


def save_work_order(db: Session, employee: Employee, day: date, site_ids: list[int]) -> list[ServiceVisit]:
    """Replaces the stops still to come with `site_ids`, in that order.

    Documented stops stay first, in their order, and cannot be moved or removed.
    A site already planned keeps its visit row; stops taken off are deleted (they
    were never documented)."""
    if len(site_ids) != len(set(site_ids)):
        raise WorkOrderError("אתר מופיע פעמיים בסדר העבודה.")

    stops = get_work_order(db, employee, day)
    completed = [v for v in stops if v.status == VisitStatus.COMPLETED]
    planned_by_site = {v.site_id: v for v in stops if v.status == VisitStatus.PLANNED}
    completed_sites = {v.site_id for v in completed}

    if completed_sites & set(site_ids):
        raise WorkOrderError("לא ניתן להוסיף אתר שכבר תועד היום.")

    sites = (
        {s.id: s for s in db.scalars(select(SiteCard).where(SiteCard.id.in_(site_ids)))} if site_ids else {}
    )
    for site_id in site_ids:
        site = sites.get(site_id)
        if site is None:
            raise WorkOrderError("אחד האתרים שנבחרו לא נמצא.")
        if site.status != SiteStatus.ACTIVE and site_id not in planned_by_site:
            raise WorkOrderError(f'האתר "{site.name}" אינו פעיל.')

    for site_id, visit in planned_by_site.items():
        if site_id not in site_ids:
            db.delete(visit)

    order = 1
    for visit in completed:
        visit.route_order = order
        order += 1
    for site_id in site_ids:
        visit = planned_by_site.get(site_id)
        if visit is None:
            visit = ServiceVisit(
                site_id=site_id, employee_id=employee.id, work_date=day, status=VisitStatus.PLANNED
            )
            db.add(visit)
        visit.route_order = order
        order += 1
    db.flush()
    return get_work_order(db, employee, day)


def postpone(db: Session, employee: Employee, day: date, visit_id: int) -> None:
    """Moves a planned stop to the end of the order."""
    stops = get_work_order(db, employee, day)
    visit = next((v for v in stops if v.id == visit_id), None)
    if visit is None or visit.status != VisitStatus.PLANNED:
        raise WorkOrderError("העצירה לא נמצאה בסדר העבודה של היום.")
    if sum(v.status == VisitStatus.PLANNED for v in stops) < 2:
        raise WorkOrderError("אין עצירות נוספות לדחות אחריהן.")
    visit.route_order = max(v.route_order or 0 for v in stops) + 1
    db.flush()
