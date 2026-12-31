from datetime import datetime, date
from app.utils.helpers import get_jakarta_now
from app.utils.helpers import get_jakarta_date
from decimal import Decimal
import secrets
from typing import Optional, Dict, Any, List

from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload
from fastapi import HTTPException, status

from app.models.mobil import Mobil, TransaksiPenjualanMobil, MobilBiayaLainnya, InvestorDisbursementDetail
from app.models.customer import Customer
from app.models.keuangan import PiutangUsaha, PembayaranPiutang, HutangUsaha, HutangStatus, HutangSource
from app.models.bengkel import (
    TransaksiPenjualanBengkel,
    DetailTransaksiSpareParts,
    DetailTransaksiServices,
    SparePart,
    WorkshopStatus,
)
from app.schemas.mobil import TransaksiMobilCreate
from app.utils.constants import (
    CarStatus,
    OwnershipType,
    PaymentStatus,
    PaymentMethod,
    PiutangStatus,
    PiutangSource,
    InvestorDisbursementStatus,
    TRANSACTION_PREFIXES,
    KasBankType,
    KasBankSource,
)
from app.services.kas_bank_integration import create_kas_entry
from app.utils.constants import KasBankJenis
from app.utils.db_schema import ensure_hutang_sumber_enum
from app.utils.workshop_finance import internal_mobil_workshop_filters
from app.models.keuangan import KasBank
from app.models.pembatalan_keuangan import PembatalanKeuangan
from app.models.perbaikan_data_log import PerbaikanDataLog
from sqlalchemy.exc import SQLAlchemyError


class PenjualanMobilService:
    """Service for car sales transactions."""

    def __init__(self, db: Session):
        self.db = db

    def _generate_nomor_transaksi(self) -> str:
        """Generate unique transaction number."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["mobil"]
        date_str = today.strftime("%y%m%d")

        last = (
            self.db.query(TransaksiPenjualanMobil)
            .filter(TransaksiPenjualanMobil.nomor_transaksi.like(f"{prefix}{date_str}%"))
            .order_by(TransaksiPenjualanMobil.id.desc())
            .first()
        )

        if last:
            last_num = int(last.nomor_transaksi[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"

    def _generate_nomor_piutang(self) -> str:
        """Generate unique receivable number."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["piutang"]
        date_str = today.strftime("%y%m%d")

        last = (
            self.db.query(PiutangUsaha)
            .filter(PiutangUsaha.nomor_piutang.like(f"{prefix}{date_str}%"))
            .order_by(PiutangUsaha.id.desc())
            .first()
        )

        if last:
            last_num = int(last.nomor_piutang[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"

    def _generate_nomor_transaksi_bengkel(self) -> str:
        """Generate unique workshop transaction number."""
        today = get_jakarta_now()
        prefix = TRANSACTION_PREFIXES["bengkel"]
        date_str = today.strftime("%y%m%d")

        last = (
            self.db.query(TransaksiPenjualanBengkel)
            .filter(TransaksiPenjualanBengkel.nomor_transaksi.like(f"{prefix}{date_str}%"))
            .order_by(TransaksiPenjualanBengkel.id.desc())
            .first()
        )

        if last:
            last_num = int(last.nomor_transaksi[-4:])
            new_num = last_num + 1
        else:
            new_num = 1

        return f"{prefix}{date_str}{new_num:04d}"

    def _validate_mobil(self, mobil_id: int) -> Mobil:
        """Validate car exists and is available for sale."""
        mobil = (
            self.db.query(Mobil)
            .options(
                joinedload(Mobil.biaya_lainnya),
                joinedload(Mobil.part_services),
                joinedload(Mobil.bengkel_perbaikan),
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

        if mobil.status != CarStatus.TERSEDIA:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Mobil tidak tersedia untuk dijual (status: {mobil.status.value})",
            )

        return mobil

    def _validate_customer(self, customer_id: int) -> Customer:
        """Validate customer exists."""
        customer = (
            self.db.query(Customer)
            .filter(
                Customer.id == customer_id,
                Customer.deleted_at.is_(None),
            )
            .first()
        )
        if not customer:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Customer tidak ditemukan",
            )
        return customer

    def _calculate_profit_split(
        self,
        laba_kotor: Decimal,
        tipe_kepemilikan: OwnershipType,
        persentase_investor: Decimal,
        nominal_investor: Decimal = Decimal("0"),
        total_modal: Decimal = Decimal("0"),
    ) -> tuple[Decimal, Decimal]:
        """Calculate profit split between investor and TPM."""
        if tipe_kepemilikan == OwnershipType.TPM:
            return Decimal("0"), laba_kotor

        # Use the manually provided percentage directly
        effective_percentage = persentase_investor

        # Investor car: split profit based on percentage
        laba_investor = (laba_kotor * effective_percentage / 100).quantize(Decimal("0.01"))
        laba_tpm = laba_kotor - laba_investor

        return laba_investor, laba_tpm

    def heal_deferred_investor_profit_on_bookings(self) -> int:
        """Zero premature investor profit on booking/DP transactions (historical fix)."""
        rows = (
            self.db.query(TransaksiPenjualanMobil)
            .filter(
                TransaksiPenjualanMobil.status_bayar != PaymentStatus.LUNAS,
                TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
                TransaksiPenjualanMobil.laba_investor > 0,
            )
            .all()
        )
        for tx in rows:
            tx.laba_investor = Decimal("0")
            tx.laba_tpm = tx.laba_kotor
        if rows:
            self.db.commit()
        return len(rows)

    def _finalize_investor_profit_split(
        self,
        transaksi: TransaksiPenjualanMobil,
        mobil: Mobil,
    ) -> None:
        """Recognize investor profit only after the sale is fully settled (LUNAS).

        Persentase diambil dari data unit terbaru, bukan snapshot transaksi
        saat booking dibuat: persentase bagi hasil diisi manual dan baru
        pasti setelah modal unit fix, jadi edit setelah booking wajib
        berlaku saat pelunasan. Snapshot transaksi disamakan di sini juga,
        supaya booking lama yang persentasenya sudah terlanjur diedit
        sebelum perbaikan ini tetap terhitung benar saat lunas.
        """
        transaksi.tipe_kepemilikan = mobil.tipe_kepemilikan
        transaksi.persentase_investor = Decimal(str(mobil.persentase_investor or 0))

        if transaksi.status_bayar != PaymentStatus.LUNAS:
            transaksi.laba_investor = Decimal("0")
            transaksi.laba_tpm = transaksi.laba_kotor
            return

        real_total_modal = mobil.total_modal
        laba_split_investor = transaksi.harga_jual - real_total_modal
        laba_investor, _ = self._calculate_profit_split(
            laba_split_investor,
            mobil.tipe_kepemilikan,
            transaksi.persentase_investor,
            mobil.nominal_investor,
            real_total_modal,
        )
        transaksi.laba_investor = laba_investor
        transaksi.laba_tpm = transaksi.laba_kotor - laba_investor

    def create(
        self,
        data: TransaksiMobilCreate,
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Create a new car sales transaction."""
        # 0. Pre-check: Prevent double sale (Database unique constraint fallback)
        existing = self.db.query(TransaksiPenjualanMobil).filter(
            TransaksiPenjualanMobil.mobil_id == data.mobil_id,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL
        ).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Mobil ini sudah memiliki data penjualan ({existing.nomor_transaksi})",
            )

        # Validate car
        mobil = self._validate_mobil(data.mobil_id)
        if mobil.tanggal_aset:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Unit ini sudah dipindah ke aset tetap, tidak bisa dijual",
            )

        # Validate customer if provided
        if data.customer_id:
            self._validate_customer(data.customer_id)

        # Generate transaction number
        nomor_transaksi = self._generate_nomor_transaksi()

        # 1. Process Operational Costs (Immediate)
        for cost_item in data.biaya_operasional:
            biaya = MobilBiayaLainnya(
                mobil_id=mobil.id,
                tanggal=data.tanggal,
                kategori="Operasional Penjualan",
                deskripsi=cost_item.deskripsi,
                jumlah=cost_item.jumlah,
                catatan=f"Ditambahkan saat penjualan {nomor_transaksi}"
            )
            self.db.add(biaya)

        # 2. Process Workshop Integration
        if hasattr(data, 'bengkel_items') and data.bengkel_items and (data.bengkel_items.parts or data.bengkel_items.services):
            no_trans_bengkel = self._generate_nomor_transaksi_bengkel()
            
            trans_bengkel = TransaksiPenjualanBengkel(
                nomor_transaksi=no_trans_bengkel,
                public_receipt_token=secrets.token_urlsafe(32),
                tanggal=data.tanggal,
                customer_id=None,
                nama_customer=f"Persiapan Jual: {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                nomor_plat=mobil.nomor_plat,
                jenis_kendaraan="Mobil",
                status_pengerjaan=WorkshopStatus.SELESAI,
                status_bayar=PaymentStatus.LUNAS, # Internal is always considered paid in this context
                metode_bayar=PaymentMethod.TUNAI, # Internal adjustment
                catatan=f"Otomatis dari Penjualan Mobil {nomor_transaksi}",
                created_by=user_id,
            )
            self.db.add(trans_bengkel)
            self.db.flush()

            total_parts = Decimal("0")
            hpp_parts = Decimal("0")
            
            for part_item in data.bengkel_items.parts:
                part = self.db.query(SparePart).filter(SparePart.id == part_item.part_id).first()
                if not part:
                    raise HTTPException(status_code=404, detail=f"Sparepart ID {part_item.part_id} tidak ditemukan")
                if part.stok < part_item.qty:
                    raise HTTPException(status_code=400, detail=f"Stok {part.nama} tidak cukup")
                
                part.stok -= part_item.qty
                subtotal = part.harga_jual * part_item.qty
                total_parts += subtotal
                hpp_parts += part.harga_beli * part_item.qty
                
                detail_part = DetailTransaksiSpareParts(
                    transaksi_id=trans_bengkel.id,
                    spare_part_id=part.id,
                    qty=part_item.qty,
                    harga_beli=part.harga_beli,
                    harga_jual=part.harga_jual,
                    subtotal=subtotal
                )
                self.db.add(detail_part)

            total_services = Decimal("0")
            for service_item in data.bengkel_items.services:
                subtotal = service_item.harga
                total_services += subtotal
                detail_service = DetailTransaksiServices(
                    transaksi_id=trans_bengkel.id,
                    nama_jasa=service_item.deskripsi,
                    deskripsi=service_item.deskripsi,
                    harga=service_item.harga,
                    qty=1,
                    subtotal=subtotal
                )
                self.db.add(detail_service)

            trans_bengkel.total_parts = total_parts
            trans_bengkel.total_jasa = total_services
            trans_bengkel.subtotal = total_parts + total_services
            trans_bengkel.grand_total = trans_bengkel.subtotal
            trans_bengkel.jumlah_bayar = trans_bengkel.grand_total
            trans_bengkel.hpp_parts = hpp_parts
            trans_bengkel.laba_kotor = trans_bengkel.grand_total - hpp_parts
            trans_bengkel.kategori = 'jual_beli_mobil'
            trans_bengkel.mobil_id = mobil.id

        # Flush costs so they are included in totals calculation
        self.db.flush()
        self.db.refresh(mobil)

        # 3. Calculate totals based on new HPP rules
        # HPP Accounting = Harga Beli + Pengeluaran (Non-Bengkel)
        # As per user request: HPP = Beli + Persiapan (excludes internal repair)
        hpp_accounting = mobil.hpp
        
        # total_part_service = cumulative Part & Service costs (Internal Workshop)
        total_part_service = mobil.total_part_service
        
        # Real Modal (Investment) for profit split calculations
        # Investors split after ALL costs are covered (including internal repairs)
        real_total_modal = hpp_accounting + total_part_service
        
        # Laba Kotor for Transaction Record = Harga Jual - HPP_Accounting
        # Note: Internal repair is handled via separate settlement and recognized as Workshop Profit
        laba_kotor = data.harga_jual - hpp_accounting

        # Laba for Investor Split (Real Profit) = Harga Jual - Real Total Modal
        laba_split_investor = data.harga_jual - real_total_modal

        # Calculate profit split using laba_split_investor
        laba_investor, _ = self._calculate_profit_split(
            laba_split_investor,
            mobil.tipe_kepemilikan,
            mobil.persentase_investor,
            mobil.nominal_investor,
            real_total_modal,
        )
        
        # Determine payment status
        sisa_bayar = data.harga_jual - data.dp
        if sisa_bayar <= 0:
            status_bayar = PaymentStatus.LUNAS
            sisa_bayar = Decimal("0")
        elif data.dp > 0:
            status_bayar = PaymentStatus.CICILAN
        else:
            status_bayar = PaymentStatus.BELUM_LUNAS

        # Booking/DP: defer investor profit until the unit is fully sold (LUNAS).
        if status_bayar == PaymentStatus.LUNAS:
            laba_tpm = laba_kotor - laba_investor
        else:
            laba_investor = Decimal("0")
            laba_tpm = laba_kotor

        # Create transaction
        transaksi = TransaksiPenjualanMobil(
            nomor_transaksi=nomor_transaksi,
            public_receipt_token=secrets.token_urlsafe(32),
            tanggal=data.tanggal,
            mobil_id=data.mobil_id,
            customer_id=data.customer_id,
            nama_pembeli=data.nama_pembeli,
            telepon_pembeli=data.telepon_pembeli,
            alamat_pembeli=data.alamat_pembeli,
            harga_jual=data.harga_jual,
            total_modal=hpp_accounting, # Recording HPP as the modal in transactions table
            laba_kotor=laba_kotor,
            tipe_kepemilikan=mobil.tipe_kepemilikan,
            persentase_investor=mobil.persentase_investor,
            laba_investor=laba_investor,
            laba_tpm=laba_tpm,
            status_bayar=status_bayar,
            metode_bayar=data.metode_bayar,
            dp=data.dp,
            sisa_bayar=sisa_bayar,
            catatan=data.catatan,
            created_by=user_id,
        )

        self.db.add(transaksi)

        # Update car status based on payment
        if status_bayar == PaymentStatus.LUNAS:
            mobil.status = CarStatus.TERJUAL
            mobil.tanggal_terjual = data.tanggal
        else:
            mobil.status = CarStatus.BOOKING
        mobil.harga_jual = data.harga_jual

        # Create piutang if not fully paid (works with or without customer_id)
        if status_bayar != PaymentStatus.LUNAS:
            customer = None
            if data.customer_id:
                customer = self.db.query(Customer).get(data.customer_id)
            piutang = PiutangUsaha(
                nomor_piutang=self._generate_nomor_piutang(),
                tanggal=data.tanggal,
                customer_id=data.customer_id,
                nama_debitur=customer.nama if customer else data.nama_pembeli,
                telepon_debitur=customer.telepon if customer else data.telepon_pembeli,
                alamat_debitur=customer.alamat if customer else data.alamat_pembeli,
                sumber=PiutangSource.JUAL_BELI_MOBIL,
                unit=KasBankSource.JUAL_BELI_MOBIL,
                referensi_id=None,  # Will update after flushing transaksi
                nomor_referensi=nomor_transaksi,
                nominal_piutang=data.harga_jual,
                total_dibayar=Decimal("0"),
                sisa_piutang=data.harga_jual,
                status=PiutangStatus.BELUM_LUNAS if data.dp == 0 else PiutangStatus.SEBAGIAN,
                catatan=f"Piutang penjualan mobil {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                created_by=user_id,
            )
            self.db.add(piutang)
            
        # Flush everything before creating KasBank entries so IDs are available
        self.db.flush()
        
        # Update piutang referensi_id if created
        if status_bayar != PaymentStatus.LUNAS:
            piutang.referensi_id = transaksi.id

            # Record DP as PembayaranPiutang (invariant: Σ pembayaran == total_dibayar).
            # Kas ditulis di blok #4; jangan panggil process_payment_split (dobel kas + dobel dp).
            if data.dp > 0:
                pay_rows = [p for p in (data.payments or []) if p.nominal > 0] or [None]
                for p in pay_rows:
                    nom = p.nominal if p is not None else data.dp
                    metode = p.metode if p is not None else data.metode_bayar
                    self.db.add(PembayaranPiutang(
                        piutang_id=piutang.id,
                        tanggal=data.tanggal,
                        nominal=nom,
                        metode_bayar=metode,
                        catatan=(p.catatan if p and p.catatan else f"DP penjualan mobil {nomor_transaksi}"),
                        created_by=user_id,
                    ))
                    piutang.process_payment(nom)

        # 4. Record DP payment to kas/bank if any
        if data.dp > 0:
            keterangan_prefix = "Lunas" if status_bayar == PaymentStatus.LUNAS else "DP"
            if hasattr(data, 'payments') and data.payments:
                for p in data.payments:
                    if p.nominal > 0:
                        create_kas_entry(
                            db=self.db,
                            tanggal=data.tanggal,
                            tipe=KasBankType.MASUK,
                            nominal=p.nominal,
                            sumber=KasBankSource.JUAL_BELI_MOBIL,
                            metode_bayar=p.metode,
                            referensi_id=transaksi.id,
                            nomor_referensi=transaksi.nomor_transaksi,
                            keterangan=f"{keterangan_prefix} mobil {mobil.merek} {mobil.model} ({mobil.nomor_plat}) - {p.metode}",
                            user_id=user_id,
                            kas_jenis=p.kas_jenis,
                            commit=False # ATOMIC
                        )
            else:
                create_kas_entry(
                    db=self.db,
                    tanggal=data.tanggal,
                    tipe=KasBankType.MASUK,
                    nominal=data.dp,
                    sumber=KasBankSource.JUAL_BELI_MOBIL,
                    metode_bayar=data.metode_bayar,
                    referensi_id=transaksi.id,
                    nomor_referensi=transaksi.nomor_transaksi,
                    keterangan=f"{keterangan_prefix} mobil {mobil.merek} {mobil.model} ({mobil.nomor_plat})",
                    user_id=user_id,
                    commit=False # ATOMIC
                )
        
        # 5. Settle internal workshop debts (bookkeeping only — dompet tidak dipotong).
        # Only when the car sale is LUNAS; otherwise keep internal debts active.
        if status_bayar == PaymentStatus.LUNAS:
            self._settle_unit_financial_obligations(
                mobil, 
                data.tanggal, 
                nomor_transaksi, 
                data.metode_bayar, 
                getattr(data, 'payments', []), 
                user_id
            )

        # FINAL SINGLE COMMIT
        self.db.commit()
        self.db.refresh(transaksi)

        return transaksi



    def reconcile_unsettled_workshop_for_sold_mobils(self) -> int:
        """Auto-heal workshop rows still unpaid while the linked car is already TERJUAL."""
        from app.services.transaksi_bengkel_service import TransaksiBengkelService

        mobil_ids = [
            row[0]
            for row in self.db.query(TransaksiPenjualanBengkel.mobil_id)
            .join(Mobil, Mobil.id == TransaksiPenjualanBengkel.mobil_id)
            .filter(
                Mobil.status == CarStatus.TERJUAL,
                Mobil.deleted_at.is_(None),
                TransaksiPenjualanBengkel.mobil_id.isnot(None),
                TransaksiPenjualanBengkel.status_bayar.notin_(
                    [PaymentStatus.LUNAS, PaymentStatus.BATAL]
                ),
                TransaksiPenjualanBengkel.grand_total > 0,
            )
            .distinct()
            .all()
        ]
        if not mobil_ids:
            return 0

        reconciled = 0
        for mobil_id in mobil_ids:
            mobil = (
                self.db.query(Mobil)
                .options(joinedload(Mobil.bengkel_perbaikan))
                .filter(Mobil.id == mobil_id, Mobil.deleted_at.is_(None))
                .first()
            )
            if not mobil or mobil.status != CarStatus.TERJUAL:
                continue
            self._settle_unit_financial_obligations(
                mobil,
                mobil.tanggal_terjual or get_jakarta_date(),
                "AUTO-RECONCILE",
                PaymentMethod.INTERNAL,
                [],
                None,
            )
            reconciled += 1

        if reconciled:
            self.db.commit()
        return reconciled

    def _settle_unit_financial_obligations(
        self, 
        mobil: Mobil, 
        tanggal: date, 
        ref_no: str, 
        metode_bayar: PaymentMethod = PaymentMethod.TUNAI,
        payments: List[Any] = [],
        user_id: Optional[int] = None
    ):
        """Settle internal workshop debts for a sold unit — bookkeeping only, no wallet movement."""
        from app.models.bengkel import TransaksiPenjualanBengkel
        from app.services.transaksi_bengkel_service import TransaksiBengkelService

        mobil = (
            self.db.query(Mobil)
            .options(joinedload(Mobil.bengkel_perbaikan))
            .filter(Mobil.id == mobil.id)
            .first()
        ) or mobil

        bengkel_service = TransaksiBengkelService(self.db)
        settle_note = f"Terlunasi otomatis saat unit terjual (Ref: {ref_no})"

        self.db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.mobil_id == mobil.id,
            TransaksiPenjualanBengkel.status_bayar.notin_(
                [PaymentStatus.LUNAS, PaymentStatus.BATAL]
            ),
            TransaksiPenjualanBengkel.grand_total > 0,
        ).update({
            "status_bayar": PaymentStatus.LUNAS,
            "jumlah_bayar": TransaksiPenjualanBengkel.grand_total,
            "status_pengerjaan": WorkshopStatus.SELESAI,
            "updated_at": datetime.now(),
        }, synchronize_session='fetch')

        workshop_nos = {
            t.nomor_transaksi
            for t in (mobil.bengkel_perbaikan or [])
            if t.nomor_transaksi
        }
        direct_refs = self.db.query(TransaksiPenjualanBengkel.nomor_transaksi).filter(
            TransaksiPenjualanBengkel.mobil_id == mobil.id,
            TransaksiPenjualanBengkel.kategori == "jual_beli_mobil",
        ).all()
        workshop_nos.update(row[0] for row in direct_refs if row[0])

        internal_piutangs = self.db.query(PiutangUsaha).filter(
            or_(
                PiutangUsaha.nomor_referensi.in_(workshop_nos) if workshop_nos else False,
                PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {mobil.nomor_plat}"),
                PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {mobil.nomor_plat.replace(' ', '')}"),
                # Nama baru (berakhiran "Jual Beli Mobil") dan nama lama yang belum dirapikan skrip
                PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {mobil.nomor_plat} - %"),
                PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {mobil.nomor_plat.replace(' ', '')} - %"),
            ),
            PiutangUsaha.is_internal == True,
            PiutangUsaha.status != PiutangStatus.LUNAS,
        ).all()
        for piutang in internal_piutangs:
            if piutang.nomor_referensi:
                workshop_nos.add(piutang.nomor_referensi)

        for nomor in workshop_nos:
            bengkel_service.settle_internal_debts_for_transaksi(
                nomor,
                user_id=user_id,
                note=settle_note,
            )

    def get_by_id(self, transaksi_id: int) -> TransaksiPenjualanMobil:
        """Get transaction by ID."""
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.customer),
            )
            .filter(TransaksiPenjualanMobil.id == transaksi_id)
            .first()
        )
        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi tidak ditemukan",
            )
        
        # Add piutang_id to the response
        piutang = (
            self.db.query(PiutangUsaha.id, PiutangUsaha.sisa_piutang)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL
            )
            .first()
        )
        if piutang:
            transaksi.piutang_id = piutang.id
            # Sync sisa_bayar with latest piutang status
            transaksi.sisa_bayar = piutang.sisa_piutang

        return transaksi

    def get_by_nomor(self, nomor_transaksi: str) -> Optional[TransaksiPenjualanMobil]:
        """Get transaction by number."""
        return (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.customer),
            )
            .filter(TransaksiPenjualanMobil.nomor_transaksi == nomor_transaksi)
            .first()
        )

    def get_list(
        self,
        skip: int = 0,
        limit: int = 20,
        search: Optional[str] = None,
        customer_id: Optional[int] = None,
        status_bayar: Optional[PaymentStatus] = None,
        tipe_kepemilikan: Optional[OwnershipType] = None,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        sort_by: str = "tanggal",
        sort_order: str = "desc",
        mobil_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Get list of transactions with pagination and filters."""
        # Base query (use outerjoin for mobil because BATAL transactions are detached)
        query = self.db.query(TransaksiPenjualanMobil).options(
            joinedload(TransaksiPenjualanMobil.mobil),
            joinedload(TransaksiPenjualanMobil.customer),
        )

        # Apply default status filter if not explicitly provided
        if not status_bayar:
            # Exclude BATAL from general list unless specifically requested
            query = query.filter(TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL)
        else:
            query = query.filter(TransaksiPenjualanMobil.status_bayar == status_bayar)

        # Search filter
        if search:
            search_filter = f"%{search}%"
            # Use outerjoin to allow searching for cancelled transactions too
            query = query.outerjoin(TransaksiPenjualanMobil.mobil).filter(
                or_(
                    TransaksiPenjualanMobil.nomor_transaksi.ilike(search_filter),
                    TransaksiPenjualanMobil.nama_pembeli.ilike(search_filter),
                    Mobil.nomor_plat.ilike(search_filter),
                    Mobil.merek.ilike(search_filter),
                )
            )

        # Customer filter
        if customer_id:
            query = query.filter(TransaksiPenjualanMobil.customer_id == customer_id)

        # Mobil filter
        if mobil_id:
            query = query.filter(TransaksiPenjualanMobil.mobil_id == mobil_id)

        # Ownership filter
        if tipe_kepemilikan:
            query = query.filter(
                TransaksiPenjualanMobil.tipe_kepemilikan == tipe_kepemilikan
            )

        # Date range filter
        if tanggal_dari:
            query = query.filter(TransaksiPenjualanMobil.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanMobil.tanggal <= tanggal_sampai)

        # Count total
        total = query.count()

        # Sorting
        sort_column = getattr(
            TransaksiPenjualanMobil, sort_by, TransaksiPenjualanMobil.tanggal
        )
        if sort_order == "desc":
            query = query.order_by(sort_column.desc())
        else:
            query = query.order_by(sort_column.asc())

        # Pagination
        transaksis = query.offset(skip).limit(limit).all()

        # Batch fetch piutang info
        if transaksis:
            nomor_refs = [t.nomor_transaksi for t in transaksis]
            piutang_info = self.db.query(
                PiutangUsaha.id, PiutangUsaha.nomor_referensi, PiutangUsaha.sisa_piutang
            ).filter(
                PiutangUsaha.nomor_referensi.in_(nomor_refs),
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL
            ).all()
            
            piutang_map = {p.nomor_referensi: (p.id, p.sisa_piutang) for p in piutang_info}
            
            for t in transaksis:
                info = piutang_map.get(t.nomor_transaksi)
                if info:
                    t.piutang_id, t.sisa_bayar = info

        # Calculate pages
        pages = (total + limit - 1) // limit if limit > 0 else 1

        return {
            "data": transaksis,
            "total": total,
            "page": (skip // limit) + 1 if limit > 0 else 1,
            "size": limit,
            "pages": pages,
        }

    def update_harga_jual(
        self,
        transaksi_id: int,
        harga_baru: Decimal,
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Ubah harga jual sebelum lunas; piutang, sisa, dan laba ikut disesuaikan."""
        transaksi = self.get_by_id(transaksi_id)

        if transaksi.status_bayar in (PaymentStatus.LUNAS, PaymentStatus.BATAL):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Harga jual tidak bisa diubah: transaksi sudah lunas/batal",
            )

        if harga_baru <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Harga jual harus lebih dari 0",
            )

        sudah_bayar = Decimal(transaksi.dp or 0)
        if harga_baru <= sudah_bayar:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Harga jual harus lebih besar dari total pembayaran yang sudah masuk "
                    f"(Rp{sudah_bayar:,.0f})"
                ),
            )

        mobil = (
            self.db.query(Mobil)
            .options(joinedload(Mobil.bengkel_perbaikan))
            .filter(Mobil.id == transaksi.mobil_id)
            .first()
        )
        hpp_accounting = mobil.hpp if mobil else transaksi.total_modal
        real_total_modal = (
            mobil.hpp + mobil.total_part_service if mobil else transaksi.total_modal
        )
        laba_kotor = harga_baru - hpp_accounting
        laba_split_investor = harga_baru - real_total_modal
        laba_investor, _ = self._calculate_profit_split(
            laba_split_investor,
            mobil.tipe_kepemilikan if mobil else transaksi.tipe_kepemilikan,
            mobil.persentase_investor if mobil else transaksi.persentase_investor,
            mobil.nominal_investor if mobil else Decimal("0"),
            real_total_modal,
        )

        lama = transaksi.harga_jual
        transaksi.harga_jual = harga_baru
        transaksi.sisa_bayar = harga_baru - sudah_bayar
        transaksi.status_bayar = (
            PaymentStatus.CICILAN if sudah_bayar > 0 else PaymentStatus.BELUM_LUNAS
        )
        transaksi.laba_kotor = laba_kotor
        if mobil:
            # Snapshot bagi hasil ikut data unit terbaru (edit persentase
            # setelah booking berlaku, bukan persentase saat booking dibuat).
            transaksi.tipe_kepemilikan = mobil.tipe_kepemilikan
            transaksi.persentase_investor = Decimal(str(mobil.persentase_investor or 0))
        # Split investor tetap ditunda sampai lunas (sama seperti alur booking).
        transaksi.laba_investor = Decimal("0")
        transaksi.laba_tpm = laba_kotor

        piutang = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            )
            .first()
        )
        if piutang:
            piutang.nominal_piutang = harga_baru
            piutang.sisa_piutang = harga_baru - piutang.total_dibayar
            piutang.status = (
                PiutangStatus.BELUM_LUNAS
                if piutang.total_dibayar == 0
                else PiutangStatus.SEBAGIAN
            )

        if mobil:
            mobil.harga_jual = harga_baru

        self.db.add(
            PerbaikanDataLog(
                jenis="UBAH_HARGA_JUAL_MOBIL",
                nomor_referensi=transaksi.nomor_transaksi,
                ringkasan=f"Harga jual {lama:,.0f} -> {harga_baru:,.0f}",
                sebelum=str(lama),
                sesudah=str(harga_baru),
                user_id=user_id,
            )
        )

        self.db.commit()
        self.db.refresh(transaksi)
        return transaksi

    def update_payment(
        self,
        transaksi_id: int,
        jumlah_bayar: Decimal,
        payments: List[tuple[PaymentMethod, Decimal, Optional[KasBankJenis]]],
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Process payment for transaction (supports split payments)."""
        transaksi = self.get_by_id(transaksi_id)

        if transaksi.status_bayar == PaymentStatus.LUNAS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi sudah lunas",
            )

        # Update payment
        transaksi.dp += jumlah_bayar
        transaksi.sisa_bayar -= jumlah_bayar

        if transaksi.sisa_bayar <= 0:
            transaksi.status_bayar = PaymentStatus.LUNAS
            transaksi.sisa_bayar = Decimal("0")
        else:
            transaksi.status_bayar = PaymentStatus.CICILAN

        # Update piutang if exists
        piutang = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            )
            .first()
        )
        if piutang:
            piutang.total_dibayar += jumlah_bayar
            piutang.sisa_piutang = transaksi.sisa_bayar
            if transaksi.status_bayar == PaymentStatus.LUNAS:
                piutang.status = PiutangStatus.LUNAS
                piutang.sisa_piutang = Decimal("0")
                piutang.tanggal_lunas = get_jakarta_date()
            else:
                piutang.status = PiutangStatus.SEBAGIAN
            # Invarian: Σ PembayaranPiutang == total_dibayar. Kas ditulis di bawah;
            # jangan panggil process_payment_split (dobel kas + dobel dp).
            for metode, nominal, _kas_jenis in payments:
                if nominal > 0:
                    self.db.add(PembayaranPiutang(
                        piutang_id=piutang.id,
                        tanggal=get_jakarta_date(),
                        nominal=nominal,
                        metode_bayar=metode,
                        catatan=f"Pembayaran cicilan {transaksi.nomor_transaksi}",
                        created_by=user_id,
                    ))

        # Update car status: BOOKING → TERJUAL when fully paid
        if transaksi.status_bayar == PaymentStatus.LUNAS:
            mobil = self.db.query(Mobil).options(
                joinedload(Mobil.bengkel_perbaikan)
            ).filter(Mobil.id == transaksi.mobil_id).first()
            if mobil:
                self._finalize_investor_profit_split(transaksi, mobil)
                # Ensure internal obligations are settled if they weren't already
                self._settle_unit_financial_obligations(
                    mobil, 
                    get_jakarta_date(), 
                    transaksi.nomor_transaksi, 
                    transaksi.metode_bayar, 
                    [], 
                    user_id
                )
                
                if mobil.status == CarStatus.BOOKING:
                    mobil.status = CarStatus.TERJUAL
                    mobil.tanggal_terjual = get_jakarta_date()

        self.db.flush()

        # Record payment to kas/bank
        for metode, nominal, kas_jenis in payments:
            if nominal > 0:
                create_kas_entry(
                    db=self.db,
                    tanggal=get_jakarta_date(),
                    tipe=KasBankType.MASUK,
                    nominal=nominal,
                    sumber=KasBankSource.JUAL_BELI_MOBIL,
                    metode_bayar=metode,
                    referensi_id=transaksi.id,
                    nomor_referensi=transaksi.nomor_transaksi,
                    keterangan=f"Pembayaran cicilan mobil {transaksi.nomor_transaksi} ({metode})",
                    user_id=user_id,
                    kas_jenis=kas_jenis,
                    commit=False
                )

        self.db.commit()
        self.db.refresh(transaksi)

        return transaksi


    def _generate_nomor_hutang(self) -> str:
        """Generate unique payable number for refund DP liabilities."""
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

    def _catat_refund_booking_langsung(
        self,
        transaksi: TransaksiPenjualanMobil,
        refund: Decimal,
        refund_payments: List[Dict[str, Any]],
        user_id: Optional[int] = None,
    ) -> None:
        """Catat refund DP booking sebagai kas KELUAR (satu baris per metode/kas)."""
        entries = []
        for item in refund_payments:
            nominal = Decimal(str(item.get("nominal", 0)))
            if nominal <= 0:
                continue
            kas_jenis = item.get("kas_jenis")
            if kas_jenis is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Pilih kas/bank untuk refund langsung",
                )
            entries.append((item["metode"], kas_jenis, nominal))

        total = sum((nominal for _, _, nominal in entries), Decimal("0"))
        if total != refund:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Total refund langsung ({total}) harus sama dengan sisa DP ({refund})",
            )

        for metode, kas_jenis, nominal in entries:
            create_kas_entry(
                db=self.db,
                tanggal=get_jakarta_date(),
                tipe=KasBankType.KELUAR,
                nominal=nominal,
                sumber=KasBankSource.JUAL_BELI_MOBIL,
                metode_bayar=metode,
                referensi_id=transaksi.id,
                nomor_referensi=transaksi.nomor_transaksi,
                keterangan=f"Refund DP pembatalan booking {transaksi.nomor_transaksi}",
                kas_jenis=kas_jenis,
                user_id=user_id,
                commit=False,
            )

    def cancel_booking(
        self,
        transaksi_id: int,
        penalti: Decimal = Decimal("0"),
        refund_mode: str = "HUTANG",
        refund_payments: Optional[List[Dict[str, Any]]] = None,
        alasan: str = "",
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Cancel a booking, recognize penalty income, and refund the remaining DP.

        refund_mode:
          - "LANGSUNG": refund dibayar sekarang. `refund_payments` berisi
            [{metode, kas_jenis, nominal}] dan totalnya harus sama dengan sisa DP.
            Dicatat sebagai kas KELUAR.
          - "HUTANG" (default): refund ditunda sebagai hutang uang muka penjualan,
            kas tidak berubah, dan dilunasi dari menu Hutang.
        """
        if refund_mode not in ("LANGSUNG", "HUTANG"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mode refund harus LANGSUNG atau HUTANG",
            )
        transaksi = self.get_by_id(transaksi_id)

        # Validate: must be a non-LUNAS booking
        if transaksi.status_bayar == PaymentStatus.LUNAS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi sudah lunas, tidak bisa dibatalkan",
            )

        if transaksi.status_bayar == PaymentStatus.BATAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi booking sudah dibatalkan",
            )

        mobil = self.db.query(Mobil).filter(Mobil.id == transaksi.mobil_id).first()
        if not mobil or mobil.status != CarStatus.BOOKING:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mobil tidak dalam status BOOKING",
            )

        dp_terbayar = transaksi.dp
        if penalti > dp_terbayar:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Penalti ({penalti}) tidak boleh melebihi DP terbayar ({dp_terbayar})",
            )

        refund = dp_terbayar - penalti

        if refund > 0 and self.db.bind is not None and self.db.bind.dialect.name == "mysql":
            ensure_hutang_sumber_enum(self.db)

        # 1. Revert car status to TERSEDIA and DETACH transaction
        mobil.status = CarStatus.TERSEDIA
        mobil.tanggal_terjual = None
        
        # 2. Update transaction status and detach from mobil
        transaksi.status_bayar = PaymentStatus.BATAL
        transaksi.mobil_id = None  # Crucial: Allow car to be sold again
        
        # Penalty is recognized as JB Mobil other income (laba_tpm on BATAL tx).
        # Do not treat cancellation as a unit sale.
        transaksi.harga_jual = Decimal("0")
        transaksi.total_modal = Decimal("0")
        transaksi.laba_kotor = Decimal("0")
        transaksi.laba_investor = Decimal("0")
        transaksi.laba_tpm = penalti
        transaksi.dp = Decimal("0")
        transaksi.sisa_bayar = Decimal("0")
        
        catatan_batal = f"DIBATALKAN - DP: {dp_terbayar}, Penalti: {penalti}, Refund: {refund}"
        if alasan:
            catatan_batal += f" | Alasan: {alasan}"
        transaksi.catatan = catatan_batal

        # 3. Mark piutang as BATAL (if any)
        piutang = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            )
            .first()
        )
        if piutang:
            piutang.status = PiutangStatus.BATAL
            piutang.sisa_piutang = Decimal("0")
            piutang.catatan = f"Booking dibatalkan. {catatan_batal}"

# 4. Nota bengkel perbaikan unit TIDAK dibatalkan saat booking batal.
        # Invarian 22: pembatalan jual = batal transaksi jual, bukan batal modal
        # unit. Sparepart sudah terpakai dan tidak kembali ke stok, jadi biaya
        # perbaikan tetap menjadi modal mobil; piutang/hutang internal bengkel
        # dibiarkan terbuka dan baru diselesaikan saat unit benar-benar terjual.
        # (Sebelumnya blok ini mem-void nota + piutang/hutang internal + meng-nol-kan
        # kas, sehingga modal unit kehilangan biaya perbaikan — kasus
        # BGL2612070004 / D 8874 GO, 9 Des 2026.)

        self.db.flush()

        # 5a. Refund langsung: kas keluar sekarang sesuai metode/kas yang dipilih.
        if refund > 0 and refund_mode == "LANGSUNG":
            self._catat_refund_booking_langsung(transaksi, refund, refund_payments or [], user_id)

        # 5b. Refund ditunda: hutang uang muka penjualan. Kas tetap sampai dilunasi
        # dari menu Hutang.
        if refund > 0 and refund_mode == "HUTANG":
            refund_hutang = HutangUsaha(
                nomor_hutang=self._generate_nomor_hutang(),
                tanggal=get_jakarta_date(),
                sumber=HutangSource.UANG_MUKA_PENJUALAN,
                unit=KasBankSource.JUAL_BELI_MOBIL,
                referensi_id=transaksi.id,
                nomor_referensi=transaksi.nomor_transaksi,
                nama_kreditur=transaksi.nama_pembeli,
                telepon_kreditur=transaksi.telepon_pembeli,
                alamat_kreditur=transaksi.alamat_pembeli,
                nominal_hutang=refund,
                total_dibayar=Decimal("0"),
                sisa_hutang=refund,
                status=HutangStatus.BELUM_LUNAS,
                catatan=f"Refund DP pembatalan booking {transaksi.nomor_transaksi}. {catatan_batal}",
                created_by=user_id,
            )
            self.db.add(refund_hutang)

        try:
            self.db.commit()
            self.db.refresh(transaksi)
        except SQLAlchemyError as exc:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=(
                    "Gagal menyimpan pembatalan booking. "
                    "Pastikan migration database terbaru sudah dijalankan "
                    f"(alembic upgrade head). Detail: {exc.orig}"
                    if getattr(exc, "orig", None)
                    else f"Gagal menyimpan pembatalan booking: {exc}"
                ),
            ) from exc

        return transaksi

    def _reverse_sale_kas_entries(
        self,
        transaksi: TransaksiPenjualanMobil,
        user_id: Optional[int] = None,
        refund_kas: Optional[Dict[str, Any]] = None,
        nomor_referensi: Optional[List[str]] = None,
    ) -> List[str]:
        """Reverse all cash book entries tied to a sale transaction.

        refund_kas (metode, kas_jenis): kas tempat refund keluar untuk pembalikan
        uang masuk pembeli. Tanpa itu, refund keluar dari kas asal masing-masing.

        nomor_referensi: ikut membalik jurnal dengan nomor lain yang masih milik
        penjualan yang sama (mis. nomor piutang untuk DP/cicilan).
        """
        refs = list(nomor_referensi or [transaksi.nomor_transaksi])
        kas_entries = (
            self.db.query(KasBank)
            .filter(KasBank.nomor_referensi.in_(refs))
            .order_by(KasBank.tanggal, KasBank.id)
            .all()
        )

        nomor_void: List[str] = []
        for entry in kas_entries:
            reverse_type = KasBankType.KELUAR if entry.tipe == KasBankType.MASUK else KasBankType.MASUK
            metode = entry.metode_bayar
            jenis = entry.jenis
            if refund_kas and reverse_type == KasBankType.KELUAR:
                metode = refund_kas["metode"]
                jenis = refund_kas["kas_jenis"]
            jurnal = create_kas_entry(
                db=self.db,
                tanggal=get_jakarta_date(),
                tipe=reverse_type,
                nominal=entry.nominal,
                sumber=entry.sumber,
                metode_bayar=metode,
                referensi_id=entry.referensi_id or transaksi.id,
                nomor_referensi=entry.nomor_referensi,
                keterangan=f"[VOID] Pembatalan penjualan mobil {transaksi.nomor_transaksi}: {entry.keterangan}",
                kas_jenis=jenis,
                allow_negative=True,
                commit=False,
            )
            nomor_void.append(jurnal.nomor_transaksi)
        return nomor_void

    def reverse_investor_disbursement(
        self,
        transaksi_id: int,
        alasan: str = "",
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Reverse all investor disbursement entries for a sold car."""
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.rincian_pencairan),
            )
            .filter(TransaksiPenjualanMobil.id == transaksi_id)
            .first()
        )

        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi penjualan tidak ditemukan",
            )

        if transaksi.tipe_kepemilikan != OwnershipType.INVESTOR:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Hanya transaksi mobil investor yang memiliki reversal pencairan",
            )

        if not transaksi.rincian_pencairan:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tidak ada dana investor yang perlu direversal",
            )

        if all("[REVERSED]" in (detail.catatan or "") for detail in transaksi.rincian_pencairan):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Pencairan investor ini sudah pernah direversal",
            )

        payout_entries = (
            self.db.query(KasBank)
            .filter(
                KasBank.referensi_id == transaksi.id,
                KasBank.nomor_referensi == transaksi.nomor_transaksi,
                KasBank.sumber == KasBankSource.JUAL_BELI_MOBIL,
                KasBank.tipe == KasBankType.KELUAR,
                KasBank.keterangan.ilike("%Pencairan Investor%"),
            )
            .all()
        )

        for entry in payout_entries:
            create_kas_entry(
                db=self.db,
                tanggal=get_jakarta_date(),
                tipe=KasBankType.MASUK,
                nominal=entry.nominal,
                sumber=entry.sumber,
                metode_bayar=entry.metode_bayar,
                referensi_id=transaksi.id,
                nomor_referensi=transaksi.nomor_transaksi,
                keterangan=f"[REVERSAL] Pembalikan pencairan investor {transaksi.nomor_transaksi}: {entry.keterangan}",
                kas_jenis=entry.jenis,
                allow_negative=True,
                commit=False,
            )

        for detail in list(transaksi.rincian_pencairan or []):
            current_note = (detail.catatan or "").strip()
            if "[REVERSED]" not in current_note:
                detail.catatan = f"[REVERSED] {current_note}".strip()

        transaksi.nominal_pencairan = Decimal("0")
        transaksi.tanggal_pencairan = None
        transaksi.status_pencairan = InvestorDisbursementStatus.BELUM_DICAIRKAN
        transaksi.catatan_pencairan = (
            f"Reversal pencairan investor dilakukan. {alasan}".strip()
            if alasan
            else "Reversal pencairan investor dilakukan."
        )

        self.db.commit()
        self.db.refresh(transaksi)
        return transaksi

    def _piutang_penjualan(self, transaksi: TransaksiPenjualanMobil) -> Optional[PiutangUsaha]:
        """Piutang yang lahir dari nota penjualan mobil ini, bila ada."""
        return (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            )
            .order_by(PiutangUsaha.id.desc())
            .first()
        )

    def _unsettle_unit_repairs(
        self,
        transaksi: TransaksiPenjualanMobil,
        mobil: Mobil,
    ) -> None:
        """Buka kembali piutang/hutang internal bengkel yang dilunaskan saat unit terjual.

        Pembatalan menjual membatalkan TRANSAKSI JUAL, bukan perbaikan unit:
        - sparepart yang sudah dipakai tetap terpakai (tidak kembali ke stok);
        - biaya bengkel tetap menjadi modal mobil (MobilPartService tidak dihapus);
        - piutang/hutang internal kembali BELUM_LUNAS, bukan di-void.
        """
        mobil = (
            self.db.query(Mobil)
            .options(joinedload(Mobil.bengkel_perbaikan))
            .filter(Mobil.id == mobil.id)
            .first()
        ) or mobil

        workshop_nos = {
            t.nomor_transaksi
            for t in (mobil.bengkel_perbaikan or [])
            if t.nomor_transaksi
        }
        settle_notes = (
            f"Terlunasi otomatis saat unit terjual (Ref: {transaksi.nomor_transaksi})",
            "Terlunasi otomatis saat unit terjual (Ref: AUTO-RECONCILE)",
            "AUTO-SYNC: Dilunaskan karena unit mobil sudah terjual",
            "AUTO-SYNC: Pelunasan saat mobil sudah terjual",
        )

        def clean_note(note: Optional[str]) -> str:
            text = note or ""
            for marker in settle_notes:
                text = text.replace(f" | {marker}", "").replace(marker, "")
            return text.strip(" |")

        piutang_note_filter = or_(*[
            PiutangUsaha.catatan.ilike(f"%{marker}%") for marker in settle_notes
        ])

        # Referensi jurnal bengkel bisa tidak lagi terhubung ke mobil (data lama).
        # Ikutkan piutang internal yang namanya menunjuk unit ini dan punya jejak
        # pelunasan otomatis saat unit terjual.
        settled_refs = set(workshop_nos)
        plat = (mobil.nomor_plat or "").strip()
        if plat:
            legacy_rows = (
                self.db.query(PiutangUsaha)
                .filter(
                    PiutangUsaha.is_internal == True,  # noqa: E712
                    PiutangUsaha.status != PiutangStatus.BATAL,
                    piutang_note_filter,
                    or_(
                        PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {plat}"),
                        PiutangUsaha.nama_debitur.ilike(f"JB MOBIL - {plat} - %"),
                        PiutangUsaha.nama_debitur.ilike(
                            f"JB MOBIL - {plat.replace(' ', '')}"
                        ),
                        PiutangUsaha.nama_debitur.ilike(
                            f"JB MOBIL - {plat.replace(' ', '')} - %"
                        ),
                    ),
                )
                .all()
            )
            settled_refs.update(
                p.nomor_referensi for p in legacy_rows if p.nomor_referensi
            )
        if not settled_refs:
            return

        piutang_rows = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi.in_(settled_refs),
                PiutangUsaha.is_internal == True,  # noqa: E712
                PiutangUsaha.status != PiutangStatus.BATAL,
                piutang_note_filter,
            )
            .all()
        )
        hutang_rows = (
            self.db.query(HutangUsaha)
            .filter(
                HutangUsaha.nomor_referensi.in_(settled_refs),
                HutangUsaha.is_internal == True,  # noqa: E712
                HutangUsaha.status != HutangStatus.BATAL,
                or_(*[
                    HutangUsaha.catatan.ilike(f"%{marker}%") for marker in settle_notes
                ]),
            )
            .all()
        )

        def restore(row, nominal_attr: str, sisa_attr: str, lunas, sebagian, belum) -> Decimal:
            paid = sum((p.nominal for p in row.pembayaran), Decimal("0"))
            nominal = getattr(row, nominal_attr) or Decimal("0")
            sisa = max(Decimal("0"), nominal - paid)
            row.total_dibayar = paid
            setattr(row, sisa_attr, sisa)
            if sisa <= 0:
                row.status = lunas
            elif paid > 0:
                row.status = sebagian
                row.tanggal_lunas = None
            else:
                row.status = belum
                row.tanggal_lunas = None
            row.catatan = clean_note(row.catatan)
            return paid

        for p in piutang_rows:
            restore(
                p, "nominal_piutang", "sisa_piutang",
                PiutangStatus.LUNAS, PiutangStatus.SEBAGIAN, PiutangStatus.BELUM_LUNAS,
            )
        for h in hutang_rows:
            restore(
                h, "nominal_hutang", "sisa_hutang",
                HutangStatus.LUNAS, HutangStatus.SEBAGIAN, HutangStatus.BELUM_LUNAS,
            )

        # Samakan status bayar nota bengkel dengan pembayaran nyata yang tersisa.
        piutang_by_no = {p.nomor_referensi: p for p in piutang_rows}
        for nomor in {
            n for n in (
                *(p.nomor_referensi for p in piutang_rows),
                *(h.nomor_referensi for h in hutang_rows),
            ) if n
        }:
            bengkel = (
                self.db.query(TransaksiPenjualanBengkel)
                .filter(TransaksiPenjualanBengkel.nomor_transaksi == nomor)
                .first()
            )
            if not bengkel or bengkel.status_bayar == PaymentStatus.BATAL:
                continue
            piutang = piutang_by_no.get(nomor)
            paid = (
                sum((p.nominal for p in piutang.pembayaran), Decimal("0"))
                if piutang else Decimal("0")
            )
            bengkel.jumlah_bayar = paid
            if paid >= (bengkel.grand_total or Decimal("0")):
                bengkel.status_bayar = PaymentStatus.LUNAS
            elif paid > 0:
                bengkel.status_bayar = PaymentStatus.SEBAGIAN
            else:
                bengkel.status_bayar = PaymentStatus.BELUM_LUNAS

    def cancel_sale(
        self,
        transaksi_id: int,
        alasan: str = "",
        user_id: Optional[int] = None,
        refund_mode: str = "LANGSUNG",
        refund_kas: Optional[Dict[str, Any]] = None,
    ) -> TransaksiPenjualanMobil:
        """Cancel a completed car sale and reverse related finance.

        refund_mode:
          - "LANGSUNG": semua uang masuk pembeli dibalik sekarang. Refund keluar dari
            `refund_kas` (metode, kas_jenis) bila diisi, kalau tidak dari kas asal.
          - "HUTANG": kas tidak bergerak; sisa uang yang diterima (masuk - keluar)
            dicatat sebagai hutang uang muka penjualan, dilunasi dari menu Hutang.
        """
        if refund_mode not in ("LANGSUNG", "HUTANG"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Mode refund harus LANGSUNG atau HUTANG",
            )
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.rincian_pencairan),
            )
            .filter(TransaksiPenjualanMobil.id == transaksi_id)
            .first()
        )

        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi penjualan tidak ditemukan",
            )

        if transaksi.status_bayar != PaymentStatus.LUNAS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Hanya transaksi lunas yang dapat dibatalkan lewat pembatalan penjualan",
            )

        mobil = transaksi.mobil or self.db.query(Mobil).filter(Mobil.id == transaksi.mobil_id).first()
        if not mobil:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mobil terkait tidak ditemukan",
            )

        disbursement_details = list(transaksi.rincian_pencairan or [])
        disbursement_total = sum((d.nominal for d in disbursement_details), Decimal("0"))
        all_reversed = bool(disbursement_details) and all(
            "[REVERSED]" in (detail.catatan or "") for detail in disbursement_details
        )
        if (transaksi.status_pencairan == InvestorDisbursementStatus.DICAIRKAN) or (disbursement_total > 0 and not all_reversed):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tidak dapat membatalkan penjualan karena dana investor sudah dicairkan. Lakukan reversal pencairan investor terlebih dahulu.",
            )

        # 1. Perbaikan unit tidak dibatalkan: sparepart sudah terpakai dan biaya
        # bengkel tetap menjadi modal mobil. Yang dibuka kembali hanya piutang/
        # hutang internal yang tadi dilunaskan otomatis karena unit terjual.
        self._unsettle_unit_repairs(transaksi, mobil)

        # 2. Refund: langsung membalik kas, atau ditunda sebagai hutang.
        # Cicilan pembeli tercatat di jurnal dengan nomor piutang (PTG...), bukan
        # nomor nota (MBL...), jadi keduanya wajib ikut dibalik.
        piutang = self._piutang_penjualan(transaksi)
        nomor_uang = [transaksi.nomor_transaksi]
        if piutang:
            nomor_uang.append(piutang.nomor_piutang)
        kas_sale = (
            self.db.query(KasBank)
            .filter(KasBank.nomor_referensi.in_(nomor_uang))
            .all()
        )
        net_diterima = sum(
            (k.nominal if k.tipe == KasBankType.MASUK else -k.nominal for k in kas_sale),
            Decimal("0"),
        )

        if refund_mode == "LANGSUNG":
            kas_void = self._reverse_sale_kas_entries(
                transaksi, user_id, refund_kas=refund_kas, nomor_referensi=nomor_uang
            )
        else:
            kas_void = []
            if net_diterima > 0:
                if self.db.bind is not None and self.db.bind.dialect.name == "mysql":
                    ensure_hutang_sumber_enum(self.db)
                self.db.add(HutangUsaha(
                    nomor_hutang=self._generate_nomor_hutang(),
                    tanggal=get_jakarta_date(),
                    sumber=HutangSource.UANG_MUKA_PENJUALAN,
                    unit=KasBankSource.JUAL_BELI_MOBIL,
                    referensi_id=transaksi.id,
                    nomor_referensi=transaksi.nomor_transaksi,
                    nama_kreditur=transaksi.nama_pembeli,
                    telepon_kreditur=transaksi.telepon_pembeli,
                    alamat_kreditur=transaksi.alamat_pembeli,
                    nominal_hutang=net_diterima,
                    total_dibayar=Decimal("0"),
                    sisa_hutang=net_diterima,
                    status=HutangStatus.BELUM_LUNAS,
                    catatan=f"Refund penjualan dibatalkan {transaksi.nomor_transaksi}. {alasan or ''}".strip(),
                    created_by=user_id,
                ))

        # 3. Mark sale as cancelled and release the car back to inventory.
        # Nilai modal/harga jual asli dipertahankan sebagai jejak audit, tetapi
        # laba_tpm/laba_investor wajib dinolkan: laporan laba rugi menjumlahkan
        # laba_tpm transaksi BATAL sebagai pendapatan penalti pembatalan
        # booking, jadi laba penjualan lama yang dipertahankan akan terhitung
        # lagi sebagai penalti (kasus VOID MBL2611300001, Rp69.606.000).
        # Nilai laba lama dicatat di catatan + audit pembatalan_keuangan.
        laba_tpm_lama = transaksi.laba_tpm or Decimal("0")
        laba_investor_lama = transaksi.laba_investor or Decimal("0")
        transaksi.laba_tpm = Decimal("0")
        transaksi.laba_investor = Decimal("0")
        transaksi.status_bayar = PaymentStatus.BATAL
        transaksi.catatan = (transaksi.catatan or "").strip()
        if transaksi.catatan:
            transaksi.catatan += " | "
        transaksi.catatan += (
            f"DIBATALKAN - Laba TPM lama: {laba_tpm_lama}, "
            f"Laba investor lama: {laba_investor_lama}"
        )
        if alasan:
            transaksi.catatan += f" | Alasan: {alasan}"

        # 3b. Piutang penjualan ikut batal: sisa tagihan dan riwayat cicilannya
        # tidak boleh lagi dihitung sebagai piutang aktif.
        if piutang:
            piutang.status = PiutangStatus.BATAL
            piutang.sisa_piutang = Decimal("0")
            piutang.catatan = (
                f"Penjualan dibatalkan {transaksi.nomor_transaksi}. {alasan or ''}"
            ).strip()

        # 4. Audit pembatalan keuangan.
        self.db.add(PembatalanKeuangan(
            jenis="PENJUALAN_MOBIL",
            nomor_dokumen=transaksi.nomor_transaksi,
            dokumen_id=transaksi.id,
            ringkasan=f"Pembatalan penjualan mobil {transaksi.nama_pembeli or ''}".strip(),
            nominal=net_diterima,
            alasan=alasan or "Pembatalan penjualan mobil",
            kas_nomor=", ".join(kas_void) if kas_void else None,
            dibatalkan_at=get_jakarta_now().replace(tzinfo=None),
            dibatalkan_by=user_id,
        ))

        mobil.status = CarStatus.TERSEDIA
        mobil.tanggal_terjual = None
        transaksi.mobil_id = None

        self.db.commit()
        self.db.refresh(transaksi)
        return transaksi

    def get_by_id(self, transaksi_id: int) -> TransaksiPenjualanMobil:
        """Get transaction by ID."""
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.customer),
            )
            .filter(TransaksiPenjualanMobil.id == transaksi_id)
            .first()
        )
        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi tidak ditemukan",
            )
        
        # Add piutang_id to the response
        piutang = (
            self.db.query(PiutangUsaha.id, PiutangUsaha.sisa_piutang)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL
            )
            .first()
        )
        if piutang:
            transaksi.piutang_id = piutang.id
            # Sync sisa_bayar with latest piutang status
            transaksi.sisa_bayar = piutang.sisa_piutang

        return transaksi


    def get_summary(
        self,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        search: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Get sales summary statistics."""
        # Base query
        query = self.db.query(TransaksiPenjualanMobil)

        if tanggal_dari:
            query = query.filter(TransaksiPenjualanMobil.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanMobil.tanggal <= tanggal_sampai)

        if search:
            q = f"%{search}%"
            query = query.outerjoin(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id).filter(
                or_(
                    TransaksiPenjualanMobil.nomor_transaksi.ilike(q),
                    Mobil.nama_pembeli.ilike(q),
                    Mobil.nomor_plat.ilike(q),
                    Mobil.merek.ilike(q),
                    Mobil.model.ilike(q),
                )
            )

        # Total transactions
        total_count = query.count()

        # Payment Status Counts
        lunas_count = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS).count()
        partial_count = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.CICILAN).count()
        unpaid_count = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.BELUM_LUNAS).count()
        batal_count = query.filter(TransaksiPenjualanMobil.status_bayar == PaymentStatus.BATAL).count()

        # Aggregate values (Excluding BATAL for financial totals)
        aggregates = (
            query.filter(TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL)
            .outerjoin(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id)
            .with_entities(
                func.sum(TransaksiPenjualanMobil.harga_jual).label("total_penjualan"),
                func.sum(TransaksiPenjualanMobil.total_modal).label("total_modal"),
                func.sum(Mobil.harga_beli).label("total_harga_beli"),
                func.sum(TransaksiPenjualanMobil.laba_kotor).label("total_laba_kotor"),
                func.sum(TransaksiPenjualanMobil.laba_investor).label("total_laba_investor"),
                func.sum(TransaksiPenjualanMobil.laba_tpm).label("total_laba_tpm"),
                func.sum(TransaksiPenjualanMobil.dp).label("total_dp"),
            ).first()
        )
        
        # Sold IDs in period. Booking/DP transactions are not realized sales yet,
        # so their repair costs stay capitalized in stock and do not hit P&L.
        sold_q_base = self.db.query(TransaksiPenjualanMobil.mobil_id).join(
            Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id
        ).filter(
            TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
            Mobil.status == CarStatus.TERJUAL,
        )
        if tanggal_dari: sold_q_base = sold_q_base.filter(Mobil.tanggal_terjual >= tanggal_dari)
        if tanggal_sampai: sold_q_base = sold_q_base.filter(Mobil.tanggal_terjual <= tanggal_sampai)
        
        sold_mobil_ids = [r[0] for r in sold_q_base.all()]

        # Total Bengkel for SOLD units only (Accrual)
        bengkel_parts_sold_q = self.db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
            *internal_mobil_workshop_filters(),
            TransaksiPenjualanBengkel.mobil_id.in_(sold_mobil_ids) if sold_mobil_ids else False
        )
        
        # Any manual operational costs keyed as Perawatan Bengkel for SOLD units
        bengkel_tambahan_sold_q = self.db.query(func.sum(MobilBiayaLainnya.jumlah)).filter(
            MobilBiayaLainnya.kategori == "Perawatan Bengkel",
            MobilBiayaLainnya.mobil_id.in_(sold_mobil_ids) if sold_mobil_ids else False
        )
        
        total_biaya_bengkel_sold = float((bengkel_parts_sold_q.scalar() or 0) + (bengkel_tambahan_sold_q.scalar() or 0))

        # Total Bengkel (All workshop transactions in period for overall summary)
        bengkel_parts_all_q = self.db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
            *internal_mobil_workshop_filters(),
        )
        if tanggal_dari: bengkel_parts_all_q = bengkel_parts_all_q.filter(TransaksiPenjualanBengkel.tanggal >= tanggal_dari)
        if tanggal_sampai: bengkel_parts_all_q = bengkel_parts_all_q.filter(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)
        
        total_biaya_bengkel_all = float(bengkel_parts_all_q.scalar() or 0)

        # Unpaid values (Sisa Bayar)
        unpaid_value = (
            query.filter(TransaksiPenjualanMobil.status_bayar.in_([PaymentStatus.BELUM_LUNAS, PaymentStatus.CICILAN]))
            .with_entities(func.sum(TransaksiPenjualanMobil.sisa_bayar))
            .scalar()
            or Decimal("0")
        )

        # --- NEW CASH BREAKDOWN FOR WALLET ---
        # 1. Total Tunai (Payments entering KAS_UNIT_MOBIL)
        total_tunai_q = self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_MOBIL,
            KasBank.tipe == KasBankType.MASUK,
            or_(
                KasBank.sumber == KasBankSource.JUAL_BELI_MOBIL,
                KasBank.sumber == KasBankSource.PIUTANG
            )
        ).filter(~KasBank.keterangan.ilike("%Akun Utama%"))
        
        # 2. Total Transfer (Payments directly to Main Bank)
        total_transfer_q = self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.BANK_UTAMA,
            KasBank.tipe == KasBankType.MASUK,
            or_(
                KasBank.sumber == KasBankSource.JUAL_BELI_MOBIL,
                KasBank.sumber == KasBankSource.PIUTANG
            )
        )

        # 3. Total Dana Dari Utama (Replenishment)
        total_dana_dari_utama_q = self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_MOBIL,
            KasBank.tipe == KasBankType.MASUK,
            KasBank.keterangan.ilike("%Akun Utama%")
        )

        total_dana_keluar_q = self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_MOBIL,
            KasBank.tipe == KasBankType.KELUAR
        )

        if tanggal_dari:
            total_tunai_q = total_tunai_q.filter(KasBank.tanggal >= tanggal_dari)
            total_transfer_q = total_transfer_q.filter(KasBank.tanggal >= tanggal_dari)
            total_dana_dari_utama_q = total_dana_dari_utama_q.filter(KasBank.tanggal >= tanggal_dari)
            total_dana_keluar_q = total_dana_keluar_q.filter(KasBank.tanggal >= tanggal_dari)
        if tanggal_sampai:
            total_tunai_q = total_tunai_q.filter(KasBank.tanggal <= tanggal_sampai)
            total_transfer_q = total_transfer_q.filter(KasBank.tanggal <= tanggal_sampai)
            total_dana_dari_utama_q = total_dana_dari_utama_q.filter(KasBank.tanggal <= tanggal_sampai)
            total_dana_keluar_q = total_dana_keluar_q.filter(KasBank.tanggal <= tanggal_sampai)
        
        # 4. Total car purchases in period (Realization)
        total_pembelian_period_q = self.db.query(func.sum(Mobil.harga_beli)).filter(Mobil.deleted_at.is_(None))
        if tanggal_dari: total_pembelian_period_q = total_pembelian_period_q.filter(Mobil.tanggal_masuk >= tanggal_dari)
        if tanggal_sampai: total_pembelian_period_q = total_pembelian_period_q.filter(Mobil.tanggal_masuk <= tanggal_sampai)
        total_pembelian_period = float(total_pembelian_period_q.scalar() or 0)

        # Preparation Costs (Operational Expenses for Car Unit) - All in period (User requirement)
        prep_q = self.db.query(func.sum(MobilBiayaLainnya.jumlah)).filter(
            MobilBiayaLainnya.kategori != "Perawatan Bengkel"
        )
        if tanggal_dari: prep_q = prep_q.filter(MobilBiayaLainnya.tanggal >= tanggal_dari)
        if tanggal_sampai: prep_q = prep_q.filter(MobilBiayaLainnya.tanggal <= tanggal_sampai)
        total_prep = float(prep_q.scalar() or 0)
        # Breakdown of bengkel per mobil
        
        bengkel_mobil_query = self.db.query(
            Mobil.model,
            Mobil.nomor_plat,
            func.sum(TransaksiPenjualanBengkel.grand_total)
        ).join(
            Mobil, TransaksiPenjualanBengkel.mobil_id == Mobil.id
        ).filter(
            *internal_mobil_workshop_filters(),
        )
        if tanggal_dari: bengkel_mobil_query = bengkel_mobil_query.filter(TransaksiPenjualanBengkel.tanggal >= tanggal_dari)
        if tanggal_sampai: bengkel_mobil_query = bengkel_mobil_query.filter(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)
        
        bengkel_mobil_parts = bengkel_mobil_query.group_by(Mobil.model, Mobil.nomor_plat).all()
        
        bengkel_tambahan_mobil_query = self.db.query(
            Mobil.model,
            Mobil.nomor_plat,
            func.sum(MobilBiayaLainnya.jumlah)
        ).join(
            Mobil, MobilBiayaLainnya.mobil_id == Mobil.id
        ).filter(
            MobilBiayaLainnya.kategori == "Perawatan Bengkel"
        )
        if tanggal_dari: bengkel_tambahan_mobil_query = bengkel_tambahan_mobil_query.filter(MobilBiayaLainnya.tanggal >= tanggal_dari)
        if tanggal_sampai: bengkel_tambahan_mobil_query = bengkel_tambahan_mobil_query.filter(MobilBiayaLainnya.tanggal <= tanggal_sampai)
        
        bengkel_tambahan_mobil = bengkel_tambahan_mobil_query.group_by(Mobil.model, Mobil.nomor_plat).all()
        
        # Combine
        bengkel_per_mobil = {}
        for row in bengkel_mobil_parts:
            key = f"{row[0]} ({row[1]})" if row[0] and row[1] else (row[0] or row[1] or "Unknown")
            bengkel_per_mobil[key] = bengkel_per_mobil.get(key, 0) + float(row[2] or 0)
            
        for row in bengkel_tambahan_mobil:
            key = f"{row[0]} ({row[1]})" if row[0] and row[1] else (row[0] or row[1] or "Unknown")
            bengkel_per_mobil[key] = bengkel_per_mobil.get(key, 0) + float(row[2] or 0)

        # Get list of sold car IDs and their model/plat strings for matching
        sold_q = self.db.query(TransaksiPenjualanMobil.mobil_id, Mobil.model, Mobil.nomor_plat).join(
            Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id
        ).filter(
            TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
            Mobil.status == CarStatus.TERJUAL,
        )
        if tanggal_dari: sold_q = sold_q.filter(Mobil.tanggal_terjual >= tanggal_dari)
        if tanggal_sampai: sold_q = sold_q.filter(Mobil.tanggal_terjual <= tanggal_sampai)
        
        sold_results = sold_q.all()
        sold_ids = [{"mobil_id": r[0]} for r in sold_results]
        sold_keys = {f"{r[1]} ({r[2]})" if r[1] and r[2] else (r[1] or r[2] or "Unknown") for r in sold_results}

        # Calculate bengkel costs for unsold cars only
        total_biaya_bengkel_unsold = 0
        for key, val in bengkel_per_mobil.items():
            if key not in sold_keys:
                total_biaya_bengkel_unsold += val

        # Calculate total dynamic modal (Full cost: Price + Prep + Dandan)
        total_full_modal = Decimal("0")
        total_external_modal = Decimal("0") # Just price + prep
        for m_id in [r[0] for r in sold_results]:
            m_obj = self.db.query(Mobil).get(m_id)
            if m_obj:
                total_full_modal += m_obj.total_modal
                total_external_modal += m_obj.hpp
        
        # This is the TRUE external gross profit (Sales - (Buy + Prep + PartsCost))
        # But for unit net, we use full modal (including internal profit transfer)
        # Use full modal for accurate profit split on sold cars
        dynamic_laba_unit = Decimal(aggregates.total_penjualan or 0) - total_full_modal
        total_laba_kotor_val = float(dynamic_laba_unit)

        sold_laba_q = (
            self.db.query(func.sum(TransaksiPenjualanMobil.laba_investor))
            .join(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id)
            .filter(
                TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
                Mobil.status == CarStatus.TERJUAL,
            )
        )
        if tanggal_dari:
            sold_laba_q = sold_laba_q.filter(Mobil.tanggal_terjual >= tanggal_dari)
        if tanggal_sampai:
            sold_laba_q = sold_laba_q.filter(Mobil.tanggal_terjual <= tanggal_sampai)
        sold_laba_investor = float(sold_laba_q.scalar() or 0)

        total_laba_tpm_val = float(dynamic_laba_unit - Decimal(str(sold_laba_investor)))

        return {
            "total_transaksi": total_count,
            "lunas_count": lunas_count,
            "partial_count": partial_count,
            "unpaid_count": unpaid_count,
            "batal_count": batal_count,
            "total_penjualan": float(aggregates.total_penjualan or 0),
            "total_modal": float(total_external_modal), # What user calls HPP
            "total_harga_beli": float(aggregates.total_harga_beli or 0),
            "total_biaya_persiapan": total_prep,
            "total_pembelian_period": total_pembelian_period,
            "total_laba_kotor": total_laba_kotor_val,
            "laba_investor": sold_laba_investor,
            "laba_tpm": total_laba_tpm_val,
            "total_dp": float(aggregates.total_dp or 0),
            "total_biaya_bengkel": total_biaya_bengkel_sold,
            "total_biaya_bengkel_all": total_biaya_bengkel_all,
            "total_biaya_bengkel_unsold": total_biaya_bengkel_unsold,
            "biaya_bengkel": total_biaya_bengkel_sold, # keep fallback
            "bengkel_per_mobil": bengkel_per_mobil,
            "piutang_nilai": float(unpaid_value),
            "saldo_bop": float(KasBank.get_current_balance(self.db, KasBankJenis.KAS_UNIT_MOBIL)),
            "total_tunai": float(total_tunai_q.scalar() or 0),
            "total_transfer": float(total_transfer_q.scalar() or 0),
            "total_dana_dari_utama": float(total_dana_dari_utama_q.scalar() or 0),
            "total_dana_keluar": float(total_dana_keluar_q.scalar() or 0),
            "sold_list": sold_ids
        }


    def get_investor_report(
        self,
        nama_investor: Optional[str] = None,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
    ) -> List[Dict[str, Any]]:
        """Get investor profit report."""
        query = (
            self.db.query(TransaksiPenjualanMobil)
            .join(TransaksiPenjualanMobil.mobil)
            .filter(TransaksiPenjualanMobil.tipe_kepemilikan == OwnershipType.INVESTOR)
        )

        if nama_investor:
            query = query.filter(Mobil.nama_investor.ilike(f"%{nama_investor}%"))
        if tanggal_dari:
            query = query.filter(TransaksiPenjualanMobil.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanMobil.tanggal <= tanggal_sampai)

        transaksis = query.order_by(TransaksiPenjualanMobil.tanggal.desc()).all()

        return [
            {
                "tanggal": t.tanggal.isoformat(),
                "nomor_transaksi": t.nomor_transaksi,
                "mobil": f"{t.mobil.merek} {t.mobil.model} ({t.mobil.nomor_plat})",
                "nama_investor": t.mobil.nama_investor,
                "harga_beli": float(t.mobil.harga_beli),
                "harga_jual": float(t.harga_jual),
                "total_modal": float(t.total_modal),
                "laba_kotor": float(t.laba_kotor),
                "persentase_investor": float(t.persentase_investor),
                "laba_investor": float(t.laba_investor),
                "laba_tpm": float(t.laba_tpm),
                "status_pencairan": t.status_pencairan.value if t.status_pencairan else "BELUM_DICAIRKAN",
                "tanggal_pencairan": t.tanggal_pencairan.isoformat() if t.tanggal_pencairan else None,
                "nominal_pencairan": float(t.nominal_pencairan or 0),
            }
            for t in transaksis
        ]

    def get_pending_disbursements(
        self,
        nama_investor: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Get list of investor car sales that haven't been disbursed yet."""
        query = (
            self.db.query(TransaksiPenjualanMobil)
            .join(Mobil)
            .filter(
                TransaksiPenjualanMobil.tipe_kepemilikan == OwnershipType.INVESTOR,
                TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
                or_(
                    TransaksiPenjualanMobil.status_pencairan == InvestorDisbursementStatus.BELUM_DICAIRKAN,
                    TransaksiPenjualanMobil.status_pencairan.is_(None),
                ),
            )
            .options(joinedload(TransaksiPenjualanMobil.mobil))
        )

        if nama_investor:
            query = query.filter(Mobil.nama_investor.ilike(f"%{nama_investor}%"))

        transaksis = query.order_by(TransaksiPenjualanMobil.tanggal.desc()).all()

        result = []
        for t in transaksis:
            # Nominal pencairan = modal investor + laba investor
            nominal_investor = float(t.mobil.nominal_investor or 0)
            laba_inv = float(t.laba_investor or 0)
            total_pencairan = nominal_investor + laba_inv

            result.append({
                "id": t.id,
                "tanggal_jual": t.tanggal.isoformat(),
                "nomor_transaksi": t.nomor_transaksi,
                "mobil": f"{t.mobil.merek} {t.mobil.model} ({t.mobil.nomor_plat})",
                "mobil_id": t.mobil_id,
                "nama_investor": t.mobil.nama_investor,
                "harga_beli": float(t.mobil.harga_beli),
                "nominal_investor": nominal_investor,
                "harga_jual": float(t.harga_jual),
                "total_modal": float(t.total_modal),
                "laba_kotor": float(t.laba_kotor),
                "persentase_investor": float(t.persentase_investor),
                "laba_investor": laba_inv,
                "laba_tpm": float(t.laba_tpm),
                "total_pencairan": total_pencairan,
                "status_pencairan": "BELUM_DICAIRKAN",
            })

        return result

    def process_disbursement(
        self,
        transaksi_id: int,
        payment_entries: List[tuple[PaymentMethod, Decimal]],
        total_nominal: Optional[Decimal] = None,
        tanggal: Optional[date] = None,
        catatan: str = "",
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanMobil:
        """Process investor fund disbursement for a sold car (supports partial & split payments)."""
        transaksi = (
            self.db.query(TransaksiPenjualanMobil)
            .options(
                joinedload(TransaksiPenjualanMobil.mobil),
                joinedload(TransaksiPenjualanMobil.rincian_pencairan)
            )
            .filter(TransaksiPenjualanMobil.id == transaksi_id)
            .first()
        )

        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi penjualan tidak ditemukan",
            )

        if transaksi.tipe_kepemilikan != OwnershipType.INVESTOR:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi ini bukan mobil investor",
            )

        if transaksi.status_bayar != PaymentStatus.LUNAS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Pembayaran mobil belum lunas, tidak bisa dicairkan",
            )

        if transaksi.status_pencairan == InvestorDisbursementStatus.DICAIRKAN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Dana investor sudah dicairkan sepenuhnya sebelumnya",
            )

        # Calculate what should be disbursed
        nominal_investor = Decimal(str(transaksi.mobil.nominal_investor or 0))
        laba_inv = Decimal(str(transaksi.laba_investor or 0))
        target_pencairan = nominal_investor + laba_inv
        
        # Calculate what has been disbursed
        current_disbursed = sum(d.nominal for d in transaksi.rincian_pencairan) if transaksi.rincian_pencairan else Decimal("0")
        remaining_to_disburse = target_pencairan - current_disbursed

        # Validate payout amount
        if total_nominal is None:
            # If not specified, default to remaining amount
            total_nominal = remaining_to_disburse
            # If we're defaulting the total, and have one entry with no nominal, update it
            if len(payment_entries) == 1 and payment_entries[0][1] is None:
                payment_entries = [(payment_entries[0][0], total_nominal)]
        
        if total_nominal <= 0:
             raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nominal pencairan harus lebih dari 0",
            )

        if total_nominal > remaining_to_disburse:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Nominal pencairan ({total_nominal}) melebihi sisa dana ({remaining_to_disburse})",
            )

        # Validate split payments total
        total_payout_input = sum(n for m, n in payment_entries)
        if total_payout_input != total_nominal:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Total rincian pembayaran ({total_payout_input}) tidak sesuai dengan total pencairan ({total_nominal})",
            )

        tanggal_pencairan = tanggal or get_jakarta_date()

        # Update transaction status
        new_total_disbursed = current_disbursed + total_nominal
        transaksi.nominal_pencairan = new_total_disbursed
        transaksi.tanggal_pencairan = tanggal_pencairan
        
        if new_total_disbursed >= target_pencairan:
            transaksi.status_pencairan = InvestorDisbursementStatus.DICAIRKAN
        else:
            transaksi.status_pencairan = InvestorDisbursementStatus.SEBAGIAN

        # Add records to history and cash book
        for metode, nominal in payment_entries:
            if nominal <= 0: continue
            
            # 1. Record detail
            detail = InvestorDisbursementDetail(
                transaksi_id=transaksi.id,
                tanggal=tanggal_pencairan,
                nominal=nominal,
                metode_bayar=metode,
                catatan=catatan or f"Pencairan dana investor {transaksi.mobil.nama_investor}",
                created_by=user_id
            )
            self.db.add(detail)

            # 2. Record cash outflow
            create_kas_entry(
                db=self.db,
                tanggal=tanggal_pencairan,
                tipe=KasBankType.KELUAR,
                nominal=nominal,
                sumber=KasBankSource.JUAL_BELI_MOBIL,
                metode_bayar=metode,
                referensi_id=transaksi.id,
                nomor_referensi=transaksi.nomor_transaksi,
                keterangan=f"Pencairan Investor {transaksi.mobil.nama_investor} ({metode}) - {transaksi.mobil.merek} ({transaksi.mobil.nomor_plat})",
                user_id=user_id,
            )

        self.db.commit()
        self.db.refresh(transaksi)
        return transaksi

    def get_disbursement_summary(
        self,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Get summary of investor disbursements."""
        # Pending
        q_pending = (
            self.db.query(TransaksiPenjualanMobil)
            .filter(
                TransaksiPenjualanMobil.tipe_kepemilikan == OwnershipType.INVESTOR,
                TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
                or_(
                    TransaksiPenjualanMobil.status_pencairan == InvestorDisbursementStatus.BELUM_DICAIRKAN,
                    TransaksiPenjualanMobil.status_pencairan.is_(None),
                ),
            )
        )
        pending_count = q_pending.count()
        pending_agg = q_pending.join(Mobil).with_entities(
            func.sum(Mobil.nominal_investor + TransaksiPenjualanMobil.laba_investor).label("total")
        ).scalar() or 0

        # Disbursed (in period)
        q_disbursed = (
            self.db.query(TransaksiPenjualanMobil)
            .filter(
                TransaksiPenjualanMobil.tipe_kepemilikan == OwnershipType.INVESTOR,
                TransaksiPenjualanMobil.status_pencairan == InvestorDisbursementStatus.DICAIRKAN,
            )
        )
        if tanggal_dari:
            q_disbursed = q_disbursed.filter(TransaksiPenjualanMobil.tanggal_pencairan >= tanggal_dari)
        if tanggal_sampai:
            q_disbursed = q_disbursed.filter(TransaksiPenjualanMobil.tanggal_pencairan <= tanggal_sampai)

        disbursed_count = q_disbursed.count()
        disbursed_total = float(
            q_disbursed.with_entities(
                func.sum(TransaksiPenjualanMobil.nominal_pencairan)
            ).scalar() or 0
        )

        return {
            "pending_count": pending_count,
            "pending_total": float(pending_agg),
            "disbursed_count": disbursed_count,
            "disbursed_total": disbursed_total,
        }

    def get_disbursement_history(
        self,
        nama_investor: Optional[str] = None,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
    ) -> List[InvestorDisbursementDetail]:
        """Get history of all investor disbursements."""
        query = (
            self.db.query(InvestorDisbursementDetail)
            .join(InvestorDisbursementDetail.transaksi)
            .join(TransaksiPenjualanMobil.mobil)
        )
        
        if nama_investor:
            query = query.filter(Mobil.nama_investor.ilike(f"%{nama_investor}%"))
        if tanggal_dari:
            query = query.filter(InvestorDisbursementDetail.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(InvestorDisbursementDetail.tanggal <= tanggal_sampai)
            
        return query.order_by(InvestorDisbursementDetail.tanggal.desc(), InvestorDisbursementDetail.id.desc()).all()
