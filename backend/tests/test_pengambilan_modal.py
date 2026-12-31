"""Pengambilan modal: kas KELUAR bersumber modal mengurangi Modal Akhir.

Kasus nyata 31 Des 2026 (Tiga Putra Motor): ada pengambilan dari modal
akhir yang sifatnya seperti prive (mengurangi kumulatif modal + laba
berjalan) tetapi BUKAN pengambilan pemilik. Menu Mutasi Kas sebelumnya
hanya punya Setoran Modal (MASUK), jadi tidak ada cara mencatatnya selain
jalan pintas yang salah pos (prive/pengeluaran operasional).

Aturan sesudah menu Pengambilan Modal dibuat:
- Tercatat sebagai KasBank tipe KELUAR, sumber MODAL (payload yang sama
  dengan yang dikirim form Mutasi Kas -> Pengambilan Modal).
- Laporan Perubahan Modal membacanya sebagai `pengembalian_modal`
  (pengurang ekuitas), terpisah dari prive.
- Saldo akun kas/bank asal berkurang sebesar nominalnya.
- Pengambilan melebihi saldo akun ditolak (guard saldo KasBankService).

Test perilaku di SQLite in-memory, tidak menyentuh database aplikasi.
"""
from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker


@compiles(LONGTEXT, "sqlite")
def _longtext_sqlite(type_, compiler, **kw):  # noqa: ANN001, ANN202
    return "TEXT"


import app.models  # noqa: F401  (registrasi semua tabel ke metadata)
from app.database.base import Base
from app.schemas.keuangan import KasBankCreate
from app.services.kas_bank_service import KasBankService
from app.services.reports.modal_service import ModalService
from app.utils.constants import KasBankJenis, KasBankSource, KasBankType

HARI_INI = date.today()


@pytest.fixture()
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _setoran(db, nominal: str):
    return KasBankService(db).create(KasBankCreate(
        tanggal=HARI_INI,
        jenis=KasBankJenis.BANK_UTAMA,
        tipe=KasBankType.MASUK,
        nominal=Decimal(nominal),
        sumber=KasBankSource.MODAL,
        keterangan="Setoran Modal",
    ))


def _pengambilan(db, nominal: str):
    # Payload persis form Mutasi Kas -> Pengambilan Modal.
    return KasBankService(db).create(KasBankCreate(
        tanggal=HARI_INI,
        jenis=KasBankJenis.BANK_UTAMA,
        tipe=KasBankType.KELUAR,
        nominal=Decimal(nominal),
        sumber=KasBankSource.MODAL,
        keterangan="Pengambilan Modal",
    ))


def test_pengambilan_modal_terbaca_sebagai_pengurang_ekuitas(db):
    _setoran(db, "100000000")
    ambil = _pengambilan(db, "25000000")

    assert ambil.tipe == KasBankType.KELUAR
    assert ambil.sumber == KasBankSource.MODAL
    # Saldo akun asal berkurang sebesar pengambilan.
    assert ambil.saldo_sesudah == Decimal("75000000")

    svc = ModalService(db)
    assert svc._setoran_modal(HARI_INI, HARI_INI) == 100000000.0
    # Baris pengurang ekuitas di Laporan Perubahan Modal, bukan prive.
    assert svc._pengembalian_modal(HARI_INI, HARI_INI) == 25000000.0


def test_pengambilan_modal_melebihi_saldo_ditolak(db):
    _setoran(db, "10000000")
    with pytest.raises(HTTPException) as exc:
        _pengambilan(db, "15000000")
    assert exc.value.status_code == 400
    assert ModalService(db)._pengembalian_modal(HARI_INI, HARI_INI) == 0.0
