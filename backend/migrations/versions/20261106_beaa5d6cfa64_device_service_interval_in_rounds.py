"""device service interval in rounds

Revision ID: beaa5d6cfa64
Revises: 891ca7456018
Create Date: 2026-11-06 16:31:21.555336

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'beaa5d6cfa64'
down_revision: Union[str, Sequence[str], None] = '891ca7456018'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Weeks (4/8/12) become rounds (1/2/3): treated every round, every 2nd, every 3rd."""
    op.drop_constraint(op.f('ck_device_service_interval_allowed'), 'device', type_='check')
    op.alter_column('device', 'service_interval_weeks', new_column_name='service_interval_rounds',
                    server_default='1')
    op.execute("UPDATE device SET service_interval_rounds = service_interval_rounds / 4")
    op.create_check_constraint(op.f('ck_device_service_interval_allowed'), 'device',
                               'service_interval_rounds IN (1, 2, 3)')


def downgrade() -> None:
    op.drop_constraint(op.f('ck_device_service_interval_allowed'), 'device', type_='check')
    op.execute("UPDATE device SET service_interval_rounds = service_interval_rounds * 4")
    op.alter_column('device', 'service_interval_rounds', new_column_name='service_interval_weeks',
                    server_default='4')
    op.create_check_constraint(op.f('ck_device_service_interval_allowed'), 'device',
                               'service_interval_weeks IN (4, 8, 12)')
