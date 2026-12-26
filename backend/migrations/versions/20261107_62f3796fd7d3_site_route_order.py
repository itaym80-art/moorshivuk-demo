"""site route order

Revision ID: 62f3796fd7d3
Revises: c179419ef002
Create Date: 2026-11-07 21:01:18.828968

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '62f3796fd7d3'
down_revision: Union[str, Sequence[str], None] = 'c179419ef002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Sites get an explicit route position (initially their id order, the company's geographic
    order). New sites draw from a sequence, so they go to the end of the route."""
    op.execute("CREATE SEQUENCE site_route_order_seq OWNED BY site_card.id")
    op.add_column("site_card", sa.Column("route_order", sa.Integer(), nullable=True))
    op.execute("UPDATE site_card SET route_order = id")
    op.execute("SELECT setval('site_route_order_seq', GREATEST((SELECT MAX(route_order) FROM site_card), 1))")
    op.alter_column(
        "site_card",
        "route_order",
        nullable=False,
        server_default=sa.text("nextval('site_route_order_seq')"),
    )
    op.create_index(op.f("ix_site_card_route_order"), "site_card", ["route_order"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_site_card_route_order"), table_name="site_card")
    op.drop_column("site_card", "route_order")
    op.execute("DROP SEQUENCE IF EXISTS site_route_order_seq")
