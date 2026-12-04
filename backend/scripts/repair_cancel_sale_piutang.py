#!/usr/bin/env python3
"""Perbaiki pembatalan penjualan mobil yang hanya membalik DP nota (bug <= 4 Des 2026).

`cancel_sale` lama hanya membalik jurnal bernomor nota (`MBL...`). Cicilan yang
dibayar lewat piutang tercatat dengan nomor piutang (`PTG...`), sehingga:
- kas cicilan tidak dibalik / tidak dihitung sebagai uang yang harus direfund;
- `PiutangUsaha` tetap LUNAS dan riwayat cicilannya masih dihitung laporan;
- tidak ada baris audit di `pembatalan_keuangan`.

Skrip ini idempoten: menghitung sisa uang yang masih dipegang (masuk - keluar
atas nomor nota + nomor piutang), lalu menuntaskan pembatalan.

Pemakaian:
  python -m scripts.repair_cancel_sale_piutang MBL2611160001
  python -m scripts.repair_cancel_sale_piutang MBL2611160001 --apply --mode HUTANG
  python -m scripts.repair_cancel_sale_piutang MBL2611160001 --apply --mode LANGSUNG \
      --metode TRANSFER --kas BANK_UTAMA
"""

import argparse
from decimal import Decimal

from app.database.connection import SessionLocal
from app.models.keuangan import HutangUsaha, KasBank, PiutangUsaha
from app.models.mobil import TransaksiPenjualanMobil
from app.models.pembatalan_keuangan import PembatalanKeuangan
from app.services.kas_bank_integration import create_kas_entry
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.utils.constants import (
    HutangSource,
    HutangStatus,
    KasBankJenis,
    KasBankSource,
    KasBankType,
    PaymentMethod,
    PaymentStatus,
    PiutangSource,
    PiutangStatus,
)
from app.utils.helpers import get_jakarta_date, get_jakarta_now


def _net_uang_diterima(db, nomor_nota: str, nomor_piutang: str | None) -> Decimal:
    refs = [nomor_nota] + ([nomor_piutang] if nomor_piutang else [])
    rows = db.query(KasBank).filter(KasBank.nomor_referensi.in_(refs)).all()
    return sum(
        (k.nominal if k.tipe == KasBankType.MASUK else -k.nominal for k in rows),
        Decimal("0"),
    )


def repair(
    nomor_nota: str,
    mode: str,
    metode: PaymentMethod,
    kas_jenis: KasBankJenis | None,
    alasan: str,
    user_id: int | None,
    apply: bool,
) -> None:
    db = SessionLocal()
    try:
        transaksi = (
            db.query(TransaksiPenjualanMobil)
            .filter(TransaksiPenjualanMobil.nomor_transaksi == nomor_nota)
            .first()
        )
        if not transaksi:
            print(f"Transaksi {nomor_nota} tidak ditemukan.")
            return
        if transaksi.status_bayar != PaymentStatus.BATAL:
            print(
                f"Transaksi {nomor_nota} masih {transaksi.status_bayar}. "
                "Batalkan dulu lewat menu Pembatalan Penjualan; skrip ini hanya merapikan pembatalan yang sudah terjadi."
            )
            return

        piutang = (
            db.query(PiutangUsaha)
            .filter(
                PiutangUsaha.nomor_referensi == nomor_nota,
                PiutangUsaha.sumber == PiutangSource.JUAL_BELI_MOBIL,
            )
            .order_by(PiutangUsaha.id.desc())
            .first()
        )
        net = _net_uang_diterima(db, nomor_nota, piutang.nomor_piutang if piutang else None)

        print(f"Nota        : {nomor_nota} (status {transaksi.status_bayar})")
        print(f"Pembeli     : {transaksi.nama_pembeli}")
        print(f"Piutang     : {piutang.nomor_piutang if piutang else '-'} "
              f"({piutang.status if piutang else '-'}, sisa {piutang.sisa_piutang if piutang else '-'})")
        print(f"Uang dipegang (masuk - keluar): {net}")
        print(f"Mode        : {mode}")

        if not piutang:
            print("Tidak ada piutang penjualan mobil untuk nota ini; tidak ada yang diperbaiki.")
            return
        if piutang.status == PiutangStatus.BATAL and net <= 0:
            print("Piutang sudah BATAL dan tidak ada uang tersisa; sudah beres.")
            return

        if not apply:
            print("\nMode kering. Tambahkan --apply untuk menulis perubahan.")
            return

        # 1. Tuntaskan uang pembeli.
        if net > 0 and mode == "HUTANG":
            sudah = (
                db.query(HutangUsaha)
                .filter(
                    HutangUsaha.nomor_referensi == nomor_nota,
                    HutangUsaha.sumber == HutangSource.UANG_MUKA_PENJUALAN,
                    HutangUsaha.status != HutangStatus.BATAL,
                )
                .first()
            )
            if sudah:
                print(f"Hutang refund sudah ada: {sudah.nomor_hutang} ({sudah.sisa_hutang}).")
            else:
                db.add(HutangUsaha(
                    nomor_hutang=PenjualanMobilService(db)._generate_nomor_hutang(),
                    tanggal=get_jakarta_date(),
                    sumber=HutangSource.UANG_MUKA_PENJUALAN,
                    unit=KasBankSource.JUAL_BELI_MOBIL,
                    referensi_id=transaksi.id,
                    nomor_referensi=nomor_nota,
                    nama_kreditur=transaksi.nama_pembeli,
                    telepon_kreditur=transaksi.telepon_pembeli,
                    alamat_kreditur=transaksi.alamat_pembeli,
                    nominal_hutang=net,
                    total_dibayar=Decimal("0"),
                    sisa_hutang=net,
                    status=HutangStatus.BELUM_LUNAS,
                    catatan=f"Refund penjualan dibatalkan {nomor_nota}. {alasan}".strip(),
                    created_by=user_id,
                ))
                print(f"Hutang refund dibuat: {net}")
        elif net > 0 and mode == "LANGSUNG":
            jurnal = create_kas_entry(
                db=db,
                tanggal=get_jakarta_date(),
                tipe=KasBankType.KELUAR,
                nominal=net,
                sumber=KasBankSource.JUAL_BELI_MOBIL,
                metode_bayar=metode,
                referensi_id=transaksi.id,
                nomor_referensi=nomor_nota,
                keterangan=f"[VOID] Pembatalan penjualan mobil {nomor_nota}: refund sisa uang pembeli",
                kas_jenis=kas_jenis,
                user_id=user_id,
                allow_negative=True,
                commit=False,
            )
            print(f"Kas refund keluar: {jurnal.nomor_transaksi} ({net})")
        elif net < 0:
            print(f"Uang sudah dikembalikan melebihi penerimaan ({net}); tidak ada refund baru.")

        # 2. Piutang ikut batal.
        piutang.status = PiutangStatus.BATAL
        piutang.sisa_piutang = Decimal("0")
        piutang.catatan = f"Penjualan dibatalkan {nomor_nota}. {alasan}".strip()

        # 3. Audit.
        ada_audit = (
            db.query(PembatalanKeuangan)
            .filter(
                PembatalanKeuangan.jenis == "PENJUALAN_MOBIL",
                PembatalanKeuangan.nomor_dokumen == nomor_nota,
            )
            .first()
        )
        if not ada_audit:
            db.add(PembatalanKeuangan(
                jenis="PENJUALAN_MOBIL",
                nomor_dokumen=nomor_nota,
                dokumen_id=transaksi.id,
                ringkasan=f"Pembatalan penjualan mobil {transaksi.nama_pembeli or ''}".strip(),
                nominal=net,
                alasan=alasan,
                kas_nomor=None,
                dibatalkan_at=get_jakarta_now().replace(tzinfo=None),
                dibatalkan_by=user_id,
            ))

        db.commit()
        print("Selesai: piutang BATAL, audit dicatat, uang pembeli dituntaskan.")
    finally:
        db.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("nomor_nota", help="Nomor nota penjualan mobil, mis. MBL2611160001")
    parser.add_argument("--apply", action="store_true", help="Tulis perubahan (default: mode kering)")
    parser.add_argument("--mode", choices=["HUTANG", "LANGSUNG"], default="HUTANG",
                        help="HUTANG: sisa uang jadi hutang refund. LANGSUNG: kas keluar sekarang.")
    parser.add_argument("--metode", choices=[m.value for m in (PaymentMethod.TUNAI, PaymentMethod.TRANSFER)],
                        default=PaymentMethod.TRANSFER.value, help="Metode refund untuk mode LANGSUNG")
    parser.add_argument("--kas", choices=[j.name for j in KasBankJenis], default=None,
                        help="Akun kas/bank refund untuk mode LANGSUNG")
    parser.add_argument("--alasan", default="Perbaikan pembatalan penjualan: cicilan piutang belum dibalik")
    parser.add_argument("--user-id", type=int, default=None)
    args = parser.parse_args()

    repair(
        nomor_nota=args.nomor_nota,
        mode=args.mode,
        metode=PaymentMethod(args.metode),
        kas_jenis=KasBankJenis[args.kas] if args.kas else None,
        alasan=args.alasan,
        user_id=args.user_id,
        apply=args.apply,
    )


if __name__ == "__main__":
    main()
