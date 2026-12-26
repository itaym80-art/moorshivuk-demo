"""site city and load equipment

Revision ID: 12be635d8463
Revises: 92de3308c1eb
Create Date: 2026-11-07 20:11:12.927481

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '12be635d8463'
down_revision: Union[str, Sequence[str], None] = '92de3308c1eb'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Split the address into street and city (at the last comma), add load equipment."""
    op.add_column("site_card", sa.Column("city", sa.String(length=80), nullable=True))
    op.add_column("site_card", sa.Column("load_equipment", sa.String(length=300), nullable=True))
    op.alter_column("site_card", "address", existing_type=sa.TEXT(), nullable=True)
    # "הדקל 2, גבעת הדמו" -> street "הדקל 2", city "גבעת הדמו";
    # no comma (e.g. "חולון") -> city only
    op.execute(
        r"""
        UPDATE site_card SET
            city = btrim(CASE WHEN address LIKE '%,%' THEN regexp_replace(address, '^.*,', '') ELSE address END),
            address = NULLIF(btrim(CASE WHEN address LIKE '%,%' THEN regexp_replace(address, ',[^,]*$', '') ELSE '' END), '')
        """
    )
    op.alter_column("site_card", "city", existing_type=sa.String(length=80), nullable=False)
    op.create_index(op.f("ix_site_card_city"), "site_card", ["city"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_site_card_city"), table_name="site_card")
    op.execute("UPDATE site_card SET address = concat_ws(', ', address, city)")
    op.alter_column("site_card", "address", existing_type=sa.TEXT(), nullable=False)
    op.drop_column("site_card", "load_equipment")
    op.drop_column("site_card", "city")
