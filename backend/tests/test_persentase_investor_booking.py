"""Regresi: edit persentase laba investor setelah booking harus berlaku.

Kasus nyata 30 Des 2026 (Tiga Putra Motor): persentase bagi hasil investor
di JB Mobil diisi manual dan baru pasti setelah modal unit fix, jadi mereka
mengeditnya setelah unit BOOKING. Edit itu tersimpan di data unit, tetapi
nominal pembagian laba saat mobil terjual/lunas tidak sesuai persentase
hasil edit.

Sebab: transaksi penjualan menyimpan snapshot `persentase_investor` saat
booking dibuat. `MobilService.update` hanya mengubah baris unit, dan
pelunasan (`_finalize_investor_profit_split`) menghitung dari snapshot
transaksi — persentase lama.

Aturan sesudah perbaikan:
- Edit persentase saat BOOKING/cicilan menyinkronkan snapshot transaksi;
  laba investor tetap 0 sampai LUNAS, lalu dihitung dari persentase terbaru.
- Pelunasan mengambil persentase dari data unit terbaru (booking lama yang
  sudah terlanjur diedit sebelum perbaikan ikut benar saat lunas).
- Sudah LUNAS tapi dana investor belum dicairkan: nominal laba investor/TPM
  langsung dihitung ulang saat persentase diedit (termasuk simpan ulang
  nilai yang sama untuk menyembuhkan snapshot lama yang beda dari unit).
- Dana investor sudah (sebagian) dicairkan: edit persentase ditolak, supaya
  nominal yang sudah dibayar tidak berubah diam-diam.

Test perilaku di SQLite in-memory, tidak menyentuh database aplikasi.
"""
from datetime import date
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
from app.schemas.mobil import MobilUpdate
from app.services.mobil_service import MobilService
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.utils.constants import (
    CarStatus,
    InvestorDisbursementStatus,
    OwnershipType,
    PaymentStatus,
)

HARI_INI = date.today()
HARGA_BELI = Decimal("100000000")
HARGA_JUAL = Decimal("150000000")
LABA = HARGA_JUAL - HARGA_BELI  # tanpa biaya lain: total modal = harga beli


@pytest.fixture()
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _unit_investor(db, status: CarStatus, persentase_unit: str) -> Mobil:
    mobil = Mobil(
        kode=f"MBL-UJI-{uuid4().hex[:6]}",
        public_gallery_token=uuid4().hex,
        merek="UJI",
        model="INVESTOR BOOKING",
        tahun=2020,
        warna="PUTIH",
        nomor_plat=f"T {uuid4().hex[:4]} PI",
        harga_beli=HARGA_BELI,
        harga_beli_awal=HARGA_BELI,
        harga_jual=HARGA_JUAL,
        status=status,
        tanggal_masuk=HARI_INI,
        tipe_kepemilikan=OwnershipType.INVESTOR,
        nama_investor="Investor Uji",
        persentase_investor=Decimal(persentase_unit),
        nominal_investor=Decimal("80000000"),
    )
    db.add(mobil)
    db.commit()
    db.refresh(mobil)
    return mobil


def _transaksi(db, mobil: Mobil, persentase_snapshot: str, **kwargs) -> TransaksiPenjualanMobil:
    nilai = dict(
        nomor_transaksi=f"MBL-UJI-{uuid4().hex[:8]}",
        public_receipt_token=uuid4().hex,
        tanggal=HARI_INI,
        mobil_id=mobil.id,
        nama_pembeli="PEMBELI UJI",
        harga_jual=HARGA_JUAL,
        total_modal=HARGA_BELI,
        laba_kotor=LABA,
        tipe_kepemilikan=OwnershipType.INVESTOR,
        persentase_investor=Decimal(persentase_snapshot),
        laba_investor=Decimal("0"),
        laba_tpm=LABA,
        status_bayar=PaymentStatus.CICILAN,
        dp=Decimal("20000000"),
        sisa_bayar=HARGA_JUAL - Decimal("20000000"),
    )
    nilai.update(kwargs)
    trx = TransaksiPenjualanMobil(**nilai)
    db.add(trx)
    db.commit()
    db.refresh(trx)
    return trx


def test_edit_persentase_setelah_booking_berlaku_saat_pelunasan(db):
    mobil = _unit_investor(db, CarStatus.BOOKING, "20")
    trx = _transaksi(db, mobil, "20")

    MobilService(db).update(mobil.id, MobilUpdate(persentase_investor=Decimal("35")))

    db.refresh(trx)
    assert Decimal(str(trx.persentase_investor)) == Decimal("35")
    # Belum lunas: laba investor tetap ditunda.
    assert Decimal(str(trx.laba_investor)) == Decimal("0")

    trx.status_bayar = PaymentStatus.LUNAS
    PenjualanMobilService(db)._finalize_investor_profit_split(trx, mobil)

    assert Decimal(str(trx.laba_investor)) == LABA * Decimal("35") / 100
    assert Decimal(str(trx.laba_tpm)) == LABA - LABA * Decimal("35") / 100


def test_booking_lama_yang_sudah_diedit_terhitung_benar_saat_lunas(db):
    # Unit sudah 35% hasil edit lama, snapshot transaksi masih 20%.
    mobil = _unit_investor(db, CarStatus.BOOKING, "35")
    trx = _transaksi(db, mobil, "20")

    trx.status_bayar = PaymentStatus.LUNAS
    PenjualanMobilService(db)._finalize_investor_profit_split(trx, mobil)

    assert Decimal(str(trx.persentase_investor)) == Decimal("35")
    assert Decimal(str(trx.laba_investor)) == LABA * Decimal("35") / 100


def test_edit_persentase_sudah_lunas_belum_cair_hitung_ulang_nominal(db):
    mobil = _unit_investor(db, CarStatus.TERJUAL, "20")
    trx = _transaksi(
        db,
        mobil,
        "20",
        status_bayar=PaymentStatus.LUNAS,
        dp=HARGA_JUAL,
        sisa_bayar=Decimal("0"),
        laba_investor=LABA * Decimal("20") / 100,
        laba_tpm=LABA - LABA * Decimal("20") / 100,
        status_pencairan=InvestorDisbursementStatus.BELUM_DICAIRKAN,
    )

    MobilService(db).update(mobil.id, MobilUpdate(persentase_investor=Decimal("35")))

    db.refresh(trx)
    assert Decimal(str(trx.persentase_investor)) == Decimal("35")
    assert Decimal(str(trx.laba_investor)) == LABA * Decimal("35") / 100
    assert Decimal(str(trx.laba_tpm)) == LABA - LABA * Decimal("35") / 100


def test_simpan_ulang_nilai_sama_menyembuhkan_snapshot_lama(db):
    # Unit 35% (hasil edit sebelum perbaikan), transaksi masih 20% dan
    # sudah lunas belum cair: simpan ulang 35% harus menghitung ulang.
    mobil = _unit_investor(db, CarStatus.TERJUAL, "35")
    trx = _transaksi(
        db,
        mobil,
        "20",
        status_bayar=PaymentStatus.LUNAS,
        dp=HARGA_JUAL,
        sisa_bayar=Decimal("0"),
        laba_investor=LABA * Decimal("20") / 100,
        laba_tpm=LABA - LABA * Decimal("20") / 100,
        status_pencairan=InvestorDisbursementStatus.BELUM_DICAIRKAN,
    )

    MobilService(db).update(mobil.id, MobilUpdate(persentase_investor=Decimal("35")))

    db.refresh(trx)
    assert Decimal(str(trx.persentase_investor)) == Decimal("35")
    assert Decimal(str(trx.laba_investor)) == LABA * Decimal("35") / 100


def test_edit_persentase_setelah_dicairkan_ditolak(db):
    from fastapi import HTTPException

    mobil = _unit_investor(db, CarStatus.TERJUAL, "20")
    _transaksi(
        db,
        mobil,
        "20",
        status_bayar=PaymentStatus.LUNAS,
        dp=HARGA_JUAL,
        sisa_bayar=Decimal("0"),
        laba_investor=LABA * Decimal("20") / 100,
        laba_tpm=LABA - LABA * Decimal("20") / 100,
        status_pencairan=InvestorDisbursementStatus.DICAIRKAN,
        nominal_pencairan=Decimal("90000000"),
    )

    with pytest.raises(HTTPException) as err:
        MobilService(db).update(mobil.id, MobilUpdate(persentase_investor=Decimal("35")))
    assert err.value.status_code == 400
    db.rollback()
    assert Decimal(str(db.get(Mobil, mobil.id).persentase_investor)) == Decimal("20")


def test_persentase_di_luar_0_100_ditolak():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        MobilUpdate(persentase_investor=Decimal("120"))
