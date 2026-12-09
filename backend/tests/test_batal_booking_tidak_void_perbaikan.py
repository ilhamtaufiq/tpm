"""Batal booking JB Mobil TIDAK boleh mem-void nota perbaikan bengkel (invarian 22).

Kasus nyata 9 Des 2026: booking MBL2612080002 (D 8874 GO) dibatalkan → nota perbaikan
BGL2612070004 (Rp 1.358.000) ikut BATAL, piutang/hutang internal ikut batal, sehingga
biaya perbaikan hilang dari modal unit padahal sparepart sudah terpakai dan tidak
kembali ke stok.

Aturan: pembatalan jual = batal transaksi jual, bukan batal modal unit.
"""
from datetime import date
from decimal import Decimal

import pytest

from app.database.connection import SessionLocal
from app.models.bengkel import SparePart, TransaksiPenjualanBengkel
from app.models.keuangan import HutangUsaha, PiutangUsaha
from app.models.mobil import Mobil
from app.schemas.bengkel import DetailPartCreate, TransaksiBengkelCreate
from app.schemas.mobil import PaymentItem, TransaksiMobilCreate
from app.services.data_import_service import DataImportService
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.services.transaksi_bengkel_service import TransaksiBengkelService
from app.utils.constants import PaymentStatus, WorkshopStatus

PLAT = "T 8889 BTLB"
HARGA = Decimal("20000000")
DP = Decimal("2000000")
NILAI_PERBAIKAN = Decimal("10000")


def _mobil_uji(db) -> Mobil:
    db.query(Mobil).filter(Mobil.nomor_plat == PLAT).delete(synchronize_session=False)
    db.commit()
    res = DataImportService(db)._apply_mobil(
        [{
            "_row": 2, "merek": "UJI", "model": "BATAL BOOKING", "tahun": 2020,
            "warna": "PUTIH", "nomor_plat": PLAT, "harga_beli": 100000000,
        }],
        dry=False,
        user_id=None,
    )
    assert res["errors"] == [] and res["created"] == 1
    db.flush()
    return db.query(Mobil).filter(Mobil.nomor_plat == PLAT).one()


def _sp(db) -> SparePart:
    sp = db.query(SparePart).filter(
        SparePart.deleted_at.is_(None), SparePart.stok > 5, SparePart.stok != 999999
    ).first()
    if sp is None:
        pytest.skip("tidak ada sparepart stok cukup")
    return sp


def test_batal_booking_tidak_menghapus_biaya_perbaikan():
    db = SessionLocal()
    mobil = None
    nota = None
    trx = None
    stok_awal = None
    sp = None
    try:
        mobil = _mobil_uji(db)
        sp = _sp(db)
        stok_awal = sp.stok

        # 1) Nota perbaikan internal bengkel untuk unit ini
        nota = TransaksiBengkelService(db).create(
            TransaksiBengkelCreate(
                kategori="jual_beli_mobil",
                jenis_kendaraan="UJI",
                nomor_plat=PLAT,
                mobil_id=mobil.id,
                detail_parts=[DetailPartCreate(
                    spare_part_id=sp.id, qty=1, harga_jual=NILAI_PERBAIKAN,
                )],
                status_pengerjaan=WorkshopStatus.PROSES,
            ),
            user_id=None,
        )
        db.refresh(mobil)
        assert mobil.total_part_service == NILAI_PERBAIKAN, (
            f"biaya perbaikan belum masuk modal: {mobil.total_part_service}"
        )

        # 2) Booking unit tersebut
        svc = PenjualanMobilService(db)
        trx = svc.create(
            TransaksiMobilCreate(
                tanggal=date(2026, 9, 18),
                mobil_id=mobil.id,
                nama_pembeli="TEST BATAL BOOKING",
                harga_jual=HARGA,
                dp=DP,
                metode_bayar="TRANSFER",
                payments=[PaymentItem(metode="TRANSFER", nominal=DP)],
            ),
            user_id=None,
        )

        # 3) Batalkan booking
        svc.cancel_booking(trx.id, penalti=Decimal("0"), refund_mode="HUTANG", user_id=None)
        db.expire_all()

        # 4) Nota perbaikan HARUS tetap hidup dan biaya tetap jadi modal unit
        nota2 = db.get(TransaksiPenjualanBengkel, nota.id)
        assert nota2.status_bayar != PaymentStatus.BATAL, (
            "nota perbaikan ikut dibatalkan saat booking batal (melanggar invarian 22)"
        )
        mobil2 = db.get(Mobil, mobil.id)
        assert mobil2.total_part_service == NILAI_PERBAIKAN, (
            f"biaya perbaikan hilang dari modal unit: {mobil2.total_part_service}"
        )

        # 5) Piutang/hutang internal tidak boleh ikut BATAL
        p = db.query(PiutangUsaha).filter(
            PiutangUsaha.nomor_referensi == nota2.nomor_transaksi,
            PiutangUsaha.is_internal.is_(True),
        ).first()
        h = db.query(HutangUsaha).filter(
            HutangUsaha.nomor_referensi == nota2.nomor_transaksi,
            HutangUsaha.is_internal.is_(True),
        ).first()
        assert p is None or p.status != PaymentStatus.BATAL
        assert h is None or h.status != PaymentStatus.BATAL
    finally:
        # bersihkan sisa uji
        if nota is not None:
            db.rollback()
            nomor = nota.nomor_transaksi
            for t in ("detail_transaksi_spare_parts", "detail_transaksi_services"):
                db.execute(
                    __import__("sqlalchemy").text(f"DELETE FROM {t} WHERE transaksi_id=:i"),
                    {"i": nota.id},
                )
            db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == nomor).delete(
                synchronize_session=False)
            db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == nomor).delete(
                synchronize_session=False)
            db.query(TransaksiPenjualanBengkel).filter(
                TransaksiPenjualanBengkel.id == nota.id).delete(synchronize_session=False)
        if trx is not None:
            db.execute(__import__("sqlalchemy").text(
                "DELETE FROM pembayaran_piutang WHERE piutang_id IN "
                "(SELECT id FROM piutang_usaha WHERE nomor_referensi=:n)"), {"n": trx.nomor_transaksi})
            db.query(PiutangUsaha).filter(
                PiutangUsaha.nomor_referensi == trx.nomor_transaksi).delete(synchronize_session=False)
            db.query(HutangUsaha).filter(
                HutangUsaha.nomor_referensi == trx.nomor_transaksi).delete(synchronize_session=False)
            db.execute(__import__("sqlalchemy").text(
                "DELETE FROM transaksi_penjualan_mobil WHERE id=:i"), {"i": trx.id})
        if sp is not None and stok_awal is not None:
            sp2 = db.get(SparePart, sp.id)
            if sp2 is not None:
                sp2.stok = stok_awal
        if mobil is not None:
            db.query(Mobil).filter(Mobil.id == mobil.id).delete(synchronize_session=False)
        db.commit()
        db.close()