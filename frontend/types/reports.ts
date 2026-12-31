export interface KasJenisDetail {
    jenis: string;
    saldo: number;
}

export interface KasArusJenis {
    jenis: string;
    masuk: number;
    keluar: number;
    net: number;
}

export interface NeracaAset {
    kas_tunai: number;
    kas_bank: number;
    unit_cash: number;
    unit_details?: Record<string, number>;
    kas_jenis_details?: KasJenisDetail[];
    total_kas_bank: number;
    piutang_lainnya: number;
    piutang_mobil: number;
    piutang_part_mobil: number;
    piutang_jasa_angkut: number;
    piutang_karyawan: number;
    piutang_usaha: number;
    total_piutang: number;
    persediaan_sparepart: number;
    stok_mobil: number;
    stok_mobil_detail?: Array<{
        id: number;
        nama: string;
        harga_beli: number;
        biaya_persiapan: number;
        perbaikan_external: number;
        perbaikan_internal: number;
        total: number;
    }>;
    total_aktiva_lancar: number;
}

export interface NeracaAsetTetap {
    total_aktiva_tetap: number;
    detail_aset: Array<{
        kode: string;
        nama: string;
        harga_beli: number;
        nilai_buku?: number;
        akumulasi_penyusutan?: number;
        penyusutan_per_bulan?: number;
        sumber_aset?: string;
    }>;
    akumulasi_penyusutan?: number;
    beban_penyusutan_periode?: number;
}

export interface NeracaModal {
    setoran_modal: number;
    setoran_modal_kas: number;
    modal_non_kas: number;
    modal_persediaan: number;
    modal_stok_mobil: number;
    modal_aset_tetap: number;
    laba_ditahan: number;
    penyesuaian_harga_beli_sparepart?: number;
    koreksi_stok_sparepart?: number;
    prive: number;
    /** Pengambilan/pengembalian modal kumulatif (bukan prive). */
    pengambilan_modal?: number;
    total_modal: number;
    selisih_modal?: number;
    modal_komponen?: number;
    equity_identity?: number;
}

export interface NeracaHutang {
    hutang_part: number;
    hutang_mobil: number;
    hutang_investor: number;
    hutang_lainnya: number;
    hutang_jasa_angkut?: number;
    hutang_internal?: number;
    uang_muka_penjualan?: number;
    hutang_gaji?: number;
    piutang_booking?: number;
    total_hutang: number;
}

export interface UnitPerformanceDetail {
    id: number;
    label: string;
    laba: number;
    pendapatan?: number;
    biaya?: number;
    harga_jual?: number;
    total_modal?: number;
}

export interface UnitBreakdown {
    total_laba_kotor?: number;
    total_laba_tpm: number;
    details?: UnitPerformanceDetail[];
}

export interface NeracaReport {
    aktiva_lancar: NeracaAset;
    aktiva_tetap: NeracaAsetTetap;
    total_aktiva: number;
    modal: NeracaModal;
    hutang: NeracaHutang;
    total_pasiva: number;
    is_balanced: boolean;
    selisih: number;
    cross_validation: {
        equity_from_components: number;
        equity_from_identity: number;
        selisih_equity: number;
        retained_earnings: number;
        laba_bersih_from_base: number;
        piutang_internal?: number;
        hutang_internal?: number;
        selisih_internal?: number;
        mismatches?: Array<{
            ref: string;
            gap: number;
            piutang: number;
            hutang: number;
        }>;
    };
    info?: {
        units: {
            bengkel: UnitBreakdown;
            jasa_angkut: UnitBreakdown;
            mobil: UnitBreakdown;
        };
    };
}

export interface LabaRugiUnit {
    revenue: number;
    hpp: number;
    laba_kotor: number;
    laba_penyesuaian_harga_beli?: number;
    beban_operasional: number;
    beban_gaji?: number;
    beban_lembur?: number;
    beban_umum?: number;
    maintenance?: number;
    sharing_investor?: number;
    pendapatan_lainnya?: number;
    dana_penalti?: number;
    laba_bersih: number;
}

export interface LabaRugiReport {
    kas_per_jenis?: KasArusJenis[];
    summary: {
        total_revenue: number;
        total_hpp: number;
        total_laba_kotor: number;
        /** Σ pengurang laba kotor seluruh unit (bukan overhead pusat). */
        total_beban_operasional: number;
        /** Overhead pusat saja. */
        total_beban_umum: number;
        internal_elimination?: number;
        internal_profit_elimination?: number;
        beban_penyusutan?: number;
        laba_pelepasan_aset?: number;
        penjualan_aset?: number;
        hpp_aset_terjual?: number;
        laba_operasional: number;
        prive: number;
        laba_bersih: number;
    };
    units: {
        bengkel: LabaRugiUnit;
        jasa_angkut: LabaRugiUnit;
        mobil: LabaRugiUnit;
    };
    bengkel_details?: {
        total_parts: number;
        total_jasa: number;
        total_diskon: number;
        total_subtotal: number;
    };
    mobil_details?: {
        total_biaya_bengkel?: number;
        total_biaya_bengkel_all?: number;
        total_biaya_bengkel_unsold?: number;
        total_biaya_persiapan?: number;
        biaya_bengkel?: number;
        bengkel_per_mobil?: Record<string, number>;
    };
}

export interface CapitalReport {
    modal_awal: number;
    penambahan?: {
        setoran_modal: number;
        laba_ditahan_pra_saldo_awal?: number;
        penyesuaian_backdate_non_impor?: number;
        penyesuaian_harga_beli_sparepart?: number;
        /** Selisih stok opname (edit stok Master Data), Δqty × harga beli. */
        koreksi_stok_sparepart?: number;
        investor_funding?: number;
        modal_non_kas?: {
            total: number;
            aset_tetap?: number;
            stok_part?: number;
            stok_mobil?: number;
            details?: any[];
        };
        laba_kotor?: {
            total: number;
            mobil: number;
            ja: number;
            bengkel: number;
            investor: number;
        };
        stok_mobil_baru?: {
            total: number;
            harga_beli: number;
            prep: number;
            workshop: number;
        };
        eliminasi_internal?: number;
        eliminasi_profit_internal?: number;
        penyesuaian?: number;
    };
    pengurangan?: {
        prive: number;
        pengembalian_modal: number;
        pembayaran_investor: number;
        beban_operasional?: {
            total: number;
            umum: number;
            bengkel: number;
            mobil: number;
            ja: {
                total: number;
                unit: number;
                armada: number;
                trip: number;
                repairs: number;
            };
            gaji_lembur: number;
        };
        alokasi_stok?: {
            total: number;
            harga_beli: number;
            sparepart: number;
            prep: number;
            workshop: number;
        };
        eliminasi_internal?: number;
        eliminasi_profit_internal?: number;
        penyesuaian?: number;
        total: number;
    };
    modal_akhir: number;
    info?: {
        laba_bengkel: number;
        laba_mobil: number;
        laba_investor: number;
        /** Diskon penjualan bengkel (sudah dipotong di laba_bersih / laba_kotor). */
        diskon_penjualan_bengkel?: number;
        laba_jasa_angkut: number;
        laba_usaha?: number;
        overhead_gaji: number;
        eliminasi_internal?: number;
        eliminasi_profit_internal?: number;
        laba_bersih: number;
        /** Laba operasional (sebelum prive) — komponen aliran ekuitas. */
        laba_operasional?: number;
        /** Laba kumulatif sejak posisi pembuka s/d sehari sebelum tanggal_dari. */
        laba_ditahan_sebelumnya?: number;
        /** Setoran − prive − pengembalian modal sejak posisi pembuka s/d sehari sebelum tanggal_dari. */
        mutasi_modal_sebelumnya?: number;
        units: {
            bengkel: UnitBreakdown;
            jasa_angkut: UnitBreakdown;
            mobil: UnitBreakdown;
        };
        aset?: {
            kas_bank: number;
            kas_jenis_details?: KasJenisDetail[];
            stok_mobil: {
                total: number;
                unit_hanya?: number;
                biaya_persiapan?: number;
                perbaikan_external?: number;
                perbaikan_internal?: number;
            };
            stok_part: number;
            piutang: { total: number; breakdown?: Record<string, number> };
            hutang: { total: number; breakdown?: Record<string, number> };
        };
        uang_muka_penjualan?: number;
        piutang_booking?: number;
        validasi?: {
            modal_teoritis?: number;
            modal_aktual?: number;
            selisih?: number;
            status: string;
            penyesuaian?: number;
        };
    };
    selisih?: number;
    is_balanced?: boolean;
    laba_ditahan_periode?: number;
    /**
     * Laba kumulatif sejak posisi pembuka s/d sehari sebelum tanggal_dari.
     * Penyeimbang: laba periode (laba_ditahan_periode) kini hanya periode
     * filter agar sama dengan Laba Rugi; sisanya masuk baris ini.
     */
    laba_ditahan_sebelumnya?: number;
    /** Setoran − prive − pengembalian modal sejak posisi pembuka s/d sehari sebelum tanggal_dari. */
    mutasi_modal_sebelumnya?: number;
    /** Terisi bila periode berakhir sebelum saldo awal — angka semuanya nol. */
    catatan?: string;
    saldo_awal_date?: string;
    /** Tanggal snapshot modal_awal (anchor). Pakai untuk drill Modal Awal. */
    modal_awal_as_of?: string;
    /**
     * Aktivitas non-impor hari anchor yang dikeluarkan dari modal_awal dan
     * dipindah ke baris mutasi (laba/setoran). Non-nol hanya bila ada transaksi
     * bertanggal tepat di hari saldo awal.
     */
    modal_awal_penyesuaian?: number;
    /** Transaksi non-impor bertanggal sebelum saldo awal (audit baris Penyesuaian Transaksi Backdate). */
    backdate_detail?: {
        sebelum: string;
        jumlah: number;
        net_kas: number;
        items: { tanggal: string; jenis: string | null; tipe: string | null; nominal: number; keterangan: string }[];
    };
    /**
     * Tanggal mulai perhitungan mutasi (= posisi pembuka/beku). Bila lebih besar
     * dari tanggal_dari filter, angka laba di sini kumulatif sejak tanggal itu —
     * tak akan sama dengan Laba Rugi periode yang sama.
     */
    modal_awal_flow_dari?: string;
}
