"""Visit e-mail to the site manager and the customers linked to a site, after every documented
visit there: a short note that the site's devices were checked and filled (faults stay internal).

One message per recipient (each sees only their own address). Every message is recorded in
`email_log` with its outcome, so the office can see who was told and re-send failures. A
failed send never undoes the visit - it is saved before any mail goes out.

Sending goes through the Brevo e-mail API (BREVO_API_KEY) or an SMTP server (SMTP_HOST). With
neither, nothing is sent; in development EMAIL_DEV_OUTBOX can name a folder where each message
is written as an .eml file to open and check."""

import html
import json
import logging
import smtplib
import ssl
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime
from email.headerregistry import Address
from email.message import EmailMessage
from pathlib import Path

from sqlalchemy.orm import Session, selectinload

from app.config import Settings
from app.enums import EmailStatus
from app.models import Device, DeviceTreatmentRecord, EmailLog, ServiceVisit, SiteCard

log = logging.getLogger(__name__)


# A site manager with no name on the site card: logged by this name, greeted with just "היי,"
MANAGER_FALLBACK_NAME = "מנהל/ת האתר"


@dataclass
class Recipient:
    name: str
    email: str


@dataclass
class TreatedDevice:
    serial_number: str
    location: str | None


@dataclass
class VisitEmail:
    """What the customer is told about the visit."""

    site_name: str
    site_address: str
    visited_at: datetime  # local time
    technician: str
    devices: list[TreatedDevice]

    @property
    def subject(self) -> str:
        return f"בדיקה ומילוי המכשירים ב{self.site_name} - {self.visited_at:%d.%m.%Y}"


@dataclass
class EmailResult:
    configured: bool
    sent: list[str] = field(default_factory=list)  # recipient names
    failures: list[str] = field(default_factory=list)  # "email: reason"


def build_visit_message(settings: Settings, content: VisitEmail, to: Recipient) -> EmailMessage:
    """The short update the office chose: hello, the site's devices were checked and filled today."""
    msg = EmailMessage()
    msg["Subject"] = content.subject
    msg["From"] = Address(settings.smtp_from_name, addr_spec=settings.smtp_from or "no-reply@localhost")
    msg["To"] = Address(to.name, addr_spec=to.email)
    hello = f"היי {to.name}," if to.name != MANAGER_FALLBACK_NAME else "היי,"
    # A visit documented offline and sent later says its date rather than "today"
    today = datetime.now(content.visited_at.tzinfo).date()
    when = "היום" if content.visited_at.date() == today else f"ב-{content.visited_at:%d.%m.%Y}"
    line = f'{when} בוצע ע"י ניחוח פלוס בדיקה ומילוי המכשירים שבאתר {content.site_name}.'
    msg.set_content("\n".join([hello, line, "יום נעים!"]))
    e = html.escape
    msg.add_alternative(
        '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;color:#222;line-height:1.6">'
        f"<p>{e(hello)}<br>{e(line)}<br>יום נעים!</p></div>",
        subtype="html",
    )
    return msg


def site_recipients(site: SiteCard) -> list[Recipient]:
    """Who is told about visits to the site: its manager, then its linked customers (each address once)."""
    people = []
    if site.contact_person_email:
        people.append(Recipient(site.contact_person_name or MANAGER_FALLBACK_NAME, site.contact_person_email))
    people += [Recipient(c.name, c.email) for c in site.customers]
    seen: set[str] = set()
    unique = []
    for person in people:
        if person.email.lower() not in seen:
            seen.add(person.email.lower())
            unique.append(person)
    return unique


def visit_email(db: Session, settings: Settings, visit_id: int) -> tuple[VisitEmail, list[Recipient]]:
    """The message about a documented visit, and who to send it to."""
    visit = db.get(
        ServiceVisit,
        visit_id,
        options=[
            selectinload(ServiceVisit.site).selectinload(SiteCard.customers),
            selectinload(ServiceVisit.employee),
            selectinload(ServiceVisit.treatments).selectinload(DeviceTreatmentRecord.device),
        ],
    )
    assert visit is not None and visit.completed_at is not None
    treated: list[Device] = sorted((t.device for t in visit.treatments), key=lambda d: d.id)
    content = VisitEmail(
        site_name=visit.site.name,
        site_address=visit.site.full_address,
        visited_at=visit.completed_at.astimezone(settings.tz),
        technician=visit.employee.full_name,
        devices=[TreatedDevice(d.serial_number, d.location) for d in treated],
    )
    return content, site_recipients(visit.site)


def send_visit_emails(
    db: Session, settings: Settings, visit_id: int, only: set[str] | None = None
) -> EmailResult:
    """Sends the visit e-mail to the site's manager and customers (or only to the addresses in
    `only`) and records each outcome in email_log."""
    content, recipients = visit_email(db, settings, visit_id)
    if only is not None:
        recipients = [r for r in recipients if r.email.lower() in only]
    result = EmailResult(configured=settings.email_configured)
    outcomes = _deliver(settings, content, recipients)
    for r, (status, error) in zip(recipients, outcomes, strict=True):
        db.add(
            EmailLog(
                visit_id=visit_id,
                recipient_name=r.name,
                recipient_email=r.email,
                subject=content.subject,
                status=status,
                error=error,
            )
        )
        if status == EmailStatus.SENT:
            result.sent.append(r.name)
        elif status == EmailStatus.FAILED:
            result.failures.append(f"{r.email}: {error}")
    db.commit()
    return result


def _deliver(
    settings: Settings, content: VisitEmail, recipients: list[Recipient]
) -> list[tuple[EmailStatus, str | None]]:
    if not recipients:
        return []
    if settings.brevo_api_key and settings.smtp_from:
        return [_send_brevo(settings, build_visit_message(settings, content, r), r) for r in recipients]
    if not settings.smtp_configured:
        if settings.email_dev_outbox:
            return [_write_outbox(settings, content, r) for r in recipients]
        return [(EmailStatus.NOT_CONFIGURED, None)] * len(recipients)
    outcomes: list[tuple[EmailStatus, str | None]] = []
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as client:
            if settings.smtp_starttls:
                client.starttls(context=ssl.create_default_context())
            if settings.smtp_user:
                client.login(settings.smtp_user, settings.smtp_password)
            for r in recipients:
                try:
                    client.send_message(build_visit_message(settings, content, r))
                    outcomes.append((EmailStatus.SENT, None))
                except (smtplib.SMTPException, ValueError) as exc:
                    log.warning("Visit email failed: %s", exc)
                    outcomes.append((EmailStatus.FAILED, str(exc)[:500]))
    except (smtplib.SMTPException, OSError) as exc:
        log.warning("SMTP connection failed: %s", exc)
        outcomes.extend((EmailStatus.FAILED, str(exc)[:500]) for _ in recipients[len(outcomes) :])
    return outcomes


BREVO_URL = "https://api.brevo.com/v3/smtp/email"


def _send_brevo(settings: Settings, msg: EmailMessage, to: Recipient) -> tuple[EmailStatus, str | None]:
    """Sends one message through the Brevo e-mail API (HTTPS, so it works where SMTP is blocked)."""
    text_part, html_part = msg.get_body(("plain",)), msg.get_body(("html",))
    payload = {
        "sender": {"name": settings.smtp_from_name, "email": settings.smtp_from},
        "to": [{"name": to.name, "email": to.email}],
        "subject": str(msg["Subject"]),
        "textContent": text_part.get_content() if text_part else "",
        "htmlContent": html_part.get_content() if html_part else "",
    }
    request = urllib.request.Request(
        BREVO_URL,
        data=json.dumps(payload).encode(),
        headers={
            "api-key": settings.brevo_api_key,
            "content-type": "application/json",
            "accept": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20):  # noqa: S310
            return EmailStatus.SENT, None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:300]
        log.warning("Visit email via Brevo failed: %s %s", exc.code, detail)
        return EmailStatus.FAILED, f"{exc.code}: {detail}"
    except OSError as exc:  # also URLError
        log.warning("Visit email via Brevo failed: %s", exc)
        return EmailStatus.FAILED, str(exc)[:500]


def _write_outbox(settings: Settings, content: VisitEmail, to: Recipient) -> tuple[EmailStatus, str | None]:
    folder = Path(settings.email_dev_outbox)
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    safe = "".join(c if c.isalnum() else "_" for c in to.email)
    (folder / f"{stamp}-{safe}.eml").write_bytes(bytes(build_visit_message(settings, content, to)))
    return EmailStatus.DEV_OUTBOX, None
