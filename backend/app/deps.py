"""Request dependencies: DB session, the signed-in employee, role guards, business clock."""

from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.enums import Role
from app.models import Employee, UserSession
from app.security import hash_token

DbSession = Annotated[Session, Depends(get_db)]

# Refresh last_seen_at at most this often, so not every request writes
_TOUCH_INTERVAL = timedelta(minutes=5)


def utcnow() -> datetime:
    return datetime.now(UTC)


def today() -> date:
    """The current business day in the company's timezone."""
    return datetime.now(get_settings().tz).date()


def get_current_session(request: Request, db: DbSession) -> UserSession:
    token = request.cookies.get(get_settings().session_cookie_name)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "נדרשת התחברות.")
    session = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    now = utcnow()
    if session is None or session.expires_at <= now:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "פג תוקף ההתחברות. יש להתחבר מחדש.")
    # An employee made inactive loses access immediately, even mid-session
    if not session.employee.is_active:
        db.delete(session)
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "המשתמש אינו פעיל.")
    if now - session.last_seen_at > _TOUCH_INTERVAL:
        session.last_seen_at = now
        db.commit()
    return session


def get_current_employee(session: Annotated[UserSession, Depends(get_current_session)]) -> Employee:
    return session.employee


CurrentEmployee = Annotated[Employee, Depends(get_current_employee)]


def require_roles(*roles: Role) -> Callable[[Employee], Employee]:
    """Dependency that allows only the given roles."""

    def guard(employee: CurrentEmployee) -> Employee:
        if employee.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "אין הרשאה לפעולה זו.")
        return employee

    return guard


OperationsManager = Annotated[Employee, Depends(require_roles(Role.OPERATIONS_MANAGER))]
FieldTechnician = Annotated[Employee, Depends(require_roles(Role.FIELD_TECHNICIAN))]
FieldOrOperations = Annotated[
    Employee, Depends(require_roles(Role.FIELD_TECHNICIAN, Role.OPERATIONS_MANAGER))
]
InventoryStaff = Annotated[Employee, Depends(require_roles(Role.PRODUCER, Role.OPERATIONS_MANAGER))]
ContractStaff = Annotated[Employee, Depends(require_roles(Role.MARKETING_MANAGER, Role.OPERATIONS_MANAGER))]


def not_found(what: str = "הפריט") -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} לא נמצא.")


def conflict(message: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, message)


def bad_request(message: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, message)
