"""Fill an empty database with made-up data: users, sites, devices and two years of visits and faults.

    DEMO_PASSWORD=... uv run python -m scripts.generate_demo_data

Faults are not random noise: each visit interval gets a fault probability from `fault_probability`,
so a model has something real to learn. A model trained on this data learns these rules only -
its scores say that the pipeline works, not that it predicts faults in the field.
"""

import math
import os
import random
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

from sqlalchemy import func, select

from app.db import SessionLocal, engine
from app.enums import (
    DeviceType,
    FaultSeverity,
    FaultStatus,
    Ladder,
    MaterialCategory,
    ReporterType,
    Role,
    VisitStatus,
    route_for_city,
)
from app.models import (
    Device,
    DeviceTreatmentRecord,
    Employee,
    Fault,
    RawMaterial,
    ServiceVisit,
    SiteCard,
)
from app.security import hash_password

SEED = 2003
SITES = 80
WEEKS = 104
CITIES = ["תל אביב", "חולון", "רמלה", "מודיעין", "נתניה", "פתח תקווה", "באר שבע", "ראשון לציון"]
KINDS = ["מגדל", "קניון", "מרכז", "בניין", "קמפוס", "מלון"]
NAMES = ["הארז", "האלון", "התמר", "הרימון", "הזית", "הברוש", "השקד", "הדקל", "התאנה", "האורן"]
SCENTS = ["לבנדר", "הדרים", "וניל", "ים", "תה ירוק"]


def fault_probability(
    age_days: int, gap_days: int, device_type: DeviceType, ladder: Ladder, recent_faults: int
) -> float:
    """Chance of a fault in the interval that ends at a visit."""
    score = (
        -4.6
        + 0.9 * min(age_days / 730, 3)  # old devices fail more
        + 0.05 * max(gap_days - 28, 0)  # late service
        + 0.6 * (device_type == DeviceType.AIR_PURIFIER)
        + 0.4 * (ladder == Ladder.LARGE)  # hard to reach, maintained less well
        + 0.9 * min(recent_faults, 3)  # a device that failed tends to fail again
    )
    return 1 / (1 + math.exp(-score))


def at_noon(day: date) -> datetime:
    return datetime.combine(day, time(9), tzinfo=UTC)


def main() -> None:
    name = engine.url.database or ""
    if not name.endswith(("_demo", "_test")) and os.environ.get("ALLOW_DEMO_SEED_ANY_DB") != "1":
        raise SystemExit("Refusing to run: the database name must end with '_demo' or '_test'.")
    password = os.environ.get("DEMO_PASSWORD")
    if not password or len(password) < 8:
        raise SystemExit("Set DEMO_PASSWORD (at least 8 characters) for the demo users.")

    rng = random.Random(SEED)  # noqa: S311 - reproducible demo data
    start = date.today() - timedelta(weeks=WEEKS)
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(SiteCard)):
            raise SystemExit("The database already has sites; use an empty one.")

        password_hash = hash_password(password)
        users = [
            Employee(full_name=full_name, phone=phone, email=None, role=role, password_hash=password_hash)
            for full_name, phone, role in [
                ("מנהלת הדגמה", "0500000001", Role.OPERATIONS_MANAGER),
                ("טכנאי הדגמה", "0500000002", Role.FIELD_TECHNICIAN),
                ("מייצר הדגמה", "0500000003", Role.PRODUCER),
                ("שיווק הדגמה", "0500000004", Role.MARKETING_MANAGER),
            ]
        ]
        scents = [
            RawMaterial(name=s, category=MaterialCategory.SCENT, quantity_on_hand=Decimal(200))
            for s in SCENTS
        ]
        db.add_all(users + scents)
        db.flush()
        technician = users[1]

        serial = 0
        faults = visits = 0
        for i in range(SITES):
            city = rng.choice(CITIES)
            site = SiteCard(
                name=f"{rng.choice(KINDS)} {rng.choice(NAMES)} {i + 1}",
                address=f"רחוב {rng.choice(NAMES)} {rng.randint(1, 120)}",
                city=city,
                route_group=route_for_city(city),
                scent_id=rng.choice(scents).id,
                ladder_required=rng.choices(list(Ladder), weights=[6, 2, 1, 1])[0],
                # A made-up link; some sites are left without one, as happens in real life
                waze_url=f"https://waze.com/ul?q=demo-{i + 1}" if i % 6 else None,
            )
            db.add(site)
            db.flush()

            devices = []
            for _ in range(rng.randint(1, 4)):
                serial += 1
                device = Device(
                    site_id=site.id,
                    serial_number=f"DEMO-{serial:05d}",
                    device_type=rng.choices(list(DeviceType), weights=[6, 3, 1])[0],
                    installation_date=start - timedelta(days=rng.randint(0, 1500)),
                    ladder_required=site.ladder_required,
                )
                devices.append(device)
            db.add_all(devices)
            db.flush()

            history: dict[int, list[date]] = {d.id: [] for d in devices}
            previous = start + timedelta(days=rng.randint(0, 27))
            while True:
                gap = max(14, int(rng.gauss(30, 6)))
                day = previous + timedelta(days=gap)
                if day >= date.today():
                    break
                visit = ServiceVisit(
                    site_id=site.id,
                    employee_id=technician.id,
                    work_date=day,
                    completed_at=at_noon(day),
                    status=VisitStatus.COMPLETED,
                )
                db.add(visit)
                db.flush()
                visits += 1
                for device in devices:
                    db.add(
                        DeviceTreatmentRecord(
                            visit_id=visit.id,
                            device_id=device.id,
                            quantity=Decimal(rng.randint(2, 10)) / 10,
                            treated_at=at_noon(day),
                        )
                    )
                    device.last_treated_at = at_noon(day)
                    recent = sum((day - d).days <= 180 for d in history[device.id])
                    age = (day - device.installation_date).days
                    if rng.random() < fault_probability(
                        age, gap, device.device_type, device.ladder_required, recent
                    ):
                        history[device.id].append(day)
                        faults += 1
                        # Faults of the last weeks are still waiting to be handled
                        is_open = (date.today() - day).days <= 21
                        db.add(
                            Fault(
                                site_id=site.id,
                                device_id=device.id,
                                visit_id=visit.id,
                                reported_by_id=technician.id,
                                reporter_type=ReporterType.FIELD_TECHNICIAN,
                                reported_at=at_noon(day),
                                severity=rng.choices(list(FaultSeverity), weights=[5, 3, 2])[0],
                                description="תקלה מדומה במכשיר",
                                status=FaultStatus.OPEN if is_open else FaultStatus.RESOLVED,
                                resolved_at=None if is_open else at_noon(day),
                                resolved_by_id=None if is_open else technician.id,
                                resolved_visit_id=None if is_open else visit.id,
                            )
                        )
                previous = day
        db.commit()
    print(f"{SITES} sites, {serial} devices, {visits} visits, {faults} faults")


if __name__ == "__main__":
    main()
