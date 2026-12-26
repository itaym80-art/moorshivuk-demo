"""site contact role and a second contact

Revision ID: 5c7e2a90d1f4
Revises: 8d2f4a61b7c3
Create Date: 2026-11-28 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '5c7e2a90d1f4'
down_revision: Union[str, Sequence[str], None] = '8d2f4a61b7c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('site_card', sa.Column('contact_person_role', sa.String(length=50), nullable=True))
    op.add_column('site_card', sa.Column('second_contact_name', sa.String(length=50), nullable=True))
    op.add_column('site_card', sa.Column('second_contact_phone', sa.String(length=20), nullable=True))
    op.add_column('site_card', sa.Column('second_contact_role', sa.String(length=50), nullable=True))


def downgrade() -> None:
    op.drop_column('site_card', 'second_contact_role')
    op.drop_column('site_card', 'second_contact_phone')
    op.drop_column('site_card', 'second_contact_name')
    op.drop_column('site_card', 'contact_person_role')
