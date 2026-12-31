import { format } from 'date-fns/format';
import { startOfMonth } from 'date-fns/startOfMonth';
import { startOfYear } from 'date-fns/startOfYear';
import { id as localeID } from 'date-fns/locale/id';
import { formatCurrency } from './format';
import { NeracaReport, LabaRugiReport, CapitalReport } from '../types/reports';

/**
 * Shared CSS for all reports to ensure consistency
 */
const reportStyles = `
    body { font-family: 'Helvetica', sans-serif; font-size: 10.5px; color: #1e293b; padding: 40px 35px; line-height: 1.4; background-color: #fff; }
    .header { text-align: center; border-bottom: 2.5px solid #4f46e5; padding-bottom: 20px; margin-bottom: 25px; }
    .title { font-size: 20px; font-weight: 800; color: #1e293b; text-transform: uppercase; margin-bottom: 5px; letter-spacing: 1px; }
    .subtitle { font-size: 13px; color: #4f46e5; font-weight: 600; margin-bottom: 3px; }
    .date { font-size: 11px; color: #64748b; }
    
    table { width: 100%; border-collapse: collapse; margin-bottom: 25px; }
    th, td { padding: 10px 8px; text-align: left; border-bottom: 1px solid #f1f5f9; }
    
    .amount { text-align: right; font-family: 'Courier New', monospace; font-weight: 700; font-size: 11.5px; }
    .section-title { background-color: #f8fafc; font-weight: 800; color: #4f46e5; text-transform: uppercase; font-size: 10.5px; letter-spacing: 1.5px; border-top: 1.5px solid #e2e8f0; }
    .unit-header { background-color: #4f46e5; color: #ffffff; font-weight: 800; padding: 12px 10px; font-size: 11px; }
    .total-row { font-weight: 800; background-color: #f1f5f9; color: #1e293b; border-top: 2px solid #cbd5e1; }
    .grand-total { font-weight: 800; background-color: #1e293b; color: #ffffff; font-size: 13px; }
    
    .sub-item { color: #64748b; padding-left: 25px; font-size: 9.5px; font-style: italic; }
    .negative { color: #e11d48; }
    .positive { color: #059669; }
    
    .footer { margin-top: 40px; padding-top: 15px; border-top: 1px solid #f1f5f9; font-size: 9px; color: #94a3b8; text-align: center; font-style: italic; }
    
    .recap-box { border-radius: 12px; padding: 20px; background-color: #0f172a; color: #ffffff; margin-top: 30px; }
    .recap-title { font-weight: 900; font-size: 14px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 10px; margin-bottom: 15px; text-transform: uppercase; }

    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 20px; }
    .info-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 15px; background-color: #fafafa; }
    .info-card-title { font-weight: 800; font-size: 10px; color: #475569; text-transform: uppercase; margin-bottom: 10px; border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; }
    .info-row { display: flex; justify-content: space-between; margin-bottom: 5px; }
`;

const KAS_JENIS_LABELS: Record<string, string> = {
    CASH: 'Kas Tunai (Lama)',
    BANK_BCA: 'BCA (Lama)',
    BANK_MANDIRI: 'Mandiri (Lama)',
    BANK_BRI: 'BRI (Lama)',
    BANK_LAINNYA: 'Bank Lainnya (Lama)',
    KAS_UTAMA: 'Kas Kantor Utama',
    BANK_UTAMA: 'Bank Utama (BCA)',
    KAS_UNIT_BENGKEL: 'Bengkel (Cash)',
    KAS_UNIT_JASA_ANGKUT: 'Jasa Angkut (Cash)',
    KAS_UNIT_MOBIL: 'Mobil (Cash)',
};

const kasJenisLabel = (jenis: string) =>
    KAS_JENIS_LABELS[jenis] || jenis.replace(/_/g, ' ');

export const buildNeracaExportHtml = (data: NeracaReport, date: Date, filterType: string) => {
    const formattedDate = format(date, filterType === 'daily' ? 'd MMMM yyyy' : (filterType === 'monthly' ? 'MMMM yyyy' : 'yyyy'), { locale: localeID });
    const stockDetails = data.aktiva_lancar.stok_mobil_detail || [];
    const stockBreakdown = stockDetails.reduce((acc, item) => ({
        harga_beli: acc.harga_beli + Number(item.harga_beli || 0),
        biaya_persiapan: acc.biaya_persiapan + Number(item.biaya_persiapan || 0),
        perbaikan_external: acc.perbaikan_external + Number(item.perbaikan_external || 0),
        perbaikan_internal: acc.perbaikan_internal + Number(item.perbaikan_internal || 0),
    }), {
        harga_beli: 0,
        biaya_persiapan: 0,
        perbaikan_external: 0,
        perbaikan_internal: 0,
    });
    
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no" />
            <style>${reportStyles}</style>
        </head>
        <body>
            <div class="header">
                <div class="title">Laporan Neraca</div>
                <div class="subtitle">TIGA PUTRA MOTOR - FINANCIAL POSITION</div>
                <div class="date">Per Tanggal: ${formattedDate}</div>
            </div>

            <table>
                <tr class="unit-header"><td colspan="2">AKTIVA (ASSETS)</td></tr>
                <tr class="section-title"><td colspan="2">I. AKTIVA LANCAR</td></tr>
                <tr><td>Kas Tunai (Utama)</td><td class="amount">${formatCurrency(data.aktiva_lancar.kas_tunai)}</td></tr>
                <tr><td>Kas Bank</td><td class="amount">${formatCurrency(data.aktiva_lancar.kas_bank)}</td></tr>
                <tr><td>Piutang Usaha (Semua Unit)</td><td class="amount">${formatCurrency(data.aktiva_lancar.total_piutang)}</td></tr>
                ${data.cross_validation?.mismatches?.filter(m => m.piutang > 0).map(m => `
                <tr class="sub-item">
                    <td>Tagihan Perbaikan ke ${m.ref}</td>
                    <td class="amount">${formatCurrency(m.piutang)}</td>
                </tr>
                `).join('')}
                <tr><td>Persediaan Sparepart</td><td class="amount">${formatCurrency(data.aktiva_lancar.persediaan_sparepart)}</td></tr>
                <tr><td>Stok Unit Mobil (Inventory)</td><td class="amount">${formatCurrency(data.aktiva_lancar.stok_mobil)}</td></tr>
                ${(data.aktiva_lancar.stok_mobil || 0) > 0 ? `
                <tr class="sub-item"><td>Harga Beli Unit Mobil</td><td class="amount">${formatCurrency(stockBreakdown.harga_beli || data.aktiva_lancar.stok_mobil)}</td></tr>
                ${stockBreakdown.biaya_persiapan > 0 ? `<tr class="sub-item"><td>Biaya Persiapan</td><td class="amount">${formatCurrency(stockBreakdown.biaya_persiapan)}</td></tr>` : ''}
                ${stockBreakdown.perbaikan_external > 0 ? `<tr class="sub-item"><td>Perbaikan Eksternal</td><td class="amount">${formatCurrency(stockBreakdown.perbaikan_external)}</td></tr>` : ''}
                ${stockBreakdown.perbaikan_internal > 0 ? `<tr class="sub-item"><td>Perbaikan Internal Bengkel</td><td class="amount">${formatCurrency(stockBreakdown.perbaikan_internal)}</td></tr>` : ''}
                ` : ''}
                <tr class="total-row"><td>TOTAL AKTIVA LANCAR</td><td class="amount">${formatCurrency(data.aktiva_lancar.total_aktiva_lancar)}</td></tr>

                <tr class="section-title"><td colspan="2">II. AKTIVA TETAP</td></tr>
                ${data.aktiva_tetap.detail_aset.map(aset => `
                    <tr><td>${aset.nama}</td><td class="amount">${formatCurrency(aset.nilai_buku ?? aset.harga_beli)}</td></tr>
                `).join('')}
                <tr class="total-row"><td>TOTAL AKTIVA TETAP</td><td class="amount">${formatCurrency(data.aktiva_tetap.total_aktiva_tetap)}</td></tr>
                <tr class="grand-total"><td>TOTAL AKTIVA</td><td class="amount">${formatCurrency(data.total_aktiva)}</td></tr>
            </table>

            <table>
                <tr class="unit-header" style="background-color: #4338ca;"><td colspan="2">PASIVA (LIABILITIES & EQUITY)</td></tr>
                <tr class="section-title"><td colspan="2">I. KEWAJIBAN (HUTANG)</td></tr>
                <tr><td>Hutang Pembelian Mobil</td><td class="amount">${formatCurrency(data.hutang.hutang_mobil)}</td></tr>
                <tr><td>Hutang Pembelian Part</td><td class="amount">${formatCurrency(data.hutang.hutang_part)}</td></tr>
                <tr><td>Hutang Investor</td><td class="amount">${formatCurrency(data.hutang.hutang_investor)}</td></tr>
                <tr><td>Hutang Lainnya / Manual Unit</td><td class="amount">${formatCurrency(data.hutang.hutang_lainnya)}</td></tr>
                ${(data.hutang.hutang_jasa_angkut || 0) > 0 ? `<tr><td>Hutang Jasa Angkut</td><td class="amount">${formatCurrency(data.hutang.hutang_jasa_angkut || 0)}</td></tr>` : ''}
                ${(data.hutang.uang_muka_penjualan || 0) > 0 ? `<tr><td>Uang Muka Penjualan</td><td class="amount">${formatCurrency(data.hutang.uang_muka_penjualan || 0)}</td></tr>` : ''}
                ${(data.hutang.hutang_gaji || 0) > 0 ? `<tr><td>Hutang Gaji Karyawan</td><td class="amount">${formatCurrency(data.hutang.hutang_gaji || 0)}</td></tr>` : ''}
                ${(data.hutang.piutang_booking || 0) > 0 ? `<tr><td>Sisa Kewajiban Booking Mobil</td><td class="amount">${formatCurrency(data.hutang.piutang_booking || 0)}</td></tr>` : ''}
                ${(data.hutang.hutang_internal || 0) > 0 ? `<tr class="sub-item"><td>Info Hutang Internal Perbaikan Mobil</td><td class="amount">${formatCurrency(data.hutang.hutang_internal || 0)}</td></tr>` : ''}
                ${data.cross_validation?.mismatches?.filter(m => m.hutang > 0).map((m, idx) => `
                <tr><td>Hutang Perbaikan ke ${m.ref}</td><td class="amount">${formatCurrency(m.hutang)}</td></tr>
                `).join('')}
                <tr class="total-row"><td>TOTAL KEWAJIBAN</td><td class="amount">${formatCurrency(data.hutang.total_hutang)}</td></tr>

                <tr class="section-title"><td colspan="2">II. EKUITAS (MODAL)</td></tr>
                <tr><td>Setoran Modal Pemilik</td><td class="amount">${formatCurrency(data.modal.setoran_modal)}</td></tr>
                <tr><td>Laba Ditahan (Retained Earnings)</td><td class="amount">${formatCurrency(data.modal.laba_ditahan)}</td></tr>
                <tr><td>Penyesuaian Harga Beli Spare Part</td><td class="amount">${formatCurrency(data.modal.penyesuaian_harga_beli_sparepart)}</td></tr>
                <tr><td>Prive (Pengambilan Pemilik)</td><td class="amount negative">(${formatCurrency(data.modal.prive)})</td></tr>
                <tr class="total-row"><td>TOTAL EKUITAS</td><td class="amount">${formatCurrency(data.modal.total_modal)}</td></tr>
                <tr class="grand-total" style="background-color: #4338ca;"><td>TOTAL PASIVA</td><td class="amount">${formatCurrency(data.total_pasiva)}</td></tr>
            </table>

            <div class="footer">
                Laporan Neraca TPM Finance System<br/>
                Dicetak pada ${format(new Date(), 'dd MMMM yyyy HH:mm', { locale: localeID })}
            </div>
        </body>
        </html>
    `;
};

export const buildLabaRugiExportHtml = (data: LabaRugiReport, date: Date, filterType: string) => {
    const formattedDate = format(date, filterType === 'daily' ? 'd MMMM yyyy' : (filterType === 'monthly' ? 'MMMM yyyy' : 'yyyy'), { locale: localeID });
    const mobilRepairSold = Math.max(0, data.units.mobil.maintenance ?? data.mobil_details?.total_biaya_bengkel ?? data.mobil_details?.biaya_bengkel ?? 0);
    const mobilPrepSold = data.units.mobil.beban_operasional || 0;
    
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no" />
            <style>${reportStyles}</style>
        </head>
        <body>
            <div class="header">
                <div class="title">Laporan Laba Rugi</div>
                <div class="subtitle">BENGKEL TPM - ANALISA FINANSIAL</div>
                <div class="date">Periode: ${formattedDate}</div>
            </div>

            <table>
                <tr class="unit-header"><td colspan="2">UNIT BENGKEL & SPAREPART</td></tr>
                <tr class="section-title"><td colspan="2">I. PENDAPATAN</td></tr>
                <tr><td>Penjualan Sparepart (Retail)</td><td class="amount">${formatCurrency(data.bengkel_details?.total_parts || 0)}</td></tr>
                <tr><td>Jasa Servis & Bengkel</td><td class="amount">${formatCurrency(data.bengkel_details?.total_jasa || 0)}</td></tr>
                <tr><td>Diskon Penjualan</td><td class="amount negative">(${formatCurrency(data.bengkel_details?.total_diskon || 0)})</td></tr>
                <tr class="total-row"><td>TOTAL PENDAPATAN BENGKEL</td><td class="amount">${formatCurrency(data.units.bengkel.revenue)}</td></tr>

                <tr class="section-title"><td colspan="2">II. BEBAN POKOK (HPP)</td></tr>
                <tr><td>HPP Sparepart Terjual</td><td class="amount negative">(${formatCurrency(data.units.bengkel.hpp)})</td></tr>
                <tr class="total-row"><td>LABA KOTOR BENGKEL</td><td class="amount">${formatCurrency(data.units.bengkel.laba_kotor)}</td></tr>

                <tr class="section-title"><td colspan="2">III. BEBAN OPERASIONAL UNIT</td></tr>
                <tr><td>Beban Gaji Karyawan</td><td class="amount negative">(${formatCurrency(data.units.bengkel.beban_gaji || 0)})</td></tr>
                <tr><td>Beban Lembur Karyawan</td><td class="amount negative">(${formatCurrency(data.units.bengkel.beban_lembur || 0)})</td></tr>
                <tr><td>Beban Operasional Bengkel</td><td class="amount negative">(${formatCurrency(data.units.bengkel.beban_operasional)})</td></tr>
                <tr class="total-row" style="background-color: #f0fdf4;"><td>LABA BERSIH BENGKEL</td><td class="amount positive">${formatCurrency(data.units.bengkel.laba_bersih)}</td></tr>

                <tr style="height: 25px;"></tr>

                <tr class="unit-header" style="background-color: #059669;"><td colspan="2">UNIT JASA ANGKUT (LOGISTIC)</td></tr>
                <tr class="section-title"><td colspan="2">I. PENDAPATAN JASA</td></tr>
                <tr><td>Total Pendapatan Jasa (Gross)</td><td class="amount">${formatCurrency(data.units.jasa_angkut.revenue)}</td></tr>

                <tr class="section-title"><td colspan="2">II. BIAYA ARMADA & MAINTENANCE</td></tr>
                <tr><td>Biaya Operasional Trip (BBM, Tol, dll)</td><td class="amount negative">(${formatCurrency(data.units.jasa_angkut.beban_operasional)})</td></tr>
                <tr><td>Biaya Perbaikan & Maintenance</td><td class="amount negative">(${formatCurrency(data.units.jasa_angkut.maintenance || 0)})</td></tr>
                
                <tr class="section-title"><td colspan="2">III. BEBAN UMUM UNIT</td></tr>
                <tr><td>Beban Umum Jasa Angkut</td><td class="amount negative">(${formatCurrency(data.units.jasa_angkut.beban_umum || 0)})</td></tr>
                <tr class="total-row" style="background-color: #f0fdf4;"><td>LABA BERSIH JASA ANGKUT</td><td class="amount positive">${formatCurrency(data.units.jasa_angkut.laba_bersih)}</td></tr>

                <tr style="height: 25px;"></tr>

                <tr class="unit-header" style="background-color: #d97706;"><td colspan="2">UNIT JUAL BELI MOBIL</td></tr>
                <tr class="section-title"><td colspan="2">I. PENDAPATAN JUAL BELI</td></tr>
                <tr><td>Total Penjualan Unit Mobil</td><td class="amount">${formatCurrency(data.units.mobil.revenue)}</td></tr>
                ${(data.units.mobil.dana_penalti || data.units.mobil.pendapatan_lainnya || 0) > 0 ? `
                <tr class="section-title"><td colspan="2">DANA PENALTI</td></tr>
                <tr><td>Penalti Pembatalan Booking</td><td class="amount">${formatCurrency(data.units.mobil.dana_penalti || data.units.mobil.pendapatan_lainnya || 0)}</td></tr>` : ''}

                <tr class="section-title"><td colspan="2">II. BEBAN POKOK (HPP)</td></tr>
                <tr><td>Harga Beli Unit Mobil</td><td class="amount negative">(${formatCurrency(data.units.mobil.hpp)})</td></tr>
                <tr><td>Biaya Persiapan - Mobil Terjual</td><td class="amount negative">(${formatCurrency(mobilPrepSold)})</td></tr>
                <tr><td>Biaya Perbaikan Bengkel - Mobil Terjual</td><td class="amount negative">(${formatCurrency(mobilRepairSold)})</td></tr>

                <tr class="section-title"><td colspan="2">III. BAGI HASIL & UMUM</td></tr>
                ${(data.units.mobil.sharing_investor || 0) > 0 ? `<tr><td>Bagi Hasil Investor (Sharing)</td><td class="amount negative">(${formatCurrency(data.units.mobil.sharing_investor || 0)})</td></tr>` : ''}
                <tr><td>Beban Umum Unit Mobil</td><td class="amount negative">(${formatCurrency(data.units.mobil.beban_umum || 0)})</td></tr>
                <tr class="total-row" style="background-color: #f0fdf4;"><td>LABA BERSIH UNIT MOBIL</td><td class="amount positive">${formatCurrency(data.units.mobil.laba_bersih)}</td></tr>
            </table>

            <table>
                <tr class="unit-header" style="background-color: #023C69;"><td colspan="2">BEBAN OPERASIONAL PUSAT</td></tr>
                <tr><td>Biaya Operasional Pusat</td><td class="amount negative">(${formatCurrency((data.summary.total_beban_umum || 0) - (data.summary.beban_penyusutan || 0))})</td></tr>
                <tr><td>Biaya Penyusutan Asset Tetap</td><td class="amount negative">(${formatCurrency(data.summary.beban_penyusutan || 0)})</td></tr>
                <tr><td>Total Beban Operasional Pusat</td><td class="amount negative">(${formatCurrency(data.summary.total_beban_umum || 0)})</td></tr>
            </table>

            ${((data.summary.penjualan_aset || 0) !== 0 || (data.summary.hpp_aset_terjual || 0) !== 0) ? `
            <table>
                <tr class="unit-header" style="background-color: #023C69;"><td colspan="2">PENJUALAN ASSET TETAP</td></tr>
                <tr><td>Penjualan Asset Tetap</td><td class="amount">${formatCurrency(data.summary.penjualan_aset || 0)}</td></tr>
                <tr><td>HPP Nilai Asset Tetap</td><td class="amount negative">(${formatCurrency(data.summary.hpp_aset_terjual || 0)})</td></tr>
                <tr class="total-row"><td>${(data.summary.laba_pelepasan_aset || 0) >= 0 ? 'Laba' : 'Rugi'} Penjualan Asset Tetap</td><td class="amount ${(data.summary.laba_pelepasan_aset || 0) >= 0 ? 'positive' : 'negative'}">${formatCurrency(Math.abs(data.summary.laba_pelepasan_aset || 0))}</td></tr>
            </table>` : ''}

            <div class="recap-box">
                <div class="recap-title">REKAPITULASI FINANSIAL</div>
                <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                    <span>Laba Operasional Setelah Beban Pusat</span>
                    <span class="amount">${formatCurrency(data.summary.laba_operasional)}</span>
                </div>
                ${(data.summary.internal_profit_elimination || 0) > 0 ? `
                <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
                    <span>Info Laba Internal Mobil Belum Terjual</span>
                    <span class="amount">${formatCurrency(data.summary.internal_profit_elimination || 0)}</span>
                </div>` : ''}
                <div style="display: flex; justify-content: space-between; margin-bottom: 15px; padding-bottom: 10px; border-bottom: 1px solid rgba(255,255,255,0.1);">
                    <span>Pengambilan Prive Pemilik</span>
                    <span class="amount negative">(${formatCurrency(data.summary.prive)})</span>
                </div>
                <div style="display: flex; justify-content: space-between; font-size: 18px; font-weight: 900;">
                    <span>LABA BERSIH AKHIR (TPM)</span>
                    <span class="amount" style="color: #4ade80;">${formatCurrency(data.summary.laba_bersih)}</span>
                </div>
            </div>

            <div class="footer">
                Laporan Laba Rugi TPM Finance System<br/>
                Dicetak pada ${format(new Date(), 'dd MMMM yyyy HH:mm', { locale: localeID })}
            </div>
        </body>
        </html>
    `;
};

export const buildCapitalExportHtml = (data: CapitalReport, date: Date, filterType: string) => {
    const formattedDate = format(date, filterType === 'daily' ? 'd MMMM yyyy' : (filterType === 'monthly' ? 'MMMM yyyy' : 'yyyy'), { locale: localeID });
    // Mutasi modal dihitung kumulatif sejak posisi pembuka (modal awal beku) —
    // bila periode terpilih menjangkau sebelum itu, laba di dokumen ini BUKAN
    // laba periode terpilih dan tak akan sama dengan Laporan Laba Rugi.
    const periodeDari = format(
        filterType === 'daily' ? date : (filterType === 'monthly' ? startOfMonth(date) : startOfYear(date)),
        'yyyy-MM-dd'
    );
    const coversBeforeOpening = !!data.modal_awal_flow_dari && data.modal_awal_flow_dari > periodeDari;

    const modalAwal = data.modal_awal || 0;
    const setoranKas = data.penambahan?.setoran_modal || 0;
    const penyesuaianBackdateNonImpor = data.penambahan?.penyesuaian_backdate_non_impor || 0;
    const penyesuaianHargaBeli = data.penambahan?.penyesuaian_harga_beli_sparepart || 0;
    const koreksiStok = data.penambahan?.koreksi_stok_sparepart || 0;
    const backdateDetail = data.backdate_detail;
    const modalNonKas = data.penambahan?.modal_non_kas?.total || 0;
    const labaBersih = data.info?.laba_bersih ?? data.laba_ditahan_periode ?? 0;
    const diskonPenjualanBengkel = data.info?.diskon_penjualan_bengkel || 0;
    const prive = data.pengurangan?.prive || 0;
    const pengambilanModal = data.pengurangan?.pengembalian_modal || 0;
    const labaOperasional = data.info?.laba_operasional ?? (labaBersih + prive);
    // Laba kumulatif sejak posisi pembuka s/d sehari sebelum tanggal_dari —
    // penyeimbang karena labaOperasional kini hanya periode filter (= Laba Rugi).
    const labaDitahanSebelumnya = data.info?.laba_ditahan_sebelumnya ?? data.laba_ditahan_sebelumnya ?? 0;
    // Setoran − prive sejak posisi pembuka s/d sebelum tanggal_dari (setoran/prive di atas = periode filter).
    const mutasiModalSebelumnya = data.info?.mutasi_modal_sebelumnya ?? data.mutasi_modal_sebelumnya ?? 0;
    const modalAkhir = data.modal_akhir || 0;
    const perubahanBersih = setoranKas + penyesuaianBackdateNonImpor + penyesuaianHargaBeli + koreksiStok + modalNonKas + labaDitahanSebelumnya + mutasiModalSebelumnya + labaOperasional - prive - pengambilanModal;
    const expectedModalAkhirAliran = modalAwal + perubahanBersih;
    const validasi = data.info?.validasi;
    const expectedModalAkhir = validasi?.modal_teoritis ?? expectedModalAkhirAliran;

    const selisih = validasi?.selisih ?? data.selisih ?? (modalAkhir - expectedModalAkhir);
    const isBalanced = data.is_balanced ?? (Math.abs(selisih) < 100);

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no" />
            <style>${reportStyles}</style>
        </head>
        <body>
            <div class="header">
                <div class="title">Laporan Perubahan Ekuitas</div>
                <div class="subtitle">BENGKEL TPM - KONSOLIDASI</div>
                <div class="date">Periode: ${formattedDate}</div>
                ${data.catatan ? `<div class="date">${data.catatan}</div>` : ''}
            </div>

            <table>
                <tr class="section-title"><td colspan="2">A. MODAL AWAL</td></tr>
                <tr>
                    <td>Saldo Modal Awal</td>
                    <td class="amount">${formatCurrency(modalAwal)}</td>
                </tr>
                <tr>
                    <td>Penyesuaian Harga Beli Spare Part</td>
                    <td class="amount">${formatCurrency(penyesuaianHargaBeli)}</td>
                </tr>
                ${koreksiStok !== 0 ? `
                <tr>
                    <td>Koreksi Stok Opname Spare Part</td>
                    <td class="amount ${koreksiStok < 0 ? 'negative' : ''}">${koreksiStok < 0 ? `(${formatCurrency(Math.abs(koreksiStok))})` : formatCurrency(koreksiStok)}</td>
                </tr>` : ''}

                <tr class="section-title"><td colspan="2">B. PENAMBAHAN EKUITAS</td></tr>
                ${penyesuaianBackdateNonImpor !== 0 ? `
                <tr>
                    <td>Penyesuaian Transaksi Backdate${backdateDetail?.sebelum ? ` (sebelum ${backdateDetail.sebelum})` : ''}</td>
                    <td class="amount ${penyesuaianBackdateNonImpor < 0 ? 'negative' : 'positive'}">${penyesuaianBackdateNonImpor < 0 ? `(${formatCurrency(Math.abs(penyesuaianBackdateNonImpor))})` : formatCurrency(penyesuaianBackdateNonImpor)}</td>
                </tr>` : ''}
                ${setoranKas > 0 ? `
                <tr>
                    <td>Setoran Modal Kas</td>
                    <td class="amount">${formatCurrency(setoranKas)}</td>
                </tr>` : ''}
                ${modalNonKas > 0 ? `
                <tr>
                    <td>Setoran Modal Non-Kas</td>
                    <td class="amount">${formatCurrency(modalNonKas)}</td>
                </tr>` : ''}
                ${labaDitahanSebelumnya > 0 ? `
                <tr>
                    <td>Laba Ditahan Sebelumnya</td>
                    <td class="amount positive">${formatCurrency(labaDitahanSebelumnya)}</td>
                </tr>` : ''}
                ${mutasiModalSebelumnya > 0 ? `
                <tr>
                    <td>Setoran Modal Bersih Sebelumnya</td>
                    <td class="amount positive">${formatCurrency(mutasiModalSebelumnya)}</td>
                </tr>` : ''}
                ${labaOperasional >= 0 ? `
                <tr>
                    <td>Laba Operasional Periode</td>
                    <td class="amount positive">${formatCurrency(labaOperasional)}</td>
                </tr>` : ''}
                ${diskonPenjualanBengkel > 0 ? `
                <tr>
                    <td style="padding-left: 18px; color: #64748b; font-size: 11px;">Info: diskon penjualan bengkel (sudah di laba, bukan baris modal)</td>
                    <td class="amount" style="font-size: 11px; color: #64748b;">${formatCurrency(diskonPenjualanBengkel)}</td>
                </tr>` : ''}

                <tr class="section-title"><td colspan="2">C. PENGURANGAN EKUITAS</td></tr>
                ${prive > 0 ? `
                <tr>
                    <td>Prive / Pengambilan Pemilik</td>
                    <td class="amount negative">(${formatCurrency(prive)})</td>
                </tr>` : `
                <tr>
                    <td>Prive / Pengambilan Pemilik</td>
                    <td class="amount">${formatCurrency(0)}</td>
                </tr>`}
                ${pengambilanModal > 0 ? `
                <tr>
                    <td>Pengambilan Modal</td>
                    <td class="amount negative">(${formatCurrency(pengambilanModal)})</td>
                </tr>` : ''}
                ${labaOperasional < 0 ? `
                <tr>
                    <td>Rugi Operasional Periode</td>
                    <td class="amount negative">(${formatCurrency(Math.abs(labaOperasional))})</td>
                </tr>` : ''}
                ${labaDitahanSebelumnya < 0 ? `
                <tr>
                    <td>Rugi Ditahan Sebelumnya</td>
                    <td class="amount negative">(${formatCurrency(Math.abs(labaDitahanSebelumnya))})</td>
                </tr>` : ''}
                ${mutasiModalSebelumnya < 0 ? `
                <tr>
                    <td>Prive Bersih Sebelumnya</td>
                    <td class="amount negative">(${formatCurrency(Math.abs(mutasiModalSebelumnya))})</td>
                </tr>` : ''}

                <tr class="total-row">
                    <td>PERUBAHAN BERSIH MODAL</td>
                    <td class="amount">${formatCurrency(perubahanBersih)}</td>
                </tr>
                <tr>
                    <td style="padding-left: 18px; color: #64748b; font-size: 11px;">* = setoran + laba operasional − prive − pengambilan modal. Dana/pembayaran investor adalah hutang, bukan aliran ekuitas.</td>
                    <td class="amount" style="font-size: 11px; color: #64748b;"></td>
                </tr>
                ${coversBeforeOpening ? `
                <tr>
                    <td style="padding-left: 18px; color: #b45309; font-size: 11px;">* Laba sebelum ${data.modal_awal_flow_dari} (posisi pembuka) ditampilkan terpisah sebagai "Laba Ditahan Sebelumnya". "Laba Operasional Periode" = Laporan Laba Rugi periode terpilih.</td>
                    <td class="amount" style="font-size: 11px; color: #b45309;"></td>
                </tr>` : ''}
                ${(((data as any).info?.aset?.kas_jenis_details) || []).filter((d: any) => Number(d.saldo || 0) !== 0).length > 0 ? `
                <tr class="section-title"><td colspan="2">POSISI KAS PER AKUN (INFO)</td></tr>
                ${(((data as any).info?.aset?.kas_jenis_details) || []).filter((d: any) => Number(d.saldo || 0) !== 0).map((d: any) => `
                <tr class="sub-item"><td>${kasJenisLabel(d.jenis)}</td><td class="amount">${formatCurrency(d.saldo)}</td></tr>
                `).join('')}` : ''}
                <tr class="grand-total">
                    <td>MODAL AKHIR PERIODE${!isBalanced ? ' (TEORITIS)' : ''}</td>
                    <td class="amount">${formatCurrency(expectedModalAkhir)}</td>
                </tr>
                ${!isBalanced ? `
                <tr class="section-title"><td colspan="2">D. REKONSILIASI KESEIMBANGAN</td></tr>
                <tr>
                    <td style="color: #b45309; font-weight: bold;">SELISIH REKONSILIASI (NERACA)</td>
                    <td class="amount negative" style="color: #b45309;">${selisih < 0 ? `(${formatCurrency(Math.abs(selisih))})` : formatCurrency(selisih)}</td>
                </tr>
                <tr class="grand-total" style="background-color: #b45309;">
                    <td>MODAL AKHIR PERIODE (AKTUAL - NERACA)</td>
                    <td class="amount">${formatCurrency(modalAkhir)}</td>
                </tr>` : ''}
            </table>

            <div class="footer">
                Laporan ini dihasilkan otomatis oleh Sistem Keuangan TPM.<br/>
                Dicetak pada ${format(new Date(), 'dd MMMM yyyy HH:mm', { locale: localeID })}
            </div>
        </body>
        </html>
    `;
};

export const buildArusKasAkunExportHtml = (data: LabaRugiReport, capitalData: CapitalReport | undefined, date: Date, filterType: string) => {
    const formattedDate = format(date, filterType === 'daily' ? 'd MMMM yyyy' : (filterType === 'monthly' ? 'MMMM yyyy' : 'yyyy'), { locale: localeID });
    const flows = data.kas_per_jenis || [];
    let totalMasuk = 0;
    let totalKeluar = 0;
    for (const f of flows) {
        totalMasuk += f.masuk || 0;
        totalKeluar += f.keluar || 0;
    }
    const net = totalMasuk - totalKeluar;

    const kasDetails = (capitalData as any)?.info?.aset?.kas_jenis_details || [];
    let totalSaldoKas = 0;
    for (const d of kasDetails) {
        totalSaldoKas += Number(d.saldo || 0);
    }

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no" />
            <style>${reportStyles}</style>
        </head>
        <body>
            <div class="header">
                <div class="title">Laporan Arus Kas per Akun</div>
                <div class="subtitle">TPM MOTOR & LOGISTICS</div>
                <div class="date">Periode: ${formattedDate}</div>
            </div>

            <div class="recap-box" style="margin-top: 0; margin-bottom: 25px;">
                <div class="recap-title">REKAPITULASI MUTASI FISIK KAS</div>
                <div class="info-row"><span>Total Uang Masuk:</span><span class="positive">${formatCurrency(totalMasuk)}</span></div>
                <div class="info-row"><span>Total Uang Keluar:</span><span class="negative">${formatCurrency(totalKeluar)}</span></div>
                <div class="info-row" style="border-top: 1px solid rgba(255,255,255,0.2); margin-top: 8px; padding-top: 8px; font-weight: 800;">
                    <span>Net Mutasi Kas:</span><span>${net >= 0 ? '+ ' : ''}${formatCurrency(net)}</span>
                </div>
            </div>

            <table>
                <tr class="section-title"><td colspan="4">RINCIAN MUTASI ARUS KAS PER AKUN</td></tr>
                <tr style="background-color: #f8fafc; font-weight: 700;">
                    <td>NAMA REKENING / AKUN</td>
                    <td class="amount">UANG MASUK</td>
                    <td class="amount">UANG KELUAR</td>
                    <td class="amount">NET MUTASI</td>
                </tr>
                ${flows.map(f => `
                <tr>
                    <td>${(KAS_JENIS_LABELS[f.jenis] || f.jenis.replace(/_/g, ' '))}</td>
                    <td class="amount positive">${f.masuk ? formatCurrency(f.masuk) : '-'}</td>
                    <td class="amount negative">${f.keluar ? formatCurrency(f.keluar) : '-'}</td>
                    <td class="amount">${f.net >= 0 ? '+ ' : ''}${formatCurrency(f.net)}</td>
                </tr>
                `).join('')}
                <tr class="total-row">
                    <td>TOTAL MUTASI</td>
                    <td class="amount positive">${formatCurrency(totalMasuk)}</td>
                    <td class="amount negative">${formatCurrency(totalKeluar)}</td>
                    <td class="amount">${net >= 0 ? '+ ' : ''}${formatCurrency(net)}</td>
                </tr>
            </table>

            ${kasDetails.length > 0 ? `
            <table>
                <tr class="section-title"><td colspan="2">POSISI SALDO AKHIR PER AKUN</td></tr>
                ${kasDetails.map((d: any) => `
                <tr>
                    <td>${(KAS_JENIS_LABELS[d.jenis] || String(d.jenis).replace(/_/g, ' '))}</td>
                    <td class="amount">${formatCurrency(d.saldo || 0)}</td>
                </tr>
                `).join('')}
                <tr class="grand-total">
                    <td>TOTAL SALDO KAS & BANK</td>
                    <td class="amount">${formatCurrency(totalSaldoKas)}</td>
                </tr>
            </table>
            ` : ''}

            <div class="footer">
                Laporan Arus Kas per Akun TPM Finance System<br/>
                Dicetak pada ${format(new Date(), 'dd MMMM yyyy HH:mm', { locale: localeID })}
            </div>
        </body>
        </html>
    `;
};
