"""Ask a question in Hebrew; a local model picks one fixed query, and the code shows the result.

    ML_DATABASE_URL=... uv run python agent.py "לאילו אתרים אין קישור Waze?"

The model never writes SQL and never rewrites the data: it only chooses a query and its arguments,
so it cannot invent rows. Needs Ollama running with the model below.
"""

import json
import os
import re
import sys
import urllib.request

import queries

MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:4b")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")

SYSTEM = (
    "You route questions, asked in Hebrew, about a field-service company that maintains scent devices. "
    "Call exactly one tool. Pass an argument only if the question states it; city names stay in Hebrew. "
    "Call cannot_answer for anything the other tools do not cover, and for any request to change or delete data."
)

CITY = {"type": "string", "description": "City name in Hebrew, only if the question names one"}
DAYS = {"type": "integer", "description": "Number of days (שבוע=7, שבועיים=14, חודש=30, חודשיים=60, שנה=365)"}

# name -> (title shown to the user, description for the model, arguments)
TOOLS = {
    "open_faults": ("תקלות פתוחות", "Faults that are still open and not yet handled", {"city": CITY}),
    "sites_without_waze": ("אתרים בלי קישור Waze", "Sites that have no Waze navigation link", {"city": CITY}),
    "sites_not_visited": (
        "אתרים שלא ביקרו בהם לאחרונה",
        "Sites that nobody visited during the last N days",
        {"days": DAYS},
    ),
    "faults_by_city": (
        "מספר תקלות לפי עיר",
        "Count of faults per city during the last N days",
        {"days": DAYS},
    ),
    "devices_by_type": ("מספר מכשירים לפי סוג", "How many devices there are of each type", {}),
    "risky_devices": (
        "מכשירים בסיכון לתקלה",
        "Devices most likely to fail soon, ranked by the prediction model",
        {"limit": {"type": "integer", "description": "How many devices to list"}},
    ),
}


HEADERS = {
    "site": "אתר",
    "city": "עיר",
    "device": "מכשיר",
    "severity": "חומרה",
    "reported": "דווחה",
    "last_visit": "ביקור אחרון",
    "days_ago": "לפני ימים",
    "faults": "תקלות",
    "device_type": "סוג",
    "devices": "כמות",
    "risk": "סיכון",
}
VALUES = {
    "low": "נמוכה",
    "medium": "בינונית",
    "urgent": "דחופה",
    "scent_standard": "מפיץ ריח רגיל",
    "scent_premium": "מפיץ ריח פרימיום",
    "air_purifier": "מטהר אוויר",
    None: "-",
}


# Small models call a tool even when none fits, so "none fits" is a tool too
NO_ANSWER = "cannot_answer"
NO_ANSWER_DESCRIPTION = (
    "The question is not covered by the other tools (weather, people, phones, prices...) "
    "or asks to change, add or delete something"
)
# A number is accepted only if the question has a digit or names a period
NUMBER_IN_QUESTION = re.compile(r"\d|יום|ימים|שבוע|חודש|שנה|שנתיים|רבעון")


def tool_schemas() -> list[dict]:
    specs = [(name, description, arguments) for name, (_title, description, arguments) in TOOLS.items()]
    specs.append((NO_ANSWER, NO_ANSWER_DESCRIPTION, {}))
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": {"type": "object", "properties": arguments, "required": []},
            },
        }
        for name, description, arguments in specs
    ]


def clean_arguments(name: str, arguments: dict, question: str) -> dict:
    """Keep only known arguments with sensible values: the model's output is not trusted."""
    cleaned = {}
    for key, spec in TOOLS[name][2].items():
        value = arguments.get(key)
        if value in (None, ""):
            continue
        if spec["type"] == "integer":
            if not NUMBER_IN_QUESTION.search(question):
                continue
            try:
                value = int(value)
            except (TypeError, ValueError):
                continue
            value = max(1, min(value, 3650))
        else:
            value = str(value).strip()[:80]
        cleaned[key] = value
    return cleaned


def choose(question: str) -> tuple[str, dict] | None:
    """The query and arguments the model picked, or None if it picked no known query."""
    body = {
        "model": MODEL,
        "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": question}],
        "tools": tool_schemas(),
        "stream": False,
        "think": False,
        "options": {"temperature": 0, "num_ctx": 4096},
    }
    request = urllib.request.Request(  # noqa: S310 - local Ollama address
        f"{OLLAMA_URL}/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=300) as response:  # noqa: S310
        calls = json.load(response)["message"].get("tool_calls") or []
    if not calls or calls[0]["function"]["name"] not in TOOLS:
        return None
    name = calls[0]["function"]["name"]
    return name, clean_arguments(name, calls[0]["function"].get("arguments") or {}, question)


def show(title: str, rows: list[dict]) -> str:
    if not rows:
        return f"{title}: אין תוצאות."
    lines = [f"{title}: {len(rows)}"]
    lines.append(" | ".join(HEADERS.get(key, key) for key in rows[0]))
    lines += [" | ".join(str(VALUES.get(v, v)) for v in row.values()) for row in rows[: queries.MAX_ROWS]]
    if len(rows) > queries.MAX_ROWS:
        lines.append(f"... ועוד {len(rows) - queries.MAX_ROWS}")
    return "\n".join(lines)


def answer(question: str, database_url: str) -> str:
    choice = choose(question)
    if choice is None:
        return "אין לי שאילתה שעונה על השאלה הזו."
    name, arguments = choice
    return show(TOOLS[name][0], getattr(queries, name)(database_url, **arguments))


def main() -> None:
    url = os.environ.get("ML_DATABASE_URL")
    if not url or len(sys.argv) < 2:
        raise SystemExit('Set ML_DATABASE_URL and run: python agent.py "your question"')
    sys.stdout.reconfigure(encoding="utf-8")
    print(answer(" ".join(sys.argv[1:]), url))


if __name__ == "__main__":
    main()
