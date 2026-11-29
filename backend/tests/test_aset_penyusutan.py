"""Aset tetap: penyusutan garis lurus, sumber armada, dan dampaknya ke Laba Rugi serta Neraca."""
from datetime import date
from decimal import Decimal

import pytest

from app.database import SessionLocal
from app.models.jasa_angkut import ArmadaJasaAngkut
from app.models.keuangan import Aset, PenyusutanAset
from app.schemas.keuangan import AssetCreate
from app.services.asset_service import AssetService
from app.services.reports.laba_rugi_service import LabaRugiService
from app.services.reports.neraca_service import NeracaService
from app.utils.constants import AssetCategory, AssetStatus


def _aset(db, **kw):
    a = Aset(
        kode=kw.pop("kode"), nama=kw.pop("nama", "Uji penyusutan"), kategori=AssetCategory.PERALATAN,
        tanggal_beli=kw.pop("tanggal_beli"), harga_beli=kw.pop("harga_beli"),
        nilai_residu=kw.pop("nilai_residu", Decimal("0")), umur_ekonomis=kw.pop("umur_ekonomis", 1),
        status=AssetStatus.AKTIF, sumber_dana=None, **kw,
    )
    db.add(a)
    db.commit()
    return a


def test_penyusutan_manual_per_bulan_dan_validasi():
    """Penyusutan hanya dari entri manual; usulan garis lurus tidak mengurangi nilai otomatis."""
    from fastapi import HTTPException
    db = SessionLocal()
    aset = None
    try:
        aset = _aset(db, kode="UJI-PNY-1", tanggal_beli=date(2026, 1, 15), harga_beli=Decimal("12000000"),
                     nilai_residu=Decimal("0"), umur_ekonomis=1)
        svc = AssetService(db)
        assert aset.penyusutan_per_bulan == Decimal("1000000.00")  # usulan saja
        assert aset.akumulasi_pada(date(2026, 11, 30)) == Decimal("0")  # belum ada entri
        svc.catat_penyusutan(aset.id, date(2026, 1, 1), Decimal("1000000"), None, None)
        svc.catat_penyusutan(aset.id, date(2026, 2, 1), Decimal("1000000"), None, None)
        db.refresh(aset)
        assert aset.akumulasi_pada(date(2026, 2, 28)) == Decimal("2000000.00")
        assert aset.akumulasi_pada(date(2026, 1, 31)) == Decimal("1000000.00")
        # validasi
        with pytest.raises(HTTPException) as e:
            svc.catat_penyusutan(aset.id, date(2026, 1, 20), Decimal("1000"), None, None)
        assert e.value.status_code == 409  # bulan Januari sudah dicatat
        with pytest.raises(HTTPException) as e:
            svc.catat_penyusutan(aset.id, date(2025, 12, 1), Decimal("1000"), None, None)
        assert e.value.status_code == 400  # sebelum bulan beli
        with pytest.raises(HTTPException) as e:
            svc.catat_penyusutan(aset.id, date(2026, 3, 1), Decimal("99000000"), None, None)
        assert e.value.status_code == 400  # melebihi harga - residu
        # batal: entri tidak lagi dihitung, tetap tersimpan
        entry = svc.list_penyusutan(aset.id)[0]
        with pytest.raises(HTTPException):
            svc.batal_penyusutan(aset.id, entry.id, "abc")  # alasan terlalu pendek
        svc.batal_penyusutan(aset.id, entry.id, "salah input bulan")
        db.refresh(aset)
        assert aset.akumulasi_pada(date(2026, 2, 28)) == Decimal("1000000.00")
        assert len(svc.list_penyusutan(aset.id)) == 2
    finally:
        if aset is not None:
            for e in db.query(PenyusutanAset).filter(PenyusutanAset.aset_id == aset.id).all():
                db.delete(e)
            db.flush()
            db.delete(aset)
            db.commit()
        db.close()


def test_beban_penyusutan_manual_masuk_laba_rugi_dan_neraca_seimbang():
    db = SessionLocal()
    aset = None
    try:
        aset = _aset(db, kode="UJI-PNY-2", tanggal_beli=date(2026, 1, 1), harga_beli=Decimal("12000000"),
                     umur_ekonomis=1)
        AssetService(db).catat_penyusutan(aset.id, date(2026, 11, 1), Decimal("1000000"), "Uji Nov", None)
        rep_nov = LabaRugiService(db).get_report(date(2026, 11, 1), date(2026, 11, 30))
        rep_okt = LabaRugiService(db).get_report(date(2026, 10, 1), date(2026, 10, 31))
        # beban Nov naik tepat 1 juta dibanding Oktober dari entri aset ini
        assert rep_nov["summary"]["beban_penyusutan"] - rep_okt["summary"]["beban_penyusutan"] == pytest.approx(1_000_000)
        neraca = NeracaService(db).get_report(date(2026, 11, 30))
        assert neraca["is_balanced"] is True
    finally:
        if aset is not None:
            for e in db.query(PenyusutanAset).filter(PenyusutanAset.aset_id == aset.id).all():
                db.delete(e)
            db.flush()
            db.delete(aset)
            db.commit()
        db.close()


def test_unit_mobil_tanpa_id_ditolak_404():
    from fastapi import HTTPException
    db = SessionLocal()
    try:
        svc = AssetService(db)
        with pytest.raises(HTTPException) as exc:
            svc.create(AssetCreate(tanggal_beli=date(2026, 11, 1), nama="Uji Mobil Tidak Ada", harga_beli=Decimal("1"),
                                   sumber_aset="MOBIL", referensi_id=999999999), user_id=None)
        assert exc.value.status_code == 404
    finally:
        db.close()


def test_unit_mobil_dipindah_keluar_stok_tanpa_penjualan():
    """Unit TPM yang belum terjual dipindah ke aset: keluar dari stok (tanpa penjualan), nilai aset = nilai stok."""
    from app.models.mobil import Mobil, stok_pada
    from app.services.asset_service import nilai_stok_unit_mobil
    from app.utils.constants import OwnershipType
    db = SessionLocal()
    aset_id = None
    mobil = None
    try:
        mobil = (
            db.query(Mobil)
            .filter(Mobil.tanggal_terjual.is_(None), Mobil.tanggal_aset.is_(None), Mobil.deleted_at.is_(None),
                    Mobil.tipe_kepemilikan != OwnershipType.INVESTOR)
            .order_by(Mobil.id)
            .first()
        )
        if mobil is None:
            pytest.skip("tidak ada unit TPM belum terjual di DB uji")
        hari = date.today()
        nilai = nilai_stok_unit_mobil(db, mobil, hari)
        ada_sebelum = db.query(Mobil.id).filter(Mobil.id == mobil.id, stok_pada(hari)).first() is not None
        assert ada_sebelum

        aset = AssetService(db).create(AssetCreate(
            tanggal_beli=hari, nama="Uji unit dipindah", kategori=AssetCategory.KENDARAAN,
            harga_beli=Decimal("1"), umur_ekonomis=5, nilai_residu=Decimal("0"),
            sumber_aset="MOBIL", referensi_id=mobil.id,
        ), user_id=None)
        aset_id = aset.id
        db.refresh(mobil)
        assert aset.sumber_aset == "MOBIL" and aset.sumber_dana is None
        assert aset.harga_beli == nilai
        assert mobil.tanggal_aset == hari and mobil.tanggal_terjual is None
        assert db.query(Mobil.id).filter(Mobil.id == mobil.id, stok_pada(hari)).first() is None

        # Unit yang sudah dipindah tidak boleh dipindah lagi
        with pytest.raises(Exception):
            AssetService(db).create(AssetCreate(
                tanggal_beli=hari, nama="Uji unit ganda", harga_beli=Decimal("1"),
                sumber_aset="MOBIL", referensi_id=mobil.id,
            ), user_id=None)
    finally:
        if aset_id:
            db.query(Aset).filter(Aset.id == aset_id).delete(synchronize_session=False)
        if mobil is not None:
            db.refresh(mobil)
            mobil.tanggal_aset = None
        db.commit()
        db.close()


def test_jual_aset_laba_rugi_dan_neraca_seimbang():
    """Aset dijual: kas masuk, status DIJUAL, penyusutan berhenti, laba/rugi pelepasan = harga jual - nilai buku."""
    from datetime import timedelta
    from app.utils.helpers import get_jakarta_date
    from app.services.reports.neraca_service import NeracaService
    from app.services.reports.laba_rugi_service import LabaRugiService
    from app.models.keuangan import KasBank
    from app.utils.constants import KasBankSource, PaymentMethod, KasBankJenis
    db = SessionLocal()
    aset_id = None
    try:
        hari = get_jakarta_date()
        beli = hari - timedelta(days=60)
        svc = AssetService(db)
        a = svc.create(AssetCreate(tanggal_beli=beli, nama="Uji jual aset", kategori=AssetCategory.PERALATAN,
                                   harga_beli=Decimal("12000000"), umur_ekonomis=1, nilai_residu=Decimal("0"),
                                   sumber_dana="SETORAN_MODAL"), user_id=None)
        aset_id = a.id
        jual_tgl = hari - timedelta(days=30)
        nb = Decimal("12000000") - a.akumulasi_pada(jual_tgl)
        hasil = svc.jual(aset_id, jual_tgl, Decimal("5000000"), PaymentMethod.TUNAI, KasBankJenis.KAS_UTAMA, None)
        db.refresh(a)
        assert a.status.value == "DIJUAL" and a.tanggal_jual == jual_tgl
        assert hasil["laba_rugi_pelepasan"] == Decimal("5000000") - nb
        assert a.akumulasi_pada(hari) == a.akumulasi_pada(jual_tgl)  # penyusutan berhenti
        kas = db.query(KasBank).filter(KasBank.referensi_id == aset_id, KasBank.sumber == KasBankSource.ASET).all()
        assert [float(k.nominal) for k in kas] == [5000000.0]
        neraca = NeracaService(db).get_report(hari)
        assert neraca["is_balanced"] is True
        assert all(d["kode"] != a.kode for d in neraca["aktiva_tetap"]["detail_aset"])
        lr = LabaRugiService(db).get_report(jual_tgl.replace(day=1), hari)
        assert abs(lr["summary"]["laba_pelepasan_aset"] - float(hasil["laba_rugi_pelepasan"])) < 1
        # tiga akun terpisah: penjualan, HPP nilai aset, laba/rugi
        assert abs(lr["summary"]["penjualan_aset"] - 5000000) < 1
        assert abs(lr["summary"]["hpp_aset_terjual"] - float(nb)) < 1
        assert abs(lr["summary"]["penjualan_aset"] - lr["summary"]["hpp_aset_terjual"] - lr["summary"]["laba_pelepasan_aset"]) < 1
    finally:
        if aset_id:
            db.query(KasBank).filter(KasBank.referensi_id == aset_id, KasBank.sumber == KasBankSource.ASET).delete(synchronize_session=False)
            db.query(Aset).filter(Aset.id == aset_id).delete(synchronize_session=False)
        db.commit()
        db.close()
