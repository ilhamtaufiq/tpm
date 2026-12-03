from datetime import datetime, date
from app.utils.helpers import get_jakarta_now
from decimal import Decimal
import secrets
from typing import Optional, Dict, Any, List

from sqlalchemy import and_, case, func, not_, or_
from sqlalchemy.orm import Session, joinedload
from fastapi import HTTPException, status

from app.models.bengkel import (
    TransaksiPenjualanBengkel,
    DetailTransaksiSpareParts,
    DetailTransaksiServices,
    SparePart,
    SparePartRevaluation,
    SparePartRevaluationRelease,
)
from app.models.customer import Customer
from app.models.keuangan import PiutangUsaha, HutangUsaha, KasBank, PembayaranPiutang
from app.models.mobil import MobilPartService, Mobil
from app.models.jasa_angkut import JasaAngkutPartService
from app.schemas.bengkel import DetailPartCreate, DetailServiceCreate, TransaksiBengkelCreate, PaymentItem
from app.realtime import publish_realtime_event
from app.utils.helpers import get_jakarta_date
from app.utils.nama_piutang import TAG_JB_MOBIL, TAG_JASA_ANGKUT, beri_tag_asal, nama_piutang_transaksi
from app.utils.sparepart_stock import ALWAYS_READY_STOCK, is_always_ready_stock
from app.utils.constants import (
    PaymentStatus,
    PaymentMethod,
    PiutangStatus,
    PiutangSource,
    HutangStatus,
    HutangSource,
    TRANSACTION_PREFIXES,
    WorkshopStatus,
    KasBankType,
    KasBankSource,
    KasBankJenis,
    CarStatus,
)
from app.services.kas_bank_integration import create_kas_entry
from app.services.periode_posting_service import PeriodePostingService, label_periode


# Filter Antrian bengkel di sisi server. Aturannya sama dengan utils/bengkelTransaction.ts
# (getBengkelQueuePaymentStatus): INTERNAL dicek dulu, lalu BATAL, LUNAS, sisa bayar.
_KATEGORI_INTERNAL_ANTRIAN = ("jasa_angkut", "jual_beli_mobil")


def _kondisi_pembayaran_antrian():
    T = TransaksiPenjualanBengkel
    st = func.coalesce(T.status_bayar, "")
    kat = func.coalesce(T.kategori, "umum")
    dibayar = func.coalesce(T.jumlah_bayar, 0)
    internal = or_(st == "INTERNAL", kat.in_(_KATEGORI_INTERNAL_ANTRIAN))
    bukan_internal = not_(internal)
    belum = and_(bukan_internal, st != "LUNAS", st != "BATAL")
    return {
        "INTERNAL": internal,
        "BATAL": and_(bukan_internal, st == "BATAL"),
        "LUNAS": and_(bukan_internal, st == "LUNAS"),
        "BELUM_LUNAS": and_(belum, dibayar > 0),
        "BELUM_BAYAR": and_(belum, dibayar <= 0),
    }


def _kondisi_pengerjaan_antrian():
    T = TransaksiPenjualanBengkel
    wst = func.upper(func.coalesce(T.status_pengerjaan, "ANTRE"))
    return {
        "ANTRE": wst == "ANTRE",
        "PROSES": wst == "PROSES",
        "SELESAI": wst == "SELESAI",
        "BATAL": wst == "BATAL",
        "ALL": wst != "BATAL",
    }


def _hitung_counts_antrian(query) -> Dict[str, Any]:
    """Jumlah per status untuk chip.

    Chip 'Semua' pengerjaan memakai kondisi yang sama dengan filter ALL di list (BATAL tidak ikut),
    sehingga angkanya sama dengan jumlah baris yang tampil. 'payment.total' tetap menghitung semua baris.
    """
    pembayaran = _kondisi_pembayaran_antrian()
    pengerjaan = _kondisi_pengerjaan_antrian()
    T = TransaksiPenjualanBengkel
    kolom = [func.count(T.id)]
    kunci = ["total"]
    for k, cond in pengerjaan.items():
        kolom.append(func.sum(case((cond, 1), else_=0)))
        kunci.append(f"w_{k}")
    for k, cond in pembayaran.items():
        kolom.append(func.sum(case((cond, 1), else_=0)))
        kunci.append(f"p_{k}")
    nilai = query.with_entities(*kolom).one()
    hasil = {kk: int(v or 0) for kk, v in zip(kunci, nilai)}
    return {
        "work": {
            "total": hasil["w_ALL"],
            "antre": hasil["w_ANTRE"],
            "proses": hasil["w_PROSES"],
            "selesai": hasil["w_SELESAI"],
            "batal": hasil["w_BATAL"],
        },
        "payment": {
            "total": hasil["total"],
            "LUNAS": hasil["p_LUNAS"],
            "BELUM_LUNAS": hasil["p_BELUM_LUNAS"],
            "BELUM_BAYAR": hasil["p_BELUM_BAYAR"],
            "BATAL": hasil["p_BATAL"],
            "INTERNAL": hasil["p_INTERNAL"],
        },
    }


def _terapkan_filter_antrian(query, status_pengerjaan: Optional[str], pembayaran: Optional[str]):
    if status_pengerjaan:
        cond = _kondisi_pengerjaan_antrian().get(status_pengerjaan.upper())
        if cond is not None:
            query = query.filter(cond)
    if pembayaran and pembayaran.upper() != "ALL":
        cond = _kondisi_pembayaran_antrian().get(pembayaran.upper())
        if cond is not None:
            query = query.filter(cond)
    return query


def _ambil_created_lama(lama: list, spare_part_id: int, qty: Decimal, harga_jual: Decimal):
    """Ambil tanggal input item lama yang identik (part, qty, harga jual); tiap baris dipakai sekali."""
    for i, (sp_id, q, hj, tgl) in enumerate(lama):
        if sp_id == spare_part_id and q == qty and hj == harga_jual:
            lama.pop(i)
            return tgl
    return None


def _ambil_created_jasa_lama(lama: list, nama: str, harga: Decimal, qty: int):
    """Ambil tanggal input jasa lama yang identik (nama, harga, qty); tiap baris dipakai sekali."""
    for i, (n, h, q, tgl) in enumerate(lama):
        if n == nama and h == harga and q == qty:
            lama.pop(i)
            return tgl
    return None


class TransaksiBengkelService:
    """Service for workshop sales transactions."""

    INTERNAL_KATEGORI = ("jasa_angkut", "jual_beli_mobil")

    def __init__(self, db: Session):
        self.db = db

    def _release_revaluation(
        self,
        spare_part_id: int,
        qty: Decimal,
        tanggal: date,
        transaksi_id: int,
    ) -> None:
        """Realize revaluation reserve for sold stock (FIFO over revaluation events).

        amount released = unreleased amount * qty / remaining qty, capped at qty.
        """
        remaining = qty
        # Koreksi qty dikecualikan dari `reval_reserve` di neraca (lihat base.py), jadi
        # tidak ada reserve yang perlu direalisasi. Kalau ikut dirilis di sini, amount-nya
        # mengurangi `total_released`, reserve jadi over-subtracted, dan persediaan
        # sparepart kurang sebesar porsi qty-correction dari transaksi ini.
        revaluations = (
            self.db.query(SparePartRevaluation)
            .filter(
                SparePartRevaluation.spare_part_id == spare_part_id,
                SparePartRevaluation.is_qty_correction == False,  # noqa: E712
            )
            .order_by(SparePartRevaluation.tanggal.asc(), SparePartRevaluation.id.asc())
            .all()
        )
        for rev in revaluations:
            if remaining <= 0:
                break
            released_qty = sum(
                (r.qty for r in rev.releases), Decimal("0")
            )
            unreleased_qty = rev.qty_at_reval - released_qty
            if unreleased_qty <= 0:
                continue
            take = min(remaining, unreleased_qty)
            # Proportional release of the reserve amount on the sold portion
            release_amount = (rev.amount / rev.qty_at_reval) * take
            self.db.add(SparePartRevaluationRelease(
                revaluation_id=rev.id,
                transaksi_id=transaksi_id,
                tanggal=tanggal,
                qty=take,
                amount=release_amount,
            ))
            remaining -= take

    @classmethod
    def _is_internal_kategori(cls, kategori: Optional[str]) -> bool:
        return (kategori or "umum") in cls.INTERNAL_KATEGORI

    @classmethod
    def _resolve_status_bayar(
        cls,
        kategori: Optional[str],
        grand_total: Decimal,
        jumlah_bayar: Decimal,
        subtotal: Optional[Decimal] = None,
    ) -> tuple[PaymentStatus, Decimal]:
        """Resolve customer-facing payment status. Internal unit transfers skip tunai flow.

        Open queue tickets (no billable lines, grand_total=0 and subtotal=0) are NOT LUNAS —
        they stay BELUM_LUNAS / CICILAN (DP only) so antrian remains ANTRE until real bill/pay.
        """
        if cls._is_internal_kategori(kategori):
            return PaymentStatus.INTERNAL, Decimal("0")

        kembalian = Decimal("0")
        gt = grand_total if grand_total is not None else Decimal("0")
        paid = jumlah_bayar if jumlah_bayar is not None else Decimal("0")
        # When subtotal omitted, fall back to grand_total (legacy callers).
        st = subtotal if subtotal is not None else gt

        if gt <= 0:
            # Empty work order / belum ada tagihan (antrian bare)
            if (st or Decimal("0")) <= 0:
                if paid > 0:
                    # DP without invoice yet → uang muka, not settled sale
                    return PaymentStatus.CICILAN, Decimal("0")
                return PaymentStatus.BELUM_LUNAS, Decimal("0")
            # Had line items but net zero (e.g. 100% discount) → nothing owed
            return PaymentStatus.LUNAS, paid if paid > 0 else Decimal("0")

        if paid >= gt:
            kembalian = paid - gt
            return PaymentStatus.LUNAS, kembalian
        if paid > 0:
            return PaymentStatus.CICILAN, kembalian
        return PaymentStatus.BELUM_LUNAS, kembalian

    @classmethod
    def _resolve_work_status_for_payment(
        cls,
        kategori: Optional[str],
        status_bayar: PaymentStatus,
        current_status: Optional[WorkshopStatus],
        requested_status: Optional[WorkshopStatus] = None,
        grand_total: Optional[Decimal] = None,
    ) -> WorkshopStatus:
        """Work status rules for external (umum) sales.

        - Never override BATAL.
        - LUNAS + grand_total > 0 → SELESAI (real settled invoice only).
        - Open tickets (Rp0 bill) must NOT auto-SELESAI even if status_bayar was wrongly LUNAS.
        - Internal JA/JBM: do not auto-complete on payment (no tunai lunas path).
        """
        base = requested_status or current_status or WorkshopStatus.ANTRE
        if base == WorkshopStatus.BATAL:
            return WorkshopStatus.BATAL
        has_bill = grand_total is None or grand_total > 0
        if (
            status_bayar == PaymentStatus.LUNAS
            and has_bill
            and not cls._is_internal_kategori(kategori)
        ):
            return WorkshopStatus.SELESAI
        return base

    def _emit_change(self, transaksi: TransaksiPenjualanBengkel, action: str) -> None:
        scopes = {"bengkel"}
        if transaksi.kategori == "jasa_angkut":
            scopes.add("jasa_angkut")
        elif transaksi.kategori == "jual_beli_mobil":
            scopes.add("mobil")

        for scope in scopes:
            publish_realtime_event(
                event=f"{scope}.transaction.{action}",
                scope=scope,
                entity="transaksi_bengkel",
                action=action,
                entity_id=transaksi.id,
                data={
                    "nomor_transaksi": transaksi.nomor_transaksi,
                    "kategori": transaksi.kategori,
                },
            )

    def _generate_nomor_transaksi(self) -> str:
        """Generate unique transaction number."""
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

    def _generate_nomor_hutang(self) -> str:
        """Generate unique payable number."""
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

    def _sync_piutang_pembayaran(
        self,
        piutang: PiutangUsaha,
        metode: Optional[PaymentMethod] = None,
        *,
        user_id: Optional[int] = None,
        note: str = "",
    ) -> Decimal:
        """Jaga invarian: Σ PembayaranPiutang == piutang.total_dibayar.

        Laporan (base.py `piutang_usaha`, dipakai modal_service) menghitung saldo
        piutang sebagai Σ nominal_piutang − Σ PembayaranPiutang, sedangkan Neraca
        memakai `sisa_piutang`. Kalau `total_dibayar` naik tanpa baris pembayaran,
        piutang jadi overstated di laporan → selisih Modal Aktual vs Teoritis.

        Sumber gap yang sudah kejadian: DP saat `grand_total` masih 0 (create,
        cabang `grand_total == 0`) menulis kas MASUK tanpa baris piutang. Saat
        tagihan akhirnya jadi dan piutang dibuat, `total_dibayar` diisi DP itu —
        tapi tak ada baris PembayaranPiutang-nya.

        Dipanggil SETELAH total_dibayar disetel. Idempoten: baris yang sudah
        cocok tidak menghasilkan apa pun.
        """
        # Kembalian bukan pembayaran piutang — batasi di tagihan.
        target = min(
            Decimal(str(piutang.total_dibayar or 0)),
            Decimal(str(piutang.nominal_piutang or 0)),
        )
        tercatat = Decimal(str(self.db.query(func.sum(PembayaranPiutang.nominal)).filter(
            PembayaranPiutang.piutang_id == piutang.id
        ).scalar() or 0))
        selisih = target - tercatat
        if selisih <= 0:
            return Decimal("0")
        self.db.add(PembayaranPiutang(
            piutang_id=piutang.id,
            tanggal=piutang.tanggal,
            nominal=selisih,
            metode_bayar=metode or PaymentMethod.TUNAI,
            catatan=note or f"Selisih pembayaran piutang {piutang.nomor_referensi}",
            created_by=user_id,
        ))
        return selisih

    def settle_internal_debts_for_transaksi(
        self,
        nomor_transaksi: str,
        *,
        user_id: Optional[int] = None,
        note: str = "",
    ) -> None:
        """Mark internal piutang/hutang as settled without touching unit cash wallets."""
        suffix = f" | {note}" if note else ""

        piutang_rows = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == nomor_transaksi,
                PiutangUsaha.is_internal == True,
                PiutangUsaha.status != PiutangStatus.BATAL,
            )
            .all()
        )
        for piutang in piutang_rows:
            piutang.status = PiutangStatus.LUNAS
            piutang.total_dibayar = piutang.nominal_piutang
            piutang.sisa_piutang = Decimal("0")
            if not piutang.tanggal_lunas:
                piutang.tanggal_lunas = get_jakarta_date()
            if suffix and suffix not in (piutang.catatan or ""):
                piutang.catatan = (piutang.catatan or "") + suffix

        hutang_rows = (
            self.db.query(HutangUsaha)
            .filter(
                HutangUsaha.nomor_referensi == nomor_transaksi,
                HutangUsaha.is_internal == True,
                HutangUsaha.status != HutangStatus.BATAL,
            )
            .all()
        )
        for hutang in hutang_rows:
            hutang.status = HutangStatus.LUNAS
            hutang.total_dibayar = hutang.nominal_hutang
            hutang.sisa_hutang = Decimal("0")
            if suffix and suffix not in (hutang.catatan or ""):
                hutang.catatan = (hutang.catatan or "") + suffix

    def _sync_internal_debts_nominal(self, nomor_transaksi: str, grand_total: Decimal) -> None:
        """Samakan piutang/hutang internal dengan grand_total setelah edit.

        Dulu edit transaksi internal (JB Mobil / Jasa Angkut) hanya mengubah
        grand_total; piutang & hutang internal tertinggal di nominal lama,
        sehingga menu Hutang/Piutang dan pelunasan antar-unit salah.
        Baris yang sudah LUNAS (di-settle saat mobil terjual / muatan lunas)
        tetap lunas pada nominal baru.
        """
        def _apply(row, nominal_attr, sisa_attr, lunas_status, sebagian_status, belum_status):
            setattr(row, nominal_attr, grand_total)
            if row.status == lunas_status:
                row.total_dibayar = grand_total
                setattr(row, sisa_attr, Decimal("0"))
                return
            sisa = max(Decimal("0"), grand_total - (row.total_dibayar or Decimal("0")))
            setattr(row, sisa_attr, sisa)
            if sisa <= 0:
                row.status = lunas_status
            elif (row.total_dibayar or 0) > 0:
                row.status = sebagian_status
            else:
                row.status = belum_status

        for p in self.db.query(PiutangUsaha).filter(
            PiutangUsaha.nomor_referensi == nomor_transaksi,
            PiutangUsaha.is_internal == True,
            PiutangUsaha.status != PiutangStatus.BATAL,
        ).all():
            _apply(p, "nominal_piutang", "sisa_piutang",
                   PiutangStatus.LUNAS, PiutangStatus.SEBAGIAN, PiutangStatus.BELUM_LUNAS)
        for h in self.db.query(HutangUsaha).filter(
            HutangUsaha.nomor_referensi == nomor_transaksi,
            HutangUsaha.is_internal == True,
            HutangUsaha.status != HutangStatus.BATAL,
        ).all():
            _apply(h, "nominal_hutang", "sisa_hutang",
                   HutangStatus.LUNAS, HutangStatus.SEBAGIAN, HutangStatus.BELUM_LUNAS)

    def _sync_tanggal_terkait(self, nomor_transaksi: str, lama: date, baru: date) -> None:
        """Pindahkan tanggal baris keuangan yang lahir BERSAMA transaksi.

        Dulu edit tanggal hanya mengubah transaksi: pendapatan/HPP pindah ke
        tanggal baru, tapi kas pembayaran tetap di tanggal lama → laporan di
        antara kedua tanggal selisih sebesar pembayaran (Penyesuaian Backdate).
        Yang dipindah hanya baris bertanggal `lama` (dibayar saat transaksi);
        cicilan/pelunasan belakangan tetap di tanggal aslinya.
        """
        piutangs = self.db.query(PiutangUsaha).filter(
            PiutangUsaha.nomor_referensi == nomor_transaksi,
        ).all()
        nomor_piutang = [p.nomor_piutang for p in piutangs if p.nomor_piutang]
        for p in piutangs:
            if p.tanggal == lama:
                p.tanggal = baru
        pembayaran_ids = []
        if piutangs:
            for pb in self.db.query(PembayaranPiutang).filter(
                PembayaranPiutang.piutang_id.in_([p.id for p in piutangs]),
                PembayaranPiutang.tanggal == lama,
            ).all():
                pb.tanggal = baru
                pembayaran_ids.append(pb.id)
        for h in self.db.query(HutangUsaha).filter(
            HutangUsaha.nomor_referensi == nomor_transaksi,
            HutangUsaha.is_internal == True,
            HutangUsaha.tanggal == lama,
        ).all():
            h.tanggal = baru

        kas_filters = [KasBank.nomor_referensi == nomor_transaksi]
        if nomor_piutang:
            kas_filters.append(KasBank.nomor_referensi.in_(nomor_piutang))
        if pembayaran_ids and nomor_piutang:
            kas_filters.append(
                KasBank.referensi_id.in_(pembayaran_ids)
                & KasBank.sumber.in_([KasBankSource.BENGKEL, KasBankSource.PIUTANG])
                & KasBank.nomor_referensi.in_(nomor_piutang)
            )
        self.db.query(KasBank).filter(
            or_(*kas_filters),
            KasBank.tanggal == lama,
            ~KasBank.keterangan.like("[VOID]%"),
        ).update({"tanggal": baru}, synchronize_session=False)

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

    def _validate_spare_parts(
        self, detail_items: List[Any]
    ) -> Dict[int, SparePart]:
        """Validate spare parts and check stock availability."""
        if not detail_items:
            return {}

        spare_part_ids = [item.spare_part_id for item in detail_items]

        spare_parts = (
            self.db.query(SparePart)
            .filter(
                SparePart.id.in_(spare_part_ids),
                SparePart.deleted_at.is_(None),
            )
            .with_for_update()
            .all()
        )

        found_ids = {sp.id for sp in spare_parts}
        missing_ids = set(spare_part_ids) - found_ids

        if missing_ids:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Spare part dengan ID {missing_ids} tidak ditemukan",
            )

        # Check stock availability
        sp_map = {sp.id: sp for sp in spare_parts}
        for item in detail_items:
            sp = sp_map[item.spare_part_id]
            if sp.stok < item.qty:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Stok {sp.nama} tidak mencukupi. Tersedia: {sp.stok}, Diminta: {item.qty}",
                )

        return sp_map

    # ------------------------------------------------------------------
    # Posting bulanan: edit nota pada periode yang sudah diposting
    # ------------------------------------------------------------------
    @staticmethod
    def _q2(value: Any) -> Decimal:
        return Decimal(str(value if value is not None else 0)).quantize(Decimal("0.01"))

    def _tolak_periode_diposting(self, transaksi: TransaksiPenjualanBengkel, alasan: str) -> None:
        tgl = transaksi.tanggal
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Nota {transaksi.nomor_transaksi} bertanggal {tgl.isoformat()} berada di periode "
                f"{label_periode(tgl.year, tgl.month)} yang sudah diposting. {alasan} "
                "Hanya penambahan item yang diperbolehkan (dibuat sebagai nota tambahan di periode terbuka); "
                "buka kembali periode (admin) bila perlu mengubah nota ini."
            ),
        )

    def _edit_pada_periode_diposting(
        self,
        transaksi: TransaksiPenjualanBengkel,
        data: Any,
        user_id: Optional[int],
    ) -> Optional[TransaksiPenjualanBengkel]:
        """Edit nota yang periodenya sudah diposting.

        Payload dibandingkan dengan nota asal (A) dan nota tambahan turunannya (C):
        - Item asal tidak boleh berkurang, dihapus, atau berubah harga -> 409.
        - Penambahan bersih = payload - A - C. Item yang sudah dipindah ke nota
          tambahan (C) tidak dibuat ulang, jadi percobaan Update ulang tidak
          menggandakan nota tambahan.
        - Penambahan bersih > 0 -> nota tambahan baru di periode terbuka.
        - Nota asal TIDAK ditulis ulang. Hanya status pengerjaan dan catatan yang
          diterapkan langsung.
        Kembali None hanya bila tidak ada apa pun yang perlu dibuat (dipakai caller
        untuk tahu bahwa nota asal sudah dikembalikan apa adanya).
        """
        if data.tanggal and data.tanggal != transaksi.tanggal:
            self._tolak_periode_diposting(transaksi, "Tanggal nota tidak bisa diubah.")
        if (data.kategori or "umum") != (transaksi.kategori or "umum") \
                or (data.mobil_id or None) != (transaksi.mobil_id or None) \
                or (data.muatan_id or None) != (transaksi.muatan_id or None) \
                or (data.armada_id or None) != (transaksi.armada_id or None):
            self._tolak_periode_diposting(transaksi, "Kategori/unit nota tidak bisa diubah.")
        if self._q2(data.diskon) != self._q2(transaksi.diskon):
            self._tolak_periode_diposting(transaksi, "Diskon tidak bisa diubah.")

        anak = self.db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.induk_nomor == transaksi.nomor_transaksi
        ).all()

        ids = [i.spare_part_id for i in data.detail_parts]
        master = {
            sp.id: sp for sp in self.db.query(SparePart).filter(SparePart.id.in_(ids)).all()
        } if ids else {}

        # A: item asal
        a_part: Dict[tuple, Decimal] = {}
        for d in transaksi.detail_parts:
            k = (d.spare_part_id, self._q2(d.harga_jual))
            a_part[k] = a_part.get(k, Decimal("0")) + self._q2(d.qty)
        a_jasa: Dict[tuple, int] = {}
        for d in transaksi.detail_services:
            k = ((d.nama_jasa or "").strip().lower(), (d.deskripsi or "").strip(), self._q2(d.harga))
            a_jasa[k] = a_jasa.get(k, 0) + int(d.qty)

        # C: item yang sudah dipindah ke nota tambahan
        c_part: Dict[tuple, Decimal] = {}
        c_jasa: Dict[tuple, int] = {}
        for ch in anak:
            for d in ch.detail_parts:
                k = (d.spare_part_id, self._q2(d.harga_jual))
                c_part[k] = c_part.get(k, Decimal("0")) + self._q2(d.qty)
            for d in ch.detail_services:
                k = ((d.nama_jasa or "").strip().lower(), (d.deskripsi or "").strip(), self._q2(d.harga))
                c_jasa[k] = c_jasa.get(k, 0) + int(d.qty)

        # P: payload
        p_part: Dict[tuple, Decimal] = {}
        for i in data.detail_parts:
            sp = master.get(i.spare_part_id)
            hj = i.harga_jual if i.harga_jual else (sp.harga_jual if sp else 0)
            k = (i.spare_part_id, self._q2(hj))
            p_part[k] = p_part.get(k, Decimal("0")) + self._q2(i.qty)
        p_jasa: Dict[tuple, int] = {}
        asli_jasa: Dict[tuple, Any] = {}
        for i in data.detail_services:
            k = ((i.nama_jasa or "").strip().lower(), (i.deskripsi or "").strip(), self._q2(i.harga))
            p_jasa[k] = p_jasa.get(k, 0) + int(i.qty)
            asli_jasa[k] = i

        # Asal tidak boleh berkurang
        for k, q in a_part.items():
            if p_part.get(k, Decimal("0")) < q:
                self._tolak_periode_diposting(transaksi, "Item part lama tidak bisa dikurangi, dihapus, atau diubah harganya.")
        for k, q in a_jasa.items():
            if p_jasa.get(k, 0) < q:
                self._tolak_periode_diposting(transaksi, "Item jasa lama tidak bisa dikurangi, dihapus, atau diubah harganya.")

        # Penambahan bersih: payload - asal - yang sudah dipindah
        tambah_part = []
        for k, q in p_part.items():
            net = q - a_part.get(k, Decimal("0")) - c_part.get(k, Decimal("0"))
            if net > 0:
                tambah_part.append(DetailPartCreate(spare_part_id=k[0], qty=net, harga_jual=k[1]))
        tambah_jasa = []
        for k, q in p_jasa.items():
            net = q - a_jasa.get(k, 0) - c_jasa.get(k, 0)
            if net > 0:
                asli = asli_jasa[k]
                tambah_jasa.append(DetailServiceCreate(
                    nama_jasa=asli.nama_jasa, deskripsi=asli.deskripsi, harga=asli.harga, qty=net,
                ))

        tambahan = None
        if tambah_part or tambah_jasa:
            hari_ini = get_jakarta_date()
            PeriodePostingService(self.db).pastikan_terbuka(hari_ini, "Nota tambahan tidak bisa dibuat")
            status_kerja = transaksi.status_pengerjaan
            if status_kerja in (WorkshopStatus.SELESAI, WorkshopStatus.BATAL):
                status_kerja = WorkshopStatus.PROSES
            tambahan = self.create(
                TransaksiBengkelCreate(
                    customer_id=transaksi.customer_id,
                    nama_customer=transaksi.nama_customer,
                    nomor_plat=transaksi.nomor_plat,
                    jenis_kendaraan=transaksi.jenis_kendaraan,
                    kategori=transaksi.kategori or "umum",
                    muatan_id=transaksi.muatan_id,
                    armada_id=transaksi.armada_id,
                    mobil_id=transaksi.mobil_id,
                    detail_parts=tambah_part,
                    detail_services=tambah_jasa,
                    diskon=Decimal("0"),
                    tampilkan_diskon_struk=bool(getattr(transaksi, "tampilkan_diskon_struk", True)),
                    metode_bayar=PaymentMethod.TUNAI,
                    jumlah_bayar=Decimal("0"),
                    payments=[],
                    status_pengerjaan=status_kerja,
                    catatan=f"Tambahan dari nota {transaksi.nomor_transaksi}",
                ),
                user_id=user_id,
            )
            tambahan.induk_nomor = transaksi.nomor_transaksi
            self.db.commit()

        # Status pengerjaan dan catatan nota asal diterapkan langsung (tanpa menulis ulang item).
        if data.status_pengerjaan and data.status_pengerjaan != transaksi.status_pengerjaan:
            transaksi.status_pengerjaan = data.status_pengerjaan
        if data.catatan is not None and data.catatan != transaksi.catatan:
            transaksi.catatan = data.catatan
        self.db.commit()
        self.db.refresh(transaksi)
        if tambahan is None:
            return None
        return tambahan

    def create(
        self,
        data: TransaksiBengkelCreate,
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanBengkel:
        """Create a new workshop sales transaction."""
        transaksi_tanggal = get_jakarta_date()
        PeriodePostingService(self.db).pastikan_terbuka(transaksi_tanggal, "Nota baru tidak bisa dibuat")

        # Validate customer if provided
        customer = None
        if data.customer_id:
            customer = self._validate_customer(data.customer_id)

        # Validate spare parts
        spare_parts_map = self._validate_spare_parts(data.detail_parts)

        # Generate transaction number
        nomor_transaksi = self._generate_nomor_transaksi()

        # Calculate parts total and HPP
        total_parts = Decimal("0")
        hpp_parts = Decimal("0")
        detail_parts_records = []

        for item in data.detail_parts:
            sp = spare_parts_map[item.spare_part_id]
            harga_jual = item.harga_jual if item.harga_jual else sp.harga_jual
            subtotal = harga_jual * item.qty
            total_parts += subtotal
            hpp_parts += sp.harga_beli * item.qty

            detail_parts_records.append(
                DetailTransaksiSpareParts(
                    spare_part_id=item.spare_part_id,
                    qty=item.qty,
                    harga_beli=sp.harga_beli,
                    harga_jual=harga_jual,
                    subtotal=subtotal,
                )
            )

        # Calculate services total
        total_jasa = Decimal("0")
        detail_services_records = []

        for item in data.detail_services:
            subtotal = item.harga * item.qty
            total_jasa += subtotal

            detail_services_records.append(
                DetailTransaksiServices(
                    nama_jasa=item.nama_jasa,
                    deskripsi=item.deskripsi,
                    harga=item.harga,
                    qty=item.qty,
                    subtotal=subtotal,
                )
            )

        # Calculate totals
        subtotal = total_parts + total_jasa
        grand_total = subtotal - data.diskon
        laba_kotor = grand_total - hpp_parts

        requested_work_status = getattr(data, "status_pengerjaan", None) or WorkshopStatus.ANTRE
        has_upfront_payment = bool(
            (data.payments and any(p.jumlah > 0 for p in data.payments)) or
            (data.jumlah_bayar and data.jumlah_bayar > 0)
        )
        should_finalize_finance = (
            grand_total > 0
            or has_upfront_payment
            or requested_work_status == WorkshopStatus.SELESAI
        )

        # Calculate summary of payments
        total_pembayaran = Decimal("0")
        metode_utama = data.metode_bayar
        
        # For jasa_angkut / jual_beli_mobil: payment method is INTERNAL
        # Cost is deducted from Laba TPM (jasa_angkut) or added to HPP (mobil)
        kategori = getattr(data, "kategori", "umum") or "umum"
        is_internal_jasa_angkut = kategori == "jasa_angkut"
        is_internal_mobil = kategori == "jual_beli_mobil"
        is_internal = is_internal_jasa_angkut or is_internal_mobil

        if is_internal:
            # Internal JA/JBM: hutang/piutang antar unit — tidak ada alur tunai pelanggan.
            total_pembayaran = Decimal("0")
            metode_utama = PaymentMethod.INTERNAL
        elif data.payments:
            total_pembayaran = sum(p.jumlah for p in data.payments)
            # If multiple methods used, set main method as SPLIT
            metodes = list(set(p.metode for p in data.payments if p.jumlah > 0))
            if len(metodes) > 1:
                metode_utama = PaymentMethod.SPLIT
            elif len(metodes) == 1:
                metode_utama = metodes[0]
        else:
            total_pembayaran = data.jumlah_bayar
            metode_utama = data.metode_bayar

        status_bayar, kembalian = self._resolve_status_bayar(
            kategori,
            grand_total,
            total_pembayaran,
            subtotal=subtotal,
        )
        requested_work_status = self._resolve_work_status_for_payment(
            kategori,
            status_bayar,
            WorkshopStatus.ANTRE,
            requested_work_status,
            grand_total=grand_total,
        )

        # Customer name from customer record or input
        nama_customer = data.nama_customer
        if customer and not nama_customer:
            nama_customer = customer.nama

        # Create transaction record
        transaksi = TransaksiPenjualanBengkel(
            nomor_transaksi=nomor_transaksi,
            public_receipt_token=secrets.token_urlsafe(32),
            tanggal=transaksi_tanggal,
            customer_id=data.customer_id,
            nama_customer=nama_customer,
            nomor_plat=data.nomor_plat,
            jenis_kendaraan=data.jenis_kendaraan,
            kategori=getattr(data, 'kategori', 'umum') or 'umum',
            muatan_id=getattr(data, 'muatan_id', None),
            armada_id=getattr(data, 'armada_id', None),
            mobil_id=getattr(data, 'mobil_id', None),
            total_parts=total_parts,
            total_jasa=total_jasa,
            subtotal=subtotal,
            diskon=data.diskon,
            grand_total=grand_total,
            tampilkan_diskon_struk=(
                True if getattr(data, "tampilkan_diskon_struk", None) is None
                else bool(data.tampilkan_diskon_struk)
            ),
            hpp_parts=hpp_parts,
            laba_kotor=laba_kotor,
            status_bayar=status_bayar,
            status_pengerjaan=requested_work_status,
            metode_bayar=metode_utama,
            jumlah_bayar=total_pembayaran,
            kembalian=kembalian,
            catatan=data.catatan,
            created_by=user_id,
            detail_parts=detail_parts_records,
            detail_services=detail_services_records,
        )

        self.db.add(transaksi)
        self.db.flush()

        # Reduce spare part stock
        for item in data.detail_parts:
            sp = spare_parts_map[item.spare_part_id]
            if not is_always_ready_stock(sp.stok):
                self._release_revaluation(
                    sp.id, item.qty, transaksi_tanggal, transaksi.id
                )
                sp.stok -= item.qty

        # Create piutang if not fully paid (external) or internal unit transfer
        if should_finalize_finance and grand_total > 0 and (
            is_internal or status_bayar not in (PaymentStatus.LUNAS,)
        ):
            debtor_name = nama_customer or (customer.nama if customer else "Guest")
            if is_internal_mobil:
                debtor_name = f"JB MOBIL - {data.nomor_plat}"
            elif is_internal_jasa_angkut:
                debtor_name = nama_customer or f"Armada {data.nomor_plat}"

            if is_internal_jasa_angkut:
                piutang_sumber = PiutangSource.JASA_ANGKUT
                piutang_catatan = f"Piutang Internal Jasa Angkut dari transaksi bengkel {nomor_transaksi}"
            elif is_internal_mobil:
                piutang_sumber = PiutangSource.JUAL_BELI_MOBIL
                piutang_catatan = f"Piutang Internal JB Mobil dari transaksi bengkel {nomor_transaksi}"
            else:
                piutang_sumber = PiutangSource.BENGKEL
                piutang_catatan = f"Piutang dari transaksi bengkel {nomor_transaksi}"
            debtor_name = nama_piutang_transaksi(debtor_name, piutang_sumber)

            out_amount = grand_total
            piutang = PiutangUsaha(
                nomor_piutang=self._generate_nomor_piutang(),
                tanggal=transaksi_tanggal,
                customer_id=customer.id if customer else None,
                nama_debitur=debtor_name,
                telepon_debitur=customer.telepon if customer else None,
                alamat_debitur=customer.alamat if customer else None,
                nominal_piutang=out_amount,
                sumber=piutang_sumber,
                unit=KasBankSource.BENGKEL,
                is_internal=is_internal_mobil or is_internal_jasa_angkut,
                # Piutang diikat ke transaksi asal sejak dibuat, supaya pelunasan dari
                # menu Piutang ikut memperbarui status transaksi bengkel.
                referensi_id=transaksi.id,
                nomor_referensi=nomor_transaksi,
                total_dibayar=Decimal("0"),
                sisa_piutang=out_amount,
                status=PiutangStatus.BELUM_LUNAS,
                catatan=piutang_catatan,
                created_by=user_id,
            )
            self.db.add(piutang)


        self.db.commit()
        self.db.refresh(transaksi)

        # Update Piutang's referensi_id, create internal hutang, or process DP
        if should_finalize_finance and (is_internal_mobil or is_internal_jasa_angkut or total_pembayaran > 0):
            piutang_sumber = (
                PiutangSource.JUAL_BELI_MOBIL if is_internal_mobil
                else PiutangSource.JASA_ANGKUT if is_internal_jasa_angkut
                else PiutangSource.BENGKEL
            )
            piutang_record = self.db.query(PiutangUsaha).filter(
                PiutangUsaha.nomor_referensi == nomor_transaksi,
                PiutangUsaha.sumber == piutang_sumber
            ).first()
            if piutang_record:
                piutang_record.referensi_id = transaksi.id

                if is_internal_mobil:
                    new_hutang = HutangUsaha(
                        nomor_hutang=self._generate_nomor_hutang(),
                        tanggal=transaksi_tanggal,
                        nama_kreditur=beri_tag_asal("BENGKEL TPM", TAG_JB_MOBIL),
                        nominal_hutang=grand_total,
                        sisa_hutang=grand_total,
                        total_dibayar=Decimal("0"),
                        status=HutangStatus.BELUM_LUNAS,
                        sumber=HutangSource.JUAL_BELI_MOBIL,
                        unit=KasBankSource.JUAL_BELI_MOBIL,
                        is_internal=True,
                        referensi_id=transaksi.id,
                        nomor_referensi=nomor_transaksi,
                        catatan=f"Hutang Internal Repair Mobil {data.nomor_plat} dari bengkel {nomor_transaksi}",
                        created_by=user_id
                    )
                    self.db.add(new_hutang)
                elif is_internal_jasa_angkut:
                    existing_hutang = self.db.query(HutangUsaha).filter(
                        HutangUsaha.nomor_referensi == nomor_transaksi,
                        HutangUsaha.is_internal == True,
                    ).first()
                    if not existing_hutang:
                        new_hutang = HutangUsaha(
                            nomor_hutang=self._generate_nomor_hutang(),
                            tanggal=transaksi_tanggal,
                            nama_kreditur=beri_tag_asal("BENGKEL TPM", TAG_JASA_ANGKUT),
                            nominal_hutang=grand_total,
                            sisa_hutang=grand_total,
                            total_dibayar=Decimal("0"),
                            status=HutangStatus.BELUM_LUNAS,
                            sumber=HutangSource.LAINNYA,
                            unit=KasBankSource.JASA_ANGKUT,
                            is_internal=True,
                            referensi_id=transaksi.id,
                            nomor_referensi=nomor_transaksi,
                            catatan=f"Hutang Internal Repair Armada {data.nomor_plat} dari bengkel {nomor_transaksi}",
                            created_by=user_id,
                        )
                        self.db.add(new_hutang)
                elif total_pembayaran > 0:
                    # External customer: process DP payment against piutang
                    from app.services.piutang_service import PiutangService
                    from app.schemas.keuangan import PembayaranPiutangSplit
                    
                    p_service = PiutangService(self.db)
                    payment_items = []
                    if data.payments:
                        for p in data.payments:
                            if p.jumlah > 0:
                                payment_items.append({
                                    "metode": p.metode,
                                    "nominal": p.jumlah,
                                    "catatan": "DP Pembelian Bengkel"
                                })
                    else:
                        payment_items.append({
                            "metode": data.metode_bayar,
                            "nominal": data.jumlah_bayar,
                            "catatan": "DP Pembelian Bengkel"
                        })
                        
                    if payment_items:
                        p_service.process_payment_split(
                            PembayaranPiutangSplit(
                                piutang_id=piutang_record.id,
                                tanggal=transaksi_tanggal,
                                payments=payment_items,
                                catatan=f"DP Transaksi {nomor_transaksi}"
                            ),
                            user_id=user_id
                        )
                self.db.commit()


        # Link to Mobil if category is jual_beli_mobil (Add to HPP)
        if transaksi.kategori == 'jual_beli_mobil' and transaksi.mobil_id:
            # Add parts to car history
            for detail in transaksi.detail_parts:
                sp = spare_parts_map.get(detail.spare_part_id)
                self.db.add(MobilPartService(
                    mobil_id=transaksi.mobil_id,
                    tanggal=transaksi.tanggal,
                    tipe='part',
                    deskripsi=f"Sparepart: {sp.nama if sp else 'Part'}",
                    qty=detail.qty,
                    harga_satuan=detail.harga_jual,
                    total=detail.subtotal,
                    catatan=f"Trans Bengkel: {transaksi.nomor_transaksi}"
                ))
            
            # Add services to car history
            for detail in transaksi.detail_services:
                self.db.add(MobilPartService(
                    mobil_id=transaksi.mobil_id,
                    tanggal=transaksi.tanggal,
                    tipe='service',
                    deskripsi=f"Service: {detail.nama_jasa}",
                    qty=detail.qty,
                    harga_satuan=detail.harga,
                    total=detail.subtotal,
                    catatan=f"Trans Bengkel: {transaksi.nomor_transaksi}"
                ))

        # Link to Jasa Angkut if category is jasa_angkut
        if transaksi.kategori == 'jasa_angkut' and transaksi.muatan_id:
            from app.models.jasa_angkut import MuatanJasaAngkut
            muatan = self.db.query(MuatanJasaAngkut).filter(MuatanJasaAngkut.id == transaksi.muatan_id).first()
            
            # Add parts to trip costs
            for detail in transaksi.detail_parts:
                sp = spare_parts_map.get(detail.spare_part_id)
                self.db.add(JasaAngkutPartService(
                    muatan_id=transaksi.muatan_id,
                    tanggal=transaksi.tanggal,
                    tipe='part',
                    deskripsi=f"Sparepart: {sp.nama if sp else 'Part'}",
                    qty=detail.qty,
                    harga_satuan=detail.harga_jual,
                    total=detail.subtotal,
                    catatan=f"Trans Bengkel: {transaksi.nomor_transaksi}"
                ))
            
            # Add services to trip costs
            for detail in transaksi.detail_services:
                self.db.add(JasaAngkutPartService(
                    muatan_id=transaksi.muatan_id,
                    tanggal=transaksi.tanggal,
                    tipe='service',
                    deskripsi=f"Service: {detail.nama_jasa}",
                    qty=detail.qty,
                    harga_satuan=detail.harga,
                    total=detail.subtotal,
                    catatan=f"Trans Bengkel: {transaksi.nomor_transaksi}"
                ))
            
            if muatan and transaksi.muatan_id:
                self.db.flush() # Ensure PartService records are in session
                # Refresh to pick up newly added part_services
                self.db.refresh(muatan)
                muatan.calculate_profit()
                self.db.commit() # Persist recalculated profit

        # Record payment to kas/bank
        # 1. Handle Internal/Integrated Transactions
        source_pocket = KasBankSource.BENGKEL
        if getattr(data, 'kategori', 'umum') == 'jasa_angkut':
            source_pocket = KasBankSource.JASA_ANGKUT
        elif getattr(data, 'kategori', 'umum') == 'jual_beli_mobil':
            source_pocket = KasBankSource.JUAL_BELI_MOBIL

        # Helper to record MASUK and KELUAR for internal flows
        def record_bilateral_payment(amount, method, ref_id, ref_num):
            if amount <= 0:
                return
            # MASUK to Workshop
            create_kas_entry(
                db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.MASUK,
                nominal=amount, sumber=KasBankSource.BENGKEL, metode_bayar=method,
                referensi_id=ref_id, nomor_referensi=ref_num,
                keterangan=f"Pembayaran ({method.upper()}) bengkel {ref_num}",
                user_id=user_id,
            )
            # KELUAR from Unit (if internal/integrated)
            if source_pocket != KasBankSource.BENGKEL:
                create_kas_entry(
                    db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.KELUAR,
                    nominal=amount, sumber=source_pocket, metode_bayar=method,
                    referensi_id=ref_id, nomor_referensi=ref_num,
                    keterangan=f"Biaya Repair Internal via Bengkel: {ref_num}",
                    user_id=user_id,
                    allow_negative=True,
                )

        # Handle DP Prepayment (grand_total = 0, but customer paid DP)
        # Record kas entry for the DP amount
        if should_finalize_finance and not is_internal_mobil and not is_internal_jasa_angkut and total_pembayaran > 0 and grand_total == 0:
            if data.payments:
                for p in data.payments:
                    if p.jumlah > 0:
                        create_kas_entry(
                            db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.MASUK,
                            nominal=p.jumlah, sumber=KasBankSource.BENGKEL,
                            metode_bayar=p.metode,
                            referensi_id=transaksi.id, nomor_referensi=nomor_transaksi,
                            keterangan=f"DP Bengkel: {nomor_transaksi} ({p.metode})",
                            user_id=user_id,
                            kas_jenis=p.kas_jenis,
                        )
            else:
                create_kas_entry(
                    db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.MASUK,
                    nominal=total_pembayaran, sumber=KasBankSource.BENGKEL,
                    metode_bayar=metode_utama,
                    referensi_id=transaksi.id, nomor_referensi=nomor_transaksi,
                    keterangan=f"DP Bengkel: {nomor_transaksi}",
                    user_id=user_id,
                )

        # Internal JA: no bilateral kas — biaya tercatat via hutang/piutang internal saja.

        # 2. Handle Non-Internal (UMUM) LUNAS Transactions 
        # (Internal Mobil and non-internal partial payments are already handled via Piutang system)
        elif should_finalize_finance and not is_internal_mobil and status_bayar == PaymentStatus.LUNAS:
            if total_pembayaran > 0:
                # Record payments capped at grand_total (excess is 'kembalian')
                remaining_to_record = grand_total
                if data.payments:
                    for p in data.payments:
                        if remaining_to_record <= 0:
                            break
                        rec_amount = min(p.jumlah, remaining_to_record)
                        if rec_amount > 0:
                            create_kas_entry(
                                db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.MASUK,
                                nominal=rec_amount, sumber=KasBankSource.BENGKEL,
                                metode_bayar=p.metode,
                                referensi_id=transaksi.id, nomor_referensi=nomor_transaksi,
                                keterangan=f"Pembayaran Bengkel: {nomor_transaksi} ({p.metode})",
                                user_id=user_id,
                                kas_jenis=p.kas_jenis,
                            )
                            remaining_to_record -= rec_amount
                else:
                    # Single payment
                    create_kas_entry(
                        db=self.db, tanggal=transaksi_tanggal, tipe=KasBankType.MASUK,
                        nominal=grand_total, sumber=KasBankSource.BENGKEL,
                        metode_bayar=metode_utama,
                        referensi_id=transaksi.id, nomor_referensi=nomor_transaksi,
                        keterangan=f"Pembayaran Lunas Bengkel: {nomor_transaksi}",
                        user_id=user_id,
                    )

        self.db.commit()
        self._emit_change(transaksi, "created")
        return transaksi

    def update(
        self,
        transaksi_id: int,
        data: Any, # Use any since we handle mixed schemas
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanBengkel:
        """Update an existing workshop transaction."""
        transaksi = self.get_by_id(transaksi_id)
        transaksi.nota_tambahan_nomor = None  # atribut transien respons
        effective_tanggal = data.tanggal or transaksi.tanggal
        tanggal_lama = transaksi.tanggal
        original_jumlah_bayar = transaksi.jumlah_bayar

        # Posting bulanan: nota di periode terkunci hanya boleh bertambah (nota tambahan).
        periode = PeriodePostingService(self.db)
        if periode.is_posted(tanggal_lama):
            tambahan = self._edit_pada_periode_diposting(transaksi, data, user_id)
            transaksi = self.get_by_id(transaksi_id)
            if tambahan is not None:
                transaksi.nota_tambahan_nomor = tambahan.nomor_transaksi
            return transaksi
        elif effective_tanggal != tanggal_lama:
            periode.pastikan_terbuka(effective_tanggal, "Tanggal nota tidak bisa dipindah ke periode terkunci")

        # 1. Restore stock (lock rows to prevent concurrent race on stok)
        for detail in transaksi.detail_parts:
            sp = self.db.query(SparePart).filter(SparePart.id == detail.spare_part_id).with_for_update().first()
            if sp and not is_always_ready_stock(sp.stok):
                sp.stok += detail.qty

        # 1b. Remove old revaluation releases for this transaction
        self.db.query(SparePartRevaluationRelease).filter(
            SparePartRevaluationRelease.transaksi_id == transaksi_id
        ).delete(synchronize_session=False)

        # 1c. HPP historis: kunci harga beli LAMA per part sebelum detail dihapus.
        # Tanpa ini, update() menarik `sp.harga_beli` master saat ini, sehingga
        # nota lama yang di-save ulang menulis ulang biaya historisnya (mis. nota
        # 12 Sep ikut terubah saat harga master berganti 15 Sep).
        harga_beli_historis = {
            d.spare_part_id: Decimal(d.harga_beli) for d in transaksi.detail_parts
        }
        # Tanggal input item lama: dipertahankan untuk item yang tidak berubah (qty/harga/jasa sama).
        created_part_lama = [
            [d.spare_part_id, Decimal(d.qty), Decimal(d.harga_jual), d.created_at]
            for d in transaksi.detail_parts
        ]
        created_jasa_lama = [
            [d.nama_jasa, Decimal(d.harga), int(d.qty), d.created_at]
            for d in transaksi.detail_services
        ]

        # 2. Delete old details
        self.db.query(DetailTransaksiSpareParts).filter(DetailTransaksiSpareParts.transaksi_id == transaksi_id).delete(synchronize_session=False)
        self.db.query(DetailTransaksiServices).filter(DetailTransaksiServices.transaksi_id == transaksi_id).delete(synchronize_session=False)

        # 3. Delete old link entries (Mobil/JA) — recreated below
        self.db.query(MobilPartService).filter(
            MobilPartService.catatan.like(f"%{transaksi.nomor_transaksi}%")
        ).delete(synchronize_session=False)
        self.db.query(JasaAngkutPartService).filter(
            JasaAngkutPartService.catatan.like(f"%{transaksi.nomor_transaksi}%")
        ).delete(synchronize_session=False)

        # 4. Re-calculate with new data
        customer = None
        if data.customer_id:
            customer = self._validate_customer(data.customer_id)

        # Validate spare parts
        spare_parts_map = self._validate_spare_parts(data.detail_parts)

        # Totals
        total_parts = Decimal("0")
        hpp_parts = Decimal("0")
        detail_parts_records = []

        for item in data.detail_parts:
            sp = spare_parts_map[item.spare_part_id]
            harga_jual = item.harga_jual if item.harga_jual else sp.harga_jual
            subtotal = harga_jual * item.qty
            total_parts += subtotal
            # Part yang sudah ada di nota ini tetap memakai biaya historisnya.
            # Part baru (belum ada di nota) memakai harga master — belum ada
            # biaya historis pada nota ini untuk dipertahankan.
            harga_beli = harga_beli_historis.get(item.spare_part_id, sp.harga_beli)
            hpp_parts += harga_beli * item.qty
            tgl_item = _ambil_created_lama(created_part_lama, item.spare_part_id, Decimal(item.qty), Decimal(harga_jual))
            detail_parts_records.append(
                DetailTransaksiSpareParts(
                    transaksi_id=transaksi.id,
                    spare_part_id=item.spare_part_id,
                    qty=item.qty,
                    harga_beli=harga_beli,
                    harga_jual=harga_jual,
                    subtotal=subtotal,
                    **({"created_at": tgl_item} if tgl_item else {}),
                )
            )

        total_jasa = Decimal("0")
        detail_services_records = []

        for item in data.detail_services:
            subtotal = item.harga * item.qty
            total_jasa += subtotal
            tgl_jasa = _ambil_created_jasa_lama(created_jasa_lama, item.nama_jasa, Decimal(item.harga), int(item.qty))
            detail_services_records.append(
                DetailTransaksiServices(
                    transaksi_id=transaksi.id,
                    nama_jasa=item.nama_jasa,
                    deskripsi=item.deskripsi,
                    harga=item.harga,
                    qty=item.qty,
                    subtotal=subtotal,
                    **({"created_at": tgl_jasa} if tgl_jasa else {}),
                )
            )

        subtotal = total_parts + total_jasa
        grand_total = subtotal - data.diskon
        laba_kotor = grand_total - hpp_parts

        requested_work_status = data.status_pengerjaan or transaksi.status_pengerjaan

        kategori = data.kategori or transaksi.kategori or "umum"
        is_internal = self._is_internal_kategori(kategori)
        # Keep stored payment total. Fresh cash from "Lanjut Pembayaran" is applied
        # only in update_payment() to avoid double-counting kas / jumlah_bayar.
        preserved_jumlah_bayar = Decimal("0") if is_internal else (transaksi.jumlah_bayar or Decimal("0"))

        status_bayar, kembalian = self._resolve_status_bayar(
            kategori,
            grand_total,
            preserved_jumlah_bayar,
            subtotal=subtotal,
        )
        # If already fully paid (e.g. DP covers grand_total after edit), mark SELESAI.
        # New full payment on this submit is finalized in update_payment().
        # Open tickets (Rp0) stay ANTRE/PROSES — never auto-SELESAI.
        requested_work_status = self._resolve_work_status_for_payment(
            kategori,
            status_bayar,
            transaksi.status_pengerjaan,
            data.status_pengerjaan,
            grand_total=grand_total,
        )

        # 5. Update main record
        transaksi.tanggal = effective_tanggal
        transaksi.customer_id = data.customer_id
        transaksi.nama_customer = data.nama_customer or (customer.nama if customer else None)
        transaksi.nomor_plat = data.nomor_plat
        transaksi.jenis_kendaraan = data.jenis_kendaraan
        transaksi.kategori = data.kategori
        transaksi.muatan_id = data.muatan_id
        transaksi.armada_id = data.armada_id
        transaksi.mobil_id = data.mobil_id
        transaksi.total_parts = total_parts
        transaksi.total_jasa = total_jasa
        transaksi.subtotal = subtotal
        transaksi.diskon = data.diskon
        transaksi.grand_total = grand_total
        if getattr(data, "tampilkan_diskon_struk", None) is not None:
            transaksi.tampilkan_diskon_struk = bool(data.tampilkan_diskon_struk)
        transaksi.hpp_parts = hpp_parts
        transaksi.laba_kotor = laba_kotor
        transaksi.status_bayar = status_bayar
        transaksi.kembalian = kembalian
        if is_internal:
            transaksi.metode_bayar = PaymentMethod.INTERNAL
            transaksi.jumlah_bayar = Decimal("0")
            transaksi.kembalian = Decimal("0")
        transaksi.status_pengerjaan = requested_work_status
        transaksi.catatan = data.catatan
        transaksi.detail_parts = detail_parts_records
        transaksi.detail_services = detail_services_records

        # 6. Apply stock
        for item in data.detail_parts:
            sp = spare_parts_map[item.spare_part_id]
            if not is_always_ready_stock(sp.stok):
                self._release_revaluation(
                    sp.id, item.qty, transaksi.tanggal, transaksi.id
                )
                sp.stok -= item.qty

        # Create piutang only if none exists (first time CICILAN after update)
        existing_piutang = self.db.query(PiutangUsaha).filter(
            PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
            PiutangUsaha.sumber == PiutangSource.BENGKEL
        ).first()
        is_not_internal = not self._is_internal_kategori(kategori)
        should_invoice_finance = grand_total > 0
        if (
            not existing_piutang
            and should_invoice_finance
            and status_bayar in (PaymentStatus.CICILAN, PaymentStatus.BELUM_LUNAS)
            and is_not_internal
        ):
            debtor_name = nama_piutang_transaksi(transaksi.nama_customer or "Guest", PiutangSource.BENGKEL)
            new_piutang = PiutangUsaha(
                nomor_piutang=self._generate_nomor_piutang(),
                tanggal=effective_tanggal,
                customer_id=data.customer_id,
                nama_debitur=debtor_name,
                telepon_debitur=customer.telepon if customer else None,
                alamat_debitur=customer.alamat if customer else None,
                sumber=PiutangSource.BENGKEL,
                referensi_id=transaksi.id,
                nomor_referensi=transaksi.nomor_transaksi,
                nominal_piutang=grand_total,
                total_dibayar=transaksi.jumlah_bayar,
                sisa_piutang=max(Decimal("0"), grand_total - transaksi.jumlah_bayar),
                status=(
                    PiutangStatus.SEBAGIAN
                    if (transaksi.jumlah_bayar or 0) > 0
                    else PiutangStatus.BELUM_LUNAS
                ),
                catatan=f"Piutang from {transaksi.nomor_transaksi}",
                is_internal=False,
                unit=KasBankSource.BENGKEL,
                created_by=user_id,
            )
            self.db.add(new_piutang)
            # DP yang masuk saat grand_total masih 0 (cabang create) menulis kas
            # MASUK tanpa baris PembayaranPiutang — piutang ini lahir membawa
            # total_dibayar itu. Tulis barisnya supaya Σ pembayaran == total_dibayar.
            self.db.flush()
            self._sync_piutang_pembayaran(
                new_piutang, transaksi.metode_bayar, user_id=user_id,
                note=f"DP {transaksi.nomor_transaksi} (dibayar sebelum tagihan)",
            )
        elif existing_piutang:
            existing_piutang.nominal_piutang = grand_total
            existing_piutang.total_dibayar = transaksi.jumlah_bayar
            existing_piutang.sisa_piutang = max(Decimal("0"), grand_total - transaksi.jumlah_bayar)
            # Edit bisa menaikkan total_dibayar di atas Σ baris pembayaran (mis.
            # piutang lama yang lahir dari DP tanpa baris pembayaran). Tutup gapnya.
            self.db.flush()
            self._sync_piutang_pembayaran(
                existing_piutang, transaksi.metode_bayar, user_id=user_id,
                note=f"DP {transaksi.nomor_transaksi} (dibayar sebelum tagihan)",
            )
            # Update status based on payment completion
            if existing_piutang.sisa_piutang <= 0:
                existing_piutang.status = PiutangStatus.LUNAS
                existing_piutang.tanggal_lunas = get_jakarta_date()
            elif existing_piutang.total_dibayar > 0:
                existing_piutang.status = PiutangStatus.SEBAGIAN
            else:
                existing_piutang.status = PiutangStatus.BELUM_LUNAS

        if not is_not_internal:
            self._sync_internal_debts_nominal(transaksi.nomor_transaksi, grand_total)
        if tanggal_lama and effective_tanggal != tanggal_lama:
            self._sync_tanggal_terkait(transaksi.nomor_transaksi, tanggal_lama, effective_tanggal)

        # Link entries (Mobil & Jasa Angkut)
        if transaksi.kategori == 'jual_beli_mobil' and transaksi.mobil_id:
             for detail in detail_parts_records:
                sp = spare_parts_map.get(detail.spare_part_id)
                self.db.add(MobilPartService(mobil_id=transaksi.mobil_id, tanggal=transaksi.tanggal, tipe='part', deskripsi=f"Sparepart: {sp.nama if sp else 'Part'}", qty=detail.qty, harga_satuan=detail.harga_jual, total=detail.subtotal, catatan=f"Trans Bengkel (EDIT): {transaksi.nomor_transaksi}"))
             for detail in detail_services_records:
                self.db.add(MobilPartService(mobil_id=transaksi.mobil_id, tanggal=transaksi.tanggal, tipe='service', deskripsi=f"Service: {detail.nama_jasa}", qty=detail.qty, harga_satuan=detail.harga, total=detail.subtotal, catatan=f"Trans Bengkel (EDIT): {transaksi.nomor_transaksi}"))

        if transaksi.kategori == 'jasa_angkut' and transaksi.muatan_id:
             for detail in detail_parts_records:
                sp = spare_parts_map.get(detail.spare_part_id)
                self.db.add(JasaAngkutPartService(muatan_id=transaksi.muatan_id, tanggal=transaksi.tanggal, tipe='part', deskripsi=f"Sparepart: {sp.nama if sp else 'Part'}", qty=detail.qty, harga_satuan=detail.harga_jual, total=detail.subtotal, catatan=f"Trans Bengkel (EDIT): {transaksi.nomor_transaksi}"))
             for detail in detail_services_records:
                self.db.add(JasaAngkutPartService(muatan_id=transaksi.muatan_id, tanggal=transaksi.tanggal, tipe='service', deskripsi=f"Service: {detail.nama_jasa}", qty=detail.qty, harga_satuan=detail.harga, total=detail.subtotal, catatan=f"Trans Bengkel (EDIT): {transaksi.nomor_transaksi}"))

        # Edit part/jasa saja tidak mengubah kolom induk, jadi onupdate tidak jalan.
        # Tanggal edit harus tetap diperbarui supaya riwayat menampilkan waktu edit terbaru.
        transaksi.updated_at = func.now()
        self.db.commit()
        self.db.refresh(transaksi)
        self._emit_change(transaksi, "updated")
        return transaksi

    def update_detail_tanggal(
        self,
        transaksi_id: int,
        jenis: str,
        detail_id: int,
        tanggal: date,
    ) -> TransaksiPenjualanBengkel:
        """Ubah tanggal input item (metadata tampilan), bukan tanggal akuntansi nota.

        `created_at` pada detail hanya dipakai untuk menampilkan "diinput" dan
        urutan rincian item. Tanggal laporan tetap memakai `transaksi.tanggal`,
        sehingga perubahan ini tidak memindahkan pendapatan/HPP/kas.
        """
        if jenis == "part":
            model = DetailTransaksiSpareParts
        elif jenis == "jasa":
            model = DetailTransaksiServices
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Jenis item harus 'part' atau 'jasa'.",
            )

        detail = (
            self.db.query(model)
            .filter(model.id == detail_id, model.transaksi_id == transaksi_id)
            .first()
        )
        if not detail:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Item transaksi tidak ditemukan.",
            )

        # Pertahankan jam input lama; yang diubah hanya tanggalnya.
        waktu = detail.created_at.time() if detail.created_at else get_jakarta_now().time()
        detail.created_at = datetime.combine(tanggal, waktu)
        self.db.commit()

        transaksi = self.get_by_id(transaksi_id)
        self._emit_change(transaksi, "updated")
        return transaksi

    def get_by_id(self, transaksi_id: int) -> TransaksiPenjualanBengkel:
        """Get transaction by ID with details."""
        transaksi = (
            self.db.query(TransaksiPenjualanBengkel)
            .options(
                joinedload(TransaksiPenjualanBengkel.customer),
                joinedload(TransaksiPenjualanBengkel.detail_parts).joinedload(
                    DetailTransaksiSpareParts.spare_part
                ),
                joinedload(TransaksiPenjualanBengkel.detail_services),
                joinedload(TransaksiPenjualanBengkel.muatan),
            )
            .filter(TransaksiPenjualanBengkel.id == transaksi_id)
            .first()
        )
        if not transaksi:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Transaksi tidak ditemukan",
            )
        
        # Add piutang info to the response
        piutang = (
            self.db.query(PiutangUsaha.id, PiutangUsaha.total_dibayar)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.BENGKEL
            )
            .first()
        )
        if piutang:
            transaksi.piutang_id = piutang.id
            transaksi.jumlah_bayar = piutang.total_dibayar
        # No else needed, transaksi.jumlah_bayar already exists on the model

        # Nota tambahan turunan (posting bulanan): tampil di detail nota induknya.
        anak = (
            self.db.query(TransaksiPenjualanBengkel)
            .filter(TransaksiPenjualanBengkel.induk_nomor == transaksi.nomor_transaksi)
            .order_by(TransaksiPenjualanBengkel.tanggal, TransaksiPenjualanBengkel.id)
            .all()
        )
        transaksi.nota_tambahan = [
            {
                "id": a.id,
                "nomor_transaksi": a.nomor_transaksi,
                "tanggal": a.tanggal.isoformat() if a.tanggal else None,
                "grand_total": float(a.grand_total or 0),
                "status_pengerjaan": getattr(a.status_pengerjaan, "value", a.status_pengerjaan),
                "status_bayar": getattr(a.status_bayar, "value", a.status_bayar),
                "detail_parts": [
                    {
                        "id": d.id,
                        "spare_part_nama": d.spare_part.nama if d.spare_part else None,
                        "qty": float(d.qty or 0),
                        "harga_jual": float(d.harga_jual or 0),
                        "subtotal": float(d.subtotal or 0),
                        "created_at": d.created_at.isoformat() if d.created_at else None,
                    }
                    for d in a.detail_parts
                ],
                "detail_services": [
                    {
                        "id": s.id,
                        "nama_jasa": s.nama_jasa,
                        "qty": s.qty,
                        "harga": float(s.harga or 0),
                        "subtotal": float(s.subtotal or 0),
                        "created_at": s.created_at.isoformat() if s.created_at else None,
                    }
                    for s in a.detail_services
                ],
            }
            for a in anak
        ]
            
        return transaksi

    def get_by_nomor(self, nomor_transaksi: str) -> Optional[TransaksiPenjualanBengkel]:
        """Get transaction by number."""
        return (
            self.db.query(TransaksiPenjualanBengkel)
            .options(
                joinedload(TransaksiPenjualanBengkel.customer),
                joinedload(TransaksiPenjualanBengkel.detail_parts),
                joinedload(TransaksiPenjualanBengkel.detail_services),
            )
            .filter(TransaksiPenjualanBengkel.nomor_transaksi == nomor_transaksi)
            .first()
        )

    def _attach_pembayaran(
        self, transaksis: List[TransaksiPenjualanBengkel], nomor_refs: List[str]
    ) -> None:
        """Lampirkan baris pembayaran (DP & pelunasan) ke tiap transaksi.

        Sumbernya `pembayaran_piutang` — satu-satunya buku yang mencatat tanggal
        tiap pembayaran. Transaksi lunas-tunai tanpa piutang tidak punya baris
        di sini; frontend memakai jumlah_bayar sebagai gantinya.
        """
        rows = (
            self.db.query(PembayaranPiutang.nominal, PembayaranPiutang.tanggal,
                          PembayaranPiutang.metode_bayar, PembayaranPiutang.catatan,
                          PiutangUsaha.nomor_referensi)
            .join(PiutangUsaha, PembayaranPiutang.piutang_id == PiutangUsaha.id)
            .filter(
                PiutangUsaha.nomor_referensi.in_(nomor_refs),
                PiutangUsaha.sumber == PiutangSource.BENGKEL,
            )
            .order_by(PembayaranPiutang.tanggal.asc(), PembayaranPiutang.id.asc())
            .all()
        )
        by_nomor: Dict[str, List[Dict[str, Any]]] = {}
        for nominal, tanggal, metode_bayar, catatan, nomor in rows:
            by_nomor.setdefault(nomor, []).append({
                "tanggal": tanggal,
                "nominal": nominal,
                "metode_bayar": metode_bayar,
                "catatan": catatan,
            })
        for t in transaksis:
            t.pembayaran = by_nomor.get(t.nomor_transaksi, [])

    def get_list(
        self,
        skip: int = 0,
        limit: int = 20,
        search: Optional[str] = None,
        customer_id: Optional[int] = None,
        mobil_id: Optional[int] = None,
        muatan_id: Optional[int] = None,
        status_bayar: Optional[PaymentStatus] = None,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        sort_by: str = "tanggal",
        sort_order: str = "desc",
        status_pengerjaan: Optional[str] = None,
        pembayaran: Optional[str] = None,
        sembunyikan_tambahan: bool = False,
    ) -> Dict[str, Any]:
        """Get list of transactions with pagination and filters.

        sembunyikan_tambahan: True untuk antrian bengkel. Nota tambahan (hasil posting
        bulanan, induk_nomor terisi) disembunyikan dari antrian, termasuk pencarian dan hitungan chip.
        Laporan dan riwayat tidak memakai flag ini.

        status_pengerjaan: ALL (kecuali BATAL), ANTRE, PROSES, SELESAI, BATAL.
        pembayaran: ALL, LUNAS, BELUM_LUNAS, BELUM_BAYAR, BATAL, INTERNAL.
        Keduanya memakai aturan yang sama dengan layar Antrian di aplikasi.
        """
        if skip == 0:
            from app.services.penjualan_mobil_service import PenjualanMobilService

            PenjualanMobilService(self.db).reconcile_unsettled_workshop_for_sold_mobils()

        query = self.db.query(TransaksiPenjualanBengkel).options(
            joinedload(TransaksiPenjualanBengkel.customer),
            joinedload(TransaksiPenjualanBengkel.detail_parts).joinedload(DetailTransaksiSpareParts.spare_part),
            joinedload(TransaksiPenjualanBengkel.detail_services),
            joinedload(TransaksiPenjualanBengkel.muatan)
        )

        # Search filter
        if search:
            search_filter = f"%{search}%"
            query = query.filter(
                or_(
                    TransaksiPenjualanBengkel.nomor_transaksi.ilike(search_filter),
                    TransaksiPenjualanBengkel.nama_customer.ilike(search_filter),
                    TransaksiPenjualanBengkel.nomor_plat.ilike(search_filter),
                    # Jangkau nama dari tabel customers (Customer.nama) juga
                    TransaksiPenjualanBengkel.customer.has(
                        Customer.nama.ilike(search_filter)
                    ),
                )
            )

        # Customer filter
        if customer_id:
            query = query.filter(TransaksiPenjualanBengkel.customer_id == customer_id)

        # Mobil filter
        if mobil_id:
            query = query.filter(TransaksiPenjualanBengkel.mobil_id == mobil_id)

        # Muatan filter
        if muatan_id:
            query = query.filter(TransaksiPenjualanBengkel.muatan_id == muatan_id)
            
        # Armada filter
        if getattr(self, 'armada_id', None) or (isinstance(muatan_id, int) is False and muatan_id is not None): # Fallback/Check
            pass # We rely on query params from caller passing armada_id if they want
        
        # New: direct armada_id filter if we added it to the model
        # I need to check if the caller can pass it.
        # Actually I didn't add it to list_transaksi params yet. 
        # But I can add it to the service method.


        # Payment status filter
        if status_bayar:
            query = query.filter(TransaksiPenjualanBengkel.status_bayar == status_bayar)

        # Date range filter
        if tanggal_dari:
            query = query.filter(TransaksiPenjualanBengkel.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)

        # Antrian hanya menampilkan nota induk, termasuk saat pencarian.
        if sembunyikan_tambahan:
            query = query.filter(TransaksiPenjualanBengkel.induk_nomor.is_(None))

        # Hitungan chip dihitung dari basis ini (tanggal & pencarian), sebelum filter status.
        counts = _hitung_counts_antrian(query)
        query = _terapkan_filter_antrian(query, status_pengerjaan, pembayaran)

        # Count total
        total = query.count()

        # Sorting
        sort_column = getattr(
            TransaksiPenjualanBengkel, sort_by, TransaksiPenjualanBengkel.id
        )

        if sort_order == "desc":
            query = query.order_by(sort_column.desc())
        else:
            query = query.order_by(sort_column.asc())

        # Pagination
        transaksis = query.offset(skip).limit(limit).all()

        # Batch fetch piutang info for the current page
        if transaksis:
            nomor_refs = [t.nomor_transaksi for t in transaksis]
            piutang_info = self.db.query(
                PiutangUsaha.id, PiutangUsaha.nomor_referensi, PiutangUsaha.total_dibayar
            ).filter(
                PiutangUsaha.nomor_referensi.in_(nomor_refs),
                PiutangUsaha.sumber == PiutangSource.BENGKEL
            ).all()

            piutang_map = {p.nomor_referensi: (p.id, p.total_dibayar) for p in piutang_info}

            for t in transaksis:
                info = piutang_map.get(t.nomor_transaksi)
                if info:
                    t.piutang_id, t.jumlah_bayar = info

            self._attach_pembayaran(transaksis, nomor_refs)

        # Calculate pages
        pages = (total + limit - 1) // limit if limit > 0 else 1

        return {
            "data": transaksis,
            "total": total,
            "page": (skip // limit) + 1 if limit > 0 else 1,
            "size": limit,
            "pages": pages,
            "counts": counts,
        }

    def laporan_diskon(
        self,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        kategori: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Statistik diskon dan daftar transaksi yang memakai diskon (tidak termasuk yang dibatalkan)."""
        query = self.db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL,
            TransaksiPenjualanBengkel.diskon > 0,
        )
        if tanggal_dari:
            query = query.filter(TransaksiPenjualanBengkel.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)
        if kategori:
            query = query.filter(TransaksiPenjualanBengkel.kategori == kategori)
        rows = query.order_by(TransaksiPenjualanBengkel.tanggal.desc(), TransaksiPenjualanBengkel.id.desc()).all()

        def persen(diskon: Decimal, subtotal: Decimal) -> float:
            return round(float(diskon) / float(subtotal) * 100, 2) if subtotal and subtotal > 0 else 0.0

        total_diskon = sum((Decimal(r.diskon or 0) for r in rows), Decimal("0"))
        total_subtotal = sum((Decimal(r.subtotal or 0) for r in rows), Decimal("0"))

        per_kategori: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            k = r.kategori or "umum"
            g = per_kategori.setdefault(k, {"kategori": k, "jumlah_transaksi": 0, "total_diskon": Decimal("0"), "total_subtotal": Decimal("0")})
            g["jumlah_transaksi"] += 1
            g["total_diskon"] += Decimal(r.diskon or 0)
            g["total_subtotal"] += Decimal(r.subtotal or 0)
        kategori_list = [
            {
                "kategori": g["kategori"],
                "jumlah_transaksi": g["jumlah_transaksi"],
                "total_diskon": float(g["total_diskon"]),
                "persen_rata": persen(g["total_diskon"], g["total_subtotal"]),
            }
            for g in sorted(per_kategori.values(), key=lambda x: x["total_diskon"], reverse=True)
        ]

        return {
            "summary": {
                "jumlah_transaksi": len(rows),
                "total_diskon": float(total_diskon),
                "total_subtotal": float(total_subtotal),
                "persen_rata": persen(total_diskon, total_subtotal),
                "rata_per_transaksi": round(float(total_diskon) / len(rows), 2) if rows else 0.0,
            },
            "per_kategori": kategori_list,
            "rows": [
                {
                    "id": r.id,
                    "nomor_transaksi": r.nomor_transaksi,
                    "tanggal": r.tanggal.isoformat() if r.tanggal else None,
                    "kategori": r.kategori or "umum",
                    "nama": r.nama_customer or r.nomor_plat or "-",
                    "nomor_plat": r.nomor_plat,
                    "subtotal": float(r.subtotal or 0),
                    "diskon": float(r.diskon or 0),
                    "persen": persen(r.diskon or 0, r.subtotal or 0),
                    "grand_total": float(r.grand_total or 0),
                    "status_bayar": getattr(r.status_bayar, "value", r.status_bayar),
                }
                for r in rows
            ],
        }

    def get_summary(
        self,
        tanggal_dari: Optional[date] = None,
        tanggal_sampai: Optional[date] = None,
        search: Optional[str] = None,
        customer_id: Optional[int] = None,
        mobil_id: Optional[int] = None,
        muatan_id: Optional[int] = None,
        exclude_sold_internal_jbm: bool = False,
        financial_only: bool = False,
    ) -> Dict[str, Any]:
        """Get sales summary statistics with the same filters as get_list."""
        from app.services.penjualan_mobil_service import PenjualanMobilService

        PenjualanMobilService(self.db).reconcile_unsettled_workshop_for_sold_mobils()

        # Base query
        query = self.db.query(TransaksiPenjualanBengkel)

        # Apply the same filters as get_list for consistency
        if search:
            search_filter = f"%{search}%"
            query = query.filter(
                or_(
                    TransaksiPenjualanBengkel.nomor_transaksi.ilike(search_filter),
                    TransaksiPenjualanBengkel.nama_customer.ilike(search_filter),
                    TransaksiPenjualanBengkel.nomor_plat.ilike(search_filter),
                    TransaksiPenjualanBengkel.customer.has(
                        Customer.nama.ilike(search_filter)
                    ),
                )
            )
        if customer_id:
            query = query.filter(TransaksiPenjualanBengkel.customer_id == customer_id)
        if mobil_id:
            query = query.filter(TransaksiPenjualanBengkel.mobil_id == mobil_id)
        if muatan_id:
            query = query.filter(TransaksiPenjualanBengkel.muatan_id == muatan_id)
        if tanggal_dari:
            query = query.filter(TransaksiPenjualanBengkel.tanggal >= tanggal_dari)
        if tanggal_sampai:
            query = query.filter(TransaksiPenjualanBengkel.tanggal <= tanggal_sampai)
        if financial_only:
            query = query.filter(
                TransaksiPenjualanBengkel.grand_total > 0,
                TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL,
            )

        if exclude_sold_internal_jbm:
            # Keep the Bengkel queue UI summary consistent with its hidden list:
            # internal workshop orders for jual-beli mobil disappear once the
            # car has been sold. Financial reports keep them to consolidate
            # internal revenue/cost correctly.
            query = query.outerjoin(
                Mobil,
                TransaksiPenjualanBengkel.mobil_id == Mobil.id,
            ).filter(
                or_(
                    TransaksiPenjualanBengkel.kategori != "jual_beli_mobil",
                    TransaksiPenjualanBengkel.mobil_id.is_(None),
                    Mobil.status != CarStatus.TERJUAL,
                    Mobil.status.is_(None),
                )
            )

        total_count = query.count()
        
        external_only = TransaksiPenjualanBengkel.kategori.notin_(self.INTERNAL_KATEGORI)

        # Payment status counts (umum saja — internal JA/JBM tidak masuk alur tunai)
        lunas_count = query.filter(
            external_only,
            TransaksiPenjualanBengkel.status_bayar == PaymentStatus.LUNAS,
        ).count()

        belum_lunas_partial = query.filter(
            external_only,
            TransaksiPenjualanBengkel.status_bayar == PaymentStatus.BELUM_LUNAS,
            TransaksiPenjualanBengkel.jumlah_bayar > 0,
        ).count()

        belum_bayar_full = query.filter(
            external_only,
            TransaksiPenjualanBengkel.status_bayar == PaymentStatus.BELUM_LUNAS,
            TransaksiPenjualanBengkel.jumlah_bayar == 0,
        ).count()

        internal_count = query.filter(
            TransaksiPenjualanBengkel.status_bayar == PaymentStatus.INTERNAL,
        ).count()
        
        batal_count = query.filter(TransaksiPenjualanBengkel.status_bayar == PaymentStatus.BATAL).count()

        # Aggregate values (Excluding cancelled for financial totals)
        aggregates = query.filter(TransaksiPenjualanBengkel.status_bayar != PaymentStatus.BATAL).with_entities(
            func.sum(TransaksiPenjualanBengkel.grand_total).label("total_penjualan"),
            func.sum(TransaksiPenjualanBengkel.subtotal).label("total_subtotal"),
            func.sum(TransaksiPenjualanBengkel.total_parts).label("total_parts"),
            func.sum(TransaksiPenjualanBengkel.total_jasa).label("total_jasa"),
            func.sum(TransaksiPenjualanBengkel.hpp_parts).label("total_hpp"),
            func.sum(TransaksiPenjualanBengkel.laba_kotor).label("total_laba"),
            func.sum(TransaksiPenjualanBengkel.diskon).label("total_diskon"),
            func.sum(case((TransaksiPenjualanBengkel.metode_bayar == PaymentMethod.INTERNAL, TransaksiPenjualanBengkel.grand_total), else_=0)).label("total_internal"),
        ).first()


        # Unpaid transactions (external customers only)
        unpaid_query = query.filter(
            external_only,
            TransaksiPenjualanBengkel.status_bayar == PaymentStatus.BELUM_LUNAS,
        )
        unpaid_count = unpaid_query.count()
        unpaid_value = (
            unpaid_query.with_entities(
                func.sum(
                    TransaksiPenjualanBengkel.grand_total
                    - TransaksiPenjualanBengkel.jumlah_bayar
                )
            ).scalar()
            or Decimal("0")
        )

        # Status counts (Operational)
        status_counts = (
            query.with_entities(
                TransaksiPenjualanBengkel.status_pengerjaan,
                func.count(TransaksiPenjualanBengkel.id)
            )
            .group_by(TransaksiPenjualanBengkel.status_pengerjaan)
            .all()
        )
        status_map = {s.name.lower() if hasattr(s, "name") else str(s).lower(): count for s, count in status_counts}

        # Payment type totals (Collected funds from Kas/Bank ledger)
        # This captures both direct sales and piutang settlements correctly.
        # We look for entries where source is BENGKEL or PIUTANG-from-Bengkel
        kas_income_query = self.db.query(KasBank).filter(
            KasBank.tipe == KasBankType.MASUK,
            or_(
                KasBank.sumber == KasBankSource.BENGKEL,
                KasBank.sumber == KasBankSource.PIUTANG
            )
        ).filter(~KasBank.keterangan.ilike("%Transfer dari KAS_UTAMA%"))

        if tanggal_dari:
            kas_income_query = kas_income_query.filter(KasBank.tanggal >= tanggal_dari)
        if tanggal_sampai:
            kas_income_query = kas_income_query.filter(KasBank.tanggal <= tanggal_sampai)

        payment_aggregates = kas_income_query.with_entities(
            func.sum(case((KasBank.metode_bayar == PaymentMethod.TUNAI, KasBank.nominal), else_=0)).label("total_tunai"),
            func.sum(case((KasBank.metode_bayar == PaymentMethod.TRANSFER, KasBank.nominal), else_=0)).label("total_transfer"),
            func.sum(case((KasBank.metode_bayar == PaymentMethod.INTERNAL, KasBank.nominal), else_=0)).label("total_internal"),
        ).first()

        # Manual Inflows/Outflows from KasBank (excluding automated BENGKEL sales to avoid double counting)
        kas_query = self.db.query(KasBank).filter(
            KasBank.jenis == KasBankJenis.KAS_UNIT_BENGKEL
        )
        if tanggal_dari:
            kas_query = kas_query.filter(KasBank.tanggal >= tanggal_dari)
        if tanggal_sampai:
            kas_query = kas_query.filter(KasBank.tanggal <= tanggal_sampai)
            
        manual_inflow = (
            kas_query.filter(
                KasBank.tipe == KasBankType.MASUK,
                KasBank.sumber != KasBankSource.BENGKEL
            ).with_entities(func.sum(KasBank.nominal)).scalar() or Decimal("0")
        )

        # Funds specifically from KAS_UTAMA
        dana_dari_utama = (
            kas_query.filter(
                KasBank.tipe == KasBankType.MASUK,
                KasBank.keterangan.ilike("%Transfer dari KAS_UTAMA%")
            ).with_entities(func.sum(KasBank.nominal)).scalar() or Decimal("0")
        )
        
        manual_outflow = (
            kas_query.filter(
                KasBank.tipe == KasBankType.KELUAR
            ).with_entities(func.sum(KasBank.nominal)).scalar() or Decimal("0")
        )

        return {
            "total_transaksi": total_count,
            "lunas_count": lunas_count,
            "belum_lunas_count": belum_lunas_partial,
            "belum_bayar_count": belum_bayar_full,
            "batal_count": batal_count,
            "internal_count": internal_count,
            "antre": status_map.get("antre", 0),
            "proses": status_map.get("proses", 0),
            "selesai": status_map.get("selesai", 0),
            "total_penjualan": float(aggregates.total_penjualan or 0),
            "total_subtotal": float(aggregates.total_subtotal or 0),
            "total_parts": float(aggregates.total_parts or 0),
            "total_jasa": float(aggregates.total_jasa or 0),
            "total_diskon": float(aggregates.total_diskon or 0),
            "total_hpp": float(aggregates.total_hpp or 0),
            "total_laba_kotor": float(aggregates.total_laba or 0),
            "total_tunai": float(payment_aggregates.total_tunai or 0),
            "total_transfer": float(payment_aggregates.total_transfer or 0),
            "total_internal": float(aggregates.total_internal or 0),
            "total_dana_masuk": float(manual_inflow),
            "total_dana_dari_utama": float(dana_dari_utama),
            "total_dana_keluar": float(manual_outflow),
            "piutang_count": unpaid_count,
            "piutang_nilai": float(unpaid_value),
        }


    def get_daily_summary(self, tanggal: date) -> Dict[str, Any]:
        """Get daily sales summary."""
        from app.models.mobil import Mobil
        from app.utils.constants import CarStatus

        query = self.db.query(TransaksiPenjualanBengkel).filter(
            TransaksiPenjualanBengkel.tanggal == tanggal,
            TransaksiPenjualanBengkel.grand_total > 0,
            TransaksiPenjualanBengkel.status_pengerjaan == WorkshopStatus.SELESAI,
        )

        # Internal jual_beli_mobil transactions included (HPP recognized immediately).

        count = query.count()
        aggregates = query.with_entities(
            func.sum(TransaksiPenjualanBengkel.grand_total).label("total"),
            func.sum(TransaksiPenjualanBengkel.jumlah_bayar).label("total_bayar"),
            func.sum(TransaksiPenjualanBengkel.laba_kotor).label("laba"),
        ).first()

        return {
            "tanggal": tanggal.isoformat(),
            "jumlah_transaksi": count,
            "total_penjualan": float(aggregates.total or 0),
            "total_pembayaran": float(aggregates.total_bayar or 0),
            "laba_kotor": float(aggregates.laba or 0),
        }

    def update_payment(
        self,
        transaksi_id: int,
        jumlah_bayar: Decimal,
        metode_bayar: Optional[PaymentMethod] = None,
        user_id: Optional[int] = None,
        diskon: Optional[Decimal] = None,
        payments: Optional[List[PaymentItem]] = None,
        status_pengerjaan: Optional[WorkshopStatus] = None,
        kas_jenis: Optional[KasBankJenis] = None,
    ) -> TransaksiPenjualanBengkel:
        """Update payment for a transaction.

        Supports: diskon adjustment, split payments (payments list),
        and auto-update status_pengerjaan to SELESAI.
        """
        transaksi = self.get_by_id(transaksi_id)

        if self._is_internal_kategori(transaksi.kategori):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi internal (Jasa Angkut / Jual Beli Mobil) tidak memiliki alur pembayaran tunai",
            )

        if transaksi.status_bayar == PaymentStatus.LUNAS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Transaksi sudah lunas",
            )

        # Apply discount if provided — must recompute laba_kotor so modal/P&L stay balanced.
        if diskon is not None and diskon > 0:
            PeriodePostingService(self.db).pastikan_terbuka(transaksi.tanggal, "Diskon tidak bisa ditambahkan")
            transaksi.diskon = (transaksi.diskon or Decimal("0")) + diskon
            new_grand_total = transaksi.subtotal - transaksi.diskon
            if new_grand_total < 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Diskon melebihi subtotal",
                )
            transaksi.grand_total = new_grand_total
            transaksi.laba_kotor = new_grand_total - (transaksi.hpp_parts or Decimal("0"))

        # Determine effective payment amount & method
        effective_payment = jumlah_bayar or Decimal("0")
        effective_method = metode_bayar or transaksi.metode_bayar
        if payments and len(payments) > 0:
            total_from_payments = sum((p.jumlah for p in payments if p.jumlah > 0), Decimal("0"))
            if total_from_payments > 0:
                methods = list(set(p.metode for p in payments if p.jumlah > 0))
                effective_method = PaymentMethod.SPLIT if len(methods) > 1 else methods[0]
                # payments list is source of truth for amount paid NOW
                effective_payment = total_from_payments

        # Pembayaran Rp0 tidak boleh menandai LUNAS (tagihan Rp0 juga tidak otomatis lunas).
        # Diskon saja tetap diizinkan.
        if effective_payment <= 0 and not (diskon is not None and diskon > 0):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Isi jumlah pembayaran lebih dari 0",
            )

        # Cap book payment at remaining invoice (after discount). Excess is kembalian
        # and must NOT enter kas — same rule as create() LUNAS path. Uncapped kas
        # after diskon inflates modal_aktual and shows as selisih ≈ total diskon.
        already_paid = transaksi.jumlah_bayar or Decimal("0")
        remaining_invoice = max(Decimal("0"), (transaksi.grand_total or Decimal("0")) - already_paid)
        kas_to_record = min(effective_payment, remaining_invoice)
        book_payment = kas_to_record  # jumlah_bayar book never exceeds grand_total

        # Update payment books
        total_bayar = already_paid + book_payment
        sisa = (transaksi.grand_total or Decimal("0")) - total_bayar
        kembalian = max(Decimal("0"), effective_payment - book_payment)

        if sisa <= 0 and total_bayar > 0:
            transaksi.status_bayar = PaymentStatus.LUNAS
            transaksi.kembalian = kembalian
            total_bayar = transaksi.grand_total or Decimal("0")
            sisa = Decimal("0")
        elif total_bayar <= 0:
            # Belum ada uang masuk sama sekali: tetap BELUM_LUNAS, bukan CICILAN/LUNAS.
            transaksi.status_bayar = PaymentStatus.BELUM_LUNAS
            transaksi.kembalian = Decimal("0")
        else:
            transaksi.status_bayar = PaymentStatus.CICILAN
            transaksi.kembalian = Decimal("0")

        transaksi.jumlah_bayar = total_bayar
        if effective_method:
            transaksi.metode_bayar = effective_method

        # Work status: LUNAS + bill > 0 promotes to SELESAI for external sales.
        transaksi.status_pengerjaan = self._resolve_work_status_for_payment(
            transaksi.kategori,
            transaksi.status_bayar,
            transaksi.status_pengerjaan,
            status_pengerjaan,
            grand_total=transaksi.grand_total,
        )

        # Update piutang if exists — keep nominal aligned with discounted grand_total
        piutang = (
            self.db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                PiutangUsaha.sumber == PiutangSource.BENGKEL,
            )
            .first()
        )
        if piutang:
            piutang.nominal_piutang = transaksi.grand_total or Decimal("0")
            piutang.total_dibayar = transaksi.jumlah_bayar
            piutang.sisa_piutang = max(sisa, Decimal("0"))
            if sisa <= 0:
                piutang.status = PiutangStatus.LUNAS
                piutang.tanggal_lunas = get_jakarta_date()
            else:
                piutang.status = PiutangStatus.SEBAGIAN

        # Clear DP liability (uang muka penjualan) when transaction reaches LUNAS
        if transaksi.status_bayar == PaymentStatus.LUNAS:
            self.db.query(HutangUsaha).filter(
                HutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                HutangUsaha.sumber == HutangSource.UANG_MUKA_PENJUALAN
            ).delete(synchronize_session=False)

        self.db.commit()
        self.db.refresh(transaksi)

        # Record kas only up to remaining invoice (never kembalian / overpay)
        if kas_to_record > 0:
            # PembayaranPiutang = buku pembayaran piutang. Laporan menghitung saldo
            # piutang sebagai Σ nominal − Σ PembayaranPiutang (base.py), jadi tanpa
            # baris ini pelunasan tak terlihat: piutang overstated → selisih modal.
            recorded = []  # (nominal, metode)
            remaining_to_record = kas_to_record
            if payments and len(payments) > 0:
                for p in payments:
                    if remaining_to_record <= 0:
                        break
                    if not p.jumlah or p.jumlah <= 0:
                        continue
                    rec_amount = min(p.jumlah, remaining_to_record)
                    create_kas_entry(
                        db=self.db,
                        tanggal=get_jakarta_date(),
                        tipe=KasBankType.MASUK,
                        nominal=rec_amount,
                        sumber=KasBankSource.BENGKEL,
                        metode_bayar=p.metode or effective_method,
                        referensi_id=transaksi.id,
                        nomor_referensi=transaksi.nomor_transaksi,
                        keterangan=f"Pembayaran bengkel {transaksi.nomor_transaksi} ({getattr(p.metode, 'value', p.metode)})",
                        user_id=user_id,
                        kas_jenis=p.kas_jenis,
                    )
                    recorded.append((rec_amount, p.metode or effective_method))
                    remaining_to_record -= rec_amount
            else:
                create_kas_entry(
                    db=self.db,
                    tanggal=get_jakarta_date(),
                    tipe=KasBankType.MASUK,
                    nominal=kas_to_record,
                    sumber=KasBankSource.BENGKEL,
                    metode_bayar=effective_method,
                    referensi_id=transaksi.id,
                    nomor_referensi=transaksi.nomor_transaksi,
                    keterangan=f"Pembayaran bengkel {transaksi.nomor_transaksi}",
                    user_id=user_id,
                    kas_jenis=kas_jenis,
                )
                recorded.append((kas_to_record, effective_method))

            if piutang:
                for nominal_rec, metode_rec in recorded:
                    self.db.add(PembayaranPiutang(
                        piutang_id=piutang.id,
                        tanggal=get_jakarta_date(),
                        nominal=nominal_rec,
                        metode_bayar=metode_rec,
                        catatan=f"Pelunasan bengkel {transaksi.nomor_transaksi}",
                        created_by=user_id,
                    ))
                self.db.commit()

        # Tutup sisa gap Σ pembayaran vs total_dibayar — mis. DP yang dibayar saat
        # grand_total masih 0 (lihat _sync_piutang_pembayaran). Tanpa ini piutang
        # overstated di laporan → selisih Modal Aktual vs Teoritis.
        if piutang:
            self.db.flush()
            self._sync_piutang_pembayaran(
                piutang, transaksi.metode_bayar, user_id=user_id,
                note=f"DP {transaksi.nomor_transaksi} (dibayar sebelum tagihan)",
            )
            self.db.commit()

        self._emit_change(transaksi, "payment_updated")
        return transaksi

    def update_status(
        self,
        transaksi_id: int,
        status: WorkshopStatus,
        user_id: Optional[int] = None,
    ) -> TransaksiPenjualanBengkel:
        """Update working status for a transaction."""
        transaksi = self.get_by_id(transaksi_id)

        if status == WorkshopStatus.SELESAI and transaksi.status_pengerjaan != WorkshopStatus.SELESAI:
            data = TransaksiBengkelCreate(
                tanggal=transaksi.tanggal,
                customer_id=transaksi.customer_id,
                nama_customer=transaksi.nama_customer,
                nomor_plat=transaksi.nomor_plat,
                jenis_kendaraan=transaksi.jenis_kendaraan,
                kategori=transaksi.kategori,
                muatan_id=transaksi.muatan_id,
                armada_id=transaksi.armada_id,
                mobil_id=transaksi.mobil_id,
                detail_parts=[
                    DetailPartCreate(
                        spare_part_id=detail.spare_part_id,
                        qty=detail.qty,
                        harga_jual=detail.harga_jual,
                    )
                    for detail in transaksi.detail_parts
                ],
                detail_services=[
                    DetailServiceCreate(
                        nama_jasa=detail.nama_jasa,
                        deskripsi=detail.deskripsi,
                        harga=detail.harga,
                        qty=detail.qty,
                    )
                    for detail in transaksi.detail_services
                ],
                diskon=transaksi.diskon,
                tampilkan_diskon_struk=bool(getattr(transaksi, "tampilkan_diskon_struk", True)),
                metode_bayar=transaksi.metode_bayar,
                jumlah_bayar=transaksi.jumlah_bayar,
                payments=[],
                status_pengerjaan=status,
                catatan=transaksi.catatan,
            )
            return self.update(transaksi_id, data, user_id=user_id)

        transaksi.status_pengerjaan = status
        
        self.db.commit()
        self.db.refresh(transaksi)
        self._emit_change(transaksi, "status_updated")
        return transaksi

    def void_transaction(self, transaksi_id: int, alasan: str) -> bool:
        """Void a transaction and restore stock. Alasan wajib dan disimpan di transaksi.

        Note: Should only be used for recent transactions.
        """
        try:
            transaksi = self.get_by_id(transaksi_id)

            # 0. Check if already cancelled to prevent double stock restoration
            if transaksi.status_bayar == PaymentStatus.BATAL:
                return True

            PeriodePostingService(self.db).pastikan_terbuka(transaksi.tanggal, "Nota tidak bisa dibatalkan")

            # 1. Restore spare part stock (lock rows to prevent concurrent race)
            for detail in transaksi.detail_parts:
                spare_part = (
                    self.db.query(SparePart)
                    .filter(SparePart.id == detail.spare_part_id)
                    .with_for_update()
                    .first()
                )
                if spare_part and not is_always_ready_stock(spare_part.stok):
                    spare_part.stok += detail.qty

            # 1b. Remove revaluation releases realized by this transaction
            self.db.query(SparePartRevaluationRelease).filter(
                SparePartRevaluationRelease.transaksi_id == transaksi_id
            ).delete(synchronize_session=False)

            # 2. Void related Piutang (external + internal unit transfers)
            piutang_rows = (
                self.db.query(PiutangUsaha)
                .filter(
                    PiutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                    PiutangUsaha.sumber.in_([
                        PiutangSource.BENGKEL,
                        PiutangSource.JASA_ANGKUT,
                        PiutangSource.JUAL_BELI_MOBIL,
                    ]),
                )
                .all()
            )

            # 3. Delete related KasBank entries (Financial Balance)
            self.db.query(KasBank).filter(
                KasBank.nomor_referensi == transaksi.nomor_transaksi,
                KasBank.sumber.in_([
                    KasBankSource.BENGKEL,
                    KasBankSource.JASA_ANGKUT,
                    KasBankSource.JUAL_BELI_MOBIL,
                ]),
            ).delete(synchronize_session=False)
            # referensi_id tidak unik antar sumber (kas pembayaran piutang memakai
            # referensi_id = pembayaran.id). Dulu filter referensi_id saja ikut
            # menghapus kas pembayaran piutang lain yang id-nya sama (13 Okt 2026:
            # void BGL2610130004 id 31 menghapus kas retur 350.000 PTG2610050006).
            self.db.query(KasBank).filter(
                KasBank.referensi_id == transaksi.id,
                KasBank.nomor_referensi == transaksi.nomor_transaksi,
                KasBank.sumber == KasBankSource.BENGKEL,
            ).delete(synchronize_session=False)

            for piutang in piutang_rows:
                pembayaran_ids = [p.id for p in piutang.pembayaran]
                if pembayaran_ids:
                    self.db.query(KasBank).filter(
                        KasBank.referensi_id.in_(pembayaran_ids),
                        KasBank.nomor_referensi == piutang.nomor_piutang,
                        or_(KasBank.sumber == KasBankSource.PIUTANG, KasBank.sumber == KasBankSource.BENGKEL)
                    ).delete(synchronize_session=False)

                piutang.status = PiutangStatus.BATAL
                piutang.sisa_piutang = Decimal("0")

            # 4. Void related Hutang (Internal)
            hutang_rows = (
                self.db.query(HutangUsaha)
                .filter(
                    HutangUsaha.nomor_referensi == transaksi.nomor_transaksi,
                    HutangUsaha.is_internal == True,
                )
                .all()
            )
            for hutang in hutang_rows:
                hutang.status = HutangStatus.BATAL
                hutang.sisa_hutang = Decimal("0")

            # 5. Remove linked costs (Mobil & Jasa Angkut)
            self.db.query(MobilPartService).filter(
                MobilPartService.catatan.like(f"%{transaksi.nomor_transaksi}%")
            ).delete(synchronize_session=False)

            self.db.query(JasaAngkutPartService).filter(
                JasaAngkutPartService.catatan.like(f"%{transaksi.nomor_transaksi}%")
            ).delete(synchronize_session=False)

            # 6. VOID Transaction instead of deleting
            transaksi.status_pengerjaan = WorkshopStatus.BATAL
            transaksi.status_bayar = PaymentStatus.BATAL
            transaksi.alasan_batal = alasan

            self.db.commit()

            from app.services.kas_bank_service import KasBankService
            KasBankService(self.db).rebuild_balances()

            self._emit_change(transaksi, "voided")

            return True
        except Exception:
            self.db.rollback()
            raise


    def get_by_customer(
        self,
        customer_id: int,
        limit: int = 10,
    ) -> List[TransaksiPenjualanBengkel]:
        """Get recent transactions for a customer."""
        return (
            self.db.query(TransaksiPenjualanBengkel)
            .filter(TransaksiPenjualanBengkel.customer_id == customer_id)
            .order_by(TransaksiPenjualanBengkel.tanggal.desc())
            .limit(limit)
            .all()
        )
