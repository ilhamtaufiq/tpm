"""mobil_part_service.qty jadi decimal(15,2)

Kartu modal unit (mobil_part_service) dulu menyimpan qty sebagai INTEGER, sehingga
pemakaian part pecahan (mis. CAT HITAM SEMIDOP 0,5 di nota BGL2610060004) dibulatkan
jadi 1 dan tampilannya beda dengan baris nota.

Revision ID: 20261210_120000_mps_qty_decimal
Revises: b2d4f6h8j0l3
Create Date: 2026-12-10 12:00:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "20261210_120000_mps_qty_decimal"
down_revision: Union[str, None] = "b2d4f6h8j0l3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "mobil_part_service",
        "qty",
        existing_type=sa.Integer(),
        type_=sa.Numeric(15, 2),
        existing_nullable=False,
        server_default="1.00",
    )


def downgrade() -> None:
    op.alter_column(
        "mobil_part_service",
        "qty",
        existing_type=sa.Numeric(15, 2),
        type_=sa.Integer(),
        existing_nullable=False,
        server_default="1",
    )
