"""Fitur tiket / laporan masalah

Revision ID: 20261211_090000_tiket
Revises: 20261210_120000_mps_qty_decimal
Create Date: 2026-12-11 09:00:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "20261211_090000_tiket"
down_revision: Union[str, None] = "20261210_120000_mps_qty_decimal"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tiket",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("nomor", sa.String(length=30), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("kategori", sa.String(length=30), nullable=False),
        sa.Column("judul", sa.String(length=150), nullable=False),
        sa.Column("deskripsi", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("prioritas", sa.String(length=10), nullable=False),
        sa.Column("closed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("nomor"),
    )
    op.create_index("ix_tiket_nomor", "tiket", ["nomor"], unique=True)
    op.create_index("ix_tiket_user_id", "tiket", ["user_id"])
    op.create_index("ix_tiket_status", "tiket", ["status"])

    op.create_table(
        "tiket_komentar",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("tiket_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("is_bot", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("isi", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["tiket_id"], ["tiket.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_tiket_komentar_tiket_id", "tiket_komentar", ["tiket_id"])


def downgrade() -> None:
    op.drop_table("tiket_komentar")
    op.drop_table("tiket")
