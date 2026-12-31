import os
import re
import secrets
import shutil
import uuid
from datetime import datetime, date
from app.utils.helpers import get_jakarta_now
from app.utils.helpers import get_jakarta_date
from decimal import Decimal
from typing import Optional, Dict, Any, List

from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload
from fastapi import HTTPException, status, UploadFile
from app.config import settings

from app.models.mobil import Mobil, MobilMedia, MobilBiayaLainnya, MobilPartService, TransaksiPenjualanMobil
from app.models.bengkel import SparePart, PengeluaranBengkel
from app.models.bengkel import TransaksiPenjualanBengkel
from app.schemas.mobil import MobilCreate, MobilUpdate
from app.utils.constants import CarStatus, OwnershipType, PaymentStatus, PaymentMethod, TRANSACTION_PREFIXES, KasBankType, KasBankSource, KasBankJenis, HutangSource, HutangStatus, ExpenseCategory, PiutangSource, InvestorDisbursementStatus
from app.models.keuangan import HutangUsaha, HutangStatus, PiutangUsaha, KasBank
from app.services.kas_bank_integration import create_kas_entry
from app.realtime import publish_realtime_event


class MobilService:
    """Service for car inventory management."""

    def __init__(self, db: Session):
        self.db = db

    def _emit_change(self, mobil: Mobil, action: str) -> None:
        publish_realtime_event(
            event=f"mobil.vehicle.{action}",
            scope="mobil",
            entity="mobil",
            action=action,
            entity_id=mobil.id,
            data={
                "kode": mobil.kode,
                "nomor_plat": mobil.nomor_plat,
                "status": mobil.status.value if hasattr(mobil.status, "value") else str(mobil.status),
            },
        )

    def _generate_kode(self) -> str:
        """Generate unique car code."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["mobil"]
        date_str = today.strftime("%y%m")

        last = (
            self.db.query(Mobil)
            .filter(Mobil.kode.like(f"{prefix}{date_str}%"))
            .order_by(Mobil.id.desc())
            .first()
        )

        if last:
            last_num = int(last.kode[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"

    def _generate_nomor_hutang(self) -> str:
        """Generate unique hutang transaction number."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["hutang"]
        date_str = today.strftime("%y%m%d")

        last = (
            self.db.query(HutangUsaha)
            .filter(HutangUsaha.nomor_hutang.like(f"{prefix}{date_str}%"))
            .order_by(HutangUsaha.id.desc())
            .first()
        )

        if last:
            last_num = int(last.nomor_hutang[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"


    def _generate_pengeluaran_nomor(self) -> str:
        """Generate unique expense transaction number."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["pengeluaran"]
        date_str = today.strftime("%y%m%d")

        last = (
            self.db.query(PengeluaranBengkel)
            .execution_options(include_dibatalkan=True)
            .filter(PengeluaranBengkel.nomor_transaksi.like(f"{prefix}{date_str}%"))
            .order_by(PengeluaranBengkel.id.desc())
            .first()
        )

        if last:
            last_num = int(last.nomor_transaksi[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"



    def create(
        self,
        data: MobilCreate,
        user_id: Optional[int] = None,
    ) -> Mobil:
        """Create a new car inventory record."""
        # Check duplicate plate number
        existing = (
            self.db.query(Mobil)
            .filter(
                Mobil.nomor_plat == data.nomor_plat,
                Mobil.deleted_at.is_(None),
            )
            .first()
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Mobil dengan nomor plat '{data.nomor_plat}' sudah ada",
            )

        # Generate kode if not provided
        kode = data.kode if data.kode else self._generate_kode()

        # Check duplicate kode
        existing_kode = self.db.query(Mobil).filter(Mobil.kode == kode).first()
        if existing_kode:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Kode mobil '{kode}' sudah digunakan",
            )

        # Validate investor data
        if data.tipe_kepemilikan == OwnershipType.INVESTOR:
            if not data.nama_investor:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Nama investor wajib diisi untuk mobil investor",
                )
            if data.persentase_investor <= 0 and data.nominal_investor <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Persentase atau Nominal investor harus diisi",
                )

        # Calculate summary of payments
        total_pembayaran = Decimal("0")
        metode_utama = data.metode_bayar
        
        if data.payments:
            total_pembayaran = sum(p.jumlah for p in data.payments)
            # If multiple methods used, set main method as SPLIT
            metodes = list(set(p.metode for p in data.payments if p.jumlah > 0))
            if len(metodes) > 1:
                metode_utama = PaymentMethod.SPLIT
            elif len(metodes) == 1:
                metode_utama = metodes[0]
        else:
            # Traditional behavior (single payment)
            total_pembayaran = data.dp if data.status_bayar != PaymentStatus.LUNAS else data.harga_beli
            metode_utama = data.metode_bayar

        mobil = Mobil(
            kode=kode,
            public_gallery_token=secrets.token_urlsafe(32),
            merek=data.merek,
            model=data.model,
            tahun=data.tahun,
            warna=data.warna,
            nomor_plat=data.nomor_plat,
            nomor_rangka=data.nomor_rangka,
            nomor_mesin=data.nomor_mesin,
            transmisi=data.transmisi,
            bahan_bakar=data.bahan_bakar,
            kilometer=data.kilometer,
            harga_beli=data.harga_beli,
            harga_beli_awal=data.harga_beli,
            harga_jual=data.harga_jual,
            tipe_kepemilikan=data.tipe_kepemilikan,
            nama_investor=data.nama_investor,
            persentase_investor=data.persentase_investor,
            nominal_investor=data.nominal_investor,
            status=CarStatus.TERSEDIA,
            tanggal_masuk=data.tanggal_masuk,
            catatan=data.catatan,
            created_by=user_id,
            # New fields for purchase tracking
            status_bayar_beli=data.status_bayar,
            metode_bayar_beli=metode_utama,
            dp_beli=total_pembayaran if data.status_bayar != PaymentStatus.LUNAS else Decimal("0"),
        )

        self.db.add(mobil)
        self.db.flush()

        # Record purchase payment to KasBank (money going out)
        if data.payments:
            for p in data.payments:
                if p.jumlah > 0:
                    create_kas_entry(
                        db=self.db,
                        tanggal=data.tanggal_masuk,
                        tipe=KasBankType.KELUAR,
                        nominal=p.jumlah,
                        sumber=KasBankSource.PEMBELIAN_MOBIL,
                        metode_bayar=p.metode,
                        referensi_id=mobil.id,
                        nomor_referensi=mobil.kode,
                        keterangan=f"Pembelian Unit ({p.metode.upper()}): {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                        user_id=user_id,
                        kas_jenis=p.kas_jenis,
                        allow_negative=True,
                    )
        elif total_pembayaran > 0:
            create_kas_entry(
                db=self.db,
                tanggal=data.tanggal_masuk,
                tipe=KasBankType.KELUAR,
                nominal=total_pembayaran,
                sumber=KasBankSource.PEMBELIAN_MOBIL,
                metode_bayar=metode_utama,
                referensi_id=mobil.id,
                nomor_referensi=mobil.kode,
                keterangan=f"Pembelian Unit: {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                user_id=user_id,
                kas_jenis=data.kas_jenis,
                allow_negative=True,
            )

        # Record incoming investor funds to balance the purchase outflow
        if data.tipe_kepemilikan == OwnershipType.INVESTOR and data.nominal_investor > 0:
            # We record this as KasBankSource.HUTANG so it doesn't inflate Setoran Modal
            # Priority for kas_jenis: 
            # 1. investor_kas_jenis (newly added field)
            # 2. kas_jenis (single payment account)
            # 3. first payment's kas_jenis (if split)
            target_kas = data.investor_kas_jenis or data.kas_jenis
            if not target_kas and data.payments:
                target_kas = data.payments[0].kas_jenis
            
            if not target_kas:
                target_kas = KasBankJenis.KAS_UNIT_MOBIL

            create_kas_entry(
                db=self.db,
                tanggal=data.tanggal_masuk,
                tipe=KasBankType.MASUK,
                nominal=data.nominal_investor,
                sumber=KasBankSource.HUTANG,
                metode_bayar=metode_utama if metode_utama != PaymentMethod.SPLIT else PaymentMethod.TUNAI,
                referensi_id=mobil.id,
                nomor_referensi=mobil.kode,
                keterangan=f"Penerimaan Dana Investor ({data.nama_investor}) untuk Unit: {mobil.nomor_plat}",
                user_id=user_id,
                kas_jenis=target_kas,
                allow_negative=True,
            )

        # Record Hutang (Payable) if not fully paid
        if data.status_bayar != PaymentStatus.LUNAS:
            sisa_hutang = data.harga_beli - total_pembayaran
            hutang = HutangUsaha(
                nomor_hutang=self._generate_nomor_hutang(),
                tanggal=data.tanggal_masuk,
                supplier_id=None, # Buying from individual/other source
                nama_kreditur=f"Pembelian Mobil {mobil.nomor_plat}",
                sumber=HutangSource.PEMBELIAN_MOBIL,
                unit=KasBankSource.JUAL_BELI_MOBIL,
                referensi_id=mobil.id,
                nomor_referensi=mobil.kode,
                nominal_hutang=sisa_hutang,
                total_dibayar=Decimal("0"),
                sisa_hutang=sisa_hutang,
                status=HutangStatus.BELUM_LUNAS,
                catatan=f"Hutang pembelian mobil {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                created_by=user_id,
            )
            self.db.add(hutang)

        self.db.commit()
        self.db.refresh(mobil)
        self._emit_change(mobil, "created")
        return mobil

    def get_by_id(self, mobil_id: int) -> Mobil:
        """Get car by ID with related data."""
        mobil = (
            self.db.query(Mobil)
            .options(
                joinedload(Mobil.media),
                joinedload(Mobil.biaya_lainnya),
                joinedload(Mobil.part_services),
                joinedload(Mobil.bengkel_perbaikan),
                joinedload(Mobil.pengeluaran_bengkel),
                joinedload(Mobil.penjualan),
            )
            .filter(
                Mobil.id == mobil_id,
                Mobil.deleted_at.is_(None),
            )
            .first()
        )
        if not mobil:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mobil tidak ditemukan",
            )
            
        if mobil.penjualan:
            piutang = (
                self.db.query(PiutangUsaha.id, PiutangUsaha.sisa_piutang)
                .filter(
                    PiutangUsaha.nomor_referensi == mobil.penjualan.nomor_transaksi,
                    PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL
                )
                .first()
            )
            if piutang:
                mobil.penjualan.piutang_id = piutang.id
                mobil.penjualan.sisa_bayar = piutang.sisa_piutang

        return mobil

    def get_by_kode(self, kode: str) -> Optional[Mobil]:
        """Get car by code."""
        return (
            self.db.query(Mobil)
            .filter(
                Mobil.kode == kode,
                Mobil.deleted_at.is_(None),
            )
            .first()
        )

    def get_by_plat(self, nomor_plat: str) -> Optional[Mobil]:
        """Get car by plate number."""
        return (
            self.db.query(Mobil)
            .filter(
                Mobil.nomor_plat == nomor_plat,
                Mobil.deleted_at.is_(None),
            )
            .first()
        )

    def get_list(
        self,
        skip: int = 0,
        limit: int = 20,
        search: Optional[str] = None,
        status: Optional[CarStatus] = None,
        payment_filter: Optional[str] = None,
        tipe_kepemilikan: Optional[OwnershipType] = None,
        merek: Optional[str] = None,
        tahun: Optional[int] = None,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        sort_by: str = "tanggal_masuk",
        sort_order: str = "desc",
    ) -> Dict[str, Any]:
        """Get list of cars with pagination and filters."""
        query = (
            self.db.query(Mobil)
            .options(
                joinedload(Mobil.media),
                joinedload(Mobil.biaya_lainnya),
                joinedload(Mobil.part_services),
                joinedload(Mobil.bengkel_perbaikan),
                joinedload(Mobil.penjualan),
            )
            .filter(Mobil.deleted_at.is_(None))
        )

        # Search filter
        if search:
            search_filter = f"%{search}%"
            query = query.filter(
                or_(
                    Mobil.kode.ilike(search_filter),
                    Mobil.merek.ilike(search_filter),
                    Mobil.model.ilike(search_filter),
                    Mobil.nomor_plat.ilike(search_filter),
                    Mobil.nama_investor.ilike(search_filter),
                )
            )

        # Status filter
        if status:
            query = query.filter(Mobil.status == status)

        # Ownership filter
        if tipe_kepemilikan:
            query = query.filter(Mobil.tipe_kepemilikan == tipe_kepemilikan)

        # Brand filter
        if merek:
            query = query.filter(Mobil.merek == merek)

        # Year filter
        if tahun:
            query = query.filter(Mobil.tahun == tahun)
            
        # Date range filter. Unit terjual difilter menurut tanggal jual, bukan tanggal masuk.
        kolom_tanggal = Mobil.tanggal_terjual if status == CarStatus.TERJUAL else Mobil.tanggal_masuk
        if tanggal_dari:
            query = query.filter(kolom_tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(kolom_tanggal <= tanggal_sampai)

        # Payment Filter (Joined logic)
        if payment_filter and payment_filter != 'ALL':
            from app.models.mobil import TransaksiPenjualanMobil
            # Use inner join for filters to avoid showing cars without a sale record when a payment filter is active
            query = query.join(Mobil.penjualan)
            pf = payment_filter.upper()
            if pf == 'LUNAS':
                query = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS)
            elif pf == 'PARTIAL':
                # Belum Lunas/Cicilan with DP
                query = query.filter(
                    or_(
                        TransaksiPenjualanMobil.status_bayar == PaymentStatus.BELUM_LUNAS,
                        TransaksiPenjualanMobil.status_bayar == PaymentStatus.CICILAN
                    ),
                    TransaksiPenjualanMobil.dp > 0
                )
            elif pf == 'UNPAID':
                # Belum Lunas without DP
                query = query.filter(
                    TransaksiPenjualanMobil.status_bayar == PaymentStatus.BELUM_LUNAS,
                    TransaksiPenjualanMobil.dp == 0
                )
            elif pf == 'BATAL':
                query = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.BATAL)

        # Count total
        total = query.count()

        # Sorting
        sort_column = getattr(Mobil, sort_by, Mobil.tanggal_masuk)
        if sort_order == "desc":
            query = query.order_by(sort_column.desc())
        else:
            query = query.order_by(sort_column.asc())

        # Pagination
        mobils = query.offset(skip).limit(limit).all()

        # Batch attach piutang info for sales
        penjualan_refs = [m.penjualan.nomor_transaksi for m in mobils if m.penjualan]
        if penjualan_refs:
            piutang_info = self.db.query(
                PiutangUsaha.id, PiutangUsaha.nomor_referensi, PiutangUsaha.sisa_piutang
            ).filter(
                PiutangUsaha.nomor_referensi.in_(penjualan_refs),
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL
            ).all()
            
            piutang_map = {p.nomor_referensi: (p.id, p.sisa_piutang) for p in piutang_info}
            for m in mobils:
                if m.penjualan:
                    info = piutang_map.get(m.penjualan.nomor_transaksi)
                    if info:
                        m.penjualan.piutang_id, m.penjualan.sisa_bayar = info

        # Calculate pages
        pages = (total + limit - 1) // limit if limit > 0 else 1

        return {
            "data": mobils,
            "total": total,
            "page": (skip // limit) + 1 if limit > 0 else 1,
            "size": limit,
            "pages": pages,
        }

    def update(self, mobil_id: int, data: MobilUpdate) -> Mobil:
        """Update car information."""
        mobil = self.get_by_id(mobil_id)

        update_data = data.model_dump(exclude_unset=True)

        # Check duplicate plate if changing
        if "nomor_plat" in update_data and update_data["nomor_plat"] != mobil.nomor_plat:
            existing = (
                self.db.query(Mobil)
                .filter(
                    Mobil.nomor_plat == update_data["nomor_plat"],
                    Mobil.id != mobil_id,
                    Mobil.deleted_at.is_(None),
                )
                .first()
            )
            if existing:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Nomor plat '{update_data['nomor_plat']}' sudah digunakan",
                )

        # Persentase bagi hasil investor diisi manual dan baru pasti setelah
        # modal unit fix, jadi editnya wajib boleh walau unit sudah BOOKING.
        # Snapshot di transaksi penjualan harus ikut disinkronkan: tanpa itu
        # pelunasan menghitung nominal laba investor dari persentase lama
        # saat booking dibuat, bukan persentase hasil edit di data unit.
        investor_split_diubah = self._validate_investor_split_change(mobil, update_data)

        # Koreksi harga beli (diizinkan walau unit sudah ada DP / booking).
        # Hutang beli yang belum lunas ikut digeser — aset dan kewajiban naik
        # bersama, jadi bukan setoran modal. Sisanya jadi revaluasi stok
        # (`harga_beli - harga_beli_awal`) yang ditutup sebagai setoran non-kas
        # di Laporan Perubahan Modal → laporan tetap balance.
        harga_baru = update_data.get("harga_beli")
        harga_berubah = harga_baru is not None and harga_baru != mobil.harga_beli
        if harga_berubah:
            self._apply_harga_beli_change(mobil, harga_baru)

        for key, value in update_data.items():
            if hasattr(mobil, key):
                setattr(mobil, key, value)

        if harga_berubah:
            self._sync_booking_snapshot(mobil)

        if investor_split_diubah:
            self._sync_investor_split_snapshot(mobil)

        self.db.commit()
        self.db.refresh(mobil)
        self._emit_change(mobil, "updated")
        return mobil

    def _transaksi_aktif(self, mobil: Mobil) -> Optional[TransaksiPenjualanMobil]:
        return (
            self.db.query(TransaksiPenjualanMobil)
            .filter(
                TransaksiPenjualanMobil.mobil_id == mobil.id,
                TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            )
            .first()
        )

    def _validate_investor_split_change(self, mobil: Mobil, update_data: Dict[str, Any]) -> bool:
        """True bila snapshot bagi hasil transaksi perlu disinkronkan dari unit.

        Sinkronisasi jalan bila persentase/tipe kepemilikan di unit berubah,
        atau snapshot transaksi sudah terlanjur beda dari unit (data lama
        sebelum perbaikan ini) dan form edit menyimpan ulang nilainya —
        jadi unit terdampak bisa diperbaiki cukup dengan edit + simpan lagi.
        """
        if "persentase_investor" not in update_data and "tipe_kepemilikan" not in update_data:
            return False

        persentase_baru = update_data.get("persentase_investor")
        if persentase_baru is None:
            persentase_baru = mobil.persentase_investor
        persentase_baru = Decimal(str(persentase_baru))
        if persentase_baru < 0 or persentase_baru > 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Persentase bagi hasil investor harus antara 0 sampai 100%",
            )
        tipe_baru = update_data.get("tipe_kepemilikan") or mobil.tipe_kepemilikan

        transaksi = self._transaksi_aktif(mobil)
        if not transaksi:
            return False

        berubah = (
            persentase_baru != Decimal(str(mobil.persentase_investor or 0))
            or tipe_baru != mobil.tipe_kepemilikan
            or persentase_baru != Decimal(str(transaksi.persentase_investor or 0))
            or tipe_baru != transaksi.tipe_kepemilikan
        )
        if not berubah:
            return False

        # Dana investor sudah (sebagian) cair: nominal yang sudah dibayar
        # tidak boleh berubah diam-diam lewat edit persentase. Koreksinya
        # harus lewat penyesuaian pencairan, bukan rewrite snapshot.
        sudah_cair = (
            transaksi.status_bayar == PaymentStatus.LUNAS
            and (
                transaksi.status_pencairan
                in (InvestorDisbursementStatus.SEBAGIAN, InvestorDisbursementStatus.DICAIRKAN)
                or Decimal(str(transaksi.nominal_pencairan or 0)) > 0
            )
        )
        if sudah_cair:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Persentase bagi hasil investor tidak dapat diubah: "
                    "dana investor unit ini sudah dicairkan. "
                    "Kembalikan persentase ke nilai semula untuk menyimpan perubahan lain."
                ),
            )
        return True

    def _sync_investor_split_snapshot(self, mobil: Mobil) -> None:
        """Samakan snapshot bagi hasil transaksi dengan data unit terbaru.

        Booking/cicilan: laba investor tetap 0 sampai LUNAS, persentase
        terbaru yang dipakai saat pelunasan. Sudah LUNAS tapi belum
        dicairkan: nominal laba investor/TPM langsung dihitung ulang
        dengan rumus yang sama seperti pelunasan (harga jual - total modal).
        """
        transaksi = self._transaksi_aktif(mobil)
        if not transaksi:
            return

        transaksi.tipe_kepemilikan = mobil.tipe_kepemilikan
        transaksi.persentase_investor = Decimal(str(mobil.persentase_investor or 0))

        if transaksi.status_bayar != PaymentStatus.LUNAS:
            transaksi.laba_investor = Decimal("0")
            transaksi.laba_tpm = transaksi.laba_kotor
            return

        if mobil.tipe_kepemilikan == OwnershipType.TPM:
            laba_investor = Decimal("0")
        else:
            laba_split = Decimal(str(transaksi.harga_jual)) - mobil.total_modal
            laba_investor = (
                laba_split * transaksi.persentase_investor / 100
            ).quantize(Decimal("0.01"))
        transaksi.laba_investor = laba_investor
        transaksi.laba_tpm = Decimal(str(transaksi.laba_kotor)) - laba_investor

    def _apply_harga_beli_change(self, mobil: Mobil, harga_baru: Decimal) -> None:
        """Geser hutang beli terbuka + basis revaluasi saat harga beli dikoreksi."""
        if mobil.status == CarStatus.TERJUAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Harga beli mobil yang sudah TERJUAL tidak dapat diubah",
            )
        hutang = (
            self.db.query(HutangUsaha)
            .filter(
                HutangUsaha.sumber == HutangSource.PEMBELIAN_MOBIL,
                HutangUsaha.referensi_id == mobil.id,
                HutangUsaha.status != HutangStatus.LUNAS,
                HutangUsaha.status != HutangStatus.BATAL,
            )
            .first()
        )
        if not hutang:
            # Tidak ada sisa kewajiban: seluruh selisih = revaluasi stok.
            return

        sudah_dibayar = mobil.harga_beli - hutang.sisa_hutang
        if harga_baru < sudah_dibayar:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Harga beli tidak boleh lebih kecil dari yang sudah dibayar "
                    f"(Rp{sudah_dibayar:,.0f})"
                ),
            )

        delta = harga_baru - mobil.harga_beli
        hutang.nominal_hutang += delta
        hutang.sisa_hutang = hutang.nominal_hutang - hutang.total_dibayar
        if hutang.sisa_hutang <= 0:
            hutang.sisa_hutang = Decimal("0")
            hutang.status = HutangStatus.LUNAS
            hutang.tanggal_lunas = hutang.tanggal_lunas or get_jakarta_date()
        elif hutang.total_dibayar > 0:
            hutang.status = HutangStatus.SEBAGIAN
        else:
            hutang.status = HutangStatus.BELUM_LUNAS

        # Nilai tambahan didanai hutang, bukan ekuitas → bukan revaluasi.
        mobil.harga_beli_awal += delta

    def _sync_booking_snapshot(self, mobil: Mobil) -> None:
        """Segarkan HPP tersimpan transaksi belum lunas (booking) setelah harga beli berubah.

        `hpp` dihitung hidup dari `harga_beli`; tanpa ini `transaksi.total_modal`
        dan `laba_kotor` basi sampai pelunasan. Laba investor tetap 0 sampai LUNAS.
        """
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .filter(
                TransaksiPenjualanMobil.mobil_id == mobil.id,
                TransaksiPenjualanMobil.status_bayar != PaymentStatus.LUNAS,
                TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            )
            .first()
        )
        if not transaksi:
            return

        hpp = mobil.hpp
        transaksi.total_modal = hpp
        transaksi.laba_kotor = transaksi.harga_jual - hpp
        transaksi.tipe_kepemilikan = mobil.tipe_kepemilikan
        transaksi.persentase_investor = Decimal(str(mobil.persentase_investor or 0))
        transaksi.laba_investor = Decimal("0")
        transaksi.laba_tpm = transaksi.laba_kotor

    def update_status(self, mobil_id: int, status: CarStatus) -> Mobil:
        """Update car status."""
        mobil = self.get_by_id(mobil_id)
        mobil.status = status
        self.db.commit()
        self.db.refresh(mobil)
        self._emit_change(mobil, "status_updated")
        return mobil

    def delete(self, mobil_id: int) -> bool:
        """Soft delete car after reversing related sale/booking flows."""
        mobil = self.get_by_id(mobil_id)

        # Reverse booking/sale flow first if one exists.
        if mobil.penjualan:
            from app.services.penjualan_mobil_service import PenjualanMobilService
            sale_service = PenjualanMobilService(self.db)

            if mobil.penjualan.status_bayar == PaymentStatus.LUNAS:
                sale_service.cancel_sale(
                    mobil.penjualan.id,
                    alasan="Dihapus dari modul mobil",
                )
            elif mobil.penjualan.status_bayar != PaymentStatus.BATAL:
                sale_service.cancel_booking(
                    mobil.penjualan.id,
                    penalti=Decimal("0"),
                    alasan="Dihapus dari modul mobil",
                )

        # Reverse any remaining workshop transactions that are still linked to this unit.
        from app.services.transaksi_bengkel_service import TransaksiBengkelService
        bengkel_service = TransaksiBengkelService(self.db)
        linked_bengkel = (
            self.db.query(TransaksiPenjualanBengkel)
            .filter(
                TransaksiPenjualanBengkel.mobil_id == mobil.id,
                TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL,
            )
            .all()
        )
        for tx in linked_bengkel:
            bengkel_service.void_transaction(tx.id, f"Dibatalkan otomatis: unit mobil dihapus ({tx.nomor_transaksi})")

        mobil.deleted_at = datetime.now()
        self.db.commit()
        self._emit_change(mobil, "deleted")
        return True

    # Additional cost management
    def add_biaya(
        self,
        mobil_id: int,
        tanggal: date,
        kategori: str,
        deskripsi: str,
        jumlah: Decimal,
        metode_bayar: PaymentMethod = PaymentMethod.TUNAI,
        kas_jenis: Optional[KasBankJenis] = None,
        payments: Optional[List[Dict[str, Any]]] = None,
        catatan: Optional[str] = None,
        user_id: Optional[int] = None,
    ) -> PengeluaranBengkel:
        """Add additional cost to car, unified with workshop expenses."""
        mobil = self.get_by_id(mobil_id)

        if mobil.status == CarStatus.TERJUAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tidak dapat menambah biaya untuk mobil yang sudah terjual",
            )

        nomor_transaksi = self._generate_pengeluaran_nomor()

        # Map frontend kategori to ExpenseCategory for ledger tracking
        # Improved mapping to capture common repair keywords
        repair_keywords = ["perbaikan", "service", "servis", "bengkel", "perawatan", "sparepart", "part"]
        is_repair = kategori == "Perawatan Bengkel" or any(k in (kategori or "").lower() for k in repair_keywords)
        
        ledger_category = ExpenseCategory.BIAYA_OPERASIONAL if is_repair else ExpenseCategory.BIAYA_LAINNYA

        biaya = PengeluaranBengkel(
            nomor_transaksi=nomor_transaksi,
            tanggal=tanggal,
            bisnis_kategori="jasa_angkut" if kategori == "Jasa Angkut" else "mobil",
            mobil_id=mobil_id,
            kategori=ledger_category,
            deskripsi=f"[{kategori}] {deskripsi}" if kategori else deskripsi,
            jumlah=jumlah,
            metode_bayar=metode_bayar,
            catatan=catatan,
            created_by=user_id
        )

        self.db.add(biaya)
        self.db.flush()

        # CRITICAL: Also add to MobilBiayaLainnya for HPP and car record tracking
        # This was missing and caused Baris 2b/3 to be 0 or incorrect in reports
        mobil_biaya = MobilBiayaLainnya(
            mobil_id=mobil_id,
            tanggal=tanggal,
            kategori=kategori,
            deskripsi=deskripsi,
            jumlah=jumlah,
            catatan=f"ID Pengeluaran: {biaya.id}"
        )
        self.db.add(mobil_biaya)

        # Record to KasBank if not internal/bengkel
        if kategori != "Perawatan Bengkel":
            if payments:
                for p in payments:
                    p_jumlah = Decimal(str(p.get("nominal", p.get("jumlah", 0))))
                    p_metode = p.get("metode", PaymentMethod.TUNAI)
                    p_kas_jenis = p.get("kas_jenis")
                    if p_jumlah > 0:
                        create_kas_entry(
                            db=self.db,
                            tanggal=tanggal,
                            tipe=KasBankType.KELUAR,
                            nominal=p_jumlah,
                            sumber=KasBankSource.JUAL_BELI_MOBIL,
                            metode_bayar=p_metode,
                            kas_jenis=p_kas_jenis,
                            referensi_id=biaya.id,
                            nomor_referensi=nomor_transaksi,
                            keterangan=f"Biaya {kategori} ({p_metode.upper()}) - {mobil.nomor_plat}: {deskripsi}",
                            user_id=user_id,
                            allow_negative=True,
                        )
            else:
                create_kas_entry(
                    db=self.db,
                    tanggal=tanggal,
                    tipe=KasBankType.KELUAR,
                    nominal=jumlah,
                    sumber=KasBankSource.JUAL_BELI_MOBIL,
                    metode_bayar=metode_bayar,
                    kas_jenis=kas_jenis,
                    referensi_id=biaya.id,
                    nomor_referensi=nomor_transaksi,
                    keterangan=f"Biaya {kategori} - {mobil.nomor_plat}: {deskripsi}",
                    user_id=user_id,
                    allow_negative=True,
                )

        self.db.commit()
        self.db.refresh(biaya)
        self._emit_change(mobil, "biaya_added")
        return biaya

    def delete_biaya(self, biaya_id: int) -> bool:
        """Delete additional cost.

        add_biaya() writes the expense twice: a MobilBiayaLainnya row (HPP) and a
        PengeluaranBengkel ledger row (+ its KasBank entries). Deleting only the
        former left the ledger row orphaned, so the cost reappeared in reports.
        Link is the nomor_transaksi stored in catatan ("ID Pengeluaran: <id>|<nomor>").
        """
        biaya = (
            self.db.query(MobilBiayaLainnya)
            .filter(MobilBiayaLainnya.id == biaya_id)
            .first()
        )
        if not biaya:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Biaya tidak ditemukan",
            )

        # Catatan biaya berisi "ID Pengeluaran: <id>" (add_biaya). Dari baris PengeluaranBengkel itulah
        # nomor transaksinya diambil untuk menghapus baris kas dan ledger yang terkait.
        nomor_transaksi = None
        match_id = re.search(r"ID Pengeluaran:\s*(\d+)", biaya.catatan or "")
        if match_id:
            pengeluaran = (
                self.db.query(PengeluaranBengkel)
                .filter(PengeluaranBengkel.id == int(match_id.group(1)))
                .first()
            )
            if pengeluaran:
                nomor_transaksi = pengeluaran.nomor_transaksi
        else:
            # Format lama: "ID Pengeluaran: <id>|<nomor>"
            match = re.search(r"\|([A-Za-z0-9-]+)\s*$", biaya.catatan or "")
            if match:
                nomor_transaksi = match.group(1)

        if nomor_transaksi:
            self.db.query(KasBank).filter(
                KasBank.nomor_referensi == nomor_transaksi,
            ).delete(synchronize_session=False)
            self.db.query(PengeluaranBengkel).filter(
                PengeluaranBengkel.nomor_transaksi == nomor_transaksi,
            ).delete(synchronize_session=False)

        self.db.delete(biaya)
        self.db.commit()
        mobil = self.get_by_id(biaya.mobil_id)
        self._emit_change(mobil, "biaya_deleted")
        return True

    # Part/Service management
    def add_part_service(
        self,
        mobil_id: int,
        tanggal: date,
        tipe: str,
        deskripsi: str,
        qty: int,
        harga_satuan: Decimal,
        catatan: Optional[str] = None,
    ) -> MobilPartService:
        """Add part/service cost to car."""
        mobil = self.get_by_id(mobil_id)

        if mobil.status == CarStatus.TERJUAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tidak dapat menambah part/service untuk mobil yang sudah terjual",
            )

        total = harga_satuan * qty

        part_service = MobilPartService(
            mobil_id=mobil_id,
            tanggal=tanggal,
            tipe=tipe,
            deskripsi=deskripsi,
            qty=qty,
            harga_satuan=harga_satuan,
            total=total,
            catatan=catatan,
        )

        self.db.add(part_service)
        self.db.commit()
        self.db.refresh(part_service)
        self._emit_change(mobil, "part_service_added")
        return part_service



    def delete_part_service(self, part_service_id: int) -> bool:
        """Delete part/service cost."""
        ps = (
            self.db.query(MobilPartService)
            .filter(MobilPartService.id == part_service_id)
            .first()
        )
        if not ps:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Part/Service tidak ditemukan",
            )

        mobil = self.get_by_id(ps.mobil_id)
        self.db.delete(ps)
        self.db.commit()
        self._emit_change(mobil, "part_service_deleted")
        return True

    # Statistics
    def get_inventory_summary(
        self,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Get inventory summary statistics."""
        query = self.db.query(Mobil).filter(Mobil.deleted_at.is_(None))
        
        if tanggal_dari:
            query = query.filter(Mobil.tanggal_masuk >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(Mobil.tanggal_masuk <= tanggal_sampai)

        total_count = query.count()

        # Count by status
        by_status = (
            query.with_entities(
                Mobil.status,
                func.count(Mobil.id).label("count"),
            )
            .group_by(Mobil.status)
            .all()
        )
        status_counts = {s.value: 0 for s in CarStatus}
        for row in by_status:
            status_counts[row.status.value] = row.count

        # Count by ownership
        by_ownership = (
            query.with_entities(
                Mobil.tipe_kepemilikan,
                func.count(Mobil.id).label("count"),
            )
            .group_by(Mobil.tipe_kepemilikan)
            .all()
        )
        ownership_counts = {o.value: 0 for o in OwnershipType}
        for row in by_ownership:
            ownership_counts[row.tipe_kepemilikan.value] = row.count

        # Total capital (only available cars)
        # Total Capitalized Stock Value = Harga Beli + Biaya Persiapan + Perbaikan External + Perbaikan Internal
        from app.utils.workshop_finance import internal_mobil_workshop_filters

        available_cars = query.filter(Mobil.status == CarStatus.TERSEDIA).all()
        available_ids = [m.id for m in available_cars]

        if available_ids:
            prep_filters = [
                PengeluaranBengkel.mobil_id.in_(available_ids),
                PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_LAINNYA,
                PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            ]
            rep_ext_filters = [
                PengeluaranBengkel.mobil_id.in_(available_ids),
                PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_OPERASIONAL,
                PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            ]
            rep_int_filters = [
                TransaksiPenjualanBengkel.mobil_id.in_(available_ids),
                *internal_mobil_workshop_filters(),
            ]

            if tanggal_sampai:
                prep_filters.append(PengeluaranBengkel.tanggal <= tanggal_sampai)
                rep_ext_filters.append(PengeluaranBengkel.tanggal <= tanggal_sampai)
                rep_int_filters.append(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)

            prep_per_car = dict(
                self.db.query(PengeluaranBengkel.mobil_id, func.sum(PengeluaranBengkel.jumlah))
                .filter(*prep_filters)
                .group_by(PengeluaranBengkel.mobil_id)
                .all()
            )
            rep_ext_per_car = dict(
                self.db.query(PengeluaranBengkel.mobil_id, func.sum(PengeluaranBengkel.jumlah))
                .filter(*rep_ext_filters)
                .group_by(PengeluaranBengkel.mobil_id)
                .all()
            )
            rep_int_per_car = dict(
                self.db.query(TransaksiPenjualanBengkel.mobil_id, func.sum(TransaksiPenjualanBengkel.grand_total))
                .filter(*rep_int_filters)
                .group_by(TransaksiPenjualanBengkel.mobil_id)
                .all()
            )

            total_modal_tersedia = Decimal("0")
            for m in available_cars:
                m_prep = prep_per_car.get(m.id, Decimal("0"))
                m_rep_ext = rep_ext_per_car.get(m.id, Decimal("0"))
                m_rep_int = rep_int_per_car.get(m.id, Decimal("0"))
                total_modal_tersedia += (m.harga_beli + m_prep + m_rep_ext + m_rep_int)
        else:
            total_modal_tersedia = Decimal("0")

        # Total purchase value (all cars in current filtered set)
        total_modal_pembelian = (
            query.with_entities(func.sum(Mobil.harga_beli)).scalar()
            or Decimal("0")
        )

        return {
            "total_mobil": total_count,
            "per_status": status_counts,
            "per_kepemilikan": ownership_counts,
            "total_modal_tersedia": float(total_modal_tersedia),
            "total_modal_pembelian": float(total_modal_pembelian),
        }

    def get_available_for_sale(
        self,
        search: Optional[str] = None,
        limit: int = 20,
    ) -> List[Mobil]:
        """Get available cars for sale selection."""
        query = self.db.query(Mobil).filter(
            Mobil.deleted_at.is_(None),
            Mobil.status == CarStatus.TERSEDIA,
        )

        if search:
            search_filter = f"%{search}%"
            query = query.filter(
                or_(
                    Mobil.kode.ilike(search_filter),
                    Mobil.merek.ilike(search_filter),
                    Mobil.model.ilike(search_filter),
                    Mobil.nomor_plat.ilike(search_filter),
                )
            )

        return query.order_by(Mobil.tanggal_masuk.desc()).limit(limit).all()

    def get_brands(self) -> List[str]:
        """Get distinct car brands."""
        brands = (
            self.db.query(Mobil.merek)
            .filter(Mobil.deleted_at.is_(None))
            .distinct()
            .all()
        )
        return [b[0] for b in brands if b[0]]

    def get_years(self) -> List[int]:
        """Get distinct car years."""
        years = (
            self.db.query(Mobil.tahun)
            .filter(Mobil.deleted_at.is_(None))
            .distinct()
            .order_by(Mobil.tahun.desc())
            .all()
        )
        return [y[0] for y in years if y[0]]

    def upload_media(
        self,
        mobil_id: int,
        files: List[UploadFile],
        is_primary: bool = False,
    ) -> List[MobilMedia]:
        """Upload images/videos for a car."""
        mobil = self.get_by_id(mobil_id)
        
        # Ensure upload directory exists - resolve symlink first
        resolved_path = os.path.realpath(settings.upload_full_path)
        media_dir = os.path.join(resolved_path, "mobil", str(mobil_id))
        os.makedirs(media_dir, exist_ok=True)
        
        results = []
        for file in files:
            # Generate unique filename
            ext = os.path.splitext(file.filename)[1].lower()
            file_id = str(uuid.uuid4())
            new_filename = f"{file_id}{ext}"
            
            # Use forward slashes for the database record (URL compatible)
            file_path = f"mobil/{mobil_id}/{new_filename}"
            
            # Use platform-specific separator for filesystem operations
            # Resolve path to ensure we use the physical location
            resolved_base = os.path.realpath(settings.upload_full_path)
            full_path = os.path.join(resolved_base, "mobil", str(mobil_id), new_filename)
            
            # Save file
            with open(full_path, "wb") as buffer:
                shutil.copyfileobj(file.file, buffer)
            
            # Determine file type
            file_type = "video" if ext in [".mp4", ".mov", ".avi", ".mkv"] else "image"
            
            # Save to DB
            media = MobilMedia(
                mobil_id=mobil_id,
                file_path=file_path,
                file_name=file.filename,
                file_type=file_type,
                is_primary=is_primary and len(results) == 0,
                urutan=len(mobil.media) + len(results)
            )
            self.db.add(media)
            results.append(media)
            
        self.db.commit()
        for r in results:
            self.db.refresh(r)
        self._emit_change(mobil, "media_uploaded")
        return results

    def delete_media(self, media_id: int) -> bool:
        """Delete media file and DB record."""
        media = (
            self.db.query(MobilMedia)
            .filter(MobilMedia.id == media_id)
            .first()
        )
        if not media:
            raise HTTPException(status_code=404, detail="Media tidak ditemukan")
            
        # Normalize slashes for the current OS and use absolute path
        # Resolve symlinks to ensure we are deleting from the correct physical location
        resolved_base = os.path.realpath(settings.upload_full_path)
        normalized_path = media.file_path.replace("/", os.sep)
        full_path = os.path.join(resolved_base, normalized_path)
        
        if os.path.exists(full_path):
            try:
                os.remove(full_path)
            except Exception as e:
                # Log error but continue with DB deletion if file is gone or inaccessible
                print(f"Error deleting file {full_path}: {e}")
            
        mobil = self.get_by_id(media.mobil_id)
        # Delete DB record
        self.db.delete(media)
        self.db.commit()
        self._emit_change(mobil, "media_deleted")
        return True
