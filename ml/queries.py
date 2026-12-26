"""The only questions the agent can ask the database: fixed, read-only, no free SQL.

Each function returns a list of rows (dicts). No names of people and no phones are selected.
"""

from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sqlalchemy import create_engine, text

from features import FEATURES, build_features, load_tables, next_visit_rows

MAX_ROWS = 20


def _rows(url: str, sql: str, **params) -> list[dict]:
    engine = create_engine(url, connect_args={"options": "-c statement_timeout=5000"})
    with engine.connect().execution_options(postgresql_readonly=True) as conn:
        return [dict(row) for row in conn.execute(text(sql), params).mappings()]


def open_faults(url: str, city: str | None = None) -> list[dict]:
    return _rows(
        url,
        """select s.name as site, s.city, d.serial_number as device, f.severity, f.reported_at::date as reported
           from fault f join site_card s on s.id = f.site_id left join device d on d.id = f.device_id
           where f.status in ('open', 'in_progress') and (cast(:city as text) is null or s.city = :city)
           order by f.reported_at""",
        city=city,
    )


def sites_without_waze(url: str, city: str | None = None) -> list[dict]:
    return _rows(
        url,
        """select name as site, city from site_card
           where status = 'active' and coalesce(waze_url, '') = ''
             and (cast(:city as text) is null or city = :city)
           order by city, name""",
        city=city,
    )


def sites_not_visited(url: str, days: int = 30) -> list[dict]:
    return _rows(
        url,
        """select s.name as site, s.city, max(v.work_date) as last_visit,
                  current_date - max(v.work_date) as days_ago
           from site_card s left join service_visit v on v.site_id = s.id and v.status = 'completed'
           where s.status = 'active'
           group by s.id
           having max(v.work_date) is null or current_date - max(v.work_date) > :days
           order by max(v.work_date) nulls first""",
        days=days,
    )


def faults_by_city(url: str, days: int = 90) -> list[dict]:
    return _rows(
        url,
        """select s.city, count(*) as faults from fault f join site_card s on s.id = f.site_id
           where f.reported_at >= current_date - cast(:days as int)
           group by s.city order by faults desc, s.city""",
        days=days,
    )


def devices_by_type(url: str) -> list[dict]:
    return _rows(
        url,
        "select device_type, count(*) as devices from device where is_active group by 1 order by 2 desc",
    )


def risky_devices(url: str, limit: int = 10) -> list[dict]:
    """Rank devices by the fault risk of a visit today (logistic regression, see train.py)."""
    devices, visits, faults = load_tables(url)
    history = build_features(devices, visits, faults)
    scaler = StandardScaler().fit(history[FEATURES])
    model = LogisticRegression(max_iter=1000).fit(scaler.transform(history[FEATURES]), history["label"])
    upcoming = next_visit_rows(devices, visits, faults)
    upcoming["risk"] = model.predict_proba(scaler.transform(upcoming[FEATURES]))[:, 1]
    names = {
        row["id"]: row
        for row in _rows(
            url,
            """select d.id, d.serial_number, s.name, s.city from device d
               join site_card s on s.id = d.site_id where d.is_active and s.status = 'active'""",
        )
    }
    ranked = upcoming[upcoming["device_id"].isin(names)].nlargest(limit, "risk")
    return [
        {
            "device": names[r.device_id]["serial_number"],
            "site": names[r.device_id]["name"],
            "city": names[r.device_id]["city"],
            "risk": f"{r.risk:.0%}",
        }
        for r in ranked.itertuples()
    ]
