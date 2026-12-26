"""FastAPI application: routers, error translation, security middleware, SPA hosting."""

from pathlib import Path
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.api import (
    admin,
    auth,
    contracts,
    dashboard,
    devices,
    fault_parts,
    faults,
    field,
    materials,
    photos,
    reports,
    rounds,
    sites,
)
from app.config import get_settings
from app.db import SessionLocal

settings = get_settings()

app = FastAPI(
    title="ScentOps API",
    version="0.1.0",
    docs_url=None if settings.is_production else "/api/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/api/openapi.json",
)

for module in (
    auth,
    dashboard,
    sites,
    devices,
    materials,
    field,
    faults,
    fault_parts,
    rounds,
    reports,
    contracts,
    photos,
    admin,
):
    app.include_router(module.router, prefix="/api")


# ---------------------------------------------------------------------------- errors

_MESSAGES = {
    "missing": "שדה חובה.",
    "string_too_short": "שדה חובה.",
    "too_short": "יש לבחור לפחות פריט אחד.",
    "string_too_long": "הטקסט ארוך מדי (עד {max_length} תווים).",
    "too_long": "יותר מדי פריטים.",
    "greater_than_equal": "הערך חייב להיות לפחות {ge}.",
    "greater_than": "הערך חייב להיות גדול מ-{gt}.",
    "less_than_equal": "הערך חייב להיות לכל היותר {le}.",
    "decimal_max_places": "עד {decimal_places} ספרות אחרי הנקודה.",
    "decimal_parsing": "יש להזין מספר תקין.",
    "int_parsing": "יש להזין מספר שלם.",
    "date_from_datetime_parsing": "תאריך לא תקין.",
    "date_parsing": "תאריך לא תקין.",
    "enum": "ערך לא תקין.",
    "value_error": "{error}",
}


def _translate(error: dict[str, Any]) -> str:
    template = _MESSAGES.get(error["type"])
    if template is None:
        return "ערך לא תקין."
    ctx = {k: v for k, v in (error.get("ctx") or {}).items()}
    if error["type"] == "value_error":
        message = str(ctx.get("error", ""))
        # Our own validators raise Hebrew messages; library ones (e.g. e-mail) are English
        if "email" in message.lower() or "@" in message:
            return "כתובת מייל לא תקינה (לדוגמה name@company.co.il)."
        return message.removeprefix("Value error, ") or "ערך לא תקין."
    try:
        return template.format(**ctx)
    except (KeyError, IndexError):
        return template


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    fields: dict[str, str] = {}
    general: list[str] = []
    for error in exc.errors():
        loc = [str(p) for p in error["loc"] if p not in ("body", "query", "path")]
        message = _translate(error)
        if loc:
            fields.setdefault(".".join(loc), message)
        else:
            general.append(message)
    summary = general[0] if general else "יש לתקן את השדות המסומנים."
    return JSONResponse(status_code=422, content={"detail": {"message": summary, "fields": fields}})


# ---------------------------------------------------------------------------- middleware

_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class SecurityMiddleware(BaseHTTPMiddleware):
    """CSRF guard + security headers.

    The session cookie is SameSite=Lax; on top of that, every state-changing API call
    must carry X-Requested-With, which a cross-site form or image cannot send."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        if (
            request.method in _UNSAFE_METHODS
            and request.url.path.startswith("/api/")
            and request.headers.get("x-requested-with") != "fetch"
        ):
            return JSONResponse(status_code=403, content={"detail": "בקשה לא מורשית."})
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(self), geolocation=(), microphone=()")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        if settings.is_production:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response


app.add_middleware(SecurityMiddleware)
if settings.cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-Requested-With"],
    )


@app.get("/api/health", include_in_schema=False)
def health() -> dict[str, str]:
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.get("/api/ping", include_in_schema=False)
def ping() -> dict[str, str]:
    # Keep-alive for the free host: wakes the API without waking the database
    return {"status": "ok"}


# ---------------------------------------------------------------------------- SPA hosting

_dist = (Path(__file__).resolve().parent.parent / settings.frontend_dist).resolve()
if (_dist / "index.html").is_file():
    if (_dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> Response:
        if path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "לא נמצא."})
        candidate = (_dist / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(_dist):
            return FileResponse(candidate)
        # index.html must not be cached, so new deploys are picked up
        return FileResponse(_dist / "index.html", headers={"Cache-Control": "no-cache"})
