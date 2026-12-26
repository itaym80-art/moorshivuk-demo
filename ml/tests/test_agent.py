"""The model's output is not trusted; these tests need neither Ollama nor a database."""

import queries
from agent import TOOLS, clean_arguments, show, tool_schemas


def test_every_tool_has_a_query():
    assert all(callable(getattr(queries, name)) for name in TOOLS)
    assert [t["function"]["name"] for t in tool_schemas()] == [*TOOLS, "cannot_answer"]


def test_unknown_and_bad_arguments_are_dropped_or_limited():
    q = "ב-30 הימים"
    assert clean_arguments("sites_not_visited", {"days": "abc", "sql": "drop table fault"}, q) == {}
    assert clean_arguments("sites_not_visited", {"days": "-5"}, q) == {"days": 1}
    assert clean_arguments("open_faults", {"city": " חולון ", "days": 3}, q) == {"city": "חולון"}


def test_a_number_the_question_never_mentioned_is_dropped():
    assert clean_arguments("risky_devices", {"limit": 50}, "אילו מכשירים בסיכון?") == {}
    assert clean_arguments("risky_devices", {"limit": 5}, "5 המכשירים המסוכנים") == {"limit": 5}


def test_long_results_are_cut():
    text = show("x", [{"a": i} for i in range(queries.MAX_ROWS + 3)])

    assert text.splitlines()[0] == f"x: {queries.MAX_ROWS + 3}"
    assert text.splitlines()[-1] == "... ועוד 3"
