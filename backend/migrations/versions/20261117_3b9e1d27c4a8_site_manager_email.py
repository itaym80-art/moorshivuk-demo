"""site manager email

Revision ID: 3b9e1d27c4a8
Revises: 917c87512676
Create Date: 2026-11-17 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '3b9e1d27c4a8'
down_revision: Union[str, Sequence[str], None] = '917c87512676'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('site_card', sa.Column('contact_person_email', sa.String(length=254), nullable=True))


def downgrade() -> None:
    op.drop_column('site_card', 'contact_person_email')
