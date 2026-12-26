import io
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import today
from app.enums import Role
from app.models import Device, Fault, ServiceVisit, SiteCustomer


def _devices(db: Session, site_id: int) -> list[Device]:
    return list(db.scalars(select(Device).where(Device.site_id == site_id).order_by(Device.serial_number)))


def test_work_order_save_reorder_and_remove(as_technician: TestClient, make_site) -> None:
    a, b, c = make_site("אלפא"), make_site("בטא"), make_site("גמא")
    r = as_technician.put("/api/work-order", json={"site_ids": [a.id, b.id, c.id]})
    assert r.status_code == 200
    body = r.json()
    assert [s["site"]["name"] for s in body["stops"]] == ["אלפא", "בטא", "גמא"]
    assert body["next"]["site"]["name"] == "אלפא"
    assert len(body["next"]["devices"]) == 2
    first_visit = body["stops"][0]["visit_id"]

    r = as_technician.put("/api/work-order", json={"site_ids": [c.id, a.id]})
    stops = r.json()["stops"]
    assert [s["site"]["name"] for s in stops] == ["גמא", "אלפא"]
    # The planned visit for a site is kept, not recreated
    assert stops[1]["visit_id"] == first_visit


def test_work_order_rejects_duplicates(as_technician: TestClient, make_site) -> None:
    a = make_site("אלפא")
    assert as_technician.put("/api/work-order", json={"site_ids": [a.id, a.id]}).status_code == 400


def test_postpone_moves_stop_to_the_end(as_technician: TestClient, make_site) -> None:
    a, b = make_site("אלפא"), make_site("בטא")
    stops = as_technician.put("/api/work-order", json={"site_ids": [a.id, b.id]}).json()["stops"]
    r = as_technician.post(f"/api/work-order/{stops[0]['visit_id']}/postpone")
    assert r.json()["next"]["site"]["name"] == "בטא"


def test_document_planned_stop_completes_it_and_advances(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a, b = make_site("אלפא"), make_site("בטא")
    db.add(SiteCustomer(site_id=a.id, name="לקוח", email="c@example.com"))
    db.commit()
    order = as_technician.put("/api/work-order", json={"site_ids": [a.id, b.id]}).json()
    stop = order["next"]
    devices = stop["devices"]

    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "planned_visit_id": stop["visit_id"],
            "notes": "הכל תקין",
            "treatments": [{"device_id": devices[0]["id"], "notes": "מולא"}],
            "faults": [{"device_id": devices[1]["id"], "severity": "urgent", "description": "דולף"}],
        },
    )
    assert r.status_code == 201, r.text
    result = r.json()
    assert result["treated_count"] == 1 and result["fault_count"] == 1 and result["urgent_fault"]
    assert result["next_site"] == "בטא"
    # SMTP is not configured in tests: reported, not an error
    assert result["email"] == {"customers": 1, "configured": False, "sent": [], "failures": []}

    visit = db.get(ServiceVisit, stop["visit_id"])
    assert visit is not None and visit.status == "completed" and visit.completed_at is not None
    db.expire_all()
    assert _devices(db, a.id)[0].last_treated_at is not None
    fault = db.scalar(select(Fault))
    assert fault is not None and fault.visit_id == visit.id and fault.device_id == devices[1]["id"]

    order = as_technician.get("/api/work-order").json()
    assert order["documented"] == 1 and order["next"]["site"]["name"] == "בטא"
    # A documented stop can't be re-added
    assert as_technician.put("/api/work-order", json={"site_ids": [a.id]}).status_code == 400


def test_visit_needs_a_treatment_or_a_fault(as_technician: TestClient, make_site) -> None:
    a = make_site("אלפא")
    r = as_technician.post("/api/visits", json={"site_id": a.id})
    assert r.status_code == 400


def test_visit_rejects_devices_of_another_site(as_technician: TestClient, make_site, db: Session) -> None:
    a, b = make_site("אלפא"), make_site("בטא")
    other = _devices(db, b.id)[0]
    r = as_technician.post("/api/visits", json={"site_id": a.id, "treatments": [{"device_id": other.id}]})
    assert r.status_code == 400


def test_planned_stop_belongs_to_its_technician(
    as_technician: TestClient, make_site, make_employee, login, client: TestClient
) -> None:
    a = make_site("אלפא")
    stop = as_technician.put("/api/work-order", json={"site_ids": [a.id]}).json()["next"]
    client.post("/api/auth/logout")
    login(make_employee(Role.FIELD_TECHNICIAN))
    r = client.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "planned_visit_id": stop["visit_id"],
            "treatments": [{"device_id": stop["devices"][0]["id"]}],
        },
    )
    assert r.status_code == 400


def test_visit_history_is_scoped_by_role(
    as_technician: TestClient, make_site, make_employee, login, client: TestClient, db: Session
) -> None:
    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    as_technician.post("/api/visits", json={"site_id": a.id, "treatments": [{"device_id": device.id}]})
    mine = as_technician.get("/api/visits").json()
    assert len(mine) == 1 and mine[0]["treatment_count"] == 1
    detail = as_technician.get(f"/api/visits/{mine[0]['id']}").json()
    assert detail["treatments"][0]["serial_number"] == device.serial_number

    client.post("/api/auth/logout")
    login(make_employee(Role.FIELD_TECHNICIAN))
    assert client.get("/api/visits").json() == []
    assert client.get(f"/api/visits/{mine[0]['id']}").status_code == 403

    client.post("/api/auth/logout")
    login(make_employee(Role.OPERATIONS_MANAGER))
    assert len(client.get("/api/visits").json()) == 1


def test_photo_upload_reencodes_and_strips_metadata(as_technician: TestClient) -> None:
    img = Image.new("RGB", (4000, 3000), "red")
    exif = Image.Exif()
    exif[0x8825] = {2: (32, 5, 0)}  # GPS IFD
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif)
    r = as_technician.post("/api/photos", files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")})
    assert r.status_code == 201, r.text
    meta = r.json()
    assert max(meta["width"], meta["height"]) == 1600
    stored = as_technician.get(f"/api/photos/{meta['id']}")
    assert stored.headers["content-type"] == "image/jpeg"
    assert not Image.open(io.BytesIO(stored.content)).getexif()


def test_non_image_upload_is_rejected(as_technician: TestClient) -> None:
    r = as_technician.post(
        "/api/photos", files={"file": ("x.jpg", b"<script>alert(1)</script>", "image/jpeg")}
    )
    assert r.status_code == 400


def test_standalone_fault_report_counts_on_the_managers_home(
    as_technician: TestClient, make_site, make_employee, login, client: TestClient
) -> None:
    a = make_site("אלפא")
    r = as_technician.post("/api/faults", json={"site_id": a.id, "severity": "urgent", "description": "שבור"})
    assert r.status_code == 201
    as_technician.post("/api/faults", json={"site_id": a.id, "severity": "low", "description": "שריטה"})

    client.post("/api/auth/logout")
    login(make_employee(Role.OPERATIONS_MANAGER))
    home = client.get("/api/dashboard/operations").json()
    assert home["open_faults"] == 2 and "urgent_open_faults" not in home
    assert home["sites_with_open_faults"] == 1  # both at "אלפא" (its 2 devices are not counted)
    assert client.get("/api/faults/urgent").status_code in (404, 405)  # no urgent-fault view any more


def test_operations_manager_documents_a_visit_like_a_technician(
    as_manager: TestClient, make_site, db: Session
) -> None:
    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    assert as_manager.get(f"/api/sites/{a.id}/devices-for-visit").status_code == 200
    r = as_manager.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "treatments": [{"device_id": device.id}],
            "faults": [{"severity": "low", "description": "מדבקה קרועה"}],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["treated_count"] == 1 and not r.json()["from_work_order"]
    visit = as_manager.get(f"/api/visits/{r.json()['visit_id']}").json()
    assert visit["faults"][0]["reported_by"] == visit["technician"]
    assert as_manager.get("/api/visits").json()[0]["id"] == r.json()["visit_id"]
    # The history can be filtered to the manager's own visits
    me = as_manager.get("/api/auth/me").json()
    assert me["id"] in [e["id"] for e in as_manager.get("/api/employees/visit-documenters").json()]
    assert me["id"] not in [e["id"] for e in as_manager.get("/api/employees/technicians").json()]
    mine = as_manager.get("/api/visits", params={"employee_id": me["id"]}).json()
    assert [v["id"] for v in mine] == [r.json()["visit_id"]]
    # Work-order stops stay the technician's
    assert (
        as_manager.post(
            "/api/visits",
            json={"site_id": a.id, "planned_visit_id": 1, "treatments": [{"device_id": device.id}]},
        ).status_code
        == 400
    )


def test_blank_optional_texts_are_accepted_and_long_ones_rejected(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    ok = as_technician.post(
        "/api/visits",
        json={"site_id": a.id, "notes": "  ", "treatments": [{"device_id": device.id, "notes": ""}]},
    )
    assert ok.status_code == 201, ok.text
    too_long = as_technician.post(
        "/api/visits", json={"site_id": a.id, "treatments": [{"device_id": device.id, "notes": "x" * 2001}]}
    )
    assert too_long.status_code == 422
    assert "treatments.0.notes" in too_long.json()["detail"]["fields"]


def test_fault_is_handled_at_a_later_visit_and_shown_in_history(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a, other = make_site("אלפא"), make_site("בטא")
    device = _devices(db, a.id)[0]
    reported = as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "faults": [{"device_id": device.id, "severity": "urgent", "description": "דולף"}],
        },
    ).json()

    open_faults = as_technician.get(f"/api/sites/{a.id}/devices-for-visit").json()["open_faults"]
    assert [(f["description"], f["status"], f["device_serial"]) for f in open_faults] == [
        ("דולף", "open", device.serial_number)
    ]
    fault_id = open_faults[0]["id"]
    assert as_technician.get(f"/api/sites/{other.id}/devices-for-visit").json()["open_faults"] == []

    # A fault of another site can't be closed from this one
    wrong_site = as_technician.post(
        "/api/visits", json={"site_id": other.id, "resolved_faults": [{"fault_id": fault_id}]}
    )
    assert wrong_site.status_code == 400

    handled = as_technician.post(
        "/api/visits",
        json={"site_id": a.id, "resolved_faults": [{"fault_id": fault_id, "resolution": "הוחלף צינור"}]},
    )
    assert handled.status_code == 201, handled.text
    assert handled.json()["resolved_fault_count"] == 1
    handled_id = handled.json()["visit_id"]
    assert as_technician.get(f"/api/sites/{a.id}/devices-for-visit").json()["open_faults"] == []
    # Already handled: can't be handled again
    again = as_technician.post(
        "/api/visits", json={"site_id": a.id, "resolved_faults": [{"fault_id": fault_id}]}
    )
    assert again.status_code == 400

    # The visit that reported it shows it was handled; the handling visit lists it
    first = as_technician.get(f"/api/visits/{reported['visit_id']}").json()
    assert first["faults"][0]["status"] == "resolved"
    assert first["faults"][0]["resolution"] == "הוחלף צינור"
    assert first["faults"][0]["resolved_at"] is not None
    second = as_technician.get(f"/api/visits/{handled_id}").json()
    assert [f["id"] for f in second["resolved_faults"]] == [fault_id] and second["faults"] == []
    listed = {v["id"]: v for v in as_technician.get("/api/visits").json()}
    assert listed[handled_id]["resolved_fault_count"] == 1
    assert listed[reported["visit_id"]]["fault_count"] == 1


def test_standalone_fault_can_name_a_device_of_the_site(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a, other = make_site("אלפא"), make_site("בטא")
    device = _devices(db, a.id)[0]
    r = as_technician.post(
        "/api/faults",
        json={"site_id": a.id, "device_id": device.id, "severity": "low", "description": "שריטה"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["device_serial"] == device.serial_number
    general = as_technician.post(
        "/api/faults", json={"site_id": a.id, "severity": "low", "description": "כללי"}
    )
    assert general.json()["device_serial"] is None
    foreign = _devices(db, other.id)[0]
    wrong = as_technician.post(
        "/api/faults", json={"site_id": a.id, "device_id": foreign.id, "severity": "low", "description": "x"}
    )
    assert wrong.status_code == 400


def test_fault_parts_are_managed_and_marked_on_faults(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a = make_site("אלפא")
    transformer = as_technician.post("/api/fault-parts", json={"name": "שנאי"}).json()
    bottle = as_technician.post("/api/fault-parts", json={"name": "בקבוק"}).json()
    hose = as_technician.post("/api/fault-parts", json={"name": "צינור"}).json()
    assert as_technician.post("/api/fault-parts", json={"name": "שנאי "}).status_code == 409

    r = as_technician.post(
        "/api/faults",
        json={
            "site_id": a.id,
            "severity": "low",
            "description": "לא מפיץ",
            "part_ids": [bottle["id"], transformer["id"]],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["parts"] == ["שנאי", "בקבוק"]
    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "faults": [{"severity": "medium", "description": "דולף", "part_ids": [hose["id"]]}],
        },
    )
    assert r.status_code == 201, r.text
    history = as_technician.get(f"/api/sites/{a.id}/devices-for-visit").json()["fault_history"]
    assert sorted(f["parts"][0] for f in history) == ["צינור", "שנאי"]

    # A used option is hidden from the list but stays on its faults; an unused one is deleted
    assert as_technician.delete(f"/api/fault-parts/{bottle['id']}").status_code == 204
    assert as_technician.delete(f"/api/fault-parts/{hose['id']}").status_code == 204
    unused = as_technician.post("/api/fault-parts", json={"name": "אחר"}).json()
    assert as_technician.delete(f"/api/fault-parts/{unused['id']}").status_code == 204
    assert [p["name"] for p in as_technician.get("/api/fault-parts").json()] == ["שנאי"]
    assert db.scalar(select(func.count()).select_from(Fault)) == 2
    bad = as_technician.post(
        "/api/faults",
        json={"site_id": a.id, "severity": "low", "description": "x", "part_ids": [bottle["id"]]},
    )
    assert bad.status_code == 400
    # Adding a hidden option again brings it back
    assert as_technician.post("/api/fault-parts", json={"name": "בקבוק"}).json()["id"] == bottle["id"]


def test_visit_screen_shows_the_site_fault_history(as_technician: TestClient, make_site, db: Session) -> None:
    a, other = make_site("אלפא"), make_site("בטא")
    device = _devices(db, a.id)[0]
    for text in ("דולף", "דולף שוב"):
        as_technician.post(
            "/api/faults",
            json={"site_id": a.id, "device_id": device.id, "severity": "medium", "description": text},
        )
    as_technician.post("/api/faults", json={"site_id": other.id, "severity": "low", "description": "אחר"})
    old = Fault(site_id=a.id, severity="low", description="ישן", reported_at=datetime(2020, 1, 1, tzinfo=UTC))
    db.add(old)
    db.commit()

    history = as_technician.get(f"/api/sites/{a.id}/devices-for-visit").json()["fault_history"]
    # Newest first, this site only, the last year only; handled ones stay listed
    assert [f["description"] for f in history] == ["דולף שוב", "דולף"]
    assert all(f["device_serial"] == device.serial_number for f in history)


def test_a_resent_offline_report_is_saved_once(as_technician: TestClient, make_site, db: Session) -> None:
    import uuid

    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    db.add(SiteCustomer(site_id=a.id, name="לקוח", email="c@example.com"))
    db.commit()
    body = {"site_id": a.id, "client_ref": str(uuid.uuid4()), "treatments": [{"device_id": device.id}]}
    first = as_technician.post("/api/visits", json=body)
    again = as_technician.post("/api/visits", json=body)  # the connection dropped before the reply
    assert first.status_code == again.status_code == 201
    assert first.json()["visit_id"] == again.json()["visit_id"]
    assert again.json()["treated_count"] == 1 and again.json()["email"] is None  # no second e-mail
    assert db.scalar(select(func.count()).select_from(ServiceVisit)) == 1


def test_an_offline_report_counts_for_when_it_was_documented(
    as_technician: TestClient, make_site, db: Session, technician
) -> None:
    from datetime import timedelta

    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    yesterday = today() - timedelta(days=1)
    stop = ServiceVisit(site_id=a.id, employee_id=technician.id, work_date=yesterday, route_order=1)
    db.add(stop)
    db.commit()
    documented = datetime.now(UTC) - timedelta(days=1)
    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "planned_visit_id": stop.id,  # yesterday's stop, documented yesterday underground
            "documented_at": documented.isoformat(),
            "treatments": [{"device_id": device.id}],
        },
    )
    assert r.status_code == 201, r.text
    db.expire_all()
    assert stop.status == "completed" and abs(stop.completed_at - documented) < timedelta(seconds=1)

    def post_at(when: datetime) -> int:
        return as_technician.post(
            "/api/visits",
            json={
                "site_id": a.id,
                "documented_at": when.isoformat(),
                "treatments": [{"device_id": device.id}],
            },
        ).status_code

    assert post_at(datetime.now(UTC) + timedelta(hours=2)) == 400  # the phone's clock is off
    assert post_at(datetime.now(UTC) - timedelta(days=8)) == 400  # too old to accept


def test_work_order_shows_what_is_due_and_sites_to_add(
    as_technician: TestClient, make_site, db: Session
) -> None:
    a, b = make_site("אלפא", devices=2, city="מודיעין"), make_site("בטא", devices=1, city="רמלה")
    make_site("ריק", devices=0, city="רמלה")
    a1 = _devices(db, a.id)[0]
    a1.service_interval_rounds, a1.last_treated_at = 2, datetime.now(UTC)  # just treated: not due
    db.commit()

    sites = {s["name"]: s for s in as_technician.get("/api/work-order/sites").json()}
    assert [*sites] == ["אלפא", "בטא", "ריק"]  # route order
    assert (sites["אלפא"]["city"], sites["אלפא"]["due_count"], sites["אלפא"]["active_device_count"]) == (
        "מודיעין",
        1,
        2,
    )
    assert sites["ריק"]["due_count"] == 0 and sites["ריק"]["active_device_count"] == 0

    stops = as_technician.put("/api/work-order", json={"site_ids": [a.id, b.id]}).json()["stops"]
    assert [s["due_count"] for s in stops] == [1, 1]


def test_work_order_planned_for_a_future_day(as_technician: TestClient, make_site) -> None:
    a, b, c = make_site("אלפא"), make_site("בטא"), make_site("גמא")
    later = (today() + timedelta(days=3)).isoformat()
    as_technician.put("/api/work-order", json={"site_ids": [a.id]})
    r = as_technician.put("/api/work-order", json={"site_ids": [b.id, c.id], "day": later})
    assert r.status_code == 200
    assert r.json()["date"] == later
    assert [s["site"]["name"] for s in r.json()["stops"]] == ["בטא", "גמא"]

    # Each day keeps its own stops
    assert [s["site"]["name"] for s in as_technician.get("/api/work-order").json()["stops"]] == ["אלפא"]
    future = as_technician.get("/api/work-order", params={"day": later}).json()
    assert [s["site"]["name"] for s in future["stops"]] == ["בטא", "גמא"]
    assert as_technician.get("/api/work-order/days").json() == [{"date": later, "total": 2}]

    # Editing the future day again
    as_technician.put("/api/work-order", json={"site_ids": [c.id], "day": later})
    assert as_technician.get("/api/work-order/days").json() == [{"date": later, "total": 1}]

    sites = {s["name"]: s for s in as_technician.get("/api/work-order/sites").json()}
    assert sites["אלפא"]["planned_days"] == [today().isoformat()]
    assert sites["גמא"]["planned_days"] == [later]
    assert sites["בטא"]["planned_days"] == []


def test_work_order_day_limits(as_technician: TestClient, make_site) -> None:
    a = make_site("אלפא")
    past = (today() - timedelta(days=1)).isoformat()
    too_far = (today() + timedelta(days=91)).isoformat()
    assert as_technician.get("/api/work-order", params={"day": past}).status_code == 400
    assert as_technician.put("/api/work-order", json={"site_ids": [a.id], "day": past}).status_code == 400
    assert as_technician.put("/api/work-order", json={"site_ids": [a.id], "day": too_far}).status_code == 400


def test_visit_history_export_to_excel(
    as_technician: TestClient, make_site, make_employee, login, client: TestClient, db: Session
) -> None:
    from openpyxl import load_workbook

    a = make_site("אלפא")
    device = _devices(db, a.id)[0]
    as_technician.post(
        "/api/visits",
        json={
            "site_id": a.id,
            "notes": "הכל תקין",
            "treatments": [{"device_id": device.id, "notes": "מולא"}],
        },
    )
    r = as_technician.get("/api/visits/export", params={"period": "all"})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert "attachment" in r.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(r.content))
    visits, treatments = wb.worksheets
    assert visits.sheet_view.rightToLeft
    assert [c.value for c in visits[2]][1:] == [
        "אלפא",
        a.city,
        a.full_address,
        "טכנאי בדיקה",
        1,
        0,
        0,
        "הכל תקין",
    ]
    row = [c.value for c in treatments[2]]
    assert row[1] == "אלפא" and row[4] == device.serial_number and row[6] and row[7] == "מולא"

    # Filters apply as in the list
    other = make_site("בטא")
    client.post("/api/auth/logout")
    as_manager = login(make_employee(Role.OPERATIONS_MANAGER))
    assert (
        len(
            load_workbook(
                io.BytesIO(as_manager.get("/api/visits/export", params={"period": "all"}).content)
            ).worksheets[1]["A"]
        )
        == 2
    )
    r = as_manager.get("/api/visits/export", params={"site_id": other.id, "period": "all"})
    assert load_workbook(io.BytesIO(r.content)).worksheets[0].max_row == 1  # header only


def test_manager_documents_a_visit_on_an_earlier_day(
    make_site, make_employee, login, client: TestClient, technician, db: Session
) -> None:
    manager = make_employee(Role.OPERATIONS_MANAGER)

    def as_(employee) -> TestClient:
        client.post("/api/auth/logout")
        return login(employee)

    site = make_site("אלפא")
    d1, _ = _devices(db, site.id)
    day = today() - timedelta(days=10)
    r = as_(manager).post(
        "/api/visits",
        json={"site_id": site.id, "visit_date": day.isoformat(), "treatments": [{"device_id": d1.id}]},
    )
    assert r.status_code == 201, r.text
    visit = db.get(ServiceVisit, r.json()["visit_id"])
    assert visit is not None and visit.work_date == day
    db.refresh(d1)
    assert d1.last_treated_at is not None and d1.last_treated_at.astimezone(get_settings().tz).date() == day

    future = {
        "site_id": site.id,
        "visit_date": (today() + timedelta(days=1)).isoformat(),
        "treatments": [{"device_id": d1.id}],
    }
    assert as_(manager).post("/api/visits", json=future).status_code == 400
    too_old = {**future, "visit_date": (today() - timedelta(days=400)).isoformat()}
    assert as_(manager).post("/api/visits", json=too_old).status_code == 400
    # Only the manager reports for an earlier day
    assert (
        as_(technician).post("/api/visits", json={**future, "visit_date": day.isoformat()}).status_code == 403
    )


def test_manager_edits_a_visit_date_devices_and_notes(
    make_site, make_employee, login, client: TestClient, technician, db: Session
) -> None:
    manager = make_employee(Role.OPERATIONS_MANAGER)

    def as_(employee) -> TestClient:
        client.post("/api/auth/logout")
        return login(employee)

    site = make_site("אלפא", devices=3)
    d1, d2, d3 = _devices(db, site.id)
    r = as_(technician).post(
        "/api/visits", json={"site_id": site.id, "treatments": [{"device_id": d1.id}, {"device_id": d2.id}]}
    )
    visit_id = r.json()["visit_id"]
    day = today() - timedelta(days=5)

    # Moved to the day it took place; d2 was a mistake, d3 was treated and not marked
    body = {"visit_date": day.isoformat(), "notes": "דווח באיחור", "device_ids": [d1.id, d3.id]}
    r = as_(manager).put(f"/api/visits/{visit_id}", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["treatment_count"] == 2 and r.json()["notes"] == "דווח באיחור"
    detail = as_(manager).get(f"/api/visits/{visit_id}").json()
    assert [t["device_id"] for t in detail["treatments"]] == [d1.id, d3.id]
    tz = get_settings().tz
    for d in (d1, d2, d3):
        db.refresh(d)
    assert d1.last_treated_at is not None and d1.last_treated_at.astimezone(tz).date() == day
    assert d3.last_treated_at is not None and d3.last_treated_at.astimezone(tz).date() == day
    assert d2.last_treated_at is None  # its only treatment was removed
    visit = db.get(ServiceVisit, visit_id)
    assert visit is not None and visit.work_date == day

    # A later visit stays the device's last treatment when an earlier one moves
    as_(technician).post("/api/visits", json={"site_id": site.id, "treatments": [{"device_id": d1.id}]})
    as_(manager).put(
        f"/api/visits/{visit_id}", json={**body, "visit_date": (day - timedelta(days=3)).isoformat()}
    )
    db.refresh(d1)
    assert d1.last_treated_at is not None and d1.last_treated_at.astimezone(tz).date() == today()

    assert as_(manager).put(f"/api/visits/{visit_id}", json={**body, "device_ids": []}).status_code == 400
    future = {**body, "visit_date": (today() + timedelta(days=1)).isoformat()}
    assert as_(manager).put(f"/api/visits/{visit_id}", json=future).status_code == 400
    other = make_site("בטא")
    alien = {**body, "device_ids": [_devices(db, other.id)[0].id]}
    assert as_(manager).put(f"/api/visits/{visit_id}", json=alien).status_code == 400
    assert as_(technician).put(f"/api/visits/{visit_id}", json=body).status_code == 403
