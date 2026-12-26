"""The pipeline must not let a row see its own future."""

from datetime import date, timedelta

import pandas as pd

from features import build_features, next_visit_rows, split_by_time

START = date(2025, 1, 1)


def day(n: int) -> date:
    return START + timedelta(days=n)


def tables(fault_days: list[int]):
    devices = pd.DataFrame(
        [
            {
                "device_id": 1,
                "site_id": 1,
                "device_type": "air_purifier",
                "installation_date": day(-100),
                "ladder_required": "large",
                "service_interval_rounds": 1,
            }
        ]
    )
    visits = pd.DataFrame([{"device_id": 1, "work_date": day(n), "quantity": 0.5} for n in (0, 30, 65, 95)])
    faults = pd.DataFrame(
        [{"device_id": 1, "fault_date": day(n)} for n in fault_days], columns=["device_id", "fault_date"]
    )
    return devices, visits, faults


def test_label_marks_the_visit_that_ends_the_interval():
    table = build_features(*tables([50]))  # between the visits of day 30 and day 65

    assert list(table["label"]) == [0, 1, 0]
    assert list(table["faults_total"]) == [0, 0, 1]


def test_fault_found_at_a_visit_is_not_a_feature_of_that_visit():
    table = build_features(*tables([30]))

    first, second = table.iloc[0], table.iloc[1]
    assert (first["label"], first["faults_recent"], first["site_faults_recent"]) == (1, 0, 0)
    assert (second["label"], second["faults_recent"], second["days_since_fault"]) == (0, 1, 35)


def test_later_faults_do_not_change_earlier_rows():
    before = build_features(*tables([])).iloc[:2]
    after = build_features(*tables([95])).iloc[:2]

    pd.testing.assert_frame_equal(before, after)


def test_split_keeps_time_order_and_whole_dates():
    table = pd.DataFrame({"date": pd.to_datetime([day(n // 3) for n in range(60)]), "label": 0})

    train, val, test = split_by_time(table)

    assert len(train) + len(val) + len(test) == len(table)
    assert train["date"].max() < val["date"].min()
    assert val["date"].max() < test["date"].min()


def test_next_visit_uses_all_past_visits_and_no_future_ones():
    devices, visits, faults = tables([50])

    rows = next_visit_rows(devices, visits, faults, on=day(80))

    row = rows.iloc[0]
    assert (row["past_visits"], row["days_since_visit"], row["faults_total"]) == (3, 15, 1)
    assert "label" not in rows.columns
