# ScentOps

A Hebrew (RTL) field-service system for scent-dispenser maintenance: sites, devices, technician
work orders that work offline, visit documentation, faults and reports.

FastAPI + SQLAlchemy + PostgreSQL, React + TypeScript + Tailwind (PWA), pytest, Vitest, Playwright.

**All data in this repository is made up.** `backend/scripts/generate_demo_data.py` creates it.

## Run

```bash
# backend/  (copy .env.example to .env first; create the databases it names)
uv run alembic upgrade head
DEMO_PASSWORD=choose-one uv run python -m scripts.generate_demo_data
uv run uvicorn app.main:app --reload
# frontend/
npm ci && npm run dev
```

Demo users sign in by phone: 0500000001 (operations), 0500000002 (technician),
0500000003 (producer), 0500000004 (marketing), with the password you chose.

## Roadmap (not built yet)

- Feature pipeline over the visit and fault history
- PyTorch fault-risk model, compared with a logistic-regression baseline
  (train / validation / test split by time, precision, recall, confusion matrix)
- An LLM agent that answers questions over Postgres through fixed read-only queries
