"""Per-device treatment schedule, by time: a round is 4 weeks. A device is treated every round,
every second round or every third round - so 4, 8 or 12 weeks after its last treatment.
Extra visits in between (e.g. for a fault) do not bring its turn forward.

next_service_date = last treatment + interval x 4 weeks.

rounds_until_service, counted from a day (normally today):
     1  due now - its date falls by the end of the coming week (or up to 3 weeks late)
     2  due in the next round (about 4 weeks on), 3 in the one after, ...
  <= 0  overdue by a round or more (1 - value rounds late)
  None  never treated
"""

import math
from collections.abc import Iterable
from datetime import date, datetime, timedelta

from app.config import get_settings
from app.models import Device

SERVICE_INTERVAL_ROUNDS = (1, 2, 3)
ROUND_DAYS = 28  # 4 weeks from round to round
EARLY_DAYS = 7  # a device whose date falls within the coming week is due now


def _local_day(value: datetime) -> date:
    return value.astimezone(get_settings().tz).date()


def next_service_date(interval_rounds: int, last_treated_at: datetime | None) -> date | None:
    if last_treated_at is None:
        return None
    return _local_day(last_treated_at) + timedelta(days=interval_rounds * ROUND_DAYS)


def rounds_until_service(interval_rounds: int, last_treated_at: datetime | None, day: date) -> int | None:
    due = next_service_date(interval_rounds, last_treated_at)
    if due is None:
        return None
    days_left = (due - day).days
    return math.ceil((days_left - EARLY_DAYS) / ROUND_DAYS) + 1


def device_rounds(devices: Iterable[Device], day: date) -> dict[int, int | None]:
    """rounds_until_service for each device, as of `day`."""
    return {d.id: rounds_until_service(d.service_interval_rounds, d.last_treated_at, day) for d in devices}
