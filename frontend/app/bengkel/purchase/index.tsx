import React, { useState, useMemo, useCallback } from 'react';
import {
    View,
    ScrollView,
    Pressable,
    TextInput,
    StatusBar,
    RefreshControl as RNRefreshControl,
    ActivityIndicator,
    Modal,
    Alert
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Typography } from '../../../components/ui/Typography';
import { Header } from '../../../components/ui/Header';
import { Card } from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { BottomSheetContainer, BoundedSheetScrollView } from '../../../components/ui/BottomSheetContainer';
import Search from 'lucide-react-native/dist/esm/icons/search.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import Package from 'lucide-react-native/dist/esm/icons/package.js';
import ClipboardList from 'lucide-react-native/dist/esm/icons/clipboard-list.js';
import ShoppingCart from 'lucide-react-native/dist/esm/icons/shopping-cart.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import User from 'lucide-react-native/dist/esm/icons/user.js';
import Undo2 from 'lucide-react-native/dist/esm/icons/undo-2.js';
import { useRouter } from 'expo-router';
import { format } from 'date-fns/format';
import { id as localeID } from 'date-fns/locale/id';
import { usePembelianPartsList, useReturPembelianList, useBatalReturPembelian } from '../../../hooks/useBengkel';
import { formatCurrency, tanggalLokal } from '../../../utils/format';
import { labelKode } from '../../../utils/labels';
import { getErrorMessage } from '../../../utils/error';
import { ReturPembelianModal } from '../../../components/ReturPembelianModal';
import { getCustomTabBarBottomPadding } from '../../../components/ui/CustomTabBar';
import { useUIStore } from '../../../store/useUIStore';

export default function PurchaseIndexScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const insets = useSafeAreaInsets();
    const router = useRouter();
    const [searchQuery, setSearchQuery] = useState('');
    const [refreshing, setRefreshing] = useState(false);

    const [selectedPurchase, setSelectedPurchase] = useState<any>(null);
    const [returTarget, setReturTarget] = useState<any>(null);
    const { data: returList = [] } = useReturPembelianList(selectedPurchase?.id);
    const batalReturMutation = useBatalReturPembelian();

    // Qty yang masih bisa diretur di pembelian yang sedang dibuka.
    const adaSisaRetur = useMemo(() => {
        const terpakai: Record<number, number> = {};
        for (const r of returList) {
            if (r.dibatalkan) continue;
            for (const d of r.detail || []) {
                terpakai[d.detail_pembelian_id] = (terpakai[d.detail_pembelian_id] || 0) + Number(d.qty || 0);
            }
        }
        return (selectedPurchase?.detail || []).some((d: any) => Number(d.qty) - (terpakai[d.id] || 0) > 0);
    }, [returList, selectedPurchase]);

    const handleBatalRetur = (retur: any) => {
        Alert.alert(
            'Batalkan retur?',
            `${retur.nomor_retur} akan dibatalkan. Stok, hutang, dan kas dikembalikan seperti sebelum retur.`,
            [
                { text: 'Tidak', style: 'cancel' },
                {
                    text: 'Batalkan retur',
                    style: 'destructive',
                    onPress: async () => {
                        try {
                            await batalReturMutation.mutateAsync(retur.id);
                        } catch (err) {
                            Alert.alert('Gagal', getErrorMessage(err, 'Gagal membatalkan retur'));
                        }
                    },
                },
            ]
        );
    };

    // Fetch purchases
    const { data: purchasesData, isLoading, refetch } = usePembelianPartsList({
        limit: 100
    });

    // No force-refetch on focus (menu lag). Pull-to-refresh still available.

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await refetch();
        setRefreshing(false);
    }, [refetch]);

    const purchases = useMemo(() => {
        const list = Array.isArray(purchasesData) ? purchasesData : purchasesData?.data || [];
        if (!searchQuery.trim()) return list;
        const q = searchQuery.toLowerCase().trim();
        return list.filter((item: any) => {
            const supplierName = (item.supplier?.nama || item.supplier_nama || '').toLowerCase();
            const invoiceNo = (item.nomor_faktur || '').toLowerCase();
            const trxNo = (item.nomor_transaksi || '').toLowerCase();
            return supplierName.includes(q) || invoiceNo.includes(q) || trxNo.includes(q);
        });
    }, [purchasesData, searchQuery]);

    const handleBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/bengkel');
        }
    };

    return (
        <View className="flex-1 bg-surface">
            <StatusBar barStyle="dark-content" />

            <Header
                title="Riwayat Restock"
                subtitle="Daftar pembelian & stok masuk"
                showBackButton
                onBackButtonPress={handleBack}
                showProfile={false}
                showBell={false}
            />

            {/* Search Box */}
            <View className="p-6 bg-surface border-b border-transparent">
                <View className="flex-row items-center px-4 bg-background h-12 rounded-2xl border border-transparent">
                    <Search size={18} color={themeColors.textGray} />
                    <TextInput
                        placeholder="Cari supplier, nomor faktur, atau nota..."
                        className="flex-1 ml-3 text-sm font-medium text-textMain"
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        autoCorrect={false}
                        autoCapitalize="none"
                    />
                </View>
            </View>

            {/* Main Content */}
            <ScrollView
                className="flex-1 px-6 pt-6"
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RNRefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={themeColors.primary} />
                }
            >
                {isLoading ? (
                    <View className="py-20 items-center">
                        <ActivityIndicator size="large" color={themeColors.primary} />
                        <Typography className="text-textGray text-xs mt-4 font-bold tracking-widest">MEMUAT DATA...</Typography>
                    </View>
                ) : purchases.length === 0 ? (
                    <View className="items-center justify-center py-20 bg-surface rounded-[40px] border border-dashed border-transparent">
                        <View className="w-24 h-24 bg-background rounded-full items-center justify-center mb-6 opacity-30">
                            <ShoppingCart size={40} color={themeColors.textGray} />
                        </View>
                        <Typography className="text-textGray font-bold uppercase tracking-[6px]">Belum Ada Data</Typography>
                        <Typography variant="caption" className="text-textGray mt-2">Tidak ditemukan transaksi pembelian</Typography>
                    </View>
                ) : (
                    purchases.map((item: any) => (
                        <Pressable
                            key={item.id}
                            onPress={() => setSelectedPurchase(item)}
                            className="bg-surface p-5 rounded-[32px] mb-4 border border-transparent shadow-sm active:scale-[0.98] transition-transform"
                        >
                            <View className="flex-row items-center mb-4">
                                <View className="w-14 h-14 bg-blue-50 rounded-2xl items-center justify-center mr-4">
                                    <Package size={24} color="#3B82F6" />
                                </View>
                                <View className="flex-1">
                                    <View className="flex-row items-center justify-between">
                                        <Typography variant="body1" weight="bold" className="text-textMain">
                                            {item.supplier?.nama || item.supplier_nama || 'Supplier Umum'}
                                        </Typography>
                                        <View className={`px-2.5 py-1 rounded-full ${item.status_bayar?.toUpperCase() === 'LUNAS' ? 'bg-emerald-50' : 'bg-red-50'}`}>
                                            <Typography className={`text-[8px] font-bold uppercase ${item.status_bayar?.toUpperCase() === 'LUNAS' ? 'text-emerald-600' : 'text-red-600'}`}>
                                                {labelKode(item.status_bayar || 'UNPAID')}
                                            </Typography>
                                        </View>
                                    </View>
                                    <Typography variant="caption" className="text-textGray mt-0.5" numberOfLines={1}>
                                        {format(tanggalLokal(item.tanggal), 'dd MMMM yyyy', { locale: localeID })} • {item.nomor_transaksi}
                                    </Typography>
                                </View>
                            </View>

                            <View className="flex-row justify-between items-end pt-4 border-t border-border">
                                <View>
                                    <View className="flex-row items-center mb-1">
                                        <ClipboardList size={12} color={themeColors.textGray} className="mr-1.5" />
                                        <Typography variant="caption" className="text-textGray font-medium">Items: {item.detail?.length || 0} Barang</Typography>
                                    </View>
                                    <Typography variant="caption" className="text-primary/60 font-bold uppercase text-[9px] tracking-widest">
                                        INV: {item.nomor_faktur || '-'}
                                    </Typography>
                                </View>
                                <View className="items-end">
                                    <Typography className="text-textGray text-[9px] uppercase font-bold mb-0.5">Grand Total</Typography>
                                    <Typography variant="h3" weight="bold" className="text-primary tracking-tighter">
                                        {formatCurrency(item.total_biaya || item.grand_total || 0)}
                                    </Typography>
                                </View>
                            </View>
                        </Pressable>
                    ))
                )}
                <View style={{ height: getCustomTabBarBottomPadding(insets.bottom, 24) }} />
            </ScrollView>

            {/* FAB pojok kanan bawah (di atas tab bar): header desktop menutupi tombol di kanan atas */}
            {true && (
                <Pressable
                    onPress={() => router.push('/bengkel/purchase/create')}
                    accessibilityLabel="Tambah pembelian sparepart"
                    style={{ position: 'absolute', right: 20, bottom: getCustomTabBarBottomPadding(insets.bottom, 16), elevation: 5, zIndex: 999 }}
                    className="bg-primary w-14 h-14 rounded-full items-center justify-center shadow-xl active:opacity-90"
                >
                    <Plus size={26} color="white" strokeWidth={2.5} />
                </Pressable>
            )}

            {/* Detail Modal */}
            <Modal
                visible={!!selectedPurchase}
                transparent
                animationType="slide"
                statusBarTranslucent
                onRequestClose={() => setSelectedPurchase(null)}
            >
                <BottomSheetContainer
                    onClose={() => setSelectedPurchase(null)}
                    insets={insets}
                    maxHeight="85%"
                    footer={
                        <Button
                            title="Tutup"
                            variant="outline"
                            className="border-transparent"
                            onPress={() => setSelectedPurchase(null)}
                        />
                    }
                >
                        <View className="w-12 h-1.5 bg-border rounded-full self-center mb-6" />

                        <View className="flex-row items-center justify-between mb-6">
                            <View>
                                <Typography variant="h3" weight="bold">Detail Transaksi</Typography>
                                <Typography className="text-textGray text-xs mt-0.5">Nota: {selectedPurchase?.nomor_transaksi || '-'}</Typography>
                            </View>
                            <Pressable
                                onPress={() => setSelectedPurchase(null)}
                                className="w-10 h-10 bg-background rounded-full items-center justify-center"
                            >
                                <X size={20} color="#475569" />
                            </Pressable>
                        </View>

                        <BoundedSheetScrollView
                            maxHeightRatio={0.85}
                            headerReserve={140}
                            bottomInset={insets.bottom}
                            showsVerticalScrollIndicator={false}
                        >
                            {/* Summary Card */}
                            <Card variant="outlined" className="p-5 border-transparent bg-surface/30 mb-6">
                                <View className="space-y-4">
                                    <View className="flex-row items-center">
                                        <User size={18} color={themeColors.textGray} />
                                        <View className="ml-3">
                                            <Typography variant="caption" className="text-textGray font-bold uppercase tracking-widest text-[9px]">Supplier</Typography>
                                            <Typography weight="bold" className="text-textMain">{selectedPurchase?.supplier?.nama || selectedPurchase?.supplier_nama || 'Supplier Umum'}</Typography>
                                        </View>
                                    </View>

                                    <View className="flex-row items-center">
                                        <Calendar size={18} color={themeColors.textGray} />
                                        <View className="ml-3">
                                            <Typography variant="caption" className="text-textGray font-bold uppercase tracking-widest text-[9px]">Tanggal & Faktur</Typography>
                                            <Typography weight="bold" className="text-textMain">
                                                {selectedPurchase?.tanggal ? format(tanggalLokal(selectedPurchase.tanggal), 'dd MMMM yyyy', { locale: localeID }) : '-'}
                                                {selectedPurchase?.nomor_faktur ? ` • ${selectedPurchase.nomor_faktur}` : ''}
                                            </Typography>
                                        </View>
                                    </View>

                                    <View className="flex-row items-center">
                                        <Clock size={18} color={themeColors.textGray} />
                                        <View className="ml-3">
                                            <Typography variant="caption" className="text-textGray font-bold uppercase tracking-widest text-[9px]">Status Pembayaran</Typography>
                                            <View className="flex-row items-center mt-0.5">
                                                <Badge
                                                    label={labelKode(selectedPurchase?.status_bayar || 'UNPAID')}
                                                    variant={selectedPurchase?.status_bayar?.toUpperCase() === 'LUNAS' ? 'success' : 'error'}
                                                />
                                                <Typography className="text-textGray text-xs ml-2">
                                                    Via: {labelKode(selectedPurchase?.metode_bayar)}
                                                </Typography>
                                            </View>
                                        </View>
                                    </View>
                                </View>
                            </Card>

                            {/* Items List */}
                            <Typography weight="bold" className="text-primary text-xs uppercase mb-3 px-1 tracking-widest">Daftar Barang ({selectedPurchase?.detail?.length || 0})</Typography>
                            {selectedPurchase?.detail?.map((detail: any, index: number) => (
                                <View key={index} className="flex-row items-center p-4 bg-surface border border-transparent rounded-2xl mb-2">
                                    <View className="w-10 h-10 bg-blue-50 rounded-xl items-center justify-center mr-3">
                                        <Package size={20} color="#3B82F6" />
                                    </View>
                                    <View className="flex-1 mr-2">
                                        <Typography weight="bold" className="text-sm text-textMain" numberOfLines={1}>{detail.spare_part?.nama || detail.spare_part_nama || '-'}</Typography>
                                        <Typography variant="caption" className="text-textGray">{formatCurrency(detail.harga_satuan || 0)} x {detail.qty}</Typography>
                                    </View>
                                    <Typography weight="bold" className="text-primary text-sm">
                                        {formatCurrency((detail.harga_satuan || 0) * (detail.qty || 0))}
                                    </Typography>
                                </View>
                            ))}

                            {/* Retur ke supplier */}
                            <View className="mt-6">
                                <View className="flex-row items-center justify-between mb-3 px-1">
                                    <Typography weight="bold" className="text-primary text-xs uppercase tracking-widest">Retur ({returList.filter((r: any) => !r.dibatalkan).length})</Typography>
                                    {adaSisaRetur && (
                                        <Pressable onPress={() => setReturTarget(selectedPurchase)} className="flex-row items-center px-3 py-2 bg-amber-50 rounded-xl">
                                            <Undo2 size={16} color="#B45309" />
                                            <Typography weight="bold" className="text-amber-700 text-xs ml-2">Retur Barang</Typography>
                                        </Pressable>
                                    )}
                                </View>
                                {returList.map((r: any) => (
                                    <View key={r.id} className="p-4 bg-surface rounded-2xl mb-2">
                                        <View className="flex-row justify-between items-center">
                                            <View>
                                                <Typography weight="bold" className="text-sm text-textMain">{r.nomor_retur}</Typography>
                                                <Typography variant="caption" className="text-textGray">
                                                    {format(tanggalLokal(r.tanggal), 'dd MMM yyyy', { locale: localeID })} · Hutang {formatCurrency(r.nilai_hutang)} · Kas {formatCurrency(r.nilai_kas)}{r.metode_refund ? ` (${r.metode_refund})` : ''}{Number(r.nilai_piutang) > 0 ? ` · Piutang ${formatCurrency(r.nilai_piutang)}` : ''}
                                                </Typography>
                                            </View>
                                            {r.dibatalkan ? (
                                                <Badge label="DIBATALKAN" variant="error" />
                                            ) : (
                                                <Pressable onPress={() => handleBatalRetur(r)} hitSlop={8}>
                                                    <Typography weight="bold" className="text-secondary text-xs">Batalkan</Typography>
                                                </Pressable>
                                            )}
                                        </View>
                                        <Typography variant="caption" className="text-textGray mt-1">
                                            {formatCurrency(r.total_retur)} · {(r.detail || []).map((d: any) => `${d.spare_part_nama || 'Part'} x${d.qty}`).join(', ')}
                                        </Typography>
                                    </View>
                                ))}
                            </View>

                            {/* Footer Info */}
                            {selectedPurchase?.catatan && (
                                <View className="mt-4 p-4 bg-amber-50/30 border border-amber-100/50 rounded-2xl">
                                    <Typography variant="caption" className="text-amber-700 font-bold uppercase text-[9px] mb-1">Catatan</Typography>
                                    <Typography className="text-amber-800 text-xs leading-relaxed">{selectedPurchase.catatan}</Typography>
                                </View>
                            )}

                            {/* Totals */}
                            <View className="mt-8 p-6 bg-primary rounded-[32px]">
                                <View className="flex-row justify-between items-center">
                                    <Typography className="text-white/60 font-bold uppercase text-xs tracking-widest">Total Pembelian</Typography>
                                    <Typography variant="h2" weight="bold" className="text-white tracking-tighter">
                                        {formatCurrency(selectedPurchase?.total_biaya || selectedPurchase?.grand_total || 0)}
                                    </Typography>
                                </View>
                            </View>
                        </BoundedSheetScrollView>
                </BottomSheetContainer>
            </Modal>
            <ReturPembelianModal
                visible={!!returTarget}
                pembelian={returTarget}
                onClose={() => setReturTarget(null)}
                onSuccess={() => setReturTarget(null)}
            />
        </View>
    );
}
