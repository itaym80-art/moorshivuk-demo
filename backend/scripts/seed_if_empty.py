"""On a hosted demo: fill the database with made-up data the first time it starts.

Does nothing unless DEMO_SEED_ON_START=1, and nothing when the database already has sites.
"""

import os

from sqlalchemy import func, select

from app.db import SessionLocal
from app.models import SiteCard


def main() -> None:
    if os.environ.get("DEMO_SEED_ON_START") != "1":
        return
    with SessionLocal() as db:
        if db.scalar(select(func.count()).select_from(SiteCard)):
            return
    from scripts import generate_demo_data

    generate_demo_data.main()


if __name__ == "__main__":
    main()
