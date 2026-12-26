"""Faults report (D32).

Over a period of whole months: every fault reported in it and every fault still open (whenever it
was reported), with how long it was open or took to handle; the typical time to handle (median, by
severity, with a total row); and the parts that fail most. Written as explicit SQL on purpose.

Days are counted by Israel calendar days: times are stored in UTC, so they are turned into Israel
wall-clock time (AT TIME ZONE) before taking the date. 0 = handled the same day.
"""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.deps import utcnow
from app.enums import FaultSeverity, FaultStatus, ReporterType
from app.services.untreated import month_bounds

REPEAT_WITHIN = timedelta(days=30)  # a fault this soon after the previous one was handled: it came back
STALE_DAYS = 14  # open longer than this: flagged

# (1) f: every fault up to the end of the period, with three computed columns:
#     - days_open: Israel calendar days from the report to its handling (or to now, if open).
#     - same_place_count: a window COUNT with FILTER - how many faults the same device (or the
#       site in general: device_id NULL is a group of its own in PARTITION BY) had *in the period*,
#       while the window itself spans all of its history.
#     - prev_resolved_at: LAG - when the previous fault in the same place was handled.
# (2) The faults of the period plus the ones still open, with their names joined in; came_back
#     compares the report with the handling of the previous fault. The parts of each fault are
#     folded into one text with string_agg in a correlated sub-query.
# Order: open first - urgent first, then the oldest; then the handled, latest handled first.
LIST_SQL = text(
    """
    WITH f AS (
        SELECT f.*,
               CAST(COALESCE(f.resolved_at, CAST(:now AS timestamptz)) AT TIME ZONE CAST(:tz AS text) AS date)
                 - CAST(f.reported_at AT TIME ZONE CAST(:tz AS text) AS date) AS days_open,
               COUNT(*) FILTER (WHERE f.reported_at >= CAST(:since AS timestamptz))
                 OVER (PARTITION BY f.site_id, f.device_id) AS same_place_count,
               LAG(f.resolved_at)
                 OVER (PARTITION BY f.site_id, f.device_id ORDER BY f.reported_at, f.id) AS prev_resolved_at
        FROM fault f
        WHERE f.reported_at < CAST(:until AS timestamptz)
    )
    SELECT f.id,
           f.site_id,
           s.name AS site_name,
           s.city,
           d.serial_number AS device_serial,
           f.severity,
           f.status,
           f.description,
           f.resolution,
           f.reporter_type,
           rb.full_name AS reported_by,
           xb.full_name AS resolved_by,
           f.reported_at,
           f.resolved_at,
           f.resolved_visit_id IS NOT NULL AND f.resolved_visit_id = f.visit_id AS handled_on_the_spot,
           f.days_open,
           f.same_place_count,
           COALESCE(f.reported_at - f.prev_resolved_at <= CAST(:repeat_within AS interval), false) AS came_back,
           (SELECT string_agg(p.name, ', ' ORDER BY p.name)
              FROM fault_fault_part ffp JOIN fault_part p ON p.id = ffp.part_id
             WHERE ffp.fault_id = f.id) AS parts
    FROM f
    JOIN site_card s ON s.id = f.site_id
    LEFT JOIN device d ON d.id = f.device_id
    LEFT JOIN employee rb ON rb.id = f.reported_by_id
    LEFT JOIN employee xb ON xb.id = f.resolved_by_id
    WHERE f.reported_at >= CAST(:since AS timestamptz) OR f.status IN ('open', 'in_progress')
    ORDER BY f.status IN ('open', 'in_progress') DESC,
             CASE WHEN f.status IN ('open', 'in_progress') AND f.severity = 'urgent' THEN 0 ELSE 1 END,
             CASE WHEN f.status IN ('open', 'in_progress') THEN f.reported_at END,
             f.resolved_at DESC,
             f.id
    """
)

# The time to handle the faults handled in the period, by severity. percentile_cont(0.5) is the
# median - one fault left open for two months pulls an average far up, not the median. ROLLUP adds
# a total row (severity NULL) to the rows of each severity, in the same query.
HANDLING_SQL = text(
    """
    WITH handled AS (
        SELECT f.severity,
               CAST(f.resolved_at AT TIME ZONE CAST(:tz AS text) AS date)
                 - CAST(f.reported_at AT TIME ZONE CAST(:tz AS text) AS date) AS days
        FROM fault f
        WHERE f.resolved_at >= CAST(:since AS timestamptz) AND f.resolved_at < CAST(:until AS timestamptz)
    )
    SELECT severity,
           COUNT(*) AS handled,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY days) AS median_days,
           ROUND(AVG(days), 1) AS avg_days
    FROM handled
    GROUP BY ROLLUP (severity)
    """
)

# The parts of the faults reported in the period: a fault in two parts counts for each. Through the
# many-to-many table; a fault with no part comes out of the LEFT JOINs with p.name NULL.
PARTS_SQL = text(
    """
    SELECT p.name AS part,
           COUNT(*) AS faults,
           COUNT(*) FILTER (WHERE f.resolved_at IS NOT NULL) AS handled,
           ROUND(AVG(CAST(f.resolved_at AT TIME ZONE CAST(:tz AS text) AS date)
                     - CAST(f.reported_at AT TIME ZONE CAST(:tz AS text) AS date)), 1) AS avg_days
    FROM fault f
    LEFT JOIN fault_fault_part ffp ON ffp.fault_id = f.id
    LEFT JOIN fault_part p ON p.id = ffp.part_id
    WHERE f.reported_at >= CAST(:since AS timestamptz) AND f.reported_at < CAST(:until AS timestamptz)
    GROUP BY p.name
    ORDER BY faults DESC, p.name NULLS LAST
    """
)


def months_between(start: str, end: str) -> list[str]:
    """Every YYYY-MM from `start` to `end`, both included."""
    first = int(start[:4]) * 12 + int(start[5:7]) - 1
    last = int(end[:4]) * 12 + int(end[5:7]) - 1
    return [f"{n // 12:04d}-{n % 12 + 1:02d}" for n in range(first, last + 1)]


@dataclass
class FaultRow:
    id: int
    site_id: int
    site_name: str
    city: str
    device_serial: str | None
    severity: FaultSeverity
    status: FaultStatus
    description: str
    resolution: str | None
    reporter_type: ReporterType
    reported_by: str | None
    resolved_by: str | None
    reported_at: datetime
    resolved_at: datetime | None
    handled_on_the_spot: bool
    days_open: int  # to its handling, or to today if still open
    same_place_count: int  # faults in the same place (device / the site in general) in the period
    came_back: bool  # within REPEAT_WITHIN of the handling of the previous one there
    parts: str | None

    @property
    def is_open(self) -> bool:
        return self.status in (FaultStatus.OPEN, FaultStatus.IN_PROGRESS)

    @property
    def recurring(self) -> bool:
        return self.same_place_count >= 2 or self.came_back


@dataclass
class Handling:
    severity: FaultSeverity | None  # None = all of them (the ROLLUP row)
    handled: int
    median_days: float | None
    avg_days: float | None


@dataclass
class PartRow:
    part: str | None  # None: no part given
    faults: int
    handled: int
    avg_days: float | None


@dataclass
class FaultsReport:
    start_month: str
    end_month: str
    months: list[str]
    start: date
    end: date
    cutoff: date
    faults: list[FaultRow]  # reported in the period, and every one still open
    reported_count: int  # reported in the period
    handling: list[Handling]  # by severity, then the total (severity None)
    parts: list[PartRow]

    @property
    def total(self) -> Handling:
        return next(h for h in self.handling if h.severity is None)


def _num(value: object) -> float | None:
    return None if value is None else float(value)  # type: ignore[arg-type]


def faults_report(db: Session, start_month: str, end_month: str, day: date) -> FaultsReport:
    """`start_month` <= `end_month`, not after `day`'s month; `day` is today."""
    tz = get_settings().tz
    start = month_bounds(start_month)[0]
    end = month_bounds(end_month)[1]
    cutoff = min(end, day)
    params = {
        "tz": str(tz),
        "now": utcnow(),
        "since": datetime.combine(start, time(), tzinfo=tz),
        "until": datetime.combine(cutoff + timedelta(days=1), time(), tzinfo=tz),
        "repeat_within": REPEAT_WITHIN,
    }
    faults = [
        FaultRow(
            **{
                **row,
                "severity": FaultSeverity(row["severity"]),
                "status": FaultStatus(row["status"]),
                "reporter_type": ReporterType(row["reporter_type"]),
            }
        )
        for row in db.execute(LIST_SQL, params).mappings()
    ]
    handling = [
        Handling(
            severity=FaultSeverity(r["severity"]) if r["severity"] else None,
            handled=r["handled"],
            median_days=_num(r["median_days"]),
            avg_days=_num(r["avg_days"]),
        )
        for r in db.execute(HANDLING_SQL, params).mappings()
    ]
    if not any(h.severity is None for h in handling):  # nothing handled: ROLLUP returns no rows
        handling.append(Handling(None, 0, None, None))
    parts = [
        PartRow(part=r["part"], faults=r["faults"], handled=r["handled"], avg_days=_num(r["avg_days"]))
        for r in db.execute(PARTS_SQL, params).mappings()
    ]
    return FaultsReport(
        start_month,
        end_month,
        months_between(start_month, end_month),
        start,
        end,
        cutoff,
        faults,
        sum(f.reported_at >= params["since"] for f in faults),  # type: ignore[operator]
        handling,
        parts,
    )


def open_fault_counts(db: Session, site_ids: list[int] | None = None) -> dict[int, int]:
    """Open faults per site - a reminder there is something to handle there."""
    sql = "SELECT site_id, COUNT(*) FROM fault WHERE status IN ('open', 'in_progress')"
    params: dict[str, object] = {}
    if site_ids is not None:
        sql += " AND site_id = ANY(:ids)"
        params["ids"] = list(site_ids)
    rows = db.execute(text(sql + " GROUP BY site_id"), params).all()
    return {site_id: count for site_id, count in rows}
