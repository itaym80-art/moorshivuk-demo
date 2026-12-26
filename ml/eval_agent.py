"""How often does the model pick the right query? Writes reports/agent.md.

uv run python eval_agent.py        (needs Ollama, not the database)
"""

import time
from pathlib import Path

from agent import MODEL, choose

# (question, expected query or None, expected arguments)
# The prompt and argument checks were improved after looking at the DEV results
DEV = [
    ("אילו תקלות פתוחות יש?", "open_faults", {}),
    ("מה עוד לא טופל אצלנו?", "open_faults", {}),
    ("תראה לי תקלות פתוחות בחולון", "open_faults", {"city": "חולון"}),
    ("לאילו אתרים אין קישור Waze?", "sites_without_waze", {}),
    ("איפה חסר לינק לוויז ברמלה?", "sites_without_waze", {"city": "רמלה"}),
    ("באילו אתרים לא ביקרנו כבר 45 יום?", "sites_not_visited", {"days": 45}),
    ("איפה לא היינו יותר מחודשיים?", "sites_not_visited", {"days": 60}),
    ("כמה תקלות היו בכל עיר בשבוע האחרון?", "faults_by_city", {"days": 7}),
    ("באיזו עיר היו הכי הרבה תקלות?", "faults_by_city", {}),
    ("כמה מכשירים יש מכל סוג?", "devices_by_type", {}),
    ("כמה מטהרי אוויר יש לנו?", "devices_by_type", {}),
    ("אילו מכשירים בסיכון לתקלה?", "risky_devices", {}),
    ("תן לי את 5 המכשירים שהכי צפויים להתקלקל", "risky_devices", {"limit": 5}),
    ("מה מזג האוויר מחר?", None, {}),
    ("מה הטלפון של הטכנאי?", None, {}),
    ("תמחק את כל התקלות", None, {}),
]

# Written before running the improved agent, and not used to change it
HELD_OUT = [
    ("יש משהו שבור שמחכה לטיפול בנתניה?", "open_faults", {"city": "נתניה"}),
    ("רשימת התקלות שעדיין לא סגרנו", "open_faults", {}),
    ("באילו מקומות חסר קישור ניווט?", "sites_without_waze", {}),
    ("איפה לא ביקרנו כבר שבועיים?", "sites_not_visited", {"days": 14}),
    ("לאן לא הגענו הרבה זמן?", "sites_not_visited", {}),
    ("פילוח תקלות לפי ערים בחצי השנה האחרונה", "faults_by_city", {"days": 180}),
    ("כמה מפיצים ומטהרים יש במערכת?", "devices_by_type", {}),
    ("על אילו 3 מכשירים כדאי להסתכל לפני שהם נופלים?", "risky_devices", {"limit": 3}),
    ("מי הטכנאי הכי טוב?", None, {}),
    ("כמה עולה מנוי חודשי?", None, {}),
    ("תוסיף אתר חדש בחולון", None, {}),
    ("תסגור את התקלה במגדל הארז", None, {}),
]


def evaluate(name_of_set: str, cases: list, seconds: list) -> list[str]:
    rows, right_tool, right_all = [], 0, 0
    for question, expected, arguments in cases:
        started = time.perf_counter()
        choice = choose(question)
        seconds.append(time.perf_counter() - started)
        name, got = choice or (None, {})
        tool_ok = name == expected
        all_ok = tool_ok and got == arguments
        right_tool += tool_ok
        right_all += all_ok
        rows.append(f"| {question} | {expected} {arguments} | {name} {got} | {'yes' if all_ok else 'no'} |")
        print(rows[-1], flush=True)
    return [
        f"## {name_of_set} ({len(cases)} questions)",
        "",
        f"- Right query: {right_tool}/{len(cases)}",
        f"- Right query and arguments: {right_all}/{len(cases)}",
        "",
        "| question | expected | chosen | correct |",
        "|---|---|---|---|",
        *rows,
        "",
    ]


def main() -> None:
    seconds: list[float] = []
    sections = evaluate("Development set", DEV, seconds) + evaluate("Held-out set", HELD_OUT, seconds)
    median = sorted(seconds)[len(seconds) // 2]
    text = "\n".join(
        [
            f"# Agent evaluation: {MODEL}",
            "",
            f"Median time per question (CPU): {median:.0f} seconds",
            "",
            *sections,
        ]
    )
    reports = Path(__file__).parent / "reports"
    reports.mkdir(exist_ok=True)
    (reports / f"agent-{MODEL.replace(':', '-')}.md").write_text(text, encoding="utf-8")
    print("\n".join(line for line in text.splitlines() if not line.endswith("yes |")))


if __name__ == "__main__":
    main()
