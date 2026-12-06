---
tags: [tpm, keuangan, rekonsiliasi, bengkel]
date: 2026-12-06
module: keuangan
status: in-progress
agent: hermes
---

# TPM — Rekonsiliasi November 2026

⬅️ [[TPM - Hub|Kembali ke Hub]] · Lihat juga [[TPM - Aturan Bisnis & Invariant]] · [[Rancangan Posting Bulanan]] · [[TPM - Modul Bengkel]]

Basis periode: **tanggal input baris** (`detail.created_at`), bukan tanggal nota — sesuai permintaan pemilik.

## Angka kunci

| Sumber | Laba sebelum prive |
|---|---|
| Buku `KEUANGAN TPM NEW- 301126.xlsx` | 53.945.701,70 |
| Aplikasi apa adanya | 53.256.421 |
| Aplikasi setelah HPP part copotan diisi | 52.068.325 |

Selisih buku vs aplikasi apa adanya: **689.280,70** (bengkel 684.081 + 0,07 + bunga BCA 5.199,63).

## Penyebab selisih

1. **HPP part copotan kosong** — 26 baris (19 nota) `harga_beli = 0`, nilai jual 2.176.000. Diisi basis 54,6% → HPP +1.188.096, laba turun ke 52.068.325.
2. **Buku melebihkan laba** — 29 baris HPP 0 (nilai jual 2.202.000).
3. **Buku tidak menulis 41 baris** yang ada di aplikasi (nilai 3.706.100).
4. **Baris jasa ditulis generik** dengan nilai beda (3.233.000 lebih besar di buku).
5. **Beban unit beda** 299.667.
6. **Bunga BCA belum ada di aplikasi** 5.199,63.

## Penandaan buku (495 baris, per tanggal input)

| Status | Baris | Nilai buku |
|---|---|---|
| COCOK | 456 | 85.269.000 |
| NILAI BEDA | 15 | 6.303.000 |
| NOPOL/UNIT BEDA | 14 | 3.480.000 |
| PERIODE BEDA | 10 | 370.000 |
| TIDAK ADA DI APP | 0 | 0 |
| HPP buku 0 (tanda tambahan) | 29 | 2.202.000 |
| ADA DI APP, TIDAK DITULIS DI BUKU | 41 | 3.706.100 |

Artefak: `KEUANGAN-TPM-NOV-2026-dengan-komentar.xlsx` (kolom M–R + tooltip + 4 sheet penjelas).

## Masalah nota konsolidasi

- `BGL2612040002` — `induk_nomor` kosong, tanpa catatan, tanggal 4 Des, 78 baris: Okt 47 (12.676.500) · Nov 27 (4.120.000) · Des 4 (375.000). Bukan produk alur normal; hasil gabung manual.
- `BGL2611260007` — sudah nota tambahan dari `BGL2610060004`, tetapi 3 barisnya masih ber-input Okt (122.000).

Penyelesaian memakai jalur resmi, bukan SQL: `backend/scripts/pindah_baris_ke_nota_tambahan.py` (baris dipindah, bukan dijual ulang; stok & HPP historis dipertahankan; piutang/hutang internal + part mobil ikut).

Dry-run (0 baris dilewati):

- Okt: 47 baris · penjualan 12.676.500 · HPP 10.905.199 → grand total nota induk 17.171.500 → 4.495.000
- Nov: 27 baris · penjualan 4.120.000 · HPP 3.481.135 → 17.171.500 → 13.051.500

CSV siap: `data/pindah_BGL2612040002_2026-10.csv`, `data/pindah_BGL2612040002_2026-11.csv`. **Belum di-`--apply`** (menunggu persetujuan; mengubah angka Okt & Nov).

## Status DB

Kondisi sekarang = **sebelum koreksi** (restore dari dump 22:14): HPP November 62.936.376, 26 baris HPP 0, `SPR-018` aktif, laba aplikasi 53.256.421.

Backup:

- `/mnt/ams-drive/backups/tpm/tpm_db-pre-koreksi-20261206-221433.sql.gz`
- `/mnt/ams-drive/backups/tpm/tpm_db-post-koreksi-20261206-223642.sql.gz` (HPP terisi, master digabung, laba 52.068.325)

## Langkah berikut

- [ ] Putuskan: `--apply` pindah baris Okt + Nov, atau Oktober saja
- [ ] Putuskan `BGL2611260007`: biarkan (buku mencatat di Nov) atau pindah 3 baris ke Okt
- [ ] Ganti lembar November buku dengan laporan aplikasi (PDF `LabaRugi_November_2026`) agar satu sumber angka
- [ ] Opsional: guardrail di `transaksi_bengkel_service.py` — tolak nota bertanggal beda bulan dari bulan berjalan
- [ ] Ulangi isi HPP part copotan (backup post-koreksi masih ada) bila disetujui