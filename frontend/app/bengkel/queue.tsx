import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { View, ScrollView, Pressable, TextInput, Modal, StatusBar, ActivityIndicator, Platform, Share, FlatList, RefreshControl as RNRefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Typography } from '../../components/ui/Typography';
import { Header } from '../../components/ui/Header';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { AlertDialog as AlertDialogComponent } from '../../components/ui/AlertDialog';
import { AlasanBatalDialog } from '../../components/ui/AlasanBatalDialog';
import { BoundedSheetPanel, BoundedSheetScrollView, BottomSheetContainer } from '../../components/ui/BottomSheetContainer';
import ChevronLeft from 'lucide-react-native/dist/esm/icons/chevron-left.js';
import Search from 'lucide-react-native/dist/esm/icons/search.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import Package from 'lucide-react-native/dist/esm/icons/package.js';
import Wrench from 'lucide-react-native/dist/esm/icons/wrench.js';
import Receipt from 'lucide-react-native/dist/esm/icons/receipt.js';
import Printer from 'lucide-react-native/dist/esm/icons/printer.js';
import Share2 from 'lucide-react-native/dist/esm/icons/share-2.js';
import Trash2 from 'lucide-react-native/dist/esm/icons/trash-2.js';
import Edit2 from 'lucide-react-native/dist/esm/icons/pen.js';
import ChevronRight from 'lucide-react-native/dist/esm/icons/chevron-right.js';
import CheckCircle2 from 'lucide-react-native/dist/esm/icons/circle-check.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import ListOrdered from 'lucide-react-native/dist/esm/icons/list-ordered.js';
import Banknote from 'lucide-react-native/dist/esm/icons/banknote.js';
import Car from 'lucide-react-native/dist/esm/icons/car.js';
import TrendingUp from 'lucide-react-native/dist/esm/icons/trending-up.js';
import { useRouter } from 'expo-router';
import { format } from 'date-fns/format';
import { subDays } from 'date-fns/subDays';
import { addDays } from 'date-fns/addDays';
import { subMonths } from 'date-fns/subMonths';
import { addMonths } from 'date-fns/addMonths';
import { subYears } from 'date-fns/subYears';
import { addYears } from 'date-fns/addYears';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';
import { startOfYear } from 'date-fns/startOfYear';
import { endOfYear } from 'date-fns/endOfYear';
import { BengkelPaymentModal, PaymentItem } from '../../components/BengkelPaymentModal';
import { id as localeID } from 'date-fns/locale/id';
import { formatDistanceToNow } from 'date-fns/formatDistanceToNow';
import {
    useTransaksiBengkelAntrian,
    useTransaksiBengkelDetail,
    useTransaksiBengkelSummary,
    useUpdateTransaksiBengkelStatus,
    useUpdateTransaksiBengkelPayment,
    useUpdateTransaksiBengkelDetailTanggal,
    useVoidTransaksiBengkel,
    useSparePartsList
} from '../../hooks/useBengkel';
import { useMobilList } from '../../hooks/useMobil';
import { formatCurrency, formatDateTime, formatNumber, formatQty } from '../../utils/format';
import {
    buildSoldMobilIdSet,
    formatBengkelWorkStatusLabel,
    formatBengkelPaymentStatusLabel,
    getBengkelQueuePaymentStatus,
    isBengkelTransactionLocked,
    isBengkelTransactionVoided,
} from '../../utils/bengkelTransaction';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import { useUIStore } from '../../store/useUIStore';
import { printReceipt } from '../../utils/printReceipt';
import { buildBengkelPrintData } from '../../utils/buildPrintReceiptData';
import { printSettingsService, PrintSettings } from '../../utils/printSettings';
import {
    buildPublicReceiptShareUrl,
    sharePublicReceiptLink,
} from '../../utils/sharePublicReceipt';
import { getErrorMessage } from '../../utils/error';

export default function QueueScreen() {
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const themeColors = useUIStore((s) => s.themeColors);

    // Filters and search state
    const [date, setDate] = useState(new Date());
    const [dateMode, setDateMode] = useState<'all' | 'daily' | 'monthly' | 'yearly'>('daily');
    const [datePickerModalOpen, setDatePickerModalOpen] = useState(false);
    const [queueSearchQuery, setQueueSearchQuery] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    useEffect(() => {
        // Berhenti mengetik ~700 ms dulu baru mencari; tombol cari di keyboard mencari langsung.
        const t = setTimeout(() => setDebouncedSearch(queueSearchQuery.trim()), 700);
        return () => clearTimeout(t);
    }, [queueSearchQuery]);
    const [queueWorkStatusFilter, setQueueWorkStatusFilter] = useState<'ALL' | 'antre' | 'proses' | 'selesai' | 'batal'>('ALL');
    const [queuePaymentFilter, setQueuePaymentFilter] = useState<'ALL' | 'LUNAS' | 'BELUM_LUNAS' | 'BELUM_BAYAR' | 'BATAL'>('ALL');
    const [refreshing, setRefreshing] = useState(false);

    // Detail Modal State
    const [selectedItem, setSelectedItem] = useState<any | null>(null);
    const [detailModalOpen, setDetailModalOpen] = useState(false);
    // Ubah tanggal input per item (metadata tampilan, bukan tanggal akuntansi nota).
    const [detailDateTarget, setDetailDateTarget] = useState<{
        transaksiId: number;
        jenis: 'part' | 'jasa';
        detailId: number;
        nama: string;
    } | null>(null);
    const [detailDateValue, setDetailDateValue] = useState('');
    const [detailDateError, setDetailDateError] = useState('');
    const [detailDateModalOpen, setDetailDateModalOpen] = useState(false);
    // Detail nota (memuat nota tambahan turunan) hanya diambil saat sheet detail dibuka.
    const { data: selectedAntrianDetail } = useTransaksiBengkelDetail(selectedItem?.id ?? null, {
        enabled: detailModalOpen && !!selectedItem?.id,
    });
    // Rincian Item: yang lama di atas, yang terbaru di paling bawah. Item tanpa tanggal input (data lama) di atas.
    const urutTerbaru = (arr: any[]) =>
        [...arr].sort((a, b) => {
            const ta = a?.created_at ? new Date(a.created_at).getTime() : 0;
            const tb = b?.created_at ? new Date(b.created_at).getTime() : 0;
            return ta - tb;
        });
    // Item nota tambahan ikut ditampilkan di Rincian Item nota induknya.
    const itemTambahanParts = (selectedAntrianDetail?.nota_tambahan ?? []).flatMap((anak: any) =>
        (anak.detail_parts ?? []).map((p: any) => ({ ...p, _dari: anak.nomor_transaksi, _transaksi_id: anak.id })));
    const itemTambahanJasa = (selectedAntrianDetail?.nota_tambahan ?? []).flatMap((anak: any) =>
        (anak.detail_services ?? []).map((sv: any) => ({ ...sv, _dari: anak.nomor_transaksi, _transaksi_id: anak.id })));
    // Detail nota induk diambil dari respons detail (bukan baris list) supaya
    // perubahan tanggal item langsung terlihat setelah query di-invalidate.
    const parentParts = selectedAntrianDetail?.detail_parts ?? selectedItem?.detail_parts ?? [];
    const parentServices = selectedAntrianDetail?.detail_services ?? selectedItem?.detail_services ?? [];
    const notaTambahanTotal = (selectedAntrianDetail?.nota_tambahan ?? []).reduce(
        (total: number, anak: { grand_total?: number | string | null }) => total + Number(anak.grand_total || 0),
        0,
    );
    const totalNotaInduk = Number(selectedItem?.grand_total || 0);
    const totalGabunganNota = totalNotaInduk + notaTambahanTotal;

    // Print State
    const [printSettings, setPrintSettings] = useState<PrintSettings | null>(null);
    const [printing, setPrinting] = useState(false);

    // Payment State
    const [paymentSheetOpen, setPaymentSheetOpen] = useState(false);
    const updateTransaksiMutation = useUpdateTransaksiBengkelPayment();
    const updateDetailDateMutation = useUpdateTransaksiBengkelDetailTanggal();
    const queryClient = useQueryClient();

    // Dialog State
    const [dialogConfig, setDialogConfig] = useState<any>({
        visible: false,
        title: '',
        message: '',
        variant: 'info'
    });

    const { tanggal_dari, tanggal_sampai } = useMemo(() => {
        if (dateMode === 'all') {
            return { tanggal_dari: undefined, tanggal_sampai: undefined };
        }
        if (dateMode === 'monthly') {
            return {
                tanggal_dari: format(startOfMonth(date), 'yyyy-MM-dd'),
                tanggal_sampai: format(endOfMonth(date), 'yyyy-MM-dd'),
            };
        }
        if (dateMode === 'yearly') {
            return {
                tanggal_dari: format(startOfYear(date), 'yyyy-MM-dd'),
                tanggal_sampai: format(endOfYear(date), 'yyyy-MM-dd'),
            };
        }
        const str = format(date, 'yyyy-MM-dd');
        return { tanggal_dari: str, tanggal_sampai: str };
    }, [date, dateMode]);

    useEffect(() => {
        printSettingsService.getSettings()
            .then(setPrintSettings)
            .catch((error) => console.error('Failed to load print settings:', error));
    }, []);

    // Data fetching
    // Saat kata cari berganti, hasil lama tetap tampil (bukan skeleton) supaya input tidak ter-unmount dan keyboard tidak tertutup.
    const {
        data: queueData,
        isLoading,
        refetch,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
    } = useTransaksiBengkelAntrian({
        tanggal_dari,
        tanggal_sampai,
        search: debouncedSearch || undefined,
        status_pengerjaan: queueWorkStatusFilter === 'ALL' ? 'ALL' : queueWorkStatusFilter.toUpperCase(),
        pembayaran: queuePaymentFilter,
        // Nota tambahan posting bulanan bukan order baru; sembunyikan dari antrian.
        sembunyikan_tambahan: true,
    }, { placeholderData: keepPreviousData });

    const { data: summary, refetch: refetchSummary } = useTransaksiBengkelSummary({
        tanggal_dari,
        tanggal_sampai
    });

    const { data: mobilData } = useMobilList({ status: 'TERJUAL', limit: 500 });

    const updateStatsMutation = useUpdateTransaksiBengkelStatus();
    const voidTransaksiMutation = useVoidTransaksiBengkel();

    const [voidAlasanTarget, setVoidAlasanTarget] = useState<any | null>(null);

    const handleVoidTransaction = (item: any) => {
        if (!item?.id) return;
        setDetailModalOpen(false);
        setVoidAlasanTarget(item);
    };

    const submitVoidTransaction = async (alasan: string) => {
        const item = voidAlasanTarget;
        if (!item) return;
        try {
            await voidTransaksiMutation.mutateAsync({ id: item.id, alasan });
            setVoidAlasanTarget(null);
            setSelectedItem(null);
            refetch();
            refetchSummary();
            setDialogConfig({
                visible: true,
                title: 'Transaksi Dibatalkan',
                message: `Transaksi ${item.nomor_transaksi} berhasil dibatalkan.`,
                variant: 'success',
                type: 'alert'
            });
        } catch (error: any) {
            setVoidAlasanTarget(null);
            setDialogConfig({
                visible: true,
                title: 'Gagal',
                message: getErrorMessage(error, 'Gagal membatalkan transaksi.'),
                variant: 'error',
                type: 'alert'
            });
        }
    };

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await refetch();
        await refetchSummary();
        setRefreshing(false);
    }, [refetch, refetchSummary]);

    const openDetailDateEditor = (row: any, jenis: 'part' | 'jasa') => {
        const transaksiId = Number(row?._transaksi_id || selectedItem?.id);
        const detailId = Number(row?.id);
        if (!transaksiId || !detailId) return;
        const raw = row?.created_at ? new Date(row.created_at) : new Date();
        const current = Number.isNaN(raw.getTime()) ? new Date() : raw;
        setDetailDateTarget({
            transaksiId,
            jenis,
            detailId,
            nama: jenis === 'part'
                ? (row?.spare_part_nama || row?.spare_part?.nama || 'Sparepart')
                : (row?.nama_jasa || 'Jasa'),
        });
        setDetailDateValue(format(current, 'yyyy-MM-dd'));
        setDetailDateError('');
        setDetailDateModalOpen(true);
    };

    const submitDetailDate = async () => {
        if (!detailDateTarget) return;
        const value = detailDateValue.trim();
        const parsed = new Date(`${value}T00:00:00`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || format(parsed, 'yyyy-MM-dd') !== value) {
            setDetailDateError('Format tanggal tidak valid. Gunakan YYYY-MM-DD.');
            return;
        }
        if (value > format(new Date(), 'yyyy-MM-dd')) {
            setDetailDateError('Tanggal tidak boleh melewati hari ini.');
            return;
        }
        const { transaksiId, jenis, detailId } = detailDateTarget;
        try {
            await updateDetailDateMutation.mutateAsync({ transaksiId, jenis, detailId, tanggal: value });
            setDetailDateModalOpen(false);
            setDetailDateTarget(null);
            setDialogConfig({
                visible: true,
                title: 'Tanggal Diperbarui',
                message: 'Tanggal input item berhasil diubah.',
                variant: 'success',
                type: 'alert',
            });
        } catch (error: any) {
            setDetailDateError(getErrorMessage(error, 'Gagal mengubah tanggal item.'));
        }
    };

    // No force-refetch on focus (menu lag). Pull-to-refresh still available.

    // Mobil TERJUAL dipakai untuk menampilkan status bayar lunas (bukan menyembunyikan antrian).
    const soldCars = useMemo(() => {
        const rows = Array.isArray(mobilData) ? mobilData : (mobilData?.data || []);
        return buildSoldMobilIdSet(rows);
    }, [mobilData]);

    // Baris yang sudah dimuat dari server (sudah difilter di server). Hitungan chip & total dari backend.
    const queue = useMemo(() => (queueData?.pages ?? []).flatMap((p: any) => p?.data ?? []), [queueData]);
    const todayQueue = queue;
    const queueTotal = Number(queueData?.pages?.[0]?.total ?? 0);
    const queueCounts = queueData?.pages?.[0]?.counts;

    const getQueuePaymentStatus = useCallback((item: any) => {
        return getBengkelQueuePaymentStatus(item, soldCars);
    }, [soldCars]);

    const getPaidSummary = useCallback((item: any) => {
        const paid = Number(item?.jumlah_bayar || 0);
        const total = Number(item?.grand_total || 0);
        const paymentStatus = getBengkelQueuePaymentStatus(item, soldCars);
        const isInternal = paymentStatus === 'INTERNAL';
        const isLunas = paymentStatus === 'LUNAS';
        return {
            paid: isLunas && paid < total ? total : paid,
            total,
            isLunas,
            isInternal,
            hasPartialPayment: paymentStatus === 'BELUM_LUNAS',
            remaining: isInternal || isLunas ? 0 : Math.max(0, total - paid),
        };
    }, [soldCars]);

    const queuePaymentStats = useMemo(
        () => queueCounts?.payment ?? { total: 0, LUNAS: 0, BELUM_LUNAS: 0, BELUM_BAYAR: 0, BATAL: 0, INTERNAL: 0 },
        [queueCounts],
    );

    const queueWorkStatusStats = useMemo(
        () => queueCounts?.work ?? { total: 0, antre: 0, proses: 0, selesai: 0, batal: 0 },
        [queueCounts],
    );

    // Filter status dan pencarian sudah dijalankan di server (lihat useTransaksiBengkelAntrian).
    const queueSheetItems = todayQueue;

    // Waktu relatif per row dihitung sekali per perubahan list — bukan per render.
    // formatDistanceToNow + locale di Hermes mahal; dipanggil per row per render
    // sebelumnya (tiap ketik search / buka-tutup modal = 100x hitung ulang).
    const timeAgoMap = useMemo(() => {
        const map = new Map<number, string>();
        for (const item of queueSheetItems) {
            try {
                map.set(Number(item.id), item.created_at
                    ? formatDistanceToNow(new Date(item.created_at), { addSuffix: true, locale: localeID })
                    : '-');
            } catch {
                map.set(Number(item.id), '-');
            }
        }
        return map;
    }, [queueSheetItems]);

    const handlePrev = () => {
        if (dateMode === 'all') return;
        if (dateMode === 'monthly') setDate(curr => subMonths(curr, 1));
        else if (dateMode === 'yearly') setDate(curr => subYears(curr, 1));
        else setDate(curr => subDays(curr, 1));
    };

    const handleNext = () => {
        if (dateMode === 'all') return;
        if (dateMode === 'monthly') setDate(curr => addMonths(curr, 1));
        else if (dateMode === 'yearly') setDate(curr => addYears(curr, 1));
        else setDate(curr => addDays(curr, 1));
    };

    const getFormattedDate = () => {
        if (dateMode === 'all') return 'Semua Waktu';
        if (dateMode === 'monthly') return format(date, 'MMMM yyyy', { locale: localeID });
        if (dateMode === 'yearly') return `Tahun ${format(date, 'yyyy')}`;
        return format(date, 'dd MMMM yyyy', { locale: localeID });
    };

    const handlePrintReceipt = async (item: any) => {
        try {
            setPrinting(true);
            const latestSettings = await printSettingsService.getSettings();
            setPrintSettings(latestSettings);
            await printReceipt(buildBengkelPrintData(item), latestSettings);
            setDialogConfig({
                visible: true,
                title: 'Sukses',
                message: 'Struk berhasil dicetak',
                variant: 'success',
            });
        } catch (error) {
            setDialogConfig({
                visible: true,
                title: 'Error',
                message: getErrorMessage(error, 'Gagal mencetak struk'),
                variant: 'error',
            });
        } finally {
            setPrinting(false);
        }
    };

    const handleSharePublicReceipt = async (item: any) => {
        const receiptToken = item?.public_receipt_token;
        if (!receiptToken) {
            setDialogConfig({
                visible: true,
                title: 'Token Tidak Tersedia',
                message: 'Token struk publik belum tersedia untuk transaksi ini.',
                variant: 'error',
            });
            return;
        }

        try {
            const shareUrl = await buildPublicReceiptShareUrl('bengkel', receiptToken);
            const result = await sharePublicReceiptLink({
                shareUrl,
                transactionNumber: item?.nomor_transaksi,
                receiptType: 'bengkel',
                receiptId: receiptToken,
                onCopied: () => {
                    setDialogConfig({
                        visible: true,
                        title: 'Berhasil',
                        message: Platform.OS === 'web'
                            ? 'Link disalin. Gambar struk diunduh bila tersedia — lampirkan manual di chat.'
                            : 'Link struk publik telah disalin ke clipboard.',
                        variant: 'success',
                    });
                },
                onShared: () => {
                    setDialogConfig({
                        visible: true,
                        title: 'Berhasil',
                        message: 'Struk berhasil dibagikan.',
                        variant: 'success',
                    });
                },
            });
            if (result === 'cancelled') {
                // user dismissed sheet — silent
            }
        } catch (error: any) {
            setDialogConfig({
                visible: true,
                title: 'Gagal',
                message: getErrorMessage(error, 'Gagal membagikan link struk'),
                variant: 'error',
            });
        }
    };

    const openEditTransaction = (item: any) => {
        if (!item?.id) return;
        if (isBengkelTransactionLocked(item)) {
            setDialogConfig({
                visible: true,
                title: 'Tidak Dapat Diedit',
                message: 'Transaksi sudah lunas dan selesai.',
                variant: 'warning',
            });
            return;
        }
        setDetailModalOpen(false);
        router.push({ pathname: '/bengkel/transaksi', params: { mode: 'all', transactionId: String(item.id) } } as any);
    };

    const openQueueTransactionMode = (mode: 'sparepart' | 'servis', item: any) => {
        if (isBengkelTransactionLocked(item)) {
            setDialogConfig({
                visible: true,
                title: 'Tidak Dapat Diedit',
                message: 'Transaksi sudah lunas dan selesai.',
                variant: 'warning',
            });
            return;
        }
        setDetailModalOpen(false);
        router.push({ pathname: '/bengkel/transaksi', params: { mode, transactionId: String(item.id) } } as any);
    };

    const updateStatus = async (id: number, newStatus: string) => {
        try {
            await updateStatsMutation.mutateAsync({ id, status: newStatus });
            refetch();
            refetchSummary();
            setDetailModalOpen(false);
            setDialogConfig({
                visible: true,
                title: 'Status Diperbarui',
                message: `Status pengerjaan unit berhasil diubah menjadi ${newStatus.toUpperCase()}`,
                variant: 'success'
            });
        } catch (error) {
            console.error('Failed to update status:', error);
            setDialogConfig({
                visible: true,
                title: 'Gagal Update',
                message: 'Gagal merubah status pengerjaan.',
                variant: 'error'
            });
        }
    };

    const handleBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/bengkel');
        }
    };

    const isSelectedToday = useMemo(() => format(date, 'yyyy-MM-dd') === format(new Date(), 'yyyy-MM-dd'), [date]);

    const dayStats = useMemo(() => ({
        total: summary?.total_transaksi ?? todayQueue.length,
        omzet: summary?.total_penjualan ?? 0,
        piutang: summary?.piutang_nilai ?? 0,
        piutangCount: summary?.piutang_count ?? queuePaymentStats.BELUM_LUNAS + queuePaymentStats.BELUM_BAYAR,
        proses: summary?.proses ?? queueWorkStatusStats.proses,
    }), [summary, todayQueue.length, queuePaymentStats, queueWorkStatusStats.proses]);

    const getWorkStatusTheme = (status?: string | null) => {
        const normalized = String(status || 'antre').toLowerCase();
        if (normalized === 'proses') return { bg: 'bg-blue-50', border: 'border-blue-100', text: 'text-blue-700', accent: '#2563EB' };
        if (normalized === 'selesai') return { bg: 'bg-emerald-50', border: 'border-emerald-100', text: 'text-emerald-700', accent: '#059669' };
        if (normalized === 'batal') return { bg: 'bg-rose-50', border: 'border-rose-100', text: 'text-rose-700', accent: '#F43F5E' };
        return { bg: 'bg-amber-50', border: 'border-amber-100', text: 'text-amber-700', accent: '#D97706' };
    };

    const getPaymentBadgeVariant = (item: any): 'success' | 'warning' | 'error' | 'info' | 'neutral' => {
        const status = getQueuePaymentStatus(item);
        if (status === 'INTERNAL') return 'neutral';
        if (status === 'LUNAS') return 'success';
        if (status === 'BATAL') return 'error';
        if (status === 'BELUM_LUNAS') return 'warning';
        return 'info';
    };

    const renderQueueCard = (item: any) => {
        const workTheme = getWorkStatusTheme(item.status_pengerjaan);
        const payment = getPaidSummary(item);
        const itemCount = (item.detail_services?.length || 0) + (item.detail_parts?.length || 0);
        const isActiveWork = ['antre', 'proses'].includes(String(item.status_pengerjaan || '').toLowerCase());

        return (
            <Pressable
                onPress={() => {
                    setSelectedItem(item);
                    setDetailModalOpen(true);
                }}
                className="bg-surface p-4 rounded-[28px] mb-4 border border-transparent shadow-sm active:scale-[0.98]"
            >
                <View className="flex-row items-start">
                    <View className={`w-14 h-14 rounded-2xl items-center justify-center mr-3 border ${workTheme.bg} ${workTheme.border}`}>
                        <Car size={20} color={workTheme.accent} />
                        <Typography weight="bold" className={`text-[8px] mt-0.5 uppercase tracking-tighter ${workTheme.text}`} numberOfLines={1}>
                            {(item.nomor_plat || '-').slice(0, 8)}
                        </Typography>
                    </View>

                    <View className="flex-1">
                        <View className="flex-row items-start justify-between gap-2">
                            <View className="flex-1 mr-2">
                                <Typography weight="bold" className="text-textMain text-sm" numberOfLines={1}>
                                    {item.nama_customer || item.customer_nama || 'Umum'}
                                </Typography>
                                <Typography className="text-textGray text-[11px] mt-0.5" numberOfLines={1}>
                                    {item.nomor_plat || '-'} • {item.jenis_kendaraan || '-'}
                                </Typography>
                                <Typography className="text-textGray text-[10px] mt-1" numberOfLines={1}>
                                    {item.nomor_transaksi || '-'}
                                </Typography>
                            </View>
                            <View className="items-end gap-1">
                                <Badge
                                    label={formatBengkelWorkStatusLabel(item.status_pengerjaan)}
                                    variant={
                                        item.status_pengerjaan === 'proses' ? 'info' :
                                        item.status_pengerjaan === 'selesai' ? 'success' :
                                        item.status_pengerjaan === 'batal' ? 'error' : 'warning'
                                    }
                                />
                                <Badge
                                    label={formatBengkelPaymentStatusLabel(getQueuePaymentStatus(item))}
                                    variant={getPaymentBadgeVariant(item)}
                                />
                            </View>
                        </View>

                        <View className="flex-row items-center justify-between mt-3 pt-3 border-t border-transparent">
                            <View className="flex-row items-center flex-1 mr-2">
                                <Clock size={12} color={themeColors.textGray} />
                                <Typography className="text-textGray text-[10px] font-semibold ml-1">
                                    {timeAgoMap.get(Number(item.id)) ?? '-'}
                                </Typography>
                                {itemCount > 0 && (
                                    <Typography className="text-textGray text-[10px] ml-2">
                                        • {itemCount} item
                                    </Typography>
                                )}
                                {Number(item.grand_total || 0) <= 0 && itemCount === 0 && (
                                    <View className="ml-2 px-1.5 py-0.5 rounded-md bg-background border border-border">
                                        <Typography className="text-textGray text-[8px] font-bold uppercase">Belum tagihan</Typography>
                                    </View>
                                )}
                            </View>
                            <View className="items-end">
                                {payment.hasPartialPayment && (
                                    <Typography className="text-amber-600 text-[9px] font-bold">
                                        Terbayar {formatCurrency(payment.paid)}
                                    </Typography>
                                )}
                                <Typography
                                    weight="bold"
                                    className={`text-sm ${Number(item.grand_total || 0) <= 0 && itemCount === 0 ? 'text-textGray' : 'text-primary'}`}
                                >
                                    {Number(item.grand_total || 0) <= 0 && itemCount === 0
                                        ? 'Belum tagihan'
                                        : formatCurrency(item.grand_total || 0)}
                                </Typography>
                            </View>
                        </View>

                        {!isBengkelTransactionLocked(item) && !isBengkelTransactionVoided(item) && (
                            <View className="flex-row items-center mt-3 pt-3 border-t border-transparent gap-2">
                                {[
                                    { label: 'Sparepart', mode: 'sparepart', icon: Package, color: '#059669' },
                                    { label: 'Servis', mode: 'servis', icon: Wrench, color: '#2563EB' },
                                ].map((action) => {
                                    const ActionIcon = action.icon;
                                    return (
                                        <Pressable
                                            key={action.label}
                                            onPress={(event: any) => {
                                                event?.stopPropagation?.();
                                                openQueueTransactionMode(action.mode as 'sparepart' | 'servis', item);
                                            }}
                                            className="flex-1 h-9 rounded-xl bg-background border border-transparent flex-row items-center justify-center active:scale-95"
                                        >
                                            <ActionIcon size={13} color={action.color} />
                                            <Typography weight="bold" className="text-[9px] text-textMain ml-1" numberOfLines={1}>
                                                {action.label}
                                            </Typography>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        )}
                    </View>
                </View>
            </Pressable>
        );
    };

    const listHeader = (
        <View>
            <View className="flex-row gap-3 mb-4">
                {[
                    { label: 'Total Antrian', value: formatNumber(dayStats.total), icon: ListOrdered, color: themeColors.primary, bg: 'bg-primary/5' },
                    { label: 'Omzet', value: formatCurrency(dayStats.omzet), icon: TrendingUp, color: '#059669', bg: 'bg-emerald-50' },
                    { label: 'Piutang', value: formatCurrency(dayStats.piutang), icon: Banknote, color: '#D97706', bg: 'bg-amber-50', sub: `${dayStats.piutangCount} order` },
                ].map((stat) => {
                    const StatIcon = stat.icon;
                    return (
                        <View key={stat.label} className={`flex-1 ${stat.bg} rounded-2xl p-3 border border-transparent`}>
                            <View className="flex-row items-center mb-2">
                                <StatIcon size={14} color={stat.color} />
                                <Typography className="text-[9px] font-bold text-textGray ml-1.5 uppercase tracking-wide">{stat.label}</Typography>
                            </View>
                            <Typography weight="bold" className="text-textMain text-sm" numberOfLines={1}>{stat.value}</Typography>
                            {stat.sub ? (
                                <Typography className="text-[9px] text-textGray mt-0.5">{stat.sub}</Typography>
                            ) : null}
                        </View>
                    );
                })}
            </View>

            <View className="bg-surface border border-transparent rounded-2xl p-3 mb-4">
                <View className="flex-row items-center justify-center gap-1.5 mb-2.5 pb-2.5 border-b border-transparent">
                    {[
                        { id: 'all', label: 'Semua' },
                        { id: 'daily', label: 'Harian' },
                        { id: 'monthly', label: 'Bulanan' },
                        { id: 'yearly', label: 'Tahunan' },
                    ].map((m) => (
                        <Pressable
                            key={m.id}
                            onPress={() => setDateMode(m.id as any)}
                            className={`px-3 py-1.5 rounded-full border ${dateMode === m.id ? 'bg-primary border-primary' : 'bg-background border-transparent'}`}
                        >
                            <Typography className={`text-[10px] font-bold ${dateMode === m.id ? 'text-white' : 'text-textGray'}`}>
                                {m.label}
                            </Typography>
                        </Pressable>
                    ))}
                </View>

                <View className="flex-row justify-between items-center">
                    <Pressable
                        onPress={handlePrev}
                        className="w-10 h-10 bg-background rounded-full items-center justify-center border border-transparent active:scale-95"
                    >
                        <ChevronLeft size={20} color={themeColors.text} />
                    </Pressable>

                    <Pressable
                        onPress={() => setDatePickerModalOpen(true)}
                        className="items-center flex-1 mx-2 py-1 rounded-xl active:bg-background flex-row justify-center"
                    >
                        <Calendar size={16} color={themeColors.primary} />
                        <Typography variant="body2" weight="bold" className="text-textMain ml-2">
                            {getFormattedDate()}
                        </Typography>
                        <ChevronRight size={14} color={themeColors.textGray} className="ml-1" />
                    </Pressable>

                    <Pressable
                        onPress={handleNext}
                        className="w-10 h-10 bg-background rounded-full items-center justify-center border border-transparent active:scale-95"
                    >
                        <ChevronRight size={20} color={themeColors.text} />
                    </Pressable>
                </View>
            </View>

            <View className="flex-row items-center bg-background border border-transparent rounded-2xl px-4 h-12 mb-3">
                <Search size={18} color={themeColors.textGray} />
                <TextInput
                    value={queueSearchQuery}
                    onChangeText={setQueueSearchQuery}
                    placeholder="Cari plat, customer, nomor transaksi..."
                    placeholderTextColor={themeColors.textGray}
                    className="flex-1 ml-3 text-sm font-medium text-textMain"
                    returnKeyType="search"
                    onSubmitEditing={() => setDebouncedSearch(queueSearchQuery.trim())}
                    autoCorrect={false}
                    autoCapitalize="none"
                />
                {queueSearchQuery.length > 0 && (
                    <Pressable onPress={() => setQueueSearchQuery('')} className="p-1">
                        <X size={16} color={themeColors.textGray} />
                    </Pressable>
                )}
            </View>

            <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2 ml-1">
                Status Pengerjaan
            </Typography>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
                {[
                    { id: 'ALL', label: 'Semua', count: queueWorkStatusStats.total, active: 'bg-primary border-primary', inactive: 'bg-surface border-border', text: 'text-textGray' },
                    { id: 'antre', label: 'Antre', count: queueWorkStatusStats.antre, active: 'bg-amber-500 border-amber-500', inactive: 'bg-amber-50 border-amber-100', text: 'text-amber-700' },
                    { id: 'proses', label: 'Proses', count: queueWorkStatusStats.proses, active: 'bg-blue-500 border-blue-500', inactive: 'bg-blue-50 border-blue-100', text: 'text-blue-700' },
                    { id: 'selesai', label: 'Selesai', count: queueWorkStatusStats.selesai, active: 'bg-emerald-500 border-emerald-500', inactive: 'bg-emerald-50 border-emerald-100', text: 'text-emerald-700' },
                    { id: 'batal', label: 'Dibatalkan', count: queueWorkStatusStats.batal, active: 'bg-rose-500 border-rose-500', inactive: 'bg-rose-50 border-rose-100', text: 'text-rose-700' },
                ].map((filter) => {
                    const isActive = queueWorkStatusFilter === filter.id;
                    return (
                        <Pressable
                            key={filter.id}
                            onPress={() => setQueueWorkStatusFilter(filter.id as any)}
                            className={`px-4 py-2 rounded-full border mr-2 flex-row items-center ${isActive ? filter.active : filter.inactive}`}
                        >
                            <Typography variant="caption" weight="bold" className={isActive ? 'text-white' : filter.text}>
                                {filter.label}
                            </Typography>
                            <View className={`ml-1.5 px-1.5 min-w-[18px] rounded-full items-center justify-center ${isActive ? 'bg-white/25' : 'bg-border'}`}>
                                <Typography className={`text-[9px] font-bold ${isActive ? 'text-white' : filter.text}`}>
                                    {formatNumber(filter.count)}
                                </Typography>
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>

            <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2 ml-1">
                Status Pembayaran
            </Typography>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-4">
                {[
                    { id: 'ALL', label: 'Semua Bayar', count: queuePaymentStats.total, active: 'bg-primary border-primary', inactive: 'bg-surface border-border', text: 'text-textGray' },
                    { id: 'BELUM_LUNAS', label: 'Belum Lunas', count: queuePaymentStats.BELUM_LUNAS, active: 'bg-amber-500 border-amber-500', inactive: 'bg-amber-50 border-amber-100', text: 'text-amber-700' },
                    { id: 'BELUM_BAYAR', label: 'Belum Bayar', count: queuePaymentStats.BELUM_BAYAR, active: 'bg-orange-500 border-orange-500', inactive: 'bg-orange-50 border-orange-100', text: 'text-orange-700' },
                    { id: 'LUNAS', label: 'Lunas', count: queuePaymentStats.LUNAS, active: 'bg-emerald-500 border-emerald-500', inactive: 'bg-emerald-50 border-emerald-100', text: 'text-emerald-700' },
                    { id: 'BATAL', label: 'Dibatalkan', count: queuePaymentStats.BATAL, active: 'bg-rose-500 border-rose-500', inactive: 'bg-rose-50 border-rose-100', text: 'text-rose-700' },
                ].map((filter) => {
                    const isActive = queuePaymentFilter === filter.id;
                    return (
                        <Pressable
                            key={filter.id}
                            onPress={() => setQueuePaymentFilter(filter.id as any)}
                            className={`px-4 py-2 rounded-full border mr-2 flex-row items-center ${isActive ? filter.active : filter.inactive}`}
                        >
                            <Typography variant="caption" weight="bold" className={isActive ? 'text-white' : filter.text}>
                                {filter.label}
                            </Typography>
                            <View className={`ml-1.5 px-1.5 min-w-[18px] rounded-full items-center justify-center ${isActive ? 'bg-white/25' : 'bg-border'}`}>
                                <Typography className={`text-[9px] font-bold ${isActive ? 'text-white' : filter.text}`}>
                                    {formatNumber(filter.count)}
                                </Typography>
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>

            {dayStats.proses > 0 && queueWorkStatusFilter !== 'proses' && (
                <Pressable
                    onPress={() => setQueueWorkStatusFilter('proses')}
                    className="bg-blue-50 border border-blue-100 rounded-2xl p-4 mb-4 flex-row items-center active:opacity-90"
                >
                    <View className="bg-blue-500 p-2 rounded-full mr-3">
                        <Wrench size={18} color="white" />
                    </View>
                    <View className="flex-1">
                        <Typography variant="body2" weight="bold" className="text-blue-800">Sedang Dikerjakan</Typography>
                        <Typography variant="caption" className="text-blue-700/80">{dayStats.proses} order dalam proses — ketuk untuk filter</Typography>
                    </View>
                    <ChevronRight size={18} color="#2563EB" />
                </Pressable>
            )}

            <View className="flex-row items-center justify-between mb-3 px-1">
                <Typography className="text-[10px] font-bold text-textGray uppercase tracking-widest">
                    Daftar Antrian
                </Typography>
                <Typography className="text-[10px] font-bold text-primary">
                    {queueTotal} order
                </Typography>
            </View>
        </View>
    );

    return (
        <View className="flex-1 bg-background">
            <StatusBar barStyle="dark-content" />

            <Header
                title="Antrian Bengkel"
                subtitle="Monitor order, status & pembayaran"
                showBackButton
                onBackButtonPress={handleBack}
                showProfile={false}
                showBell={false}
                rightElement={
                    <Pressable
                        onPress={() => router.push('/bengkel/order')}
                        className="bg-primary px-4 py-2 rounded-xl flex-row items-center active:opacity-90"
                    >
                        <Plus size={16} color="white" />
                        <Typography weight="bold" className="text-white text-xs ml-1">Order Baru</Typography>
                    </Pressable>
                }
            />

            {isLoading ? (
                <View className="flex-1 px-6 pt-6">
                    <SkeletonCard />
                    <SkeletonCard />
                    <SkeletonCard />
                </View>
            ) : (
                <FlatList
                    data={queueSheetItems}
                    onEndReached={() => {
                        if (hasNextPage && !isFetchingNextPage) fetchNextPage();
                    }}
                    onEndReachedThreshold={0.5}
                    ListFooterComponent={isFetchingNextPage ? <ActivityIndicator className="my-4" color={themeColors.primary} /> : null}
                    keyExtractor={(item: any) => String(item.id)}
                    initialNumToRender={12}
                    maxToRenderPerBatch={12}
                    windowSize={7}
                    updateCellsBatchingPeriod={50}
                    removeClippedSubviews={true}
                    contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 16, paddingBottom: getCustomTabBarBottomPadding(insets.bottom, 24) }}
                    ListHeaderComponent={listHeader}
                    refreshControl={
                        <RNRefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={themeColors.primary} />
                    }
                    renderItem={({ item }) => renderQueueCard(item)}
                    ListEmptyComponent={
                        <EmptyState
                            title="Antrian Masih Kosong"
                            description={queueSearchQuery || queueWorkStatusFilter !== 'ALL' || queuePaymentFilter !== 'ALL'
                                ? 'Tidak ada order yang cocok dengan filter saat ini.'
                                : 'Tidak ada data antrian untuk tanggal ini.'}
                            icon={Clock}
                        />
                    }
                    showsVerticalScrollIndicator={false}
                />
            )}

            {/* Queue Detail Modal */}
            {selectedItem && (
                <Modal
                    visible={detailModalOpen}
                    transparent
                    animationType="slide"
                    onRequestClose={() => {
                        if (detailDateModalOpen) {
                            if (!updateDetailDateMutation.isPending) setDetailDateModalOpen(false);
                            return;
                        }
                        setDetailModalOpen(false);
                    }}
                    statusBarTranslucent
                >
                    <View className="flex-1 justify-end bg-black/50">
                        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => setDetailModalOpen(false)} />
                        <BoundedSheetPanel
                            maxHeightRatio={0.88}
                            bottomInset={insets.bottom}
                            style={{ paddingHorizontal: 24, paddingTop: 24 }}
                        >
                            <View className="flex-row justify-between items-center mb-4">
                                <View className="flex-1 mr-3">
                                    <Typography variant="h3" weight="bold">Detail Antrian</Typography>
                                    <Typography className="text-textGray text-xs mt-0.5" numberOfLines={1}>
                                        {selectedItem.nomor_transaksi || '-'} • {selectedItem.nama_customer || 'Umum'}
                                    </Typography>
                                </View>
                                <Pressable onPress={() => setDetailModalOpen(false)} className="w-8 h-8 bg-background rounded-full items-center justify-center">
                                    <X size={18} color={themeColors.textGray} />
                                </Pressable>
                            </View>

                            <BoundedSheetScrollView
                                maxHeightRatio={0.88}
                                headerReserve={72}
                                bottomInset={insets.bottom}
                            >
                                <View className="flex-row justify-between items-start mb-4">
                                    <View className="flex-1 mr-3">
                                        <Typography variant="h2" weight="bold" className="text-xl tracking-tight">
                                            {selectedItem.nama_customer || selectedItem.customer_nama || 'Umum'}
                                        </Typography>
                                        <Typography variant="caption" className="text-textGray mt-0.5">
                                            {selectedItem.nomor_plat || '-'} • {selectedItem.jenis_kendaraan || '-'}
                                        </Typography>
                                    </View>
                                    <Badge
                                        label={formatBengkelWorkStatusLabel(selectedItem.status_pengerjaan)}
                                        variant={
                                            selectedItem.status_pengerjaan === 'proses' ? 'info' :
                                                selectedItem.status_pengerjaan === 'selesai' ? 'success' :
                                                    selectedItem.status_pengerjaan === 'batal' ? 'error' : 'warning'
                                        }
                                    />
                                </View>

                                {/* Item Order Card */}
                                {(selectedAntrianDetail?.nota_tambahan?.length ?? 0) > 0 || selectedItem?.induk_nomor ? (
                                    <Card variant="outlined" className="p-4 border-transparent mb-4 bg-surface/60 rounded-2xl">
                                        <View className="flex-row items-center mb-3">
                                            <Receipt size={15} color={themeColors.primary} />
                                            <Typography variant="caption" weight="bold" className="ml-2 text-primary uppercase tracking-widest">Nota Tambahan</Typography>
                                        </View>
                                        {selectedItem?.induk_nomor ? (
                                            <Typography variant="caption" className="text-textGray mb-2">Nota induk: {selectedItem.induk_nomor}</Typography>
                                        ) : null}
                                        {(selectedAntrianDetail?.nota_tambahan ?? []).map((anak: any) => (
                                            <View key={anak.nomor_transaksi} className="flex-row justify-between items-center py-1.5 border-t border-transparent">
                                                <View className="flex-1 mr-3">
                                                    <Typography variant="body2" weight="semibold" className="text-textMain" numberOfLines={1}>{anak.nomor_transaksi}</Typography>
                                                    <Typography variant="caption" className="text-textGray">{anak.tanggal ?? '-'} • {formatBengkelWorkStatusLabel(String(anak.status_pengerjaan ?? '').toLowerCase())}</Typography>
                                                </View>
                                                <Typography variant="body2" weight="bold" className="text-textMain">{formatCurrency(anak.grand_total)}</Typography>
                                            </View>
                                        ))}
                                    </Card>
                                ) : null}

                                <Card variant="outlined" className="p-4 border-transparent mb-4 bg-surface/60 rounded-2xl">
                                    <View className="flex-row items-center justify-between mb-3">
                                        <View className="flex-row items-center">
                                            <Receipt size={15} color={themeColors.primary} />
                                            <Typography variant="caption" weight="bold" className="ml-2 text-primary uppercase tracking-widest">Rincian Item</Typography>
                                        </View>
                                        <Typography variant="caption" className="text-textGray">
                                            {(parentServices.length || 0) + (parentParts.length || 0) + itemTambahanJasa.length + itemTambahanParts.length} baris
                                        </Typography>
                                    </View>

                                    {urutTerbaru([...parentServices, ...itemTambahanJasa]).map((s: any, idx: number) => (
                                        <View key={`svc-${idx}`} className="flex-row justify-between items-center py-1.5 border-t border-transparent">
                                            <View className="flex-1 mr-3">
                                                <Typography variant="body2" weight="semibold" className="text-textMain" numberOfLines={1}>{s.nama_jasa}</Typography>
                                                <View className="flex-row items-center">
                                                    <Typography variant="caption" className="text-textGray">Jasa{s.created_at ? ` • diinput ${formatDateTime(String(s.created_at))}` : ''}</Typography>
                                                    <Pressable onPress={() => openDetailDateEditor(s, 'jasa')} hitSlop={8} className="ml-1.5 p-0.5">
                                                        <Edit2 size={11} color={themeColors.primary} />
                                                    </Pressable>
                                                </View>
                                            </View>
                                            <Typography variant="body2" weight="bold" className="text-textMain">{formatCurrency(s.harga)}</Typography>
                                        </View>
                                    ))}

                                    {urutTerbaru([...parentParts, ...itemTambahanParts]).map((p: any, idx: number) => (
                                        <View key={`part-${idx}`} className="flex-row justify-between items-center py-1.5 border-t border-transparent">
                                            <View className="flex-1 mr-3">
                                                <Typography variant="body2" weight="semibold" className="text-textMain" numberOfLines={1}>
                                                    {p.spare_part_nama || p.spare_part?.nama || 'Sparepart'}
                                                </Typography>
                                                <View className="flex-row items-center">
                                                    <Typography variant="caption" className="text-textGray">Part x{formatQty(p.qty || 0)}{p.created_at ? ` • diinput ${formatDateTime(String(p.created_at))}` : ''}</Typography>
                                                    <Pressable onPress={() => openDetailDateEditor(p, 'part')} hitSlop={8} className="ml-1.5 p-0.5">
                                                        <Edit2 size={11} color={themeColors.primary} />
                                                    </Pressable>
                                                </View>
                                            </View>
                                            <Typography variant="body2" weight="bold" className="text-textMain">{formatCurrency(p.subtotal || 0)}</Typography>
                                        </View>
                                    ))}
                                </Card>

                                {/* Customer Details Card */}
                                <Card variant="outlined" className="p-4 border-transparent mb-4 bg-surface rounded-2xl">
                                    <View className="flex-row items-center justify-between mb-3">
                                        <View className="flex-row items-center">
                                            <Typography variant="caption" weight="bold" className="text-primary uppercase tracking-widest">Detail Pelanggan</Typography>
                                        </View>
                                    </View>
                                    <View className="flex-row justify-between mb-2">
                                        <Typography variant="caption" className="text-textGray">Nama</Typography>
                                        <Typography variant="body2" weight="medium" className="text-textMain">
                                            {selectedItem?.nama_customer || selectedItem?.customer_nama || '-'}
                                        </Typography>
                                    </View>
                                    <View className="flex-row justify-between mb-2">
                                        <Typography variant="caption" className="text-textGray">No. Polisi</Typography>
                                        <Typography variant="body2" weight="medium" className="text-textMain">
                                            {selectedItem?.nomor_plat || '-'}
                                        </Typography>
                                    </View>
                                    <View className="flex-row justify-between mb-2">
                                        <Typography variant="caption" className="text-textGray">Jenis Kendaraan</Typography>
                                        <Typography variant="body2" weight="medium" className="text-textMain">
                                            {selectedItem?.jenis_kendaraan || '-'}
                                        </Typography>
                                    </View>
                                </Card>

                                {/* Timeline: update pengerjaan, DP, pelunasan */}
                                {(() => {
                                    const rows: { icon: any; label: string; date?: string | null; amount?: number; metode?: string | null; tone: string }[] = [];
                                    rows.push({
                                        icon: Wrench,
                                        label: 'Update terakhir',
                                        date: selectedItem?.updated_at || selectedItem?.created_at,
                                        tone: 'text-primary',
                                    });
                                    rows.push({
                                        icon: Plus,
                                        label: 'Order dibuat',
                                        date: selectedItem?.created_at,
                                        tone: 'text-textGray',
                                    });

                                    const payments: any[] = Array.isArray(selectedItem?.pembayaran) ? selectedItem.pembayaran : [];
                                    const isDp = (p: any) => /dp|uang muka|dibayar sebelum tagihan/i.test(String(p?.catatan || ''));
                                    const dp = payments.filter(isDp);
                                    const pelunasan = payments.filter((p) => !isDp(p));

                                    const sum = (arr: any[]) => arr.reduce((acc, p) => acc + Number(p?.nominal || 0), 0);
                                    // Satu metode → namanya; campur → SPLIT.
                                    const metodeOf = (arr: any[]) => {
                                        const set = new Set(arr.map((p) => String(p?.metode_bayar || '')).filter(Boolean));
                                        if (set.size === 0) return null;
                                        return set.size === 1 ? [...set][0] : 'SPLIT';
                                    };

                                    // DP selalu dipakai tanggal order dibuat — baris piutang DP bisa
                                    // dibuat belakangan, created_at = kapan pelanggan bayar muka.
                                    if (dp.length > 0) {
                                        rows.push({
                                            icon: Banknote,
                                            label: `DP${dp.length > 1 ? ` (${dp.length}x)` : ''}`,
                                            date: selectedItem?.created_at,
                                            amount: sum(dp),
                                            metode: metodeOf(dp),
                                            tone: 'text-amber-600',
                                        });
                                    } else if (Number(selectedItem?.jumlah_bayar || 0) > 0 && selectedItem?.status_bayar === 'CICILAN') {
                                        rows.push({
                                            icon: Banknote,
                                            label: 'DP / pembayaran awal',
                                            date: selectedItem?.created_at,
                                            amount: Number(selectedItem.jumlah_bayar || 0),
                                            metode: selectedItem?.metode_bayar,
                                            tone: 'text-amber-600',
                                        });
                                    }

                                    if (pelunasan.length > 0) {
                                        rows.push({
                                            icon: CheckCircle2,
                                            label: `Pelunasan${pelunasan.length > 1 ? ` (${pelunasan.length}x)` : ''}`,
                                            date: pelunasan[pelunasan.length - 1]?.tanggal,
                                            amount: sum(pelunasan),
                                            metode: metodeOf(pelunasan),
                                            tone: 'text-emerald-600',
                                        });
                                    } else if (selectedItem?.status_bayar === 'LUNAS' && Number(selectedItem?.jumlah_bayar || 0) > 0) {
                                        rows.push({
                                            icon: CheckCircle2,
                                            label: 'Pelunasan',
                                            date: selectedItem?.updated_at,
                                            amount: Number(selectedItem.jumlah_bayar || 0),
                                            metode: selectedItem?.metode_bayar,
                                            tone: 'text-emerald-600',
                                        });
                                    }

                                    return (
                                        <Card variant="outlined" className="p-4 border-transparent mb-4 bg-surface rounded-2xl">
                                            <View className="flex-row items-center mb-3">
                                                <Clock size={15} color={themeColors.primary} />
                                                <Typography variant="caption" weight="bold" className="ml-2 text-primary uppercase tracking-widest">Info Terakhir</Typography>
                                            </View>
                                            {rows.map((row, idx) => {
                                                const RowIcon = row.icon;
                                                return (
                                                    <View key={`${row.label}-${idx}`} className={`flex-row items-center py-2 ${idx > 0 ? 'border-t border-transparent' : ''}`}>
                                                        <RowIcon size={13} color={themeColors.textGray} />
                                                        <View className="flex-1 ml-2">
                                                            <Typography variant="caption" weight="semibold" className="text-textMain">{row.label}</Typography>
                                                            <Typography className="text-textGray text-[10px] mt-0.5">
                                                                {row.date ? formatDateTime(String(row.date)) : '-'}
                                                                {row.metode ? ` • ${String(row.metode).replace(/_/g, ' ')}` : ''}
                                                            </Typography>
                                                        </View>
                                                        {row.amount !== undefined && (
                                                            <Typography variant="body2" weight="bold" className={row.tone}>
                                                                {formatCurrency(row.amount)}
                                                            </Typography>
                                                        )}
                                                    </View>
                                                );
                                            })}
                                        </Card>
                                    );
                                })()}

                                {/* Status Update */}
                                {['antre', 'proses'].includes(String(selectedItem.status_pengerjaan || '').toLowerCase()) && (
                                    <View className="mb-4">
                                        <Typography variant="caption" weight="bold" className="mb-2 text-textGray uppercase tracking-widest px-1">Ubah Status</Typography>
                                        <View className="flex-row items-center space-x-2">
                                            {[
                                                { id: 'antre', label: 'Antre', activeBg: '#F59E0B', activeBorder: '#D97706' },
                                                { id: 'proses', label: 'Proses', activeBg: '#3B82F6', activeBorder: '#2563EB' },
                                                { id: 'selesai', label: 'Selesai', activeBg: '#10B981', activeBorder: '#059669' }
                                            ].map((s) => {
                                                const isActive = (selectedItem.status_pengerjaan || '').toString().toLowerCase() === s.id;
                                                return (
                                                    <Pressable
                                                        key={s.id}
                                                        onPress={() => updateStatus(selectedItem.id, s.id)}
                                                        disabled={updateStatsMutation.isPending}
                                                        style={isActive ? { backgroundColor: s.activeBg, borderColor: s.activeBorder } : {}}
                                                        className={`flex-1 py-3 rounded-xl border items-center justify-center ${isActive ? 'shadow-sm' : 'bg-surface border-transparent'}`}
                                                    >
                                                        <Typography
                                                            weight="bold"
                                                            className={`text-[10px] uppercase tracking-widest ${isActive ? 'text-white' : 'text-textGray'}`}
                                                        >
                                                            {s.label}
                                                        </Typography>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>
                                    </View>
                                )}

                                {/* Payment Summary Card */}
                                <Card variant="outlined" className="p-4 border-transparent mb-4 bg-emerald-50/60 rounded-2xl">
                                    <View className="flex-row items-center justify-between mb-2">
                                        <Typography variant="body2" weight="bold" className="text-emerald-800">Tagihan Nota Induk</Typography>
                                        <Typography variant="h4" weight="bold" className="text-emerald-800">{formatCurrency(totalNotaInduk)}</Typography>
                                    </View>
                                    {notaTambahanTotal > 0 && (
                                        <>
                                            <View className="flex-row items-center justify-between mb-1">
                                                <Typography className="text-emerald-700 text-xs">Total Nota Tambahan</Typography>
                                                <Typography className="text-emerald-700 text-xs font-bold">{formatCurrency(notaTambahanTotal)}</Typography>
                                            </View>
                                            <View className="flex-row items-center justify-between pt-2 mb-2 border-t border-emerald-200">
                                                <Typography variant="body2" weight="bold" className="text-emerald-800">Total Gabungan</Typography>
                                                <Typography variant="h4" weight="bold" className="text-emerald-800">{formatCurrency(totalGabunganNota)}</Typography>
                                            </View>
                                        </>
                                    )}
                                    {(() => {
                                        const payment = getPaidSummary(selectedItem);
                                        if (payment.isLunas) {
                                            return (
                                                <View className="flex-row items-center justify-between pt-2 border-t border-emerald-200">
                                                    <Typography className="text-emerald-600 text-xs font-semibold uppercase">Status Pembayaran</Typography>
                                                    <Typography className="text-emerald-700 text-xs font-bold uppercase">Lunas</Typography>
                                                </View>
                                            );
                                        }
                                        if (!payment.hasPartialPayment) return null;
                                        return (
                                            <>
                                                <View className="flex-row items-center justify-between mb-1">
                                                    <Typography className="text-emerald-600 text-xs">Sudah Dibayar</Typography>
                                                    <Typography className="text-emerald-600 text-xs font-bold">-{formatCurrency(payment.paid)}</Typography>
                                                </View>
                                                <View className="flex-row items-center justify-between pt-2 border-t border-emerald-200">
                                                    <Typography variant="body2" weight="bold" className="text-emerald-800">Sisa Bayar</Typography>
                                                    <Typography variant="h4" weight="bold" className="text-emerald-800">
                                                        {formatCurrency(payment.remaining)}
                                                    </Typography>
                                                </View>
                                            </>
                                        );
                                    })()}
                                </Card>

                                {selectedItem.status_pengerjaan === 'BATAL' || selectedItem.status_bayar === 'BATAL' ? (
                                    <View className="bg-rose-50 border border-rose-100 rounded-2xl p-4 mb-4">
                                        <Typography weight="bold" className="text-rose-700 text-xs uppercase tracking-widest mb-1">Dibatalkan</Typography>
                                        <Typography className="text-rose-700 text-sm">
                                            Alasan: {selectedItem.alasan_batal || 'Tidak tercatat (dibatalkan sebelum alasan wajib)'}
                                        </Typography>
                                    </View>
                                ) : null}

                                {/* Action Buttons */}
                                <View className="flex-row space-x-3 mb-4">
                                    <Pressable
                                        onPress={() => openEditTransaction(selectedItem)}
                                        disabled={isBengkelTransactionLocked(selectedItem)}
                                        className={`flex-1 py-3 rounded-xl items-center justify-center flex-row ${
                                            isBengkelTransactionLocked(selectedItem)
                                                ? 'bg-border opacity-60'
                                                : 'bg-amber-500 active:opacity-90'
                                        }`}
                                    >
                                        <Edit2 size={16} color={isBengkelTransactionLocked(selectedItem) ? themeColors.textGray : 'white'} />
                                        <Typography weight="bold" className={`text-xs ml-2 uppercase tracking-widest ${
                                            isBengkelTransactionLocked(selectedItem) ? 'text-textGray' : 'text-white'
                                        }`}>
                                            Edit
                                        </Typography>
                                    </Pressable>

                                    {selectedItem.status_bayar !== 'LUNAS' && selectedItem.grand_total > 0 ? (
                                        <Pressable
                                            onPress={() => setPaymentSheetOpen(true)}
                                            className="flex-1 bg-emerald-600 py-3 rounded-xl items-center justify-center flex-row active:opacity-90"
                                        >
                                            <Wallet size={16} color="white" />
                                            <Typography weight="bold" className="text-white text-xs ml-2 uppercase tracking-widest">
                                                Pelunasan
                                            </Typography>
                                        </Pressable>
                                    ) : (
                                        <View className="flex-1 py-3 rounded-xl items-center justify-center flex-row bg-background">
                                            <CheckCircle2 size={16} color="#10B981" />
                                            <Typography weight="bold" className="text-emerald-600 text-xs ml-2 uppercase tracking-widest">
                                                LUNAS
                                            </Typography>
                                        </View>
                                    )}
                                </View>

                                <View className="flex-row space-x-3 mb-4">
                                    <Pressable
                                        onPress={() => handlePrintReceipt(selectedItem)}
                                        disabled={printing}
                                        className="flex-1 bg-primary py-3.5 rounded-xl items-center justify-center flex-row active:opacity-90 border border-primary/20"
                                    >
                                        {printing ? (
                                            <ActivityIndicator size="small" color="white" />
                                        ) : (
                                            <Printer size={16} color="white" />
                                        )}
                                        <Typography weight="bold" className="text-white text-xs ml-2 uppercase tracking-widest">
                                            {printing ? 'Mencetak...' : 'Print Struk'}
                                        </Typography>
                                    </Pressable>
                                </View>

                                {selectedItem?.public_receipt_token ? (
                                    <Pressable
                                        onPress={() => handleSharePublicReceipt(selectedItem)}
                                        className="bg-[#00ADEF] py-3.5 rounded-2xl items-center justify-center flex-row active:opacity-90 border border-sky-300/30"
                                    >
                                        <Share2 size={16} color="white" />
                                        <Typography weight="bold" className="text-white text-xs ml-2 uppercase tracking-widest">
                                            Share Struk Public
                                        </Typography>
                                    </Pressable>
                                ) : null}

                                {!isBengkelTransactionVoided(selectedItem) ? (
                                    <Pressable
                                        onPress={() => handleVoidTransaction(selectedItem)}
                                        className="mt-3 bg-rose-600 py-3.5 rounded-2xl items-center justify-center flex-row active:opacity-90"
                                    >
                                        <Trash2 size={16} color="white" />
                                        <Typography weight="bold" className="text-white text-xs ml-2 uppercase tracking-widest">
                                            Batalkan Transaksi
                                        </Typography>
                                    </Pressable>
                                ) : null}
                            </BoundedSheetScrollView>
                        </BoundedSheetPanel>
                        {detailDateModalOpen ? (
                            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20, elevation: 20 }}>
                                <BottomSheetContainer
                                    onClose={() => {
                                        if (!updateDetailDateMutation.isPending) setDetailDateModalOpen(false);
                                    }}
                                    insets={insets}
                                    maxHeight="70%"
                                >
                                <View className="w-12 h-1.5 bg-border rounded-full self-center mb-5" />
                                <View className="flex-row justify-between items-center mb-4">
                                    <View className="flex-row items-center flex-1 mr-3">
                                        <View className="w-10 h-10 rounded-2xl bg-primary/10 items-center justify-center mr-3">
                                            <Calendar size={18} color={themeColors.primary} />
                                        </View>
                                        <View className="flex-1">
                                            <Typography variant="h3" weight="bold">Ubah Tanggal Item</Typography>
                                            <Typography className="text-textGray text-xs mt-0.5" numberOfLines={1}>{detailDateTarget?.nama || '-'}</Typography>
                                        </View>
                                    </View>
                                    <Pressable
                                        onPress={() => setDetailDateModalOpen(false)}
                                        disabled={updateDetailDateMutation.isPending}
                                        className="w-8 h-8 bg-background rounded-full items-center justify-center"
                                    >
                                        <X size={18} color={themeColors.textGray} />
                                    </Pressable>
                                </View>

                                <Typography className="text-textGray text-[10px] font-bold uppercase mb-1">Tanggal Input</Typography>
                                <TextInput
                                    value={detailDateValue}
                                    onChangeText={(value) => {
                                        setDetailDateValue(value);
                                        if (detailDateError) setDetailDateError('');
                                    }}
                                    placeholder="YYYY-MM-DD"
                                    placeholderTextColor={themeColors.textGray}
                                    autoCapitalize="none"
                                    keyboardType="numbers-and-punctuation"
                                    className="bg-background rounded-2xl px-4 h-11 text-sm text-textMain border border-transparent"
                                />
                                {detailDateError ? (
                                    <Typography className="text-rose-500 text-xs mt-2">{detailDateError}</Typography>
                                ) : null}
                                <Typography className="text-textGray text-[10px] mt-2">
                                    Hanya mengubah tanggal tampil di rincian item. Tanggal laporan tetap mengikuti tanggal nota.
                                </Typography>

                                <View className="flex-row gap-3 mt-5">
                                    <Button
                                        title="Batal"
                                        variant="outline"
                                        className="flex-1"
                                        disabled={updateDetailDateMutation.isPending}
                                        onPress={() => setDetailDateModalOpen(false)}
                                    />
                                    <Button
                                        title="Simpan"
                                        className="flex-1"
                                        loading={updateDetailDateMutation.isPending}
                                        onPress={submitDetailDate}
                                    />
                                </View>
                                </BottomSheetContainer>
                            </View>
                        ) : null}
                    </View>
                </Modal>
            )}

            {/* Bengkel Payment Modal */}
            {selectedItem && (
                <BengkelPaymentModal
                    visible={paymentSheetOpen}
                    onClose={() => setPaymentSheetOpen(false)}
                    onConfirm={async (paymentData) => {
                        try {
                            const { willBeLunas, ...paymentPayload } = paymentData;
                            await updateTransaksiMutation.mutateAsync({
                                id: selectedItem.id,
                                data: {
                                    ...paymentPayload,
                                    ...(willBeLunas ? { status_pengerjaan: 'SELESAI' } : {}),
                                }
                            });
                            setPaymentSheetOpen(false);
                            setDetailModalOpen(false);
                            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail', selectedItem.id] });
                            refetch();
                            refetchSummary();
                            setDialogConfig({
                                visible: true, title: 'Pembayaran Berhasil',
                                message: `Transaksi ${selectedItem.nomor_transaksi} berhasil dibayar.`,
                                variant: 'success'
                            });
                        } catch (e) {
                            setDialogConfig({ visible: true, title: 'Gagal', message: 'Gagal memproses pembayaran.', variant: 'error' });
                        }
                    }}
                    loading={updateTransaksiMutation.isPending}
                    grandTotal={selectedItem.grand_total || 0}
                    existingDp={selectedItem.jumlah_bayar || 0}
                    nomorTransaksi={selectedItem.nomor_transaksi}
                />
            )}

            {/* Date Filter Modal */}
            <Modal
                visible={datePickerModalOpen}
                transparent
                animationType="fade"
                onRequestClose={() => setDatePickerModalOpen(false)}
            >
                <View className="flex-1 justify-center items-center bg-black/50 px-6">
                    <View className="bg-surface rounded-3xl p-6 w-full max-w-md shadow-xl border border-transparent">
                        <View className="flex-row justify-between items-center mb-4">
                            <Typography variant="h3" weight="bold">Filter Tanggal & Periode</Typography>
                            <Pressable onPress={() => setDatePickerModalOpen(false)} className="w-8 h-8 bg-background rounded-full items-center justify-center">
                                <X size={18} color={themeColors.textGray} />
                            </Pressable>
                        </View>

                        {/* Mode Selector */}
                        <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2">
                            Tipe Filter
                        </Typography>
                        <View className="flex-row gap-2 mb-5">
                            {[
                                { id: 'all', label: 'Semua' },
                                { id: 'daily', label: 'Harian' },
                                { id: 'monthly', label: 'Bulanan' },
                                { id: 'yearly', label: 'Tahunan' },
                            ].map((m) => (
                                <Pressable
                                    key={m.id}
                                    onPress={() => setDateMode(m.id as any)}
                                    className={`flex-1 py-2.5 rounded-xl border items-center justify-center ${dateMode === m.id ? 'bg-primary border-primary' : 'bg-background border-transparent'}`}
                                >
                                    <Typography weight="bold" className={`text-xs ${dateMode === m.id ? 'text-white' : 'text-textGray'}`}>
                                        {m.label}
                                    </Typography>
                                </Pressable>
                            ))}
                        </View>

                        {/* Month Selector Grid for Monthly */}
                        {dateMode === 'monthly' && (
                            <View className="mb-4">
                                <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2">
                                    Pilih Bulan ({format(date, 'yyyy')})
                                </Typography>
                                <View className="flex-row flex-wrap gap-2">
                                    {Array.from({ length: 12 }, (_, i) => {
                                        const monthDate = new Date(date.getFullYear(), i, 1);
                                        const isSelected = date.getMonth() === i;
                                        return (
                                            <Pressable
                                                key={i}
                                                onPress={() => {
                                                    setDate(monthDate);
                                                }}
                                                className={`w-[30%] py-2.5 rounded-xl border items-center justify-center ${isSelected ? 'bg-emerald-600 border-emerald-600' : 'bg-background border-transparent'}`}
                                            >
                                                <Typography weight="bold" className={`text-xs ${isSelected ? 'text-white' : 'text-textMain'}`}>
                                                    {format(monthDate, 'MMM', { locale: localeID })}
                                                </Typography>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </View>
                        )}

                        {/* Year Selector for Monthly/Yearly */}
                        {(dateMode === 'monthly' || dateMode === 'yearly') && (
                            <View className="mb-4">
                                <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2">
                                    Pilih Tahun
                                </Typography>
                                <View className="flex-row gap-2">
                                    {[2024, 2025, 2026, 2027, 2028].map((yr) => {
                                        const isSelected = date.getFullYear() === yr;
                                        return (
                                            <Pressable
                                                key={yr}
                                                onPress={() => {
                                                    setDate(new Date(yr, date.getMonth(), 1));
                                                }}
                                                className={`flex-1 py-2.5 rounded-xl border items-center justify-center ${isSelected ? 'bg-primary border-primary' : 'bg-background border-transparent'}`}
                                            >
                                                <Typography weight="bold" className={`text-xs ${isSelected ? 'text-white' : 'text-textMain'}`}>
                                                    {yr}
                                                </Typography>
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </View>
                        )}

                        {/* Quick Presets */}
                        <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-widest text-[10px] mb-2">
                            Pintas Cepat
                        </Typography>
                        <View className="flex-row gap-2 mb-5">
                            <Pressable
                                onPress={() => {
                                    setDate(new Date());
                                    setDateMode('daily');
                                }}
                                className="flex-1 py-2 bg-blue-50 border border-blue-100 rounded-xl items-center"
                            >
                                <Typography className="text-blue-700 text-xs font-bold">Hari Ini</Typography>
                            </Pressable>
                            <Pressable
                                onPress={() => {
                                    setDate(new Date());
                                    setDateMode('monthly');
                                }}
                                className="flex-1 py-2 bg-emerald-50 border border-emerald-100 rounded-xl items-center"
                            >
                                <Typography className="text-emerald-700 text-xs font-bold">Bulan Ini</Typography>
                            </Pressable>
                            <Pressable
                                onPress={() => {
                                    setDate(new Date());
                                    setDateMode('yearly');
                                }}
                                className="flex-1 py-2 bg-amber-50 border border-amber-100 rounded-xl items-center"
                            >
                                <Typography className="text-amber-700 text-xs font-bold">Tahun Ini</Typography>
                            </Pressable>
                        </View>

                        <Button
                            variant="primary"
                            onPress={() => setDatePickerModalOpen(false)}
                            className="w-full py-3 rounded-2xl"
                        >
                            Terapkan Filter
                        </Button>
                    </View>
                </View>
            </Modal>

            {/* Alert Dialog - rendered last for proper z-index */}
            <AlasanBatalDialog
                visible={!!voidAlasanTarget}
                title="Batalkan Transaksi?"
                message={`Transaksi ${voidAlasanTarget?.nomor_transaksi ?? ''} akan dibatalkan dan stok dikembalikan. Isi alasan pembatalan.`}
                loading={voidTransaksiMutation.isPending}
                onClose={() => setVoidAlasanTarget(null)}
                onSubmit={submitVoidTransaction}
            />
            <AlertDialogComponent
                visible={dialogConfig.visible}
                title={dialogConfig.title}
                message={dialogConfig.message}
                variant={dialogConfig.variant}
                type={dialogConfig.type || 'alert'}
                onConfirm={dialogConfig.onConfirm}
                onClose={() => setDialogConfig((prev: any) => ({ ...prev, visible: false }))}
            />
        </View>
    );
}
