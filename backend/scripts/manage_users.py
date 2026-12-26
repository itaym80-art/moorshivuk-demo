"""User management from the command line - the only way users are created.

    uv run python -m scripts.manage_users create --name "ישראל ישראלי" --phone 0521234567 --role field_technician
    uv run python -m scripts.manage_users set-password --phone 0521234567
    uv run python -m scripts.manage_users deactivate --phone 0521234567
    uv run python -m scripts.manage_users activate --phone 0521234567
    uv run python -m scripts.manage_users list

Passwords are prompted for (never passed on the command line, so they stay out of
shell history). For automation, pipe it with --password-stdin.
"""

import argparse
import getpass
import sys

from sqlalchemy import delete, select

from app.db import SessionLocal
from app.enums import EmployeeStatus, Role
from app.models import Employee, UserSession
from app.security import hash_password, is_valid_israeli_phone, normalize_phone, validate_new_password


def _read_password(from_stdin: bool) -> str:
    if from_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        password = getpass.getpass("Password: ")
        if getpass.getpass("Repeat password: ") != password:
            sys.exit("Passwords do not match.")
    error = validate_new_password(password)
    if error:
        sys.exit(f"Rejected: password must be at least 8 characters and not trivial. ({error})")
    return password


def _find(db, phone: str) -> Employee:  # type: ignore[no-untyped-def]
    employee = db.scalar(select(Employee).where(Employee.phone == normalize_phone(phone)))
    if employee is None:
        sys.exit(f"No employee with phone {phone}.")
    return employee


def cmd_create(args: argparse.Namespace) -> None:
    if not is_valid_israeli_phone(args.phone):
        sys.exit("Invalid phone number (9-10 digits, starting with 0).")
    with SessionLocal() as db:
        phone = normalize_phone(args.phone)
        if db.scalar(select(Employee).where(Employee.phone == phone)):
            sys.exit("An employee with this phone already exists. Use set-password instead.")
        password = _read_password(args.password_stdin)
        employee = Employee(
            full_name=args.name.strip(),
            phone=phone,
            email=args.email,
            role=Role(args.role),
            assigned_area=args.area,
            password_hash=hash_password(password),
        )
        db.add(employee)
        db.commit()
        print(f"Created employee #{employee.id}: {employee.full_name} ({employee.role.value}).")


def cmd_set_password(args: argparse.Namespace) -> None:
    with SessionLocal() as db:
        employee = _find(db, args.phone)
        employee.password_hash = hash_password(_read_password(args.password_stdin))
        employee.failed_login_count = 0
        employee.locked_until = None
        # Changing the password signs the employee out everywhere
        db.execute(delete(UserSession).where(UserSession.employee_id == employee.id))
        db.commit()
        print(f"Password updated for {employee.full_name}.")


def cmd_set_status(args: argparse.Namespace, status: EmployeeStatus) -> None:
    with SessionLocal() as db:
        employee = _find(db, args.phone)
        employee.status = status
        if status == EmployeeStatus.INACTIVE:
            db.execute(delete(UserSession).where(UserSession.employee_id == employee.id))
        db.commit()
        print(f"{employee.full_name} is now {status.value}.")


def cmd_list(_: argparse.Namespace) -> None:
    with SessionLocal() as db:
        for e in db.scalars(select(Employee).order_by(Employee.id)):
            login = "yes" if e.password_hash else "no password"
            print(
                f"#{e.id:<4} {e.phone:<12} {e.role.value:<20} {e.status.value:<9} {login:<12} {e.full_name}"
            )


def main() -> None:
    # Hebrew names must print correctly on Windows consoles too
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)

    create = sub.add_parser("create", help="create an employee who can log in")
    create.add_argument("--name", required=True)
    create.add_argument("--phone", required=True)
    create.add_argument("--role", required=True, choices=[r.value for r in Role])
    create.add_argument("--email")
    create.add_argument("--area")
    create.add_argument("--password-stdin", action="store_true")
    create.set_defaults(func=cmd_create)

    setpw = sub.add_parser("set-password", help="set / reset an employee's password")
    setpw.add_argument("--phone", required=True)
    setpw.add_argument("--password-stdin", action="store_true")
    setpw.set_defaults(func=cmd_set_password)

    for name, status in (("deactivate", EmployeeStatus.INACTIVE), ("activate", EmployeeStatus.ACTIVE)):
        p = sub.add_parser(name)
        p.add_argument("--phone", required=True)
        p.set_defaults(func=lambda a, s=status: cmd_set_status(a, s))

    sub.add_parser("list").set_defaults(func=cmd_list)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
