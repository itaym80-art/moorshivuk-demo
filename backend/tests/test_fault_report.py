import io
from datetime import date, datetime, time, timedelta

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import today
from app.enums import FaultSeverity, FaultStatus, ReporterType
from app.models import Device, Employee, Fault, FaultPart, SiteCard
from app.services.fault_report import faults_report, months_between

TZ = get_settings().tz


def _at(day: date, hour: int = 10) -> datetime:
    return datetime.combine(day, time(hour), tzinfo=TZ)


def _fault(
    db: Session,
    who: Employee,
    site: SiteCard,
    device: Device | None,
    reported: date,
    severity: FaultSeverity = FaultSeverity.MEDIUM,
    resolved: date | None = None,
    parts: list[FaultPart] | None = None,
) -> Fault:
    f = Fault(
        site_id=site.id,
        device_id=device.id if device else None,
        reported_by_id=who.id,
        reporter_type=ReporterType.FIELD_TECHNICIAN,
        reported_at=_at(reported),
        severity=severity,
        description="תקלה",
        status=FaultStatus.RESOLVED if resolved else FaultStatus.OPEN,
        resolved_at=_at(resolved, 15) if resolved else None,
        resolved_by_id=who.id if resolved else None,
    )
    f.parts = parts or []
    db.add(f)
    db.commit()
    return f


def _devices(db: Session, site: SiteCard) -> list[Device]:
    return list(db.scalars(select(Device).where(Device.site_id == site.id).order_by(Device.id)))


def test_months_between() -> None:
    assert months_between("2026-11", "2027-02") == ["2026-11", "2026-12", "2027-01", "2027-02"]
    assert months_between("2026-05", "2026-05") == ["2026-05"]


def test_fault_report_by_hand(db: Session, make_site, technician: Employee) -> None:
    bottle, transformer = FaultPart(name="בקבוק-בדיקה"), FaultPart(name="שנאי-בדיקה")
    db.add_all([bottle, transformer])
    a, b = make_site("אלפא"), make_site("בטא")
    d1 = _devices(db, a)[0]
    t = technician
    f1 = _fault(db, t, a, d1, date(2026, 9, 1), resolved=date(2026, 9, 5), parts=[bottle])  # 4 days
    f2 = _fault(
        db, t, a, d1, date(2026, 9, 20), FaultSeverity.URGENT, date(2026, 9, 20), [bottle, transformer]
    )
    f3 = _fault(db, t, a, d1, date(2026, 11, 10), FaultSeverity.LOW, parts=[transformer])  # open
    f4 = _fault(db, t, a, None, date(2026, 8, 15))  # before the period, still open: listed
    f5 = _fault(db, t, a, None, date(2026, 10, 1), FaultSeverity.URGENT, date(2026, 10, 11))  # 10 days
    _fault(db, t, b, None, date(2026, 7, 1), resolved=date(2026, 7, 3))  # before the period, handled: not
    _fault(db, t, b, None, date(2026, 12, 5))  # after the period: not

    r = faults_report(db, "2026-09", "2026-11", date(2026, 12, 10))
    # Open first (oldest first), then the handled (latest handled first)
    assert [f.id for f in r.faults] == [f4.id, f3.id, f5.id, f2.id, f1.id]
    by_id = {f.id: f for f in r.faults}
    assert (by_id[f1.id].days_open, by_id[f2.id].days_open, by_id[f5.id].days_open) == (4, 0, 10)
    assert by_id[f3.id].days_open == (today() - date(2026, 11, 10)).days  # open: to today
    # d1 had 3 faults in the period; f2 came 15 days after f1 was handled, f3 51 days after f2
    assert [(by_id[i].same_place_count, by_id[i].came_back) for i in (f1.id, f2.id, f3.id)] == [
        (3, False),
        (3, True),
        (3, False),
    ]
    # The site in general: f4 (before the period) and f5 - one in the period, and f4 is still open
    assert (by_id[f5.id].same_place_count, by_id[f5.id].came_back, by_id[f5.id].recurring) == (
        1,
        False,
        False,
    )
    assert by_id[f2.id].parts == "בקבוק-בדיקה, שנאי-בדיקה"
    assert r.reported_count == 4

    handling = {h.severity: (h.handled, h.median_days, h.avg_days) for h in r.handling}
    assert handling == {
        FaultSeverity.MEDIUM: (1, 4.0, 4.0),
        FaultSeverity.URGENT: (2, 5.0, 5.0),  # 0 and 10
        None: (3, 4.0, 4.7),  # 4, 0, 10
    }
    assert [(p.part, p.faults, p.handled, p.avg_days) for p in r.parts] == [
        ("בקבוק-בדיקה", 2, 2, 2.0),
        ("שנאי-בדיקה", 2, 1, 0.0),
        (None, 1, 1, 10.0),
    ]


def test_fault_report_api_and_excel(
    as_manager: TestClient, db: Session, make_site, technician: Employee
) -> None:
    a = make_site("אלפא")
    _fault(db, technician, a, None, today() - timedelta(days=20), FaultSeverity.URGENT)
    _fault(db, technician, a, None, today() - timedelta(days=3), resolved=today() - timedelta(days=1))
    r = as_manager.get("/api/reports/faults")
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["open_count"], body["open_urgent"], body["stale_count"]) == (1, 1, 1)
    assert (body["reported_count"], body["handled_count"], body["median_days"]) == (2, 1, 2.0)
    assert body["faults"][0]["is_open"] and body["faults"][0]["days_open"] == 20

    x = as_manager.get("/api/reports/faults/export")
    wb = load_workbook(io.BytesIO(x.content))
    assert wb.sheetnames == ["תקלות", "חלקים"] and wb["תקלות"].max_row == 3
    assert [c.value for c in wb["תקלות"][2]][8] == "פתוחה"


def test_manager_opens_a_customer_fault_and_marks_it_handled(
    as_manager: TestClient, db: Session, make_site
) -> None:
    a = make_site("אלפא")
    body = {"site_id": a.id, "severity": "medium", "description": "הלקוח התקשר: אין ריח"}
    r = as_manager.post("/api/faults/customer", json=body)
    assert r.status_code == 201, r.text
    fault = r.json()
    assert fault["reporter_type"] == "customer" and fault["status"] == "open"
    sites = as_manager.get("/api/faults/open-by-site").json()
    assert [(s["site"]["id"], s["open_faults"]) for s in sites] == [(a.id, 1)]

    future = {"resolved_on": (today() + timedelta(days=1)).isoformat()}
    assert as_manager.post(f"/api/faults/{fault['id']}/resolve", json=future).status_code == 400
    early = {"resolved_on": (today() - timedelta(days=1)).isoformat()}
    assert as_manager.post(f"/api/faults/{fault['id']}/resolve", json=early).status_code == 400
    r = as_manager.post(f"/api/faults/{fault['id']}/resolve", json={"resolution": "טופל בטלפון"})
    assert (
        r.status_code == 200 and r.json()["status"] == "resolved" and r.json()["resolution"] == "טופל בטלפון"
    )
    assert as_manager.post(f"/api/faults/{fault['id']}/resolve", json={}).status_code == 400
    assert as_manager.get("/api/faults/open-by-site").json() == []


def test_a_fault_handled_on_the_spot_is_not_left_open(
    as_technician: TestClient, db: Session, make_site
) -> None:
    a = make_site("אלפא")
    d1 = _devices(db, a)[0]
    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "faults": [
                {
                    "device_id": d1.id,
                    "severity": "urgent",
                    "description": "דליפה",
                    "handled": True,
                    "resolution": "הוחלף",
                },
                {"severity": "low", "description": "מדבקה קרועה"},
            ],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["urgent_fault"] is False  # the urgent one was handled on the spot
    faults = {f.description: f for f in db.scalars(select(Fault))}
    handled = faults["דליפה"]
    assert handled.status == FaultStatus.RESOLVED and handled.resolution == "הוחלף"
    assert handled.resolved_visit_id == handled.visit_id == r.json()["visit_id"]
    assert faults["מדבקה קרועה"].status == FaultStatus.OPEN
    # The open one reminds the technician in the work order
    order = as_technician.put("/api/work-order", json={"site_ids": [a.id]}).json()
    assert order["stops"][0]["open_faults"] == 1
    sites = as_technician.get("/api/work-order/sites").json()
    assert next(s for s in sites if s["id"] == a.id)["open_faults"] == 1


def test_fault_screens_are_for_the_manager(as_technician: TestClient, make_site) -> None:
    a = make_site("אלפא")
    assert as_technician.get("/api/reports/faults").status_code == 403
    assert as_technician.get("/api/faults/open-by-site").status_code == 403
    body = {"site_id": a.id, "severity": "low", "description": "x"}
    assert as_technician.post("/api/faults/customer", json=body).status_code == 403
    assert as_technician.post("/api/faults/1/resolve", json={}).status_code == 403
