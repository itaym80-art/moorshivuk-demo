from datetime import date, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.enums import MaterialCategory, SiteStatus
from app.models import Device, RawMaterial


def _site_payload(scent_id: int, **kw: object) -> dict:
    return {"name": "מלון הים", "address": "הרצל 1", "city": "חיפה", "scent_id": scent_id, **kw}


def test_site_crud_with_customers(as_manager: TestClient, scent: RawMaterial) -> None:
    r = as_manager.post(
        "/api/sites",
        json=_site_payload(
            scent.id,
            contact_person_name="רותם ישראלי",
            contact_person_phone="052-1234567",
            waze_url="https://waze.com/ul/hsv8vs9hee",
            customers=[{"name": "דנה", "email": "dana@example.com"}],
        ),
    )
    assert r.status_code == 201, r.text
    site = r.json()
    assert site["customers"][0]["email"] == "dana@example.com"

    r = as_manager.put(
        f"/api/sites/{site['id']}",
        json=_site_payload(
            scent.id, name="מלון הים החדש", customers=[{"name": "רון", "email": "ron@example.com"}]
        ),
    )
    assert r.status_code == 200
    assert [c["name"] for c in r.json()["customers"]] == ["רון"]
    assert as_manager.get("/api/sites", params={"q": "החדש"}).json()[0]["id"] == site["id"]


def test_site_validation_messages_are_hebrew_and_per_field(
    as_manager: TestClient, scent: RawMaterial
) -> None:
    r = as_manager.post(
        "/api/sites",
        json=_site_payload(scent.id, contact_person_phone="12", waze_url="http://evil.example", name=" "),
    )
    assert r.status_code == 422
    fields = r.json()["detail"]["fields"]
    assert set(fields) >= {"name", "contact_person_phone", "waze_url"}
    assert "טלפון" in fields["contact_person_phone"]


def test_site_name_is_unique_and_duplicate_address_needs_confirmation(
    as_manager: TestClient, scent: RawMaterial
) -> None:
    assert as_manager.post("/api/sites", json=_site_payload(scent.id)).status_code == 201
    dup_name = as_manager.post("/api/sites", json=_site_payload(scent.id, address="אחר 2"))
    assert dup_name.status_code == 409 and dup_name.json()["detail"]["code"] == "duplicate_name"
    dup_addr = as_manager.post("/api/sites", json=_site_payload(scent.id, name="אחר"))
    assert dup_addr.status_code == 409 and dup_addr.json()["detail"]["code"] == "duplicate_address"
    ok = as_manager.post(
        "/api/sites", params={"confirm_duplicate_address": True}, json=_site_payload(scent.id, name="אחר")
    )
    assert ok.status_code == 201


def test_deactivating_site_with_active_devices_needs_force(as_manager: TestClient, make_site) -> None:
    site = make_site("אלפא", devices=2)
    r = as_manager.post(f"/api/sites/{site.id}/deactivate")
    assert r.status_code == 409 and len(r.json()["detail"]["devices"]) == 2
    r = as_manager.post(f"/api/sites/{site.id}/deactivate", params={"force": True})
    assert r.json()["status"] == "inactive"
    assert as_manager.post(f"/api/sites/{site.id}/activate").json()["status"] == "active"


def test_device_crud_and_effective_scent(as_manager: TestClient, make_site, db: Session) -> None:
    site = make_site("אלפא", devices=0)
    other = RawMaterial(name="וניל", category=MaterialCategory.SCENT)
    db.add(other)
    db.commit()
    r = as_manager.post("/api/devices", json={"serial_number": "MS-1", "site_id": site.id})
    assert r.status_code == 201 and r.json()["effective_scent"] == "לבנדר"
    assert r.json()["effective_scent_id"] == site.scent_id
    device_id = r.json()["id"]
    r = as_manager.put(
        f"/api/devices/{device_id}", json={"serial_number": "MS-1", "site_id": site.id, "scent_id": other.id}
    )
    assert r.json()["effective_scent"] == "וניל"
    assert as_manager.post("/api/devices", json={"serial_number": "ms-1"}).status_code == 409
    assert as_manager.post(f"/api/devices/{device_id}/deactivate").json()["is_active"] is False
    assert as_manager.get("/api/devices").json() == []
    assert len(as_manager.get("/api/devices", params={"status": "all"}).json()) == 1


def test_next_serial_number_continues_the_sites_numbering(as_manager: TestClient, make_site) -> None:
    site = make_site("אלפא", devices=0)
    url = "/api/devices/next-serial"
    assert as_manager.get(url, params={"site_id": site.id}).json()["serial_number"] == f"MS-{site.id}-1"
    for serial in (f"MS-{site.id}-1", f"MS-{site.id}-3", f"MS-{site.id}1-7", "MS-other"):
        assert (
            as_manager.post("/api/devices", json={"serial_number": serial, "site_id": site.id}).status_code
            == 201
        )
    assert as_manager.get(url, params={"site_id": site.id}).json()["serial_number"] == f"MS-{site.id}-4"
    assert as_manager.get(url, params={"site_id": 99999}).status_code == 404


def test_scent_in_use_cannot_be_deleted(as_manager: TestClient, make_site, scent: RawMaterial) -> None:
    make_site("אלפא")
    r = as_manager.delete(f"/api/materials/{scent.id}")
    assert r.status_code == 409 and "אתרים" in r.json()["detail"]


def test_material_crud(as_manager: TestClient) -> None:
    r = as_manager.post("/api/materials", json={"name": "וניל", "quantity_on_hand": "12.5", "unit": "liters"})
    assert r.status_code == 201, r.text
    material = r.json()
    assert material["category"] == "scent"
    r = as_manager.put(
        f"/api/materials/{material['id']}", json={"name": "וניל", "quantity_on_hand": "3", "unit": "liters"}
    )
    assert Decimal(r.json()["quantity_on_hand"]) == 3
    assert as_manager.delete(f"/api/materials/{material['id']}").status_code == 204


def test_round_by_sites_preview_create_and_approve(
    as_manager: TestClient, make_site, db: Session, scent: RawMaterial
) -> None:
    a, b = make_site("אלפא", devices=3), make_site("בטא", devices=2)
    vanilla = RawMaterial(name="וניל", category=MaterialCategory.SCENT, quantity_on_hand=Decimal(100))
    db.add(vanilla)
    db.flush()
    db.add(Device(site_id=b.id, serial_number="V-1", installation_date=date(2026, 1, 1), scent_id=vanilla.id))
    db.add(Device(site_id=b.id, serial_number="OFF-1", installation_date=date(2026, 1, 1), is_active=False))
    db.commit()

    preview = as_manager.post("/api/rounds/preview", json={"site_ids": [a.id, b.id]}).json()
    needs = {n["material"]["name"]: n for n in preview["needs"]}
    assert Decimal(needs["לבנדר"]["liters"]) == 5 and needs["לבנדר"]["site_count"] == 2
    assert Decimal(needs["וניל"]["liters"]) == 1
    assert Decimal(preview["total_liters"]) == 6
    assert "warnings" not in preview and "stock" not in preview["needs"][0]

    r = as_manager.post(
        "/api/rounds", json={"service_date": str(date.today() + timedelta(days=1)), "site_ids": [a.id, b.id]}
    )
    assert r.status_code == 201, r.text
    rnd = r.json()
    assert rnd["status"] == "pending_review" and rnd["site_count"] == 2
    assert as_manager.get("/api/dashboard/operations").json()["pending_rounds"] == 1

    lavender_item = next(i for i in rnd["items"] if i["material"]["name"] == "לבנדר")
    items = [{"item_id": i["id"], "actual_quantity": str(i["recommended_quantity"])} for i in rnd["items"]]
    for it in items:
        if it["item_id"] == lavender_item["id"]:
            it["actual_quantity"] = "12"  # more than in stock: stock is not checked
    ok = as_manager.post(f"/api/rounds/{rnd['id']}/approve", json={"items": items})
    assert ok.status_code == 200
    approved = ok.json()
    assert approved["status"] == "approved" and approved["adjusted"] and approved["approved_by"]
    rounds = as_manager.get("/api/rounds").json()
    assert rounds["pending"] == [] and rounds["history"][0]["id"] == rnd["id"]
    assert as_manager.post(f"/api/rounds/{rnd['id']}/approve", json={"items": items}).status_code == 409


def test_round_is_linked_to_a_date_not_a_vehicle(as_manager: TestClient, make_site) -> None:
    a = make_site("אלפא")
    r = as_manager.post("/api/rounds", json={"service_date": str(date.today()), "site_ids": [a.id]})
    assert r.status_code == 201, r.text
    assert "vehicle_plate" not in r.json()
    assert "vehicle" not in as_manager.post("/api/rounds/preview", json={"site_ids": [a.id]}).json()


def test_pending_round_can_be_edited_and_any_round_deleted(as_manager: TestClient, make_site) -> None:
    a, b = make_site("אלפא", devices=2), make_site("בטא", devices=3)
    tomorrow = str(date.today() + timedelta(days=1))
    rnd = as_manager.post("/api/rounds", json={"service_date": tomorrow, "site_ids": [a.id]}).json()
    assert Decimal(rnd["total_recommended"]) == 2

    later = str(date.today() + timedelta(days=3))
    r = as_manager.put(
        f"/api/rounds/{rnd['id']}",
        json={"service_date": later, "site_ids": [a.id, b.id], "notes": "להביא סולם"},
    )
    assert r.status_code == 200, r.text
    edited = r.json()
    assert edited["service_date"] == later and edited["notes"] == "להביא סולם"
    assert edited["site_count"] == 2 and Decimal(edited["total_recommended"]) == 5
    assert edited["items"][0]["id"] == rnd["items"][0]["id"]  # same material keeps its row
    yesterday = str(date.today() - timedelta(days=1))
    assert (
        as_manager.put(
            f"/api/rounds/{rnd['id']}", json={"service_date": yesterday, "site_ids": [a.id]}
        ).status_code
        == 400
    )

    items = [{"item_id": i["id"], "actual_quantity": "5"} for i in edited["items"]]
    assert as_manager.post(f"/api/rounds/{rnd['id']}/approve", json={"items": items}).status_code == 200
    assert (
        as_manager.put(
            f"/api/rounds/{rnd['id']}", json={"service_date": later, "site_ids": [a.id]}
        ).status_code
        == 409
    )

    assert as_manager.delete(f"/api/rounds/{rnd['id']}").status_code == 204
    assert as_manager.get(f"/api/rounds/{rnd['id']}").status_code == 404
    assert as_manager.get("/api/rounds").json() == {"pending": [], "history": []}
    assert as_manager.delete(f"/api/rounds/{rnd['id']}").status_code == 404


def test_contract_create_update_delete(as_manager: TestClient, make_site) -> None:
    site = make_site("אלפא")
    body = {"site_id": site.id, "start_date": "2026-01-01", "end_date": "2026-12-31", "monthly_fee": "450.50"}
    r = as_manager.post("/api/contracts", json=body)
    assert r.status_code == 201, r.text
    contract = r.json()
    r = as_manager.put(f"/api/contracts/{contract['id']}", json={**body, "status": "pending_renewal"})
    assert r.json()["status"] == "pending_renewal"
    assert as_manager.delete(f"/api/contracts/{contract['id']}").status_code == 204
    assert as_manager.get("/api/contracts").json() == []

    bad = as_manager.post(
        "/api/contracts", json={**body, "start_date": "2026-05-01", "end_date": "2026-04-01"}
    )
    assert bad.status_code == 422


def test_site_list_flags_devices_with_a_different_ladder(
    as_manager: TestClient, make_site, db: Session
) -> None:
    site = make_site("אלפא", devices=2, ladder_required="small")
    first, second = db.scalars(select(Device).where(Device.site_id == site.id).order_by(Device.id))
    first.ladder_required = "large"
    second.ladder_required = "small"  # same as the site: not listed
    db.commit()
    row = next(s for s in as_manager.get("/api/sites").json() if s["id"] == site.id)
    assert row["ladder_required"] == "small" and row["other_device_ladders"] == ["large"]


def test_sites_are_listed_in_geographic_order_not_alphabetically(as_manager: TestClient, make_site) -> None:
    # Created in the company's route order; alphabetically they would be reversed
    make_site("תל אביב", devices=0)
    make_site("אשדוד", devices=0)
    names = [s["name"] for s in as_manager.get("/api/sites").json()]
    assert names == ["תל אביב", "אשדוד"]
    assert [s["name"] for s in as_manager.get("/api/sites/options").json()] == ["תל אביב", "אשדוד"]


def test_sites_have_street_and_city_and_filter_by_city(as_manager: TestClient, make_site) -> None:
    make_site("אלפא", city="מודיעין", address="האלון 5")
    make_site("בטא", city="תל אביב")
    make_site("גמא", city="מודיעין", address=None)
    assert as_manager.get("/api/sites/cities").json() == ["מודיעין", "תל אביב"]  # route order
    listed = as_manager.get("/api/sites", params={"city": "מודיעין"}).json()
    assert [(s["name"], s["full_address"]) for s in listed] == [
        ("אלפא", "האלון 5, מודיעין"),
        ("גמא", "מודיעין"),
    ]
    # The search also matches the city, and pickers get the one-line address
    assert {s["name"] for s in as_manager.get("/api/sites", params={"q": "מודיע"}).json()} == {"אלפא", "גמא"}
    options = {o["name"]: o["address"] for o in as_manager.get("/api/sites/options").json()}
    assert options["אלפא"] == "האלון 5, מודיעין"


def test_site_city_is_required_and_street_optional(as_manager: TestClient, scent: RawMaterial) -> None:
    missing_city = as_manager.post("/api/sites", json={"name": "מקום", "scent_id": scent.id})
    assert missing_city.status_code == 422
    r = as_manager.post("/api/sites", json={"name": "מבנה הדמו", "city": "חולון", "scent_id": scent.id})
    assert r.status_code == 201, r.text
    assert r.json()["address"] is None and r.json()["full_address"] == "חולון"


def test_round_lists_special_equipment_of_its_sites(as_manager: TestClient, make_site) -> None:
    keyed = make_site("הדקל 2", load_equipment="מפתח")
    plain = make_site("אלפא")
    preview = as_manager.post("/api/rounds/preview", json={"site_ids": [plain.id, keyed.id]}).json()
    assert preview["equipment"] == [{"site": {"id": keyed.id, "name": "הדקל 2"}, "equipment": "מפתח"}]
    assert as_manager.post("/api/rounds/preview", json={"site_ids": [plain.id]}).json()["equipment"] == []
    r = as_manager.post(
        "/api/rounds", json={"service_date": str(date.today()), "site_ids": [keyed.id, plain.id]}
    )
    assert r.json()["equipment"][0]["equipment"] == "מפתח"


def test_sites_follow_the_route_order_which_can_be_rearranged(
    as_manager: TestClient, make_site, db: Session
) -> None:
    a, b, c, d = make_site("אלפא"), make_site("בטא"), make_site("גמא"), make_site("דלתא")
    c.status = SiteStatus.INACTIVE
    db.commit()

    def names(**params: str) -> list[str]:
        return [s["name"] for s in as_manager.get("/api/sites", params=params).json()]

    assert names(status="all") == ["אלפא", "בטא", "גמא", "דלתא"]  # new sites go to the end

    # Drag "דלתא" before "אלפא" in the active list: the inactive "גמא" keeps its place
    r = as_manager.put("/api/sites/order", json={"site_ids": [d.id, a.id, b.id]})
    assert r.status_code == 204, r.text
    assert names() == ["דלתא", "אלפא", "בטא"]
    assert names(status="all") == ["דלתא", "אלפא", "גמא", "בטא"]
    # Pickers use the same order
    assert [o["name"] for o in as_manager.get("/api/sites/options").json()] == ["דלתא", "אלפא", "בטא"]
    assert as_manager.put("/api/sites/order", json={"site_ids": [a.id, a.id]}).status_code == 422
    assert as_manager.put("/api/sites/order", json={"site_ids": [a.id, 99999]}).status_code == 400


def test_round_counts_only_due_devices_and_plans_the_technicians_route(
    as_manager: TestClient, make_site, make_employee, db: Session
) -> None:
    from datetime import UTC, datetime, timedelta

    from app.enums import Role
    from app.models import ServiceVisit

    tech = make_employee(Role.FIELD_TECHNICIAN, full_name="טכנאי")
    a, b, idle = make_site("אלפא", devices=2), make_site("בטא", devices=1), make_site("גמא", devices=1)
    a1, a2 = db.scalars(select(Device).where(Device.site_id == a.id).order_by(Device.id))
    # a1 is treated every 2nd round and was just treated: not due. a2 was never treated: due.
    # The device at "גמא" (every 2nd round) was just treated: due in 8 weeks.
    now = datetime.now(UTC) - timedelta(hours=1)
    a1.service_interval_rounds, a1.last_treated_at = 2, now
    (g1,) = db.scalars(select(Device).where(Device.site_id == idle.id))
    g1.service_interval_rounds, g1.last_treated_at = 2, now
    db.commit()

    due = {s["site"]["name"]: s for s in as_manager.get("/api/rounds/due").json()}
    assert set(due) == {"אלפא", "בטא"}  # "גמא" has nothing due (every 2nd round, just treated)
    assert (due["אלפא"]["due_count"], due["אלפא"]["active_count"]) == (1, 2)
    assert due["אלפא"]["devices"][0]["serial_number"] == a2.serial_number
    assert due["אלפא"]["next_due_in"] is None
    # Choosing sites shows every site, and when the ones not due now come up
    everything = {s["site"]["name"]: s for s in as_manager.get("/api/rounds/due?include_not_due=true").json()}
    # 2 = the next round (4 weeks on), 3 = the one after: every 2nd round, just treated = 8 weeks
    assert (everything["גמא"]["due_count"], everything["גמא"]["next_due_in"]) == (0, 3)

    preview = as_manager.post("/api/rounds/preview", json={"site_ids": [a.id, b.id, idle.id]}).json()
    assert preview["device_count"] == 2  # a2 and the one at "בטא"
    assert {s["site"]["name"]: s["due_count"] for s in preview["sites"]} == {"אלפא": 1, "בטא": 1, "גמא": 0}

    # A technician already has "בטא" planned that day; the round adds the rest in route order
    day = date.today() + timedelta(days=1)
    db.add(ServiceVisit(site_id=b.id, employee_id=tech.id, work_date=day, route_order=1))
    db.commit()
    created = as_manager.post(
        "/api/rounds",
        json={"service_date": str(day), "site_ids": [idle.id, a.id, b.id], "technician_id": tech.id},
    ).json()
    assert created["technician"] == {"id": tech.id, "name": "טכנאי"}
    approved = as_manager.post(
        f"/api/rounds/{created['id']}/approve",
        json={
            "items": [
                {"item_id": i["id"], "actual_quantity": i["recommended_quantity"]} for i in created["items"]
            ]
        },
    ).json()
    assert approved["work_order_added"] == 2
    route = db.scalars(
        select(ServiceVisit)
        .where(ServiceVisit.employee_id == tech.id, ServiceVisit.work_date == day)
        .order_by(ServiceVisit.route_order)
    )
    assert [v.site_id for v in route] == [b.id, a.id, idle.id]

    other = make_employee(Role.OPERATIONS_MANAGER)
    bad = as_manager.post(
        "/api/rounds", json={"service_date": str(day), "site_ids": [a.id], "technician_id": other.id}
    )
    assert bad.status_code == 400


def test_site_route_follows_the_city_unless_set(as_manager: TestClient, scent: RawMaterial) -> None:
    def create(name: str, city: str, **extra: object) -> dict:
        r = as_manager.post("/api/sites", json={"name": name, "city": city, "scent_id": scent.id, **extra})
        assert r.status_code == 201, r.text
        return r.json()

    assert create("א", "נתניה")["route_group"] == "sharon"
    assert create("ב", "באר שבע")["route_group"] == "south"
    assert create("ג", "גבעתיים")["route_group"] == "center"  # every other city: the center route
    assert create("ד", "רחובות", route_group="south")["route_group"] == "south"  # chosen by hand
    assert (
        as_manager.post(
            "/api/sites", json={"name": "ה", "city": "x", "scent_id": scent.id, "route_group": "north"}
        ).status_code
        == 422
    )


def test_fixed_order_group_is_saved_and_reaches_the_work_order(
    as_manager: TestClient, scent: RawMaterial, make_employee, login, client: TestClient
) -> None:
    from app.enums import Role

    r = as_manager.post(
        "/api/sites",
        json={
            "name": "תמרים",
            "city": "ראשון לציון",
            "scent_id": scent.id,
            "fixed_order_group": "ראשון לציון",
        },
    )
    assert r.json()["fixed_order_group"] == "ראשון לציון"
    blank = as_manager.post(
        "/api/sites", json={"name": "אחר", "city": "רמלה", "scent_id": scent.id, "fixed_order_group": "  "}
    )
    assert blank.json()["fixed_order_group"] is None
    client.post("/api/auth/logout")
    login(make_employee(Role.FIELD_TECHNICIAN))
    groups = {s["name"]: s["fixed_order_group"] for s in client.get("/api/work-order/sites").json()}
    assert groups == {"תמרים": "ראשון לציון", "אחר": None}


def test_site_manager_email_is_kept_and_checked(as_manager: TestClient, scent: RawMaterial) -> None:
    r = as_manager.post("/api/sites", json=_site_payload(scent.id, contact_person_email=" Dana@Example.com "))
    assert r.status_code == 201, r.text
    assert r.json()["contact_person_email"] == "Dana@example.com"
    bad = as_manager.post("/api/sites", json=_site_payload(scent.id, name="ב", contact_person_email="dana@"))
    assert bad.status_code == 422


def test_site_has_contact_roles_and_an_optional_second_contact(
    as_manager: TestClient, scent: RawMaterial
) -> None:
    r = as_manager.post(
        "/api/sites",
        json=_site_payload(
            scent.id,
            contact_person_name="דנה לוי",
            contact_person_phone="050-1234567",
            contact_person_role="מנהל",
            second_contact_name="יוסי כהן",
            second_contact_phone="052-7654321",
            second_contact_role="אחראי משמרת",  # "אחר": typed in
        ),
    )
    assert r.status_code == 201, r.text
    site = r.json()
    assert (site["contact_person_role"], site["second_contact_name"], site["second_contact_role"]) == (
        "מנהל",
        "יוסי כהן",
        "אחראי משמרת",
    )
    listed = next(s for s in as_manager.get("/api/sites").json() if s["id"] == site["id"])
    assert listed["second_contact_phone"] == "052-7654321"
    # The second contact is optional, and checked like the first
    plain = as_manager.post("/api/sites", json=_site_payload(scent.id, name="ב", address="אחר 2"))
    assert plain.json()["second_contact_name"] is None
    bad = as_manager.post(
        "/api/sites", json=_site_payload(scent.id, name="ג", address="אחר 3", second_contact_phone="12")
    )
    assert bad.status_code == 422
    assert "second_contact_phone" in bad.json()["detail"]["fields"]


def test_other_scent_typed_in_is_added_to_the_scents(
    as_manager: TestClient, scent: RawMaterial, make_site, db: Session
) -> None:
    payload = _site_payload(scent.id)
    payload.pop("scent_id")
    assert as_manager.post("/api/sites", json=payload).status_code == 422  # a scent is required
    r = as_manager.post("/api/sites", json={**payload, "scent_other": "יסמין לילה"})
    assert r.status_code == 201, r.text
    new_scent = r.json()["scent"]
    assert new_scent["name"] == "יסמין לילה"
    assert "יסמין לילה" in [s["name"] for s in as_manager.get("/api/scents").json()]
    # Typing a name that exists (any case) uses it, for a device too
    site = make_site("אלפא", devices=0)
    d = as_manager.post(
        "/api/devices", json={"serial_number": "X-1", "site_id": site.id, "scent_other": "יסמין לילה"}
    ).json()
    assert d["scent"]["id"] == new_scent["id"]
    db.add(RawMaterial(name="אקונומיקה", category=MaterialCategory.CLEANING_AGENT))
    db.commit()
    clash = as_manager.post(
        "/api/sites", json={**payload, "name": "ב", "address": "אחר 5", "scent_other": "אקונומיקה"}
    )
    assert clash.status_code == 400


def test_a_site_can_be_left_out_of_the_general_round(
    as_manager: TestClient, scent: RawMaterial, make_site, db: Session
) -> None:
    r = as_manager.post("/api/sites", json=_site_payload(scent.id, in_general_round=False))
    assert r.status_code == 201, r.text
    assert r.json()["in_general_round"] is False
    mine = make_site("שלי")
    listed = {s["name"]: s["in_general_round"] for s in as_manager.get("/api/sites").json()}
    assert listed == {"מלון הים": False, "שלי": True}
    db.add(Device(site_id=r.json()["id"], serial_number="D-1", installation_date=date(2026, 1, 1)))
    db.commit()
    due = {s["site"]["name"]: s["in_general_round"] for s in as_manager.get("/api/rounds/due").json()}
    assert due == {"מלון הים": False, "שלי": True}  # still listed (can be added by hand), but flagged
    assert mine.in_general_round is True


def test_a_fixed_route_is_arranged_by_hand(as_manager: TestClient, make_site, db: Session) -> None:
    from app.enums import RouteGroup

    a, b, c = make_site("א"), make_site("ב"), make_site("ג")
    far = make_site("רחוק", city="נתניה", route_group=RouteGroup.SHARON)
    # Center becomes: far (moved from Sharon), c, a - and b is taken off the fixed routes
    r = as_manager.put("/api/sites/routes/center", json={"site_ids": [far.id, c.id, a.id]})
    assert r.status_code == 204, r.text
    db.expire_all()
    assert (far.route_group, far.in_general_round) == (RouteGroup.CENTER, True)
    assert b.in_general_round is False and b.route_group == RouteGroup.CENTER
    center = sorted((s for s in (a, b, c, far) if s.in_general_round), key=lambda s: s.route_order)
    assert [s.name for s in center] == ["רחוק", "ג", "א"]
    # The technician's route shortcuts follow it
    sites = as_manager.get("/api/sites").json()
    assert {s["name"]: s["in_general_round"] for s in sites}["ב"] is False
    assert as_manager.put("/api/sites/routes/center", json={"site_ids": [a.id, a.id]}).status_code == 422


def test_a_technician_can_arrange_a_fixed_route(as_technician: TestClient, make_site, db: Session) -> None:
    a, b = make_site("א"), make_site("ב")
    r = as_technician.put("/api/sites/routes/center", json={"site_ids": [b.id, a.id]})
    assert r.status_code == 204, r.text
    db.expire_all()
    assert a.route_order > b.route_order
