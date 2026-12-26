"""Visit e-mail to site customers: content, delivery, the log and re-sending."""

import email
from pathlib import Path
from typing import ClassVar

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.enums import Role
from app.models import Device, EmailLog, SiteCustomer
from app.services import email as mail


def _visit(as_technician: TestClient, db: Session, site_id: int) -> int:
    devices = list(db.scalars(select(Device).where(Device.site_id == site_id).order_by(Device.id)))
    r = as_technician.post(
        "/api/visits", json={"site_id": site_id, "treatments": [{"device_id": devices[0].id}]}
    )
    assert r.status_code == 201, r.text
    return r.json()["visit_id"]


class FakeSMTP:
    sent: ClassVar[list[email.message.EmailMessage]] = []
    fail_for: ClassVar[set[str]] = set()

    def __init__(self, *args: object, **kwargs: object) -> None: ...
    def __enter__(self) -> "FakeSMTP":
        return self

    def __exit__(self, *args: object) -> None: ...
    def starttls(self, **kwargs: object) -> None: ...
    def login(self, user: str, password: str) -> None: ...

    def send_message(self, msg: email.message.EmailMessage) -> None:
        if any(addr in str(msg["To"]) for addr in self.fail_for):
            raise mail.smtplib.SMTPRecipientsRefused({})
        self.sent.append(msg)


@pytest.fixture
def smtp(monkeypatch: pytest.MonkeyPatch) -> type[FakeSMTP]:
    FakeSMTP.sent, FakeSMTP.fail_for = [], set()
    monkeypatch.setattr(mail.smtplib, "SMTP", FakeSMTP)
    settings = get_settings().model_copy(update={"smtp_host": "smtp.test", "smtp_from": "office@test.co.il"})
    monkeypatch.setattr("app.api.field.get_settings", lambda: settings)
    return FakeSMTP


def test_the_email_is_the_short_note_the_office_chose(
    as_technician: TestClient, make_site, db: Session, smtp: type[FakeSMTP]
) -> None:
    site = make_site("הדקל 2", city="גבעת הדמו", address="הדקל 2")
    db.add_all([SiteCustomer(site_id=site.id, name="דנה", email="dana@example.com")])
    db.commit()
    visit_id = _visit(as_technician, db, site.id)

    (msg,) = smtp.sent
    assert msg["Subject"].startswith("בדיקה ומילוי המכשירים בהדקל 2 - ")
    body = msg.get_body(("plain",)).get_content()
    assert body.splitlines() == [
        "היי דנה,",
        'היום בוצע ע"י ניחוח פלוס בדיקה ומילוי המכשירים שבאתר הדקל 2.',
        "יום נעים!",
    ]
    (entry,) = db.scalars(select(EmailLog).where(EmailLog.visit_id == visit_id))
    assert (entry.recipient_email, entry.status) == ("dana@example.com", "sent")


def test_failures_are_logged_and_only_they_are_resent(
    as_technician: TestClient, make_site, db: Session, smtp: type[FakeSMTP], make_employee, login, client
) -> None:
    site = make_site("אלפא")
    db.add_all(
        [
            SiteCustomer(site_id=site.id, name="דנה", email="dana@example.com"),
            SiteCustomer(site_id=site.id, name="רון", email="ron@example.com"),
        ]
    )
    db.commit()
    smtp.fail_for = {"ron@example.com"}
    r_visit = _visit(as_technician, db, site.id)
    assert len(smtp.sent) == 1

    client.post("/api/auth/logout")
    login(make_employee(Role.OPERATIONS_MANAGER))
    detail = client.get(f"/api/visits/{r_visit}").json()
    assert {(e["recipient_email"], e["status"]) for e in detail["emails"]} == {
        ("dana@example.com", "sent"),
        ("ron@example.com", "failed"),
    }

    smtp.fail_for = set()
    resent = client.post(f"/api/visits/{r_visit}/emails/resend").json()
    assert resent["sent"] == ["רון"]  # dana already had it
    assert [str(m["To"]) for m in smtp.sent][-1].endswith("<ron@example.com>")
    again = client.post(f"/api/visits/{r_visit}/emails/resend")
    assert again.status_code == 400  # everyone has it now


def test_without_a_mail_account_nothing_is_sent_but_it_is_recorded(
    as_technician: TestClient, make_site, db: Session
) -> None:
    site = make_site("אלפא")
    db.add(SiteCustomer(site_id=site.id, name="דנה", email="dana@example.com"))
    db.commit()
    r = as_technician.post(
        "/api/visits",
        json={
            "site_id": site.id,
            "treatments": [{"device_id": db.scalar(select(Device.id).where(Device.site_id == site.id))}],
        },
    ).json()
    assert r["email"]["configured"] is False
    (entry,) = db.scalars(select(EmailLog))
    assert entry.status == "not_configured"


def test_development_outbox_writes_eml_files(
    as_technician: TestClient, make_site, db: Session, tmp_path: Path
) -> None:
    site = make_site("אלפא")
    db.add(SiteCustomer(site_id=site.id, name="דנה", email="dana@example.com"))
    db.commit()
    visit_id = _visit(as_technician, db, site.id)
    settings = get_settings().model_copy(update={"email_dev_outbox": str(tmp_path)})
    mail.send_visit_emails(db, settings, visit_id)
    (eml,) = tmp_path.glob("*.eml")
    msg = email.message_from_bytes(eml.read_bytes(), policy=email.policy.default)
    assert "dana@example.com" in msg["To"]
    assert db.scalars(select(EmailLog.status).order_by(EmailLog.id)).all()[-1] == "dev_outbox"


def test_every_visit_emails_the_site_manager_without_the_faults(
    as_technician: TestClient, make_site, db: Session, smtp: type[FakeSMTP]
) -> None:
    site = make_site("אלפא", contact_person_name="משה", contact_person_email="moshe@example.com")
    # The manager also listed as a customer gets one e-mail
    db.add(SiteCustomer(site_id=site.id, name="משה כהן", email="MOSHE@example.com"))
    db.commit()
    r = as_technician.post(
        "/api/visits",
        json={"site_id": site.id, "faults": [{"severity": "low", "description": "שריטה סודית"}]},
    ).json()
    assert r["email"]["sent"] == ["משה"]
    (msg,) = smtp.sent
    body = msg.get_body(("plain",)).get_content()
    assert body.startswith("היי משה,") and "שבאתר אלפא" in body
    assert "שריטה" not in body and "תקלה" not in body


def test_brevo_api_sends_when_its_key_is_set(
    as_technician: TestClient, make_site, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json

    calls: list[dict] = []

    class Response:
        def __enter__(self) -> "Response":
            return self

        def __exit__(self, *args: object) -> None: ...

    def fake_urlopen(request, timeout: int) -> Response:  # type: ignore[no-untyped-def]
        calls.append(
            {"url": request.full_url, "key": request.get_header("Api-key"), **json.loads(request.data)}
        )
        return Response()

    monkeypatch.setattr(mail.urllib.request, "urlopen", fake_urlopen)
    settings = get_settings().model_copy(update={"brevo_api_key": "k-123", "smtp_from": "office@test.co.il"})
    monkeypatch.setattr("app.api.field.get_settings", lambda: settings)
    site = make_site("אלפא", contact_person_email="dana@example.com")
    _visit(as_technician, db, site.id)
    (call,) = calls
    assert call["url"] == mail.BREVO_URL and call["key"] == "k-123"
    assert call["to"] == [{"name": "מנהל/ת האתר", "email": "dana@example.com"}]
    assert call["sender"]["email"] == "office@test.co.il"
    # No name for the manager on the site card: just "היי,"
    assert call["textContent"].splitlines()[0] == "היי," and "שבאתר אלפא" in call["htmlContent"]
    assert db.scalar(select(EmailLog.status)) == "sent"


def test_no_email_when_the_site_has_no_one_to_tell(as_technician: TestClient, make_site, db: Session) -> None:
    site = make_site("אלפא")
    r = as_technician.post(
        "/api/visits", json={"site_id": site.id, "faults": [{"severity": "low", "description": "שריטה"}]}
    ).json()
    assert r["email"] is None
    assert db.scalar(select(EmailLog)) is None
