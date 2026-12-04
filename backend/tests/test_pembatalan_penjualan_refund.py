"""Pembatalan penjualan mobil LUNAS: refund langsung (kas dibalik) atau hutang.

- LANGSUNG: semua uang masuk pembeli dibalik lewat kas KELUAR pilihan user.
- HUTANG: kas tidak bergerak; sisa uang diterima jadi hutang uang muka penjualan.
Tes membuat mobil & penjualan sendiri (DB uji bisa kosong).
"""
from datetime import date
from decimal import Decimal

from app.database.connection import SessionLocal
from app.models.bengkel import TransaksiPenjualanBengkel
from app.models.keuangan import HutangUsaha, KasBank, PembayaranPiutang, PiutangUsaha
from app.models.mobil import Mobil, TransaksiPenjualanMobil
from app.models.pembatalan_keuangan import PembatalanKeuangan
from app.schemas.keuangan import PaymentDetail, PembayaranPiutangSplit
from app.schemas.mobil import PaymentItem, TransaksiMobilCreate
from app.services.data_import_service import DataImportService
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.services.piutang_service import PiutangService
from app.utils.constants import (
    CarStatus,
    HutangSource,
    HutangStatus,
    KasBankJenis,
    KasBankSource,
    KasBankType,
    PaymentMethod,
    PaymentStatus,
    PiutangSource,
    PiutangStatus,
    WorkshopStatus,
)

HARGA = Decimal("10000000")
PLAT = "T 7777 JUAL"


def _mobil_uji(db) -> Mobil:
    db.query(Mobil).filter(Mobil.nomor_plat == PLAT).delete(synchronize_session=False)
    db.commit()
    res = DataImportService(db)._apply_mobil(
        [{"_row": 2, "merek": "UJI", "model": "JUAL", "tahun": 2020, "warna": "HITAM",
          "nomor_plat": PLAT, "harga_beli": 8000000}],
        dry=False, user_id=None,
    )
    assert res["errors"] == [] and res["created"] == 1
    db.flush()
    return db.query(Mobil).filter(Mobil.nomor_plat == PLAT).one()


def _jual_lunas(db, mobil_id: int) -> TransaksiPenjualanMobil:
    trx = PenjualanMobilService(db).create(TransaksiMobilCreate(
        tanggal=date(2026, 9, 18), mobil_id=mobil_id, nama_pembeli="TEST JUAL BATAL",
        harga_jual=HARGA, dp=HARGA, metode_bayar="TRANSFER",
        payments=[PaymentItem(metode="TRANSFER", nominal=HARGA)],
    ), user_id=None)
    assert trx.status_bayar == PaymentStatus.LUNAS
    return trx


def _bersihkan(db, nomor: str, mobil_id: int):
    piutang_rows = db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == nomor).all()
    piutang_ids = [p.id for p in piutang_rows]
    nomor_uang = [nomor] + [p.nomor_piutang for p in piutang_rows]
    if piutang_ids:
        db.query(PembayaranPiutang).filter(PembayaranPiutang.piutang_id.in_(piutang_ids)).delete(synchronize_session=False)
        db.query(PiutangUsaha).filter(PiutangUsaha.id.in_(piutang_ids)).delete(synchronize_session=False)
    db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == nomor).delete(synchronize_session=False)
    db.query(KasBank).filter(KasBank.nomor_referensi.in_(nomor_uang)).delete(synchronize_session=False)
    db.query(PembatalanKeuangan).filter(PembatalanKeuangan.nomor_dokumen == nomor).delete(synchronize_session=False)
    db.query(TransaksiPenjualanMobil).filter(TransaksiPenjualanMobil.nomor_transaksi == nomor).delete(synchronize_session=False)
    m = db.get(Mobil, mobil_id)
    if m is not None:
        db.delete(m)
    db.commit()


def _kas(db, nomor, tipe):
    return db.query(KasBank).filter(
        KasBank.nomor_referensi == nomor,
        KasBank.sumber == KasBankSource.JUAL_BELI_MOBIL,
        KasBank.tipe == tipe,
    ).all()


def test_cancel_sale_hutang_tidak_menggerakkan_kas():
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        trx = _jual_lunas(db, mobil_id)
        nomor = trx.nomor_transaksi
        masuk_awal = sum(k.nominal for k in _kas(db, nomor, KasBankType.MASUK))

        PenjualanMobilService(db).cancel_sale(trx.id, alasan="uji", refund_mode="HUTANG")

        assert _kas(db, nomor, KasBankType.KELUAR) == []
        assert sum(k.nominal for k in _kas(db, nomor, KasBankType.MASUK)) == masuk_awal
        hutang = db.query(HutangUsaha).filter(
            HutangUsaha.nomor_referensi == nomor,
            HutangUsaha.sumber == HutangSource.UANG_MUKA_PENJUALAN,
        ).one()
        assert hutang.nominal_hutang == masuk_awal
    finally:
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.close()


def test_cancel_sale_langsung_balik_kas_ke_kas_pilihan():
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        trx = _jual_lunas(db, mobil_id)
        nomor = trx.nomor_transaksi

        PenjualanMobilService(db).cancel_sale(
            trx.id, alasan="uji", refund_mode="LANGSUNG",
            refund_kas={"metode": PaymentMethod.TUNAI, "kas_jenis": KasBankJenis.KAS_UTAMA},
        )

        keluar = _kas(db, nomor, KasBankType.KELUAR)
        assert sum(k.nominal for k in keluar) == HARGA
        assert all(k.jenis == KasBankJenis.KAS_UTAMA for k in keluar)
        assert db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == nomor).count() == 0
    finally:
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.close()

DP = Decimal("3000000")

def _jual_dp_lalu_cicil(db, mobil_id: int) -> TransaksiPenjualanMobil:
    """Penjualan DP lalu pelunasan lewat piutang: jurnal cicilan bernomor PTG."""
    trx = PenjualanMobilService(db).create(TransaksiMobilCreate(
        tanggal=date(2026, 9, 18), mobil_id=mobil_id, nama_pembeli="TEST JUAL CICIL",
        harga_jual=HARGA, dp=DP, metode_bayar="TRANSFER",
        payments=[PaymentItem(metode="TRANSFER", nominal=DP)],
    ), user_id=None)
    piutang = db.query(PiutangUsaha).filter(
        PiutangUsaha.nomor_referensi == trx.nomor_transaksi
    ).one()
    sisa = HARGA - DP
    PiutangService(db).process_payment_split(PembayaranPiutangSplit(
        piutang_id=piutang.id,
        tanggal=date(2026, 9, 20),
        payments=[PaymentDetail(metode=PaymentMethod.TRANSFER, nominal=sisa / 2)],
    ), user_id=None)
    PiutangService(db).process_payment_split(PembayaranPiutangSplit(
        piutang_id=piutang.id,
        tanggal=date(2026, 9, 21),
        payments=[PaymentDetail(metode=PaymentMethod.TUNAI, nominal=sisa / 2)],
    ), user_id=None)
    db.refresh(trx)
    assert trx.status_bayar == PaymentStatus.LUNAS
    return trx

def _net_kas(db, refs) -> Decimal:
    rows = db.query(KasBank).filter(
        KasBank.nomor_referensi.in_(refs),
        KasBank.sumber == KasBankSource.JUAL_BELI_MOBIL,
    ).all()
    return sum(
        (k.nominal if k.tipe == KasBankType.MASUK else -k.nominal for k in rows),
        Decimal("0"),
    )

def test_cancel_sale_langsung_membalik_cicilan_dan_membatalkan_piutang():
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        trx = _jual_dp_lalu_cicil(db, mobil_id)
        nomor = trx.nomor_transaksi
        piutang = db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == nomor).one()
        refs = [nomor, piutang.nomor_piutang]
        assert _net_kas(db, refs) == HARGA

        PenjualanMobilService(db).cancel_sale(
            trx.id, alasan="pembeli batal", refund_mode="LANGSUNG",
            refund_kas={"metode": PaymentMethod.TRANSFER, "kas_jenis": KasBankJenis.BANK_UTAMA},
        )

        assert _net_kas(db, refs) == Decimal("0")
        keluar = _kas(db, piutang.nomor_piutang, KasBankType.KELUAR)
        assert sum(k.nominal for k in keluar) == HARGA - DP
        db.refresh(piutang)
        assert piutang.status == PiutangStatus.BATAL
        assert piutang.sisa_piutang == Decimal("0")
        assert db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == nomor).count() == 0
        audit = db.query(PembatalanKeuangan).filter(PembatalanKeuangan.nomor_dokumen == nomor).one()
        assert audit.nominal == HARGA
    finally:
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.close()

def test_cancel_sale_hutang_mencatat_semua_uang_diterima():
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        trx = _jual_dp_lalu_cicil(db, mobil_id)
        nomor = trx.nomor_transaksi
        piutang = db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == nomor).one()
        refs = [nomor, piutang.nomor_piutang]

        PenjualanMobilService(db).cancel_sale(trx.id, alasan="pembeli batal", refund_mode="HUTANG")

        assert _net_kas(db, refs) == HARGA
        hutang = db.query(HutangUsaha).filter(
            HutangUsaha.nomor_referensi == nomor,
            HutangUsaha.sumber == HutangSource.UANG_MUKA_PENJUALAN,
        ).one()
        assert hutang.nominal_hutang == HARGA
        db.refresh(piutang)
        assert piutang.status == PiutangStatus.BATAL
    finally:
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.close()

BGL = "BGL-TEST-JB-01"

def test_cancel_sale_tidak_membatalkan_perbaikan_dan_modal():
    """Batal jual = batal transaksi; perbaikan tetap, modal tetap, piutang internal buka lagi."""
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        bengkel = TransaksiPenjualanBengkel(
            nomor_transaksi=BGL, tanggal=date(2026, 9, 1),
            nama_customer="JB MOBIL", nomor_plat=PLAT,
            kategori="jual_beli_mobil", mobil_id=mobil_id,
            total_parts=Decimal("500000"), total_jasa=Decimal("0"),
            subtotal=Decimal("500000"), grand_total=Decimal("500000"),
            status_pengerjaan=WorkshopStatus.SELESAI,
            status_bayar=PaymentStatus.BELUM_LUNAS,
            metode_bayar=PaymentMethod.TUNAI,
            jumlah_bayar=Decimal("0"),
        )
        db.add(bengkel)
        db.flush()
        piutang_int = PiutangUsaha(
            nomor_piutang="PTG-TEST-JB-01", tanggal=date(2026, 9, 1),
            sumber=PiutangSource.JUAL_BELI_MOBIL, referensi_id=bengkel.id,
            nomor_referensi=BGL, unit=KasBankSource.JUAL_BELI_MOBIL,
            is_internal=True, nama_debitur=f"JB MOBIL - {PLAT}",
            nominal_piutang=Decimal("500000"), total_dibayar=Decimal("0"),
            sisa_piutang=Decimal("500000"), status=PiutangStatus.BELUM_LUNAS,
        )
        hutang_int = HutangUsaha(
            nomor_hutang="HTG-TEST-JB-01", tanggal=date(2026, 9, 1),
            sumber=HutangSource.JUAL_BELI_MOBIL, referensi_id=bengkel.id,
            nomor_referensi=BGL, unit=KasBankSource.JUAL_BELI_MOBIL,
            is_internal=True, nama_kreditur="BENGKEL TPM",
            nominal_hutang=Decimal("500000"), total_dibayar=Decimal("0"),
            sisa_hutang=Decimal("500000"), status=HutangStatus.BELUM_LUNAS,
        )
        db.add_all([piutang_int, hutang_int])
        db.commit()

        trx = _jual_lunas(db, mobil_id)
        nomor = trx.nomor_transaksi
        modal_awal = trx.total_modal

        assert db.get(TransaksiPenjualanBengkel, bengkel.id).status_bayar == PaymentStatus.LUNAS
        assert db.get(PiutangUsaha, piutang_int.id).status == PiutangStatus.LUNAS
        assert db.get(HutangUsaha, hutang_int.id).status == HutangStatus.LUNAS

        PenjualanMobilService(db).cancel_sale(trx.id, alasan="pembeli batal", refund_mode="HUTANG")

        db.refresh(bengkel)
        db.refresh(piutang_int)
        db.refresh(hutang_int)
        db.refresh(trx)
        mobil = db.get(Mobil, mobil_id)

        assert bengkel.status_bayar == PaymentStatus.BELUM_LUNAS
        assert bengkel.jumlah_bayar == Decimal("0")
        assert bengkel.status_pengerjaan == WorkshopStatus.SELESAI
        assert piutang_int.status == PiutangStatus.BELUM_LUNAS
        assert piutang_int.sisa_piutang == Decimal("500000")
        assert piutang_int.tanggal_lunas is None
        assert hutang_int.status == HutangStatus.BELUM_LUNAS
        assert hutang_int.sisa_hutang == Decimal("500000")
        assert mobil.status == CarStatus.TERSEDIA
        assert mobil.total_part_service == Decimal("500000")
        assert trx.total_modal == modal_awal and trx.total_modal > 0
    finally:
        db.rollback()
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == BGL).delete(synchronize_session=False)
        db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == BGL).delete(synchronize_session=False)
        db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.nomor_transaksi == BGL
        ).delete(synchronize_session=False)
        db.commit()
        db.close()

BGL_LEGACY = "BGL-TEST-JB-LEGACY"

def test_cancel_sale_membuka_piutang_internal_tanpa_tautan_unit():
    """Data lama: nota bengkel tidak lagi terhubung ke mobil; piutang internal tetap dibuka."""
    db = SessionLocal()
    mobil_id = _mobil_uji(db).id
    nomor = None
    try:
        bengkel = TransaksiPenjualanBengkel(
            nomor_transaksi=BGL_LEGACY, tanggal=date(2026, 8, 20),
            nama_customer="JB MOBIL", nomor_plat=PLAT,
            kategori="jual_beli_mobil", mobil_id=None,
            total_parts=Decimal("500000"), total_jasa=Decimal("0"),
            subtotal=Decimal("500000"), grand_total=Decimal("500000"),
            status_pengerjaan=WorkshopStatus.SELESAI,
            status_bayar=PaymentStatus.LUNAS,
            metode_bayar=PaymentMethod.TUNAI,
            jumlah_bayar=Decimal("500000"),
        )
        piutang_int = PiutangUsaha(
            nomor_piutang="PTG-TEST-JB-LEGACY", tanggal=date(2026, 8, 20),
            sumber=PiutangSource.JUAL_BELI_MOBIL, referensi_id=None,
            nomor_referensi=BGL_LEGACY, unit=KasBankSource.JUAL_BELI_MOBIL,
            is_internal=True, nama_debitur=f"JB MOBIL - {PLAT}",
            nominal_piutang=Decimal("500000"), total_dibayar=Decimal("500000"),
            sisa_piutang=Decimal("0"), status=PiutangStatus.LUNAS,
            tanggal_lunas=date(2026, 9, 18),
            catatan="Sisa input manual | Terlunasi otomatis saat unit terjual (Ref: AUTO-RECONCILE)",
        )
        db.add_all([bengkel, piutang_int])
        db.commit()

        trx = _jual_lunas(db, mobil_id)
        nomor = trx.nomor_transaksi
        PenjualanMobilService(db).cancel_sale(trx.id, alasan="uji", refund_mode="HUTANG")

        db.refresh(piutang_int)
        db.refresh(bengkel)
        assert piutang_int.status == PiutangStatus.BELUM_LUNAS
        assert piutang_int.sisa_piutang == Decimal("500000")
        assert piutang_int.tanggal_lunas is None
        assert piutang_int.catatan == "Sisa input manual"
        assert bengkel.status_bayar == PaymentStatus.BELUM_LUNAS
        assert bengkel.jumlah_bayar == Decimal("0")
    finally:
        db.rollback()
        if nomor:
            _bersihkan(db, nomor, mobil_id)
        db.query(PiutangUsaha).filter(PiutangUsaha.nomor_referensi == BGL_LEGACY).delete(synchronize_session=False)
        db.query(HutangUsaha).filter(HutangUsaha.nomor_referensi == BGL_LEGACY).delete(synchronize_session=False)
        db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.nomor_transaksi == BGL_LEGACY
        ).delete(synchronize_session=False)
        db.commit()
        db.close()
