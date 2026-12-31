import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, ScrollView, Pressable, StatusBar, FlatList, ActivityIndicator, RefreshControl, Platform, Modal, TextInput } from 'react-native';
import { useDebounce } from '../../hooks/useDebounce';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUIStore } from '../../store/useUIStore';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import { Typography } from '../../components/ui/Typography';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import ArrowUpCircle from 'lucide-react-native/dist/esm/icons/circle-arrow-up.js';
import ArrowDownCircle from 'lucide-react-native/dist/esm/icons/circle-arrow-down.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import Building2 from 'lucide-react-native/dist/esm/icons/building-2.js';
import ArrowRightLeft from 'lucide-react-native/dist/esm/icons/arrow-right-left.js';
import Filter from 'lucide-react-native/dist/esm/icons/funnel.js';
import RefreshCw from 'lucide-react-native/dist/esm/icons/refresh-cw.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import PlusCircle from 'lucide-react-native/dist/esm/icons/circle-plus.js';
import MinusCircle from 'lucide-react-native/dist/esm/icons/circle-minus.js';
import ArrowDownLeft from 'lucide-react-native/dist/esm/icons/arrow-down-left.js';
import ArrowUpRight from 'lucide-react-native/dist/esm/icons/arrow-up-right.js';
import Search from 'lucide-react-native/dist/esm/icons/search.js';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import History from 'lucide-react-native/dist/esm/icons/history.js';
import { useLocalSearchParams, router } from 'expo-router';
import { Header } from '../../components/ui/Header';
import BottomSheetBase, { BottomSheetScrollView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import BottomSheet from '../../components/ui/BottomSheetWithBack';
import { useQueryClient } from '@tanstack/react-query';
import { offlineAwareWrite } from '../../services/offlineQueue';
import { KasBankTransaction, KasBankAllBalances, KasBankJenis } from '../../services/keuangan';
import { User } from '../../services/auth';
import { formatCurrency, formatNumber, parseNumber, getTodayString, tanggalLokal } from '../../utils/format';
import { DatePicker } from '../../components/ui/DatePicker';
import { useKasBankInfiniteList, useKasBankBalances, useTransfer, useCreateTransaction } from '../../hooks/useKeuangan';
import { useBatalkanKas } from '../../hooks/usePembatalan';
import { BatalkanKasModal } from '../../components/finance/BatalkanKasModal';
import { useUserList } from '../../hooks/useUsers';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { Tabs } from '../../components/ui/Tabs';
import { AlertDialog } from '../../components/ui/AlertDialog';
import { getErrorMessage } from '../../utils/error';
import { useAuthStore } from '../../store/useAuthStore';
import { useSheetChrome } from '../../utils/themeStyles';

const ACCOUNT_FILTERS: { label: string; value: KasBankJenis | 'all' }[] = [
    { label: 'Semua', value: 'all' },
    { label: 'Kas Utama', value: 'KAS_UTAMA' },
    { label: 'Bank Utama', value: 'BANK_UTAMA' },
    { label: 'Bengkel', value: 'KAS_UNIT_BENGKEL' },
    { label: 'Jasa Angkut', value: 'KAS_UNIT_JASA_ANGKUT' },
    { label: 'Mobil', value: 'KAS_UNIT_MOBIL' },
];

const JENIS_LABEL: Record<KasBankJenis, string> = {
    CASH: 'Kas Tunai (Lama)',
    BANK_BCA: 'BCA (Lama)',
    BANK_MANDIRI: 'Bank Mandiri',
    BANK_BRI: 'Bank BRI',
    BANK_LAINNYA: 'Bank Lainnya',
    KAS_UNIT_BENGKEL: 'Bengkel (Cash)',
    KAS_UNIT_JASA_ANGKUT: 'Jasa Angkut (Cash)',
    KAS_UNIT_MOBIL: 'Mobil (Cash)',
    KAS_UTAMA: 'Kas Kantor Utama',
    BANK_UTAMA: 'Bank Utama (BCA)',
};

export default function MutasiKasScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const insets = useSafeAreaInsets();
    const chrome = useSheetChrome();
    const { action, jenis } = useLocalSearchParams<{
        action?: string,
        jenis?: string,
    }>();

    const user = useAuthStore(state => state.user);
    const role = user?.role;
    const roleAccount = useMemo(() => {
        if (role === 'BENGKEL') return 'KAS_UNIT_BENGKEL' as KasBankJenis;
        if (role === 'JASA_ANGKUT') return 'KAS_UNIT_JASA_ANGKUT' as KasBankJenis;
        if (role === 'MOBIL') return 'KAS_UNIT_MOBIL' as KasBankJenis;
        return undefined;
    }, [role]);

    const accountFilters = useMemo(() => {
        if (role === 'BENGKEL') {
            return [
                { label: 'Semua', value: 'all' as const },
                { label: 'Bengkel', value: 'KAS_UNIT_BENGKEL' as const },
            ];
        }
        if (role === 'JASA_ANGKUT') {
            return [
                { label: 'Semua', value: 'all' as const },
                { label: 'Jasa Angkut', value: 'KAS_UNIT_JASA_ANGKUT' as const },
            ];
        }
        if (role === 'MOBIL') {
            return [
                { label: 'Semua', value: 'all' as const },
                { label: 'Mobil', value: 'KAS_UNIT_MOBIL' as const },
            ];
        }
        return ACCOUNT_FILTERS;
    }, [role]);

    const allowedAccounts = useMemo(() => {
        if (role === 'BENGKEL') return ['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_BENGKEL'] as KasBankJenis[];
        if (role === 'JASA_ANGKUT') return ['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_JASA_ANGKUT'] as KasBankJenis[];
        if (role === 'MOBIL') return ['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_MOBIL'] as KasBankJenis[];
        return ['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_BENGKEL', 'KAS_UNIT_JASA_ANGKUT', 'KAS_UNIT_MOBIL'] as KasBankJenis[];
    }, [role]);

    const [selectedFilter, setSelectedFilter] = useState<KasBankJenis | 'all'>((jenis as KasBankJenis) || roleAccount || 'all');
    const [refreshing, setRefreshing] = useState(false);
    const [mode, setMode] = useState<'transfer' | 'modal' | 'pengambilan'>('transfer');
    const [isSheetOpen, setIsSheetOpen] = useState(false);

    // API Hooks
    const effectiveFilter = selectedFilter === 'all' && roleAccount ? roleAccount : selectedFilter;
    const [searchQuery, setSearchQuery] = useState('');
    const debouncedSearch = useDebounce(searchQuery, 350);
    const {
        data: txPages,
        isLoading: isLoadingTx,
        refetch: refetchTx,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
    } = useKasBankInfiniteList({
        limit: 50,
        jenis: effectiveFilter === 'all' ? undefined : effectiveFilter,
        search: debouncedSearch.trim() || undefined,
    });
    // Ringkasan (total masuk/keluar, saldo) berasal dari halaman pertama.
    const txData = txPages?.pages?.[0];
    const { data: balances, isLoading: isLoadingBalances, refetch: refetchBalances } = useKasBankBalances();
    const queryClient = useQueryClient();
    const transferMutation = useTransfer();
    const createTxMutation = useCreateTransaction();

    // Effect to handle direct action from navigation
    useEffect(() => {
        if (action === 'modal' || action === 'pengambilan') {
            setMode(action);
            setModalForm(p => ({ ...p, keterangan: action === 'pengambilan' ? 'Pengambilan Modal' : 'Setoran Modal' }));
            setTimeout(() => bottomSheetRef.current?.expand(), 200);
        } else if (action === 'transfer') {
            setMode('transfer');
            setTimeout(() => bottomSheetRef.current?.expand(), 200);
        }
    }, [action]);

    const transactions = useMemo(() => txPages?.pages.flatMap((page) => page.data || []) ?? [], [txPages]);
    const summary = {
        total_masuk: txData?.total_masuk || 0,
        total_keluar: txData?.total_keluar || 0,
        saldo_akhir: txData?.saldo_akhir || 0,
    };

    
    const { data: userData } = useUserList({ limit: 100 });
    const users = userData?.data || [];

    const [transferForm, setTransferForm] = useState({
        dari: 'KAS_UTAMA' as KasBankJenis,
        ke: 'BANK_UTAMA' as KasBankJenis,
        nominal: '',
        keterangan: '',
        allow_negative: false,
    });

    const [modalForm, setModalForm] = useState({
        jenis: (jenis as KasBankJenis) || 'KAS_UTAMA',
        tanggal: getTodayString(),
        nominal: '',
        keterangan: 'Setoran Modal',
    });

    useEffect(() => {
        if (role === 'BENGKEL') {
            setTransferForm(p => ({ ...p, dari: 'KAS_UNIT_BENGKEL', ke: 'BANK_UTAMA' }));
            setModalForm(p => ({ ...p, jenis: 'KAS_UNIT_BENGKEL' }));
        } else if (role === 'JASA_ANGKUT') {
            setTransferForm(p => ({ ...p, dari: 'KAS_UNIT_JASA_ANGKUT', ke: 'BANK_UTAMA' }));
            setModalForm(p => ({ ...p, jenis: 'KAS_UNIT_JASA_ANGKUT' }));
        } else if (role === 'MOBIL') {
            setTransferForm(p => ({ ...p, dari: 'KAS_UNIT_MOBIL', ke: 'BANK_UTAMA' }));
            setModalForm(p => ({ ...p, jenis: 'KAS_UNIT_MOBIL' }));
        }
    }, [role]);

    const bottomSheetRef = useRef<any>(null);
    const snapPoints = useMemo(() => ['65%', '85%'], []);
    const [actionLoading, setActionLoading] = useState(false);
    const [dialogConfig, setDialogConfig] = useState<{
        visible: boolean;
        title: string;
        message: string;
        variant: 'success' | 'error' | 'warning' | 'info';
        type: 'alert' | 'confirm';
        onConfirm?: () => void;
    }>({
        visible: false,
        title: '',
        message: '',
        variant: 'info',
        type: 'alert'
    });

    const [sheetVisible, setSheetVisible] = useState(false);
    const [batalTarget, setBatalTarget] = useState<KasBankTransaction | null>(null);
    const batalMutation = useBatalkanKas();

    const handleBatalkan = async (alasan: string) => {
        if (!batalTarget) return;
        try {
            await batalMutation.mutateAsync({ kasId: batalTarget.id, alasan });
            setBatalTarget(null);
            setDialogConfig({
                visible: true,
                title: 'Dibatalkan',
                message: 'Transaksi dibatalkan. Jurnal dibalik dan tercatat di Riwayat Pembatalan.',
                variant: 'success',
                type: 'alert',
            });
        } catch (error: any) {
            setBatalTarget(null);
            setDialogConfig({
                visible: true,
                title: 'Gagal Membatalkan',
                message: error?.response?.data?.detail || 'Transaksi tidak bisa dibatalkan',
                variant: 'error',
                type: 'alert',
            });
        }
    };

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await Promise.all([refetchTx(), refetchBalances()]);
        setRefreshing(false);
    }, [refetchTx, refetchBalances]);

    const handleOpenSheet = (m: 'transfer' | 'modal' | 'pengambilan') => {
        setMode(m);
        setIsSheetOpen(true);
        if (Platform.OS === 'web') {
            setSheetVisible(true);
        } else {
            bottomSheetRef.current?.expand();
        }
    };

    const handleCloseSheet = () => {
        setIsSheetOpen(false);
        if (Platform.OS === 'web') {
            setSheetVisible(false);
        } else {
            bottomSheetRef.current?.close();
        }
    };

    const handleTransfer = async () => {
        if (!transferForm.nominal || !transferForm.keterangan) return;
        try {
            const payload = {
                dari: transferForm.dari,
                ke: transferForm.ke,
                nominal: parseNumber(transferForm.nominal),
                tanggal: getTodayString(),
                keterangan: transferForm.keterangan,
                allow_negative: transferForm.allow_negative,
            };
            const result = await offlineAwareWrite(queryClient, {
                type: 'finance.transfer',
                payload,
                label: 'Transfer kas',
                description: `${payload.dari} → ${payload.ke}`,
                onlineFn: () => transferMutation.mutateAsync(payload),
            });
            handleCloseSheet();
            setTransferForm({ dari: 'KAS_UTAMA', ke: 'BANK_UTAMA', nominal: '', keterangan: '', allow_negative: false });
            setTimeout(() => {
                setDialogConfig({
                    visible: true,
                    title: result.mode === 'offline' ? 'Offline Mode' : 'Sukses',
                    message:
                        result.mode === 'offline'
                            ? 'Transfer tersimpan di antrean offline (perangkat). Akan dikirim saat online.'
                            : 'Transfer berhasil dilakukan',
                    variant: result.mode === 'offline' ? 'info' : 'success',
                    type: 'alert',
                });
            }, 400);
        } catch (error) {
            console.error('Transfer failed:', error);
            setDialogConfig({
                visible: true,
                title: "Transfer Gagal",
                message: getErrorMessage(error, "Gagal melakukan transfer"),
                variant: 'error',
                type: 'alert'
            });
        }
    };

    const handleCreateModal = async () => {
        if (!modalForm.nominal || !modalForm.keterangan) return;
        // Pengambilan modal = kas KELUAR bersumber modal: mengurangi Modal
        // Akhir di Laporan Perubahan Modal, BUKAN prive (pengambilan pemilik)
        // dan bukan beban, jadi laba rugi tidak berubah.
        const isPengambilan = mode === 'pengambilan';
        const labelModal = isPengambilan ? 'Pengambilan modal' : 'Setoran modal';
        try {
            const modalPayloadBase = {
                tanggal: modalForm.tanggal,
                jenis: modalForm.jenis,
                tipe: isPengambilan ? 'KELUAR' as const : 'MASUK' as const,
                nominal: parseNumber(modalForm.nominal),
                sumber: 'modal',
                keterangan: modalForm.keterangan,
            };
            const result = await offlineAwareWrite(queryClient, {
                type: 'finance.createTransaction',
                payload: modalPayloadBase,
                label: labelModal,
                description: modalForm.keterangan,
                onlineFn: () => createTxMutation.mutateAsync(modalPayloadBase),
            });
            handleCloseSheet();
            setModalForm({ jenis: 'KAS_UTAMA', tanggal: getTodayString(), nominal: '', keterangan: isPengambilan ? 'Pengambilan Modal' : 'Setoran Modal' });
            setTimeout(() => {
                setDialogConfig({
                    visible: true,
                    title: result.mode === 'offline' ? 'Offline Mode' : 'Sukses',
                    message:
                        result.mode === 'offline'
                            ? `${labelModal} tersimpan di antrean offline (perangkat).`
                            : `${labelModal} berhasil disimpan`,
                    variant: result.mode === 'offline' ? 'info' : 'success',
                    type: 'alert',
                });
            }, 400);
        } catch (error) {
            console.error('Modal entry failed:', error);
            setDialogConfig({
                visible: true,
                title: "Gagal",
                message: getErrorMessage(error, `Gagal menyimpan ${labelModal.toLowerCase()}`),
                variant: 'error',
                type: 'alert'
            });
        }
    };

    const renderTransaction = ({ item }: { item: KasBankTransaction }) => {
        const isIncome = item.tipe === 'MASUK';
        return (
            <Card className="mb-3 p-4">
                <View className="flex-row items-center">
                    <View className={`w-10 h-10 rounded-full items-center justify-center mr-3 ${isIncome ? 'bg-green-50' : 'bg-red-50'}`}>
                        {isIncome ? (
                            <ArrowDownCircle size={20} color="#10B981" />
                        ) : (
                            <ArrowUpCircle size={20} color="#EF4444" />
                        )}
                    </View>
                    <View className="flex-1">
                        <View className="flex-row justify-between items-start">
                            <View className="flex-1 mr-2">
                                <Typography variant="body2" weight="medium" numberOfLines={1}>
                                    {item.keterangan}
                                </Typography>
                                <Typography variant="caption" className="text-textGray mt-0.5">
                                    {tanggalLokal(item.tanggal).toLocaleDateString('id-ID')} • {JENIS_LABEL[item.jenis]}
                                </Typography>
                            </View>
                            <View className="items-end">
                                <Typography
                                    variant="body2"
                                    weight="bold"
                                    className={isIncome ? 'text-green-600' : 'text-red-600'}
                                >
                                    {isIncome ? '+' : '-'}{formatCurrency(item.nominal)}
                                </Typography>
                                <Typography variant="caption" className="text-textGray">
                                    {formatCurrency(item.saldo_sesudah)}
                                </Typography>
                            </View>
                        </View>
                    </View>
                </View>
            </Card>
        );
    };

    const renderSheetContent = () => (
        <View className="p-6">
            {/* Tab Toggle */}
            <Tabs
                items={[
                    { label: 'Transfer', value: 'transfer', icon: ArrowRightLeft },
                    { label: 'Setoran Modal', value: 'modal', icon: PlusCircle },
                    { label: 'Pengambilan Modal', value: 'pengambilan', icon: MinusCircle },
                ]}
                value={mode}
                onChange={(v) => {
                    const next = v as 'transfer' | 'modal' | 'pengambilan';
                    setMode(next);
                    if (next !== 'transfer') {
                        setModalForm(p => ({
                            ...p,
                            keterangan: next === 'pengambilan'
                                ? (p.keterangan === 'Setoran Modal' ? 'Pengambilan Modal' : p.keterangan)
                                : (p.keterangan === 'Pengambilan Modal' ? 'Setoran Modal' : p.keterangan),
                        }));
                    }
                }}
                className="mb-8"
            />

            {mode === 'transfer' ? (
                <>
                    <Typography variant="h2" weight="bold" className="mb-6">Transfer Antar Akun</Typography>

                    <Typography variant="caption" weight="medium" className="mb-2 text-textGray">Dari Akun</Typography>
                    <View className="flex-row flex-wrap mb-4">
                        {(['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_BENGKEL', 'KAS_UNIT_JASA_ANGKUT', 'KAS_UNIT_MOBIL'] as KasBankJenis[]).map((jenis) => (
                            <Pressable
                                key={jenis}
                                onPress={() => setTransferForm((p) => ({ ...p, dari: jenis }))}
                                className={`px-4 py-2 rounded-full mr-2 mb-2 border ${transferForm.dari === jenis ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                            >
                                <Typography
                                    variant="caption"
                                    weight={transferForm.dari === jenis ? 'bold' : 'medium'}
                                    className={transferForm.dari === jenis ? 'text-white' : 'text-textGray'}
                                >
                                    {JENIS_LABEL[jenis]}
                                </Typography>
                            </Pressable>
                        ))}
                    </View>

                    <Typography variant="caption" weight="medium" className="mb-2 text-textGray">Ke Akun</Typography>
                    <View className="flex-row flex-wrap mb-4">
                        {(['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_BENGKEL', 'KAS_UNIT_JASA_ANGKUT', 'KAS_UNIT_MOBIL'] as KasBankJenis[]).filter(j => j !== transferForm.dari).map((jenis) => (
                            <Pressable
                                key={jenis}
                                onPress={() => setTransferForm((p) => ({ ...p, ke: jenis }))}
                                className={`px-4 py-2 rounded-full mr-2 mb-2 border ${transferForm.ke === jenis ? 'bg-blue-500 border-blue-500' : 'bg-surface border-transparent'}`}
                            >
                                <Typography
                                    variant="caption"
                                    weight={transferForm.ke === jenis ? 'bold' : 'medium'}
                                    className={transferForm.ke === jenis ? 'text-white' : 'text-textGray'}
                                >
                                    {JENIS_LABEL[jenis]}
                                </Typography>
                            </Pressable>
                        ))}
                    </View>

                    <Input
                        label="Nominal (Rp)"
                        keyboardType="numeric"
                        placeholder="0"
                        value={transferForm.nominal}
                        onChangeText={(v) => setTransferForm((p) => ({ ...p, nominal: formatNumber(v.replace(/\D/g, '')) }))}
                    />

                    <Input
                        label="Keterangan"
                        placeholder="Contoh: Setor ke bank"
                        value={transferForm.keterangan}
                        onChangeText={(v) => setTransferForm((p) => ({ ...p, keterangan: v }))}
                    />

                    {/* Force Transaction Toggle */}
                    <Pressable 
                        onPress={() => setTransferForm(p => ({ ...p, allow_negative: !p.allow_negative }))}
                        className="flex-row items-center mt-2 mb-6 p-4 bg-background rounded-2xl border border-transparent"
                    >
                        <View className={`w-6 h-6 rounded-md border-2 items-center justify-center mr-3 ${transferForm.allow_negative ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}>
                            {transferForm.allow_negative && <Plus size={14} color="white" strokeWidth={4} />}
                        </View>
                        <View className="flex-1">
                            <Typography variant="body2" weight="bold" className="text-textMain">Paksa Transaksi</Typography>
                            <Typography variant="caption" className="text-textGray">Abaikan jika saldo tercatat tidak mencukupi</Typography>
                        </View>
                    </Pressable>

                    <Button
                        title={transferMutation.isPending ? 'Memproses...' : 'Transfer'}
                        onPress={handleTransfer}
                        disabled={transferMutation.isPending || !transferForm.nominal || !transferForm.keterangan}
                        loading={transferMutation.isPending}
                        className="mt-4"
                    />
                </>
            ) : (
                <>
                    <Typography variant="h2" weight="bold" className="mb-6">{mode === 'pengambilan' ? 'Pengambilan Modal' : 'Setoran Modal Owner'}</Typography>
                    {mode === 'pengambilan' && (
                        <Typography variant="caption" className="text-textGray -mt-4 mb-6">
                            Modal ditarik permanen dari usaha (bukan prive pemilik, bukan beban). Kas dan Modal Akhir berkurang, laba rugi tidak berubah.
                        </Typography>
                    )}

                    <Typography variant="caption" weight="medium" className="mb-2 text-textGray">{mode === 'pengambilan' ? 'Ambil dari Akun' : 'Simpan ke Akun'}</Typography>
                    <View className="flex-row flex-wrap mb-4">
                        {(['KAS_UTAMA', 'BANK_UTAMA', 'KAS_UNIT_BENGKEL', 'KAS_UNIT_JASA_ANGKUT', 'KAS_UNIT_MOBIL'] as KasBankJenis[]).map((jenis) => (
                            <Pressable
                                key={jenis}
                                onPress={() => setModalForm((p) => ({ ...p, jenis }))}
                                className={`px-4 py-2 rounded-full mr-2 mb-2 border ${modalForm.jenis === jenis ? 'bg-emerald-500 border-emerald-500' : 'bg-surface border-transparent'}`}
                            >
                                <Typography
                                    variant="caption"
                                    weight={modalForm.jenis === jenis ? 'bold' : 'medium'}
                                    className={modalForm.jenis === jenis ? 'text-white' : 'text-textGray'}
                                >
                                    {JENIS_LABEL[jenis]}
                                </Typography>
                            </Pressable>
                        ))}
                    </View>

                    <DatePicker
                        autoToday
                        label={mode === 'pengambilan' ? 'Tanggal Pengambilan' : 'Tanggal Setoran'}
                        placeholder="Pilih Tanggal (YYYY-MM-DD)"
                        value={modalForm.tanggal}
                        onChange={(v) => setModalForm((p) => ({ ...p, tanggal: v }))}
                        required
                    />

                    <Input
                        label={mode === 'pengambilan' ? 'Nominal Pengambilan (Rp)' : 'Nominal Modal (Rp)'}
                        keyboardType="numeric"
                        placeholder="0"
                        value={modalForm.nominal}
                        onChangeText={(v) => setModalForm((p) => ({ ...p, nominal: formatNumber(v.replace(/\D/g, '')) }))}
                    />

                    <Input
                        label={mode === 'pengambilan' ? 'Keterangan / Penerima' : 'Keterangan / Catatan'}
                        placeholder={mode === 'pengambilan' ? 'Contoh: Pengambilan modal untuk ...' : 'Contoh: Tambah modal awal tahun'}
                        value={modalForm.keterangan}
                        onChangeText={(v) => setModalForm((p) => ({ ...p, keterangan: v }))}
                    />

                    <Button
                        title={createTxMutation.isPending ? 'Memproses...' : mode === 'pengambilan' ? 'Simpan Pengambilan' : 'Simpan Modal'}
                        onPress={handleCreateModal}
                        disabled={createTxMutation.isPending || !modalForm.nominal || !modalForm.keterangan}
                        loading={createTxMutation.isPending}
                        className="mt-4"
                        variant="primary"
                    />
                </>
            )}
        </View>
    );


    return (
        <View className="flex-1 bg-background">
            <Header
                title="Mutasi Kas"
                showBackButton
                onBackButtonPress={() => {
                    if (router.canGoBack()) {
                        router.back();
                        return;
                    }
                    const homeRoute = role === 'BENGKEL' ? '/bengkel' : role === 'JASA_ANGKUT' ? '/jasa-angkut' : role === 'MOBIL' ? '/mobil' : '/finance';
                    router.replace(homeRoute);
                }}
                rightElement={
                    <Pressable
                        onPress={onRefresh}
                        className="w-11 h-11 bg-background rounded-2xl items-center justify-center border border-transparent active:bg-background"
                    >
                        <RefreshCw size={20} color={themeColors.text} />
                    </Pressable>
                }
            />

            {/* Account & Search Navigator Overlay */}
            {!isSheetOpen && (
                <View className="px-6 mt-4">
                    <View className="bg-surface p-3 rounded-[24px] border border-transparent shadow-sm flex-col">
                        {!roleAccount && (
                            <Tabs
                                items={accountFilters}
                                value={selectedFilter}
                                onChange={(v) => setSelectedFilter(v as KasBankJenis | 'all')}
                                variant="pill"
                                scrollable={true}
                                className="mb-3"
                            />
                        )}

                        <View className="flex-row items-center px-4 bg-background h-11 rounded-2xl border border-transparent">
                            <Search size={16} color={themeColors.textGray} />
                            <TextInput
                                value={searchQuery}
                                onChangeText={setSearchQuery}
                                placeholder="Cari riwayat transaksi..."
                                placeholderTextColor={themeColors.textGray}
                                returnKeyType="search"
                                autoCorrect={false}
                                autoCapitalize="none"
                                className="flex-1 ml-3 text-xs text-text font-semibold"
                            />
                        </View>
                    </View>
                </View>
            )}

            <BatalkanKasModal
                visible={batalTarget !== null}
                judul="Batalkan Transaksi"
                ringkasan={batalTarget ? `${batalTarget.keterangan} • ${formatCurrency(batalTarget.nominal)}` : undefined}
                loading={batalMutation.isPending}
                onClose={() => setBatalTarget(null)}
                onConfirm={handleBatalkan}
            />

            {/* Transaction List */}
            <FlatList
                data={transactions}
                onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
                onEndReachedThreshold={0.4}
                ListFooterComponent={isFetchingNextPage ? <ActivityIndicator className="my-4" color={themeColors.primary} /> : null}
                keyExtractor={(item) => item.id.toString()}
                renderItem={({ item }) => {
                    const isIncome = item.tipe === 'MASUK';
                    return (
                        <Pressable
                            className="bg-surface"
                            style={({ pressed }) => ({
                                padding: 20,
                                borderRadius: 32,
                                marginBottom: 24,
                                borderWidth: 1,
                                borderColor: themeColors.background,
                                opacity: pressed ? 0.9 : 1,
                                flexDirection: 'row',
                                alignItems: 'center'
                            })}
                        >
                            {/* Visual Indicator Slot */}
                            <View className={`w-14 h-14 rounded-[20px] items-center justify-center mr-4 border ${isIncome ? 'bg-emerald-50 border-emerald-100/50' : 'bg-rose-50 border-rose-100/50'}`}>
                                {isIncome ? (
                                    <ArrowDownLeft size={24} color="#10B981" strokeWidth={2.5} />
                                ) : (
                                    <ArrowUpRight size={24} color="#EF4444" strokeWidth={2.5} />
                                )}
                            </View>

                            <View className="flex-1">
                                <View className="flex-row items-center justify-between mb-2">
                                    <View className="flex-1 mr-2">
                                        <Typography variant="body1" weight="bold" className="text-textMain tracking-tight" numberOfLines={1}>
                                            {item.keterangan}
                                        </Typography>
                                    </View>
                                    <View className="flex-row items-center space-x-1">
                                        {(item.keterangan?.toLowerCase().includes('investor') || item.sumber === 'HUTANG') && (
                                            <View className="bg-purple-50 px-2 py-1 rounded-lg border border-purple-100 mr-1">
                                                <Typography weight="bold" className="text-purple-700 text-[9px]">
                                                    INVESTOR
                                                </Typography>
                                            </View>
                                        )}
                                        <View className={isIncome ? "bg-emerald-50 px-2 py-1 rounded-lg" : "bg-rose-50 px-2 py-1 rounded-lg"}>
                                            <Typography weight="bold" className={isIncome ? "text-emerald-600 text-[9px]" : "text-rose-600 text-[9px]"}>
                                                {isIncome ? 'MASUK' : 'KELUAR'}
                                            </Typography>
                                        </View>
                                    </View>
                                </View>

                                <Typography variant="caption" className="text-textGray mb-3">
                                    {JENIS_LABEL[item.jenis]} • Ref: #{item.id}
                                </Typography>

                                {/* Footer Financial Row */}
                                <View className="flex-row items-center justify-between pt-3 border-t border-transparent">
                                    <View className="flex-row items-center">
                                        <Calendar size={12} color={themeColors.textGray} />
                                        <Typography className="text-textGray text-[10px] ml-1.5 font-bold uppercase tracking-widest">
                                            {tanggalLokal(item.tanggal).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                                        </Typography>
                                    </View>
                                    <Typography weight="bold" className={isIncome ? "text-emerald-600 text-sm" : "text-rose-600 text-sm"}>
                                        {isIncome ? '+' : '-'}{formatCurrency(item.nominal)}
                                    </Typography>
                                </View>
                                <Pressable
                                    onPress={() => setBatalTarget(item)}
                                    className="self-end mt-3 px-3 py-1.5 rounded-xl border border-rose-200"
                                >
                                    <Typography weight="bold" className="text-rose-600 text-[10px] uppercase tracking-widest">Batalkan</Typography>
                                </Pressable>
                            </View>
                        </Pressable>
                    );
                }}
                contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 32, paddingBottom: 120 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={themeColors.primary} />}
                ListHeaderComponent={
                    <View className="mb-6">
                        <Pressable
                            onPress={() => router.push('/finance/pembatalan')}
                            className="flex-row items-center self-end mb-4 px-4 py-2 rounded-xl border border-border"
                        >
                            <History size={14} color={themeColors.textGray} />
                            <Typography className="text-textGray text-xs font-bold ml-2">Riwayat Pembatalan</Typography>
                        </Pressable>

                        {/* Balance Insight Card (White Bento Style) */}
                        <View className="bg-surface p-6 rounded-[32px] border border-transparent shadow-sm mb-6">
                            <View className="flex-row justify-between items-center mb-6">
                                <View className="bg-emerald-50 px-3 py-1.5 rounded-full border border-emerald-100">
                                    <Typography className="text-emerald-600 text-[10px] font-bold uppercase tracking-widest">Total Likuiditas</Typography>
                                </View>
                                <Typography className="text-textGray text-[10px] font-bold uppercase tracking-widest">Saldo Saat Ini</Typography>
                            </View>

                            <View className="flex-row items-center justify-between">
                                <View>
                                    <Typography variant="h1" weight="bold" className="text-textMain text-3xl tracking-tighter">
                                        {formatCurrency(balances?.total_saldo || 0)}
                                    </Typography>
                                    <Typography className="text-textGray text-xs mt-1">Akumulasi Seluruh Akun</Typography>
                                </View>
                                <Pressable
                                    onPress={() => router.push('/finance/akun')}
                                    className="bg-primary/5 px-4 py-2 rounded-xl border border-primary/10 flex-row items-center"
                                >
                                    <Building2 size={16} color={themeColors.primary} />
                                    <Typography className="text-primary text-xs font-bold ml-2">Detail Akun</Typography>
                                </Pressable>
                            </View>

                            {/* Bento Stats Row */}
                            <View className="h-[1px] bg-background my-6" />
                            <View className="flex-row justify-between">
                                <View className="flex-1">
                                    <View className="flex-row items-center mb-1">
                                        <View className="w-2 h-2 rounded-full bg-emerald-500 mr-1.5" />
                                        <Typography className="text-textGray text-[9px] uppercase font-bold tracking-widest">Total Masuk</Typography>
                                    </View>
                                    <Typography weight="bold" className="text-textMain text-sm">{formatCurrency(summary.total_masuk)}</Typography>
                                </View>
                                <View className="flex-1 items-end pl-4 border-l border-transparent">
                                    <View className="flex-row items-center mb-1">
                                        <View className="w-2 h-2 rounded-full bg-rose-500 mr-1.5" />
                                        <Typography className="text-textGray text-[9px] uppercase font-bold tracking-widest">Total Keluar</Typography>
                                    </View>
                                    <Typography weight="bold" className="text-rose-600 text-sm">{formatCurrency(summary.total_keluar)}</Typography>
                                </View>
                            </View>
                        </View>

                        <Typography variant="h3" weight="bold" className="mb-4 tracking-tight">Riwayat Transaksi</Typography>
                        {isLoadingTx && (
                            <View className="space-y-6">
                                <SkeletonCard className="rounded-[32px] h-32" />
                                <SkeletonCard className="rounded-[32px] h-32" />
                                <SkeletonCard className="rounded-[32px] h-32" />
                            </View>
                        )}
                    </View>
                }
                ListEmptyComponent={
                    isLoadingTx ? null : (
                        <View className="mt-10">
                            <EmptyState
                                title={debouncedSearch.trim() ? 'Tidak ditemukan' : 'Belum ada transaksi'}
                                description={debouncedSearch.trim()
                                    ? `Tidak ada transaksi yang cocok dengan "${debouncedSearch.trim()}".`
                                    : selectedFilter !== 'all' ? `Belum ada riwayat untuk ${JENIS_LABEL[selectedFilter as KasBankJenis]}` : "Belum ada riwayat transaksi kas & bank."}
                                icon={ArrowRightLeft}
                            />
                        </View>
                    )
                }
            />

            {/* Premium FAB — above CustomTabBar */}
            <Pressable
                onPress={() => handleOpenSheet('transfer')}
                style={({ pressed }) => ({
                    position: 'absolute',
                    bottom: getCustomTabBarBottomPadding(insets.bottom, 16),
                    right: 24,
                    width: 64,
                    height: 64,
                    backgroundColor: themeColors.primary,
                    borderRadius: 32,
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: themeColors.primary,
                    shadowOffset: { width: 0, height: 10 },
                    shadowOpacity: 0.5,
                    shadowRadius: 20,
                    elevation: 12,
                    zIndex: 50,
                    borderWidth: 4,
                    borderColor: 'rgba(255, 255, 255, 0.2)',
                    opacity: pressed ? 0.8 : 1
                })}
            >
                <Plus size={32} color="white" strokeWidth={3} />
            </Pressable>

            {/* Entry UI - Platform Specific */}
            {Platform.OS === 'web' ? (
                <Modal visible={sheetVisible} transparent animationType="slide" onRequestClose={handleCloseSheet}>
                    <View className="flex-1 justify-end bg-black/40">
                        <Pressable className="absolute inset-0" onPress={handleCloseSheet} />
                        <View className="bg-surface rounded-t-[48px] w-full max-w-[640px] h-[85%] self-center p-0 overflow-hidden shadow-2xl relative">
                            <View className="w-12 h-1.5 bg-border rounded-full self-center my-6" />
                            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                {renderSheetContent()}
                            </ScrollView>
                        </View>
                    </View>
                </Modal>
            ) : (
                <BottomSheet
                    ref={bottomSheetRef}
                    index={-1}
                    snapPoints={snapPoints}
                    enablePanDownToClose
                    enableContentPanningGesture
                    keyboardBehavior="interactive"
                    keyboardBlurBehavior="restore"
                    android_keyboardInputMode="adjustResize"
                    backgroundStyle={chrome.backgroundStyle}
                    handleIndicatorStyle={chrome.handleIndicatorStyle}
                    topInset={insets.top}
                    onChange={(index) => setIsSheetOpen(index !== -1)}
                >
                    <BottomSheetScrollView
                        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 48 }}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator
                    >
                        {renderSheetContent()}
                    </BottomSheetScrollView>
                </BottomSheet>
            )}

            <AlertDialog
                visible={dialogConfig.visible}
                title={dialogConfig.title}
                message={dialogConfig.message}
                variant={dialogConfig.variant}
                type={dialogConfig.type}
                onClose={() => setDialogConfig(p => ({ ...p, visible: false }))}
                onConfirm={dialogConfig.onConfirm}
                loading={actionLoading}
            />
        </View>
    );
}
