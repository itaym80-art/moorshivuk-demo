import io
from datetime import UTC, date, datetime, time, timedelta

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import today
from app.enums import VisitStatus
from app.models import Device, DeviceTreatmentRecord, Employee, ServiceVisit
from app.services.untreated import untreated_report


def _treat(db: Session, technician: Employee, device: Device, day: date) -> None:
    when = datetime.combine(day, time(10), tzinfo=UTC)
    visit = ServiceVisit(
        site_id=device.site_id,
        employee_id=technician.id,
        work_date=day,
        completed_at=when,
        status=VisitStatus.COMPLETED,
    )
    db.add(visit)
    db.flush()
    db.add(DeviceTreatmentRecord(visit_id=visit.id, device_id=device.id, treated_at=when))
    if device.last_treated_at is None or device.last_treated_at < when:
        device.last_treated_at = when
    db.commit()


def _devices(db: Session, site_id: int) -> list[Device]:
    return list(db.scalars(select(Device).where(Device.site_id == site_id).order_by(Device.id)))


def test_untreated_in_a_month_are_the_devices_due_by_its_end_and_not_treated(
    db: Session, make_site, technician: Employee
) -> None:
    site = make_site("אלפא", devices=5)
    late, treated_again, every_2nd, never, recent = _devices(db, site.id)
    every_2nd.service_interval_rounds = 2
    db.commit()
    _treat(db, technician, late, date(2026, 10, 1))  # due 29.10 - not treated since
    _treat(db, technician, treated_again, date(2026, 10, 20))  # due 17.11 ...
    _treat(db, technician, treated_again, date(2026, 11, 20))  # ... and treated
    _treat(db, technician, every_2nd, date(2026, 10, 20))  # every 2nd round: due 15.12
    _treat(db, technician, recent, date(2026, 11, 5))  # due 3.12

    november = untreated_report(db, "2026-11", date(2026, 12, 10))
    assert november.cutoff == date(2026, 11, 30)
    assert [(r.device.id, r.due_date, r.days_late) for r in november.overdue] == [
        (late.id, date(2026, 10, 29), 32)
    ]
    assert [r.device.id for r in november.never_treated] == [never.id]

    # A past month looks at the treatments back then
    october = untreated_report(db, "2026-10", date(2026, 12, 10))
    assert [(r.device.id, r.days_late) for r in october.overdue] == [(late.id, 2)]
    # recent was first treated in November: back in October it had never been treated
    assert {r.device.id for r in october.never_treated} == {never.id, recent.id}

    # The month in progress: as of today - treated_again's date (17.11) has not come yet on the 15th
    mid = untreated_report(db, "2026-11", date(2026, 11, 15))
    assert mid.cutoff == date(2026, 11, 15)
    assert [r.device.id for r in mid.overdue] == [late.id]


def test_untreated_report_api_and_excel(
    as_manager: TestClient, db: Session, make_site, technician: Employee
) -> None:
    a = make_site("אלפא", devices=2)
    b = make_site("בטא", devices=1)
    late, fresh = _devices(db, a.id)
    _treat(db, technician, late, today() - timedelta(days=40))
    _treat(db, technician, fresh, today())

    r = as_manager.get("/api/reports/untreated")
    assert r.status_code == 200, r.text
    report = r.json()
    assert report["month"] == today().strftime("%Y-%m") and report["cutoff"] == today().isoformat()
    assert report["overdue_count"] == 1
    assert report["overdue"][0]["site"]["id"] == a.id
    assert report["overdue"][0]["devices"][0] | {"days_late": None} == {
        "id": late.id,
        "serial_number": late.serial_number,
        "location": None,
        "scent": "לבנדר",
        "ladder_required": "none",
        "service_interval_rounds": 1,
        "last_treated_at": (today() - timedelta(days=40)).isoformat(),
        "due_date": (today() - timedelta(days=12)).isoformat(),
        "days_late": None,
    }
    assert [s["site"]["id"] for s in report["never_treated"]] == [b.id]

    x = as_manager.get("/api/reports/untreated/export")
    assert x.status_code == 200
    wb = load_workbook(io.BytesIO(x.content))
    assert wb.sheetnames == ["לא טופלו", "טרם טופלו מעולם"]
    assert wb["לא טופלו"].sheet_view.rightToLeft
    assert [c.value for c in wb["לא טופלו"][2]][:3] == ["אלפא", "תל אביב", late.serial_number]
    assert wb["לא טופלו"].max_row == 2 and wb["טרם טופלו מעולם"].max_row == 2

    future = today().replace(day=1) + timedelta(days=32)
    assert (
        as_manager.get("/api/reports/untreated", params={"month": future.strftime("%Y-%m")}).status_code
        == 400
    )
    assert as_manager.get("/api/reports/untreated", params={"month": "2026-13"}).status_code == 422


def test_untreated_report_is_for_the_manager(as_technician: TestClient) -> None:
    assert as_technician.get("/api/reports/untreated").status_code == 403
