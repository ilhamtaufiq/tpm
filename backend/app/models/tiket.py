"""Tiket / laporan masalah dari user aplikasi yang ditindaklanjuti bot.

Alur: BARU -> DIPROSES -> SELESAI. Bot (Hermes) membaca tiket BARU, menulis
komentar (is_bot=1) lalu mengubah status menjadi DIPROSES.
"""
from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base, TimestampMixin

STATUS_BARU = "BARU"
STATUS_DIPROSES = "DIPROSES"
STATUS_SELESAI = "SELESAI"
STATUSES = (STATUS_BARU, STATUS_DIPROSES, STATUS_SELESAI)

KATEGORI = ("BUG", "DATA", "FITUR", "LAINNYA")


class Tiket(Base, TimestampMixin):
    __tablename__ = "tiket"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    nomor: Mapped[str] = mapped_column(String(30), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kategori: Mapped[str] = mapped_column(String(30), default="LAINNYA")
    judul: Mapped[str] = mapped_column(String(150))
    deskripsi: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default=STATUS_BARU, index=True)
    prioritas: Mapped[str] = mapped_column(String(10), default="NORMAL")
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    komentar: Mapped[list["TiketKomentar"]] = relationship(
        back_populates="tiket",
        cascade="all, delete-orphan",
        order_by="TiketKomentar.id",
    )
    lampiran: Mapped[list["TiketLampiran"]] = relationship(
        back_populates="tiket",
        cascade="all, delete-orphan",
        order_by="TiketLampiran.id",
    )


class TiketKomentar(Base, TimestampMixin):
    __tablename__ = "tiket_komentar"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    tiket_id: Mapped[int] = mapped_column(
        ForeignKey("tiket.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    is_bot: Mapped[bool] = mapped_column(Boolean, default=False)
    isi: Mapped[str] = mapped_column(Text)

    tiket: Mapped["Tiket"] = relationship(back_populates="komentar")


class TiketLampiran(Base, TimestampMixin):
    __tablename__ = "tiket_lampiran"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    tiket_id: Mapped[int] = mapped_column(
        ForeignKey("tiket.id", ondelete="CASCADE"), index=True
    )
    file_path: Mapped[str] = mapped_column(String(255))
    file_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100), default="")
    uploaded_by: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )

    tiket: Mapped["Tiket"] = relationship(back_populates="lampiran")
