# ScentOps

A Hebrew (RTL) field-service system for scent-dispenser maintenance: sites, devices, technician
work orders that work offline, visit documentation, faults and reports.

FastAPI + SQLAlchemy + PostgreSQL, React + TypeScript + Tailwind (PWA), pytest, Vitest, Playwright.

**Live demo:** https://scentops-demo.onrender.com (free hosting: the first load can take about a minute). Sign-in details are available on request.

**All data in this repository is made up.** `backend/scripts/generate_demo_data.py` creates it.

## Screenshots

Operations manager (desktop):

| Home | Faults report |
|---|---|
| ![Home](docs/screenshots/ops-home.png) | ![Faults report](docs/screenshots/ops-fault-report.png) |
| ![Sites](docs/screenshots/ops-sites.png) | ![Devices](docs/screenshots/ops-devices.png) |

Weekly plan:

![Weekly plan](docs/screenshots/ops-weekly-plan.png)

Technician (phone):

<img src="docs/screenshots/tech-home.png" width="260" alt="Technician home"> <img src="docs/screenshots/tech-work-order.png" width="260" alt="Work order">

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

## Fault-risk model and question agent

[ml/](ml/README.md): feature pipeline, a PyTorch network compared with logistic regression
([results](ml/reports/metrics.md)), and a local LLM agent that answers Hebrew questions through
fixed read-only queries ([evaluation](ml/reports/agent-qwen3.5-4b.md)).
