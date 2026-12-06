---
tags: [tpm, hub, index]
date: 2026-12-06
status: tetap
agent: manual
---

# TPM — Hub

Titik masuk dokumentasi vault TPM. Semua catatan lama yang dulu menaut `CLAUDE` sekarang
menaut ke sini, karena berkas AI (`CLAUDE.md`, `AGENTS.md`, `.codex/`) sudah dihapus dari
repo dan di-ignore oleh commit `789c61ed chore: ignore and remove AI files from tracking`.

## Aturan & acuan

- [[TPM - Aturan Bisnis & Invariant]] — 42 invarian keuangan/operasional; wajib dicek sebelum ubah logika uang
- [[Rancangan Posting Bulanan]] — rancangan opsi B (nota tambahan), sudah diimplementasi
- [[TPM - Arsitektur & Setup]] — stack, deploy Coolify, hardware printer
- [[TPM - Konvensi Sesi & Pencarian]] — cara mencatat sesi dan mencari riwayat

## Modul

- [[TPM - Modul Bengkel]] — antrian, SPK, nota, stok sparepart
- [[TPM - Modul Keuangan]] — kas/bank, piutang, hutang, laporan
- [[TPM - Modul Mobil]] — jual beli unit, modal unit, biaya perbaikan
- [[TPM - Modul Angkut]] — muatan, setoran, bagi hasil
- [[TPM - Modul SDM]] — absensi, gaji, kasbon, slip

## Rekonsiliasi & catatan kerja

- [[TPM - Rekonsiliasi November 2026]] — selisih buku vs aplikasi, penandaan 495 baris, masalah nota konsolidasi
- [[TPM - Catatan Revisi]] — daftar revisi aplikasi dan statusnya
- [[TPM - Log Pengembangan]] — indeks sesi pengembangan
- [[TPM - Agent Workflow (RTK-Codex)]] — alur kerja agent

## Struktur

- `Sessions/` — catatan per sesi (`YYYY-MM-DD HHMM - Judul`)
- `Templates/TPM Session Template.md` — templat sesi baru
- `docs/` — rancangan dan dokumen teknis
