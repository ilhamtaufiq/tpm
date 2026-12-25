from app.utils.constants import HutangSource, AssetStatus
from app.models.mobil import stok_pada
from app.models import PembayaranHutang
from app.services.pembelian_part_service import PembelianPartService
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from app.utils.helpers import get_jakarta_date
from typing import Optional, Dict, Any, List
from sqlalchemy import func, or_, and_, case
from sqlalchemy.orm import Session

from app.services.transaksi_bengkel_service import TransaksiBengkelService
from app.services.pengeluaran_service import PengeluaranService
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.services.muatan_service import MuatanService
from app.services.slip_gaji_service import SlipGajiService
from app.services.gaji_akrual_service import hutang_gaji_asof
from app.services.kas_bank_service import KasBankService

from app.models.bengkel import (
    TransaksiPenjualanBengkel,
    PengeluaranBengkel,
    SparePart,
    DetailPembelianSparePart,
    PembelianSparePart,
    DetailTransaksiSpareParts,
    SparePartRevaluation,
    SparePartRevaluationRelease,
)
from app.models.mobil import Mobil, TransaksiPenjualanMobil, InvestorDisbursementDetail, InvestorWithdrawal
from app.models.jasa_angkut import MuatanJasaAngkut, JasaAngkutPartService, ArmadaJasaAngkut, JasaAngkutBiayaLainnya
from app.models.keuangan import KasBank, Aset, PiutangUsaha, HutangUsaha, PembayaranPiutang

from app.utils.constants import (
    KasBankSource, 
    KasBankType, 
    KasBankJenis,
    PaymentStatus,
    PiutangStatus,
    HutangStatus,
    ExpenseCategory, 
    OwnershipType,
    CarStatus,
    PaymentMethod,
    PiutangSource,
    InvestorDisbursementStatus,
    WorkshopStatus,
    TRANSACTION_PREFIXES,
)
from app.utils.sparepart_stock import ALWAYS_READY_STOCK, is_always_ready_stock
from app.utils.workshop_finance import (
    internal_mobil_workshop_filters,
    workshop_finance_recognized_filters,
)

class BaseReportService:
    def __init__(self, db: Session):
        self.db = db

    def get_cumulative_profit(self, until_date: date) -> float:
        """Calculate total net profit from inception until until_date (inclusive).
        Uses retained_earnings from get_unit_financial_breakdown which already
        accounts for gaji, lembur, and all operational expenses."""
        if until_date < date(2025, 1, 1):
            return 0.0
            
        # Call period breakdown for the whole historical range
        hist = self.get_unit_financial_breakdown(date(2024, 1, 1), until_date)
        
        # Use the canonical retained_earnings (already includes gaji deduction)
        return float(hist.get("retained_earnings", 0))

    def get_unit_financial_breakdown(self, tanggal_dari: date, tanggal_sampai: date) -> Dict[str, Any]:
        """
        Unified logic to calculate performance across all business units.
        Source of Truth for all reports.
        """
        # (Using the robust logic developed in previous step)
        bengkel_service = TransaksiBengkelService(self.db)
        bengkel_summary = bengkel_service.get_summary(tanggal_dari, tanggal_sampai, financial_only=True)

        # Correct Opening Balance (Total system balance as of start of day)
        kas_bank_service = KasBankService(self.db)
        closing_yesterday = tanggal_dari - timedelta(days=1)
        opening_summary = kas_bank_service.get_all_balances(as_of=closing_yesterday)
        saldo_awal = opening_summary.get("total_saldo", 0)

        pengeluaran_service = PengeluaranService(self.db)
        pengeluaran_summary = pengeluaran_service.get_summary(tanggal_dari, tanggal_sampai)

        pembelian_part_service = PembelianPartService(self.db)
        pembelian_part_summary = pembelian_part_service.get_summary(tanggal_dari, tanggal_sampai)

        mobil_service = PenjualanMobilService(self.db)
        mobil_summary = mobil_service.get_summary(tanggal_dari, tanggal_sampai)

        muatan_service = MuatanService(self.db)
        muatan_summary = muatan_service.get_summary(tanggal_dari, tanggal_sampai)

        slip_gaji_service = SlipGajiService(self.db)
        gaji_summary = slip_gaji_service.get_summary_by_date_range(tanggal_dari, tanggal_sampai)

        def get_wallet_outflow(jenis: KasBankJenis):
            return self.db.query(func.sum(KasBank.nominal)).filter(
                KasBank.jenis == jenis,
                KasBank.tipe == KasBankType.KELUAR,
                KasBank.tanggal >= tanggal_dari,
                KasBank.tanggal <= tanggal_sampai
            ).scalar() or 0

        raw_mobil_outflow = float(get_wallet_outflow(KasBankJenis.KAS_UNIT_MOBIL))
        raw_ja_outflow = float(get_wallet_outflow(KasBankJenis.KAS_UNIT_JASA_ANGKUT))
        raw_bengkel_outflow = float(get_wallet_outflow(KasBankJenis.KAS_UNIT_BENGKEL))

        # MOBIL Logic
        sold_mobil_objs = self.db.query(Mobil).filter(
            Mobil.status == CarStatus.TERJUAL,
            Mobil.tanggal_terjual >= tanggal_dari,
            Mobil.tanggal_terjual <= tanggal_sampai
        ).all()
        sold_mobil_ids = [m.id for m in sold_mobil_objs]

        sold_financials = self.db.query(
            func.sum(TransaksiPenjualanMobil.harga_jual).label("revenue"),
            func.sum(Mobil.harga_beli).label("purchase_hpp"),
            func.sum(TransaksiPenjualanMobil.laba_investor).label("laba_investor"),
        ).join(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id).filter(
            TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            Mobil.status == CarStatus.TERJUAL,
            Mobil.tanggal_terjual >= tanggal_dari,
            Mobil.tanggal_terjual <= tanggal_sampai,
        ).first()

        # All expenses tagged to any mobil_id (from any wallet)
        mobil_unit_ledger = self.db.query(
            PengeluaranBengkel.mobil_id,
            PengeluaranBengkel.kategori,
            func.sum(PengeluaranBengkel.jumlah)
        ).filter(
            PengeluaranBengkel.bisnis_kategori.in_(["mobil", "jual_beli_mobil", "penjualan_mobil"]),
            PengeluaranBengkel.mobil_id.is_not(None),
            PengeluaranBengkel.tanggal >= tanggal_dari,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).group_by(PengeluaranBengkel.mobil_id, PengeluaranBengkel.kategori).all()

        sold_revenue = float(sold_financials.revenue or 0)
        hpp_sold_price = float(sold_financials.purchase_hpp or 0)
        sold_laba_investor = float(sold_financials.laba_investor or 0)
        hpp_sold_prep = float(sum((m.total_biaya for m in sold_mobil_objs), Decimal("0")))
        
        new_purchase_ids = {m.id for m in self.db.query(Mobil.id).filter(
            Mobil.tanggal_masuk >= tanggal_dari,
            Mobil.tanggal_masuk <= tanggal_sampai,
            Mobil.deleted_at.is_(None)
        ).all()}

        # Fix: capital_unsold_purchase should be ALL unsold cars bought in this period
        # not just those with detailed expenses.
        capital_unsold_purchase = float(self.db.query(func.sum(Mobil.harga_beli)).filter(
            Mobil.id.in_(list(new_purchase_ids)),
            Mobil.id.notin_(list(sold_mobil_ids))
        ).scalar() or 0)

        # Workshop Bills (Internal Transfer)
        workshop_bills = float(mobil_summary.get("total_biaya_bengkel", 0))
        workshop_bills_unsold = float(mobil_summary.get("total_biaya_bengkel_unsold", 0))
        
        capital_unsold_prep = 0
        capital_unsold_repairs = 0
        capital_sold_repairs = 0
        
        # Total value of ALL car stock bought in this period (regardless of sale status)
        total_stock_purchase_period = float(self.db.query(func.sum(Mobil.harga_beli)).filter(
            or_(
                and_(Mobil.tanggal_masuk >= tanggal_dari, Mobil.tanggal_masuk <= tanggal_sampai),
                and_(func.date(Mobil.created_at) >= tanggal_dari, func.date(Mobil.created_at) <= tanggal_sampai)
            ),
            Mobil.deleted_at.is_(None)
        ).scalar() or 0)

        # Unpaid portion (Hutang) for those purchases
        purchase_stock_unpaid = float(self.db.query(func.sum(HutangUsaha.nominal_hutang)).filter(
            HutangUsaha.sumber == HutangSource.PEMBELIAN_MOBIL,
            HutangUsaha.created_at >= tanggal_dari,
            HutangUsaha.created_at <= (datetime.combine(tanggal_sampai, time.max) if isinstance(tanggal_sampai, date) else tanggal_sampai)
        ).scalar() or 0)
        
        capital_total_prep_period = 0
        capital_total_repairs_period = 0
        
        mobil_detailed_expenses = {}
        for mid, kat, total in mobil_unit_ledger:
            if mid not in mobil_detailed_expenses: mobil_detailed_expenses[mid] = {}
            mobil_detailed_expenses[mid][str(kat)] = float(total or 0)
        
        # 0. JA Double-Count Check
        # (Where an expense is recorded in both MuatanForm AND manual KasBank)
        # Note: we used to subtract this, but it turns out MuatanService automatic entries 
        # are only in KasBank and JasaAngkutBiayaLainnya, not in PengeluaranBengkel (ledger).
        # So subtraction from ledger-based totals is incorrect.
        ja_double_exp = 0

        
        # Actually, let's just find ALL Jasa Angkut manual operational expenses that should be ignored
        # to avoid double deduction from net profit.
        
        capital_total_prep_period = 0
        capital_total_repairs_period = 0
        capital_unsold_prep = 0
        capital_unsold_repairs = 0
        
        for mid, cats in mobil_detailed_expenses.items():
            # Ledger-based costs from PengeluaranBengkel (Wallet Outflow)
            prep_ledger = float(cats.get(ExpenseCategory.BIAYA_LAINNYA.value, 0))
            repairs_ledger = float(cats.get(ExpenseCategory.BIAYA_OPERASIONAL.value, 0))
            
            capital_total_prep_period += prep_ledger
            capital_total_repairs_period += repairs_ledger
            
            if mid not in sold_mobil_ids:
                capital_unsold_prep += prep_ledger
                capital_unsold_repairs += repairs_ledger
            else:
                capital_sold_repairs += repairs_ledger

        # Repairs Total = Workshop Bills + Repairs from Ledger
        repairs_total_period = workshop_bills + workshop_bills_unsold + capital_total_repairs_period
        prep_total_period = capital_total_prep_period

        # Repairs stock = workshop bills for unsold cars + ledger repairs for unsold cars
        mobil_total_repairs_unsold = workshop_bills_unsold + capital_unsold_repairs
        mobil_total_repairs_sold = max(0, workshop_bills + capital_sold_repairs)
        
        # WALLET-BASED OPERATIONAL OUTFLOWS (For Capital Report reconciliation)
        # We need to know where the money physically came from
        
        # 1. Bengkel Unit Wallet
        bengkel_wallet_out = float(self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_BENGKEL,
            KasBank.tipe == KasBankType.KELUAR,
            KasBank.sumber == KasBankSource.PENGELUARAN,
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai
        ).scalar() or 0)
        
        # 2. Jasa Angkut Unit Wallet
        ja_wallet_out = float(self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_JASA_ANGKUT,
            KasBank.tipe == KasBankType.KELUAR,
            KasBank.sumber == KasBankSource.PENGELUARAN,
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai
        ).scalar() or 0)
        
        # 3. Mobil Unit Wallet Outflow (Used for overhead partition)
        raw_mobil_outflow = float(self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_MOBIL,
            KasBank.tipe == KasBankType.KELUAR,
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai
        ).scalar() or 0)

        # 4. Total Overall PENGELUARAN (Ledger)
        total_pgl = float(pengeluaran_summary.get("total_pengeluaran", 0))
        
        # Mobil Calculation
        total_mobil_unit_expenses = float(pengeluaran_summary.get("per_unit", {}).get("mobil", 0) + 
                                          pengeluaran_summary.get("per_unit", {}).get("jual_beli_mobil", 0) +
                                          pengeluaran_summary.get("per_unit", {}).get("penjualan_mobil", 0))
        
        total_tagged_from_mobil_ledger = 0
        for mid, cats in pengeluaran_summary.get("mobil_unit", {}).items():
            total_tagged_from_mobil_ledger += sum(float(v) for v in cats.values())
            
        mobil_prive_unit = self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.bisnis_kategori.in_(["mobil", "jual_beli_mobil", "penjualan_mobil"]),
            PengeluaranBengkel.kategori == ExpenseCategory.PRIVE,
            PengeluaranBengkel.tanggal >= tanggal_dari,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0
        
        # Identify Post-Sale Expenses (expenses added to a car AFTER it was sold)
        # These are effectively period expenses because they weren't capitalized in HPP.
        post_sale_mobil_expenses = float(self.db.query(func.sum(PengeluaranBengkel.jumlah)).join(Mobil).filter(
            PengeluaranBengkel.bisnis_kategori.in_(["mobil", "jual_beli_mobil", "penjualan_mobil"]),
            PengeluaranBengkel.tanggal > Mobil.tanggal_terjual,
            PengeluaranBengkel.tanggal >= tanggal_dari,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0)

        # Identify double-counted Car expenses
        # (Where an expense is in both mobil_biaya_lainnya AND pengeluaran_bengkel)
        # We subtract tagged expenses from the total to prevent double deduction.
        general_mobil_overhead = max(0, total_mobil_unit_expenses - total_tagged_from_mobil_ledger - float(mobil_prive_unit) + post_sale_mobil_expenses)

        # JA Calculation
        ja_details = muatan_summary.get("details", {})
        ja_expenses_bengkel = float(ja_details.get("biaya_bengkel", 0))
        ja_expenses_trip = float(muatan_summary.get("total_biaya_trip", 0))
        ja_tagged_from_wallet = 0
        for name, cats in pengeluaran_summary.get("jasa_angkut_armada", {}).items():
            ja_tagged_from_wallet += sum(float(v) for v in cats.values())
        ja_prive_unit = self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.bisnis_kategori == "jasa_angkut",
            PengeluaranBengkel.kategori == ExpenseCategory.PRIVE,
            PengeluaranBengkel.tanggal >= tanggal_dari,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0
        
        # POOL shared
        p_cat = pengeluaran_summary["per_kategori"].get(ExpenseCategory.PRIVE.value.lower(), {})
        prive_total_ledger = float(p_cat.get("total", 0) if isinstance(p_cat, dict) else p_cat)
        
        # Robust Prive Check: Scan KasBank for entries that might be missing from the ledger 
        # (Where user records a payout but forgets the matching Journal entry)
        prive_unrecorded = float(self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.tipe == KasBankType.KELUAR,
            ~KasBank.keterangan.ilike("%Pencairan Investor%"),
            or_(
                KasBank.keterangan.ilike("Pencairan %"),
                KasBank.keterangan.ilike("Prive %"),
                KasBank.keterangan.ilike("%pembagian laba%")
            ),
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai
        ).scalar() or 0)
        
        prive_total = max(prive_total_ledger, prive_unrecorded)

        # 7. Untracked Bank/Admin fees and other small outflows that didn't hit the ledger
        # This helps resolve small discrepancies like the reported -30,380
        # NOTE: We exclude piutang/kasbon transactions (e.g. "[Bengkel] Pemberian piutang 
        # kepada Admin") because those are asset conversions (cash → receivable), not expenses.
        # Also exclude unit wallet sources (BENGKEL, JASA_ANGKUT) since those are internal ops.
        admin_fees_unrecorded = float(self.db.query(func.sum(KasBank.nominal)).filter(
            KasBank.tipe == KasBankType.KELUAR,
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai,
            ~KasBank.keterangan.ilike("%piutang%"),
            ~KasBank.keterangan.ilike("%kasbon%"),
            # Only truly manual kas entries (no linked transaction) count here.
            # Auto-generated entries already flow via their own ledger summaries
            # (e.g. pengeluaran_summary) — without this, a ledger description
            # containing "fee" (e.g. "FEE SUPIR") is double-counted.
            KasBank.referensi_id.is_(None),
            ~KasBank.sumber.in_([KasBankSource.BENGKEL, KasBankSource.JASA_ANGKUT, KasBankSource.JUAL_BELI_MOBIL]),
            or_(
                KasBank.keterangan.ilike("%biaya admin%"),
                KasBank.keterangan.ilike("%biaya transfer%"),
                KasBank.keterangan.ilike("%pajak bank%"),
                KasBank.keterangan.ilike("%fee%"),
                KasBank.keterangan.ilike("%biaya m-banking%")
            )
        ).scalar() or 0)

        mobil_entity_total = (
            float(pengeluaran_summary["per_unit"].get("mobil", 0)) + 
            float(pengeluaran_summary["per_unit"].get("jual_beli_mobil", 0)) + 
            float(pengeluaran_summary["per_unit"].get("penjualan_mobil", 0))
        )
        ja_entity_total = float(pengeluaran_summary["per_unit"].get("jasa_angkut", 0))

        # Detect gap between physical Jasa Angkut outflow and tracked ledger/trip costs
        # This catches service payments recorded in KasBank but missed in reports
        ja_untracked_gap = 0
        if ja_wallet_out > (ja_entity_total + ja_expenses_trip):
            ja_untracked_gap = ja_wallet_out - (ja_entity_total + ja_expenses_trip)
        
        general_ja_overhead = max(0, ja_entity_total - ja_tagged_from_wallet - float(ja_prive_unit))
        
        # Calculate leftover untagged expenses across the entire ledger
        common_expenses = (
            float(pengeluaran_summary["total_pengeluaran"] or 0) - 
            mobil_entity_total - 
            ja_entity_total - 
            float(pengeluaran_summary["per_unit"].get("bengkel", 0)) -
            float(pengeluaran_summary["per_unit"].get("umum", 0)) -
            prive_total
        )

        b_prive_unit = self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.bisnis_kategori == "bengkel",
            PengeluaranBengkel.kategori == ExpenseCategory.PRIVE,
            PengeluaranBengkel.tanggal >= tanggal_dari,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0

        bengkel_ops_total = max(0, float(pengeluaran_summary["per_unit"].get("bengkel", 0)) - float(b_prive_unit))
        bengkel_common = max(0, float(pengeluaran_summary["per_unit"].get("umum", 0)) + common_expenses)

        # Gross TPM share (50% of pendapatan_kotor)
        ja_revenue_gross = float(muatan_summary.get("total_pendapatan", 0))
        # Biaya operasional muatan (tol, dll.) sudah dipotong dari tagihan/piutang — netkan pendapatan JA
        ja_muatan_ops_dipotong = float(muatan_summary.get("total_biaya_linked", 0))
        ja_revenue_tpm = ja_revenue_gross - ja_muatan_ops_dipotong
        # Jangan deduct lagi di total_operasional (hindari double-count dengan piutang net)
        ja_expenses_trip_reportable = max(0.0, ja_expenses_trip - ja_muatan_ops_dipotong)
        raw_bengkel_outflow = bengkel_wallet_out
        raw_ja_outflow = ja_wallet_out


        # Assets & Stock (Snapshot as of tanggal_sampai)
        # Aset tetap disajikan NETO (harga beli - akumulasi penyusutan s/d tanggal_sampai).
        # Beban penyusutan periode mengurangi laba ditahan (lihat retained_earnings).
        aset_aktif_list = self.db.query(Aset).filter(
            Aset.status == AssetStatus.AKTIF,
            Aset.tanggal_beli <= tanggal_sampai
        ).all()
        # Aset yang sudah dijual tetap ikut basis historis (modal) dan beban penyusutan
        # sampai tanggal jualnya; laba/rugi pelepasan diakui di periode penjualan.
        aset_historis_list = self.db.query(Aset).filter(
            Aset.status.in_([AssetStatus.AKTIF, AssetStatus.DIJUAL]),
            Aset.tanggal_beli <= tanggal_sampai
        ).all()
        # Penyusutan = entri manual per bulan (tabel penyusutan_aset), tidak ada rumus otomatis.
        aset_tetap_gross = float(sum(Decimal(a.harga_beli or 0) for a in aset_historis_list))
        akumulasi_aset = float(sum(a.akumulasi_pada(tanggal_sampai) for a in aset_aktif_list))
        aset_tetap = float(sum(Decimal(a.harga_beli or 0) for a in aset_aktif_list)) - akumulasi_aset
        beban_penyusutan = float(sum(
            a.akumulasi_pada(tanggal_sampai) - a.akumulasi_pada(min(tanggal_dari - timedelta(days=1), tanggal_sampai))
            for a in aset_historis_list
        ))
        # Penjualan aset tetap dalam periode: harga jual, HPP = nilai buku pada tanggal jual,
        # laba/rugi = selisih keduanya. Ketiganya diakui di periode penjualan.
        aset_terjual_periode = self.db.query(Aset).filter(
            Aset.status == AssetStatus.DIJUAL,
            Aset.tanggal_jual >= tanggal_dari,
            Aset.tanggal_jual <= tanggal_sampai,
        ).all()
        penjualan_aset = float(sum(Decimal(a.harga_jual or 0) for a in aset_terjual_periode))
        hpp_aset_terjual = float(sum(
            Decimal(a.harga_beli or 0) - a.akumulasi_pada(a.tanggal_jual) for a in aset_terjual_periode
        ))
        laba_pelepasan_aset = penjualan_aset - hpp_aset_terjual
        
        # Part Stock
        # Keep consistent with spare part stock valuation rules:
        # - "Always Ready" items use stok=999999 sentinel → modal = 0 (catalog only, no physical stock).
        # - Normal items are valued as stok * harga_beli.
        # - Ignore soft-deleted rows.
        # 6. Spare Part Inventory Value (Point-in-Time)
        # Formula: Current Stock Value - (Value of Purchases > Date) + (Value of Sales/Usage > Date)
        current_stock_val = float(self.db.query(
            func.sum(
                case(
                    (SparePart.stok == ALWAYS_READY_STOCK, 0),
                    else_=SparePart.stok * SparePart.harga_beli
                )
            )
        ).filter(SparePart.deleted_at.is_(None)).scalar() or 0)
        
        purchases_after = float(self.db.query(func.sum(DetailPembelianSparePart.subtotal)).join(PembelianSparePart).filter(
            PembelianSparePart.tanggal > tanggal_sampai
        ).scalar() or 0)
        
        usage_after = float(self.db.query(func.sum(DetailTransaksiSpareParts.qty * DetailTransaksiSpareParts.harga_beli)).join(TransaksiPenjualanBengkel).filter(
            *workshop_finance_recognized_filters(),
            TransaksiPenjualanBengkel.tanggal > tanggal_sampai
        ).scalar() or 0)

        # Retur pembelian sesudah tanggal_sampai sudah mengurangi stok sekarang, jadi untuk
        # posisi historis nilainya dikembalikan. Retur hanya diizinkan pada harga beli yang
        # sama (lihat retur_pembelian_service), jadi subtotal retur = nilai stok yang keluar.
        from app.models.bengkel import ReturPembelianSparePart, DetailReturPembelianSparePart
        retur_after = float(self.db.query(func.sum(DetailReturPembelianSparePart.subtotal)).join(
            ReturPembelianSparePart, DetailReturPembelianSparePart.retur_id == ReturPembelianSparePart.id
        ).filter(
            ReturPembelianSparePart.tanggal > tanggal_sampai,
            ReturPembelianSparePart.dibatalkan == False,  # noqa: E712
        ).scalar() or 0)
        
        # Persediaan spare part dinilai HARGA BELI TERBARU (stok x harga_beli),
        # sama dengan daftar stok. Selisih harga stok lama saat harga beli berubah
        # (SparePartRevaluation) langsung diakui di Perubahan Modal sebagai
        # Penyesuaian Harga Beli Spare Part (+ laba / − rugi), tidak ditahan
        # sebagai reserve sampai terjual. `reserve` di bawah hanya info historis.
        # Reserve bersifat as-of-date: reval & release difilter `<= tanggal_sampai`,
        # sejalan dengan snapshot di bawah (`current_stock_val`, `purchases_after`,
        # `usage_after`). Tanpa filter, reserve statis di semua tanggal — angka hari
        # ini dipakai untuk laporan mundur. Terukur pada data 2026-09: reserve lama
        # -625 di semua tanggal; sesudah filter 0 @14 Sep, -375 @16 Sep, 14.625
        # @17 Sep, -625 @18 Sep dst. Selisih neraca tetap 0 di kedua versi —
        # ini soal akurasi nilai persediaan historis, bukan penutup selisih.
        total_reval = float(self.db.query(func.sum(SparePartRevaluation.amount)).filter(
            SparePartRevaluation.tanggal <= tanggal_sampai,
            SparePartRevaluation.is_qty_correction == False  # noqa: E712 — qty corrections excluded from neraca
        ).scalar() or 0)
        total_released = float(self.db.query(func.sum(SparePartRevaluationRelease.amount)).filter(
            SparePartRevaluationRelease.tanggal <= tanggal_sampai,
        ).scalar() or 0)
        reval_reserve = total_reval - total_released

        # Nilai historis per tanggal_sampai. `current_stock_val` memakai harga beli
        # SEKARANG, jadi revaluasi yang terjadi SESUDAH tanggal_sampai juga sudah
        # tertanam di dalamnya dan wajib dikurangi; koreksi qty sesudah tanggal itu
        # juga belum ada pada tanggal tsb. Dulu hanya reserve s/d tanggal yang
        # dikurangi → persediaan masa lampau menggelembung sebesar revaluasi
        # sesudahnya, dan Modal Awal beku ikut menggelembung bila laporan pertama
        # dibuka setelah ada revaluasi (selisih muncul di Penyesuaian Backdate).
        reval_sesudah = float(self.db.query(func.sum(SparePartRevaluation.amount)).filter(
            SparePartRevaluation.tanggal > tanggal_sampai,
            SparePartRevaluation.is_qty_correction == False,  # noqa: E712
        ).scalar() or 0)
        koreksi_qty_sesudah = float(self.db.query(func.sum(SparePartRevaluation.amount)).filter(
            SparePartRevaluation.tanggal > tanggal_sampai,
            SparePartRevaluation.is_qty_correction == True,  # noqa: E712
        ).scalar() or 0)

        part_stock = max(0, current_stock_val - purchases_after + usage_after + retur_after
                         - reval_sesudah - koreksi_qty_sesudah)
        # Car Stock (Available as of date: masuk <= sampai AND (keluar is null OR keluar > sampai))
        # Total Capitalized Value = Purchase Price + Prep + Repairs for unsold cars
        car_stock = float(self.db.query(func.sum(Mobil.harga_beli)).filter(
            Mobil.tanggal_masuk <= tanggal_sampai,
            stok_pada(tanggal_sampai),
            Mobil.deleted_at.is_(None)
        ).scalar() or 0)
        
        # Cumulative improvement costs for currently unsold cars (Snapshot as of tanggal_sampai)
        # This ensures inventory valuation remains consistent even if we filter for a single day in the future.
        unsold_car_ids = [m.id for m in self.db.query(Mobil.id).filter(
            Mobil.tanggal_masuk <= tanggal_sampai,
            stok_pada(tanggal_sampai),
            Mobil.deleted_at.is_(None)
        ).all()]
        
        snapshot_unsold_prep = float(self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.mobil_id.in_(unsold_car_ids),
            PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_LAINNYA,
            PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0)
        
        snapshot_unsold_repairs_ext = float(self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.mobil_id.in_(unsold_car_ids),
            PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_OPERASIONAL,
            PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0)

        # Internal Workshop Bills (Cumulative for unsold)
        # We query TransaksiPenjualanBengkel directly for internal bills tagged to unsold cars
        snapshot_unsold_repairs_int = float(self.db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
            TransaksiPenjualanBengkel.mobil_id.in_(unsold_car_ids),
            *internal_mobil_workshop_filters(),
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0)

        # Detailed per-car stock values for the report footnotes/details
        prep_per_car = dict(self.db.query(PengeluaranBengkel.mobil_id, func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.mobil_id.in_(unsold_car_ids),
            PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_LAINNYA,
            PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).group_by(PengeluaranBengkel.mobil_id).all())
        
        rep_ext_per_car = dict(self.db.query(PengeluaranBengkel.mobil_id, func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.mobil_id.in_(unsold_car_ids),
            PengeluaranBengkel.kategori == ExpenseCategory.BIAYA_OPERASIONAL,
            PengeluaranBengkel.metode_bayar != PaymentMethod.INTERNAL,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).group_by(PengeluaranBengkel.mobil_id).all())
        
        rep_int_per_car = dict(self.db.query(TransaksiPenjualanBengkel.mobil_id, func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
            TransaksiPenjualanBengkel.mobil_id.in_(unsold_car_ids),
            *internal_mobil_workshop_filters(),
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai
        ).group_by(TransaksiPenjualanBengkel.mobil_id).all())

        car_stock_details = []
        unsold_cars_objs = self.db.query(Mobil).filter(Mobil.id.in_(unsold_car_ids)).all()
        for m in unsold_cars_objs:
            m_prep = float(prep_per_car.get(m.id, 0))
            m_rep_ext = float(rep_ext_per_car.get(m.id, 0))
            m_rep_int = float(rep_int_per_car.get(m.id, 0))
            total_val = float(m.harga_beli) + m_prep + m_rep_ext + m_rep_int
            
            car_stock_details.append({
                "id": m.id,
                "nama": f"{m.merek} {m.model} ({m.nomor_plat})",
                "harga_beli": float(m.harga_beli),
                "biaya_persiapan": m_prep,
                "perbaikan_external": m_rep_ext,
                "perbaikan_internal": m_rep_int,
                "total": total_val
            })

        # Consolidated Inventory: Include all repairs in the stock value for transparency,
        # neutralization happens at the equity calculation level.
        car_stock += (snapshot_unsold_prep + snapshot_unsold_repairs_ext + snapshot_unsold_repairs_int)
        
        aset_persediaan = part_stock + car_stock

        # Piutang (Cumulative as of end date)
        # We include internal receivables from Jual Beli Mobil units as they represent 
        # inventory value conversion (Workshop bill added to Car asset value).
        # We exclude other internal receivables (e.g. Jasa Angkut repairs) to avoid 
        # counting internal expenses as consolidated assets.
        # Piutang (Cumulative as of end date)
        # We calculate the balance as of the cutoff date: sum(nominal) - sum(payments_up_to_date)
        # We include internal receivables from Jual Beli Mobil units as they represent 
        # inventory value conversion (Workshop bill added to Car asset value).
        # We also include internal Kasbon (Staff Advances) as they represent assets.
        
        # As-of balance: nominal minus payments up to cutoff. Using sisa_piutang
        # directly is WRONG for historical snapshots — sisa is the CURRENT value,
        # so a payment after tanggal_sampai would understate past positions
        # (e.g. daily modal 5 Sep understated 300rb by a 6 Sep payment).
        # Internal piutang keep sisa (settled by setting sisa=0 without records).
        piutang_nominal = float(self.db.query(func.sum(PiutangUsaha.nominal_piutang)).filter(
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL,
            PiutangUsaha.is_internal != True
        ).scalar() or 0)
        piutang_paid = float(self.db.query(func.sum(PembayaranPiutang.nominal)).join(PiutangUsaha).filter(
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL,
            PiutangUsaha.is_internal != True,
            PembayaranPiutang.tanggal <= tanggal_sampai
        ).scalar() or 0)
        piutang_usaha = piutang_nominal - piutang_paid
             # Debt Position at End date
        def get_debt_balance_by_unit(source_list: list, unit: Optional[KasBankSource] = None, include_internal: bool = False) -> float:
            nominal_q = self.db.query(func.sum(HutangUsaha.nominal_hutang)).filter(
                HutangUsaha.sumber.in_(source_list),
                HutangUsaha.tanggal <= tanggal_sampai
            )
            if not include_internal:
                nominal_q = nominal_q.filter(HutangUsaha.is_internal != True)
            
            if unit:
                nominal_q = nominal_q.filter(HutangUsaha.unit == unit)
            
            nominal = nominal_q.scalar() or 0
            
            paid_q = self.db.query(func.sum(PembayaranHutang.nominal)).join(HutangUsaha).filter(
                HutangUsaha.sumber.in_(source_list),
                HutangUsaha.tanggal <= tanggal_sampai,
                PembayaranHutang.tanggal <= tanggal_sampai
            )
            if not include_internal:
                paid_q = paid_q.filter(HutangUsaha.is_internal != True)
            
            if unit:
                paid_q = paid_q.filter(HutangUsaha.unit == unit)
                
            paid = paid_q.scalar() or 0
            
            return float(nominal - paid)

        hutang_part = get_debt_balance_by_unit([HutangSource.PEMBELIAN_PART])
        hutang_mobil = get_debt_balance_by_unit([HutangSource.PEMBELIAN_MOBIL, HutangSource.JUAL_BELI_MOBIL])
        # Imported manual debts (sumber=LAINNYA) are routed to their unit's
        # neraca line by the `unit` column, matching the template's neraca_check.
        manual_bengkel = get_debt_balance_by_unit([HutangSource.LAINNYA], unit=KasBankSource.BENGKEL)
        manual_ja = get_debt_balance_by_unit([HutangSource.LAINNYA], unit=KasBankSource.JASA_ANGKUT)
        manual_mobil = get_debt_balance_by_unit([HutangSource.LAINNYA], unit=KasBankSource.JUAL_BELI_MOBIL)
        # Import saldo awal hutang investor (unit=MODAL via _map_unit_alias INVESTOR)
        # tampil di baris "Hutang Investor", bukan "Hutang Lainnya".
        manual_investor = get_debt_balance_by_unit([HutangSource.LAINNYA], unit=KasBankSource.MODAL)
        hutang_part += manual_bengkel
        hutang_mobil += manual_mobil
        hutang_ja = manual_ja
        
        # Hutang Investor (Unpaid capital + profit share)
        # 1. Capital from cars not yet sold (or sold after period end)
        unsold_investor_capital = float(self.db.query(func.sum(Mobil.nominal_investor)).filter(
            Mobil.tipe_kepemilikan == OwnershipType.INVESTOR,
            Mobil.tanggal_masuk <= tanggal_sampai,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)

        # 2. Capital + Profit from cars sold within/before period.
        # Active bookings are not sold yet: their investor capital remains in
        # unsold_investor_capital, and investor profit is not a final debt.
        investor_debt = float(self.db.query(func.sum(Mobil.nominal_investor + TransaksiPenjualanMobil.laba_investor)).select_from(TransaksiPenjualanMobil).join(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id).filter(
            TransaksiPenjualanMobil.status_bayar == PaymentStatus.LUNAS,
            Mobil.status == CarStatus.TERJUAL,
            Mobil.tanggal_terjual <= tanggal_sampai
        ).scalar() or 0)
        # Hanya pencairan aktif yang mengurangi hutang. Baris [REVERSED] sudah
        # dibatalkan (kas dikembalikan) — ikut menghitungnya membuat hutang
        # investor hilang padahal dana belum dicairkan ulang.
        investor_paid = float(self.db.query(func.sum(InvestorDisbursementDetail.nominal)).join(TransaksiPenjualanMobil).filter(
            InvestorDisbursementDetail.tanggal <= tanggal_sampai,
            ~InvestorDisbursementDetail.catatan.ilike("[REVERSED]%"),
        ).scalar() or 0)

        # Penarikan dana investor sebelum mobil terjual (pengembalian modal sebagian).
        # Yang ditarik dari mobil belum terjual mengurangi bucket modal belum terjual.
        # Setelah mobil terjual, nominal_investor dihitung penuh lagi di investor_debt,
        # jadi penarikan atas mobil yang sudah terjual diperlakukan sebagai pembayaran.
        withdrawal_q = self.db.query(func.sum(InvestorWithdrawal.nominal)).join(Mobil).filter(
            InvestorWithdrawal.tanggal <= tanggal_sampai,
            ~InvestorWithdrawal.catatan.ilike("[REVERSED]%"),
        )
        withdrawal_unsold = float(withdrawal_q.filter(
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)
        withdrawal_all = float(withdrawal_q.scalar() or 0)
        unsold_investor_capital = max(0.0, unsold_investor_capital - withdrawal_unsold)
        investor_paid += withdrawal_all - withdrawal_unsold

        hutang_investor = unsold_investor_capital + max(0, investor_debt - investor_paid) + manual_investor

        # LAINNYA manual debts minus the unit-routed buckets above; only debts
        # with no mapped unit (or unit=LAINNYA) remain as "Hutang Lainnya".
        hutang_lainnya = get_debt_balance_by_unit([HutangSource.LAINNYA]) - manual_bengkel - manual_ja - manual_mobil
        manual_hutang_non_pinjaman = float(self.db.query(func.sum(HutangUsaha.nominal_hutang)).filter(
            HutangUsaha.sumber == HutangSource.LAINNYA,
            HutangUsaha.tanggal >= tanggal_dari,
            HutangUsaha.tanggal <= tanggal_sampai,
            HutangUsaha.status != HutangStatus.BATAL,
            HutangUsaha.is_internal != True,
            ~HutangUsaha.nomor_referensi.ilike("IMP-%"), # Exclude imported opening debt from P&L expense
            # Hutang pembelian aset tetap (nomor_referensi = kode aset) membiayai
            # aset, bukan beban.
            ~HutangUsaha.nomor_referensi.like(f"{TRANSACTION_PREFIXES['aset']}-%"),
            ~self.db.query(KasBank.id).filter(
                KasBank.tipe == KasBankType.MASUK,
                KasBank.referensi_id == HutangUsaha.id,
                KasBank.nomor_referensi == HutangUsaha.nomor_hutang,
                KasBank.sumber.in_([
                    KasBankSource.BENGKEL,
                    KasBankSource.JASA_ANGKUT,
                    KasBankSource.JUAL_BELI_MOBIL,
                    KasBankSource.HUTANG,
                ]),
            ).exists()
        ).scalar() or 0)
        
        # Add accrued expenses from ledger (KREDIT) to hutang lainnya
        # Sum of all KREDIT expenses
        nominal_accrued = float(self.db.query(func.sum(PengeluaranBengkel.jumlah)).filter(
            PengeluaranBengkel.metode_bayar == PaymentMethod.KREDIT,
            PengeluaranBengkel.tanggal <= tanggal_sampai
        ).scalar() or 0)
        # Note: we assume accrued items are mostly 'lainnya' until categorized in HutangUsaha
        hutang_lainnya += nominal_accrued

        # 3. Customer Down Payments (Uang Muka Penjualan)
        # These are received cash for cars that are not yet officially sold (status != TERJUAL)
        customer_dp = float(self.db.query(func.sum(TransaksiPenjualanMobil.dp)).join(Mobil).filter(
            TransaksiPenjualanMobil.tanggal <= tanggal_sampai,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.LUNAS,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)

        # Bengkel DP via piutang: unearned portion = overpayment on the piutang.
        # Unearned DP exists when total_dibayar exceeds nominal_piutang
        # (customer paid more than final bill = credit balance).
        bengkel_dp = float(self.db.query(
            func.coalesce(func.sum(
                case(
                    (PiutangUsaha.total_dibayar > PiutangUsaha.nominal_piutang,
                     PiutangUsaha.total_dibayar - PiutangUsaha.nominal_piutang),
                    else_=0
                )
            ), 0)
        ).join(
            TransaksiPenjualanBengkel, PiutangUsaha.referensi_id == TransaksiPenjualanBengkel.id
        ).filter(
            PiutangUsaha.sumber == PiutangSource.BENGKEL,
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL,
            TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL
        ).scalar() or 0)

        # Direct DP on bengkel transactions without linked piutang.
        # DP = unearned portion: max(0, jumlah_bayar - grand_total).
        # When parts/services are added, grand_total rises → DP liability auto-decreases.
        subq_piutang = self.db.query(PiutangUsaha.referensi_id).filter(
            PiutangUsaha.sumber == PiutangSource.BENGKEL,
            PiutangUsaha.referensi_id.isnot(None)
        )
        direct_bengkel_dp = float(self.db.query(
            func.coalesce(func.sum(
                case(
                    (TransaksiPenjualanBengkel.jumlah_bayar > TransaksiPenjualanBengkel.grand_total,
                     TransaksiPenjualanBengkel.jumlah_bayar - TransaksiPenjualanBengkel.grand_total),
                    else_=0
                )
            ), 0)
        ).filter(
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai,
            TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL,
            TransaksiPenjualanBengkel.jumlah_bayar > 0,
            ~TransaksiPenjualanBengkel.id.in_(subq_piutang)
        ).scalar() or 0)

        customer_dp += direct_bengkel_dp

        # Refund DP from cancelled bookings (payable via Hutang menu).
        dp_refund_hutang = get_debt_balance_by_unit([HutangSource.UANG_MUKA_PENJUALAN])
        customer_dp += dp_refund_hutang

        # 4. Unearned Receivables (Piutang Booking)
        # If a car is BOOKED, we have a Piutang record, but the revenue isn't earned yet.
        # We must neutralize this in the equity calculation.
        # Note: Bengkel PROSES booking_receivables intentionally excluded.
        # Bengkel PROSES now finalizes finance (piutang + laba), not unearned.
        #
        # WAJIB filter `sumber == JUAL_BELI_MOBIL`: `referensi_id` polimorfik
        # (MuatanJasaAngkut / Kasbon / TransaksiPenjualanMobil), jadi tanpa filter
        # piutang JA/kasbon yang kebetulan ber-ID sama dengan transaksi mobil
        # ikut terjaring → kewajiban booking palsu (Rp700.000 pada 15 Sep 2026).
        booking_receivables = float(self.db.query(func.sum(PiutangUsaha.nominal_piutang)).select_from(PiutangUsaha).join(
            TransaksiPenjualanMobil, PiutangUsaha.referensi_id == TransaksiPenjualanMobil.id
        ).join(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id).filter(
            PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.LUNAS,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)

        # Subtract any payments already made on these booking receivables as of the cutoff
        booking_payments = float(self.db.query(func.sum(PembayaranPiutang.nominal)).join(PiutangUsaha).join(
            TransaksiPenjualanMobil, PiutangUsaha.referensi_id == TransaksiPenjualanMobil.id
        ).join(Mobil, TransaksiPenjualanMobil.mobil_id == Mobil.id).filter(
            PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            PembayaranPiutang.tanggal <= tanggal_sampai,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.LUNAS,
            TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)

        net_booking_piutang = max(0, booking_receivables - booking_payments)

        hutang_internal = float(self.db.query(func.sum(HutangUsaha.sisa_hutang)).filter(
            HutangUsaha.is_internal == True,
            HutangUsaha.tanggal <= tanggal_sampai,
            HutangUsaha.status != HutangStatus.BATAL
        ).scalar() or 0)
        
        # Consolidated hutang excludes internal unit payables. Internal balances
        # are kept in the breakdown for unit tracing, but the company does not
        # owe itself in the consolidated balance sheet.
        # Hutang gaji: akrual absensi yang belum dicairkan lewat slip (kewajiban ke karyawan).
        hutang_gaji = float(hutang_gaji_asof(self.db, tanggal_sampai))
        hutang_total = hutang_part + hutang_mobil + hutang_ja + hutang_investor + hutang_lainnya + customer_dp + net_booking_piutang + hutang_gaji

        # Piutang Breakdown
        def get_piutang_balance(unit: Optional[KasBankSource] = None, source: Optional[PiutangSource] = None, include_internal: bool = False, unit_in: Optional[List[KasBankSource]] = None, exclude_sources: Optional[List[PiutangSource]] = None) -> float:
            # As-of balance: nominal minus payments up to cutoff. sisa_piutang is
            # the CURRENT value — using it understates historical snapshots when
            # a payment lands after tanggal_sampai. Internal piutang (workshop
            # bills) are settled by setting sisa=0 directly without
            # PembayaranPiutang records, so nominal-minus-payments only applies
            # to the external (non-internal) filter path.
            def _filtered(base_q):
                if not include_internal:
                    base_q = base_q.filter(PiutangUsaha.is_internal != True)
                if unit:
                    base_q = base_q.filter(PiutangUsaha.unit == unit)
                if unit_in:
                    base_q = base_q.filter(PiutangUsaha.unit.in_(unit_in))
                if source:
                    base_q = base_q.filter(PiutangUsaha.sumber == source)
                if exclude_sources:
                    base_q = base_q.filter(PiutangUsaha.sumber.notin_(exclude_sources))
                return base_q

            if include_internal:
                q = _filtered(self.db.query(func.sum(PiutangUsaha.sisa_piutang)).filter(
                    PiutangUsaha.tanggal <= tanggal_sampai,
                    PiutangUsaha.status != PiutangStatus.BATAL
                ))
                return float(q.scalar() or 0)

            nominal = float(_filtered(self.db.query(func.sum(PiutangUsaha.nominal_piutang)).filter(
                PiutangUsaha.tanggal <= tanggal_sampai,
                PiutangUsaha.status != PiutangStatus.BATAL
            )).scalar() or 0)
            paid = float(_filtered(self.db.query(func.sum(PembayaranPiutang.nominal)).join(PiutangUsaha).filter(
                PiutangUsaha.tanggal <= tanggal_sampai,
                PiutangUsaha.status != PiutangStatus.BATAL,
                PembayaranPiutang.tanggal <= tanggal_sampai
            )).scalar() or 0)
            return nominal - paid

        # External-only versions for breakdown subtraction
        # We EXCLUDE Kasbon and LAINNYA from unit-specific counts because they are reported separately
        piutang_ext_bengkel = get_piutang_balance(unit=KasBankSource.BENGKEL, include_internal=False, exclude_sources=[PiutangSource.KASBON_KARYAWAN, PiutangSource.LAINNYA])
        piutang_ext_ja = get_piutang_balance(unit_in=[KasBankSource.JASA_ANGKUT], include_internal=False, exclude_sources=[PiutangSource.KASBON_KARYAWAN, PiutangSource.LAINNYA])
        piutang_ext_mobil = get_piutang_balance(unit=KasBankSource.JUAL_BELI_MOBIL, include_internal=False, exclude_sources=[PiutangSource.KASBON_KARYAWAN, PiutangSource.LAINNYA])

        # Kasbon Breakdown: Semua kasbon karyawan dari semua unit (termasuk KAS_UTAMA)
        piutang_kasbon = get_piutang_balance(
            source=PiutangSource.KASBON_KARYAWAN, 
            include_internal=False
            # Tidak filter unit → mencakup KAS_UTAMA, BENGKEL, JA, MOBIL
        )
        # Kasbon dari unit operasional saja (untuk tampilan di neraca per-unit)
        piutang_kasbon_unit = get_piutang_balance(
            source=PiutangSource.KASBON_KARYAWAN, 
            include_internal=False,
            unit_in=[KasBankSource.BENGKEL, KasBankSource.JASA_ANGKUT, KasBankSource.JUAL_BELI_MOBIL]
        )

        # Internal Total for consolidation elimination
        piutang_internal_total = float(self.db.query(func.sum(PiutangUsaha.sisa_piutang)).filter(
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL,
            PiutangUsaha.is_internal == True
        ).scalar() or 0)

        # Internal breakdown for specific reporting lines (e.g. Workshop repairs on Stock)
        piutang_internal_mobil = float(self.db.query(func.sum(PiutangUsaha.sisa_piutang)).filter(
            PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            PiutangUsaha.is_internal == True,
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL
        ).scalar() or 0)
        
        piutang_internal_ja = float(self.db.query(func.sum(PiutangUsaha.sisa_piutang)).filter(
            PiutangUsaha.sumber == PiutangSource.JASA_ANGKUT,
            PiutangUsaha.is_internal == True,
            PiutangUsaha.tanggal <= tanggal_sampai,
            PiutangUsaha.status != PiutangStatus.BATAL
        ).scalar() or 0)

        # Fix: Gunakan piutang_kasbon (all units) agar piutang_lainnya tidak double-count kasbon KAS_UTAMA
        piutang_lainnya = piutang_usaha - (piutang_ext_bengkel + piutang_ext_ja + piutang_ext_mobil + piutang_kasbon)
        piutang_lainnya = max(0, piutang_lainnya)  # Pastikan tidak negatif

        # Internal Elimination: unrealized workshop revenue from internal repairs
        # on JB Mobil stock only.
        #
        # Important:
        # - JB Mobil repairs on cars still in stock are capitalized into inventory,
        #   so the Bengkel revenue is not yet realized at consolidated-company level.
        # - Jasa Angkut internal repairs are already recorded as JA expenses in the
        #   same period. Eliminating those again would double-subtract the same
        #   internal cost from consolidated profit.
        #
        # Therefore we intentionally exclude `jasa_angkut` here and require an
        # actual Mobil relation that is still unsold at period end.
        internal_elimination = float(self.db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).join(
            Mobil, TransaksiPenjualanBengkel.mobil_id == Mobil.id
        ).filter(
            *internal_mobil_workshop_filters(),
            TransaksiPenjualanBengkel.tanggal >= tanggal_dari,
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)
        internal_jbm_unrealized_profit = float(self.db.query(func.sum(TransaksiPenjualanBengkel.laba_kotor)).join(
            Mobil, TransaksiPenjualanBengkel.mobil_id == Mobil.id
        ).filter(
            *internal_mobil_workshop_filters(),
            TransaksiPenjualanBengkel.tanggal >= tanggal_dari,
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai,
            or_(
                Mobil.status != CarStatus.TERJUAL,
                Mobil.tanggal_terjual > tanggal_sampai
            )
        ).scalar() or 0)
        internal_jbm_unrealized_revenue = internal_elimination

        # Mobil profit is recognized only after the car is fully sold. Active
        # bookings remain stock + customer DP/piutang neutralizers.
        laba_mobil_gross = sold_revenue - hpp_sold_price - hpp_sold_prep - mobil_total_repairs_sold
        # Penalti sah hanya dari pembatalan booking: cancel_booking menolkan
        # harga_jual/dp dan menimpa laba_tpm menjadi nilai penalti. Transaksi
        # BATAL hasil VOID penjualan lunas (cancel_sale) mempertahankan
        # harga_jual, jadi syarat harga_jual == 0 AND dp == 0 mengecualikan
        # laba penjualan lama yang belum terkoreksi di data.
        mobil_penalty_income = float(self.db.query(func.sum(TransaksiPenjualanMobil.laba_tpm)).filter(
            TransaksiPenjualanMobil.status_bayar == PaymentStatus.BATAL,
            TransaksiPenjualanMobil.laba_tpm > 0,
            TransaksiPenjualanMobil.harga_jual == 0,
            TransaksiPenjualanMobil.dp == 0,
            func.date(TransaksiPenjualanMobil.updated_at) >= tanggal_dari,
            func.date(TransaksiPenjualanMobil.updated_at) <= tanggal_sampai,
        ).scalar() or 0)
        laba_mobil_tpm_sales = laba_mobil_gross - sold_laba_investor
        laba_mobil_tpm = laba_mobil_tpm_sales + mobil_penalty_income
        laba_bengkel_kotor_gross = float(bengkel_summary.get("total_laba_kotor", 0))
        # Unit Bengkel recognizes internal JB Mobil work immediately. The
        # konsolidasi fields below are kept only as trace data for reports that
        # still need to show the unrealized internal profit amount.
        laba_bengkel_kotor = laba_bengkel_kotor_gross
        laba_bengkel_kotor_konsolidasi = laba_bengkel_kotor_gross - internal_jbm_unrealized_profit
        laba_ja_tpm = float(ja_revenue_tpm)

        total_laba_gross = laba_mobil_tpm + laba_bengkel_kotor + laba_ja_tpm
        
        # Gaji total (salary) — must be included as expense for retained_earnings
        # Gaji pokok = slip periode lama yang dicairkan + akrual absensi periode ini.
        gaji_pokok = float(gaji_summary.get("total_gaji_pokok", 0)) + float(gaji_summary.get("total_gaji_pokok_akrual", 0))
        gaji_lembur = float(gaji_summary.get("total_uang_lembur", 0))
        
        # Investor sharing only from realized unit sales — penalty stays separate.
        investor_sharing = sold_laba_investor
        
        # Include ja_expenses_bengkel here.
        # Internal workshop repairs (JA -> Bengkel) are revenue for Bengkel, 
        # so they MUST be an expense for JA to balance the consolidated report.
        # Total operational expenses (Excluding capitalized costs to avoid double-counting in equity)
        total_operasional = (
            bengkel_ops_total + bengkel_common + 
            ja_expenses_trip_reportable + ja_expenses_bengkel + ja_tagged_from_wallet + general_ja_overhead +
            admin_fees_unrecorded + ja_untracked_gap + general_mobil_overhead +
            manual_hutang_non_pinjaman
        )
        
        # ═══════════════════════════════════════════════════════════════
        # RETAINED EARNINGS: Must exactly match LabaRugiService formula
        # LabaRugi: laba_operasional = (b_net + ja_net + m_net) - overhead
        # LabaRugi: laba_bersih = laba_operasional - prive
        # 
        # Here we compute laba_operasional (before prive) to store as
        # retained_earnings. Neraca will subtract prive separately.
        # 
        # Formula: gross_profit - gaji - ops - overhead = laba_operasional
        # This is equivalent to sum of unit net profits - central overhead.
        # ═══════════════════════════════════════════════════════════════
        # Internal Elimination:
        # We must eliminate the internal revenue to show consolidated profit.
        
        # ═══════════════════════════════════════════════════════════════
        # UNIT PERFORMANCE BREAKDOWN (Individual Cars & Armada)
        # ═══════════════════════════════════════════════════════════════
        
        # 1. Mobil Performance (Sold cars in period)
        mobil_details = []
        for mid in sold_mobil_ids:
            m_obj = self.db.query(Mobil).get(mid)
            if m_obj:
                # Find the transaction
                tx = self.db.query(TransaksiPenjualanMobil).filter(
                    TransaksiPenjualanMobil.mobil_id == mid,
                    TransaksiPenjualanMobil.status_bayar != PaymentStatus.BATAL
                ).first()
                
                if tx:
                    laba_kotor = float(tx.harga_jual) - float(m_obj.total_modal)
                    laba_tpm = laba_kotor - float(tx.laba_investor or 0)
                    
                    mobil_details.append({
                        "id": mid,
                        "label": f"{m_obj.model} ({m_obj.nomor_plat})",
                        "laba": laba_tpm,
                        "laba_kotor": laba_kotor,
                        "harga_jual": float(tx.harga_jual),
                        "total_modal": float(m_obj.total_modal)
                    })
        
        # 2. Jasa Angkut Performance (Per Armada)
        ja_details_breakdown = []
        # Get all armada that had muatan in period
        active_armada = self.db.query(ArmadaJasaAngkut).filter(
            ArmadaJasaAngkut.id.in_(
                self.db.query(MuatanJasaAngkut.armada_id).filter(
                    MuatanJasaAngkut.tanggal >= tanggal_dari,
                    MuatanJasaAngkut.tanggal <= tanggal_sampai,
                    MuatanJasaAngkut.status_bayar != PaymentStatus.BATAL
                )
            )
        ).all()
        
        for arm in active_armada:
            # Revenue & Trip Costs
            arm_q = self.db.query(
                func.sum(MuatanJasaAngkut.pendapatan_kotor - MuatanJasaAngkut.laba_supir).label("rev"),
                func.sum(
                    MuatanJasaAngkut.biaya_bbm + 
                    MuatanJasaAngkut.biaya_tol + 
                    MuatanJasaAngkut.biaya_parkir + 
                    MuatanJasaAngkut.biaya_makan +
                    MuatanJasaAngkut.biaya_lainnya
                ).label("trip")
            ).filter(
                MuatanJasaAngkut.armada_id == arm.id,
                MuatanJasaAngkut.tanggal >= tanggal_dari,
                MuatanJasaAngkut.tanggal <= tanggal_sampai,
                MuatanJasaAngkut.status_bayar != PaymentStatus.BATAL
            ).first()
            
            rev = float(arm_q.rev or 0)
            trip = float(arm_q.trip or 0)
            
            # Manual Muatan-Linked Ops
            manual_ops = float(self.db.query(func.sum(JasaAngkutBiayaLainnya.jumlah)).filter(
                JasaAngkutBiayaLainnya.armada_id == arm.id,
                JasaAngkutBiayaLainnya.kategori == "Operasional",
                JasaAngkutBiayaLainnya.tanggal >= tanggal_dari,
                JasaAngkutBiayaLainnya.tanggal <= tanggal_sampai
            ).scalar() or 0)
            
            # Repairs (Internal + External tagged to armada)
            repairs_int = muatan_summary.get("details", {}).get("bengkel_per_armada", {}).get(arm.nama, 0)
            repairs_manual = muatan_summary.get("details", {}).get("operasional_manual_per_armada", {}).get(arm.nama, 0)
            
            # Armada-specific ledger expenses (tagged in wallet)
            ledger_ops = 0
            for cats in pengeluaran_summary.get("jasa_angkut_armada", {}).get(arm.nama, {}).values():
                ledger_ops += float(cats)
            
            # manual_ops sudah dipotong dari tagihan — netkan pendapatan, jangan deduct ulang
            rev_net = rev - manual_ops
            total_cost = trip + repairs_int + repairs_manual + ledger_ops
            laba_armada = rev_net - total_cost
            
            ja_details_breakdown.append({
                "id": arm.id,
                "label": arm.nama,
                "laba": laba_armada,
                "pendapatan": rev_net,
                "biaya": total_cost
            })
        
        retained_earnings = (
            total_laba_gross
            - total_operasional
            - gaji_pokok
            - gaji_lembur
            - beban_penyusutan
            + laba_pelepasan_aset
        )

        # Revaluation reserve for spare part harga_beli changes.
        # reval_reserve (unrealized) is computed above for historical-cost stock.
        # released_periode = realized in this period (adds to profit since COGS
        # already uses the revalued harga_beli).
        reval_release_periode = float(self.db.query(func.sum(SparePartRevaluationRelease.amount)).filter(
            SparePartRevaluationRelease.tanggal >= tanggal_dari,
            SparePartRevaluationRelease.tanggal <= tanggal_sampai,
        ).scalar() or 0)
        reval_periode = float(self.db.query(func.sum(SparePartRevaluation.amount)).filter(
            SparePartRevaluation.tanggal >= tanggal_dari,
            SparePartRevaluation.tanggal <= tanggal_sampai,
            SparePartRevaluation.is_qty_correction == False,  # noqa: E712
        ).scalar() or 0) - reval_release_periode

        # Revaluation release is MEMO ONLY — it does NOT adjust profit.
        # COGS uses the latest harga_beli at sale time; the reval reserve is
        # informational only and never flows into retained earnings.

        # laba_bersih = retained_earnings - prive (matches Laba Rugi final line)
        laba_bersih = retained_earnings - prive_total


        return {
            "periode": {"dari": tanggal_dari, "sampai": tanggal_sampai},
            "retained_earnings": retained_earnings,
            "laba_bersih": laba_bersih,
            "laba_tpm": retained_earnings, # Legacy support
            "total_operasional": total_operasional,
            "manual_hutang_non_pinjaman": manual_hutang_non_pinjaman,
            "internal_elimination": internal_elimination,
            "internal_jbm_unrealized_profit": internal_jbm_unrealized_profit,
            "internal_jbm_unrealized_revenue": internal_jbm_unrealized_revenue,
            "ja_double_exp_adjustment": ja_double_exp,
            "opening_balance": saldo_awal,
            "revaluation": {
                "reserve": reval_reserve,
                "periode": reval_periode,
                "released_periode": reval_release_periode,
                "cumulative": total_reval,
                # WAJIB as-of-date: tanpa filter, koreksi qty bertanggal setelah
                # tanggal_sampai ikut terbaca di periode lampau dan menggeser
                # reval_reserve (modal_service) → selisih modal_teoritis vs
                # modal_aktual palsu.
                "qty_correction_total": float(self.db.query(func.sum(SparePartRevaluation.amount)).filter(
                    SparePartRevaluation.is_qty_correction == True,  # noqa: E712
                    SparePartRevaluation.tanggal <= tanggal_sampai,
                ).scalar() or 0),
            },
            "revenue": {
                "bengkel": float(bengkel_summary["total_penjualan"]),
                "mobil": float(mobil_summary["total_penjualan"]),
                "jasa_angkut": float(muatan_summary["total_pendapatan"]),
                "total": float(bengkel_summary["total_penjualan"] + mobil_summary["total_penjualan"] + muatan_summary["total_pendapatan"])
            },
            "units": {
                "mobil": {
                    "sales_revenue": sold_revenue,
                    "pendapatan_lainnya": mobil_penalty_income,
                    "dana_penalti": mobil_penalty_income,
                    "total_laba_kotor": laba_mobil_gross, 
                    "total_laba_tpm": laba_mobil_tpm,
                    "sharing_investor": sold_laba_investor,
                    "laba_investor": sold_laba_investor,
                    "purchase_hpp": hpp_sold_price,
                    "prep_hpp": hpp_sold_prep,
                    "stock_purchase_period": total_stock_purchase_period,
                    "purchase_stock_period": total_stock_purchase_period,
                    "purchase_stock_unpaid": purchase_stock_unpaid,
                    "purchase_unsold_period": capital_unsold_purchase,
                    "prep_stock_period": capital_unsold_prep + mobil_total_repairs_unsold,
                    "repairs": mobil_total_repairs_sold,
                    "repairs_total": repairs_total_period,
                    "workshop_bills": workshop_bills,
                    "workshop_bills_unsold": workshop_bills_unsold,
                    "prep_total": prep_total_period,
                    "overhead": general_mobil_overhead,
                    # Komponen pembentuk overhead (lihat perhitungannya di atas).
                    # Dipaparkan agar drill dashboard bisa merekonsiliasi PERSIS:
                    # menyaring per `bisnis_kategori` saja tidak cukup, karena
                    # pengeluaran yang punya mobil_id sudah di-tag dan dikurangkan.
                    "overhead_komponen": {
                        "total_unit_expenses": total_mobil_unit_expenses,
                        "tagged_ke_mobil": total_tagged_from_mobil_ledger,
                        "prive": float(mobil_prive_unit),
                        "post_sale": post_sale_mobil_expenses,
                    },
                    "total_outflow_wallet": raw_mobil_outflow,
                    "prive": float(mobil_prive_unit),
                    "details": mobil_details
                },
                "jasa_angkut": {
                    "revenue_tpm": laba_ja_tpm,
                    "total_laba_tpm": laba_ja_tpm,
                    "repairs": ja_expenses_bengkel,
                    "armada_ops": float(ja_details.get("armada_period_ops", 0)),
                    "armada_ops_ledger": ja_tagged_from_wallet,
                    "trip_costs": ja_expenses_trip_reportable,
                    "trip_costs_gross": ja_expenses_trip,
                    "muatan_ops_dipotong": ja_muatan_ops_dipotong,
                    "revenue_tpm_gross": ja_revenue_gross,
                    "overhead": general_ja_overhead,
                    "double_exp_adjustment": ja_double_exp,
                    "total_outflow_wallet": raw_ja_outflow,
                    "prive": float(ja_prive_unit),
                    "details": ja_details_breakdown
                },
                "bengkel": {
                    "laba_kotor": laba_bengkel_kotor,
                    "laba_kotor_gross": laba_bengkel_kotor_gross,
                    "laba_kotor_konsolidasi": laba_bengkel_kotor_konsolidasi,
                    "internal_jbm_unrealized_profit": internal_jbm_unrealized_profit,
                    "internal_jbm_unrealized_revenue": internal_jbm_unrealized_revenue,
                    "total_laba_tpm": laba_bengkel_kotor - bengkel_ops_total,
                    "total_laba_tpm_konsolidasi": laba_bengkel_kotor_konsolidasi - bengkel_ops_total,
                    "total_hpp": float(bengkel_summary["total_hpp"]),
                    "common_expenses": bengkel_common,
                    "total_expenses": bengkel_ops_total,
                    "gaji": gaji_pokok,
                    "lembur": gaji_lembur,
                    "total_outflow_wallet": raw_bengkel_outflow,
                    "prive": float(b_prive_unit)
                }
            },
            "operasional": (
                bengkel_ops_total + bengkel_common + 
                float(ja_details.get("armada_period_ops", 0)) + ja_tagged_from_wallet + general_ja_overhead + ja_expenses_bengkel +
                general_mobil_overhead - ja_double_exp
            ),
            "prive_global": prive_total,
            "admin_fees_unrecorded": admin_fees_unrecorded,
            "ja_untracked_gap": ja_untracked_gap,
            "assets": {
                "tetap": aset_tetap,
                "tetap_gross": aset_tetap_gross,
                "akumulasi_penyusutan": akumulasi_aset,
                "beban_penyusutan": beban_penyusutan,
                "laba_pelepasan_aset": laba_pelepasan_aset,
                "penjualan_aset": penjualan_aset,
                "hpp_aset_terjual": hpp_aset_terjual,
                "persediaan_part": part_stock,
                "persediaan_mobil": {
                    "total": car_stock,
                    "harga_beli": car_stock - (snapshot_unsold_prep + snapshot_unsold_repairs_ext + snapshot_unsold_repairs_int),
                    "biaya_persiapan": snapshot_unsold_prep,
                    "perbaikan_external": snapshot_unsold_repairs_ext,
                    "perbaikan_internal": snapshot_unsold_repairs_int,
                    "internal_component": snapshot_unsold_repairs_int,
                    "details": sorted(car_stock_details, key=lambda x: x["total"], reverse=True)
                },
                "persediaan_mobil_internal_component": snapshot_unsold_repairs_int
            },
            "raw_summaries": {
                "bengkel": bengkel_summary,
                "pengeluaran": pengeluaran_summary,
                "pembelian_part": pembelian_part_summary,
                "mobil": mobil_summary,
                "muatan": muatan_summary,
                "gaji": gaji_summary,
                "piutang": {
                    # Gunakan piutang_usaha sebagai total (external only, sudah exclude is_internal)
                    # kasbon dari KAS_UTAMA sudah termasuk dalam piutang_lainnya
                    "total": piutang_usaha,
                    "breakdown": {
                        "bengkel": piutang_ext_bengkel,
                        "ja": piutang_ext_ja,
                        "mobil": piutang_ext_mobil,
                        # kasbon: semua kasbon karyawan termasuk dari KAS_UTAMA
                        "kasbon": get_piutang_balance(
                            source=PiutangSource.KASBON_KARYAWAN,
                            include_internal=False
                        ),
                        "internal": piutang_internal_total,
                        "internal_mobil": piutang_internal_mobil,
                        "internal_ja": piutang_internal_ja,
                        "lainnya": piutang_lainnya
                    }
                },
                "hutang": {
                    "total": hutang_total,
                    "breakdown": {
                        "bengkel": hutang_part,
                        "ja": hutang_ja,
                        "mobil": hutang_mobil,
                        "investor": hutang_investor,
                        "uang_muka_penjualan": customer_dp,
                        "piutang_booking": net_booking_piutang,
                        "lainnya": hutang_lainnya,
                        "internal": hutang_internal,
                        "gaji": hutang_gaji
                    }
                },
                "piutang": {
                    "total": piutang_usaha,
                    "breakdown": {
                        "bengkel": piutang_ext_bengkel,
                        "ja": piutang_ext_ja,
                        "mobil": piutang_ext_mobil,
                        "kasbon": piutang_kasbon,
                        "internal": piutang_internal_total,
                        "internal_mobil": piutang_internal_mobil,
                        "internal_ja": piutang_internal_ja,
                        "lainnya": piutang_lainnya
                    }
                },
                "opening_balance": saldo_awal,
                "internal_elimination": internal_elimination
            }
        }
