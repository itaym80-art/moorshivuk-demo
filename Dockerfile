# Single same-origin deploy (D11): FastAPI serves the built frontend.

# ---- 1. build the frontend
FROM node:24-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- 2. API + built frontend
FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.15 /uv /usr/local/bin/uv

ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH="/app/.venv/bin:$PATH" \
    ENVIRONMENT=production

WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY backend/ ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist

RUN useradd --create-home app
USER app

# Render sets $PORT. Migrations run on every start; the demo data is added once when DEMO_SEED_ON_START=1 (free plan has no pre-deploy step).
# --proxy-headers: the real client IP (login throttle) and https scheme come from Render's proxy.
CMD ["sh", "-c", "alembic upgrade head && python -m scripts.seed_if_empty && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
