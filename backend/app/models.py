"""ORM models: DB-generated keys, snake_case names, real foreign keys and audit timestamps."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, TimestampMixin
from app.enums import (
    BillingCycle,
    ContractStatus,
    DeviceType,
    EmailStatus,
    EmployeeStatus,
    FaultSeverity,
    FaultStatus,
    GeographicArea,
    Ladder,
    MaterialCategory,
    MaterialUnit,
    ReporterType,
    Role,
    RoundStatus,
    RouteGroup,
    SiteStatus,
    VehicleStatus,
    VisitStatus,
)


def enum_column[E: StrEnum](enum_cls: type[E], name: str) -> SAEnum:
    """Store a StrEnum by value as VARCHAR with a CHECK constraint (no native PG enum)."""
    return SAEnum(
        enum_cls,
        name=name,
        native_enum=False,
        create_constraint=True,
        length=30,
        values_callable=lambda e: [m.value for m in e],
        validate_strings=True,
    )


# ---------------------------------------------------------------------------
# People & auth
# ---------------------------------------------------------------------------


class Employee(TimestampMixin, Base):
    __tablename__ = "employee"

    id: Mapped[int] = mapped_column(primary_key=True)
    full_name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str | None] = mapped_column(String(254), unique=True)
    phone: Mapped[str] = mapped_column(String(20), unique=True)  # normalized digits only
    role: Mapped[Role] = mapped_column(enum_column(Role, "role"))
    assigned_area: Mapped[str | None] = mapped_column(String(50))
    start_date: Mapped[date] = mapped_column(Date, server_default=func.current_date())
    status: Mapped[EmployeeStatus] = mapped_column(
        enum_column(EmployeeStatus, "status"), default=EmployeeStatus.ACTIVE
    )
    # NULL = no password set yet; the employee cannot log in until one is set by script
    password_hash: Mapped[str | None] = mapped_column(String(255))
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # How this user arranged the home squares; NULL = never arranged (D34)
    home_layout: Mapped[dict[str, list[str] | None] | None] = mapped_column(JSONB(none_as_null=True))

    @property
    def is_active(self) -> bool:
        return self.status == EmployeeStatus.ACTIVE


class UserSession(Base):
    """Server-side login session. Only a SHA-256 of the cookie token is stored."""

    __tablename__ = "user_session"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("employee.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    user_agent: Mapped[str | None] = mapped_column(String(300))

    employee: Mapped[Employee] = relationship()


# ---------------------------------------------------------------------------
# Inventory & logistics
# ---------------------------------------------------------------------------


class RawMaterial(TimestampMixin, Base):
    """A material in stock. Materials of category 'scent' are the scents sites and devices use."""

    __tablename__ = "raw_material"
    __table_args__ = (
        Index("uq_raw_material_name_lower", func.lower(text("name")), unique=True),
        CheckConstraint("quantity_on_hand >= 0", name="quantity_non_negative"),
        CheckConstraint(
            "alert_threshold_urgent BETWEEN 0 AND 100 AND alert_threshold_first_warning BETWEEN 0 AND 100",
            name="thresholds_percent",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(50))
    category: Mapped[MaterialCategory] = mapped_column(
        enum_column(MaterialCategory, "category"), default=MaterialCategory.SCENT
    )
    unit: Mapped[MaterialUnit] = mapped_column(enum_column(MaterialUnit, "unit"), default=MaterialUnit.LITERS)
    # Percentage of safe_maximum_stock below which stock is flagged
    alert_threshold_first_warning: Mapped[int] = mapped_column(Integer, default=25)
    alert_threshold_urgent: Mapped[int] = mapped_column(Integer, default=10)
    safe_minimum_stock: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal(0))
    safe_maximum_stock: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal(1000))
    quantity_on_hand: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal(0))


class Vehicle(TimestampMixin, Base):
    __tablename__ = "vehicle"
    __table_args__ = (CheckConstraint("capacity > 0", name="capacity_positive"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    plate_number: Mapped[str] = mapped_column(String(20), unique=True)
    capacity: Mapped[Decimal] = mapped_column(Numeric(10, 2))  # liters
    last_maintenance_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[VehicleStatus] = mapped_column(
        enum_column(VehicleStatus, "status"), default=VehicleStatus.AVAILABLE
    )


# ---------------------------------------------------------------------------
# Sites & devices
# ---------------------------------------------------------------------------


class SiteCard(TimestampMixin, Base):
    __tablename__ = "site_card"
    __table_args__ = (Index("uq_site_card_name_lower", func.lower(text("name")), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    # Street address without the city (None for a site known only by its city / place name)
    address: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str] = mapped_column(String(80), index=True)
    # Position in the company's geographic route; sites are listed in this order everywhere.
    # Set by dragging sites in the sites screen; a new site goes to the end.
    route_order: Mapped[int] = mapped_column(
        Integer, index=True, server_default=text("nextval('site_route_order_seq')")
    )
    # Which of the company's routes (work days) the site is on; within a route, route_order
    # Sites sharing a name here are visited together in this order even when the route is done
    # in reverse (e.g. sites in one complex that can only be done one way round)
    fixed_order_group: Mapped[str | None] = mapped_column(String(50))
    route_group: Mapped[RouteGroup] = mapped_column(
        enum_column(RouteGroup, "route_group"),
        default=RouteGroup.CENTER,
        server_default=RouteGroup.CENTER.value,
    )
    geographic_area: Mapped[GeographicArea] = mapped_column(
        enum_column(GeographicArea, "geographic_area"), default=GeographicArea.CENTRAL
    )
    contact_person_name: Mapped[str | None] = mapped_column(String(50))
    contact_person_phone: Mapped[str | None] = mapped_column(String(20))
    # The contact's job, e.g. "מנהל", "מנהל תחזוקה" or anything typed in ("אחר")
    contact_person_role: Mapped[str | None] = mapped_column(String(50))
    # An optional second contact at the site
    second_contact_name: Mapped[str | None] = mapped_column(String(50))
    second_contact_phone: Mapped[str | None] = mapped_column(String(20))
    second_contact_role: Mapped[str | None] = mapped_column(String(50))
    # The site manager's e-mail: told about every documented visit at the site
    contact_person_email: Mapped[str | None] = mapped_column(String(254))
    scent_id: Mapped[int] = mapped_column(ForeignKey("raw_material.id", ondelete="RESTRICT"), index=True)
    access_instructions: Mapped[str | None] = mapped_column(Text)
    status: Mapped[SiteStatus] = mapped_column(enum_column(SiteStatus, "status"), default=SiteStatus.ACTIVE)
    ladder_required: Mapped[Ladder] = mapped_column(
        enum_column(Ladder, "ladder_required"), default=Ladder.NONE
    )
    waze_url: Mapped[str | None] = mapped_column(String(300))
    # Something to take along for this site (e.g. a key) - listed when loading for a round
    load_equipment: Mapped[str | None] = mapped_column(String(300))
    # Part of the general treatment round. Off = a site someone else takes care of: not chosen
    # by itself in a new round nor added by the route shortcuts (it can still be added by hand)
    in_general_round: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    photo_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("photo.id", ondelete="SET NULL"))

    @property
    def full_address(self) -> str:
        """Street and city as one line, e.g. "הדקל 2, גבעת הדמו"."""
        return ", ".join(part for part in (self.address, self.city) if part)

    scent: Mapped[RawMaterial] = relationship()
    devices: Mapped[list["Device"]] = relationship(back_populates="site", order_by="Device.id")
    customers: Mapped[list["SiteCustomer"]] = relationship(
        back_populates="site", cascade="all, delete-orphan", order_by="SiteCustomer.name"
    )


class SiteCustomer(Base):
    """Another person linked to a site (besides its manager): emailed when a visit there is documented."""

    __tablename__ = "site_customer"
    __table_args__ = (
        Index("uq_site_customer_site_email", text("site_id"), func.lower(text("email")), unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("site_card.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(254))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    site: Mapped[SiteCard] = relationship(back_populates="customers")


class Device(TimestampMixin, Base):
    __tablename__ = "device"
    __table_args__ = (
        CheckConstraint("service_interval_rounds IN (1, 2, 3)", name="service_interval_allowed"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Nullable: a device can exist without being installed at a site
    site_id: Mapped[int | None] = mapped_column(ForeignKey("site_card.id", ondelete="RESTRICT"), index=True)
    serial_number: Mapped[str] = mapped_column(String(50), unique=True)
    device_type: Mapped[DeviceType] = mapped_column(
        enum_column(DeviceType, "device_type"), default=DeviceType.SCENT_STANDARD
    )
    installation_date: Mapped[date] = mapped_column(Date)
    last_treated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    location: Mapped[str | None] = mapped_column(String(200))  # where on the site
    # NULL = the site's scent
    scent_id: Mapped[int | None] = mapped_column(ForeignKey("raw_material.id", ondelete="RESTRICT"))
    ladder_required: Mapped[Ladder] = mapped_column(
        enum_column(Ladder, "ladder_required"), default=Ladder.NONE
    )
    # Treated every Nth round (1 = every round, 2 = every second, 3 = every third): due again
    # N visits to its site after its last treatment
    service_interval_rounds: Mapped[int] = mapped_column(Integer, default=1, server_default="1")

    site: Mapped[SiteCard | None] = relationship(back_populates="devices")
    scent: Mapped[RawMaterial | None] = relationship()

    @property
    def effective_scent(self) -> RawMaterial | None:
        if self.scent is not None:
            return self.scent
        return self.site.scent if self.site is not None else None


# ---------------------------------------------------------------------------
# Field work
# ---------------------------------------------------------------------------


class ServiceVisit(TimestampMixin, Base):
    """A visit at a site. A work-order stop is a PLANNED visit with a route_order on
    its work_date; documenting it turns that same row into a COMPLETED visit."""

    __tablename__ = "service_visit"
    __table_args__ = (
        Index("ix_service_visit_employee_work_date", "employee_id", "work_date"),
        CheckConstraint(
            "(status <> 'completed') OR (completed_at IS NOT NULL)", name="completed_has_timestamp"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("site_card.id", ondelete="RESTRICT"), index=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("employee.id", ondelete="RESTRICT"))
    work_date: Mapped[date] = mapped_column(Date)  # the business day of the visit
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[VisitStatus] = mapped_column(
        enum_column(VisitStatus, "status"), default=VisitStatus.PLANNED
    )
    route_order: Mapped[int | None] = mapped_column(Integer)  # NULL = outside a work order
    # Set by the phone that documented the visit, so a report re-sent after a dropped
    # connection (offline work) is recognised instead of saved twice
    client_ref: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), unique=True)
    notes: Mapped[str | None] = mapped_column(Text)

    site: Mapped[SiteCard] = relationship()
    employee: Mapped[Employee] = relationship()
    treatments: Mapped[list["DeviceTreatmentRecord"]] = relationship(
        back_populates="visit", cascade="all, delete-orphan"
    )
    faults: Mapped[list["Fault"]] = relationship(back_populates="visit", foreign_keys="Fault.visit_id")
    emails: Mapped[list["EmailLog"]] = relationship(
        back_populates="visit", cascade="all, delete-orphan", order_by="EmailLog.id"
    )
    # Faults (reported earlier) that the technician marked as handled during this visit
    resolved_faults: Mapped[list["Fault"]] = relationship(
        back_populates="resolved_visit", foreign_keys="Fault.resolved_visit_id"
    )


class EmailLog(Base):
    """One e-mail about a visit to one recipient (the site manager or a linked customer), and what became of it."""

    __tablename__ = "email_log"

    id: Mapped[int] = mapped_column(primary_key=True)
    visit_id: Mapped[int] = mapped_column(ForeignKey("service_visit.id", ondelete="CASCADE"), index=True)
    recipient_name: Mapped[str] = mapped_column(String(100))
    recipient_email: Mapped[str] = mapped_column(String(254))
    subject: Mapped[str] = mapped_column(String(300))
    status: Mapped[EmailStatus] = mapped_column(enum_column(EmailStatus, "status"))
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    visit: Mapped[ServiceVisit] = relationship(back_populates="emails")


class DeviceTreatmentRecord(Base):
    __tablename__ = "device_treatment_record"
    __table_args__ = (UniqueConstraint("visit_id", "device_id", name="uq_treatment_visit_device"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    visit_id: Mapped[int] = mapped_column(ForeignKey("service_visit.id", ondelete="CASCADE"), index=True)
    device_id: Mapped[int] = mapped_column(ForeignKey("device.id", ondelete="RESTRICT"), index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal(0))  # liters filled
    treated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    notes: Mapped[str | None] = mapped_column(Text)
    photo_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("photo.id", ondelete="SET NULL"))

    visit: Mapped[ServiceVisit] = relationship(back_populates="treatments")
    device: Mapped[Device] = relationship()


class FaultPart(Base):
    """What a fault is in (device, transformer, bottle, ...): a list the staff manage themselves.
    A part used by past faults is hidden (is_active=False) rather than deleted."""

    __tablename__ = "fault_part"
    __table_args__ = (Index("uq_fault_part_name_lower", func.lower(text("name")), unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(50))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class FaultFaultPart(Base):
    __tablename__ = "fault_fault_part"

    fault_id: Mapped[int] = mapped_column(ForeignKey("fault.id", ondelete="CASCADE"), primary_key=True)
    part_id: Mapped[int] = mapped_column(ForeignKey("fault_part.id", ondelete="RESTRICT"), primary_key=True)


class Fault(TimestampMixin, Base):
    __tablename__ = "fault"
    __table_args__ = (Index("ix_fault_status_severity", "status", "severity"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("site_card.id", ondelete="RESTRICT"), index=True)
    device_id: Mapped[int | None] = mapped_column(ForeignKey("device.id", ondelete="SET NULL"))
    visit_id: Mapped[int | None] = mapped_column(ForeignKey("service_visit.id", ondelete="SET NULL"))
    reported_by_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    reporter_type: Mapped[ReporterType] = mapped_column(
        enum_column(ReporterType, "reporter_type"), default=ReporterType.FIELD_TECHNICIAN
    )
    reported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    severity: Mapped[FaultSeverity] = mapped_column(enum_column(FaultSeverity, "severity"))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[FaultStatus] = mapped_column(enum_column(FaultStatus, "status"), default=FaultStatus.OPEN)
    resolution: Mapped[str | None] = mapped_column(Text)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    # The visit in which the fault was handled (None = still open, or resolved outside a visit)
    resolved_visit_id: Mapped[int | None] = mapped_column(
        ForeignKey("service_visit.id", ondelete="SET NULL"), index=True
    )
    photo_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("photo.id", ondelete="SET NULL"))

    site: Mapped[SiteCard] = relationship()
    device: Mapped[Device | None] = relationship()
    visit: Mapped[ServiceVisit | None] = relationship(back_populates="faults", foreign_keys=[visit_id])
    resolved_visit: Mapped[ServiceVisit | None] = relationship(
        back_populates="resolved_faults", foreign_keys=[resolved_visit_id]
    )
    reported_by: Mapped[Employee | None] = relationship(foreign_keys=[reported_by_id])
    resolved_by: Mapped[Employee | None] = relationship(foreign_keys=[resolved_by_id])
    parts: Mapped[list[FaultPart]] = relationship(
        secondary="fault_fault_part", order_by="FaultPart.id", lazy="selectin"
    )


# ---------------------------------------------------------------------------
# Rounds (load recommendations)
# ---------------------------------------------------------------------------


class LoadRecommendation(Base):
    """A round: one service date, the sites it visits and what to load."""

    __tablename__ = "load_recommendation"

    id: Mapped[int] = mapped_column(primary_key=True)
    service_date: Mapped[date] = mapped_column(Date, index=True)
    status: Mapped[RoundStatus] = mapped_column(
        enum_column(RoundStatus, "status"), default=RoundStatus.PENDING_REVIEW
    )
    approved_by_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notes: Mapped[str | None] = mapped_column(Text)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    # Who does the round: approving it puts its sites on this technician's work order for the date
    technician_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    approved_by: Mapped[Employee | None] = relationship(foreign_keys=[approved_by_id])
    technician: Mapped[Employee | None] = relationship(foreign_keys=[technician_id])
    items: Mapped[list["LoadItem"]] = relationship(
        back_populates="recommendation", cascade="all, delete-orphan", order_by="LoadItem.id"
    )
    sites: Mapped[list[SiteCard]] = relationship(
        secondary="load_recommendation_site",
        order_by="(SiteCard.route_order, SiteCard.id)",  # geographic order
    )


class LoadItem(Base):
    __tablename__ = "load_item"
    __table_args__ = (
        UniqueConstraint("load_id", "material_id", name="uq_load_item_load_material"),
        CheckConstraint("recommended_quantity >= 0", name="recommended_non_negative"),
        CheckConstraint("actual_quantity IS NULL OR actual_quantity >= 0", name="actual_non_negative"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    load_id: Mapped[int] = mapped_column(ForeignKey("load_recommendation.id", ondelete="CASCADE"), index=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("raw_material.id", ondelete="RESTRICT"), index=True)
    recommended_quantity: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    actual_quantity: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))  # set at approval
    note: Mapped[str | None] = mapped_column(String(300))

    recommendation: Mapped[LoadRecommendation] = relationship(back_populates="items")
    material: Mapped[RawMaterial] = relationship()


class LoadRecommendationSite(Base):
    __tablename__ = "load_recommendation_site"

    load_id: Mapped[int] = mapped_column(
        ForeignKey("load_recommendation.id", ondelete="CASCADE"), primary_key=True
    )
    site_id: Mapped[int] = mapped_column(ForeignKey("site_card.id", ondelete="RESTRICT"), primary_key=True)


# ---------------------------------------------------------------------------
# Contracts
# ---------------------------------------------------------------------------


class Contract(TimestampMixin, Base):
    __tablename__ = "contract"
    __table_args__ = (
        CheckConstraint("end_date > start_date", name="dates_ordered"),
        CheckConstraint("monthly_fee > 0", name="fee_positive"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    site_id: Mapped[int] = mapped_column(ForeignKey("site_card.id", ondelete="RESTRICT"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    monthly_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    billing_cycle: Mapped[BillingCycle] = mapped_column(
        enum_column(BillingCycle, "billing_cycle"), default=BillingCycle.MONTHLY
    )
    service_terms: Mapped[str | None] = mapped_column(Text)
    renewal_terms: Mapped[str | None] = mapped_column(Text)
    status: Mapped[ContractStatus] = mapped_column(
        enum_column(ContractStatus, "status"), default=ContractStatus.ACTIVE
    )
    renewed_from_id: Mapped[int | None] = mapped_column(ForeignKey("contract.id", ondelete="SET NULL"))

    site: Mapped[SiteCard] = relationship()


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------


class Photo(Base):
    """An uploaded photo (re-encoded JPEG, metadata stripped). Stored in the DB for now;
    see docs/decisions.md (O7) for moving to object storage."""

    __tablename__ = "photo"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    content_type: Mapped[str] = mapped_column(String(50))
    data: Mapped[bytes] = mapped_column(LargeBinary)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    size_bytes: Mapped[int] = mapped_column(Integer)
    uploaded_by_id: Mapped[int | None] = mapped_column(ForeignKey("employee.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
