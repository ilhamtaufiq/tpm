"""penyusutan aset: entri manual per bulan (tabel penyusutan_aset)

Revision ID: b2d4f6h8j0l3
Revises: a1c3e5g7i9k2
Create Date: 2026-11-29 10:00:00.000000+07:00

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'b2d4f6h8j0l3'
down_revision: Union[str, None] = 'a1c3e5g7i9k2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Penyusutan tidak lagi dihitung otomatis. Entri lama tidak dibuat ulang: user input manual per bulan.
    op.create_table(
        'penyusutan_aset',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('aset_id', sa.Integer(), sa.ForeignKey('aset.id'), nullable=False),
        sa.Column('periode', sa.Date(), nullable=False),
        sa.Column('nominal', sa.Numeric(15, 2), nullable=False),
        sa.Column('catatan', sa.String(255), nullable=True),
        sa.Column('created_by', sa.Integer(), sa.ForeignKey('users.id'), nullable=True),
        sa.Column('dibatalkan_at', sa.DateTime(), nullable=True),
        sa.Column('alasan_batal', sa.String(255), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=True),
        sa.Column('updated_at', sa.DateTime(), nullable=True),
        sa.UniqueConstraint('aset_id', 'periode', name='uq_penyusutan_aset_periode'),
    )
    op.create_index('ix_penyusutan_aset_aset_id', 'penyusutan_aset', ['aset_id'])
    op.create_index('ix_penyusutan_aset_periode', 'penyusutan_aset', ['periode'])


def downgrade() -> None:
    op.drop_index('ix_penyusutan_aset_periode', table_name='penyusutan_aset')
    op.drop_index('ix_penyusutan_aset_aset_id', table_name='penyusutan_aset')
    op.drop_table('penyusutan_aset')
