"""Lampiran tiket (foto/dokumen)

Revision ID: 20261211_170000_tiket_lampiran
Revises: 20261211_090000_tiket
Create Date: 2026-12-11 17:00:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "20261211_170000_tiket_lampiran"
down_revision: Union[str, None] = "20261211_090000_tiket"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "tiket_lampiran",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("tiket_id", sa.Integer(), nullable=False),
        sa.Column("file_path", sa.String(length=255), nullable=False),
        sa.Column("file_name", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False, server_default=""),
        sa.Column("uploaded_by", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["tiket_id"], ["tiket.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["uploaded_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_tiket_lampiran_tiket_id", "tiket_lampiran", ["tiket_id"])


def downgrade() -> None:
    op.drop_table("tiket_lampiran")
