"""Login by phone + password, server-side sessions in an httpOnly cookie.
There is deliberately no sign-up endpoint: users are created by scripts/create_user.py."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import Field
from sqlalchemy import delete, select

from app.config import get_settings
from app.deps import CurrentEmployee, DbSession, get_current_session, utcnow
from app.enums import Role
from app.models import Employee, UserSession
from app.schemas.common import Schema
from app.security import (
    hash_password,
    hash_token,
    login_ip_limiter,
    new_session_token,
    normalize_phone,
    password_needs_rehash,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])

INVALID_CREDENTIALS = "מספר הטלפון או הסיסמה שגויים."


class LoginRequest(Schema):
    phone: str = Field(min_length=1, max_length=30)
    password: str = Field(min_length=1, max_length=200)


class Me(Schema):
    id: int
    full_name: str
    phone: str
    role: Role


def login_client_ip(request: Request) -> str:
    """The address the login throttle counts attempts by.

    In production the site is reached through Cloudflare (in front of Render), which sets
    CF-Connecting-IP to the real visitor and overwrites any value a visitor sends, so it cannot
    be faked. X-Forwarded-For (which uvicorn uses for request.client) keeps whatever the visitor
    put first in it - trusting it would let one person try passwords from endless made-up addresses."""
    cf = request.headers.get("cf-connecting-ip", "").strip()
    if cf:
        return cf
    return request.client.host if request.client else "unknown"


@router.post("/login", response_model=Me)
def login(body: LoginRequest, request: Request, response: Response, db: DbSession) -> Employee:
    settings = get_settings()
    client_ip = login_client_ip(request)
    if not login_ip_limiter.hit(client_ip, settings.login_ip_max_attempts_per_minute):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "יותר מדי ניסיונות התחברות. נסו שוב בעוד דקה.")

    now = utcnow()
    employee = db.scalar(select(Employee).where(Employee.phone == normalize_phone(body.phone)))

    if employee is not None and employee.locked_until is not None and employee.locked_until > now:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "החשבון ננעל זמנית בעקבות ניסיונות התחברות כושלים. נסו שוב מאוחר יותר.",
        )

    # Always run a hash verification, so an unknown phone takes as long as a wrong password
    password_ok = verify_password(employee.password_hash if employee else None, body.password)

    if employee is None or not password_ok:
        if employee is not None:
            employee.failed_login_count += 1
            if employee.failed_login_count >= settings.login_max_failures:
                employee.locked_until = now + timedelta(minutes=settings.login_lockout_minutes)
                employee.failed_login_count = 0
            db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, INVALID_CREDENTIALS)

    if not employee.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "המשתמש אינו פעיל. יש לפנות למנהל.")

    if employee.password_hash and password_needs_rehash(employee.password_hash):
        employee.password_hash = hash_password(body.password)
    employee.failed_login_count = 0
    employee.locked_until = None
    employee.last_login_at = now

    token = new_session_token()
    expires = now + timedelta(hours=settings.session_ttl_hours)
    db.add(
        UserSession(
            token_hash=hash_token(token),
            employee_id=employee.id,
            expires_at=expires,
            last_seen_at=now,
            user_agent=(request.headers.get("user-agent") or "")[:300],
        )
    )
    # Housekeeping: drop this employee's expired sessions
    db.execute(
        delete(UserSession).where(UserSession.employee_id == employee.id, UserSession.expires_at <= now)
    )
    db.commit()

    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="lax",
        path="/",
    )
    return employee


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, db: DbSession, session: UserSession = Depends(get_current_session)) -> None:
    db.delete(session)
    db.commit()
    settings = get_settings()
    response.delete_cookie(
        settings.session_cookie_name, path="/", secure=settings.secure_cookies, httponly=True, samesite="lax"
    )


@router.get("/me", response_model=Me)
def me(employee: CurrentEmployee) -> Employee:
    return employee
