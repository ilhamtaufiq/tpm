import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useDebounce } from '../../hooks/useDebounce';
import { useUIStore } from '../../store/useUIStore';
import { View, ScrollView, FlatList, Pressable, TextInput, StatusBar, Image, ActivityIndicator, RefreshControl } from 'react-native';
import { appAlert } from '../../utils/appAlert';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Typography } from '../../components/ui/Typography';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import ChevronLeft from 'lucide-react-native/dist/esm/icons/chevron-left.js';
import Search from 'lucide-react-native/dist/esm/icons/search.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import Car from 'lucide-react-native/dist/esm/icons/car.js';
import Filter from 'lucide-react-native/dist/esm/icons/funnel.js';
import Info from 'lucide-react-native/dist/esm/icons/info.js';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import GaugeCircle from 'lucide-react-native/dist/esm/icons/circle-gauge.js';
import CircleDollarSign from 'lucide-react-native/dist/esm/icons/circle-dollar-sign.js';
import Calculator from 'lucide-react-native/dist/esm/icons/calculator.js';
import TrendingUp from 'lucide-react-native/dist/esm/icons/trending-up.js';
import TrendingDown from 'lucide-react-native/dist/esm/icons/trending-down.js';
import Trash2 from 'lucide-react-native/dist/esm/icons/trash-2.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import ArrowUpRight from 'lucide-react-native/dist/esm/icons/arrow-up-right.js';
import ArrowUpCircle from 'lucide-react-native/dist/esm/icons/circle-arrow-up.js';
import ArrowDownCircle from 'lucide-react-native/dist/esm/icons/circle-arrow-down.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import Share2 from 'lucide-react-native/dist/esm/icons/share-2.js';
import RefreshCw from 'lucide-react-native/dist/esm/icons/refresh-cw.js';
import Settings from 'lucide-react-native/dist/esm/icons/settings.js';
import Banknote from 'lucide-react-native/dist/esm/icons/banknote.js';
import Receipt from 'lucide-react-native/dist/esm/icons/receipt.js';
import CreditCard from 'lucide-react-native/dist/esm/icons/credit-card.js';
import Landmark from 'lucide-react-native/dist/esm/icons/landmark.js';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { offlineAwareWrite } from '../../services/offlineQueue';
import BottomSheetBase, { BottomSheetView, BottomSheetModal, BottomSheetModalProvider, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import BottomSheet from '../../components/ui/BottomSheetWithBack';
import { MobilForm } from '../../components/MobilForm';
import { MobilDetail } from '../../components/MobilDetail';
import { MobilSalesForm } from '../../components/MobilSalesForm';
import { MobilCostForm } from '../../components/MobilCostForm';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { AlertDialog } from '../../components/ui/AlertDialog';
import { format } from 'date-fns/format';
import { subMonths } from 'date-fns/subMonths';
import { isValid } from 'date-fns/isValid';
import { parse } from 'date-fns/parse';
import { useMobilList, useDeleteMobil, usePenjualanSummary, useInventorySummary } from '../../hooks/useMobil';
import { FILE_URL } from '../../utils/api';
import { useKasBankBalances, useUnitWalletHistory, useCreateTransaction, useTransfer, useCreatePiutang, useHutangList, usePiutangList } from '../../hooks/useKeuangan';
import { BatalkanBarisButton } from '../../components/finance/BatalkanBarisButton';

import { useCreatePengeluaran } from '../../hooks/useBengkel';
import { formatCurrency, formatNumber, parseNumber, formatDate, getTodayString, tanggalLokal } from '../../utils/format';
import { Platform, Modal, TouchableOpacity, Share } from 'react-native';
import { KaryawanSelector } from '../../components/ui/KaryawanSelector';
import { Karyawan } from '../../services/sdm';
import { Header } from '../../components/ui/Header';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import { useDeferredReady } from '../../hooks/useDeferredReady';
import { useResponsive } from '../../hooks/useResponsive';
import { labelSetoran, isSetoranAutoNote } from '../../utils/setoranTunai';

const MobilCardMedia = React.memo(({ media }: { media?: any[] }) => {
    // Tanpa auto-slide: interval 3 detik per kartu = N timer + setState + decode
    // gambar terus-menerus di list (lag di Android). Foto lain tetap ada di detail.
    if (!media || media.length === 0) {
        return (
            <View className="absolute w-full h-full items-center justify-center bg-background px-2">
                <Car size={32} color="#64748B" opacity={0.45} />
                <Typography variant="caption" className="text-textGray mt-1 text-center">
                    Belum ada foto
                </Typography>
            </View>
        );
    }

    const currentItem = media[0];
    const imageUri = `${(FILE_URL || '').replace(/\/$/, '')}/uploads/${currentItem.file_path.replace(/^\//, '')}`;

    return (
        <>
            <Image
                source={{ uri: imageUri }}
                className="absolute w-full h-full"
                resizeMode="cover"
            />
            {media.length > 1 && (
                <View className="absolute top-2 right-2 bg-black/60 backdrop-blur-md px-1.5 py-0.5 rounded-md z-10">
                    <Typography variant="caption" weight="bold" className="text-white text-[8px]">
                        1/{media.length}
                    </Typography>
                </View>
            )}
        </>
    );
});

const mobilKeyExtractor = (item: any) => String(item.id);

type MobilCardHandlers = {
    onDetail: (unit: any) => void;
    onShare: (unit: any) => void;
    onSales: (unit: any) => void;
    onCost: (unit: any) => void;
    onDelete: (unit: any) => void;
};

// Kartu di-memo + dirender via FlatList (virtualized): sebelumnya ScrollView + map
// me-mount semua kartu sekaligus dan render ulang semuanya tiap state layar berubah.
const MobilListCard = React.memo(function MobilListCard({ item, handlers }: { item: any; handlers: MobilCardHandlers }) {
    const themeColors = useUIStore((s) => s.themeColors);
    const { isDesktop } = useResponsive();
    const status = String(item.status || '').toLowerCase();
    return (
        <Pressable
            onPress={() => handlers.onDetail(item)}
            className="border-b border-transparent bg-surface"
        >
            <View className="overflow-hidden p-4 flex-row gap-3 items-stretch">
                {/* Image Section (40%) */}
                <View style={isDesktop ? { width: 220 } : { flex: 0.4 }} className="rounded-2xl overflow-hidden relative bg-background min-h-[140px]">
                    <MobilCardMedia media={item.media} />
                    
                    {/* Status Badge Top Left */}
    <View className="absolute top-2 left-2 right-2 flex-row flex-wrap gap-1">
                        {String(item.status_bayar_beli || '').toUpperCase() !== 'LUNAS' && (
                            <View className="bg-rose-600/80 backdrop-blur-md px-2 py-1 rounded-lg border border-white/20 self-start">
                                <Typography variant="caption" weight="bold" className="text-white uppercase text-xs">
                                    HUTANG
                                </Typography>
                            </View>
                        )}
                        {status === 'booking' && (
                            <View className="bg-amber-500/80 backdrop-blur-md px-2 py-1 rounded-lg border border-white/20 self-start">
                                <Typography variant="caption" weight="bold" className="text-white uppercase text-xs">
                                    PIUTANG
                                </Typography>
                            </View>
                        )}
                    </View>

                </View>

                {/* Detail Section (60%) */}
                <View style={{ flex: 1 }} className="flex-col justify-between py-1 pr-1 min-w-0">
                    <View>
                        <View className="flex-row justify-between items-start mb-1 gap-2">
                            <Typography variant="h3" weight="bold" className={`${Platform.OS === 'android' ? 'text-xs' : 'text-sm'} text-textMain leading-tight flex-shrink`} numberOfLines={2}>
                                {item.merek} {item.model}
                            </Typography>
                            <View className={`px-2 py-1 rounded-md self-start ${
                                status === 'tersedia' ? 'bg-emerald-50' : 
                                status === 'booking' ? 'bg-amber-50' : 
                                'bg-blue-50'
                            }`}>
                                <Typography weight="bold" className={`text-xs uppercase ${
                                    status === 'tersedia' ? 'text-emerald-700' : 
                                    status === 'booking' ? 'text-amber-700' : 
                                    'text-blue-700'
                                }`}>
                                    {String(item.status || '').toUpperCase()}
                                </Typography>
                            </View>
                        </View>
                        
                        <Typography variant="h2" weight="bold" className="text-primary text-base">
                            {formatCurrency(Number(item.harga_jual || 0))}
                        </Typography>
                        <Typography variant="caption" weight="bold" className="text-textGray mb-2">
                            {item.nomor_plat} · {item.tahun}
                        </Typography>

                        <View className="flex-row flex-wrap gap-2 mb-2">
                            <View className="flex-row items-center bg-background px-2 py-1 rounded-md border border-transparent">
                                <GaugeCircle size={14} color={themeColors.textGray} />
                                <Typography className="text-textGray text-xs font-medium ml-1.5">{(item.kilometer || 0).toLocaleString()} km</Typography>
                            </View>
                            <View className="flex-row items-center bg-background px-2 py-1 rounded-md border border-transparent">
                                <Settings size={14} color={themeColors.textGray} />
                                <Typography className="text-textGray text-xs font-medium ml-1.5">{item.transmisi || 'AT'}</Typography>
                            </View>
                        </View>
                    </View>

                    <View className="flex-row justify-end space-x-2 border-t border-transparent pt-3 mt-1">
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Bagikan mobil ${item.merek || ''} ${item.model || ''}`}
                            className="w-11 h-11 bg-emerald-50 rounded-lg items-center justify-center border border-emerald-100 active:bg-emerald-100"
                            onPress={() => handlers.onShare(item)}
                        >
                            <Share2 size={18} color="#059669" />
                        </Pressable>
                        {(status === 'tersedia' || status === 'booking') && (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`Jual mobil ${item.merek || ''} ${item.model || ''}`}
                                className="w-11 h-11 bg-emerald-50 rounded-lg items-center justify-center border border-emerald-100 active:bg-emerald-100"
                                onPress={() => handlers.onSales(item)}
                            >
                                <CircleDollarSign size={18} color="#059669" />
                            </Pressable>
                        )}
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Biaya mobil ${item.merek || ''} ${item.model || ''}`}
                            className="w-11 h-11 bg-blue-50 rounded-lg items-center justify-center border border-blue-100 active:bg-blue-100"
                            onPress={() => handlers.onCost(item)}
                        >
                            <TrendingUp size={18} color="#2563EB" />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Hapus mobil ${item.merek || ''} ${item.model || ''}`}
                            className="h-11 px-3 flex-row gap-1.5 bg-red-50 rounded-lg items-center justify-center border border-red-100 active:bg-red-100"
                            onPress={() => handlers.onDelete(item)}
                        >
                            <Trash2 size={16} color="#DC2626" />
                            <Typography variant="caption" weight="bold" className="text-red-700">
                                Hapus
                            </Typography>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Pressable>
    );
});

export default function MobilInventoryScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const queryClient = useQueryClient();
    const secondaryReady = useDeferredReady(80);
    const getDefaultDateRange = useCallback(() => ({
        dari: format(subMonths(new Date(), 1), 'yyyy-MM-dd'),
        sampai: format(new Date(), 'yyyy-MM-dd')
    }), []);
    // Filters
    const [dateRange, setDateRange] = useState(getDefaultDateRange);
    const [useAllTime, setUseAllTime] = useState(false);
    const [isDateModalVisible, setIsDateModalVisible] = useState(false);
    const [tempDateRange, setTempDateRange] = useState({ ...dateRange });
    const dateSheetRef = useRef<BottomSheetModal>(null);
    const dateSnapPoints = useMemo(() => ['50%', '75%'], []);

    const [activeTab, setActiveTab] = useState<'semua' | 'tersedia' | 'booking' | 'terjual'>('semua');
    const [searchQuery, setSearchQuery] = useState('');
    // Debounce: tanpa ini tiap ketikan = query baru + render ulang layar penuh (lag di Android).
    const debouncedSearch = useDebounce(searchQuery, 350);
    const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'LUNAS' | 'PARTIAL' | 'UNPAID' | 'BATAL'>('ALL');
    const [selectedUnit, setSelectedUnit] = useState<any>(null);
    const [selectedDetailUnit, setSelectedDetailUnit] = useState<any>(null);
    const [actionLoading, setActionLoading] = useState(false);
    const [sheetIndex, setSheetIndex] = useState(-1);

    const handleSheetChanges = useCallback((index: number) => {
        setSheetIndex(index);
    }, []);

    const [showWalletModal, setShowWalletModal] = useState(false);
    const [showHistoryModal, setShowHistoryModal] = useState(false);
    const walletDataEnabled = secondaryReady || showWalletModal || showHistoryModal;
    /** Mount heavy form trees only when a sheet/modal needs them */
    const [mountNewForm, setMountNewForm] = useState(false);
    const [mountSalesForm, setMountSalesForm] = useState(false);
    const [mountCostForm, setMountCostForm] = useState(false);
    const [mountDetail, setMountDetail] = useState(false);
    const [mountEditForm, setMountEditForm] = useState(false);

    // Inline Expense Form State
    const [isRecordingExpense, setIsRecordingExpense] = useState(false);
    const [expenseAmount, setExpenseAmount] = useState('');
    const [expenseNote, setExpenseNote] = useState('');
    const [expensePaymentMethod, setExpensePaymentMethod] = useState<string>('KAS_UTAMA');
    const [expenseMode, setExpenseMode] = React.useState<'KELUAR' | 'MASUK' | 'SETORAN' | 'PIUTANG'>('KELUAR');
    const [expensePiutangType, setExpensePiutangType] = React.useState<'UMUM' | 'KASBON'>('UMUM');
    const [debiturName, setDebiturName] = React.useState('');
    const [selectedKaryawan, setSelectedKaryawan] = React.useState<Karyawan | null>(null);


    // Dialog State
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

    const closeDialog = () => {
        setDialogConfig(prev => ({ ...prev, visible: false }));
    };

    const handleGoBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    };

    // API Hooks
    const { data, isLoading, refetch } = useMobilList({
        status: activeTab === 'semua' ? undefined : activeTab.toUpperCase(),
        status_bayar: paymentFilter,
        search: debouncedSearch,
        // Periode hanya berlaku untuk unit Terjual (tanggal jual). Tersedia dan Terbooking adalah status
        // saat ini, jadi tampil semua seperti hitungan di chip.
        tanggal_dari: (activeTab !== 'terjual' || useAllTime) ? undefined : dateRange.dari,
        tanggal_sampai: (activeTab !== 'terjual' || useAllTime) ? undefined : dateRange.sampai
    }, { // Polling every 15 seconds
    });

    const { data: inventorySummary, refetch: refetchInventorySum } = useInventorySummary({
    });

    const { data: summaryData, refetch: refetchSummary } = usePenjualanSummary({
        search: debouncedSearch,
        tanggal_dari: (activeTab !== 'terjual' || useAllTime) ? undefined : dateRange.dari,
        tanggal_sampai: (activeTab !== 'terjual' || useAllTime) ? undefined : dateRange.sampai
    }, { // Polling every 15 seconds
    });

    const { data: balancesData } = useKasBankBalances();
    const unitBalance = balancesData?.kas_unit_mobil?.saldo || 0;

    const { data: historyData, isLoading: isHistoryLoading } = useUnitWalletHistory('KAS_UNIT_MOBIL', 'JUAL_BELI_MOBIL', {
        limit: 20,
        sort_by: 'tanggal',
        sort_order: 'desc'
    }, {
        enabled: walletDataEnabled,
    });
    const { data: hutangData } = useHutangList({
        limit: 20,
        status: 'BELUM_LUNAS',
        unit: 'JUAL_BELI_MOBIL',
        sort_by: 'tanggal',
        sort_order: 'desc',
    }, { enabled: walletDataEnabled });
    const { data: piutangData } = usePiutangList({
        limit: 20,
        status: 'BELUM_LUNAS',
        unit: 'JUAL_BELI_MOBIL',
        sort_by: 'tanggal',
        sort_order: 'desc',
    }, { enabled: walletDataEnabled });

    const createPiutangMutation = useCreatePiutang();
    const createExpenseMutation = useCreatePengeluaran();
    const createTransactionMutation = useCreateTransaction();
    const transferMutation = useTransfer();


    const deleteMutation = useDeleteMobil();

    const mobilHutangList = useMemo(() => (hutangData?.data || []).filter((item: any) => item.unit === 'JUAL_BELI_MOBIL'), [hutangData]);
    const mobilPiutangList = useMemo(() => (piutangData?.data || []).filter((item: any) => item.unit === 'JUAL_BELI_MOBIL'), [piutangData]);
    const mobilsData = data?.data || [];

    const stats = useMemo(() => {
        if (summaryData) {
            return {
                total: summaryData.total_transaksi || 0,
                lunas: summaryData.lunas_count || 0,
                partial: summaryData.partial_count || 0,
                unpaid: summaryData.unpaid_count || 0,
                batal: summaryData.batal_count || 0,
                total_penjualan: summaryData.total_penjualan || 0,
                laba_tpm: summaryData.total_laba_tpm || 0,
                saldo_bop: summaryData.saldo_bop || 0
            };
        }
        return { total: 0, lunas: 0, partial: 0, unpaid: 0, batal: 0, total_penjualan: 0, laba_tpm: 0, saldo_bop: 0 };
    }, [summaryData]);

    const mobils = mobilsData;


    // Bottom Sheet Logic (Registration)
    const bottomSheetModalRef = useRef<BottomSheetModal>(null);
    const snapPoints = useMemo(() => ['50%', '90%'], []);
    const detailSnapPoints = useMemo(() => ['100%'], []);

    // Bottom Sheet Logic (Sales)
    const salesBottomSheetModalRef = useRef<BottomSheetModal>(null);

    // Bottom Sheet Logic (Costs)
    const costBottomSheetModalRef = useRef<BottomSheetModal>(null);

    // Bottom Sheet Logic (Edit)
    const editBottomSheetModalRef = useRef<BottomSheetModal>(null);

    // Bottom Sheet Logic (Detail)
    const detailBottomSheetModalRef = useRef<BottomSheetModal>(null);


    // Derived state for reactive updates
    const selectedUnitData = useMemo(() => {
        if (!selectedUnit) return null;
        return mobils.find((m: any) => m.id === selectedUnit.id) || selectedUnit;
    }, [selectedUnit, mobils]);

    const [webModal, setWebModal] = useState<'new' | 'edit' | 'sales' | 'cost' | 'detail' | null>(null);
    const [editingUnit, setEditingUnit] = useState<any>(null);

    const handlePresentModalPress = useCallback(() => {
        setMountNewForm(true);
        if (Platform.OS === 'web') {
            setWebModal('new');
        } else {
            requestAnimationFrame(() => bottomSheetModalRef.current?.present());
        }
    }, []);

    const handlePresentSalesModal = useCallback((unit: any) => {
        setSelectedUnit(unit);
        setMountSalesForm(true);
        if (Platform.OS === 'web') {
            setWebModal('sales');
        } else {
            requestAnimationFrame(() => salesBottomSheetModalRef.current?.present());
        }
    }, []);

    const handlePresentCostModal = useCallback((unit: any) => {
        setSelectedUnit(unit);
        setMountCostForm(true);
        if (Platform.OS === 'web') {
            setWebModal('cost');
        } else {
            requestAnimationFrame(() => costBottomSheetModalRef.current?.present());
        }
    }, []);
    
    const renderBackdrop = useCallback(
        (props: any) => (
            <BottomSheetBackdrop
                {...props}
                disappearsOnIndex={-1}
                appearsOnIndex={0}
                opacity={0.5}
            />
        ),
        []
    );

    const handlePresentDetailModal = useCallback((unit: any) => {
        setSelectedDetailUnit(unit);
        setMountDetail(true);
        if (Platform.OS === 'web') {
            setWebModal('detail');
        } else {
            requestAnimationFrame(() => detailBottomSheetModalRef.current?.present());
        }
    }, []);

    const handlePresentEditModal = useCallback((unit: any) => {
        setEditingUnit(unit);
        setMountEditForm(true);
        if (Platform.OS === 'web') {
            setWebModal('edit');
        } else {
            requestAnimationFrame(() => editBottomSheetModalRef.current?.present());
        }
    }, []);

    const handleDeleteMobil = (unit: any) => {
        setDialogConfig({
            visible: true,
            title: "Hapus Unit",
            message: `Apakah Anda yakin ingin menghapus ${unit.merek} ${unit.model} (${unit.nomor_plat})? Jika unit masih punya booking/penjualan, transaksi terkait akan dibatalkan lebih dulu.`,
            variant: 'error',
            type: 'confirm',
            onConfirm: async () => {
                try {
                    setActionLoading(true);

                    const result = await offlineAwareWrite(queryClient, {
                        type: 'mobil.delete',
                        payload: { id: unit.id },
                        label: 'Hapus unit mobil',
                        description: `${unit.merek} ${unit.model} (${unit.nomor_plat})`,
                        onlineFn: () => deleteMutation.mutateAsync(unit.id),
                    });
                    refetch();
                    closeDialog();
                    if (result.mode === 'offline') {
                        appAlert(
                            'Offline Mode',
                            'Penghapusan unit mobil dijadwalkan di antrean offline (perangkat).'
                        );
                    }
                } catch (error) {
                    console.error("Gagal menghapus mobil:", error);
                    setTimeout(() => {
                        setDialogConfig({
                            visible: true,
                            title: "Error",
                            message: "Gagal menghapus atau membatalkan unit mobil",
                            variant: 'error',
                            type: 'alert'
                        });
                    }, 500);
                } finally {
                    setActionLoading(false);
                }
            }
        });
    };

    const handleShareGallery = async (unit: any) => {
        const galleryToken = unit.public_gallery_token;
        if (!galleryToken) {
            appAlert('Token Tidak Tersedia', 'Token publik detail mobil belum tersedia. Jalankan migrasi database lalu muat ulang data.');
            return;
        }

        const galleryUrl = `${(FILE_URL || 'https://tpm.cianjur.space')}/api/v1/public/gallery/mobil/${galleryToken}/view`;
        const shareTitle = `${unit.merek} ${unit.model} ${unit.tahun}`;
        const shareMessage = `${shareTitle} - ${unit.nomor_plat}\n\nLihat foto & video unit ini:\n${galleryUrl}`;

        try {
            if (Platform.OS === 'web') {
                if (navigator.share) {
                    await navigator.share({
                        title: shareTitle,
                        text: shareMessage,
                        url: galleryUrl,
                    });
                } else {
                    await navigator.clipboard.writeText(galleryUrl);
                    appAlert('Sukses', 'Link galeri berhasil disalin ke clipboard');
                }
            } else {
                await Share.share({
                    title: shareTitle,
                    message: shareMessage,
                    url: galleryUrl,
                });
            }
        } catch (error: any) {
            if (error?.message !== 'Share dismissed') {
                console.error('Share error:', error);
                appAlert('Gagal', 'Tidak dapat membagikan galeri');
            }
        }
    };

    const getStatusColor = (status: string) => {
        switch (status?.toLowerCase()) {
            case 'tersedia': return 'themeColors.primary';
            case 'booking': return '#FF9500';
            case 'terjual': return '#8E8E93';
            default: return '#EE2737';
        }
    };

    const handleApplyDate = () => {
        const dariValid = isValid(parse(tempDateRange.dari, 'yyyy-MM-dd', new Date()));
        const sampaiValid = isValid(parse(tempDateRange.sampai, 'yyyy-MM-dd', new Date()));

        if (!dariValid || !sampaiValid) {
            appAlert('Kesalahan', 'Format tanggal tidak valid (Gunakan YYYY-MM-DD)');
            return;
        }

        setDateRange(tempDateRange);
        setUseAllTime(false);
        setIsDateModalVisible(false);
        if (Platform.OS !== 'web') {
            dateSheetRef.current?.dismiss();
        }
    };

    const handleResetDateRange = () => {
        const defaultRange = getDefaultDateRange();
        setDateRange(defaultRange);
        setUseAllTime(false);
        setTempDateRange(defaultRange);
        setIsDateModalVisible(false);
        if (Platform.OS !== 'web') {
            dateSheetRef.current?.dismiss();
        }
    };

    const handleSetAllTime = () => {
        setUseAllTime(true);
        setIsDateModalVisible(false);
        if (Platform.OS !== 'web') {
            dateSheetRef.current?.dismiss();
        }
    };

    const getNormalizedStatus = (status: any) => String(status || '').toLowerCase();

    // Handler stabil untuk MobilListCard supaya React.memo efektif; ref selalu
    // menunjuk handler terbaru (beberapa bukan useCallback).
    const cardHandlersRef = useRef<MobilCardHandlers | null>(null);
    cardHandlersRef.current = {
        onDetail: handlePresentDetailModal,
        onShare: handleShareGallery,
        onSales: handlePresentSalesModal,
        onCost: handlePresentCostModal,
        onDelete: handleDeleteMobil,
    };
    const cardHandlers = useMemo<MobilCardHandlers>(() => ({
        onDetail: (unit) => cardHandlersRef.current?.onDetail(unit),
        onShare: (unit) => cardHandlersRef.current?.onShare(unit),
        onSales: (unit) => cardHandlersRef.current?.onSales(unit),
        onCost: (unit) => cardHandlersRef.current?.onCost(unit),
        onDelete: (unit) => cardHandlersRef.current?.onDelete(unit),
    }), []);
    const renderMobilItem = useCallback(
        ({ item }: { item: any }) => <MobilListCard item={item} handlers={cardHandlers} />,
        [cardHandlers],
    );

    const renderDateContent = () => (
        <View className="p-0">
            <Typography className="text-textGray text-[10px] uppercase font-bold mb-4 ml-1">Rentang Tanggal</Typography>
            <Pressable
                onPress={handleSetAllTime}
                className={`mb-4 rounded-2xl border px-4 py-3 ${useAllTime ? 'bg-amber-50 border-amber-200' : 'bg-surface border-transparent'}`}
            >
                <View className="flex-row items-center justify-between">
                    <View>
                        <Typography weight="bold" className="text-sm text-text">All Time</Typography>
                        <Typography className="text-[11px] text-textGray">Tampilkan semua data mobil tanpa batas tanggal.</Typography>
                    </View>
                    <View className={`w-5 h-5 rounded-full border-2 ${useAllTime ? 'bg-amber-500 border-amber-500' : 'bg-transparent border-transparent'}`} />
                </View>
            </Pressable>
            <View className="space-y-4">
                <View>
                    <Typography variant="caption" className="text-textGray mb-1 ml-1">Dari Tanggal</Typography>
                    <TextInput
                        className="bg-background h-12 px-4 rounded-xl border border-transparent text-sm font-bold text-primary"
                        value={tempDateRange.dari}
                        onChangeText={(v) => setTempDateRange({ ...tempDateRange, dari: v })}
                        placeholder="YYYY-MM-DD"
                    />
                </View>
                <View>
                    <Typography variant="caption" className="text-textGray mb-1 ml-1">Sampai Tanggal</Typography>
                    <TextInput
                        className="bg-background h-12 px-4 rounded-xl border border-transparent text-sm font-bold text-primary"
                        value={tempDateRange.sampai}
                        onChangeText={(v) => setTempDateRange({ ...tempDateRange, sampai: v })}
                        placeholder="YYYY-MM-DD"
                    />
                </View>
            </View>

            <View className="flex-row mt-8 space-x-3 pb-8">
                <View className="flex-1">
                    <Button
                        variant="outline"
                        title="Batal"
                        onPress={() => {
                            setIsDateModalVisible(false);
                            if (Platform.OS !== 'web') dateSheetRef.current?.dismiss();
                        }}
                    />
                </View>
                <View className="flex-1">
                    <Button
                        title="Terapkan"
                        onPress={handleApplyDate}
                    />
                </View>
            </View>
            <Button title="Reset ke 1 Bulan" onPress={handleResetDateRange} variant="outline" className="rounded-2xl py-4 mt-3" />
        </View>
    );

    const handleCloseWallet = () => {
        if (Platform.OS === 'web') {
            setShowWalletModal(false);
        } else {
            walletSheetRef.current?.dismiss();
        }
        setIsRecordingExpense(false);
        setExpenseAmount('');
        setExpenseNote('');
        setDebiturName('');
    };


    const walletSheetRef = useRef<BottomSheetModal>(null);
    const walletSnapPoints = useMemo(() => ['85%', '95%'], []);

    const renderWalletContent = () => (
        <>
            <View className="flex-row justify-between items-center mb-8">
                <View>
                    <Typography variant="h3" weight="bold" className="text-primary text-2xl tracking-tight">Keuangan Unit Mobil</Typography>
                    <Typography className="text-textGray text-[10px] uppercase font-black tracking-widest">Inventory Cash Liquidity</Typography>
                </View>
                <Pressable
                    onPress={handleCloseWallet}
                    className="w-10 h-10 bg-background rounded-full items-center justify-center border border-transparent"
                >
                    <X size={20} color={themeColors.textGray} />
                </Pressable>
            </View>

            {/* Main Wallet View */}
            {!isRecordingExpense && (
                <View>
                    {/* Balance Card */}
                    <View className="bg-primary p-7 rounded-[32px] mb-6 shadow-xl shadow-primary/20 relative overflow-hidden">
                        <View className="absolute top-0 right-0 p-4">
                            <Wallet size={80} color="rgba(255,255,255,0.1)" strokeWidth={1} />
                        </View>
                        <Typography className="text-white/60 text-[10px] font-black uppercase tracking-[2px] mb-2 text-center">Total Uang Fisik Di Laci</Typography>
                        <Typography weight="bold" className="text-white text-3xl tracking-tight text-center">
                            {formatCurrency(unitBalance)}
                        </Typography>

                        {/* Balanced Breakdown Section */}
                        <View className="mt-5 pt-5 border-t border-white/10">
                            <View className="flex-row justify-between mb-4">
                                <View className="flex-1">
                                    <View className="flex-row items-center mb-1">
                                        <View className="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-2" />
                                        <Typography variant="caption" className="text-white/50 font-black uppercase tracking-[1px] text-[7px]">Dana Masuk (Pusat)</Typography>
                                    </View>
                                    <Typography className="text-white text-sm font-bold">{formatCurrency(summaryData?.total_dana_dari_utama || 0)}</Typography>
                                </View>
                                <View className="flex-1 items-end">
                                    <View className="flex-row items-center mb-1">
                                        <Typography variant="caption" className="text-white/50 font-black uppercase tracking-[1px] text-[7px]">Total Keluar (Biaya/Setor)</Typography>
                                        <View className="w-1.5 h-1.5 rounded-full bg-rose-400 ml-2" />
                                    </View>
                                    <Typography className="text-rose-300 text-sm font-bold">{formatCurrency(-(summaryData?.total_dana_keluar || 0))}</Typography>
                                </View>
                            </View>

                            <View className="flex-row justify-between pt-4 border-t border-white/5">
                                <View className="flex-1">
                                    <View className="flex-row items-center mb-1">
                                        <View className="w-1.5 h-1.5 rounded-full bg-blue-400 mr-2" />
                                        <Typography variant="caption" className="text-white/50 font-black uppercase tracking-[1px] text-[7px]">Unit Jual (Tunai)</Typography>
                                    </View>
                                    <Typography className="text-white text-sm font-bold">{formatCurrency(summaryData?.total_tunai || 0)}</Typography>
                                </View>
                                <View className="flex-1 items-end">
                                    <View className="flex-row items-center mb-1 text-right">
                                        <Typography variant="caption" className="text-white/30 font-bold uppercase tracking-[1px] text-[7px]">Omzet (via Transfer)</Typography>
                                        <View className="w-1 h-1 rounded-full bg-textMain ml-2" />
                                    </View>
                                    <Typography className="text-white/40 text-[10px] font-bold italic">{formatCurrency(summaryData?.total_transfer || 0)}</Typography>
                                </View>
                            </View>
                        </View>
                    </View>

                    {/* Cash Activity History */}
                    <View className="mb-8">
                        <View className="flex-row justify-between items-center mb-4 px-1">
                            <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-[2px]">History Aktivitas Kas & Setoran</Typography>
                            <Pressable
                                onPress={() => {
                                    handleCloseWallet();
                                    router.push({ pathname: '/(tabs)/history', params: { unit: 'mobil' } });
                                }}
                            >
                                <Typography className="text-primary text-[10px] font-bold underline">Lihat Semua</Typography>
                            </Pressable>
                        </View>

                        {isHistoryLoading ? (
                            <View className="bg-surface/50 p-8 rounded-[32px] border border-transparent items-center justify-center">
                                <ActivityIndicator color={themeColors.primary} />
                                <Typography className="text-textGray text-xs italic mt-3">Memuat aktivitas kas...</Typography>
                            </View>
                        ) : historyData?.data?.length === 0 ? (
                            <View className="bg-surface/50 p-8 rounded-[32px] border border-dashed border-transparent items-center justify-center">
                                <Typography className="text-textGray text-xs italic">Belum ada aktivitas kas</Typography>
                            </View>
                        ) : (
                            <View className="space-y-3">
                                {historyData?.data?.slice(0, 2).map((item: any) => (
                                    <View key={item.id} className="bg-surface p-4 rounded-3xl border border-transparent flex-row items-center shadow-sm">
                                        <View className={`w-10 h-10 rounded-2xl items-center justify-center mr-4 ${item.tipe === 'MASUK' ? 'bg-emerald-50' : 'bg-rose-50'
                                            }`}>
                                            {item.tipe === 'MASUK' ? (
                                                <TrendingUp size={20} color="#10B981" />
                                            ) : (
                                                <TrendingDown size={20} color="#E11D48" />
                                            )}
                                        </View>
                                        <View className="flex-1">
                                            <Typography weight="bold" className="text-textMain text-sm">{item.keterangan || item.sumber}</Typography>
                                            <Typography variant="caption" className="text-textGray mt-0.5">{format(tanggalLokal(item.tanggal), 'dd MMM yyyy')}</Typography>
                                        </View>
                                        <View className="items-end">
                                            <Typography weight="bold" className={`text-sm ${item.tipe === 'MASUK' ? 'text-emerald-600' : 'text-rose-600'
                                                }`}>
                                                {item.tipe === 'MASUK' ? '+' : '-'}{formatCurrency(item.nominal)}
                                            </Typography>
                                        <BatalkanBarisButton item={item} />
                                        </View>
                                    </View>
                                ))}
                            </View>
                        )}
                    </View>

                    {/* Quick Actions */}
                    <View>
                        <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-[2px] ml-1 mb-4 text-center">Penyesuaian, Hutang, Piutang</Typography>
                        <View className="flex-row flex-wrap -mx-1 mb-6">
                            {[
                                {
                                    key: 'KELUAR',
                                    label: 'Catat Biaya',
                                    sublabel: 'DANA KELUAR',
                                    icon: <TrendingDown size={16} color="#E11D48" />,
                                    iconBg: 'bg-rose-50',
                                    text: 'text-rose-600',
                                    onPress: () => {
                                        setExpenseMode('KELUAR');
                                        setIsRecordingExpense(true);
                                        setExpenseNote('');
                                        setExpensePaymentMethod('KAS_UNIT_MOBIL');
                                    }
                                },
                                {
                                    key: 'MASUK',
                                    label: 'Terima Dana',
                                    sublabel: 'DANA MASUK',
                                    icon: <TrendingUp size={16} color="#10B981" />,
                                    iconBg: 'bg-emerald-50',
                                    text: 'text-emerald-600',
                                    onPress: () => {
                                        setExpenseMode('MASUK');
                                        setIsRecordingExpense(true);
                                        setExpenseNote('Terima Dana dari Akun Utama');
                                        setExpensePaymentMethod('TUNAI');
                                    }
                                },
                                {
                                    key: 'SETORAN',
                                    label: 'Setoran Unit',
                                    sublabel: 'SETOR KE PUSAT',
                                    icon: <ArrowUpCircle size={16} color="#2563EB" />,
                                    iconBg: 'bg-blue-50',
                                    text: 'text-blue-700',
                                    onPress: () => {
                                        setExpenseMode('SETORAN');
                                        setIsRecordingExpense(true);
                                        setExpenseNote('Setoran Tunai ke Akun Utama');
                                        setExpensePaymentMethod('KAS_UTAMA');
                                    }
                                },
                                {
                                    key: 'PIUTANG_CREATE',
                                    label: 'Kasbon/Piutang',
                                    sublabel: 'UANG KELUAR',
                                    icon: <CircleDollarSign size={16} color="#D97706" />,
                                    iconBg: 'bg-amber-50',
                                    text: 'text-amber-700',
                                    onPress: () => {
                                        setExpenseMode('PIUTANG');
                                        setIsRecordingExpense(true);
                                        setExpenseNote('');
                                        setDebiturName('');
                                        setExpensePaymentMethod('KAS_UNIT_MOBIL');
                                    }
                                },
                                {
                                    key: 'HUTANG',
                                    label: 'Hutang',
                                    sublabel: `${mobilHutangList.filter((item: any) => item.status !== 'LUNAS').length} AKTIF`,
                                    icon: <Banknote size={16} color="#7C3AED" />,
                                    iconBg: 'bg-violet-50',
                                    text: 'text-violet-700',
                                    onPress: () => {
                                        handleCloseWallet();
                                        router.push({ pathname: '/finance/hutang', params: { unit: 'JUAL_BELI_MOBIL', from: 'mobil' } });
                                    }
                                },
                                {
                                    key: 'PIUTANG_LIST',
                                    label: 'Piutang',
                                    sublabel: `${mobilPiutangList.filter((item: any) => item.status !== 'LUNAS').length} AKTIF`,
                                    icon: <Receipt size={16} color="#0891B2" />,
                                    iconBg: 'bg-cyan-50',
                                    text: 'text-cyan-700',
                                    onPress: () => {
                                        handleCloseWallet();
                                        router.push({ pathname: '/finance/piutang', params: { unit: 'JUAL_BELI_MOBIL', from: 'mobil' } });
                                    }
                                },
                                {
                                    key: 'TARIK_INVESTOR',
                                    label: 'Tarik Investor',
                                    sublabel: 'PENARIKAN MODAL',
                                    icon: <TrendingUp size={16} color="#7C3AED" />,
                                    iconBg: 'bg-purple-50',
                                    text: 'text-purple-700',
                                    onPress: () => {
                                        handleCloseWallet();
                                        router.push('/finance/pencairan-investor');
                                    }
                                },
                                {
                                    key: 'HUTANG_INVESTOR',
                                    label: 'Hutang Investor',
                                    sublabel: 'REKAP DANA',
                                    icon: <Landmark size={16} color="#6D28D9" />,
                                    iconBg: 'bg-purple-100/60',
                                    text: 'text-purple-900',
                                    onPress: () => {
                                        handleCloseWallet();
                                        router.push('/finance/hutang-investor');
                                    }
                                },
                            ].map((action) => (
                                <View key={action.key} className="w-1/3 p-1">
                                    <Pressable
                                        onPress={action.onPress}
                                        className="bg-surface p-3 rounded-2xl border border-transparent items-center justify-center shadow-sm active:bg-background min-h-[110px]"
                                    >
                                        <View className={`w-8 h-8 ${action.iconBg} rounded-xl items-center justify-center mb-2`}>
                                            {action.icon}
                                        </View>
                                        <Typography weight="bold" className={`${action.text} text-[8px] uppercase tracking-wider text-center`}>{action.label}</Typography>
                                        <Typography className="text-textGray text-[6px] font-bold mt-0.5 text-center">{action.sublabel}</Typography>
                                    </Pressable>
                                </View>
                            ))}
                        </View>

                    </View>
                </View>
            )}

            {/* Expense Form View */}
            {isRecordingExpense && (
                <View>
                    <View className="flex-row items-center mb-6">
                        <Pressable
                            onPress={() => {
                                setIsRecordingExpense(false);
                                setExpenseAmount('');
                                setExpenseNote('');
                            }}
                            className="mr-3"
                        >
                            <View className="w-8 h-8 bg-background rounded-full items-center justify-center">
                                <ChevronLeft size={18} color={themeColors.textGray} />
                            </View>
                        </Pressable>
                        <Typography variant="h3" weight="bold" className={`${expenseMode === 'KELUAR' ? 'text-rose-600' : expenseMode === 'MASUK' ? 'text-emerald-600' : expenseMode === 'PIUTANG' ? 'text-amber-600' : 'text-blue-600'} tracking-tight`}>
                            {expenseMode === 'KELUAR' ? 'Catat Biaya Operasional' : expenseMode === 'MASUK' ? 'Terima Dana (Pusat)' : expenseMode === 'PIUTANG' ? 'Pemberian Kasbon/Piutang' : 'Setoran ke Akun Utama'}
                        </Typography>

                    </View>

                    <View className="space-y-6">
                        <View>
                            <Typography variant="caption" weight="bold" className="text-textGray mb-3 px-1 uppercase tracking-widest">Jumlah Nominal (Rp)</Typography>
                            <TextInput
                                placeholder="0"
                                keyboardType="numeric"
                                value={expenseAmount}
                                onChangeText={(val) => setExpenseAmount(formatNumber(val.replace(/\D/g, '')))}
                                className={`bg-background p-5 rounded-3xl text-2xl font-bold ${expenseMode === 'KELUAR' ? 'text-rose-600' : expenseMode === 'MASUK' ? 'text-emerald-600' : expenseMode === 'PIUTANG' ? 'text-amber-600' : 'text-blue-600'} border border-transparent`}
                            />
                        </View>

                        {expenseMode === 'PIUTANG' && (
                            <>
                                <View className="flex-row items-center justify-between bg-amber-50 p-4 rounded-[24px] border border-amber-100">
                                    <View className="flex-row items-center">
                                        <View className={`w-8 h-8 rounded-full items-center justify-center mr-3 ${expensePiutangType === 'KASBON' ? 'bg-amber-500' : 'bg-amber-200'}`}>
                                            <Wallet size={14} color="white" />
                                        </View>
                                        <View>
                                            <Typography variant="caption" weight="bold" className="text-amber-900">Jenis Piutang</Typography>
                                            <Typography variant="caption" className="text-amber-700/60 font-medium">Beri ke Karyawan?</Typography>
                                        </View>
                                    </View>
                                    <View className="flex-row items-center bg-surface/50 p-1 rounded-2xl border border-amber-100">
                                        <Pressable
                                            onPress={() => setExpensePiutangType('UMUM')}
                                            className={`px-4 py-2 rounded-xl ${expensePiutangType === 'UMUM' ? 'bg-amber-500 shadow-md' : ''}`}
                                        >
                                            <Typography variant="caption" weight="bold" className={expensePiutangType === 'UMUM' ? 'text-white' : 'text-amber-700'}>Umum</Typography>
                                        </Pressable>
                                        <Pressable
                                            onPress={() => setExpensePiutangType('KASBON')}
                                            className={`px-4 py-2 rounded-xl ${expensePiutangType === 'KASBON' ? 'bg-amber-500 shadow-md' : ''}`}
                                        >
                                            <Typography variant="caption" weight="bold" className={expensePiutangType === 'KASBON' ? 'text-white' : 'text-amber-700'}>Kasbon</Typography>
                                        </Pressable>
                                    </View>
                                </View>

                                <View>
                                    <Typography variant="caption" weight="bold" className="text-textGray mb-3 px-1 uppercase tracking-widest">
                                        {expensePiutangType === 'KASBON' ? 'Pilih Karyawan' : 'Nama Penerima/Debitur'}
                                    </Typography>

                                    {expensePiutangType === 'KASBON' ? (
                                        <KaryawanSelector
                                            label="Pilih Karyawan SDM"
                                            value={selectedKaryawan}
                                            onSelect={(k) => {
                                                setSelectedKaryawan(k);
                                                if (k) setDebiturName(k.nama);
                                            }}
                                            placeholder="Cari nama karyawan..."
                                        />
                                    ) : (
                                        <TextInput
                                            placeholder="Contoh: Andi, Staff, dll..."
                                            value={debiturName}
                                            onChangeText={setDebiturName}
                                            className="bg-background p-5 rounded-3xl text-sm font-bold text-primary border border-transparent"
                                        />
                                    )}
                                </View>
                            </>
                        )}


                        <View>
                            <Typography variant="caption" weight="bold" className="text-textGray mb-3 px-1 uppercase tracking-widest">Keterangan / Keperluan</Typography>
                            <TextInput
                                placeholder="Contoh: Beli bensin, Aqua, dll..."
                                value={expenseNote}
                                onChangeText={setExpenseNote}
                                className="bg-background p-5 rounded-3xl text-sm font-bold text-primary border border-transparent"
                            />
                        </View>

                        {(expenseMode === 'PIUTANG' || expenseMode === 'KELUAR') && (
                            <View>
                                <Typography variant="caption" weight="bold" className="text-textGray mb-3 px-1 uppercase tracking-widest">Sumber Dana / Potong Dari</Typography>
                                <View className="flex-row -m-1">
                                    {[
                                        { id: 'KAS_UNIT_MOBIL', label: 'Keuangan', icon: Wallet, color: '#D97706' },
                                        { id: 'KAS_UTAMA', label: 'Cash', icon: Banknote, color: '#059669' },
                                        { id: 'BANK_UTAMA', label: 'BCA', icon: CreditCard, color: '#2563EB' }
                                    ].map((opt) => {
                                        const OptIcon = opt.icon;
                                        const active = expensePaymentMethod === opt.id;
                                        return (
                                            <View key={opt.id} className="w-1/3 p-1">
                                                <Pressable
                                                    onPress={() => setExpensePaymentMethod(opt.id)}
                                                    className={`p-3 rounded-2xl border items-center justify-center ${active
                                                        ? 'bg-amber-600 border-amber-600 shadow-sm'
                                                        : 'bg-surface border-border'
                                                        }`}
                                                >
                                                    <OptIcon size={20} color={active ? 'white' : opt.color} />
                                                    <Typography weight="bold" className={`text-[9px] uppercase tracking-wider mt-1.5 ${active ? 'text-white' : 'text-textGray'}`}>
                                                        {opt.label}
                                                    </Typography>
                                                </Pressable>
                                            </View>
                                        );
                                    })}
                                </View>
                            </View>
                        )}

                        {expenseMode === 'SETORAN' && (
                            <View>
                                <Typography variant="caption" weight="bold" className="text-textGray mb-3 px-1 uppercase tracking-widest">Tujuan Transfer / Mutasi</Typography>
                                <View className="flex-row flex-wrap -m-1">
                                    {[
                                        { id: 'KAS_UTAMA', label: 'Cash Utama' },
                                        { id: 'BANK_UTAMA', label: 'Bank Utama' },
                                        { id: 'KAS_UNIT_JASA_ANGKUT', label: 'Jasa Angkut' },
                                        { id: 'KAS_UNIT_BENGKEL', label: 'Unit Bengkel' }
                                    ].map((opt) => (
                                        <View key={opt.id} className="w-1/2 p-1">
                                            <Pressable
                                                onPress={() => { setExpensePaymentMethod(opt.id); setExpenseNote(prev => (isSetoranAutoNote(prev) ? labelSetoran(opt.id) : prev)); }}
                                                className={`p-4 rounded-2xl border items-center justify-center ${expensePaymentMethod === opt.id
                                                    ? 'bg-blue-600 border-blue-600 shadow-sm'
                                                    : 'bg-surface border-border'
                                                    }`}
                                            >
                                                <Typography weight="bold" className={`text-[10px] uppercase tracking-wider ${expensePaymentMethod === opt.id ? 'text-white' : 'text-textGray'}`}>
                                                    {opt.label}
                                                </Typography>
                                            </Pressable>
                                        </View>
                                    ))}
                                </View>
                                {expensePaymentMethod !== 'KAS_UTAMA' && (
                                    <Typography variant="caption" className="text-amber-600 mt-3 px-1">
                                        Tujuan bukan Cash Utama. Pastikan tujuan ini sudah benar.
                                    </Typography>
                                )}
                            </View>
                        )}


                        <Button
                            title={
                                expenseMode === 'KELUAR' ? 'Catat Pengeluaran' :
                                    expenseMode === 'MASUK' ? 'Catat Penambahan' :
                                        expenseMode === 'PIUTANG' ? 'Catat Kasbon' : 'Catat Setoran'
                            }
                            loading={createExpenseMutation.isPending || createTransactionMutation.isPending || transferMutation.isPending || createPiutangMutation.isPending}
                            onPress={async () => {
                                if (!expenseAmount || !expenseNote) {
                                    setDialogConfig({
                                        visible: true,
                                        title: 'Gagal',
                                        message: 'Mohon isi nominal dan keterangan',
                                        variant: 'error',
                                        type: 'alert'
                                    });
                                    return;
                                }

                                try {
                                    if (expenseMode === 'KELUAR') {
                                        await createExpenseMutation.mutateAsync({
                                            tanggal: getTodayString(),
                                            jumlah: parseNumber(expenseAmount),
                                            deskripsi: expenseNote,
                                            metode_bayar: expensePaymentMethod === 'BANK_UTAMA' ? 'TRANSFER' : 'TUNAI',
                                            bisnis_kategori: 'penjualan_mobil',
                                            kategori: 'BIAYA_OPERASIONAL',
                                            kas_jenis: expensePaymentMethod
                                        });
                                    } else if (expenseMode === 'MASUK') {
                                        await transferMutation.mutateAsync({
                                            dari: 'KAS_UTAMA',
                                            ke: 'KAS_UNIT_MOBIL',
                                            nominal: parseNumber(expenseAmount),
                                            tanggal: getTodayString(),
                                            keterangan: expenseNote
                                        });
                                    } else if (expenseMode === 'PIUTANG') {
                                        // CREATE PIUTANG (Money out from Unit)
                                        await createPiutangMutation.mutateAsync({
                                            tanggal: getTodayString(),
                                            sumber: expensePiutangType === 'KASBON' ? 'KASBON_KARYAWAN' : 'LAINNYA',
                                            unit: 'JUAL_BELI_MOBIL',
                                            nama_debitur: debiturName,
                                            referensi_id: expensePiutangType === 'KASBON' ? selectedKaryawan?.id : undefined,
                                            nominal_piutang: parseNumber(expenseAmount),
                                            metode_pembayaran: expensePaymentMethod === 'BANK_UTAMA' ? 'TRANSFER' : 'TUNAI',
                                            catatan: expenseNote || `Pemberian ${expensePiutangType === 'KASBON' ? 'kasbon' : 'piutang umum'} dari Unit Mobil`,
                                            payments: [{
                                                metode: expensePaymentMethod === 'BANK_UTAMA' ? 'TRANSFER' : 'TUNAI',
                                                nominal: parseNumber(expenseAmount),
                                                kas_jenis: expensePaymentMethod,
                                                catatan: `Disbursement for ${expensePiutangType}`
                                            }]
                                        });
                                    } else {
                                        const keAccount = expensePaymentMethod;
                                        await transferMutation.mutateAsync({
                                            dari: 'KAS_UNIT_MOBIL',
                                            ke: keAccount as any,
                                            nominal: parseNumber(expenseAmount),
                                            tanggal: getTodayString(),
                                            keterangan: expenseNote
                                        });
                                    }


                                    setExpenseAmount('');
                                    setExpenseNote('');
                                    setDebiturName('');
                                    setIsRecordingExpense(false);
                                    handleCloseWallet();

                                    setTimeout(() => {
                                        setDialogConfig({
                                            visible: true,
                                            title: 'Sukses',
                                            message: expenseMode === 'KELUAR'
                                                ? 'Biaya operasional unit mobil berhasil dicatat'
                                                : expenseMode === 'MASUK'
                                                    ? 'Dana berhasil diterima dari akun utama'
                                                    : expenseMode === 'PIUTANG'
                                                        ? 'Pemberian kasbon/piutang unit berhasil dicatat'
                                                        : 'Setoran ke akun utama berhasil dicatat',
                                            variant: 'success',
                                            type: 'alert'
                                        });
                                    }, 400);

                                    refetch();
                                    refetchSummary();
                                } catch (error) {
                                    const msg = getErrorMessage(error, 'Gagal mencatat transaksi');
                                    handleCloseWallet();
                                    setTimeout(() => setDialogConfig({
                                        visible: true,
                                        title: 'Gagal',
                                        message: msg,
                                        variant: 'error',
                                        type: 'alert'
                                    }), 300);
                                }
                            }}
                            className={`h-16 rounded-[28px] mt-2 ${expenseMode === 'KELUAR' ? 'bg-rose-600 shadow-rose-600/30' : expenseMode === 'MASUK' ? 'bg-emerald-600 shadow-emerald-600/30' : expenseMode === 'PIUTANG' ? 'bg-amber-600 shadow-amber-600/30' : 'bg-blue-600 shadow-blue-600/30'} shadow-xl`}
                        />
                    </View>
                </View>
            )}
        </>
    );

    const getErrorMessage = (error: any, defaultMsg: string) => {

        if (typeof error === 'string') return error;
        return error?.response?.data?.detail || error?.message || defaultMsg;
    };

    const unitStats = useMemo(() => {
        const per = inventorySummary?.per_status || {};
        return {
            semua: inventorySummary?.total_mobil || 0,
            tersedia: per.TERSEDIA || per.tersedia || 0,
            booking: per.BOOKING || per.booking || 0,
            terjual: per.TERJUAL || per.terjual || 0,
        };
    }, [inventorySummary]);

    return (
        <BottomSheetModalProvider>
            <View className="flex-1 bg-background">
                <StatusBar barStyle="dark-content" />

                <Header
                    title="Jual Beli Mobil"
                    subtitle="Manajemen Unit"
                    showBackButton={true}
                    onBackButtonPress={handleGoBack}
                    showProfile={true}
                />

                {/* Header Section (Search & Filter Card) */}
                <View className="bg-surface p-3 rounded-[24px] border border-transparent shadow-sm mt-4 mx-6 flex-col">
                    {/* Search Bar */}
                    <View className="flex-row items-center space-x-2 mb-3">
                        <View className="flex-1 relative">
                            <View className="absolute left-4 top-1/2 -translate-y-1/2 z-10">
                                <Search size={18} color={themeColors.textGray} />
                            </View>
                            <TextInput
                                className="w-full h-11 pl-11 pr-10 bg-background border border-transparent rounded-2xl text-textMain font-medium text-xs"
                                placeholder="Cari mobil impian Anda..."
                                value={searchQuery}
                                onChangeText={setSearchQuery}
                                placeholderTextColor={themeColors.textGray}
                                autoCorrect={false}
                                autoCapitalize="none"
                                returnKeyType="search"
                            />
                            {searchQuery.length > 0 && (
                                <Pressable onPress={() => setSearchQuery('')} className="absolute right-4 top-1/2 -translate-y-1/2 z-10">
                                    <X size={16} color={themeColors.textGray} />
                                </Pressable>
                            )}
                        </View>
                        <Pressable className="w-11 h-11 bg-primary items-center justify-center rounded-2xl shadow-sm active:scale-95">
                            <Filter size={18} color="white" />
                        </Pressable>
                        <Pressable 
                            onPress={() => {
                                setShowWalletModal(true);
                                if (Platform.OS !== 'web') {
                                    walletSheetRef.current?.present();
                                }
                            }}
                            className="w-11 h-11 bg-background items-center justify-center rounded-2xl border border-transparent active:scale-95"
                        >
                            <Wallet size={18} color={themeColors.primary} />
                        </Pressable>
                    </View>
                    
                    {/* Filter Chips */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row space-x-2 pb-1">
                        {[
                            { id: 'semua', label: 'Semua' },
                            { id: 'tersedia', label: 'Tersedia' },
                            { id: 'booking', label: 'Terbooking' },
                            { id: 'terjual', label: 'Terjual' },
                        ].map((chip) => {
                            const isActive = activeTab === chip.id;
                            const count = unitStats[chip.id as keyof typeof unitStats];
                            return (
                            <Pressable
                                key={chip.id}
                                onPress={() => setActiveTab(chip.id as 'semua' | 'tersedia' | 'booking' | 'terjual')}
                                className={`px-4 py-2 rounded-xl mr-2 flex-row items-center ${isActive ? 'bg-primary' : 'bg-background border border-transparent'}`}
                            >
                                <Typography weight="bold" className={`text-[10px] uppercase tracking-wider ${isActive ? 'text-white font-bold' : 'text-textGray'}`}>
                                    {chip.label}
                                </Typography>
                                <View className={`ml-1.5 px-1.5 min-w-[18px] rounded-full items-center justify-center ${isActive ? 'bg-white/25' : 'bg-border'}`}>
                                    <Typography className={`text-[9px] font-bold ${isActive ? 'text-white' : 'text-textGray'}`}>
                                        {formatNumber(count)}
                                    </Typography>
                                </View>
                            </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>

                <FlatList
                    style={{ flex: 1, marginTop: 16 }}
                    data={mobils}
                    keyExtractor={mobilKeyExtractor}
                    renderItem={renderMobilItem}
                    showsVerticalScrollIndicator={false}
                    initialNumToRender={6}
                    maxToRenderPerBatch={6}
                    windowSize={7}
                    removeClippedSubviews={Platform.OS === 'android'}
                    refreshControl={
                        <RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={themeColors.primary} />
                    }
                    ListHeaderComponent={
                        <>
                    {/* Date Filter Selection */}
                    {activeTab === 'terjual' && (
                        <Pressable
                            onPress={() => {
                                setTempDateRange(dateRange);
                                setIsDateModalVisible(true);
                                if (Platform.OS !== 'web') {
                                    dateSheetRef.current?.present();
                                }
                            }}
                            className="flex-row items-center justify-between mb-6 bg-surface p-4 rounded-[24px] shadow-sm border border-transparent active:bg-background mx-6"
                        >
                    <View className="flex-row items-center">
                        <Calendar size={18} color={themeColors.primary} />
                        <Typography className="text-text text-xs font-bold ml-3">
                            {useAllTime ? 'Semua data' : `${dateRange.dari} s/d ${dateRange.sampai}`}
                        </Typography>
                    </View>
                        <View className="flex-row items-center gap-2">
                            {useAllTime && (
                                <View className="bg-amber-50 px-2 py-1 rounded-lg border border-amber-100">
                                    <Typography className="text-amber-700 text-[10px] font-bold">ALL TIME</Typography>
                                </View>
                            )}
                            <View className="bg-primary/5 px-2 py-1 rounded-lg">
                                <Typography className="text-primary text-[10px] font-bold">Ubah Periode</Typography>
                            </View>
                        </View>
                    </Pressable>
                )}
                        </>
                    }
                    ListEmptyComponent={
                        isLoading ? (
                            <View className="space-y-4 px-6">
                                <SkeletonCard />
                                <SkeletonCard />
                                <SkeletonCard />
                            </View>
                        ) : (
                            <View className="mx-6">
                                <EmptyState
                                    title="Mobil tidak ditemukan"
                                    description={searchQuery ? `Tidak ada hasil untuk "${searchQuery}"` : "Belum ada unit mobil dalam kategori ini."}
                                    icon={Car}
                                />
                            </View>
                        )
                    }
                    ListFooterComponent={
                        <View style={{ height: 80 + getCustomTabBarBottomPadding(insets.bottom, 16) }} />
                    }
                />

                {/* FAB matching Home */}
                <Pressable
                    onPress={handlePresentModalPress}
                    accessibilityRole="button"
                    accessibilityLabel="Tambah mobil"
                    style={{ bottom: 100, right: 24, elevation: 5, zIndex: 999 }}
                    className="absolute bg-primary w-16 h-16 rounded-full items-center justify-center shadow-xl border-4 border-white/20 active:scale-95 transition-transform"
                >
                    <Plus size={32} color="white" strokeWidth={2.5} />
                </Pressable>

                {/* Hybrid UI Logic modals (Web & Native) */}
                {Platform.OS === 'web' ? (
                    <>
                        <Modal visible={!!webModal} transparent animationType="slide" onRequestClose={() => setWebModal(null)}>
                            <View className="flex-1 justify-end bg-black/40">
                                <Pressable className="absolute inset-0" onPress={() => setWebModal(null)} />
                                <View className={`bg-surface rounded-t-[48px] w-full max-w-[640px] self-center p-0 overflow-hidden shadow-2xl relative ${webModal === 'detail' ? 'rounded-none h-full' : 'h-[90%]'}`}>
                                    {webModal !== 'detail' && (
                                        <View className="w-12 h-1.5 bg-border rounded-full self-center my-4" />
                                    )}
                                    {webModal === 'new' && <MobilForm onSuccess={() => { setWebModal(null); refetch(); }} />}
                                    {webModal === 'edit' && editingUnit && <MobilForm initialData={editingUnit} onSuccess={() => { setWebModal(null); refetch(); }} />}
                                    {webModal === 'sales' && selectedUnitData && <MobilSalesForm unit={selectedUnitData} onSuccess={() => { setWebModal(null); refetch(); }} />}
                                    {webModal === 'cost' && selectedUnitData && <MobilCostForm unit={selectedUnitData} onSuccess={() => { setWebModal(null); refetch(); }} />}
                                    {webModal === 'detail' && selectedDetailUnit && <MobilDetail unit={selectedDetailUnit} onClose={() => setWebModal(null)} onSell={(u) => { setWebModal('sales'); setSelectedUnit(u); }} onEdit={() => { setWebModal('edit'); setEditingUnit(selectedDetailUnit); }} />}
                                </View>
                            </View>
                        </Modal>

                        <Modal visible={showWalletModal} transparent animationType="slide" onRequestClose={handleCloseWallet}>
                            <View className="flex-1 justify-end bg-black/40">
                                <Pressable className="absolute inset-0" onPress={handleCloseWallet} />
                                <View className="bg-surface rounded-t-[48px] w-full max-w-[640px] h-[85%] self-center p-8 overflow-hidden shadow-2xl relative">
                                    <ScrollView showsVerticalScrollIndicator={false}>
                                        {renderWalletContent()}
                                    </ScrollView>
                                </View>
                            </View>
                        </Modal>

                        <Modal visible={showHistoryModal} transparent animationType="fade" onRequestClose={() => setShowHistoryModal(false)}>
                            <View className="flex-1 bg-black/60 justify-center items-center p-6">
                                <View className="bg-surface rounded-[40px] w-full max-w-md h-[80%] overflow-hidden shadow-2xl">
                                    <View className="p-6 border-b border-transparent flex-row justify-between items-center">
                                        <Typography variant="h3" weight="bold">Riwayat Kas & Setoran</Typography>
                                        <Pressable onPress={() => setShowHistoryModal(false)} className="w-8 h-8 bg-background rounded-full items-center justify-center">
                                            <X size={18} color={themeColors.textGray} />
                                        </Pressable>
                                    </View>
                                    <ScrollView style={{ flex: 1 }} className="p-6" showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                        {isHistoryLoading && (
                                            <View className="py-20 items-center">
                                                <ActivityIndicator color={themeColors.primary} />
                                                <Typography className="text-textGray mt-4 italic">Memuat riwayat aktivitas</Typography>
                                            </View>
                                        )}
                                        {!isHistoryLoading && historyData?.data?.map((item: any) => (
                                            <View key={item.id} className="bg-surface/50 p-4 rounded-3xl border border-transparent flex-row items-center mb-4">
                                                <View className={`w-10 h-10 rounded-2xl items-center justify-center mr-4 ${item.tipe === 'MASUK' ? 'bg-emerald-50' : 'bg-rose-50'}`}>
                                                    {item.tipe === 'MASUK' ? <TrendingUp size={20} color="#10B981" /> : <TrendingDown size={20} color="#E11D48" />}
                                                </View>
                                                <View className="flex-1">
                                                    <Typography weight="bold" className="text-textMain text-sm">{item.keterangan || item.sumber}</Typography>
                                                    <Typography variant="caption" className="text-textGray mt-0.5">{format(tanggalLokal(item.tanggal), 'dd MMM yyyy')}</Typography>
                                                </View>
                                                <View className="items-end">
                                                    <Typography weight="bold" className={`text-sm ${item.tipe === 'MASUK' ? 'text-emerald-600' : 'text-rose-600'}`}>
                                                        {item.tipe === 'MASUK' ? '+' : '-'}{formatCurrency(item.nominal)}
                                                    </Typography>
                                                <BatalkanBarisButton item={item} />
                                                </View>
                                            </View>
                                        ))}
                                        {!isHistoryLoading && (!historyData?.data || historyData.data.length === 0) && (
                                            <View className="py-20 items-center">
                                                <CircleDollarSign size={48} color="#CBD5E1" />
                                                <Typography className="text-textGray mt-4 italic">Belum ada riwayat aktivitas</Typography>
                                            </View>
                                        )}
                                    </ScrollView>
                                </View>
                            </View>
                        </Modal>
                    </>
                ) : (
                    <>
                        <BottomSheetModal
                            ref={bottomSheetModalRef}
                            index={0}
                            snapPoints={snapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <View className="flex-1">
                                {mountNewForm ? (
                                    <MobilForm onSuccess={() => { bottomSheetModalRef.current?.dismiss(); refetch(); }} />
                                ) : null}
                            </View>
                        </BottomSheetModal>
                        <BottomSheetModal
                            ref={salesBottomSheetModalRef}
                            index={0}
                            snapPoints={snapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <View className="flex-1">
                                {mountSalesForm && selectedUnitData ? (
                                    <MobilSalesForm unit={selectedUnitData} onSuccess={() => { salesBottomSheetModalRef.current?.dismiss(); refetch(); }} />
                                ) : null}
                            </View>
                        </BottomSheetModal>
                        <BottomSheetModal
                            ref={costBottomSheetModalRef}
                            index={0}
                            snapPoints={snapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <View className="flex-1">
                                {mountCostForm && selectedUnitData ? (
                                    <MobilCostForm unit={selectedUnitData} onSuccess={() => { costBottomSheetModalRef.current?.dismiss(); refetch(); }} />
                                ) : null}
                            </View>
                        </BottomSheetModal>
                        <BottomSheetModal
                            ref={detailBottomSheetModalRef}
                            index={0}
                            snapPoints={detailSnapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <View style={{ flex: 1 }}>
                                {mountDetail && selectedDetailUnit ? (
                                    <MobilDetail
                                        unit={selectedDetailUnit}
                                        onClose={() => detailBottomSheetModalRef.current?.dismiss()}
                                        onSell={(u) => {
                                            detailBottomSheetModalRef.current?.dismiss();
                                            handlePresentSalesModal(u);
                                        }}
                                        onEdit={() => {
                                            detailBottomSheetModalRef.current?.dismiss();
                                            handlePresentEditModal(selectedDetailUnit);
                                        }}
                                    />
                                ) : null}
                            </View>
                        </BottomSheetModal>
                        <BottomSheetModal
                            ref={editBottomSheetModalRef}
                            index={0}
                            snapPoints={snapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <View className="flex-1">
                                {mountEditForm && editingUnit ? (
                                    <MobilForm initialData={editingUnit} onSuccess={() => { editBottomSheetModalRef.current?.dismiss(); refetch(); }} />
                                ) : null}
                            </View>
                        </BottomSheetModal>

                        <BottomSheetModal
                            ref={walletSheetRef}
                            index={0}
                            snapPoints={walletSnapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={renderBackdrop}
                            onDismiss={handleCloseWallet}
                            onChange={handleSheetChanges}
                            keyboardBehavior="interactive"
                            keyboardBlurBehavior="restore"
                        >
                            <BottomSheetView className="flex-1 px-8 py-2">
                                {renderWalletContent()}
                            </BottomSheetView>
                        </BottomSheetModal>

                        <BottomSheetModal
                            ref={dateSheetRef}
                            index={0}
                            snapPoints={dateSnapPoints}
                            enablePanDownToClose
                            topInset={insets.top}
                            backdropComponent={(props) => <View {...props} className="absolute inset-0 bg-black/50" />}
                            onDismiss={() => setIsDateModalVisible(false)}
                            onChange={handleSheetChanges}
                        >
                            <BottomSheetView className="flex-1 px-8 py-2">
                                <Typography variant="h2" weight="bold" className="mb-6">Pilih Periode</Typography>
                                {renderDateContent()}
                            </BottomSheetView>
                        </BottomSheetModal>

                        {/* History Modal for Mobile */}
                        <Modal visible={showHistoryModal} transparent animationType="slide" onRequestClose={() => setShowHistoryModal(false)}>
                            <View className="flex-1 bg-black/60 justify-end">
                                <Pressable className="flex-1" onPress={() => setShowHistoryModal(false)} />
                                <View className="bg-surface rounded-t-[48px] h-[85%] overflow-hidden">
                                    <View className="p-8 border-b border-transparent flex-row justify-between items-center">
                                        <View>
                                            <Typography variant="h2" weight="bold">Riwayat Aktivitas Kas</Typography>
                                            <Typography variant="caption" className="text-textGray">20 transaksi keuangan terbaru</Typography>
                                        </View>
                                        <Pressable onPress={() => setShowHistoryModal(false)} className="w-10 h-10 bg-background rounded-full items-center justify-center">
                                            <X size={20} color={themeColors.textGray} />
                                        </Pressable>
                                    </View>
                                    <ScrollView style={{ flex: 1 }} className="p-8" showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                        {isHistoryLoading && (
                                            <View className="py-20 items-center">
                                                <ActivityIndicator color={themeColors.primary} />
                                                <Typography className="text-textGray mt-4 italic">Memuat riwayat aktivitas</Typography>
                                            </View>
                                        )}
                                        {!isHistoryLoading && historyData?.data?.map((item: any) => (
                                            <View key={item.id} className="bg-surface/50 p-5 rounded-[32px] border border-transparent flex-row items-center mb-4">
                                                <View className={`w-12 h-12 rounded-2xl items-center justify-center mr-4 ${item.tipe === 'MASUK' ? 'bg-emerald-50' : 'bg-rose-50'}`}>
                                                    {item.tipe === 'MASUK' ? <TrendingUp size={24} color="#10B981" /> : <TrendingDown size={24} color="#E11D48" />}
                                                </View>
                                                <View className="flex-1">
                                                    <Typography weight="bold" className="text-textMain text-base">{item.keterangan || item.sumber}</Typography>
                                                    <Typography variant="caption" className="text-textGray mt-0.5">{format(tanggalLokal(item.tanggal), 'dd MMM yyyy')}</Typography>
                                                </View>
                                                <View className="items-end">
                                                    <Typography weight="bold" className={`text-base ${item.tipe === 'MASUK' ? 'text-emerald-600' : 'text-rose-600'}`}>
                                                        {item.tipe === 'MASUK' ? '+' : '-'}{formatCurrency(item.nominal)}
                                                    </Typography>
                                                <BatalkanBarisButton item={item} />
                                                </View>
                                            </View>
                                        ))}
                                        {!isHistoryLoading && (!historyData?.data || historyData.data.length === 0) && (
                                            <View className="py-20 items-center">
                                                <CircleDollarSign size={48} color="#CBD5E1" />
                                                <Typography className="text-textGray mt-4 italic">Belum ada riwayat aktivitas</Typography>
                                            </View>
                                        )}
                                    </ScrollView>
                                </View>
                            </View>
                        </Modal>
                    </>
                )}

                {/* Date Modal for Web */}
                {Platform.OS === 'web' && isDateModalVisible && (
                    <Modal visible={true} transparent animationType="fade">
                        <View className="flex-1 bg-black/50 justify-center items-center p-6">
                            <View className="bg-surface rounded-3xl w-full max-w-md p-8 shadow-2xl relative">
                                <View className="flex-row justify-between items-center mb-6">
                                    <Typography variant="h2" weight="bold">Pilih Periode</Typography>
                                    <Pressable onPress={() => setIsDateModalVisible(false)}>
                                        <X size={24} color={themeColors.textGray} />
                                    </Pressable>
                                </View>
                                {renderDateContent()}
                            </View>
                        </View>
                    </Modal>
                )}
            </View>
            <AlertDialog
                visible={dialogConfig.visible}
                title={dialogConfig.title}
                message={dialogConfig.message}
                variant={dialogConfig.variant}
                type={dialogConfig.type}
                onClose={closeDialog}
                onConfirm={dialogConfig.onConfirm}
                loading={actionLoading}
            />
        </BottomSheetModalProvider>
    );
}
