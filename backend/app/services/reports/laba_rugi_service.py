from datetime import date
from typing import Dict, Any
from sqlalchemy import func
from app.services.reports.base import BaseReportService
from app.models.keuangan import KasBank
from app.utils.constants import KasBankJenis, KasBankType, PaymentStatus

class LabaRugiService(BaseReportService):
    def get_report(self, tanggal_dari: date, tanggal_sampai: date) -> Dict[str, Any]:
        """Laporan Laba Rugi (Profit and Loss)"""
        data = self.get_unit_financial_breakdown(tanggal_dari, tanggal_sampai)
        
        m = data["units"]["mobil"]
        ja = data["units"]["jasa_angkut"]
        b = data["units"]["bengkel"]

        # 1. BENGKEL
        internal_jbm_profit = data.get("internal_jbm_unrealized_profit", 0)
        # Ensure revenue from internal bengkel transaksi (kategori jasa_angkut and jual_beli_mobil
        # created from jasa-angkut and mobil modules via bengkel/transaksi) are included in bengkel revenue.
        from app.models.bengkel import TransaksiPenjualanBengkel
        from app.utils.constants import PaymentStatus
        b_revenue_full = float(self.db.query(func.sum(TransaksiPenjualanBengkel.grand_total)).filter(
            TransaksiPenjualanBengkel.grand_total > 0,
            TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL,
            TransaksiPenjualanBengkel.tanggal >= tanggal_dari,
            TransaksiPenjualanBengkel.tanggal <= tanggal_sampai,
        ).scalar() or 0)
        b_revenue = b_revenue_full or data["raw_summaries"]["bengkel"]["total_penjualan"]
        b_hpp = data["raw_summaries"]["bengkel"]["total_hpp"]
        b_laba_kotor = data["units"]["bengkel"]["laba_kotor"]
        b_gaji = b["gaji"]
        b_lembur = b.get("lembur", 0)
        b_ops = b["total_expenses"] # Wallet-based
        # Selisih harga beli spare part kini diakui di Perubahan Modal saat harga
        # berubah (persediaan = harga beli terbaru), bukan saat terjual — tidak
        # ada lagi memo "terealisasi" di Laba Rugi.
        b_penyesuaian_harga_beli = 0.0
        # Unit specific pure profit
        b_laba_bersih = b_laba_kotor - b_gaji - b_lembur - b_ops

        # 2. JASA ANGKUT
        # revenue_tpm = share TPM NET setelah biaya operasional muatan dipotong dari tagihan
        # trip_costs hanya biaya trip yang belum dipotong (kolom legacy BBM/tol, dll.)
        ja_trip_costs = ja.get("trip_costs", 0)
        ja_revenue_net = ja["revenue_tpm"]
        
        ja_maintenance = ja["repairs"]
        # Operational costs: Trip Costs (BBM, Tol) + Manual Ledger Tags
        ja_ops_final = ja_trip_costs + ja.get("armada_ops_ledger", 0)
        
        ja_overhead = ja["overhead"]

        
        # JA Net = TPM Share - Trip Costs - Maintenance - Overhead
        ja_laba_bersih = ja_revenue_net - ja_maintenance - ja_ops_final - ja_overhead

        # 3. MOBIL (Accrual-based to match Modal Report)
        # We only count performance of units SOLD within the period
        m_revenue = float(m.get("sales_revenue", 0))
        m_hpp_unit = float(m.get("purchase_hpp", 0))
        m_maintenance = float(m.get("repairs", 0))
        m_prep = float(data["units"]["mobil"].get("prep_hpp", 0))
        m_overhead = m["overhead"] # Unit general overhead
        m_sharing = m["sharing_investor"] # Investor's share (Accrual from base.py)
        m_pendapatan_lainnya = float(m.get("pendapatan_lainnya", 0))

        # Correct Laba Bersih calculation: Revenue - (Purchase + Prep + Repairs) - Overhead - Sharing
        # Booking cancellation penalties are other income under JB Mobil.
        m_laba_bersih = (
            m_revenue
            - m_hpp_unit
            - m_maintenance
            - m_prep
            - m_overhead
            - m_sharing
            + m_pendapatan_lainnya
        )

        # Laba kotor per unit — single source of truth (frontend tidak hitung ulang).
        # JA: share TPM net setelah biaya trip/maintenance. Mobil: revenue − HPP
        # (harga beli + prep + repair unit terjual); penalti booking di luar HPP.
        ja_laba_kotor = ja_revenue_net - ja_maintenance - ja_ops_final
        m_hpp_total = m_hpp_unit + m_prep + m_maintenance
        m_laba_kotor = m_revenue - m_hpp_total

        total_revenue = b_revenue + ja_revenue_net + m_revenue
        total_laba_kotor = b_laba_kotor + ja_laba_kotor + m_laba_kotor
        total_hpp = total_revenue - total_laba_kotor

        # Σ seluruh pengurang laba kotor per unit (beban ops unit, JA overhead,
        # mobil overhead − sharing + pendapatan lain). Diturunkan dari selisih
        # laba_kotor − laba_bersih tiap unit, BUKAN dijumlah manual — agar rekap
        # `revenue − hpp − beban_unit − beban_pusat = laba_operasional` selalu
        # foot apa pun perubahan rumus laba di atas. Menjumlahkan field
        # beban_operasional unit secara manual justru ganda-hitung komponen yang
        # sudah masuk total_hpp (JA trip/repairs, mobil prep).
        total_beban_unit = total_laba_kotor - (b_laba_bersih + ja_laba_bersih + m_laba_bersih)

        # 4. SUMMARY
        overhead_pusat = b["common_expenses"]
        prive = data["prive_global"]
        # E. Consolidation & Elimination
        # Subtract internal workshop revenue from total profit to avoid double-counting
        # within the company perspective.
        # Total operating profit is the sum of unit net profits
        # Internal Workshop Revenue Elimination (for unsold cars)
        elimination = float(data.get("internal_elimination", 0))
        
        # Total Laba Operasional (Bengkel + Jasa Angkut + Mobil)
        # Internal JB Mobil work is recognized immediately as Bengkel profit.
        # `internal_jbm_profit` is kept as an informational trace only.
        # Beban penyusutan aset tetap (straight-line) diperlakukan sebagai beban pusat.
        beban_penyusutan = float(data.get("assets", {}).get("beban_penyusutan", 0) or 0)
        # Laba/rugi pelepasan aset tetap (aset dijual periode ini) masuk laba operasional.
        laba_pelepasan = float(data.get("assets", {}).get("laba_pelepasan_aset", 0) or 0)
        total_laba_operasional = (b_laba_bersih + ja_laba_bersih + m_laba_bersih) - overhead_pusat - beban_penyusutan + laba_pelepasan
        laba_bersih_akhir = total_laba_operasional - prive

        # Arus kas per jenis akun selama periode (info, bukan komponen laba).
        kas_rows = self.db.query(
            KasBank.jenis, KasBank.tipe, func.sum(KasBank.nominal)
        ).filter(
            KasBank.tanggal >= tanggal_dari,
            KasBank.tanggal <= tanggal_sampai,
        ).group_by(KasBank.jenis, KasBank.tipe).all()
        kas_map: Dict[str, Dict[str, float]] = {}
        for jenis, tipe, nominal in kas_rows:
            key = jenis.value if isinstance(jenis, KasBankJenis) else str(jenis)
            entry = kas_map.setdefault(key, {"masuk": 0.0, "keluar": 0.0})
            if tipe == KasBankType.MASUK:
                entry["masuk"] += float(nominal or 0)
            else:
                entry["keluar"] += float(nominal or 0)
        kas_per_jenis = [
            {
                "jenis": jenis,
                "masuk": vals["masuk"],
                "keluar": vals["keluar"],
                "net": vals["masuk"] - vals["keluar"],
            }
            for jenis, vals in sorted(kas_map.items())
        ]

        return {
            "periode": data["periode"],
            "kas_per_jenis": kas_per_jenis,
            "bengkel_details": data["raw_summaries"]["bengkel"],
            "jasa_angkut_details": data["raw_summaries"]["muatan"],
            "mobil_details": data["raw_summaries"]["mobil"],
            "units": {
                "bengkel": {
                    "revenue": b_revenue,
                    "hpp": b_hpp,
                    "laba_kotor": b_laba_kotor,
                    "laba_penyesuaian_harga_beli": b_penyesuaian_harga_beli,
                    "beban_operasional": b_ops,
                    "beban_gaji": b_gaji,
                    "beban_lembur": b_lembur,
                    "laba_bersih": b_laba_bersih
                },
                "jasa_angkut": {
                    "revenue": ja_revenue_net,
                    "beban_operasional": ja_ops_final,
                    "maintenance": ja_maintenance,
                    "beban_umum": ja_overhead,
                    "laba_kotor": ja_laba_kotor,
                    "laba_bersih": ja_laba_bersih
                },
                "mobil": {
                    "revenue": m_revenue,
                    "pendapatan_lainnya": m_pendapatan_lainnya,
                    "dana_penalti": m_pendapatan_lainnya,
                    "hpp": m_hpp_unit,
                    "hpp_total": m_hpp_total,
                    "beban_operasional": m_prep,
                    "maintenance": m_maintenance,
                    "beban_umum": m_overhead,
                    # Komponen pembentuk beban_umum (dihitung di base.py). Drill
                    # dashboard memakainya agar Σ drill = angka laporan; menyaring
                    # ledger per bisnis_kategori saja tidak cukup karena baris
                    # ber-mobil_id sudah di-tag dan dikurangkan dari overhead.
                    "beban_umum_komponen": m.get("overhead_komponen") or {},
                    "sharing_investor": m_sharing,
                    "laba_kotor": m_laba_kotor,
                    "laba_bersih": m_laba_bersih
                }
            },
            "summary": {
                "beban_penyusutan": beban_penyusutan,
                "laba_pelepasan_aset": laba_pelepasan,
                "penjualan_aset": float(data.get("assets", {}).get("penjualan_aset", 0) or 0),
                "hpp_aset_terjual": float(data.get("assets", {}).get("hpp_aset_terjual", 0) or 0),
                "total_revenue": total_revenue,
                "total_hpp": total_hpp,
                "total_laba_kotor": total_laba_kotor,
                # Dua field bernilai SAMA membuat UI yang menjumlahkan keduanya
                # menghitung overhead pusat dua kali (dan tetap tak nyambung ke
                # laba_operasional). total_beban_operasional = Σ beban ketiga
                # unit; total_beban_umum = overhead pusat + beban penyusutan aset tetap.
                "total_beban_operasional": total_beban_unit,
                "total_beban_umum": overhead_pusat + beban_penyusutan,
                "internal_elimination": elimination,
                "internal_profit_elimination": internal_jbm_profit,
                "prive": prive,
                "laba_operasional": total_laba_operasional,
                "laba_bersih": laba_bersih_akhir
            }
        }
