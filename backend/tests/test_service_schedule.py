from datetime import UTC, date, datetime, time, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import today
from app.enums import Role
from app.models import Device
from app.services.service_schedule import next_service_date, rounds_until_service


def test_rounds_until_service_counts_4_week_rounds() -> None:
    day = date(2026, 12, 1)

    def treated(days_ago: int) -> datetime:
        return datetime.combine(day - timedelta(days=days_ago), time(12), tzinfo=UTC)

    assert rounds_until_service(2, None, day) is None  # never treated
    assert next_service_date(2, treated(0)) == day + timedelta(days=56)  # every 2nd round: 8 weeks
    assert rounds_until_service(1, treated(0), day) == 2  # just treated: the next round
    assert rounds_until_service(2, treated(0), day) == 3
    assert rounds_until_service(2, treated(28), day) == 2  # the last round: not due this one
    assert rounds_until_service(2, treated(49), day) == 1  # its date is within the coming week
    assert rounds_until_service(2, treated(48), day) == 2  # 8 days ahead: the next round
    assert rounds_until_service(2, treated(56), day) == 1  # due today
    assert rounds_until_service(2, treated(76), day) == 1  # up to 3 weeks late it is just due
    assert rounds_until_service(2, treated(77), day) == 0  # a round late
    assert rounds_until_service(1, treated(90), day) == -1  # two rounds late


def test_interval_is_set_per_device_and_validated(as_manager: TestClient, make_site) -> None:
    site = make_site("אלפא", devices=0)
    r = as_manager.post(
        "/api/devices", json={"serial_number": "D-2", "site_id": site.id, "service_interval_rounds": 2}
    )
    assert r.status_code == 201, r.text
    assert r.json()["service_interval_rounds"] == 2
    assert r.json()["rounds_until_service"] is None
    default = as_manager.post("/api/devices", json={"serial_number": "D-default", "site_id": site.id})
    assert default.json()["service_interval_rounds"] == 1
    bad = as_manager.post("/api/devices", json={"serial_number": "D-4", "service_interval_rounds": 4})
    assert bad.status_code == 422


def test_countdown_goes_by_time_not_by_visits(
    as_technician: TestClient, make_site, db: Session, make_employee, login, client: TestClient
) -> None:
    site = make_site("אלפא", devices=2)
    every_second, every_round = db.scalars(
        select(Device).where(Device.site_id == site.id).order_by(Device.id)
    )
    every_second.service_interval_rounds = 2
    db.commit()

    def rounds() -> dict[str, int | None]:
        devices = as_technician.get(f"/api/sites/{site.id}/devices-for-visit").json()["devices"]
        return {d["serial_number"]: d["rounds_until_service"] for d in devices}

    def visit(*device_ids: int) -> None:
        r = as_technician.post(
            "/api/visits", json={"site_id": site.id, "treatments": [{"device_id": i} for i in device_ids]}
        )
        assert r.status_code == 201, r.text

    def weeks_pass(weeks: int) -> None:
        db.expire_all()
        for d in (every_second, every_round):
            d.last_treated_at = d.last_treated_at - timedelta(weeks=weeks)
        db.commit()

    assert rounds() == {every_second.serial_number: None, every_round.serial_number: None}
    visit(every_second.id, every_round.id)  # both treated today
    assert rounds() == {every_second.serial_number: 3, every_round.serial_number: 2}
    visit(every_round.id)  # an extra visit the same day does not bring a turn forward
    assert rounds()[every_second.serial_number] == 3

    weeks_pass(4)  # one round later: the every-second device was in the last round
    assert rounds() == {every_second.serial_number: 2, every_round.serial_number: 1}
    weeks_pass(4)  # two rounds later: both are due
    assert rounds() == {every_second.serial_number: 1, every_round.serial_number: 0}

    client.post("/api/auth/logout")
    login(make_employee(Role.OPERATIONS_MANAGER))
    listed = {d["serial_number"]: d for d in client.get("/api/devices", params={"site_id": site.id}).json()}
    assert listed[every_second.serial_number]["rounds_until_service"] == 1
    assert listed[every_second.serial_number]["next_service_date"] == today().isoformat()


def test_a_quarter_after_treating_everything_this_week(
    as_technician: TestClient, technician, make_site, db: Session, make_employee, login, client: TestClient
) -> None:
    """Everything is treated this week; then weeks go by. Each point in time checks what the manager's
    weekly recommendation lists, what the technician's visit report offers, and the work order's count."""
    from app.models import ServiceVisit

    site = make_site("אלפא", devices=3)
    every_round, every_2nd, every_3rd = db.scalars(
        select(Device).where(Device.site_id == site.id).order_by(Device.id)
    )
    every_2nd.service_interval_rounds, every_3rd.service_interval_rounds = 2, 3
    db.commit()
    serial = {every_round.id: "every_round", every_2nd.id: "every_2nd", every_3rd.id: "every_3rd"}

    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": site.id,
            "treatments": [{"device_id": d.id} for d in (every_round, every_2nd, every_3rd)],
        },
    )
    assert r.status_code == 201, r.text
    db.expire_all()  # the API wrote the treatment in its own session
    treated_at = {
        d.id: d.last_treated_at for d in db.scalars(select(Device).where(Device.site_id == site.id))
    }
    visit_at = db.scalar(select(ServiceVisit.completed_at))
    assert visit_at is not None

    manager = make_employee(Role.OPERATIONS_MANAGER)

    def go_to(weeks: float) -> None:
        """Move "now" `weeks` ahead by moving the treatment (and its visit) back."""
        shift = timedelta(days=round(weeks * 7))
        db.expire_all()
        for d in db.scalars(select(Device).where(Device.site_id == site.id)):
            d.last_treated_at = treated_at[d.id] - shift
        for v in db.scalars(select(ServiceVisit)):
            v.completed_at = visit_at - shift
            v.work_date = (visit_at - shift).date()
        db.commit()

    def manager_recommends() -> dict[str, int]:
        client.post("/api/auth/logout")
        login(manager)
        due = {s["site"]["name"]: s for s in client.get("/api/rounds/due").json()}
        listed = (
            {serial[d["id"]]: d["rounds_until_service"] for d in due["אלפא"]["devices"]}
            if "אלפא" in due
            else {}
        )
        client.post("/api/auth/logout")
        login(technician)
        return listed

    def technician_offered() -> tuple[set[str], set[str], int]:
        devices = client.get(f"/api/sites/{site.id}/devices-for-visit").json()["devices"]
        offered = {
            serial[d["id"]]
            for d in devices
            if d["rounds_until_service"] is None or d["rounds_until_service"] <= 1
        }
        apart = {serial[d["id"]] for d in devices} - offered
        sites = {s["name"]: s for s in client.get("/api/work-order/sites").json()}
        return offered, apart, sites["אלפא"]["due_count"]

    everything = {"every_round", "every_2nd", "every_3rd"}

    # This week, right after the treatment: nothing is due
    assert manager_recommends() == {}
    assert technician_offered() == (set(), everything, 0)

    # A fault visit a week later does not bring anything forward
    go_to(1)
    as_technician.post(
        "/api/visits",
        json={"site_id": site.id, "faults": [{"severity": "low", "description": "נזילה קלה"}]},
    )
    assert manager_recommends() == {}
    assert technician_offered()[0] == set()

    # 3 weeks on: the every-round device's date (4 weeks) is within the coming week
    go_to(3)
    assert manager_recommends() == {"every_round": 1}
    assert technician_offered() == ({"every_round"}, {"every_2nd", "every_3rd"}, 1)

    # 4 weeks on (the next round): the every-2nd device was in the previous round - not offered
    go_to(4)
    assert manager_recommends() == {"every_round": 1}
    assert technician_offered() == ({"every_round"}, {"every_2nd", "every_3rd"}, 1)

    # 8 weeks on, nothing treated since: the every-round device is late, the every-2nd one is due
    go_to(8)
    assert manager_recommends() == {"every_round": 0, "every_2nd": 1}
    assert technician_offered() == ({"every_round", "every_2nd"}, {"every_3rd"}, 2)

    # 12 weeks on: all three; the every-3rd one is just due
    go_to(12)
    assert manager_recommends() == {"every_round": -1, "every_2nd": 0, "every_3rd": 1}
    assert technician_offered() == (everything, set(), 3)
