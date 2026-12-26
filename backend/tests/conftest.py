"""Test setup: a dedicated Postgres database, migrated once, wiped between tests."""

import os
from collections.abc import Callable, Iterator
from decimal import Decimal
from pathlib import Path

import pytest
from dotenv import dotenv_values

_BACKEND = Path(__file__).resolve().parent.parent
_test_url = os.environ.get("TEST_DATABASE_URL") or dotenv_values(_BACKEND / ".env").get("TEST_DATABASE_URL")
if not _test_url:
    raise RuntimeError("TEST_DATABASE_URL is not set (env var or backend/.env)")
if not _test_url.rsplit("/", 1)[-1].endswith("_test"):
    raise RuntimeError("Refusing to run: the test database name must end with '_test' (it is wiped)")

# Must be set before the app (and its engine) is imported
os.environ["DATABASE_URL"] = _test_url
os.environ["SMTP_HOST"] = ""
os.environ["ENVIRONMENT"] = "test"

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.enums import MaterialCategory, Role, SiteStatus  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Device, Employee, RawMaterial, SiteCard, Vehicle  # noqa: E402
from app.security import hash_password, login_ip_limiter  # noqa: E402

PASSWORD = "Correct-Horse-9"


@pytest.fixture(scope="session", autouse=True)
def _migrated_db() -> Iterator[None]:
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    cfg = Config(str(_BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(_BACKEND / "migrations"))
    cfg.attributes["url"] = _test_url
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")
    yield


@pytest.fixture(autouse=True)
def _clean_tables() -> Iterator[None]:
    yield
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    login_ip_limiter.reset()


@pytest.fixture
def db() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app, headers={"X-Requested-With": "fetch"}) as c:
        yield c


EmployeeFactory = Callable[..., Employee]


@pytest.fixture
def make_employee(db: Session) -> EmployeeFactory:
    counter = iter(range(1, 1000))

    def factory(
        role: Role = Role.OPERATIONS_MANAGER, *, password: str | None = PASSWORD, **kw: object
    ) -> Employee:
        n = next(counter)
        employee = Employee(
            full_name=kw.pop("full_name", f"עובד {n}"),
            phone=kw.pop("phone", f"05000000{n:02d}"),
            email=kw.pop("email", f"user{n}@example.com"),
            role=role,
            password_hash=hash_password(password) if password else None,
            **kw,
        )
        db.add(employee)
        db.commit()
        return employee

    return factory


@pytest.fixture
def login(client: TestClient) -> Callable[[Employee], TestClient]:
    def do_login(employee: Employee, password: str = PASSWORD) -> TestClient:
        response = client.post("/api/auth/login", json={"phone": employee.phone, "password": password})
        assert response.status_code == 200, response.text
        return client

    return do_login


@pytest.fixture
def as_manager(make_employee: EmployeeFactory, login: Callable[[Employee], TestClient]) -> TestClient:
    return login(make_employee(Role.OPERATIONS_MANAGER))


@pytest.fixture
def technician(make_employee: EmployeeFactory) -> Employee:
    return make_employee(Role.FIELD_TECHNICIAN, full_name="טכנאי בדיקה")


@pytest.fixture
def as_technician(technician: Employee, login: Callable[[Employee], TestClient]) -> TestClient:
    return login(technician)


@pytest.fixture
def scent(db: Session) -> RawMaterial:
    material = RawMaterial(name="לבנדר", category=MaterialCategory.SCENT, quantity_on_hand=Decimal(10))
    db.add(material)
    db.commit()
    return material


@pytest.fixture
def make_site(db: Session, scent: RawMaterial) -> Callable[..., SiteCard]:
    def factory(name: str, devices: int = 2, **kw: object) -> SiteCard:
        site = SiteCard(
            name=name,
            address=kw.pop("address", f"רחוב {name} 1"),
            city=kw.pop("city", "תל אביב"),
            scent_id=scent.id,
            status=SiteStatus.ACTIVE,
            **kw,
        )
        db.add(site)
        db.flush()
        for i in range(devices):
            db.add(Device(site_id=site.id, serial_number=f"{name}-{i + 1}", installation_date="2026-01-01"))
        db.commit()
        return site

    return factory


@pytest.fixture
def vehicle(db: Session) -> Vehicle:
    v = Vehicle(plate_number="12-345-67", capacity=Decimal(500))
    db.add(v)
    db.commit()
    return v
