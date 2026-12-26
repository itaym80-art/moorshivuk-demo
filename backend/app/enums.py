"""Domain enumerations. Values are stored as text (CHECK-constrained) in the DB."""

from enum import StrEnum


class Role(StrEnum):
    OPERATIONS_MANAGER = "operations_manager"
    FIELD_TECHNICIAN = "field_technician"
    PRODUCER = "producer"
    MARKETING_MANAGER = "marketing_manager"


class EmployeeStatus(StrEnum):
    ACTIVE = "active"
    INACTIVE = "inactive"


class SiteStatus(StrEnum):
    ACTIVE = "active"
    INACTIVE = "inactive"
    ARCHIVED = "archived"


class GeographicArea(StrEnum):
    NORTH = "north"
    CENTRAL = "central"
    SOUTH = "south"


class RouteGroup(StrEnum):
    """The company's fixed routes: each is done on its own day, in its own site order."""

    CENTER = "center"  # Modiin, Ramla, Be'er Yaakov, Rishon LeZion, Holon, Givatayim, Tel Aviv
    SHARON = "sharon"  # Netanya, Petah Tikva, Kiryat Ono
    SOUTH = "south"  # Be'er Sheva


# Cities of each route other than the center (a site in any other city belongs to the center route)
ROUTE_CITIES = {
    RouteGroup.SHARON: ("נתניה", "פתח תקווה", "גבעת הדמו"),
    RouteGroup.SOUTH: ("באר שבע",),
}


def route_for_city(city: str) -> "RouteGroup":
    for group, cities in ROUTE_CITIES.items():
        if city.strip() in cities:
            return group
    return RouteGroup.CENTER


class Ladder(StrEnum):
    NONE = "none"
    SMALL = "small"
    LARGE = "large"
    ON_SITE = "on_site"


class DeviceType(StrEnum):
    SCENT_STANDARD = "scent_standard"
    SCENT_PREMIUM = "scent_premium"
    AIR_PURIFIER = "air_purifier"


class VisitStatus(StrEnum):
    PLANNED = "planned"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class EmailStatus(StrEnum):
    SENT = "sent"
    FAILED = "failed"
    NOT_CONFIGURED = "not_configured"  # no mail account set up - nothing was sent
    DEV_OUTBOX = "dev_outbox"  # development: written to a local folder instead of sent


class FaultSeverity(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    URGENT = "urgent"


class FaultStatus(StrEnum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    RESOLVED = "resolved"
    CLOSED = "closed"


OPEN_FAULT_STATUSES = (FaultStatus.OPEN, FaultStatus.IN_PROGRESS)


class ReporterType(StrEnum):
    FIELD_TECHNICIAN = "field_technician"
    CUSTOMER = "customer"


class MaterialCategory(StrEnum):
    SCENT = "scent"
    CLEANING_AGENT = "cleaning_agent"
    PRESERVATIVE = "preservative"


class MaterialUnit(StrEnum):
    LITERS = "liters"
    KILOGRAMS = "kilograms"
    UNITS = "units"


class VehicleStatus(StrEnum):
    AVAILABLE = "available"
    IN_SERVICE = "in_service"
    MAINTENANCE = "maintenance"


class RoundStatus(StrEnum):
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    IN_TRANSIT = "in_transit"
    COMPLETED = "completed"


class ContractStatus(StrEnum):
    ACTIVE = "active"
    PENDING_RENEWAL = "pending_renewal"
    EXPIRED = "expired"
    CANCELLED = "cancelled"


class BillingCycle(StrEnum):
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    ANNUAL = "annual"
