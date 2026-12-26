"""Feature pipeline: one row per (device, visit), from the database to a model-ready table.

The question: if we arrive at this device on this date, will there be a fault?

Every feature uses only what was known after the previous visit, plus the planned date.
The label is a fault reported on the device after the previous visit and up to this one.
Only ids, dates, types and counts are read - no names, phones or addresses.
"""

from datetime import date

import pandas as pd
from sqlalchemy import create_engine, text

RECENT_DAYS = 180
NEVER = 730  # "days since the last fault" for a device that never had one

DEVICES_SQL = """
    select id as device_id, site_id, device_type, installation_date, ladder_required,
           service_interval_rounds
    from device
"""
VISITS_SQL = """
    select r.device_id, v.work_date, r.quantity
    from device_treatment_record r
    join service_visit v on v.id = r.visit_id
    where v.status = 'completed'
"""
# Faults not linked to a device cannot be learned from, so they are left out
FAULTS_SQL = """
    select device_id, (reported_at at time zone 'Asia/Jerusalem')::date as fault_date
    from fault
    where device_id is not null
"""

FEATURES = [
    "age_days",
    "days_since_visit",
    "mean_past_gap",
    "past_visits",
    "mean_past_quantity",
    "faults_recent",
    "faults_total",
    "days_since_fault",
    "site_faults_recent",
    "service_interval_rounds",
    "is_premium",
    "is_air_purifier",
    "ladder_small",
    "ladder_large",
    "ladder_on_site",
]


def load_tables(database_url: str) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Read devices, completed visits and faults in a read-only transaction."""
    engine = create_engine(database_url)
    with engine.connect().execution_options(postgresql_readonly=True) as conn:
        return tuple(pd.read_sql(text(sql), conn) for sql in (DEVICES_SQL, VISITS_SQL, FAULTS_SQL))


def build_features(devices: pd.DataFrame, visits: pd.DataFrame, faults: pd.DataFrame) -> pd.DataFrame:
    """Return `device_id`, `date`, `label` and FEATURES, sorted by date.

    A device's first visit gives no row: there is no earlier visit to predict from.
    """
    visits = visits.assign(
        work_date=pd.to_datetime(visits["work_date"]), quantity=visits["quantity"].astype(float)
    )
    faults = faults.assign(fault_date=pd.to_datetime(faults["fault_date"]))
    site_of = dict(zip(devices["device_id"], devices["site_id"], strict=True))
    fault_dates = {key: group["fault_date"] for key, group in faults.groupby("device_id")}
    site_fault_dates = {
        key: group["fault_date"] for key, group in faults.groupby(faults["device_id"].map(site_of))
    }
    no_faults = pd.Series([], dtype="datetime64[ns]")
    info = devices.set_index("device_id")

    rows = []
    for device_id, history in visits.groupby("device_id"):
        device = info.loc[device_id]
        history = history.groupby("work_date", as_index=False)["quantity"].sum().sort_values("work_date")
        dates = list(history["work_date"])
        own = fault_dates.get(device_id, no_faults)
        site = site_fault_dates.get(device["site_id"], no_faults)
        for i in range(1, len(dates)):
            previous, day = dates[i - 1], dates[i]
            since = day - pd.Timedelta(days=RECENT_DAYS)
            known = own[own <= previous]
            rows.append(
                {
                    "device_id": device_id,
                    "date": day,
                    "label": int(((own > previous) & (own <= day)).any()),
                    "age_days": (day - pd.Timestamp(device["installation_date"])).days,
                    "days_since_visit": (day - previous).days,
                    "mean_past_gap": (previous - dates[0]).days / (i - 1) if i > 1 else 30.0,
                    "past_visits": i,
                    "mean_past_quantity": history["quantity"].iloc[:i].mean(),
                    "faults_recent": int((known >= since).sum()),
                    "faults_total": len(known),
                    "days_since_fault": min((day - known.max()).days, NEVER) if len(known) else NEVER,
                    "site_faults_recent": int(((site <= previous) & (site >= since)).sum()),
                    "service_interval_rounds": device["service_interval_rounds"],
                    "is_premium": int(device["device_type"] == "scent_premium"),
                    "is_air_purifier": int(device["device_type"] == "air_purifier"),
                    "ladder_small": int(device["ladder_required"] == "small"),
                    "ladder_large": int(device["ladder_required"] == "large"),
                    "ladder_on_site": int(device["ladder_required"] == "on_site"),
                }
            )
    table = pd.DataFrame(rows, columns=["device_id", "date", "label", *FEATURES])
    return table.sort_values(["date", "device_id"], ignore_index=True)


def next_visit_rows(
    devices: pd.DataFrame, visits: pd.DataFrame, faults: pd.DataFrame, on: date | None = None
) -> pd.DataFrame:
    """Features of a visit that has not happened yet: one row per visited device, as of `on` (today)."""
    on = on or date.today()
    past = visits[pd.to_datetime(visits["work_date"]) < pd.Timestamp(on)]
    planned = pd.DataFrame({"device_id": past["device_id"].unique(), "work_date": on, "quantity": 0})
    table = build_features(devices, pd.concat([past, planned], ignore_index=True), faults)
    return table[table["date"] == pd.Timestamp(on)].drop(columns="label").reset_index(drop=True)


def split_by_time(
    table: pd.DataFrame, train: float = 0.7, validation: float = 0.15
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Oldest dates train, the next ones validate, the newest test. A date is never split."""
    first_validation = table["date"].quantile(train, interpolation="nearest")
    first_test = table["date"].quantile(train + validation, interpolation="nearest")
    return (
        table[table["date"] < first_validation],
        table[(table["date"] >= first_validation) & (table["date"] < first_test)],
        table[table["date"] >= first_test],
    )
