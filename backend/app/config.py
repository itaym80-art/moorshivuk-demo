"""Application settings, read from environment variables / backend/.env."""

from functools import lru_cache
from zoneinfo import ZoneInfo

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # postgresql+psycopg://user:password@host:5432/dbname
    database_url: str

    # "development" | "production". Production forces secure cookies.
    environment: str = "development"

    @field_validator("database_url")
    @classmethod
    def _use_psycopg3(cls, url: str) -> str:
        # Hosts such as Render hand out postgres:// or postgresql://; this app uses psycopg 3
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix) :]
        return url

    # Business day boundaries (work order "today", visit history periods)
    timezone: str = "Asia/Jerusalem"

    # Session cookie
    session_cookie_name: str = "ms_session"
    session_ttl_hours: int = 12
    cookie_secure: bool | None = None  # default: True in production

    # Brute-force protection
    login_max_failures: int = 5
    login_lockout_minutes: int = 15
    login_ip_max_attempts_per_minute: int = 20

    # Browser origins allowed to call the API (only needed when the frontend
    # is served from a different origin than the API).
    cors_origins: list[str] = Field(default_factory=list)

    # Uploaded photos
    photo_max_upload_mb: int = 12
    photo_max_side_px: int = 1600

    # Outgoing mail (visit notification to the site manager and customers). Either an e-mail API
    # key (Brevo - works from hosts that block SMTP, like Render's free plan) or an SMTP server.
    # SMTP_FROM is the sender address in both cases. Neither set = disabled.
    brevo_api_key: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_from_name: str = "ניחוח פלוס"
    smtp_starttls: bool = True
    # Development: with no mail account, write each e-mail as an .eml file to this folder to look at
    email_dev_outbox: str = ""

    # Built frontend (served by the API in production for a single same-origin deploy)
    frontend_dist: str = "../frontend/dist"

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def secure_cookies(self) -> bool:
        return self.is_production if self.cookie_secure is None else self.cookie_secure

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    @property
    def email_configured(self) -> bool:
        return bool(self.smtp_from and self.brevo_api_key) or self.smtp_configured

    @property
    def smtp_configured(self) -> bool:
        # A user name without its password is an account not finished being set up
        return bool(self.smtp_host and self.smtp_from and (not self.smtp_user or self.smtp_password))


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
