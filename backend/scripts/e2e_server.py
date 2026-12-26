"""Server for the Playwright end-to-end tests (frontend/e2e).

Resets a dedicated database, seeds known test data and serves the API plus the built
frontend (frontend/dist) on one origin, like production:

    uv run python -m scripts.e2e_server [--port 8001]

The database comes from E2E_DATABASE_URL (env var or backend/.env) and its name must end
with '_e2e' - it is wiped on every start. The seeded users and their password are test-only.
"""

import argparse
import os
from datetime import date
from decimal import Decimal
from pathlib import Path

from dotenv import dotenv_values

_BACKEND = Path(__file__).resolve().parent.parent

# Test-only credentials, mirrored in frontend/e2e/fixtures.ts
PASSWORD = "E2e-Test-Pass-1"  # noqa: S105 - test-only, for the throwaway e2e database
USERS = {
    "operations_manager": ("0500000101", "מנהל בדיקות"),
    "field_technician": ("0500000102", "טכנאי בדיקות"),
    "producer": ("0500000103", "יצרן בדיקות"),
    "marketing_manager": ("0500000104", "שיווק בדיקות"),
}


def _configure_env() -> str:
    url = os.environ.get("E2E_DATABASE_URL") or dotenv_values(_BACKEND / ".env").get("E2E_DATABASE_URL")
    if not url:
        raise SystemExit("E2E_DATABASE_URL is not set (env var or backend/.env)")
    if not url.rsplit("/", 1)[-1].endswith("_e2e"):
        raise SystemExit("Refusing to run: the e2e database name must end with '_e2e' (it is wiped)")
    # Must be set before the app (and its engine) is imported
    os.environ["DATABASE_URL"] = url
    os.environ["ENVIRONMENT"] = "test"
    os.environ["SMTP_HOST"] = ""
    os.environ["LOGIN_IP_MAX_ATTEMPTS_PER_MINUTE"] = "1000"  # every test logs in from 127.0.0.1
    return url


def _reset_and_seed(url: str) -> None:
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text

    from app.db import SessionLocal, engine
    from app.enums import Ladder, MaterialCategory, Role, RouteGroup, SiteStatus
    from app.models import Device, Employee, RawMaterial, SiteCard, SiteCustomer
    from app.security import hash_password

    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    cfg = Config(str(_BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(_BACKEND / "migrations"))
    cfg.attributes["url"] = url
    cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")

    with SessionLocal() as db:
        password_hash = hash_password(PASSWORD)
        for role, (phone, name) in USERS.items():
            db.add(Employee(full_name=name, phone=phone, role=Role(role), password_hash=password_hash))
        lavender = RawMaterial(name="לבנדר", category=MaterialCategory.SCENT, quantity_on_hand=Decimal(20))
        vanilla = RawMaterial(name="וניל", category=MaterialCategory.SCENT, quantity_on_hand=Decimal(20))
        db.add_all([lavender, vanilla])
        db.flush()
        # Listed in id order (the geographic route order)
        sites = [
            ("קניון הבדיקות", "רחוב הבדיקה 1", "תל אביב", 3, Ladder.SMALL),
            ("מגדל הדוגמה", "שדרות הדוגמה 5", "רמת גן", 2, Ladder.NONE),
            ("בית ספר ניסוי", "רחוב הניסוי 9", "חולון", 1, Ladder.NONE),
        ]
        for i, (name, address, city, device_count, ladder) in enumerate(sites, start=1):
            site = SiteCard(
                name=name,
                address=address,
                city=city,
                # The second site is on the Netanya / Petah Tikva / Kiryat Ono route (a separate day)
                route_group=RouteGroup.SHARON if i == 2 else RouteGroup.CENTER,
                # The first site needs a key - listed when loading for a round
                load_equipment="מפתח לחדר הדחסן" if i == 1 else None,
                access_instructions="נכנסים דרך כניסת הספקים.\nקוד לדלת: 1234#." if i == 1 else None,
                scent_id=lavender.id,
                status=SiteStatus.ACTIVE,
                ladder_required=ladder,
                contact_person_name="איש קשר",
                contact_person_phone="0501234567",
            )
            db.add(site)
            db.flush()
            if i == 1:  # a customer to e-mail after a treatment (no mail account in e2e: recorded only)
                db.add(SiteCustomer(site_id=site.id, name="לקוח בדיקות", email="customer@example.com"))
            for n in range(1, device_count + 1):
                db.add(
                    Device(
                        site_id=site.id,
                        serial_number=f"E2E-{i}-{n}",
                        location=f"קומה {n}",
                        installation_date=date(2026, 1, 1),
                        # One device per first site needs a different ladder (shown in the site lists)
                        ladder_required=Ladder.LARGE if (i == 1 and n == 1) else ladder,
                    )
                )
        db.commit()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()
    url = _configure_env()
    _reset_and_seed(url)

    import uvicorn

    uvicorn.run("app.main:app", host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
