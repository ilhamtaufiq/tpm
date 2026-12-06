---
tags: [tpm, revisi, catatan, roadmap]
---

# TPM — Catatan Revisi Aplikasi

Sumber: dokumen *Revisi aplikasi TPM* (22 poin). Catatan ini merangkum hasil analisis kode, status tiap poin, dan rencana pengerjaan.

⬅️ [[TPM - Hub|Kembali ke Hub]]

## Status Ringkas

| Status | Jumlah | Poin |
|---|---|---|
| Selesai (Fase 1, belum di-commit) | 10 | 4, 5, 7, 10, 12, 13, 14, 16, 17, 18, 21 (sebagian) |
| Perbaikan lanjutan (di luar 22 poin) | 3 | 2 (sheet pengguna), 9 (posisi search), FAB tambah user |
| Perlu keterangan | 3 | 3, 19, 21 (transaksi hilang, perlu contoh) |
| Fase 2 (menengah) | 4 | 6, 8, 11, 20 selesai. 21 (transaksi hilang) perlu contoh |
| Fase 3 (besar) | 3 | 1, 15, 22 selesai dengan asumsi (lihat bagian Fase 3) |

Catatan: poin 7 dan 10 sama-sama soal tambah supplier saat input pembelian part, jadi dikerjakan bersama di Fase 1.

## Fase 1: Perbaikan Cepat (branch `claude/revisi-fase1`)

Branch dibuat dari `origin/main`. Perubahan belum di-commit.

- **4. Fokus pencarian part:** `SearchBox` di `frontend/app/bengkel/transaksi/index.tsx` menerima `autoFocus`. Dipasang di sheet part, servis, dan transaksi lama.
- **5. Urutan filter piutang dan hutang:** Semua, Belum Bayar, Belum Lunas, Lunas. Di hutang, BELUM_LUNAS = Belum Bayar dan SEBAGIAN = Belum Lunas. Badge detail hutang disamakan.
- **7 dan 10. Tambah supplier saat input pembelian:** tombol "Daftarkan Supplier Baru" di `components/ui/MasterDataSelector.tsx`.
- **12. Link struk langsung tampil:** `backend/app/api/v1/short_link.py` memindahkan redirect ke `<head>` dan menghapus teks "Membuka struk...". Tag OG tetap ada.
- **13. Urutan filter supir dan armada:** Semua, Aktif, Non-Aktif.
- **14. Tambah supir dan armada:** tombol berlabel di bawah filter, di `frontend/app/jasa-angkut/{supir,armada}/index.tsx`.
- **16. Aksi Cepat:** dipindah ke bawah filter periode di `frontend/app/(tabs)/finance.tsx`, judulnya dihapus.
- **17. Keyboard tertutup saat mencari antrian:** `frontend/app/bengkel/queue.tsx` memakai `keepPreviousData`. Sebelumnya skeleton menggantikan `FlatList`, sehingga input ter-unmount.
- **18. Nama grup laporan:** "Operasional & Jasa" menjadi "Bengkel & Jasa Angkut" di `frontend/app/laporan/index.tsx`.
- **21. Status transaksi bengkel di riwayat:** `backend/app/api/v1/dashboard.py` memakai `status_bayar`, bukan `status_pengerjaan`. Sebelumnya transaksi yang belum bayar tampil LUNAS.

Verifikasi: typecheck frontend bersih. Backend 174 lolos, 10 dilewati.

## Fase 2: Fitur Menengah (branch `claude/revisi-fase1`, belum di-commit)

- **6. Kirim rincian piutang dan hutang:** tombol "Kirim Rincian" di layar detail per nama (`frontend/app/finance/piutang-nama.tsx` dan `hutang-nama.tsx`). Pesan dibangun di `frontend/utils/rincianNama.ts`: per struk berisi nomor, tanggal, nominal, status, riwayat bayar, tanggal pelunasan, dan sisa. Dibagikan lewat `Share` sehingga bisa ke WhatsApp atau aplikasi lain. Belum ada link publik.
- **8. Tanggal otomatis hari ini dan ikon ubah tanggal:** `DatePicker` punya prop `autoToday` (mengisi hari ini bila kosong) dan ikon "Ubah" yang selalu terlihat di samping tanggal. `autoToday` dipasang di 11 pemakai (pembelian part, pengeluaran, kasbon, piutang, hutang, pencairan investor, muatan, mobil, dan asset).
- **11. Riwayat tampil di tanggal edit:** muatan kini memakai `updated_at` di `GET /dashboard/recent-activity`. Entri kas tidak diubah (lihat catatan teknis).
- **20. Ekspor PDF laporan:** sudah ada di semua laporan lewat `ReportExportSheet` dan `printReportHTML`. Tidak ada perubahan kode. Catatan: di laporan non-inti, Preview dan PDF memakai fungsi yang sama.
- **21 (lanjutan). Transaksi yang hilang dari riwayat:** belum bisa dipastikan. Beranda memakai `useRecentActivity(5)` sehingga hanya 5 entri, dan riwayat memakai limit 100 dengan filter sumber. Perlu contoh transaksi konkret (nomor, layar, dan filter yang dipakai).

## Catatan Teknis Fase 2

- `updated_at` berubah setiap kali baris kas diperbarui, termasuk saat saldo dihitung ulang (`rebuild_balances` dan pembatalan keuangan). Karena itu entri kas belum dipakai untuk urutan tanggal, supaya saldo ulang tidak mengangkat banyak transaksi lama ke atas riwayat.
- MariaDB lokal sering mati di sesi ini. Kalau tes gagal dengan `Can't connect ... mysqld.sock`, jalankan `service mariadb start` lalu ulang.

## Fase 3: Fitur Besar (branch `claude/revisi-fase1`, belum di-commit)

- **1. Tema ciri khas TPM (tiga warna):** `frontend/store/useUIStore.ts`. Default sekarang biru (`#023C69`), abu (`#64748B`), dan putih (permukaan `#FFFFFF`). Palet lama disimpan sebagai "TPM Klasik".
- **15. Kwitansi penjualan mobil:** `GET /penjualan-mobil/{id}/faktur.pdf` (A5 landscape, reportlab, `services/faktur_mobil_service.py`). Berisi nomor, pembeli, data mobil, harga, DP, sisa, terbilang, tanda tangan pembeli dan penjual, logo, dan label "Materai Rp10.000" (teks, tanpa bingkai). Tombol "Kwitansi PDF" ada di detail unit (`components/MobilDetail.tsx`). Di web dibuka di tab baru, di native dibagikan. Isi, kop, dan ruang materai masih default. Belum memakai data kop dari pengaturan cetak.
- **22. Tema dan pengaturan di server:** tema tersimpan di `system_settings` (`theme_config`) lewat `PUT /settings`, dan dimuat setelah login (`app/_layout.tsx`). Admin yang mengubah tema, semua pengguna mengikuti.

Asumsi yang diambil tanpa jawaban dari Anda:
- Tema berlaku untuk seluruh perusahaan, bukan per pengguna.
- Isi faktur: data transaksi, terbilang, dan tanda tangan. Tidak ada rekening atau catatan tambahan.

## Perlu Keterangan

- **3. Fitur scan barang.** Scanner sudah dipakai di lima layar. Perlu tahu scan untuk apa, di layar mana, dan apakah ini bug atau fitur baru.
- **19. Rincian laporan tidak bisa dibuka.** Di kode, setiap baris punya handler. Perlu laporan mana, filter apa, apa yang terjadi, dan platform (app atau web).

## Piutang & Hutang Pusat (revisi lanjutan)

- **Total per struk = total per nama:** total di kedua tampilan dihitung dari grup per nama. Summary (jumlah tab) dengan `exclude_internal=true` dihitung dari jumlah `sisa_piutang` dan ikut mengecualikan internal dan BATAL. Tes: `tests/test_total_piutang_konsisten.py`.
- **Filter unit:** grup dan detail per nama ikut scope unit role, sama seperti daftar per struk.
- **Sumber menu dan keterangan saat input:** ditampilkan di detail per struk (piutang dan hutang) dan di kartu struk Per Nama. Detail per nama sekarang mengirim `sumber`, `unit`, `nomor_referensi`, `catatan`, dan riwayat bayar.
- **Filter status di Per Nama:** Semua, Belum Bayar, Belum Lunas, Lunas. Nama lolos jika punya struk dengan status itu. Total tidak ikut filter.
- **Belum dicek di web atau perangkat.** Tes backend lulus (182).

## Permintaan Lanjutan: Penamaan Piutang Per Unit dan Slip Gaji

- **Nama piutang/hutang dari transaksi unit diberi akhiran asal:** piutang bengkel jadi `Akas alam - Bengkel`, piutang internal jasa angkut jadi `Mang Usa - Jasa Angkut`, kreditur internal jadi `BENGKEL TPM - Jual Beli Mobil` / `BENGKEL TPM - Jasa Angkut`. Piutang pribadi yang diinput manual tetap memakai nama dari keterangan. Ganti nama customer ikut menjaga akhiran. Aturan: invariant 36 di `TPM - Aturan Bisnis & Invariant.md`. Tes: `tests/test_nama_piutang_transaksi.py`. Piutang/hutang lama belum diubah otomatis (perlu keputusan).
- **Slip gaji lintas minggu:** backend sudah mendukung periode Kamis s/d Rabu (preview dan bulk-range). Tes: `tests/test_slip_lintas_minggu.py`. Gejala "icon Proses tidak muncul" belum bisa direproduksi di data lokal. Perlu tanggal persis dan layar yang dilihat.
- **Tunai ke Pusat di pembayaran unit:** modal pembayaran piutang/hutang (`PaymentModal`) sudah menawarkan Tunai ke Pusat. Ditambahkan pilihan laci kas "Kas Pusat" (`KAS_UTAMA`) untuk tunai di transaksi bengkel (`frontend/app/bengkel/transaksi/index.tsx`, termasuk bagian tunai pada split), muatan (`frontend/app/jasa-angkut/muatan/form.tsx`), dan penjualan mobil (`frontend/components/MobilSalesForm.tsx`). Default tetap laci unit (Kas Bengkel / Kas Jasa Angkut / Kas Unit Mobil). Backend sudah membaca `kas_jenis` per item pembayaran. Tes: `tests/test_bengkel_tunai_kas_pilihan.py`. Form pengeluaran jasa angkut dan mobil sudah punya Tunai Pusat sebagai default. Belum diuji end-to-end di web untuk muatan dan penjualan mobil.
- **Filter laporan (hub):** kartu "Penjualan Bengkel" dan "Laporan Jasa Angkut" di hub laporan diganti jadi "Bengkel" dan "Jasa Angkut" (`frontend/app/laporan/index.tsx`). Judul halaman detail tidak diubah.
- **Akses cepat keuangan:** kotak "Akses cepat keuangan bengkel/mobil" di sheet Keuangan dihapus (`BengkelHomeContent.tsx`, `MobilHomeContent.tsx`). Posisi menu di atas filter periode belum dipastikan karena layar filter periode yang dimaksud belum ketemu.
- **Pencarian part:** fokus otomatis ke kolom "Cari sparepart..." sudah diuji di web (`SearchBox` dengan `focus()`). Mengetik beberapa huruf di web tidak kehilangan fokus. Perilaku keyboard di perangkat belum diuji.
- **Filter aktif/non-aktif supir dan armada:** urutan Semua, Aktif, Non-Aktif sudah sesuai di kode (`frontend/app/jasa-angkut/supir/index.tsx`, `armada/index.tsx`).
- **Ekspor PDF laporan:** opsi PDF muncul di 10 laporan hub (laba rugi, neraca, perubahan modal, pembelian sparepart, penjualan bengkel, pembelian mobil, penjualan mobil, jasa angkut, arus kas akun, stok sparepart). Isi file PDF belum diperiksa satu per satu.
- **Riwayat dashboard "Semua" (`backend/app/api/v1/dashboard.py`, `/dashboard/recent-activity`):** sebelumnya 100 item teratas dari gabungan semua sumber, sehingga kas Jasa Angkut yang ramai mendorong keluar transaksi bengkel. Sekarang tiap grup (bengkel, jasa angkut, mobil, SDM, pusat) dapat jatah `limit` item terbaru, lalu digabung dan diurutkan. Absensi karyawan ditambahkan ke "Semua" (sumber `ABSENSI`, nominal 0). Slip gaji dan kasbon yang belum punya entri kas juga ikut di "Semua". Hanya laporan riwayat, tidak mengubah jurnal kas. Tes: `tests/test_riwayat_semua_grup.py`. Catatan: absensi tampil dengan nominal "- Rp0" karena tipe item finansial. Perlu tampilan khusus bila diinginkan.
- **Persediaan bulan belum terjadi (neraca):** untuk tanggal setelah hari ini, `persediaan_sparepart` dibuat 0 (`backend/app/services/reports/neraca_service.py`). Sisi modal memakai variabel yang sama, jadi neraca tetap seimbang. Tes: `tests/test_neraca_bulan_depan.py`. Bulan yang sudah terjadi tidak berubah.
- **Verifikasi dengan salinan dump produksi (`tpm_20261031`):** diimpor ke database terpisah `tpm_uji_prod` (collation MySQL 8 diganti ke MariaDB). Hasil: feed "Semua" memuat semua grup (409 item), neraca seimbang, dan salah satu tes persediaan (`test_stock_mobil_part_audit`) memang salah karena tidak mengecualikan part Always Ready (stok 999.999). Dua hal diperbaiki dari temuan ini: slip gaji di feed memakai kolom `gaji_bersih`, bukan `thp` yang tidak ada (bug yang saya buat di batch ini). Beberapa tes masih mengasumsikan database kosong (saldo absolut, total minggu tertentu), jadi gagal di salinan produksi. Itu isolasi tes, bukan bug produk. Suite di dev DB: 230 passed.
- **Riwayat per menu unit:** sudah memuat pengeluaran unit dan entri kas per sumber unit (`useUnitWalletHistory`). Koreksi dari pengecekan sebelumnya: bagian ini tidak gagal.
- **Jual Beli Mobil: Terbooking kosong padahal chip 1:** daftar memfilter `tanggal_masuk` dengan periode, sedangkan chip tidak. Sekarang Terbooking dan Tersedia tampil tanpa periode (status saat ini). Terjual difilter menurut `tanggal_terjual` (`backend/app/services/mobil_service.py`, `frontend/app/mobil/MobilHomeContent.tsx`). Tes: `tests/test_mobil_list_periode.py`.
- **Backup & Restore (`/settings/backup`):** dicek fungsinya di API: buat, daftar, unduh, hapus, dan restore dengan password benar (diuji di salinan produksi) berjalan. Password salah ditolak (401). Layout diperbaiki: kartu System Backup dibuat dua baris (judul di atas, tombol upload dan BACKUP SEKARANG di bawah), dan daftar tidak tertutup tab bar. Diperiksa di 420px dan 1280px.
- **Beban operasional per periode (poin 20, invarian 38):** Perubahan Modal sekarang menampilkan beban per periode. Di data produksi (dump 31 Oktober, diimpor bersih): Oktober Rp29.194.944, November dan Desember Rp0. `is_balanced` tetap.
- **Penyesuaian backdate −Rp112.000:** sama di semua periode, jadi selisih kumulatif yang sudah ada sebelumnya. Bukan dari periode. Neraca akhir Oktober dan Perubahan Modal cocok (Rp2.370.433.241,03). Sumbernya belum diketahui; kas dan pengeluaran yang diperiksa tidak menunjukkan selisih. Perlu konfirmasi pemilik data. Catatan: angka −Rp29 juta yang sempat terlihat ternyata dari data sisa tes yang dijalankan di salinan produksi, bukan dari data asli.
- **Uji backup terbaru (`tpm_20261106_224923`):** diimpor bersih ke salinan sekali pakai. Suite penuh: 240 passed. Terbooking (MBL-007) tampil tanpa periode. Riwayat "Semua" memuat semua grup. Persediaan Desember 0, neraca seimbang. Perubahan modal: beban Oktober Rp35,3 juta, November Rp3,7 juta, Desember Rp0. Selisih backdate +Rp1,01 juta, konstan di semua periode, masih menunggu konfirmasi sumbernya.
- **Penyesuaian backdate Rp1.008.865 (backup 6 Nov) ditelusuri:** Rp691.200 dari retur pembelian yang tidak digulung balik di rumus stok historis, dan Rp1.034.700 dari 6 part yang dibuat sesudah saldo awal dengan stok awal tanpa jejak (terbesar LAKOP SASIS Rp840.500). Keduanya diperbaiki di kode (invarian 39). Data lama di produksi perlu `python scripts/fix_stok_awal_part.py` lalu `--apply`. Di salinan uji, sesudah perbaikan selisihnya tinggal −Rp25.835 (dari aproksimasi revaluasi harga stok lama). Koreksi stok dan penyesuaian harga beli di Perubahan Modal kini juga per periode (Desember 0).
- **Feedback terbaru (7 Nov):** diperbaiki: (a) status BELUM LUNAS sempat tampil LUNAS di riwayat, daftar, dan detail (`includes('LUNAS')` ikut cocok dengan BELUM_LUNAS); (b) edit part/jasa transaksi bengkel kini memperbarui `updated_at`, sehingga riwayat menampilkan tanggal edit; (c) daftar scan kamera bisa digulir dan menampilkan semua item; (d) pembelian part: panel "Item dipilih" dengan +/− di atas katalog, dan kolom pencarian langsung fokus; (e) absensi per tanggal memakai kalender, bukan kotak teks; (f) filter SDM di riwayat memuat absensi. Belum: cari part di edit transaksi (sudah diurutkan relevansi, perlu contoh), poin 11 (rename data import dan transaksi lama), poin 12 (link rincian kumulatif per nama), poin 17 (menunggu keputusan Pak Ujang).
- **Tes isolasi:** tes pembatalan, gaji, dan audit persediaan memakai selisih atau pembanding dari data yang ada, bukan nilai absolut. Suite penuh di salinan produksi: 239 passed. Di dev DB: 234 passed.
- **Poin 10 (nama piutang JB mobil):** belum diubah. Dokumen hanya memberi contoh `AKAS ALAM-BENGKEL`. Bentuk nama untuk JB Mobil perlu contoh dari pengguna.

## Perbaikan Lanjutan (di luar 22 poin)

- **2. Sheet edit pengguna:** `frontend/app/settings/users.tsx`. Penyebab: sheet gorhom crash saat dibuka (`_WORKLET is not defined` di animasi reanimated, di web). Diganti Modal biasa (`BottomSheetContainer`), dan tombol Simpan dipindah ke header form. Diuji di web: edit, simpan, dan sheet tertutup berhasil. Belum diuji di perangkat.
- **9. Posisi search part/supplier:** `frontend/app/bengkel/purchase/create.tsx`. Toggle "Mulai isi dari" tetap tampil dan terkunci setelah ada item atau supplier. Kolom search pindah ke bawah toggle. Belum diuji di perangkat.
- **FAB tambah user:** tombol "Tambah user" di layar Pengguna dibuat lingkaran (FAB), posisi sama dengan FAB di layar lain. Diuji di web: tampil dan membuka form.

## Pembatalan Keuangan (fitur tambahan)

- Biaya operasional, kasbon/piutang, kasbon karyawan, dan transfer kas bisa dibatalkan dengan alasan wajib. Tidak ada hapus fisik. Jurnal dibalik dan tercatat di Riwayat Pembatalan.
- Ada di branch `claude/pembatalan-keuangan`, PR #135. Migrasi `d4e6f8a0b2c3`.
- Cara pakai dan aturannya: invariant 35 di `TPM - Aturan Bisnis & Invariant.md`.

## Catatan Teknis

- Beberapa file sumber memakai CRLF. Saat mengedit dengan skrip, pastikan line ending tidak berubah, karena diff bisa membengkak.
- Migrasi `d4e6f8a0b2c3` (pembatalan keuangan) harus dijalankan di server sebelum deploy.
- Uji web lokal: setelah mengedit, jalankan Metro dengan `--clear` dan pastikan bundle memuat perubahan. Beberapa perubahan tidak terdeteksi tanpa restart.
- Dependensi (`nativewind`, `react-native-css-interop`, `react-native-worklets`) tidak diubah. Sempat dicoba, tapi tidak perlu.

⬅️ [[TPM - Hub|Kembali ke Hub]]

## Poin 11 dan 12: Penamaan Data Lama dan Rincian Per Nama (7 Nov)

- **Poin 11 (rename):** dikonfirmasi berlaku juga untuk saldo awal impor. Skrip `backend/scripts/rename_piutang_hutang_lama.py` merapikan piutang dan hutang lama (invarian 41). Jalankan `python scripts/rename_piutang_hutang_lama.py` untuk melihat daftar (dry-run), lalu tambahkan `--apply` untuk menyimpan.
- **Poin 12 (link rincian per nama):** dikonfirmasi sesuai rekomendasi. Tombol Kirim Rincian di Piutang Per Nama dan Hutang Per Nama sekarang membagikan link pendek ke halaman rincian: semua struk, nominal, sisa, dan status (invarian 40). Halaman dibaca langsung dari server dan mengikuti scope unit.
- Tes: `tests/test_rincian_nama.py`, `tests/test_rename_piutang_hutang_lama.py`.

## Cari Part di Edit Transaksi Bengkel (data produksi 2026-11-06)

- Penyebab: hasil server (`/spare-parts`) mencocokkan tiap kata secara terpisah, tetapi filter di layar edit (`app/bengkel/transaksi/index.tsx`) mencari frasa utuh. Contoh: "BAUD NO" menampilkan 21 hasil dari server, tetapi layar hanya menampilkan 2 (`BAUD AS RINO ...` hilang karena "RINO" memuat "NO").
- Perbaikan: filter klien sekarang mensyaratkan setiap kata cocok (AND), sama dengan server. Item yang sudah dipilih tetap tampil di atas.
- Verifikasi: 533 query dari nama part di dump produksi; hasil server yang hilang di klien turun dari 112 query menjadi 0.

## Cari Item Tambahan di Edit Transaksi Bengkel (BGL2610060005)

- Penyebab: saat mencari, item yang sudah ada di transaksi selalu didahulukan, sehingga item baru yang cocok turun ke bawah. Transaksi BGL2610060005 punya 30 item sparepart. Pencarian "baud" menaruh 6 item lama di atas item baru yang lebih cocok. Pencarian "paku" menaruh 3 item lama di atas 3 item baru yang lebih cocok. Daftar servis juga mengurutkan item terpilih di atas dan sisanya alfabet, bukan berdasarkan kecocokan.
- Perbaikan: saat mencari, hasil diurutkan dulu berdasarkan kecocokan (awalan nama atau kode lebih dulu). Item yang sudah dipilih hanya turun pada skor yang sama. Filter sparepart tidak lagi meloloskan item terpilih yang tidak cocok dengan pencarian.
- Simulasi dengan data produksi: item baru yang paling cocok sekarang selalu di posisi pertama.
- Lanjutan: di mode edit, daftar "Sparepart Transaksi Ini" (semua item lama) tetap tampil di atas hasil pencarian. Sekarang daftar itu disembunyikan selama kolom pencarian berisi teks, sehingga yang tampil hanya item yang cocok.


## Input Nominal Biaya Operasional Terhapus Berantakan

- Penyebab: input nominal memformat ulang teks setiap ketik. Setelah satu digit dihapus dari `100.000`, teks menjadi `100.00`, dan `formatNumber` membacanya sebagai angka desimal API lalu membuang `.00`. Akibatnya backspace berikutnya menghapus banyak digit sekaligus.
- Perbaikan: input dibersihkan dari selain angka (`replace(/\D/g, '')`) sebelum diformat. Dipasang di Catat Biaya Operasional (kas unit dan Keuangan Pusat, termasuk baris split pembayaran), serta form biaya lainnya di Bengkel, Mobil, Jasa Angkut (ArmadaDetail), dan MobilCostForm.
- Verifikasi: di web, `100.000` dihapus satu per satu menjadi `10.000`, `1.000`, `100`, `10`, `1`, `0`. Nilai tersimpan tidak berubah, hanya cara input yang diperbaiki.
- Perluasan: pola yang sama dipasang di semua input nominal yang diketik (piutang, hutang, pencairan investor, mutasi kas, pembelian dan penjualan bengkel, penjualan dan pembelian mobil, jasa angkut, master data, SDM, slip gaji, dan form pembayaran). Tombol isi otomatis dari hasil hitung tidak diubah.

## Urutan Part Input, Posisi Saat Cari, dan Hutang DP Beli Mobil

- Urutan part input (transaksi bengkel dan struk): item dari transaksi yang sudah ada diberi nomor urut 1, 2, 3, sedangkan item baru memakai counter global yang mulai dari 1 lagi. Nomor keduanya bisa sama, jadi item baru bisa terselip di tengah. Sekarang item yang dimuat memakai counter yang sama dengan item baru.
- Cari part: urutan hasil tidak lagi bergantung pada part yang sudah dipilih. Sebelumnya part terpilih pindah ke atas atau ke bawah saat diklik atau qty-nya diubah. Sekarang urutan hanya dari kecocokan teks lalu abjad. Diuji di web: part tetap di posisinya setelah dipilih dan setelah tombol `+`.
- Hutang sisa DP beli mobil: hutang sumber PEMBELIAN_MOBIL dibuat tanpa unit, sehingga tidak muncul di menu Keuangan JB Mobil (filter `unit === JUAL_BELI_MOBIL`). Sekarang dibuat dengan unit JUAL_BELI_MOBIL. Hutang lama diisi dengan `scripts/isi_unit_hutang_pembelian_mobil.py` (dry-run default, `--apply` untuk simpan). Tes: `tests/test_mobil_dp_hutang_unit.py`.
- Cari servis: sama seperti part, urutan hasil tidak lagi bergantung pada servis yang dipilih. Di mode tanpa pencarian, daftar tetap abjad dan servis yang dipilih tidak pindah ke atas. Diuji di web: urutan tetap setelah satu servis dipilih.

## Riwayat Tidak Berubah Setelah Edit Transaksi Bengkel

- Penyebab: feed riwayat (`recent_activity`) hanya dimuat ulang oleh mutasi muatan dan kas. Mutasi transaksi bengkel (buat, edit, pembayaran, status, batal) tidak me-refresh feed itu, sehingga item yang baru diedit tetap tampil dengan urutan dan waktu lama sampai cache basi (30 detik atau lebih).
- Perbaikan: kelima mutasi transaksi bengkel kini juga me-refresh `recent_activity`.
- Backend sudah benar: item bengkel memakai `updated_at` (waktu edit terakhir). Tes end-to-end: `tests/test_riwayat_edit_bengkel_terbaru.py`.
- Catatan: riwayat kas di beranda bengkel hanya mencatat arus kas, jadi edit transaksi tidak muncul di sana. Edit muncul di tab Riwayat.

## Laporan Diskon Bengkel

- Halaman baru: Laporan → Bengkel & Jasa Angkut → Diskon (`frontend/app/laporan/diskon.tsx`). Filter periode harian, bulanan, tahunan, dan kategori (Bengkel, Jual Beli Mobil, Jasa Angkut).
- Statistik: total diskon, jumlah transaksi berdiskon, rata-rata per transaksi, dan persentase dari subtotal. Ada juga rincian per kategori.
- Daftar: setiap transaksi berdiskon dengan nomor, tanggal, nama, kategori, status, subtotal, diskon (nominal dan persen), dan total.
- API: `GET /transaksi-bengkel/diskon?tanggal_dari&tanggal_sampai&kategori`. Hanya membaca data. Transaksi yang dibatalkan tidak ikut.
- Tes: `tests/test_laporan_diskon_bengkel.py`.
- Layout laporan diskon disamakan dengan laporan bengkel (header dengan tombol export, statistik, filter periode, daftar nota).
- Export: menu Preview, Cetak, dan Download PDF, seperti laporan lain. Preview tampil di dalam aplikasi.
- Kartu transaksi berdiskon bisa diklik. Detail sheet menampilkan customer, plat, tanggal, status, daftar sparepart dan jasa servis, serta subtotal, diskon, dan total.

## Slip Gaji: Hari Gajian per Karyawan dan Proses Kapan Saja

- Karyawan punya hari gajian: `SABTU` (default, periode Senin s/d Sabtu) atau `KAMIS` (periode Kamis s/d Rabu). Diatur di form karyawan. Kolom baru `karyawan.hari_gajian` (migrasi `a7c1e2d4f6b8`).
- Generate Semua dan Proses tidak lagi dibatasi selesainya periode. Periode yang sedang berjalan bisa diproses kapan saja, dengan absensi yang sudah ada. Absensi yang sudah masuk slip tetap terkunci (untuk mengubahnya, hapus slip yang belum dibayar dulu).
- Karyawan Kamis dihitung dengan periode Kamis s/d Rabu yang berakhir tepat sebelum Sabtu periode yang dipilih. Generate Semua membuat slip per periode.
- Tes: `tests/test_hari_gajian_karyawan.py`, `tests/test_gaji_akrual.py` (periode berjalan boleh dibuat).

## Hapus Biaya Lainnya per Armada/Mobil Tidak Terhubung ke Neraca

- Penyebab: biaya lainnya per mobil disimpan dua kali (baris `mobil_biaya_lainnya` dan `pengeluaran_bengkel` plus kas). Catatan baris `mobil_biaya_lainnya` hanya berisi `ID Pengeluaran: <id>`, sedangkan fungsi hapus mencari format lama `|<nomor>`. Akibatnya baris ledger dan kas tidak ikut terhapus, dan neraca tetap menghitungnya.
- Perbaikan: nomor transaksi diambil dari baris `pengeluaran_bengkel` yang ID-nya ada di catatan, lalu baris ledger dan kas dengan nomor itu dihapus. Format lama tetap didukung.
- Tes: `tests/test_hapus_biaya_mobil_ledger.py` (gagal di kode lama, lolos setelah perbaikan).
- Skrip pembersih sisa lama: `backend/scripts/bersihkan_biaya_mobil_yatim.py`. Dry-run default menampilkan kandidat (pengeluaran mobil tanpa pasangan `mobil_biaya_lainnya`). `--apply` hanya menghapus nomor transaksi yang disebutkan di `--nomor`, dan menolak nomor yang bukan kandidat. Tes: `tests/test_bersihkan_biaya_mobil_yatim.py`.

## Retur Pembelian: Opsi Jadikan Piutang ke Supplier

- Sebelumnya, retur pembelian yang masih punya hutang terbuka selalu memotong hutang dulu. Pilihan piutang hanya muncul untuk sisa setelah hutang, sehingga tidak ada cara untuk mencatat seluruh nilai retur sebagai piutang.
- Sekarang di modal retur ada pilihan **"Jadikan piutang ke supplier"**. Seluruh nilai retur menjadi piutang (`piutang_usaha`, sumber LAINNYA, dengan referensi nomor retur), hutang pembelian tidak dipotong, dan tidak ada kas yang keluar. Batalkan retur akan membatalkan piutang itu.
- API: `ReturPembelianCreate.sebagai_piutang_semua` (default `false`, perilaku lama tetap).
- Tes: `tests/test_retur_pembelian_spare_part.py::test_retur_sebagai_piutang_semua_tanpa_potong_hutang`.

## Posting Bulanan dan Nota Tambahan (selaras Excel)

- Masalah: item yang diinput di bulan N pada nota bertanggal bulan N-1 ikut laporan bulan N-1 di aplikasi, sedangkan Excel memasukkannya ke bulan N (diketik di blok minggu bulan N). Contoh November 2026: 114 baris part dari 7 nota Oktober (penjualan Rp17.740.500, HPP Rp14.679.952) dihitung Excel di November, sehingga laba kotor bengkel Excel Rp30.627.342 vs aplikasi Rp27.566.794 (selisih Rp3.060.548).
- Perilaku baru: tabel `periode_posting` dan halaman Keuangan > Posting Bulanan. Bulan yang diposting terkunci untuk nota bengkel; penambahan item pada nota di bulan terkunci otomatis menjadi nota tambahan di bulan berjalan (kolom baru `transaksi_penjualan_bengkel.induk_nomor`, migrasi `b3d5f7a9c1e2`). Laporan tidak diubah, karena nota tambahan hanyalah nota biasa di periode terbuka.
- Verifikasi (salinan database dump 25 Nov, 87 baris Oktober dipindah ke nota tambahan November lewat skrip): stok total dan Σ grand_total/HPP nota tidak berubah; Neraca 30 Nov identik dan seimbang (total aktiva Rp2.744.267.031, laba ditahan Rp180.232.681); Neraca 31 Okt seimbang; laba kotor bengkel Oktober Rp58.102.101 menjadi Rp55.852.188, November Rp27.566.794 menjadi Rp29.816.707. Sisa selisih ke Excel Rp810.635 berasal dari 27 baris Excel yang tidak ditemukan atau tidak cocok di nota asal (lihat rincian di lampiran analisa).
- Skrip data lama: `backend/scripts/pindah_baris_ke_nota_tambahan.py` (dry-run default, `--apply` untuk simpan). Baris yang tidak cocok dilewati dan dilaporkan. Jalankan sebelum memposting Oktober.
- Catatan: Alat Perbaikan Data tidak ikut dikunci. Pembayaran/cicilan tidak dikunci.
- Tes: `backend/tests/test_periode_posting.py`. Rancangan: `docs/Rancangan Posting Bulanan.md`.
