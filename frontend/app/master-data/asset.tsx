import React, { useState, useCallback, useRef, useMemo } from 'react';
import { useDebounce } from '../../hooks/useDebounce';
import { View, ScrollView, Pressable, RefreshControl, StatusBar, ActivityIndicator, FlatList, TextInput, Platform, Modal } from 'react-native';
import { Card } from '../../components/ui/Card';
import { Typography } from '../../components/ui/Typography';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Header } from '../../components/ui/Header';
import { useUIStore } from '../../store/useUIStore';
import ChevronLeft from 'lucide-react-native/dist/esm/icons/chevron-left.js';
import Search from 'lucide-react-native/dist/esm/icons/search.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import MoreVertical from 'lucide-react-native/dist/esm/icons/ellipsis-vertical.js';
import Box from 'lucide-react-native/dist/esm/icons/box.js';
import MapPin from 'lucide-react-native/dist/esm/icons/map-pin.js';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import DollarSign from 'lucide-react-native/dist/esm/icons/dollar-sign.js';
import Trash2 from 'lucide-react-native/dist/esm/icons/trash-2.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import { useRouter } from 'expo-router';
import { Asset } from '../../services/masterData';
import { useAssetList, useCreateAsset, useUpdateAsset, useDeleteAsset, useJualAsset, useAssetStats, useAssetPenyusutan, useCatatPenyusutan, useBatalPenyusutan } from '../../hooks/useMasterData';
import { useQuery } from '@tanstack/react-query';
import { mobilService } from '../../services/mobil';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { AlertDialog } from '../../components/ui/AlertDialog';
import { getErrorMessage } from '../../utils/error';
import BottomSheetBase, { BottomSheetScrollView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import BottomSheet from '../../components/ui/BottomSheetWithBack';
import { formatCurrency, formatNumber, parseNumber } from '../../utils/format';
import { MasterDataSelector } from '../../components/ui/MasterDataSelector';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import { usePlaceholderColor, useSheetChrome } from '../../utils/themeStyles';
import { DatePicker } from '../../components/ui/DatePicker';

// Sumber dana pembelian aset — sama seperti pembelian spare part, plus setoran pemilik.
type SumberDana = 'UTAMA_TUNAI' | 'UTAMA_TRANSFER' | 'HUTANG' | 'SETORAN_MODAL';
type SumberKas = 'UTAMA_TUNAI' | 'UTAMA_TRANSFER';
const SUMBER_DANA_OPTIONS: { value: SumberDana; label: string }[] = [
    { value: 'UTAMA_TUNAI', label: 'Tunai Utama' },
    { value: 'UTAMA_TRANSFER', label: 'Transfer' },
    { value: 'HUTANG', label: 'Hutang Penuh' },
    { value: 'SETORAN_MODAL', label: 'Setoran Pemilik' },
];
const SUMBER_KAS_OPTIONS: { value: SumberKas; label: string }[] = [
    { value: 'UTAMA_TUNAI', label: 'Tunai Utama' },
    { value: 'UTAMA_TRANSFER', label: 'Transfer Utama' },
];
const kasDetail = (sumber: SumberKas) =>
    sumber === 'UTAMA_TRANSFER'
        ? { metode: 'TRANSFER' as const, kas_jenis: 'BANK_UTAMA' }
        : { metode: 'TUNAI' as const, kas_jenis: 'KAS_UTAMA' };
const SUMBER_DANA_LABEL: Record<string, string> = {
    KAS: 'Dibayar Kas/Bank',
    HUTANG: 'Hutang ke Penjual',
    SETORAN_MODAL: 'Setoran Pemilik (Non-Kas)',
};

const KATEGORI_FILTERS = [
    { key: 'all', label: 'Semua' },
    { key: 'KENDARAAN', label: 'Kendaraan' },
    { key: 'PERALATAN', label: 'Peralatan' },
    { key: 'ELECTRONIC', label: 'Electronic' },
    { key: 'BANGUNAN', label: 'Bangunan' },
    { key: 'TANAH', label: 'Tanah' },
    { key: 'LAINNYA', label: 'Lainnya' },
];

export default function AssetScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const chrome = useSheetChrome({ borderRadius: 32 });
    const placeholder = usePlaceholderColor();
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const [searchQuery, setSearchQuery] = useState('');
    // Debounce: tanpa ini tiap ketikan = query baru + render ulang layar penuh (lag di Android).
    const debouncedSearch = useDebounce(searchQuery, 350);
    const [selectedFilter, setSelectedFilter] = useState<string>('all');
    const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
    const jualMutation = useJualAsset();
    const penyusutanQuery = useAssetPenyusutan(selectedAsset?.id);
    const catatPenyusutanMutation = useCatatPenyusutan();
    const batalPenyusutanMutation = useBatalPenyusutan();
    const [penyusutanPeriode, setPenyusutanPeriode] = useState('');
    const [penyusutanNominal, setPenyusutanNominal] = useState('');
    const [batalEntryId, setBatalEntryId] = useState<number | null>(null);
    const [batalAlasan, setBatalAlasan] = useState('');
    const [jualOpen, setJualOpen] = useState(false);
    const [jualTanggal, setJualTanggal] = useState(() => new Date().toISOString().slice(0, 10));
    const [jualHarga, setJualHarga] = useState('');
    const [jualMetode, setJualMetode] = useState<'TUNAI' | 'TRANSFER'>('TUNAI');
    const [viewMode, setViewMode] = useState<'detail' | 'form'>('detail');
    const [refreshing, setRefreshing] = useState(false);

    // API Hooks
    const params = useMemo(() => ({
        page: 1,
        size: 500, // Large enough to show all assets for now
        kategori: selectedFilter === 'all' ? undefined : selectedFilter,
        search: debouncedSearch.trim() || undefined,
    }), [selectedFilter, debouncedSearch]);

    const { data: listData, isLoading, refetch } = useAssetList(params);

    const { data: statsData, refetch: refetchStats } = useAssetStats();

    const createMutation = useCreateAsset();
    const updateMutation = useUpdateAsset();
    const deleteMutation = useDeleteAsset();

    const assetList = listData?.data || [];
    const totalAssets = listData?.total || 0;
    const totalValue = listData?.total_value || 0;

    const categoryCounts = useMemo(() => {
        const map: Record<string, number> = { all: totalAssets };
        if (statsData?.by_kategori) {
            Object.entries(statsData.by_kategori).forEach(([cat, data]: [string, any]) => {
                map[cat] = data?.count ?? 0;
            });
        } else if (assetList.length > 0) {
            assetList.forEach((a: Asset) => {
                if (a.kategori) {
                    map[a.kategori] = (map[a.kategori] || 0) + 1;
                }
            });
        }
        return map;
    }, [statsData, assetList, totalAssets]);

    // Form state
    const [formData, setFormData] = useState({
        nama: '',
        kategori: 'PERALATAN',
        tanggal_beli: '',
        harga_beli: '',
        nilai_residu: '0',
        umur_ekonomis: '4',
        status: 'AKTIF',
        lokasi: '',
        catatan: '',
    });

    // Pembelian (hanya saat tambah aset)
    const [sumberDana, setSumberDana] = useState<SumberDana | null>(null);
    const [jumlahBayar, setJumlahBayar] = useState('');
    const [isSplit, setIsSplit] = useState(false);
    const [splitRows, setSplitRows] = useState<{ id: number; sumber: SumberKas; nominal: string }[]>([]);
    const [supplier, setSupplier] = useState<any>(null);
    const [namaPenjual, setNamaPenjual] = useState('');
    // Asal aset: input manual, atau unit JB Mobil yang dipindah dari stok.
    const [sumberAset, setSumberAset] = useState<'MANUAL' | 'MOBIL'>('MANUAL');
    const [mobilId, setMobilId] = useState<number | null>(null);
    // Unit JB Mobil milik TPM yang masih di stok (bukan investor, belum terjual/dipindah).
    const { data: mobilResp } = useQuery({
        queryKey: ['mobil_stok_aset'],
        queryFn: () => mobilService.getAvailableCars(),
        enabled: sumberAset === 'MOBIL',
    });
    const mobilList: any[] = (Array.isArray(mobilResp) ? mobilResp : (mobilResp?.data ?? []))
        .filter((m: any) => m.tipe_kepemilikan !== 'INVESTOR' && !m.tanggal_terjual && !m.tanggal_aset);

    const harga = parseInt(formData.harga_beli || '0', 10) || 0;
    const isKas = sumberDana === 'UTAMA_TUNAI' || sumberDana === 'UTAMA_TRANSFER';
    const totalBayar = isKas
        ? (isSplit ? splitRows.reduce((acc, r) => acc + parseNumber(r.nominal), 0) : parseNumber(jumlahBayar))
        : 0;
    const sisaHutang = sumberDana === 'HUTANG' ? harga : isKas ? Math.max(0, harga - totalBayar) : 0;

    const resetPembelian = () => {
        setSumberDana(null);
        setJumlahBayar('');
        setIsSplit(false);
        setSplitRows([
            { id: 1, sumber: 'UTAMA_TUNAI', nominal: '' },
            { id: 2, sumber: 'UTAMA_TRANSFER', nominal: '' },
        ]);
        setSupplier(null);
        setNamaPenjual('');
        setSumberAset('MANUAL');
        setMobilId(null);
    };

    const [dialogConfig, setDialogConfig] = useState<{
        visible: boolean;
        title: string;
        message: string;
        variant: 'success' | 'error' | 'warning' | 'info';
        type?: 'alert' | 'confirm';
        onConfirm?: () => void;
    }>({
        visible: false,
        title: '',
        message: '',
        variant: 'info',
        type: 'alert'
    });

    const bottomSheetRef = useRef<any>(null);
    const snapPoints = useMemo(() => ['85%', '90%'], []);

    const handleGoBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/master-data');
        }
    };

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await Promise.all([refetch(), refetchStats()]);
        setRefreshing(false);
    }, [refetch, refetchStats]);

    const [sheetVisible, setSheetVisible] = useState(false);

    const handleOpenSheet = useCallback(() => {
        setSheetVisible(true);
        if (Platform.OS !== 'web') {
            bottomSheetRef.current?.expand();
        }
    }, []);

    const handleCloseSheet = useCallback(() => {
        setSheetVisible(false);
        if (Platform.OS !== 'web') {
            bottomSheetRef.current?.close();
        }
    }, []);

    const openDetail = (asset: Asset) => {
        setSelectedAsset(asset);
        setViewMode('detail');
        handleOpenSheet();
    };

    const openAddForm = () => {
        setSelectedAsset(null);
        const now = new Date();
        const hariIni = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        setFormData({
            nama: '',
            kategori: 'PERALATAN',
            tanggal_beli: hariIni,
            harga_beli: '',
            nilai_residu: '0',
            umur_ekonomis: '4',
            status: 'AKTIF',
            lokasi: '',
            catatan: '',
        });
        resetPembelian();
        setViewMode('form');
        handleOpenSheet();
    };

    const openEditForm = (asset: Asset) => {
        setSelectedAsset(asset);
        setFormData({
            nama: asset.nama,
            kategori: asset.kategori,
            tanggal_beli: asset.tanggal_beli,
            harga_beli: asset.harga_beli.toString(),
            nilai_residu: asset.nilai_residu.toString(),
            umur_ekonomis: asset.umur_ekonomis.toString(),
            status: asset.status,
            lokasi: asset.lokasi || '',
            catatan: asset.catatan || '',
        });
        setViewMode('form');
        handleOpenSheet();
    };

    const handleCurrencyChange = (text: string, field: 'harga_beli' | 'nilai_residu') => {
        // Remove non-numeric characters except for the first period if decimal is needed, 
        // but project seems to use whole numbers for prices.
        const numericValue = text.replace(/[^0-9]/g, '');
        setFormData({ ...formData, [field]: numericValue });
    };

    const getFormattedValue = (value: string) => {
        if (!value) return '';
        const number = parseInt(value, 10);
        if (isNaN(number)) return '';
        return number.toLocaleString('id-ID');
    };

    const handleSubmit = async () => {
        // Unit JB Mobil: harga beli mengikuti nilai stok unit (dihitung server), jadi tidak perlu diisi.
        const unitMobilPilih = !selectedAsset && sumberAset === 'MOBIL'
            ? mobilList.find((m: any) => m.id === mobilId)
            : null;
        const hargaBeli = unitMobilPilih ? Number(unitMobilPilih.harga_beli || 0) : parseFloat(formData.harga_beli || '0');
        if (!formData.nama || !formData.tanggal_beli || (!hargaBeli && !unitMobilPilih)) {
            setDialogConfig({ visible: true, title: 'Validasi', message: 'Nama, Harga Beli, dan Tanggal Beli wajib diisi', variant: 'warning' });
            return;
        }

        const data = {
            ...formData,
            harga_beli: hargaBeli,
            nilai_residu: parseFloat(formData.nilai_residu),
            umur_ekonomis: parseInt(formData.umur_ekonomis),
        };

        const warn = (message: string) => setDialogConfig({ visible: true, title: 'Validasi', message, variant: 'warning' });
        let pembelian: Record<string, any> = {};
        if (!selectedAsset && sumberAset === 'MOBIL') {
            if (!mobilId) return warn('Pilih unit mobil');
            pembelian = { sumber_aset: 'MOBIL', referensi_id: mobilId };
        } else if (!selectedAsset) {
            if (!sumberDana) return warn('Pilih sumber dana pembelian aset');
            if (isKas) {
                const payments = (isSplit
                    ? splitRows.map(r => ({ ...kasDetail(r.sumber), jumlah: parseNumber(r.nominal) }))
                    : [{ ...kasDetail(sumberDana as SumberKas), jumlah: parseNumber(jumlahBayar) }]
                ).filter(p => p.jumlah > 0);
                if (payments.length === 0) return warn('Isi jumlah pembayaran');
                if (totalBayar > harga) return warn('Total pembayaran melebihi harga aset');
                pembelian = { sumber_dana: 'KAS', payments };
            } else {
                pembelian = { sumber_dana: sumberDana };
            }
            if (sisaHutang > 0 && !supplier && !namaPenjual.trim()) {
                return warn('Pilih supplier atau isi nama penjual untuk sisa yang dicatat sebagai hutang');
            }
            if (sisaHutang > 0) {
                pembelian = { ...pembelian, supplier_id: supplier?.id, nama_penjual: namaPenjual.trim() || undefined };
            }
        }

        try {
            if (selectedAsset) {
                await updateMutation.mutateAsync({ id: selectedAsset.id, data });
                setDialogConfig({ visible: true, title: 'Sukses', message: 'Aset berhasil diupdate', variant: 'success' });
            } else {
                await createMutation.mutateAsync({ ...data, ...pembelian });
                setDialogConfig({
                    visible: true,
                    title: 'Sukses',
                    message: sisaHutang > 0
                        ? `Aset dibeli. Sisa ${formatCurrency(sisaHutang)} dicatat sebagai hutang.`
                        : 'Aset baru berhasil ditambahkan',
                    variant: 'success',
                });
            }
            handleCloseSheet();
            onRefresh();
        } catch (error) {
            console.error('Failed to save asset:', error);
            setDialogConfig({ visible: true, title: 'Error', message: getErrorMessage(error, 'Gagal menyimpan aset'), variant: 'error' });
        }
    };

    const handleCatatPenyusutan = async () => {
        if (!selectedAsset) return;
        const warn = (message: string) => setDialogConfig({ visible: true, title: 'Validasi', message, variant: 'warning' });
        const now = new Date();
        const periode = penyusutanPeriode || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        if (!/^\d{4}-\d{2}$/.test(periode)) return warn('Bulan harus berformat YYYY-MM');
        // Usulan dibulatkan ke rupiah utuh; parseNumber tidak menerima angka desimal.
        const nominal = penyusutanNominal ? parseNumber(penyusutanNominal) : Math.round(Number(selectedAsset.penyusutan_per_bulan ?? 0));
        if (nominal <= 0) return warn('Nominal penyusutan harus lebih dari 0');
        try {
            await catatPenyusutanMutation.mutateAsync({
                id: selectedAsset.id,
                payload: { periode: `${periode}-01`, nominal },
            });
            setPenyusutanPeriode('');
            setPenyusutanNominal('');
            setDialogConfig({ visible: true, title: 'Tersimpan', message: `Penyusutan ${periode} sebesar ${formatCurrency(nominal)} dicatat.`, variant: 'success' });
        } catch (error) {
            setDialogConfig({ visible: true, title: 'Gagal', message: getErrorMessage(error), variant: 'error' });
        }
    };

    const handleBatalPenyusutan = async (entryId: number) => {
        if (!selectedAsset) return;
        try {
            await batalPenyusutanMutation.mutateAsync({ id: selectedAsset.id, entryId, alasan: batalAlasan });
            setBatalEntryId(null);
            setBatalAlasan('');
        } catch (error) {
            setDialogConfig({ visible: true, title: 'Gagal', message: getErrorMessage(error), variant: 'error' });
        }
    };

    const handleJual = async () => {
        if (!selectedAsset) return;
        const harga = parseNumber(jualHarga);
        const warn = (message: string) => setDialogConfig({ visible: true, title: 'Validasi', message, variant: 'warning' });
        if (!jualTanggal) return warn('Isi tanggal penjualan');
        if (jualTanggal < selectedAsset.tanggal_beli) return warn('Tanggal jual tidak boleh sebelum tanggal beli');
        if (harga < 0) return warn('Harga jual tidak valid');
        try {
            const hasil = await jualMutation.mutateAsync({
                id: selectedAsset.id,
                payload: {
                    tanggal_jual: jualTanggal,
                    harga_jual: harga,
                    metode: jualMetode,
                    kas_jenis: jualMetode === 'TRANSFER' ? 'BANK_UTAMA' : 'KAS_UTAMA',
                },
            });
            setSelectedAsset({ ...selectedAsset, status: 'DIJUAL', tanggal_jual: hasil.tanggal_jual, harga_jual: hasil.harga_jual });
            setJualOpen(false);
            setJualHarga('');
            const laba = hasil.laba_rugi_pelepasan;
            setDialogConfig({
                visible: true,
                title: 'Aset Dilepas',
                message: `Harga jual ${formatCurrency(hasil.harga_jual)}, nilai buku ${formatCurrency(hasil.nilai_buku)}. ${laba >= 0 ? 'Laba' : 'Rugi'} pelepasan ${formatCurrency(Math.abs(laba))} dicatat di periode penjualan.`,
                variant: 'success',
            });
        } catch (error) {
            setDialogConfig({ visible: true, title: 'Gagal', message: getErrorMessage(error), variant: 'error' });
        }
    };

    const handleDelete = async () => {
        if (!selectedAsset) return;

        setDialogConfig({
            visible: true,
            title: 'Hapus Aset',
            message: selectedAsset.sumber_dana === 'KAS' || selectedAsset.sumber_dana === 'HUTANG'
                ? `Yakin ingin menghapus ${selectedAsset.nama}? Pembayaran kas akan dibalik (VOID) dan hutang yang belum dibayar ikut dihapus.`
                : `Yakin ingin menghapus ${selectedAsset.nama}?`,
            variant: 'error',
            type: 'confirm',
            onConfirm: async () => {
                try {
                    await deleteMutation.mutateAsync(selectedAsset.id);
                    setDialogConfig({ visible: true, title: 'Sukses', message: 'Aset berhasil dihapus', variant: 'success' });
                    handleCloseSheet();
                    onRefresh();
                } catch (error) {
                    console.error('Failed to delete:', error);
                    setDialogConfig({ visible: true, title: 'Error', message: getErrorMessage(error, 'Gagal menghapus aset'), variant: 'error' });
                }
            }
        });
    };

    const renderAssetItem = ({ item }: { item: Asset }) => (
        <Pressable onPress={() => openDetail(item)}>
            <View className="bg-surface p-5 rounded-[32px] mb-4 border border-transparent shadow-sm flex-row items-center">
                <View className="w-16 h-16 rounded-[20px] bg-rose-50 border border-rose-100/50 items-center justify-center mr-4">
                    <Box size={32} color="#E11D48" />
                </View>
                <View className="flex-1">
                    <View className="flex-row items-center justify-between mb-1">
                        <Typography variant="body1" weight="bold" className="text-textMain text-lg" numberOfLines={1}>{item.nama}</Typography>
                        <View className="bg-rose-50 px-2 py-1 rounded-lg">
                            <Typography className="text-rose-600 text-[10px] font-bold uppercase">{item.kode}</Typography>
                        </View>
                    </View>

                    <Typography className="text-textGray text-xs mb-2">{item.kategori} • {item.lokasi || 'Tanpa Lokasi'}</Typography>

                    <Typography weight="bold" className="text-primary text-sm">{formatCurrency(item.harga_beli)}</Typography>
                    {item.penyusutan_per_bulan ? (
                        <Typography className="text-textGray text-[11px] mt-1">
                            Nilai buku {formatCurrency(item.nilai_buku ?? item.harga_beli)} • Penyusutan {formatCurrency(item.penyusutan_per_bulan)}/bulan
                        </Typography>
                    ) : null}
                </View>
                <View className="ml-2 w-8 h-8 rounded-full bg-background items-center justify-center">
                    <MoreVertical size={16} color={themeColors.textGray} />
                </View>
            </View>
        </Pressable>
    );

    const renderPembelian = () => (
        <View>
            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Asal Aset *</Typography>
            <View className="flex-row mb-4">
                {(['MANUAL', 'MOBIL'] as const).map(opt => (
                    <Pressable
                        key={opt}
                        onPress={() => { setSumberAset(opt); setMobilId(null); }}
                        className={`flex-1 mr-2 py-3 rounded-2xl border items-center ${sumberAset === opt ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                    >
                        <Typography weight="bold" className={sumberAset === opt ? 'text-white' : 'text-textGray'}>
                            {opt === 'MANUAL' ? 'Input Manual' : 'Dari Unit Mobil'}
                        </Typography>
                    </Pressable>
                ))}
            </View>
            {sumberAset === 'MOBIL' ? (
                <View>
                    <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Unit Mobil di Stok *</Typography>
                    {mobilList.length === 0 ? (
                        <Typography className="text-textGray text-xs mb-3">Tidak ada unit TPM di stok.</Typography>
                    ) : mobilList.map((m: any) => (
                        <Pressable
                            key={m.id}
                            onPress={() => setMobilId(m.id)}
                            className={`mb-2 p-3 rounded-2xl border ${mobilId === m.id ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                        >
                            <Typography weight="bold" className={mobilId === m.id ? 'text-white' : 'text-textMain'}>{m.merek} {m.model} • {m.nomor_plat}</Typography>
                        </Pressable>
                    ))}
                    <View className="bg-amber-50 border border-amber-100 p-4 rounded-2xl mb-3">
                        <Typography className="text-amber-700 text-xs">
                            Nilai aset mengikuti nilai stok unit (harga beli + persiapan + perbaikan) pada tanggal beli. Unit keluar dari stok tanpa dicatat sebagai penjualan.
                        </Typography>
                    </View>
                </View>
            ) : null}
            {sumberAset === 'MANUAL' ? (<>
            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Sumber Dana *</Typography>
            <View className="flex-row flex-wrap">
                {SUMBER_DANA_OPTIONS.map(opt => (
                    <Pressable
                        key={opt.value}
                        onPress={() => {
                            setSumberDana(opt.value);
                            if (opt.value === 'UTAMA_TUNAI' || opt.value === 'UTAMA_TRANSFER') {
                                setJumlahBayar(harga ? formatNumber(harga) : '');
                            }
                        }}
                        className={`min-w-[45%] flex-1 mr-2 mb-2 py-3 rounded-2xl border items-center ${sumberDana === opt.value ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                    >
                        <Typography weight="bold" className={sumberDana === opt.value ? 'text-white' : 'text-textGray'}>{opt.label}</Typography>
                    </Pressable>
                ))}
            </View>

            {isKas && !isSplit && (
                <View className="bg-primary/5 border border-primary/10 p-4 rounded-2xl mb-3">
                    <View className="flex-row justify-between items-center mb-2">
                        <Typography variant="caption" weight="bold" className="text-primary uppercase">Jumlah Bayar (Rp)</Typography>
                        <Pressable onPress={() => setJumlahBayar(formatNumber(harga))}>
                            <Typography className="text-primary text-[10px] font-bold">BAYAR PAS</Typography>
                        </Pressable>
                    </View>
                    <TextInput
                        value={jumlahBayar}
                        onChangeText={(v) => setJumlahBayar(formatNumber(parseNumber(v)))}
                        placeholder="0"
                        placeholderTextColor={placeholder}
                        keyboardType="number-pad"
                        inputMode="numeric"
                        className="bg-surface rounded-2xl px-4 h-12 text-base text-textMain border border-primary/20"
                    />
                </View>
            )}

            {isKas && (
                <Pressable
                    onPress={() => setIsSplit(!isSplit)}
                    className={`self-end px-3 py-1.5 rounded-full mb-3 ${isSplit ? 'bg-amber-100 border border-amber-200' : 'bg-background border border-transparent'}`}
                >
                    <Typography className={`text-[10px] font-bold ${isSplit ? 'text-amber-700' : 'text-textGray'}`}>
                        {isSplit ? 'SPLIT AKTIF' : 'SPLIT PAYMENT?'}
                    </Typography>
                </Pressable>
            )}

            {isKas && isSplit && (
                <View className="mb-3">
                    {splitRows.map(row => (
                        <View key={row.id} className="bg-surface/50 p-3 rounded-2xl border border-transparent mb-2">
                            <View className="flex-row bg-surface rounded-xl overflow-hidden mb-2">
                                {SUMBER_KAS_OPTIONS.map(opt => (
                                    <Pressable
                                        key={opt.value}
                                        onPress={() => setSplitRows(rows => rows.map(r => r.id === row.id ? { ...r, sumber: opt.value } : r))}
                                        className={`flex-1 py-2 items-center ${row.sumber === opt.value ? 'bg-primary' : 'bg-transparent'}`}
                                    >
                                        <Typography weight="bold" className={`text-[10px] ${row.sumber === opt.value ? 'text-white' : 'text-textGray'}`}>{opt.label}</Typography>
                                    </Pressable>
                                ))}
                            </View>
                            <View className="flex-row items-center">
                                <TextInput
                                    value={row.nominal}
                                    onChangeText={(v) => setSplitRows(rows => rows.map(r => r.id === row.id ? { ...r, nominal: formatNumber(parseNumber(v)) } : r))}
                                    placeholder="0"
                                    placeholderTextColor={placeholder}
                                    keyboardType="number-pad"
                                    inputMode="numeric"
                                    className="flex-1 bg-surface rounded-xl px-3 h-10 text-sm text-textMain border border-transparent"
                                />
                                {splitRows.length > 1 && (
                                    <Pressable
                                        onPress={() => setSplitRows(rows => rows.filter(r => r.id !== row.id))}
                                        className="h-10 w-10 ml-2 items-center justify-center bg-rose-50 rounded-xl"
                                    >
                                        <Trash2 size={16} color="#F43F5E" />
                                    </Pressable>
                                )}
                            </View>
                        </View>
                    ))}
                    <Pressable
                        onPress={() => setSplitRows(rows => [...rows, { id: Date.now(), sumber: 'UTAMA_TUNAI', nominal: '' }])}
                        className="flex-row items-center justify-center py-2.5 bg-surface border border-dashed border-primary/30 rounded-xl"
                    >
                        <Plus size={14} color={themeColors.primary} />
                        <Typography weight="bold" className="text-primary text-[10px] ml-1.5 uppercase">Tambah Metode</Typography>
                    </Pressable>
                </View>
            )}

            {sisaHutang > 0 && (
                <View className="bg-amber-50 border border-amber-100 p-4 rounded-2xl mb-3">
                    <Typography variant="caption" weight="bold" className="text-amber-800 uppercase text-[10px] mb-1">
                        {sumberDana === 'HUTANG' ? 'Hutang Penuh' : 'Sisa Jadi Hutang'}: {formatCurrency(sisaHutang)}
                    </Typography>
                    <Typography className="text-amber-700 text-xs mb-3">Pilih supplier atau isi nama penjual (kreditur).</Typography>
                    <MasterDataSelector
                        type="supplier"
                        value={supplier}
                        onSelect={setSupplier}
                        placeholder="Pilih Supplier..."
                    />
                    {!supplier && (
                        <TextInput
                            className="bg-surface border border-transparent rounded-2xl px-4 py-3 text-textMain font-medium mt-2"
                            placeholder="Atau nama penjual (bukan supplier)"
                            placeholderTextColor={placeholder}
                            value={namaPenjual}
                            onChangeText={setNamaPenjual}
                        />
                    )}
                </View>
            )}

            {sumberDana === 'SETORAN_MODAL' && (
                <View className="bg-emerald-50 border border-emerald-100 p-4 rounded-2xl mb-3">
                    <Typography className="text-emerald-700 text-xs">
                        Aset disetor pemilik — tidak mengurangi kas. Tampil sebagai Setoran Modal Non-Kas di Laporan Perubahan Modal.
                    </Typography>
                </View>
            )}

            {(isKas || sumberDana === 'HUTANG') && (
                <View className="flex-row justify-between items-center p-4 bg-primary/5 rounded-2xl border border-primary/10 mb-2">
                    <View>
                        <Typography variant="caption" weight="bold" className="text-primary text-[10px]">TOTAL DIBAYAR</Typography>
                        <Typography weight="bold" className="text-primary text-lg">{formatCurrency(totalBayar)}</Typography>
                    </View>
                    <View className="items-end">
                        {totalBayar > harga ? (
                            <Typography weight="bold" className="text-rose-600">Melebihi harga</Typography>
                        ) : sisaHutang > 0 ? (
                            <>
                                <Typography variant="caption" weight="bold" className="text-amber-600 text-[10px]">SISA HUTANG</Typography>
                                <Typography weight="bold" className="text-amber-600 text-lg">{formatCurrency(sisaHutang)}</Typography>
                            </>
                        ) : (
                            <>
                                <Typography variant="caption" weight="bold" className="text-emerald-600 text-[10px]">STATUS</Typography>
                                <Typography weight="bold" className="text-emerald-600 text-lg">LUNAS</Typography>
                            </>
                        )}
                    </View>
                </View>
            )}
            </>) : null}
        </View>
    );

    const renderSheetContent = () => {
        if (viewMode === 'detail' && selectedAsset) {
            return (
                <View className="p-6">
                    <View className="flex-row justify-between items-center mb-6">
                        <Typography variant="h2" weight="bold">Detail Aset</Typography>
                        <Pressable onPress={handleCloseSheet} className="w-10 h-10 bg-background rounded-full items-center justify-center">
                            <X size={20} color={themeColors.textGray} />
                        </Pressable>
                    </View>

                    <View className="items-center mb-8">
                        <View className="w-24 h-24 rounded-[32px] bg-rose-50 items-center justify-center mb-4">
                            <Box size={48} color="#E11D48" />
                        </View>
                        <Typography variant="h2" weight="bold" className="text-center mb-1">{selectedAsset.nama}</Typography>
                        <Typography className="text-textGray font-bold mb-2">{selectedAsset.kode}</Typography>
                        <Badge label={selectedAsset.status} variant={selectedAsset.status === 'AKTIF' ? 'success' : 'warning'} />
                    </View>

                    <Card className="p-5 mb-6 border border-transparent rounded-[24px]">
                        <Typography variant="h3" weight="bold" className="mb-4 text-base">Informasi Aset</Typography>

                        <View className="flex-row items-center mb-4 bg-background p-3 rounded-2xl">
                            <View className="w-10 h-10 bg-surface rounded-xl items-center justify-center shadow-sm mr-3">
                                <DollarSign size={20} color="#E11D48" />
                            </View>
                            <View>
                                <Typography className="text-xs text-textGray font-bold uppercase">Harga Perolehan</Typography>
                                <Typography weight="bold" className="text-lg text-primary">{formatCurrency(selectedAsset.harga_beli)}</Typography>
                            </View>
                        </View>

                        <View className="flex-row space-x-3 mb-4">
                            <View className="flex-1 flex-row items-center bg-background p-3 rounded-2xl">
                                <View className="w-10 h-10 bg-surface rounded-xl items-center justify-center shadow-sm mr-3">
                                    <Calendar size={20} color={themeColors.textGray} />
                                </View>
                                <View>
                                    <Typography className="text-xs text-textGray font-bold uppercase">Tanggal Beli</Typography>
                                    <Typography weight="semibold">{selectedAsset.tanggal_beli}</Typography>
                                </View>
                            </View>
                            <View className="flex-1 flex-row items-center bg-background p-3 rounded-2xl">
                                <View className="w-10 h-10 bg-surface rounded-xl items-center justify-center shadow-sm mr-3">
                                    <Clock size={20} color={themeColors.textGray} />
                                </View>
                                <View>
                                    <Typography className="text-xs text-textGray font-bold uppercase">Umur</Typography>
                                    <Typography weight="semibold">{selectedAsset.umur_ekonomis} Tahun</Typography>
                                </View>
                            </View>
                        </View>

                        <View className="flex-row items-center bg-background p-3 rounded-2xl">
                            <View className="w-10 h-10 bg-surface rounded-xl items-center justify-center shadow-sm mr-3">
                                <MapPin size={20} color={themeColors.textGray} />
                            </View>
                            <View className="flex-1">
                                <Typography className="text-xs text-textGray font-bold uppercase">Lokasi / Kategori</Typography>
                                <Typography weight="semibold">{selectedAsset.lokasi || '-'} • {selectedAsset.kategori}</Typography>
                            </View>
                        </View>

                        <View className="flex-row items-center bg-background p-3 rounded-2xl mt-4">
                            <View className="w-10 h-10 bg-surface rounded-xl items-center justify-center shadow-sm mr-3">
                                <Wallet size={20} color={themeColors.textGray} />
                            </View>
                            <View className="flex-1">
                                <Typography className="text-xs text-textGray font-bold uppercase">Sumber Dana</Typography>
                                <Typography weight="semibold">
                                    {selectedAsset.sumber_dana ? SUMBER_DANA_LABEL[selectedAsset.sumber_dana] : 'Saldo awal / tanpa pembayaran'}
                                </Typography>
                            </View>
                        </View>
                    </Card>

                    {selectedAsset.catatan && (
                        <Card className="p-5 mb-6 border border-transparent rounded-[24px]">
                            <Typography variant="h3" weight="bold" className="mb-2 text-base">Catatan</Typography>
                            <Typography className="text-textGray leading-relaxed">{selectedAsset.catatan}</Typography>
                        </Card>
                    )}

                    <Card className="p-5 mb-6 border border-transparent rounded-[24px]">
                        <Typography weight="bold" className="text-base">Penyusutan Bulanan</Typography>
                        <Typography className="text-textGray text-xs mt-1 mb-3">
                            Usulan {formatCurrency(selectedAsset.penyusutan_per_bulan ?? 0)}/bulan (garis lurus). Dicatat manual per bulan; tidak dipotong otomatis.
                        </Typography>
                        {selectedAsset.status === 'AKTIF' ? (
                            <View>
                                <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Bulan (YYYY-MM)</Typography>
                                <TextInput
                                    value={penyusutanPeriode}
                                    onChangeText={setPenyusutanPeriode}
                                    placeholder="contoh 2026-11"
                                    placeholderTextColor={placeholder}
                                    className="bg-surface rounded-2xl px-4 h-12 text-base text-textMain border border-primary/20 mb-3"
                                />
                                <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Nominal (Rp)</Typography>
                                <TextInput
                                    value={penyusutanNominal}
                                    onChangeText={(v) => setPenyusutanNominal(formatNumber(parseNumber(v)))}
                                    placeholder={formatNumber(selectedAsset.penyusutan_per_bulan ?? 0)}
                                    placeholderTextColor={placeholder}
                                    keyboardType="number-pad"
                                    inputMode="numeric"
                                    className="bg-surface rounded-2xl px-4 h-12 text-base text-textMain border border-primary/20 mb-3"
                                />
                                <Button
                                    title="Catat Penyusutan"
                                    onPress={handleCatatPenyusutan}
                                    loading={catatPenyusutanMutation.isPending}
                                    disabled={catatPenyusutanMutation.isPending}
                                    className="mb-4"
                                />
                            </View>
                        ) : null}
                        {(penyusutanQuery.data ?? []).length === 0 ? (
                            <Typography className="text-textGray text-xs">Belum ada penyusutan yang dicatat.</Typography>
                        ) : (penyusutanQuery.data ?? []).map((entry) => (
                            <View key={entry.id} className="mb-3 p-3 rounded-2xl bg-surface">
                                <View className="flex-row justify-between items-center">
                                    <Typography weight="bold" className={entry.dibatalkan_at ? 'text-textGray line-through' : 'text-textMain'}>
                                        {entry.periode.slice(0, 7)} • {formatCurrency(entry.nominal)}
                                    </Typography>
                                    {!entry.dibatalkan_at && selectedAsset.status === 'AKTIF' ? (
                                        <Pressable onPress={() => { setBatalEntryId(entry.id); setBatalAlasan(''); }}>
                                            <Typography className="text-rose-600 text-xs font-bold">Batalkan</Typography>
                                        </Pressable>
                                    ) : null}
                                </View>
                                {entry.dibatalkan_at ? (
                                    <Typography className="text-textGray text-[11px] mt-1">Dibatalkan: {entry.alasan_batal}</Typography>
                                ) : null}
                                {batalEntryId === entry.id ? (
                                    <View className="mt-2">
                                        <TextInput
                                            value={batalAlasan}
                                            onChangeText={setBatalAlasan}
                                            placeholder="Alasan pembatalan (min. 5 karakter)"
                                            placeholderTextColor={placeholder}
                                            className="bg-background rounded-2xl px-4 h-10 text-sm text-textMain border border-primary/20 mb-2"
                                        />
                                        <Button title="Konfirmasi Batal" onPress={() => handleBatalPenyusutan(entry.id)} variant="danger" loading={batalPenyusutanMutation.isPending} />
                                    </View>
                                ) : null}
                            </View>
                        ))}
                    </Card>

                    {selectedAsset.status === 'DIJUAL' ? (
                        <Card className="p-5 mb-6 border border-transparent rounded-[24px]">
                            <Typography weight="bold" className="text-base">Sudah dilepas</Typography>
                            <Typography className="text-textGray text-xs mt-1">
                                Tanggal {selectedAsset.tanggal_jual} • Harga jual {formatCurrency(selectedAsset.harga_jual ?? 0)}
                            </Typography>
                        </Card>
                    ) : jualOpen ? (
                        <Card className="p-5 mb-6 border border-transparent rounded-[24px]">
                            <Typography weight="bold" className="mb-3 text-base">Jual / Lepas Aset</Typography>
                            <DatePicker label="Tanggal Jual" value={jualTanggal} onChange={setJualTanggal} required />
                            <Typography className="mb-2 mt-3 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Harga Jual (Rp) *</Typography>
                            <TextInput
                                value={jualHarga}
                                onChangeText={(v) => setJualHarga(formatNumber(parseNumber(v)))}
                                placeholder="0"
                                placeholderTextColor={placeholder}
                                keyboardType="number-pad"
                                inputMode="numeric"
                                className="bg-surface rounded-2xl px-4 h-12 text-base text-textMain border border-primary/20 mb-3"
                            />
                            <View className="flex-row mb-4">
                                {(['TUNAI', 'TRANSFER'] as const).map(opt => (
                                    <Pressable
                                        key={opt}
                                        onPress={() => setJualMetode(opt)}
                                        className={`flex-1 mr-2 py-3 rounded-2xl border items-center ${jualMetode === opt ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                                    >
                                        <Typography weight="bold" className={jualMetode === opt ? 'text-white' : 'text-textGray'}>
                                            {opt === 'TUNAI' ? 'Tunai' : 'Transfer'}
                                        </Typography>
                                    </Pressable>
                                ))}
                            </View>
                            <View className="flex-row space-x-3">
                                <Button title="Batal" onPress={() => setJualOpen(false)} variant="outline" className="flex-1" />
                                <Button title="Simpan Penjualan" onPress={handleJual} loading={jualMutation.isPending} disabled={jualMutation.isPending} className="flex-1" />
                            </View>
                        </Card>
                    ) : (
                        <Button title="Jual / Lepas Aset" onPress={() => setJualOpen(true)} variant="outline" className="mb-4" />
                    )}

                    <View className="flex-row space-x-3">
                        <Button title="Edit" onPress={() => openEditForm(selectedAsset)} variant="outline" className="flex-1" />
                        <Button title="Hapus" onPress={handleDelete} variant="danger" className="flex-1" />
                    </View>
                </View>
            );
        }

        return (
            <View className="p-6">
                <View className="flex-row justify-between items-center mb-6">
                    <Typography variant="h2" weight="bold">{selectedAsset ? 'Edit Aset' : 'Pembelian Aset Tetap'}</Typography>
                    <Pressable onPress={handleCloseSheet} className="w-10 h-10 bg-background rounded-full items-center justify-center">
                        <X size={20} color={themeColors.textGray} />
                    </Pressable>
                </View>

                <View className="space-y-4">
                    <View>
                        <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Nama Aset *</Typography>
                        <TextInput
                            className="bg-background border border-transparent rounded-2xl px-4 py-3.5 text-textMain font-medium focus:border-primary focus:bg-primary/5"
                            placeholder="Contoh: Komputer Kantor"
                            value={formData.nama}
                            onChangeText={(text) => setFormData({ ...formData, nama: text })}
                        />
                    </View>

                    <View className="flex-row space-x-3">
                        <View className="flex-1">
                            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Kategori</Typography>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row">
                                {KATEGORI_FILTERS.filter(f => f.key !== 'all').map(f => (
                                    <Pressable
                                        key={f.key}
                                        onPress={() => setFormData({ ...formData, kategori: f.key })}
                                        className={`mr-2 px-3 py-2 rounded-xl border ${formData.kategori === f.key ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                                    >
                                        <Typography className={`text-[10px] font-bold ${formData.kategori === f.key ? 'text-white' : 'text-textGray'}`}>{f.label}</Typography>
                                    </Pressable>
                                ))}
                            </ScrollView>
                        </View>
                    </View>

                    <View className="flex-row space-x-3">
                        <View className="flex-1">
                            <DatePicker
                                autoToday
                                label="Tanggal Beli"
                                placeholder="Pilih Tanggal (YYYY-MM-DD)"
                                value={formData.tanggal_beli}
                                onChange={(val) => setFormData({ ...formData, tanggal_beli: val })}
                                required
                            />
                        </View>
                        <View className="flex-1">
                            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Harga Beli *</Typography>
                            <View className="flex-row items-center bg-background border border-transparent rounded-2xl px-4 py-3.5 focus-within:border-primary">
                                <Typography className="text-textGray mr-2 font-bold text-xs">Rp</Typography>
                                <TextInput
                                    className="flex-1 text-textMain font-medium"
                                    placeholder="0"
                                    value={getFormattedValue(
                                        !selectedAsset && sumberAset === 'MOBIL' && mobilId
                                            ? String(mobilList.find((m: any) => m.id === mobilId)?.harga_beli ?? '')
                                            : formData.harga_beli
                                    )}
                                    onChangeText={(text) => handleCurrencyChange(text, 'harga_beli')}
                                    keyboardType="numeric"
                                    // Harga perolehan terikat ke kas/hutang pembelian — tidak bisa diubah setelah dibuat.
                                    // Unit JB Mobil: harga mengikuti nilai stok unit (read-only).
                                    editable={!selectedAsset && sumberAset !== 'MOBIL'}
                                />
                            </View>
                        </View>
                    </View>

                    <View className="flex-row space-x-3">
                        <View className="flex-1">
                            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Umur (Tahun)</Typography>
                            <TextInput
                                className="bg-background border border-transparent rounded-2xl px-4 py-3.5 text-textMain font-medium"
                                value={formData.umur_ekonomis}
                                onChangeText={(text) => setFormData({ ...formData, umur_ekonomis: text })}
                                keyboardType="numeric"
                            />
                        </View>
                        <View className="flex-1">
                            <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Lokasi</Typography>
                            <TextInput
                                className="bg-background border border-transparent rounded-2xl px-4 py-3.5 text-textMain font-medium"
                                placeholder="Cabang / Ruangan"
                                value={formData.lokasi}
                                onChangeText={(text) => setFormData({ ...formData, lokasi: text })}
                            />
                        </View>
                    </View>

                    {!selectedAsset && renderPembelian()}

                    <View>
                        <Typography className="mb-2 text-textGray font-bold text-[10px] uppercase tracking-widest ml-1">Catatan</Typography>
                        <TextInput
                            className="bg-background border border-transparent rounded-2xl px-4 py-3.5 text-textMain font-medium min-h-[80px]"
                            placeholder="Detail aset..."
                            value={formData.catatan}
                            onChangeText={(text) => setFormData({ ...formData, catatan: text })}
                            multiline
                            textAlignVertical="top"
                        />
                    </View>

                    <Button
                        title={selectedAsset ? 'Simpan Perubahan' : 'Simpan Pembelian Aset'}
                        onPress={handleSubmit}
                        disabled={updateMutation.isPending || createMutation.isPending}
                        loading={updateMutation.isPending || createMutation.isPending}
                        className="mt-4"
                        size="lg"
                    />
                </View>
            </View>
        );
    };

    return (
        <View className="flex-1 bg-surface" style={{ position: 'relative' }}>
            <StatusBar barStyle="light-content" />

            <Header
                title="Aset"
                showBackButton={true}
                onBackButtonPress={handleGoBack}
                showProfile={true}
            >
                {!sheetVisible && (
                    <View className="flex-row items-center bg-background h-11 rounded-2xl border border-transparent">
                        <Search size={18} color={themeColors.textGray} className="ml-4" />
                        <TextInput
                            placeholder="Cari nama atau kode..."
                            className="flex-1 ml-3 text-sm font-medium text-textMain"
                            value={searchQuery}
                            onChangeText={setSearchQuery}
                            placeholderTextColor={themeColors.textGray}
                        />
                    </View>
                )}
            </Header>

            {!sheetVisible && (
                <View className="px-6 mt-1">
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 20 }}>
                        {KATEGORI_FILTERS.map((filter) => {
                            const isActive = selectedFilter === filter.key;
                            const count = categoryCounts[filter.key];
                            return (
                                <Pressable
                                    key={filter.key}
                                    onPress={() => setSelectedFilter(filter.key)}
                                    className={`mr-3 px-5 py-2.5 rounded-2xl border flex-row items-center ${isActive ? 'bg-primary border-primary' : 'bg-surface border-transparent'}`}
                                >
                                    <Typography className={isActive ? 'text-white' : 'text-textGray'} weight={isActive ? 'bold' : 'medium'} variant="caption">
                                        {filter.label}
                                    </Typography>
                                    {count !== undefined && (
                                        <View className={`ml-1.5 px-1.5 min-w-[18px] rounded-full items-center justify-center ${isActive ? 'bg-white/25' : 'bg-border'}`}>
                                            <Typography className={`text-[9px] font-bold ${isActive ? 'text-white' : 'text-textGray'}`}>
                                                {count}
                                            </Typography>
                                        </View>
                                    )}
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>
            )}

            <FlatList
                data={assetList}
                renderItem={renderAssetItem}
                keyExtractor={(item) => item.id.toString()}
                contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 100, paddingTop: 10 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={themeColors.primary} />}
                ListEmptyComponent={
                    isLoading ? (
                        <View className="mt-4"><SkeletonCard /><SkeletonCard /></View>
                    ) : (
                        <View className="mt-10"><EmptyState title="Tidak Ada Aset" description="Belum ada daftar aset perusahaan." icon={Box} /></View>
                    )
                }
            />

            {Platform.OS === 'web' ? (
                <Modal visible={sheetVisible} transparent={true} animationType="fade" onRequestClose={handleCloseSheet}>
                    <View className="flex-1 justify-end" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
                        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={handleCloseSheet} />
                        <View className="bg-surface rounded-t-[32px] shadow-2xl h-[90%] max-w-[640px] self-center w-full">
                            <View className="w-12 h-1.5 bg-border rounded-full self-center my-4" />
                            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled">{renderSheetContent()}</ScrollView>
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
                    onClose={() => setSheetVisible(false)}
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

            {/* Floating Action Button */}
            <Pressable
                onPress={openAddForm}
                style={{ position: 'absolute', right: 24, bottom: getCustomTabBarBottomPadding(insets.bottom, 16), elevation: 12, zIndex: 999, width: 64, height: 64 }}
                className="bg-primary rounded-[24px] items-center justify-center shadow-2xl elevation-8"
            >
                <Plus size={32} color="white" />
            </Pressable>

            <AlertDialog visible={dialogConfig.visible} title={dialogConfig.title} message={dialogConfig.message} variant={dialogConfig.variant} type={dialogConfig.type} onConfirm={dialogConfig.onConfirm} onClose={() => setDialogConfig(prev => ({ ...prev, visible: false }))} />
        </View>
    );
}
