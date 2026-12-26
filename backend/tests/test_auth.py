from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.enums import EmployeeStatus, Role
from app.main import app
from tests.conftest import PASSWORD


def test_login_sets_httponly_cookie_and_me_works(client: TestClient, make_employee) -> None:
    employee = make_employee(Role.FIELD_TECHNICIAN, phone="0521234567")
    # Phone can be typed with dashes / international prefix
    response = client.post("/api/auth/login", json={"phone": "+972-52-123-4567", "password": PASSWORD})
    assert response.status_code == 200
    assert response.json()["role"] == "field_technician"
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie
    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json()["id"] == employee.id


def test_wrong_password_and_unknown_phone_give_the_same_error(client: TestClient, make_employee) -> None:
    make_employee(phone="0520000001")
    wrong = client.post("/api/auth/login", json={"phone": "0520000001", "password": "nope-nope"})
    unknown = client.post("/api/auth/login", json={"phone": "0529999999", "password": "nope-nope"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_account_locks_after_repeated_failures(client: TestClient, make_employee) -> None:
    employee = make_employee()
    for _ in range(5):
        client.post("/api/auth/login", json={"phone": employee.phone, "password": "wrong-password"})
    locked = client.post("/api/auth/login", json={"phone": employee.phone, "password": PASSWORD})
    assert locked.status_code == 429


def test_inactive_employee_cannot_log_in(client: TestClient, make_employee) -> None:
    employee = make_employee(status=EmployeeStatus.INACTIVE)
    response = client.post("/api/auth/login", json={"phone": employee.phone, "password": PASSWORD})
    assert response.status_code == 403


def test_employee_without_password_cannot_log_in(client: TestClient, make_employee) -> None:
    employee = make_employee(password=None)
    response = client.post("/api/auth/login", json={"phone": employee.phone, "password": "anything-at-all"})
    assert response.status_code == 401


def test_deactivation_ends_an_existing_session(client: TestClient, make_employee, login, db: Session) -> None:
    employee = make_employee()
    login(employee)
    employee.status = EmployeeStatus.INACTIVE
    db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_logout_revokes_the_session(client: TestClient, make_employee, login) -> None:
    login(make_employee())
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_unauthenticated_requests_are_rejected(client: TestClient) -> None:
    assert client.get("/api/sites").status_code == 401
    assert client.get("/api/work-order").status_code == 401


def test_state_changing_requests_need_the_csrf_header(make_employee) -> None:
    employee = make_employee()
    with TestClient(app) as bare:
        response = bare.post("/api/auth/login", json={"phone": employee.phone, "password": PASSWORD})
        assert response.status_code == 403


def test_there_is_no_signup_endpoint(client: TestClient) -> None:
    assert client.post("/api/auth/register", json={}).status_code in (404, 405)


def test_roles_are_enforced_server_side(make_employee, login, client: TestClient) -> None:
    login(make_employee(Role.FIELD_TECHNICIAN))
    assert client.get("/api/sites").status_code == 403
    assert client.get("/api/rounds").status_code == 403
    assert client.get("/api/materials").status_code == 403
    assert client.get("/api/contracts").status_code == 403
    assert client.get("/api/work-order").status_code == 200


def test_producer_and_marketing_scopes(make_employee, login, client: TestClient) -> None:
    login(make_employee(Role.PRODUCER))
    assert client.get("/api/materials").status_code == 200
    assert client.get("/api/contracts").status_code == 403
    client.post("/api/auth/logout")
    login(make_employee(Role.MARKETING_MANAGER))
    assert client.get("/api/contracts").status_code == 200
    assert client.get("/api/materials").status_code == 403


def test_login_throttle_counts_the_real_visitor_not_a_made_up_forwarded_address(
    client, make_employee, monkeypatch
) -> None:
    from app.config import get_settings

    settings = get_settings().model_copy(update={"login_ip_max_attempts_per_minute": 3})
    monkeypatch.setattr("app.api.auth.get_settings", lambda: settings)
    statuses = [
        client.post(
            "/api/auth/login",
            json={"phone": f"05000000{i:02d}", "password": "wrong-password"},
            headers={"CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": f"10.0.0.{i}"},
        ).status_code
        for i in range(4)
    ]
    assert statuses == [401, 401, 401, 429]  # a new X-Forwarded-For each time does not help
    other = client.post(
        "/api/auth/login",
        json={"phone": "0500000099", "password": "wrong-password"},
        headers={"CF-Connecting-IP": "203.0.113.8"},
    )
    assert other.status_code == 401  # another visitor is not blocked


def test_home_layout_is_kept_per_user(as_manager: TestClient) -> None:
    url = "/api/dashboard/operations/layout"
    assert as_manager.get(url).json() == {"layout": None}

    layout = {"figures": ["faults", "sites"], "tiles": None}
    assert as_manager.put(url, json=layout).status_code == 204
    assert as_manager.get(url).json() == {"layout": layout}

    # A reset is remembered too, so an old browser copy does not bring the order back
    assert as_manager.put(url, json={}).status_code == 204
    assert as_manager.get(url).json() == {"layout": {"figures": None, "tiles": None}}


def test_home_layout_is_for_the_operations_manager(as_technician: TestClient) -> None:
    assert as_technician.get("/api/dashboard/operations/layout").status_code == 403
    assert as_technician.put("/api/dashboard/operations/layout", json={}).status_code == 403
