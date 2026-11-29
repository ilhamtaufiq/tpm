from datetime import date, datetime
from app.utils.helpers import get_jakarta_date
from decimal import Decimal
from typing import List, Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from fastapi import HTTPException, status as http_status

from app.models.keuangan import Aset, HutangUsaha, KasBank, PenyusutanAset
from app.models.supplier import Supplier
from app.schemas.keuangan import AssetCreate, AssetUpdate
from app.utils.constants import (
    AssetStatus,
    HutangSource,
    HutangStatus,
    KasBankSource,
    KasBankType,
    PaymentMethod,
    TRANSACTION_PREFIXES,
)

# Kolom AssetCreate yang bukan kolom tabel aset (data pembelian).
_PEMBELIAN_FIELDS = {"payments", "supplier_id", "nama_penjual"}


def nilai_stok_unit_mobil(db, mobil, as_of) -> Decimal:
    """Nilai stok satu unit pada tanggal `as_of`, sama dengan perhitungan stok di laporan:
    harga beli + biaya persiapan + perbaikan eksternal + perbaikan internal bengkel."""
    from sqlalchemy import func
    from app.models.bengkel import PengeluaranBengkel, TransaksiPenjualanBengkel
    from app.utils.constants import ExpenseCategory, PaymentMethod
    from app.utils.workshop_finance import internal_mobil_workshop_filters

    prep = db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
        PengeluaranBengkel.mobil_id == mobil.id,
        PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_LAINNYA,
        PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
        PengeluaranBengkel.tanggal <= as_of,
    ).scalar() or 0
    rep_ext = db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
        PengeluaranBengkel.mobil_id == mobil.id,
        PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_OPERASIONAL,
        PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
        PengeluaranBengkel.tanggal <= as_of,
    ).scalar() or 0
    rep_int = db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
        TransaksiPenjualanBengkel.mobil_id == mobil.id,
        *internal_mobil_workshop_filters(),
        TransaksiPenjualanBengkel.tanggal <= as_of,
    ).scalar() or 0
    return (Decimal(mobil.harga_beli or 0) + Decimal(prep) + Decimal(rep_ext) + Decimal(rep_int)).quantize(Decimal("0.01"))


class AssetService:
    """Service for managing fixed assets (Aset)."""

    def __init__(self, db: Session):
        self.db = db

    def _generate_kode(self) -> str:
        """Generate unique asset code AST-YYYYMM-XXXX."""
        prefix = TRANSACTION_PREFIXES.get("aset", "AST")
        today = get_jakarta_date()
        date_str = today.strftime("%Y%m")
        
        # Get last asset with the same date prefix
        last = (
            self.db.query(Aset)
            .filter(Aset.kode.like(f"{prefix}-{date_str}-%"))
            .order_by(Aset.id.desc())
            .first()
        )
        
        if last:
            try:
                last_num = int(last.kode.split("-")[-1])
                new_num = last_num + 1
            except (ValueError, IndexError):
                new_num = 1
        else:
            new_num = 1
            
        return f"{prefix}-{date_str}-{new_num:04d}"

    def create(self, obj_in: AssetCreate, user_id: int) -> Aset:
        """Daftar / beli aset tetap.

        `sumber_dana` (seperti pembelian spare part):
          KAS           -> tiap `payments` jadi Kas Keluar sumber ASET; sisa harga
                           yang belum dibayar jadi hutang ke penjual.
          HUTANG        -> seluruh harga jadi hutang ke penjual.
          SETORAN_MODAL -> aset disetor pemilik; tanpa kas/hutang (Perubahan
                           Modal menampilkannya sebagai setoran non-kas).
          None          -> hanya daftar (klien lama) — tanpa sumber dana, aset
                           muncul sebagai Penyesuaian Backdate di laporan.
        Semua baris dibuat dalam satu transaksi (all-or-nothing).
        """
        sumber_dana = obj_in.sumber_dana
        harga = Decimal(obj_in.harga_beli)
        sumber_aset = getattr(obj_in, "sumber_aset", "MANUAL") or "MANUAL"
        nilai_unit_mobil = None
        if sumber_aset == "MOBIL":
            from app.models.mobil import Mobil
            from app.utils.constants import OwnershipType
            mobil = self.db.get(Mobil, obj_in.referensi_id) if obj_in.referensi_id else None
            if mobil is None or mobil.deleted_at is not None:
                raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Unit mobil tidak ditemukan")
            if mobil.tipe_kepemilikan == OwnershipType.INVESTOR:
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Unit milik investor tidak bisa dipindah ke aset tetap")
            if mobil.tanggal_terjual or mobil.tanggal_aset:
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Unit sudah terjual atau sudah dipindah ke aset")
            if obj_in.tanggal_beli < mobil.tanggal_masuk:
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Tanggal aset tidak boleh sebelum unit masuk stok")
            if sumber_dana not in (None,):
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Unit mobil dipindah dari stok, tanpa kas atau hutang")
            # Nilai aset = nilai stok unit pada tanggal pindah (harga beli + persiapan + perbaikan),
            # supaya pemindahan netral di Neraca: stok turun, aset naik sebesar yang sama.
            nilai_unit_mobil = nilai_stok_unit_mobil(self.db, mobil, obj_in.tanggal_beli)
            sumber_dana = None
        if sumber_aset == "ARMADA":
            from app.models.jasa_angkut import ArmadaJasaAngkut
            armada = self.db.get(ArmadaJasaAngkut, obj_in.referensi_id) if obj_in.referensi_id else None
            if armada is None or armada.deleted_at is not None:
                raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Armada tidak ditemukan")
            sudah_aset = self.db.query(Aset.id).filter(
                Aset.sumber_aset == "ARMADA",
                Aset.referensi_id == armada.id,
            ).first()
            if sudah_aset is not None:
                raise HTTPException(
                    http_status.HTTP_409_CONFLICT,
                    "Armada ini sudah terdaftar sebagai aset tetap",
                )
            if sumber_dana not in (None, "SETORAN_MODAL"):
                raise HTTPException(
                    http_status.HTTP_400_BAD_REQUEST,
                    "Unit armada dicatat sebagai setoran modal (non-kas), tidak dari kas atau hutang",
                )
            # Harga unit armada wajib diisi manual (armada tidak menyimpan harga beli).
            sumber_dana = "SETORAN_MODAL"
        payments = list(obj_in.payments or []) if sumber_dana == "KAS" else []
        total_bayar = sum((Decimal(p.jumlah) for p in payments), Decimal("0"))

        if sumber_dana == "KAS" and not payments:
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Isi minimal satu pembayaran kas/bank")
        if total_bayar > harga:
            raise HTTPException(
                http_status.HTTP_400_BAD_REQUEST,
                f"Total pembayaran (Rp{total_bayar:,.0f}) melebihi harga aset (Rp{harga:,.0f})",
            )
        for p in payments:
            if p.metode not in (PaymentMethod.TUNAI, PaymentMethod.TRANSFER):
                raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Metode pembayaran aset harus TUNAI atau TRANSFER")

        sisa_hutang = harga - total_bayar if sumber_dana in ("KAS", "HUTANG") else Decimal("0")
        kreditur = None
        if sisa_hutang > 0:
            if obj_in.supplier_id:
                supplier = self.db.get(Supplier, obj_in.supplier_id)
                if not supplier:
                    raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Supplier tidak ditemukan")
                kreditur = supplier.nama
            kreditur = kreditur or (obj_in.nama_penjual or "").strip() or None
            if not kreditur:
                raise HTTPException(
                    http_status.HTTP_400_BAD_REQUEST,
                    "Pilih supplier / isi nama penjual untuk sisa yang dicatat sebagai hutang",
                )

        db_obj = Aset(
            **obj_in.model_dump(exclude=_PEMBELIAN_FIELDS),
            kode=self._generate_kode(),
            created_by=user_id,
        )
        db_obj.sumber_dana = sumber_dana
        if sumber_aset == "MOBIL":
            db_obj.harga_beli = nilai_unit_mobil
            mobil.tanggal_aset = db_obj.tanggal_beli
        self.db.add(db_obj)
        self.db.flush()

        try:
            if payments:
                from app.services.kas_bank_integration import create_kas_entry
                n = len(payments)
                for i, p in enumerate(payments, start=1):
                    urutan = f" ({i}/{n})" if n > 1 else ""
                    create_kas_entry(
                        db=self.db,
                        tanggal=db_obj.tanggal_beli,
                        tipe=KasBankType.KELUAR,
                        nominal=Decimal(p.jumlah),
                        sumber=KasBankSource.ASET,
                        metode_bayar=p.metode,
                        referensi_id=db_obj.id,
                        nomor_referensi=db_obj.kode,
                        keterangan=f"Pembelian aset {db_obj.kode} - {db_obj.nama}{urutan}",
                        user_id=user_id,
                        kas_jenis=p.kas_jenis,
                        commit=False,
                    )
            if sisa_hutang > 0:
                from app.services.hutang_service import HutangService
                self.db.add(HutangUsaha(
                    nomor_hutang=HutangService(self.db)._generate_nomor_hutang(),
                    tanggal=db_obj.tanggal_beli,
                    sumber=HutangSource.LAINNYA,
                    referensi_id=db_obj.id,
                    nomor_referensi=db_obj.kode,
                    supplier_id=obj_in.supplier_id,
                    nama_kreditur=kreditur,
                    nominal_hutang=sisa_hutang,
                    total_dibayar=Decimal("0"),
                    sisa_hutang=sisa_hutang,
                    status=HutangStatus.BELUM_LUNAS,
                    catatan=f"Hutang pembelian aset {db_obj.kode} - {db_obj.nama}",
                    created_by=user_id,
                ))
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        self.db.refresh(db_obj)
        return db_obj

    def get(self, id: int) -> Optional[Aset]:
        """Get asset by ID."""
        return self.db.query(Aset).filter(Aset.id == id).first()

    def get_list(
        self,
        skip: int = 0,
        limit: int = 20,
        search: Optional[str] = None,
        kategori: Optional[str] = None,
        status: Optional[AssetStatus] = None,
    ) -> dict:
        """Get list of assets with filters."""
        query = self.db.query(Aset)

        if search:
            query = query.filter(
                or_(
                    Aset.nama.ilike(f"%{search}%"),
                    Aset.kode.ilike(f"%{search}%"),
                    Aset.lokasi.ilike(f"%{search}%"),
                )
            )

        if kategori and kategori != "all":
            query = query.filter(Aset.kategori == kategori)

        if status:
            query = query.filter(Aset.status == status)

        total = query.count()
        data = query.order_by(Aset.created_at.desc()).offset(skip).limit(limit).all()
        
        # Calculate total value
        total_value = self.db.query(func.sum(Aset.harga_beli)).filter(Aset.status == AssetStatus.AKTIF).scalar() or 0

        return {
            "data": data,
            "total": total,
            "total_value": Decimal(total_value),
        }

    def update(self, id: int, obj_in: AssetUpdate) -> Optional[Aset]:
        """Update an asset."""
        db_obj = self.get(id)
        if not db_obj:
            return None

        update_data = obj_in.model_dump(exclude_unset=True)
        for field, value in update_data.items():
            setattr(db_obj, field, value)

        self.db.commit()
        self.db.refresh(db_obj)
        return db_obj

    def jual(self, id: int, tanggal_jual, harga_jual, metode: PaymentMethod, kas_jenis, user_id: Optional[int]) -> dict:
        """Lepas (jual) aset tetap: status DIJUAL, kas masuk sebesar harga jual, selisih
        terhadap nilai buku dicatat sebagai laba/rugi pelepasan di periode penjualan."""
        from app.services.kas_bank_integration import create_kas_entry
        aset = self.db.get(Aset, id)
        if aset is None:
            raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Aset tidak ditemukan")
        if aset.status != AssetStatus.AKTIF:
            raise HTTPException(http_status.HTTP_409_CONFLICT, "Hanya aset yang masih aktif bisa dijual")
        if tanggal_jual < aset.tanggal_beli:
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Tanggal jual tidak boleh sebelum tanggal beli")
        if tanggal_jual > get_jakarta_date():
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Tanggal jual tidak boleh di masa depan")
        harga = Decimal(harga_jual or 0)
        if harga < 0:
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Harga jual tidak boleh negatif")
        if harga > 0 and metode not in (PaymentMethod.TUNAI, PaymentMethod.TRANSFER):
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Metode pembayaran harus TUNAI atau TRANSFER")
        nilai_buku = Decimal(aset.harga_beli or 0) - aset.akumulasi_pada(tanggal_jual)
        try:
            aset.status = AssetStatus.DIJUAL
            aset.tanggal_jual = tanggal_jual
            aset.harga_jual = harga
            if harga > 0:
                create_kas_entry(
                    db=self.db,
                    tanggal=tanggal_jual,
                    tipe=KasBankType.MASUK,
                    nominal=harga,
                    sumber=KasBankSource.ASET,
                    metode_bayar=metode,
                    referensi_id=aset.id,
                    nomor_referensi=aset.kode,
                    keterangan=f"Penjualan aset {aset.kode} - {aset.nama}",
                    user_id=user_id,
                    kas_jenis=kas_jenis,
                    commit=False,
                )
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        self.db.refresh(aset)
        return {"aset": aset, "nilai_buku": nilai_buku, "laba_rugi_pelepasan": harga - nilai_buku}

    # --- Penyusutan manual per bulan ---

    @staticmethod
    def _awal_bulan(value) -> date:
        return date(value.year, value.month, 1)

    def list_penyusutan(self, aset_id: int) -> List[PenyusutanAset]:
        aset = self.get(aset_id)
        if aset is None:
            raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Aset tidak ditemukan")
        return (
            self.db.query(PenyusutanAset)
            .filter(PenyusutanAset.aset_id == aset_id)
            .order_by(PenyusutanAset.periode.desc())
            .all()
        )

    def catat_penyusutan(self, aset_id: int, periode: date, nominal, catatan: Optional[str], user_id: Optional[int]) -> PenyusutanAset:
        """Catat penyusutan satu bulan (input manual). Tidak ada pemotongan otomatis."""
        aset = self.get(aset_id)
        if aset is None:
            raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Aset tidak ditemukan")
        periode = self._awal_bulan(periode)
        nilai = Decimal(nominal or 0)
        if nilai <= 0:
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Nominal penyusutan harus lebih dari 0")
        if periode < self._awal_bulan(aset.tanggal_beli):
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Bulan penyusutan tidak boleh sebelum bulan pembelian")
        if periode > self._awal_bulan(get_jakarta_date()):
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Bulan penyusutan tidak boleh melewati bulan ini")
        if aset.tanggal_jual and periode > self._awal_bulan(aset.tanggal_jual):
            raise HTTPException(http_status.HTTP_409_CONFLICT, "Aset sudah dijual sebelum bulan ini; tidak ada penyusutan lagi")
        aktif = (
            self.db.query(PenyusutanAset)
            .filter(PenyusutanAset.aset_id == aset_id, PenyusutanAset.dibatalkan_at.is_(None))
            .all()
        )
        if any(e.periode == periode for e in aktif):
            raise HTTPException(http_status.HTTP_409_CONFLICT, "Penyusutan bulan ini sudah dicatat")
        bisa_disusut = Decimal(aset.harga_beli or 0) - Decimal(aset.nilai_residu or 0)
        sudah = sum((Decimal(e.nominal or 0) for e in aktif), Decimal("0"))
        if sudah + nilai > bisa_disusut:
            raise HTTPException(
                http_status.HTTP_400_BAD_REQUEST,
                f"Total penyusutan melebihi harga beli dikurangi nilai residu (sisa {bisa_disusut - sudah:,.0f})",
            )
        entry = PenyusutanAset(
            aset_id=aset_id,
            periode=periode,
            nominal=nilai.quantize(Decimal("0.01")),
            catatan=(catatan or None),
            created_by=user_id,
        )
        self.db.add(entry)
        self.db.commit()
        self.db.refresh(entry)
        return entry

    def batal_penyusutan(self, aset_id: int, entry_id: int, alasan: str) -> PenyusutanAset:
        """Batalkan entri penyusutan dengan alasan (tanpa hapus fisik)."""
        if len((alasan or '').strip()) < 5:
            raise HTTPException(http_status.HTTP_400_BAD_REQUEST, "Alasan pembatalan minimal 5 karakter")
        entry = (
            self.db.query(PenyusutanAset)
            .filter(PenyusutanAset.id == entry_id, PenyusutanAset.aset_id == aset_id)
            .first()
        )
        if entry is None:
            raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Entri penyusutan tidak ditemukan")
        if entry.dibatalkan_at is not None:
            raise HTTPException(http_status.HTTP_409_CONFLICT, "Entri penyusutan sudah dibatalkan")
        entry.dibatalkan_at = datetime.utcnow()
        entry.alasan_batal = alasan.strip()[:255]
        self.db.commit()
        self.db.refresh(entry)
        return entry

    def delete(self, id: int) -> bool:
        """Hapus aset. Kas pembelian dibalik dengan jurnal [VOID]; hutang yang
        belum dibayar ikut dihapus. Hutang yang sudah dicicil -> tolak."""
        db_obj = self.get(id)
        if not db_obj:
            return False
        if self.db.query(PenyusutanAset).filter(
            PenyusutanAset.aset_id == db_obj.id, PenyusutanAset.dibatalkan_at.is_(None)
        ).count() > 0:
            raise HTTPException(
                http_status.HTTP_400_BAD_REQUEST,
                "Aset punya catatan penyusutan — batalkan dulu entri penyusutannya",
            )

        hutang_rows = self.db.query(HutangUsaha).filter(
            HutangUsaha.referensi_id == db_obj.id,
            HutangUsaha.nomor_referensi == db_obj.kode,
            HutangUsaha.status != HutangStatus.BATAL,
        ).all()
        if any((h.total_dibayar or 0) > 0 for h in hutang_rows):
            raise HTTPException(
                http_status.HTTP_400_BAD_REQUEST,
                "Hutang pembelian aset ini sudah dibayar sebagian — batalkan pembayarannya dulu",
            )

        kas_rows = self.db.query(KasBank).filter(
            KasBank.sumber == KasBankSource.ASET,
            KasBank.referensi_id == db_obj.id,
            KasBank.nomor_referensi == db_obj.kode,
            ~KasBank.keterangan.like("[VOID]%"),
        ).all()
        try:
            if kas_rows:
                from app.services.kas_bank_integration import create_kas_entry
                for kb in kas_rows:
                    create_kas_entry(
                        db=self.db,
                        tanggal=get_jakarta_date(),
                        tipe=KasBankType.MASUK if kb.tipe == KasBankType.KELUAR else KasBankType.KELUAR,
                        nominal=kb.nominal,
                        sumber=KasBankSource.ASET,
                        metode_bayar=kb.metode_bayar,
                        referensi_id=kb.referensi_id,
                        nomor_referensi=kb.nomor_referensi,
                        keterangan=f"[VOID] Hapus aset: {kb.keterangan}",
                        kas_jenis=kb.jenis,
                        allow_negative=True,
                        commit=False,
                    )
            # Belum ada pembayaran -> hapus. Status BATAL saja tidak cukup:
            # Neraca menjumlah nominal hutang eksternal tanpa melihat status.
            for h in hutang_rows:
                self.db.delete(h)
            self.db.delete(db_obj)
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        return True

    def get_summary(self) -> dict:
        """Get summary of assets for dashboard/reports."""
        total_value = self.db.query(func.sum(Aset.harga_beli)).filter(Aset.status == AssetStatus.AKTIF).scalar() or 0
        count_by_kategori = (
            self.db.query(Aset.kategori, func.count(Aset.id))
            .group_by(Aset.kategori)
            .all()
        )
        
        # The following print statement refers to variables not defined in this context.
        # Assuming these are placeholders for future calculations or belong to a different service.
        # For now, they are commented out to maintain syntactical correctness.
        # print(f"DEBUG NERACA AKTIVA: Kas={total_kas_bank}, Piutang={total_piutang}, Persediaan={persediaan_sparepart}, Mobil={stok_mobil_total}")
        
        return {
            "total_value": Decimal(total_value),
            "by_kategori": {str(k.value): v for k, v in count_by_kategori},
        }
