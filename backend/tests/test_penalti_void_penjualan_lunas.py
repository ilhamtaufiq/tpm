"""Regresi: VOID penjualan lunas tidak boleh menciptakan pendapatan penalti.

Kasus nyata 22 Des 2026: penjualan lunas Rp350.000.000 (MBL2611300001)
di-void karena part belum masuk modal, dibalik penuh, lalu dijual ulang.
Laporan Laba Rugi Desember menampilkan Penalti Pembatalan Booking
Rp69.606.000 — laba_tpm lama transaksi BATAL itu, terhitung lagi sebagai
penalti karena query penalti menjumlahkan laba_tpm semua transaksi BATAL.

Aturan: penalti sah hanya dari pembatalan booking (cancel_booking menolkan
harga_jual/dp dan menimpa laba_tpm = penalti). cancel_sale wajib menolkan
laba_tpm/laba_investor, dan query penalti wajib mengecualikan baris BATAL
dengan harga_jual > 0 (data lama hasil VOID yang belum terkoreksi).

Test perilaku di SQLite in-memory, tidak menyentuh database aplikasi.
"""
from datetime import date, datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.dialects.mysql import LONGTEXT
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker


@compiles(LONGTEXT, "sqlite")
def _longtext_sqlite(type_, compiler, **kw):  # noqa: ANN001, ANN202
    return "TEXT"

import app.models  # noqa: F401  (registrasi semua tabel ke metadata)
from app.database.base import Base
from app.models.mobil import Mobil, TransaksiPenjualanMobil
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.services.reports.base import BaseReportService
from app.utils.constants import CarStatus, OwnershipType, PaymentStatus

HARI_INI = date.today()


@pytest.fixture()
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _mobil(db, kode: str, status: CarStatus) -> Mobil:
    mobil = Mobil(
        kode=kode,
        public_gallery_token=uuid4().hex,
        merek="UJI",
        model="PENALTI VOID",
        tahun=2020,
        warna="PUTIH",
        nomor_plat=f"T {kode[-4:]} PV",
        harga_beli=Decimal("280394000"),
        harga_beli_awal=Decimal("280394000"),
        status=status,
        tanggal_masuk=HARI_INI,
        tipe_kepemilikan=OwnershipType.TPM,
    )
    db.add(mobil)
    db.commit()
    db.refresh(mobil)
    return mobil


def _transaksi(db, nomor: str, mobil: Mobil, **kwargs) -> TransaksiPenjualanMobil:
    nilai = dict(
        nomor_transaksi=nomor,
        public_receipt_token=uuid4().hex,
        tanggal=HARI_INI,
        mobil_id=mobil.id,
        nama_pembeli="TEST PENALTI VOID",
        harga_jual=Decimal("350000000"),
        total_modal=Decimal("280394000"),
        laba_kotor=Decimal("69606000"),
        tipe_kepemilikan=OwnershipType.TPM,
        laba_investor=Decimal("0"),
        laba_tpm=Decimal("69606000"),
        status_bayar=PaymentStatus.LUNAS,
        dp=Decimal("350000000"),
        sisa_bayar=Decimal("0"),
    )
    nilai.update(kwargs)
    trx = TransaksiPenjualanMobil(**nilai)
    db.add(trx)
    db.commit()
    db.refresh(trx)
    return trx


def _dana_penalti(db) -> float:
    hasil = BaseReportService(db).get_unit_financial_breakdown(HARI_INI, HARI_INI)
    return hasil["units"]["mobil"]["dana_penalti"]


def test_cancel_sale_tidak_menciptakan_penalti(db):
    mobil = _mobil(db, "MBL-UJI-0001", CarStatus.TERJUAL)
    mobil.tanggal_terjual = HARI_INI
    db.commit()
    trx = _transaksi(db, "MBL-UJI-VOID", mobil)

    hasil = PenjualanMobilService(db).cancel_sale(
        trx.id, alasan="part belum masuk modal"
    )

    assert hasil.status_bayar == PaymentStatus.BATAL
    assert hasil.laba_tpm == Decimal("0")
    assert hasil.laba_investor == Decimal("0")
    # Nilai laba lama tetap terbaca sebagai jejak audit di catatan.
    assert "69606000" in (hasil.catatan or "")
    assert _dana_penalti(db) == 0


def test_cancel_booking_berpenalti_tetap_terhitung(db):
    mobil = _mobil(db, "MBL-UJI-0002", CarStatus.BOOKING)
    trx = _transaksi(
        db,
        "MBL-UJI-BOOKING",
        mobil,
        status_bayar=PaymentStatus.CICILAN,
        dp=Decimal("10000000"),
        sisa_bayar=Decimal("340000000"),
    )

    hasil = PenjualanMobilService(db).cancel_booking(
        trx.id, penalti=Decimal("2500000"), refund_mode="HUTANG"
    )

    assert hasil.status_bayar == PaymentStatus.BATAL
    assert hasil.laba_tpm == Decimal("2500000")
    assert _dana_penalti(db) == 2500000


def test_data_batal_lama_harga_jual_terisi_tidak_terhitung(db):
    """Baris BATAL lama hasil VOID (belum terkoreksi migrasi) dikecualikan."""
    mobil = _mobil(db, "MBL-UJI-0003", CarStatus.TERSEDIA)
    trx = _transaksi(
        db,
        "MBL-UJI-LAMA",
        mobil,
        mobil_id=None,
        status_bayar=PaymentStatus.BATAL,
    )
    # updated_at hari ini agar masuk periode laporan yang diuji.
    trx.updated_at = datetime.now()
    db.commit()

    assert _dana_penalti(db) == 0
