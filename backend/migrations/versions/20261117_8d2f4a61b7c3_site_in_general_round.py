"""site in general round

Revision ID: 8d2f4a61b7c3
Revises: 3b9e1d27c4a8
Create Date: 2026-11-17 13:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '8d2f4a61b7c3'
down_revision: Union[str, Sequence[str], None] = '3b9e1d27c4a8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'site_card', sa.Column('in_general_round', sa.Boolean(), server_default=sa.text('true'), nullable=False)
    )


def downgrade() -> None:
    op.drop_column('site_card', 'in_general_round')
