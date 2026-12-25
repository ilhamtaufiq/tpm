"""Koreksi laba_tpm/laba_investor transaksi BATAL hasil VOID penjualan lunas

Revision ID: 20261225_120000_koreksi_laba_void
Revises: 20261211_170000_tiket_lampiran
Create Date: 2026-12-25 12:00:00

Laporan laba rugi menjumlahkan laba_tpm transaksi BATAL sebagai pendapatan
penalti pembatalan booking. cancel_sale (VOID penjualan lunas) sebelumnya
mempertahankan laba_tpm/laba_investor lama, sehingga laba penjualan lama
terhitung lagi sebagai penalti (kasus MBL2611300001: Rp69.606.000 di
Desember 2026). Pembatalan booking yang sah menolkan harga_jual, jadi baris
BATAL dengan harga_jual > 0 adalah hasil VOID penjualan lunas.

Migrasi ini menolkan laba_tpm/laba_investor baris tersebut dan mencatat nilai
lamanya ke kolom catatan. Idempoten: baris yang sudah nol tidak disentuh.
updated_at dipertahankan eksplisit agar periode laporan lain tidak bergeser
(query penalti memakai date(updated_at)).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "20261225_120000_koreksi_laba_void"
down_revision: Union[str, None] = "20261211_170000_tiket_lampiran"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE transaksi_penjualan_mobil
            SET catatan = CONCAT(
                    COALESCE(NULLIF(TRIM(catatan), ''), 'DIBATALKAN'),
                    ' | Koreksi penalti VOID - Laba TPM lama: ', laba_tpm,
                    ', Laba investor lama: ', laba_investor
                ),
                laba_tpm = 0,
                laba_investor = 0,
                updated_at = updated_at
            WHERE status_bayar = 'BATAL'
              AND harga_jual > 0
              AND (laba_tpm <> 0 OR laba_investor <> 0)
            """
        )
    )


def downgrade() -> None:
    # Koreksi data satu arah: nilai lama tersimpan di kolom catatan dan di
    # pembatalan_keuangan, tidak dipulihkan otomatis.
    pass
