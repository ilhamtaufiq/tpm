import { appAlert } from '../../utils/appAlert';
import React, { useState, useMemo, useCallback } from 'react';
import { View, ScrollView, Pressable, RefreshControl as RNRefreshControl, ActivityIndicator, StatusBar, Platform, Modal } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useNavigation } from 'expo-router';
import ArrowUpRight from 'lucide-react-native/dist/esm/icons/arrow-up-right.js';
import ArrowDownLeft from 'lucide-react-native/dist/esm/icons/arrow-down-left.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import AlertTriangle from 'lucide-react-native/dist/esm/icons/triangle-alert.js';
import Building from 'lucide-react-native/dist/esm/icons/building.js';
import Printer from 'lucide-react-native/dist/esm/icons/printer.js';
import Scale from 'lucide-react-native/dist/esm/icons/scale.js';
import CheckCircle from 'lucide-react-native/dist/esm/icons/circle-check-big.js';
import { WebView } from 'react-native-webview';
import { format } from 'date-fns/format';
import { addDays } from 'date-fns/addDays';
import { subDays } from 'date-fns/subDays';
import { addMonths } from 'date-fns/addMonths';
import { subMonths } from 'date-fns/subMonths';
import { addYears } from 'date-fns/addYears';
import { subYears } from 'date-fns/subYears';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { startOfYear } from 'date-fns/startOfYear';
import { endOfYear } from 'date-fns/endOfYear';
import { id as localeID } from 'date-fns/locale/id';
import * as Print from 'expo-print';
import { unduhPdfLaporanWeb } from '../../utils/unduhPdfLaporan';
import * as Sharing from 'expo-sharing';

import { Typography } from '../../components/ui/Typography';
import { useUIStore } from '../../store/useUIStore';
import { Card } from '../../components/ui/Card';
import { formatCurrency } from '../../utils/format';
import { useCapitalReport } from '../../hooks/useKeuangan';
import { buildCapitalExportHtml } from '../../utils/reportTemplates';
import { FinancialRow } from '../../components/ui/FinancialRow';
import { CapitalReport } from '../../types/reports';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import {
    ReportPageHeader,
    ReportDateControls,
    ReportExportSheet,
    ReportFilterType,
    KasJenisBreakdown,
} from '../../components/laporan';

export default function LaporanPerubahanModalScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const navigation = useNavigation();
    const [filterType, setFilterType] = useState<ReportFilterType>('monthly');
    const [date, setDate] = useState(new Date());
    const [showExportMenu, setShowExportMenu] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const [showPdfPreview, setShowPdfPreview] = useState(false);
    const [previewHtml, setPreviewHtml] = useState('');

    const themeColors = useUIStore((s) => s.themeColors);

    const handlePrev = useCallback(() => {
        setDate(prev => {
            if (filterType === 'daily') return subDays(prev, 1);
            if (filterType === 'monthly') return subMonths(prev, 1);
            return subYears(prev, 1);
        });
    }, [filterType]);

    const handleNext = useCallback(() => {
        setDate(prev => {
            if (filterType === 'daily') return addDays(prev, 1);
            if (filterType === 'monthly') return addMonths(prev, 1);
            return addYears(prev, 1);
        });
    }, [filterType]);

    const formattedDate = useMemo(() => {
        if (filterType === 'daily') return format(date, 'd MMMM yyyy', { locale: localeID });
        if (filterType === 'monthly') return format(date, 'MMMM yyyy', { locale: localeID });
        return format(date, 'yyyy', { locale: localeID });
    }, [date, filterType]);

    const reportParams = useMemo(() => {
        let start = date;
        let end = date;
        if (filterType === 'monthly') {
            start = startOfMonth(date);
            end = endOfMonth(date);
        } else if (filterType === 'yearly') {
            start = startOfYear(date);
            end = endOfYear(date);
        }
        return {
            tanggal_dari: format(start, 'yyyy-MM-dd'),
            tanggal_sampai: format(end, 'yyyy-MM-dd'),
        };
    }, [date, filterType]);

    const { data, isLoading, refetch } = useCapitalReport(reportParams);
    const report = data as CapitalReport | undefined;

    const handleBack = useCallback(() => {
        if (navigation.canGoBack()) {
            navigation.goBack();
        } else {
            router.replace('/laporan');
        }
    }, [navigation, router]);

    const equity = useMemo(() => {
        if (!report) {
            return {
                modalAwal: 0,
                setoranKas: 0,
                modalNonKas: 0,
                penyesuaianBackdateNonImpor: 0,
                penyesuaianHargaBeli: 0,
                koreksiStok: 0,
                labaOperasional: 0,
                labaBersih: 0,
                labaDitahanSebelumnya: 0,
                mutasiModalSebelumnya: 0,
                labaInvestor: 0,
                diskonPenjualanBengkel: 0,
                flowDari: undefined,
                coversBeforeOpening: false,
                prive: 0,
                modalAkhir: 0,
                perubahanBersih: 0,
                expectedModalAkhir: 0,
                selisih: 0,
                isBalanced: true,
                status: 'UNKNOWN',
            };
        }

        const r = report;
        const modalAwal = r.modal_awal || 0;
        const setoranKas = r.penambahan?.setoran_modal || 0;
        const penyesuaianBackdateNonImpor: number = r.penambahan?.laba_ditahan_pra_saldo_awal ?? r.penambahan?.penyesuaian_backdate_non_impor ?? 0;
        const penyesuaianHargaBeli = r.penambahan?.penyesuaian_harga_beli_sparepart || 0;
        // Selisih stok opname (edit stok di Master Data) — ikut aliran ekuitas.
        const koreksiStok = r.penambahan?.koreksi_stok_sparepart || 0;
        const modalNonKas = r.penambahan?.modal_non_kas?.total || 0;
        const prive = r.pengurangan?.prive || 0;
        // Pengambilan/pengembalian modal BUKAN prive: mengurangi Modal Akhir
        // tanpa mengurangi laba, tampil baris sendiri.
        const pengambilanModal = r.pengurangan?.pengembalian_modal || 0;
        // info.laba_operasional = laba SEBELUM prive (period_profit_sot). Inilah
        // komponen aliran ekuitas — bukan laba_bersih yang sudah dipotong prive.
        // Kini = persis laba_operasional Laporan Laba Rugi untuk periode filter
        // yang sama (backend membagi kumulatifnya ke labaDitahanSebelumnya).
        const labaOperasional = r.info?.laba_operasional ?? r.info?.laba_bersih ?? 0;
        const labaBersih = r.info?.laba_bersih ?? (labaOperasional - prive);
        // Laba kumulatif sejak posisi pembuka s/d sehari sebelum tanggal_dari.
        // Penyeimbang agar Modal Awal + mutasi = Modal Akhir tetap sah.
        const labaDitahanSebelumnya = r.info?.laba_ditahan_sebelumnya ?? r.laba_ditahan_sebelumnya ?? 0;
        // Setoran − prive − pengembalian modal antara posisi pembuka dan sehari
        // sebelum tanggal_dari (setoran/prive di atas kini khusus periode filter).
        const mutasiModalSebelumnya = r.info?.mutasi_modal_sebelumnya ?? r.mutasi_modal_sebelumnya ?? 0;
        // Laba investor hanya diakui setelah penjualan mobil LUNAS/TERJUAL (bukan saat DP/booking).
        // Sudah dipotong di dalam labaOperasional — di sini hanya info rekonsiliasi.
        const labaInvestor = r.info?.laba_investor || 0;
        // Sudah net di laba_bersih; tampilkan untuk rekonsiliasi (bukan baris penambah/pengurang ekuitas).
        const diskonPenjualanBengkel = r.info?.diskon_penjualan_bengkel || 0;
        const modalAkhir = r.modal_akhir || 0;

        // Investor = hutang, BUKAN aliran modal — dana & pembayaran investor tidak
        // masuk rumus ini (selaras modal_service.raw_theoretical). labaInvestor
        // sudah dikurangkan di dalam laba_operasional (base.py: laba_mobil_tpm).
        const perubahanBersihAliran = setoranKas + penyesuaianBackdateNonImpor + penyesuaianHargaBeli + koreksiStok + modalNonKas + labaDitahanSebelumnya + mutasiModalSebelumnya + labaOperasional - prive - pengambilanModal;
        const expectedModalAkhirAliran = modalAwal + perubahanBersihAliran;

        const validasi = r.info?.validasi;
        const expectedModalAkhir = validasi?.modal_teoritis ?? expectedModalAkhirAliran;
        const selisih = validasi?.selisih ?? r.selisih ?? (modalAkhir - expectedModalAkhir);
        const isBalanced = r.is_balanced ?? (Math.abs(selisih) < 100);

        return {
            modalAwal,
            setoranKas,
            penyesuaianBackdateNonImpor,
            penyesuaianHargaBeli,
            koreksiStok,
            modalNonKas,
            labaOperasional,
            labaBersih,
            labaDitahanSebelumnya,
            mutasiModalSebelumnya,
            labaInvestor,
            diskonPenjualanBengkel,
            flowDari: r.modal_awal_flow_dari,
            // Periode terpilih menjangkau sebelum posisi pembuka → ada laba pra-pembuka
            // yang kini dipisah ke baris "Laba Ditahan Sebelumnya" (bukan lagi digabung
            // ke laba periode), agar baris laba = Laba Rugi periode yang sama.
            coversBeforeOpening: !!r.modal_awal_flow_dari && r.modal_awal_flow_dari > reportParams.tanggal_dari,
            prive,
            pengambilanModal,
            modalAkhir,
            perubahanBersih: perubahanBersihAliran,
            expectedModalAkhir,
            expectedModalAkhirAliran,
            selisih,
            isBalanced,
            status: isBalanced ? 'BALANCE' : 'UNBALANCED',
        };
    }, [report, reportParams.tanggal_dari]);

    const handleExportPDF = async (mode: 'preview' | 'download' | 'print' = 'preview') => {
        if (!report) return;
        setIsExporting(true);
        try {
            const html = buildCapitalExportHtml(report, date, filterType);

            if (mode === 'preview') {
                setPreviewHtml(html);
                setShowPdfPreview(true);
                setShowExportMenu(false);
            } else if (mode === 'print') {
                if (Platform.OS === 'web') {
                    const printWindow = window.open('', '_blank');
                    if (printWindow) {
                        printWindow.document.write(html);
                        printWindow.document.close();
                        printWindow.print();
                    }
                } else {
                    await Print.printAsync({ html });
                }
            } else {
                const uri = Platform.OS === 'web' ? '' : (await Print.printToFileAsync({ html })).uri;
                if (Platform.OS === 'web') {
                    await unduhPdfLaporanWeb(html, `PerubahanModal_${formattedDate.replace(/ /g, '_')}.pdf`);
                } else if (await Sharing.isAvailableAsync()) {
                    await Sharing.shareAsync(uri, {
                        mimeType: 'application/pdf',
                        dialogTitle: 'Laporan Perubahan Modal',
                        UTI: 'com.adobe.pdf'
                    });
                }
            }
        } catch (e) {
            appAlert('Error', 'Gagal memproses laporan');
        } finally {
            setIsExporting(false);
        }
    };

    // Penyeimbang: transaksi bertanggal sebelum saldo awal tidak tercakup Modal
    // Awal beku maupun arus periode. Nilainya ditampilkan apa adanya (+/−).
    const renderBackdate = () => {
        const nilai = equity.penyesuaianBackdateNonImpor ?? 0;
        const detail = report?.backdate_detail;
        return (
            <>
                <FinancialRow label="Penyesuaian Transaksi Backdate" value={Math.abs(nilai)} isNegative={nilai < 0} color={nilai < 0 ? undefined : 'text-emerald-700'} />
                <Typography variant="caption" className="text-textGray text-[11px] mb-1 pl-1">
                    * penyeimbang transaksi bertanggal sebelum saldo awal{detail?.sebelum ? ` (${detail.sebelum})` : ''}
                </Typography>
                {(detail?.items || []).slice(0, 5).map((it: any, idx: number) => (
                    <Typography key={idx} variant="caption" className="text-textGray text-[10px] pl-3">
                        · {it.tanggal} {it.tipe === 'KELUAR' ? '−' : '+'}{formatCurrency(it.nominal)} {it.keterangan}
                    </Typography>
                ))}
                {(detail?.jumlah || 0) > 5 && (
                    <Typography variant="caption" className="text-textGray text-[10px] pl-3 mb-2">· … {(detail?.jumlah || 0) - 5} transaksi lain</Typography>
                )}
            </>
        );
    };

    const StatCard = ({ label, value, icon: Icon, subLabel, bgColor }: any) => (
        <View className="flex-1 p-5 rounded-[28px] shadow-sm border border-white/10 mr-2" style={{ backgroundColor: bgColor || '#1e293b' }}>
            <View className="w-9 h-9 rounded-xl bg-surface/20 items-center justify-center mb-3">
                <Icon size={18} color="white" />
            </View>
            <Typography variant="caption" weight="bold" className="text-white/70 mb-1 uppercase tracking-wider">{label}</Typography>
            <Typography variant="h4" weight="bold" className="text-white mb-1">{formatCurrency(value)}</Typography>
            {subLabel && <Typography variant="caption" className="text-white/50 text-[10px] italic leading-tight">{subLabel}</Typography>}
        </View>
    );

    return (
        <SafeAreaView className="flex-1 bg-surface">
            <StatusBar barStyle="dark-content" />

            <ReportPageHeader
                title="Perubahan Ekuitas"
                subtitle="Capital Statement"
                onBack={handleBack}
                onExport={() => setShowExportMenu(true)}
                isExporting={isExporting}
            />

            <ScrollView
                className="flex-1"
                contentContainerStyle={{ paddingBottom: getCustomTabBarBottomPadding(insets.bottom, 40) }}
                showsVerticalScrollIndicator={false}
                refreshControl={<RNRefreshControl refreshing={isLoading} onRefresh={refetch} colors={[themeColors.primary]} />}
            >
                <View className="px-6 pt-4">
                    <ReportDateControls
                        filterType={filterType}
                        onFilterTypeChange={setFilterType}
                        formattedDate={formattedDate}
                        onPrev={handlePrev}
                        onNext={handleNext}
                    />
                </View>

                <View className="px-4 pt-2">
                {isLoading && !report ? (
                    <View className="py-12 items-center justify-center">
                        <ActivityIndicator size="large" color={themeColors.primary} />
                    </View>
                ) : !report ? (
                    <View className="py-12 items-center justify-center">
                        <AlertTriangle size={48} color={themeColors.textGray} />
                        <Typography variant="body1" className="text-textGray mt-4">Data tidak tersedia</Typography>
                    </View>
                ) : (
                    <View className="space-y-5">
                        {report.catatan && (
                            <View className="flex-row items-start rounded-2xl border border-amber-200 bg-amber-50 p-4">
                                <AlertTriangle size={18} color="#d97706" />
                                <Typography variant="caption" className="text-amber-800 ml-2 flex-1 leading-snug">{report.catatan}</Typography>
                            </View>
                        )}

                        <View className="w-full rounded-[36px] p-7 shadow-2xl overflow-hidden relative" style={{ backgroundColor: '#4f46e5' }}>
                            <View className="absolute -top-16 -right-16 w-56 h-56 bg-surface/10 rounded-full" />
                            <View className="absolute top-20 -left-10 w-32 h-32 bg-indigo-400/20 rounded-full" />

                            <View className="flex-row items-start justify-between mb-6">
                                <View className="flex-1 pr-4">
                                    <Typography variant="caption" weight="bold" className="text-indigo-100 uppercase tracking-[2.5px]">Modal Akhir Periode</Typography>
                                    <Typography variant="h1" weight="bold" className="text-white mt-1" style={{ fontSize: 32 }}>{formatCurrency(equity.modalAkhir)}</Typography>
                                </View>
                                <View className="w-16 h-16 bg-surface/20 rounded-2xl items-center justify-center border border-white/30">
                                    <Wallet size={32} color="white" />
                                </View>
                            </View>

                            <View className="pt-5 border-t border-white/20 flex-row justify-between items-center">
                                <Typography variant="caption" className="text-indigo-100">
                                    Status: <Typography variant="caption" weight="bold" className="text-white">{equity.status}</Typography>
                                </Typography>
                                {equity.isBalanced ? (
                                    <View className="bg-emerald-400/90 px-3 py-1 rounded-full">
                                        <Typography variant="caption" weight="bold" className="text-white text-[10px]">BALANCE</Typography>
                                    </View>
                                ) : (
                                    <View className="bg-amber-500 px-3 py-1 rounded-full">
                                        <Typography variant="caption" weight="bold" className="text-white text-[10px]">SELISIH</Typography>
                                    </View>
                                )}
                            </View>
                        </View>

                        <View className="flex-row">
                            <StatCard label="MODAL AWAL" value={equity.modalAwal} icon={Building} bgColor="#334155" subLabel="Saldo Awal" />
                            <StatCard label="LABA BERSIH" value={equity.labaBersih} icon={ArrowUpRight} bgColor="#059669" subLabel="Laba Periode" />
                        </View>

                        <View className="flex-row -mt-1">
                            <StatCard label="SETORAN" value={equity.setoranKas + equity.modalNonKas} icon={Wallet} bgColor="#4f46e5" subLabel="Kas + Non-Kas" />
                            <StatCard label="PRIVE" value={equity.prive} icon={ArrowDownLeft} bgColor="#e11d48" subLabel="Penarikan pemilik" />
                        </View>

                        <Card className="p-6 bg-surface rounded-[24px] border border-border shadow-sm mt-2">
                            <Typography variant="body1" weight="bold" className="text-text mb-5">Rincian Perubahan Ekuitas</Typography>

                            <FinancialRow label="Modal Awal" value={equity.modalAwal} bold color="text-textMain" />
                            {(report.modal_awal_penyesuaian || 0) !== 0 && (
                                <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">
                                    · sudah bersih dari aktivitas hari saldo awal ({formatCurrency(report.modal_awal_penyesuaian || 0)} dipindah ke baris mutasi di bawah)
                                </Typography>
                            )}
                            <FinancialRow label="Penyesuaian Harga Beli Spare Part" value={equity.penyesuaianHargaBeli || 0} color={(equity.penyesuaianHargaBeli || 0) < 0 ? undefined : 'text-textMain'} />
                            <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* Selisih harga beli stok lama saat harga beli berubah: positif = laba, negatif = rugi. Persediaan dinilai harga beli terbaru. Ikut dijumlah ke Modal Akhir.</Typography>
                            {equity.koreksiStok !== 0 && (
                                <>
                                    <FinancialRow label="Koreksi Stok Opname Spare Part" value={equity.koreksiStok} isNegative={equity.koreksiStok < 0} color="text-textMain" />
                                    <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* selisih stok fisik vs sistem dari edit stok di Master Data (Δqty × harga beli)</Typography>
                                </>
                            )}

                            <View className="mt-4 pt-4 border-t border-border">
                                <Typography variant="caption" weight="bold" className="text-emerald-600 mb-2 uppercase tracking-widest">Penambahan</Typography>
                                <FinancialRow label="Penambahan Modal" value={equity.setoranKas + equity.modalNonKas} color="text-emerald-700" />
                                <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* di isi ketika pemilik menambahkan modal nya dalam bentuk uang/barang</Typography>
                                {(equity.penyesuaianBackdateNonImpor ?? 0) > 0 && renderBackdate()}
                                {equity.labaDitahanSebelumnya >= 0 && equity.labaDitahanSebelumnya !== 0 && (
                                    <>
                                        <FinancialRow label="Laba Ditahan Sebelumnya" value={equity.labaDitahanSebelumnya} color="text-emerald-700" />
                                        <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* laba periode sebelum {equity.flowDari} (posisi pembuka) — di luar laba periode yang dipilih</Typography>
                                    </>
                                )}
                                {equity.mutasiModalSebelumnya > 0 && (
                                    <>
                                        <FinancialRow label="Setoran Modal Bersih Sebelumnya" value={equity.mutasiModalSebelumnya} color="text-emerald-700" />
                                        <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* setoran − prive sejak {equity.flowDari} s/d sebelum periode yang dipilih</Typography>
                                    </>
                                )}
                                {equity.labaOperasional >= 0 && (
                                    <>
                                        <FinancialRow label="Laba Operasional Periode" value={equity.labaOperasional} color="text-emerald-700" />
                                        <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* sebelum prive — prive dikurangkan di bawah</Typography>
                                    </>
                                )}
                                {equity.diskonPenjualanBengkel > 0 && (
                                    <View className="mb-2 pl-1">
                                        <Typography variant="caption" className="text-textGray text-[11px]">
                                            · info: diskon bengkel {formatCurrency(equity.diskonPenjualanBengkel)} sudah di laba (bukan baris modal terpisah)
                                        </Typography>
                                    </View>
                                )}
                            </View>

                            <View className="mt-4 pt-4 border-t border-border">
                                <Typography variant="caption" weight="bold" className="text-rose-600 mb-2 uppercase tracking-widest">Pengurangan</Typography>
                                <FinancialRow label="Prive/ Pengambilan Pemilik" value={equity.prive} isNegative />
                                <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* pengambilan pemilik dan akun ini hanya muncul di laporan perubahan modal saja, karena sifat nya mengurangi kumulatif antar modal dan laba/rugi</Typography>
                                {equity.pengambilanModal > 0 && (
                                    <>
                                        <FinancialRow label="Pengambilan Modal" value={equity.pengambilanModal} isNegative />
                                        <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* modal ditarik permanen dari usaha (bukan prive pemilik, bukan beban) — mengurangi Modal Akhir, laba rugi tidak berubah</Typography>
                                    </>
                                )}
                                {equity.labaOperasional < 0 && (
                                    <FinancialRow label="Rugi Operasional Periode" value={Math.abs(equity.labaOperasional)} isNegative />
                                )}
                                {equity.labaDitahanSebelumnya < 0 && (
                                    <FinancialRow label="Rugi Ditahan Sebelumnya" value={Math.abs(equity.labaDitahanSebelumnya)} isNegative />
                                )}
                                {(equity.penyesuaianBackdateNonImpor ?? 0) < 0 && renderBackdate()}
                                {equity.mutasiModalSebelumnya < 0 && (
                                    <>
                                        <FinancialRow label="Prive Bersih Sebelumnya" value={Math.abs(equity.mutasiModalSebelumnya)} isNegative />
                                        <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">* prive − setoran sejak {equity.flowDari} s/d sebelum periode yang dipilih</Typography>
                                    </>
                                )}
                                {equity.labaInvestor !== 0 && (
                                    <FinancialRow label="Info: Laba Investor Jual Beli Mobil" value={equity.labaInvestor} isNegative={equity.labaInvestor > 0} color="text-textGray" />
                                )}
                                {equity.labaInvestor !== 0 && (
                                    <Typography variant="caption" className="text-textGray text-[11px] mb-2 pl-1">· sudah dipotong di laba operasional (investor = hutang, bukan baris ekuitas)</Typography>
                                )}
                            </View>

                            <View className="mt-4 pt-5 border-t-2 border-border">
                                <FinancialRow label="Perubahan Bersih Modal (Aliran)" value={equity.perubahanBersih} bold color="text-textMain" />
                                <FinancialRow label="Modal Akhir Periode (Teoritis)" value={equity.expectedModalAkhir} bold color="text-indigo-700" />
                                <Typography variant="caption" className="text-textGray text-[10px] mt-1">
                                    * akun beku: modal awal = (total aktiva − total hutang) pada posisi pembuka{report.modal_awal_as_of ? ` (${report.modal_awal_as_of})` : ''}, tidak berubah oleh transaksi setelahnya — perubahan aset/hutang masuk ke Modal Akhir.
                                </Typography>
                                {equity.coversBeforeOpening && (
                                    <Typography variant="caption" className="text-amber-700 text-[10px] mt-1">
                                        * mutasi di atas kumulatif sejak {equity.flowDari} (posisi pembuka), bukan sejak {reportParams.tanggal_dari}. Karena itu angkanya bisa berbeda dengan Laba Rugi periode yang sama.
                                    </Typography>
                                )}
                            </View>
                        </Card>

                        {/* KESEIMBANGAN MODAL (BALANCE CHECK) */}
                        <View className={`mt-4 rounded-[28px] overflow-hidden p-6 ${equity.isBalanced ? 'bg-indigo-600' : 'bg-amber-600'} shadow-md relative w-full`}>
                            <View className="absolute -top-10 -right-10 w-40 h-40 bg-surface/5 rounded-full" />
                            <View className="absolute -bottom-10 -left-10 w-20 h-20 bg-black/5 rounded-full" />

                            <View className="flex-row items-center mb-5">
                                <View className="w-10 h-10 rounded-xl bg-surface/20 items-center justify-center mr-3">
                                    <Scale size={20} color="white" />
                                </View>
                                <View>
                                    <Typography variant="body1" weight="bold" className="text-white tracking-tight">Keseimbangan Ekuitas</Typography>
                                    <Typography variant="caption" className="text-white/60 uppercase tracking-widest text-[9px] mt-0.5">Capital Balance Check</Typography>
                                </View>
                            </View>

                            <View className="bg-surface/10 rounded-2xl p-4 border border-white/10 mb-4 w-full">
                                <FinancialRow label="Modal Akhir (Aktual - Neraca)" value={equity.modalAkhir} isDark small />
                                <FinancialRow label="Modal Akhir (Teoritis - Backend)" value={equity.expectedModalAkhir} isDark small />
                                <View className="h-[1px] bg-surface/20 w-full my-2" />
                                <View className="flex-row justify-between items-center w-full">
                                    <Typography className="text-white/60 text-xs flex-1">Selisih Rekonsiliasi</Typography>
                                    <Typography variant="h4" weight="bold" className={equity.isBalanced ? "text-emerald-300" : "text-amber-300"}>
                                        {formatCurrency(equity.selisih)}
                                    </Typography>
                                </View>
                            </View>

                            <View className={`flex-row items-center justify-center p-3 rounded-xl w-full border ${equity.isBalanced ? 'bg-emerald-500/20 border-emerald-500/30' : 'bg-amber-500/20 border-amber-500/30'}`}>
                                {equity.isBalanced ? (
                                    <View className="flex-row items-center">
                                        <CheckCircle size={16} color="#6EE7B7" />
                                        <Typography weight="bold" className="text-emerald-300 ml-2 tracking-wide uppercase text-xs">MUTASI & NERACA SEIMBANG</Typography>
                                    </View>
                                ) : (
                                    <View className="flex-row items-center">
                                        <AlertTriangle size={16} color="#FDE68A" />
                                        <Typography weight="bold" className="text-amber-200 ml-2 tracking-wide uppercase text-xs">TERDAPAT SELISIH REKONSILIASI</Typography>
                                    </View>
                                )}
                            </View>
                        </View>
                    </View>
                )}
                </View>
            </ScrollView>

            <ReportExportSheet
                visible={showExportMenu}
                onClose={() => setShowExportMenu(false)}
                subtitle="Pilih metode ekspor dokumen PDF"
                onPreview={() => handleExportPDF('preview')}
                onPrint={() => handleExportPDF('print')}
                onDownload={() => handleExportPDF('download')}
            />

            {/* PDF PREVIEW MODAL */}
            {showPdfPreview && (
                <Modal onRequestClose={() => setShowPdfPreview(false)} visible={showPdfPreview} animationType="slide">
                    <SafeAreaView className="flex-1 bg-surface">
                        <View className="flex-row items-center justify-between p-4 border-b border-border">
                            <Pressable onPress={() => setShowPdfPreview(false)} className="p-2"><X size={24} color={themeColors.textGray} /></Pressable>
                            <Typography variant="body1" weight="bold">Pratinjau Laporan</Typography>
                            <Pressable onPress={() => handleExportPDF('print')} className="p-2"><Printer size={24} color="#4f46e5" /></Pressable>
                        </View>
                        <WebView originWhitelist={['*']} source={{ html: previewHtml }} style={{ flex: 1 }} />
                    </SafeAreaView>
                </Modal>
            )}
        </SafeAreaView>
    );
}
