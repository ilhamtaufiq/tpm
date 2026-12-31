import React, { useState, useEffect, useRef } from 'react';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { View, ScrollView, Image, Pressable, ActivityIndicator, FlatList, Dimensions, StatusBar, Modal, TextInput, TouchableOpacity, Platform, Share, Linking } from 'react-native';
import { appAlert } from '../utils/appAlert';
import { unduhFakturMobil } from '../services/faktur';
import { useUIStore } from '../store/useUIStore';
import { Typography } from './ui/Typography';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import Calendar from 'lucide-react-native/dist/esm/icons/calendar.js';
import GaugeCircle from 'lucide-react-native/dist/esm/icons/circle-gauge.js';
import Palette from 'lucide-react-native/dist/esm/icons/palette.js';
import Settings from 'lucide-react-native/dist/esm/icons/settings.js';
import FileText from 'lucide-react-native/dist/esm/icons/file-text.js';
import CircleDollarSign from 'lucide-react-native/dist/esm/icons/circle-dollar-sign.js';
import Edit from 'lucide-react-native/dist/esm/icons/square-pen.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import Trash2 from 'lucide-react-native/dist/esm/icons/trash-2.js';
import PlayCircle from 'lucide-react-native/dist/esm/icons/circle-play.js';
import TrendingUp from 'lucide-react-native/dist/esm/icons/trending-up.js';
import ImageIcon from 'lucide-react-native/dist/esm/icons/image.js';
import CreditCard from 'lucide-react-native/dist/esm/icons/credit-card.js';
import Banknote from 'lucide-react-native/dist/esm/icons/banknote.js';
import CheckCircle2 from 'lucide-react-native/dist/esm/icons/circle-check.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import Ban from 'lucide-react-native/dist/esm/icons/ban.js';
import AlertTriangle from 'lucide-react-native/dist/esm/icons/triangle-alert.js';
import ArrowDownLeft from 'lucide-react-native/dist/esm/icons/arrow-down-left.js';
import Info from 'lucide-react-native/dist/esm/icons/info.js';
import Share2 from 'lucide-react-native/dist/esm/icons/share-2.js';
import Link from 'lucide-react-native/dist/esm/icons/link.js';
import Tag from 'lucide-react-native/dist/esm/icons/tag.js';
import ChevronLeft from 'lucide-react-native/dist/esm/icons/chevron-left.js';
import ChevronRight from 'lucide-react-native/dist/esm/icons/chevron-right.js';
import * as ImagePicker from 'expo-image-picker';
import { Video, ResizeMode } from 'expo-av';
import { useMobilDetail, useUploadMedia, useDeleteMedia, usePenjualanMobilList, usePayPenjualanMobil, useCancelBookingMobil, useCancelSaleMobil, useUpdateHargaJualMobil } from '../hooks/useMobil';
import { useQueryClient } from '@tanstack/react-query';
import { offlineAwareWrite } from '../services/offlineQueue';
import { useHutangList } from '../hooks/useKeuangan';
import { FILE_URL } from '../utils/api';
import {
    buildPublicReceiptShareUrl,
    sharePublicReceiptLink,
} from '../utils/sharePublicReceipt';
import { formatCurrency, parseNumber, formatNumber, formatDate } from '../utils/format';
import { getErrorMessage } from '../utils/error';
import { RelatedBengkelTransactions } from './RelatedBengkelTransactions';
import { PaymentModal } from './PaymentModal';
import { AlertDialog } from './ui/AlertDialog';

const { width, height } = Dimensions.get('window');

// Pilihan kas/bank untuk refund DP booking yang dibayar langsung.
type RefundKasKey = 'KAS_UNIT_MOBIL' | 'KAS_UTAMA' | 'BANK_UTAMA';
const REFUND_KAS_OPTIONS: { key: RefundKasKey; label: string; metode: 'TUNAI' | 'TRANSFER' }[] = [
    { key: 'KAS_UNIT_MOBIL', label: 'Kas Unit Mobil (Tunai)', metode: 'TUNAI' },
    { key: 'KAS_UTAMA', label: 'Kas Utama (Tunai)', metode: 'TUNAI' },
    { key: 'BANK_UTAMA', label: 'Bank Utama (Transfer)', metode: 'TRANSFER' },
];

interface MobilDetailProps {
    unit: any;
    onClose: () => void;
    onEdit?: () => void;
    onSell?: (unit: any) => void;
}

export const MobilDetail = ({ unit: initialUnit, onClose, onEdit, onSell }: MobilDetailProps) => {
    const themeColors = useUIStore((s) => s.themeColors);
    const primaryColor = useUIStore((s) => s.themeColors.primary);
    const queryClient = useQueryClient();
    const { data: unit, isLoading: isRefetching } = useMobilDetail(initialUnit?.id);
    const activeUnit = unit || initialUnit;
    const uploadMediaAction = useUploadMedia();
    const deleteMediaAction = useDeleteMedia();

    const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const touchStartX = useRef<number>(0);

    useEffect(() => {
        if (Platform.OS !== 'web' || lightboxIndex === null) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'ArrowRight') {
                setLightboxIndex((prev) => (prev !== null && prev < (activeUnit?.media?.length || 0) - 1 ? prev + 1 : prev));
            } else if (e.key === 'ArrowLeft') {
                setLightboxIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
            } else if (e.key === 'Escape') {
                setLightboxIndex(null);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [lightboxIndex, activeUnit?.media]);

    useEffect(() => {
        console.log('[DEBUG] MobilDetail mounted for unit:', initialUnit?.id);
        return () => console.log('[DEBUG] MobilDetail unmounted');
    }, []);

    const [deleteDialog, setDeleteDialog] = useState<{
        visible: boolean;
        mediaId: number | null;
    }>({
        visible: false,
        mediaId: null
    });


    // Cancel booking modal state
    const [showCancelModal, setShowCancelModal] = useState(false);
    const [cancelPenalti, setCancelPenalti] = useState('');
    const [useRefundSplit, setUseRefundSplit] = useState(false);
    const [refundSplits, setRefundSplits] = useState<{ metode: string; nominal: string }[]>([
        { metode: 'TUNAI', nominal: '' },
        { metode: 'TRANSFER', nominal: '' }
    ]);
    const [cancelAlasan, setCancelAlasan] = useState('');
    // Refund DP: HUTANG = masuk hutang (default), LANGSUNG = keluar kas sekarang.
    const [cancelRefundMode, setCancelRefundMode] = useState<'HUTANG' | 'LANGSUNG'>('HUTANG');
    const [cancelRefundKas, setCancelRefundKas] = useState<RefundKasKey>('KAS_UNIT_MOBIL');
    const [cancelSuccess, setCancelSuccess] = useState(false);
    const [isConfirmingCancel, setIsConfirmingCancel] = useState(false);
    const [cancelError, setCancelError] = useState<string | null>(null);
    const [paymentModalVisible, setPaymentModalVisible] = useState(false);
    const [hargaModalVisible, setHargaModalVisible] = useState(false);
    const [hargaJualInput, setHargaJualInput] = useState('');
    const [hargaJualError, setHargaJualError] = useState<string | null>(null);
    const updateHargaJualMutation = useUpdateHargaJualMobil();
    const [hutangModalVisible, setHutangModalVisible] = useState(false);
    const [shareSuccess, setShareSuccess] = useState(false);

    const isBooking = activeUnit?.status?.toUpperCase() === 'BOOKING';
    const isTerjual = activeUnit?.status?.toUpperCase() === 'TERJUAL';

    // Fetch penjualan data as fallback if not pre-joined (e.g. from general list)
    const { data: penjualanData } = usePenjualanMobilList(
        (isBooking || isTerjual) && !activeUnit?.penjualan ? { mobil_id: activeUnit?.id } : undefined
    );

    // The active transaction is pre-joined by backend OR fallback to manual fetch
    const activeTx = activeUnit?.penjualan || penjualanData?.data?.find(
        (tx: any) => tx.mobil_id === activeUnit?.id && tx.status_bayar !== 'BATAL'
    );
    // Unit investor sudah TERJUAL tapi dana investor belum dicairkan tetap
    // boleh diedit: persentase bagi hasil manual baru pasti setelah modal
    // fix, dan nominal laba investor dihitung ulang backend saat disimpan.
    const investorTerjualBelumCair =
        isTerjual &&
        (String(activeUnit?.tipe_kepemilikan || '').toLowerCase() === 'investor' || !!activeUnit?.nama_investor) &&
        activeTx?.status_bayar === 'LUNAS' &&
        (!activeTx?.status_pencairan || activeTx.status_pencairan === 'BELUM_DICAIRKAN') &&
        Number(activeTx?.nominal_pencairan || 0) <= 0;
    const cancelMutation = useCancelBookingMobil();

    const handleSimpanHargaJual = async () => {
        if (!activeTx) return;
        const nominal = parseNumber(hargaJualInput) || 0;
        if (nominal <= 0) {
            setHargaJualError('Harga jual harus lebih dari 0');
            return;
        }
        try {
            setHargaJualError(null);
            await updateHargaJualMutation.mutateAsync({ id: activeTx.id, harga_jual: nominal });
            setHargaModalVisible(false);
            appAlert('Sukses', 'Harga jual diperbarui');
            onClose();
        } catch (e: any) {
            setHargaJualError(
                e?.response?.data?.detail || e?.message || 'Gagal mengubah harga jual'
            );
        }
    };
    const cancelSaleMutation = useCancelSaleMobil();
    const [showCancelSaleModal, setShowCancelSaleModal] = useState(false);
    const [cancelSaleAlasan, setCancelSaleAlasan] = useState('');
    const [cancelSaleMode, setCancelSaleMode] = useState<'HUTANG' | 'LANGSUNG'>('LANGSUNG');
    const [cancelSaleKas, setCancelSaleKas] = useState<RefundKasKey>('KAS_UNIT_MOBIL');
    const [cancelSaleError, setCancelSaleError] = useState<string | null>(null);

    // Fetch purchase debt if any
    const { data: hutangData } = useHutangList(
        activeUnit?.kode ? { search: activeUnit.kode } : undefined
    );

    const activeHutang = hutangData?.data?.find(
        (h: any) => h.nomor_referensi === activeUnit?.kode && h.status !== 'LUNAS'
    );

    if (!activeUnit) return null;

    const getStatusColor = (status: string) => {
        switch (status?.toLowerCase()) {
            case 'tersedia': return primaryColor;
            case 'booking': return '#FF9500';
            case 'terjual': return '#8E8E93';
            default: return '#EE2737';
        }
    };

    const handlePickMedia = async () => {
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.All,
            allowsMultipleSelection: true,
            quality: 0.8,
        });

        if (!result.canceled) {
            const files = result.assets.map((asset) => ({
                uri: asset.uri,
                name: asset.fileName || `media_${Date.now()}_${Math.random().toString(36).substring(7)}`,
                type: asset.type === 'video' ? 'video/mp4' : 'image/jpeg',
                blob: (asset as any).file, // On web, the actual File/Blob object is here
            }));
            // Serializable refs only for durable queue (no blob)
            const serializableFiles = files.map(({ uri, name, type }) => ({ uri, name, type }));

            try {
                const writeResult = await offlineAwareWrite(queryClient, {
                    type: 'mobil.uploadMedia',
                    payload: { id: activeUnit.id, files: serializableFiles },
                    label: 'Upload media mobil',
                    description: `${serializableFiles.length} file`,
                    onlineFn: () => uploadMediaAction.mutateAsync({ id: activeUnit.id, files }),
                });
                if (writeResult.mode === 'offline') {
                    appAlert(
                        'Offline Mode',
                        'Media tersimpan di antrean offline (perangkat). Akan diunggah saat online.'
                    );
                    return;
                }
                appAlert('Berhasil', 'Media berhasil diunggah');
            } catch (error) {
                console.error('Upload error:', error);
                appAlert('Gagal Upload', 'Terjadi kesalahan saat mengunggah media. Silakan coba lagi.');
            }
        }
    };

    const handleShareGallery = async () => {
        const galleryToken = activeUnit.public_gallery_token;
        if (!galleryToken) {
            appAlert('Token Tidak Tersedia', 'Token publik detail mobil belum tersedia. Jalankan migrasi database lalu muat ulang data.');
            return;
        }

        const galleryUrl = `${(FILE_URL || 'https://tpm.cianjur.space')}/api/v1/public/gallery/mobil/${galleryToken}/view`;
        const shareTitle = `${activeUnit.merek} ${activeUnit.model} ${activeUnit.tahun}`;
        const shareMessage = `${shareTitle} - ${activeUnit.nomor_plat}\n\nLihat foto & video unit ini:\n${galleryUrl}`;

        try {
            if (Platform.OS === 'web') {
                // Web: Try native share first, fallback to clipboard
                if (navigator.share) {
                    await navigator.share({
                        title: shareTitle,
                        text: shareMessage,
                        url: galleryUrl,
                    });
                } else {
                    await navigator.clipboard.writeText(galleryUrl);
                    setShareSuccess(true);
                    setTimeout(() => setShareSuccess(false), 2000);
                }
            } else {
                // Native: Use React Native Share API
                await Share.share({
                    title: shareTitle,
                    message: shareMessage,
                    url: galleryUrl, // iOS only
                });
            }
        } catch (error: any) {
            if (error?.message !== 'Share dismissed') {
                console.error('Share error:', error);
                appAlert('Gagal', 'Tidak dapat membagikan galeri');
            }
        }
    };

    const handleShareReceipt = async () => {
        const receiptToken = activeTx?.public_receipt_token;
        if (!receiptToken) {
            appAlert('Token Tidak Tersedia', 'Token publik faktur belum tersedia. Jalankan migrasi database lalu muat ulang data.');
            return;
        }
        
        try {
            const shareUrl = await buildPublicReceiptShareUrl('mobil', receiptToken);
            const transactionNumber = activeTx?.nomor_transaksi
                || `${activeUnit.merek} ${activeUnit.model}`.trim();
            const result = await sharePublicReceiptLink({
                shareUrl,
                transactionNumber,
                receiptType: 'mobil',
                receiptId: receiptToken,
            });

            if (result === 'copied' && Platform.OS === 'web') {
                window.open(shareUrl, '_blank');
            }
        } catch (error: any) {
            console.error('Error sharing link:', error);
            appAlert('Gagal', getErrorMessage(error, 'Gagal membagikan link struk'));
        }
    };

    const confirmDeleteMedia = async () => {
        if (!deleteDialog.mediaId) return;
        const mediaId = deleteDialog.mediaId;

        try {
            const writeResult = await offlineAwareWrite(queryClient, {
                type: 'mobil.deleteMedia',
                payload: { id: activeUnit.id, mediaId },
                label: 'Hapus media mobil',
                onlineFn: () => deleteMediaAction.mutateAsync({ id: activeUnit.id, mediaId }),
            });

            if (writeResult.mode === 'offline') {
                appAlert(
                    'Offline Mode',
                    'Penghapusan media dijadwalkan di antrean offline (perangkat).'
                );
                setDeleteDialog({ visible: false, mediaId: null });
                return;
            }

            // Reset index if we deleted the last item
            if (activeIndex >= (activeUnit.media?.length || 0) - 1) {
                setActiveIndex(Math.max(0, (activeUnit.media?.length || 0) - 2));
            }

            setDeleteDialog({ visible: false, mediaId: null });
        } catch (error) {
            console.error('Delete error:', error);
            setDeleteDialog({ visible: false, mediaId: null });
        }
    };

    const renderMediaItem = (item: any, index: number) => {
        // Construct URL safely, avoiding double slashes
        const baseUrl = (FILE_URL || '').replace(/\/$/, '');
        const filePath = item.file_path.replace(/^\//, '');
        const fullUrl = `${baseUrl}/uploads/${filePath}`;

        console.log('[MobilDetail] Rendering media:', item.id, item.file_type, fullUrl);
        const previewHeight = Math.min(height * 0.4, 360);

        return (
            <View
                className="relative"
                style={{ width }}
            >
                <View style={{ height: previewHeight }} className="bg-background overflow-hidden">
                    {item.file_type === 'video' ? (
                        <View className="flex-1 bg-black">
                            <Video
                                source={{ uri: fullUrl }}
                                rate={1.0}
                                volume={1.0}
                                isMuted={false}
                                resizeMode={ResizeMode.CONTAIN}
                                shouldPlay={false}
                                isLooping={false}
                                useNativeControls
                                style={{ width: '100%', height: '100%' }}
                                onError={(error) => console.log('[Video Error]:', error)}
                            />
                        </View>
                    ) : (
                        <Pressable
                            onPress={() => setLightboxIndex(index)}
                            className="flex-1"
                        >
                            <Image
                                source={{ uri: fullUrl }}
                                className="w-full h-full"
                                resizeMode="cover"
                            />
                        </Pressable>
                    )}
                </View>
            </View>
        );
    };

        const ContentWrapper = Platform.OS === 'web' ? ScrollView : BottomSheetScrollView;

    return (
        <View className="flex-1 bg-surface">
            <StatusBar barStyle="light-content" />
            <ContentWrapper showsVerticalScrollIndicator={false} className="flex-1" style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }}>
                {/* Fixed Header Overlay (Mobile Style) */}
                <View className="absolute top-6 left-6 right-6 z-10 flex-row justify-between items-center">
                    <Pressable
                        onPress={onClose}
                        className="w-11 h-11 bg-black/40 backdrop-blur-md rounded-2xl items-center justify-center border border-white/20"
                    >
                        <X size={20} color="white" />
                    </Pressable>
                    <View className="flex-row gap-2">
                        <View style={{ backgroundColor: getStatusColor(activeUnit.status) + 'E6' }} className="backdrop-blur-md px-4 py-2 rounded-2xl border border-white/20 shadow-lg">
                            <Typography variant="caption" weight="bold" className="text-white uppercase tracking-widest text-[9px]">
                                {activeUnit.status}
                            </Typography>
                        </View>
                        {activeUnit.status_bayar_beli !== 'LUNAS' && (
                            <View className="bg-rose-600/80 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/20 shadow-lg">
                                <Typography variant="caption" weight="bold" className="text-white uppercase tracking-widest text-[9px]">
                                    HUTANG
                                </Typography>
                            </View>
                        )}
                        {activeUnit.status === 'booking' && (
                            <View className="bg-amber-500/80 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/20 shadow-lg">
                                <Typography variant="caption" weight="bold" className="text-white uppercase tracking-widest text-[9px]">
                                    PIUTANG
                                </Typography>
                            </View>
                        )}
                    </View>
                </View>

                {/* Media Gallery Section */}
                <View className="bg-background relative">
                    {activeUnit.media && activeUnit.media.length > 0 ? (
                        <FlatList
                            data={activeUnit.media}
                            horizontal
                            pagingEnabled
                            showsHorizontalScrollIndicator={false}
                            onMomentumScrollEnd={(e) => {
                                const index = Math.round(e.nativeEvent.contentOffset.x / width);
                                setActiveIndex(index);
                            }}
                            keyExtractor={(item) => item.id.toString()}
                            renderItem={({ item, index }) => renderMediaItem(item, index)}
                        />
                    ) : (
                        <View className="h-80 bg-emerald-50 items-center justify-center">
                            <ImageIcon size={80} color="#10B981" opacity={0.1} />
                            <Typography className="text-emerald-900/30 font-bold mt-4 uppercase tracking-[4px]">No Media</Typography>
                        </View>
                    )}

                    {/* Pagination Dots */}
                    {activeUnit.media && activeUnit.media.length > 1 && (
                        <View className="absolute flex-row self-center space-x-1.5 bg-black/20 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/5" style={{ bottom: 20 }}>
                            {activeUnit.media.map((_: any, i: number) => (
                                <View
                                    key={i}
                                    className={`h-1.5 rounded-full ${i === activeIndex ? 'w-6 bg-surface' : 'w-1.5 bg-surface/40'}`}
                                />
                            ))}
                        </View>
                    )}
                </View>

                <View className="bg-surface -mt-8 rounded-t-[48px] px-6 pt-10">
                    {/* Badge & Title */}
                    <View className="items-center mb-10">
                        <View className="bg-primary/10 px-4 py-1.5 rounded-full mb-3 border border-primary/5">
                            <Typography variant="caption" weight="bold" className="text-primary text-[10px] uppercase tracking-widest">
                                {activeUnit.tahun} • {activeUnit.nomor_plat}
                            </Typography>
                        </View>
                        <Typography variant="h1" weight="bold" className="text-3xl tracking-tighter text-textMain text-center mb-2">
                            {activeUnit.merek} {activeUnit.model}
                        </Typography>

                    </View>

                    {/* Bento Specs Grid - PREMIUM DESIGN */}
                    <View className="flex-row justify-between mb-8">
                        <SpecCard icon={Calendar} label="Tahun" value={activeUnit.tahun} color="#3B82F6" />
                        <SpecCard icon={GaugeCircle} label="Kilometer" value={`${activeUnit.kilometer?.toLocaleString()} KM`} color="#F59E0B" />
                    </View>
                    <View className="flex-row justify-between mb-10">
                        <SpecCard icon={Settings} label="Transmisi" value={activeUnit.transmisi} color="#10B981" />
                        <SpecCard icon={Palette} label="Warna" value={activeUnit.warna} color="#6366F1" />
                    </View>

                    {/* Pengaturan Media Card */}
                    <View className="mb-10">
                        <View className="flex-row justify-between items-center mb-4">
                            <Typography variant="h3" weight="bold" className="text-textMain tracking-tight">Pengaturan Media</Typography>
                            <Typography variant="caption" className="text-textGray font-medium">
                                {activeUnit.media?.length || 0} File
                            </Typography>
                        </View>

                        <Card className="p-5 rounded-[32px] bg-surface border border-transparent shadow-sm">
                            {/* Action Buttons: Share & Upload */}
                            <View className="flex-row space-x-3 mb-4">
                                <Pressable
                                    onPress={handleShareGallery}
                                    className="flex-1 bg-emerald-500 py-3.5 px-4 rounded-2xl flex-row items-center justify-center border border-emerald-400/30 active:bg-emerald-600 shadow-sm"
                                >
                                    {shareSuccess ? (
                                        <CheckCircle2 size={18} color="white" />
                                    ) : (
                                        <Share2 size={18} color="white" />
                                    )}
                                    <Typography weight="bold" className="text-white text-xs ml-2">
                                        {shareSuccess ? 'Tersalin' : 'Bagikan Galeri'}
                                    </Typography>
                                </Pressable>

                                <Pressable
                                    onPress={handlePickMedia}
                                    disabled={uploadMediaAction.isPending}
                                    className="flex-1 bg-primary py-3.5 px-4 rounded-2xl flex-row items-center justify-center border border-primary/20 active:bg-primary/90 shadow-sm"
                                >
                                    {uploadMediaAction.isPending ? (
                                        <ActivityIndicator size="small" color="white" />
                                    ) : (
                                        <>
                                            <Plus size={18} color="white" />
                                            <Typography weight="bold" className="text-white text-xs ml-2">
                                                Tambah Gambar
                                            </Typography>
                                        </>
                                    )}
                                </Pressable>
                            </View>

                            {/* Thumbnails list with delete action */}
                            {activeUnit.media && activeUnit.media.length > 0 ? (
                                <View className="flex-row flex-wrap -m-1">
                                    {activeUnit.media.map((med: any, idx: number) => {
                                        const baseUrl = (FILE_URL || '').replace(/\/$/, '');
                                        const filePath = med.file_path.replace(/^\//, '');
                                        const fullUrl = `${baseUrl}/uploads/${filePath}`;
                                        return (
                                            <View key={med.id} className="w-1/3 p-1">
                                                <View className="bg-background rounded-2xl overflow-hidden h-24 relative border border-transparent">
                                                    {med.file_type === 'video' ? (
                                                        <Pressable onPress={() => setLightboxIndex(idx)} className="w-full h-full bg-black items-center justify-center">
                                                            <PlayCircle size={24} color="white" opacity={0.8} />
                                                        </Pressable>
                                                    ) : (
                                                        <Pressable onPress={() => setLightboxIndex(idx)} className="w-full h-full">
                                                            <Image source={{ uri: fullUrl }} className="w-full h-full" resizeMode="cover" />
                                                        </Pressable>
                                                    )}
                                                    {/* Delete Button on Thumbnail */}
                                                    <Pressable
                                                        onPress={() => setDeleteDialog({ visible: true, mediaId: med.id })}
                                                        className="absolute top-1.5 right-1.5 bg-red-600/90 w-7 h-7 rounded-xl items-center justify-center border border-white/20 shadow-md active:scale-95"
                                                    >
                                                        <Trash2 size={13} color="white" />
                                                    </Pressable>
                                                    {med.file_type === 'video' && (
                                                        <View className="absolute bottom-1.5 left-1.5 bg-black/60 px-1.5 py-0.5 rounded-md">
                                                            <Typography className="text-white text-[8px] font-bold">VIDEO</Typography>
                                                        </View>
                                                    )}
                                                </View>
                                            </View>
                                        );
                                    })}
                                </View>
                            ) : (
                                <View className="py-6 items-center bg-background rounded-2xl border border-dashed border-transparent">
                                    <ImageIcon size={32} color={themeColors.textGray} opacity={0.4} />
                                    <Typography className="text-textGray text-xs mt-2 italic">Belum ada foto/video unit ini</Typography>
                                </View>
                            )}
                        </Card>
                    </View>

                    {/* Extended Info Cards */}
                    <Typography variant="h3" weight="bold" className="mb-6 text-textMain tracking-tight">Data Teknis & Investasi</Typography>

                    <Card variant="outlined" className="p-0 border-transparent rounded-[32px] overflow-hidden bg-surface/30 mb-8">
                        <DetailRow icon={FileText} label="Kepemilikan" value={activeUnit.tipe_kepemilikan} />
                        <DetailRow icon={Palette} label="Nama Investor" value={activeUnit.nama_investor || 'TPM'} />
                        {Number(activeUnit.nominal_investor || 0) > 0 && (
                            <DetailRow icon={Wallet} label="Nominal Modal Investor" value={formatCurrency(activeUnit.nominal_investor)} />
                        )}
                        {(String(activeUnit.tipe_kepemilikan || '').toLowerCase() === 'investor' || !!activeUnit.nama_investor) && (
                            <DetailRow icon={Wallet} label="Bagi Hasil Investor" value={`${Number(activeUnit.persentase_investor || 0)}%`} />
                        )}
                        <DetailRow icon={Settings} label="Nomor Rangka" value={activeUnit.nomor_rangka} />
                        <DetailRow icon={Settings} label="Nomor Mesin" value={activeUnit.nomor_mesin} last />
                    </Card>

                    {/* Finance Breakdown Card */}
                    <Typography variant="h3" weight="bold" className="mb-6 text-textMain tracking-tight">Rincian Finansial</Typography>

                    <View className="bg-emerald-50/50 px-8 py-5 rounded-[36px] border border-emerald-100 items-center w-full mb-6">
                        <Typography variant="caption" className="text-emerald-600 font-bold uppercase tracking-[2px] mb-1 text-[10px]">Estimasi Modal Unit</Typography>
                        <Typography variant="h1" weight="bold" className="text-primary text-4xl">
                            {formatCurrency(Number(activeUnit.harga_beli || 0) + Number(activeUnit.total_biaya || 0) + Number(activeUnit.total_part_service || 0))}
                        </Typography>
                    </View>

                    <Card className="p-6 rounded-[36px] bg-surface border border-transparent shadow-xl shadow-black/5 mb-10">
                        <View className="flex-row justify-between items-center mb-5 pb-5 border-b border-transparent">
                            <View>
                                <Typography variant="caption" className="text-textGray mb-1">Harga Beli Awal</Typography>
                                <Typography variant="h3" weight="bold" className="text-textMain">{formatCurrency(activeUnit.harga_beli)}</Typography>
                            </View>
                            <View className="w-12 h-12 bg-emerald-50 rounded-2xl items-center justify-center">
                                <CircleDollarSign size={20} color="#10B981" />
                            </View>
                        </View>

                        {Number(activeUnit.nominal_investor || 0) > 0 && (
                            <View className="flex-row justify-between items-center mb-5 pb-5 border-b border-transparent">
                                <View>
                                    <Typography variant="caption" className="text-textGray mb-1">Nominal Modal Investor</Typography>
                                    <Typography variant="h3" weight="bold" className="text-indigo-600">{formatCurrency(activeUnit.nominal_investor)}</Typography>
                                </View>
                                <View className="w-12 h-12 bg-indigo-50 rounded-2xl items-center justify-center">
                                    <Wallet size={20} color="#4F46E5" />
                                </View>
                            </View>
                        )}

                        <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-transparent">
                            <View>
                                <Typography variant="caption" className="text-textGray mb-1">Total Biaya & Sparepart</Typography>
                                <Typography variant="h3" weight="bold" className="text-orange-500">{formatCurrency(Number(activeUnit.total_biaya || 0) + Number(activeUnit.total_part_service || 0))}</Typography>
                            </View>
                            <View className="w-12 h-12 bg-orange-50 rounded-2xl items-center justify-center">
                                <Settings size={20} color="#F97316" />
                            </View>
                        </View>

                        {/* Breakdown Biaya Lainnya */}
                        {activeUnit.biaya_lainnya?.length > 0 && (
                            <View className="mb-4 pb-4 border-b border-transparent">
                                <Typography className="text-textGray text-[10px] font-bold uppercase tracking-wider mb-2">Biaya Lainnya</Typography>
                                {activeUnit.biaya_lainnya.map((item: any, idx: number) => (
                                    <View key={idx} className="flex-row justify-between items-center py-1.5">
                                        <View className="flex-1 mr-3">
                                            <Typography className="text-textMain text-xs" numberOfLines={1}>{item.deskripsi}</Typography>
                                            <Typography className="text-textGray text-[9px]">{item.kategori}</Typography>
                                        </View>
                                        <Typography className="text-textMain text-xs font-bold">{formatCurrency(Number(item.jumlah || 0))}</Typography>
                                    </View>
                                ))}
                            </View>
                        )}

                        {/* Breakdown Part & Service */}
                        {activeUnit.part_services?.length > 0 && (
                            <View>
                                <Typography className="text-textGray text-[10px] font-bold uppercase tracking-wider mb-2">Sparepart / Service</Typography>
                                {activeUnit.part_services.map((item: any, idx: number) => (
                                    <View key={idx} className="flex-row justify-between items-center py-1.5">
                                        <View className="flex-1 mr-3">
                                            <Typography className="text-textMain text-xs" numberOfLines={1}>{item.deskripsi}</Typography>
                                            <Typography className="text-textGray text-[9px]">{item.tipe === 'part' ? 'Sparepart' : 'Service'} × {item.qty}</Typography>
                                        </View>
                                        <Typography className="text-textMain text-xs font-bold">{formatCurrency(Number(item.total || 0))}</Typography>
                                    </View>
                                ))}
                            </View>
                        )}

                        {(activeUnit.status?.toUpperCase() !== 'TERJUAL' || investorTerjualBelumCair) && (
                            <View className="flex-row justify-between items-center mb-5 pb-5 border-b border-transparent">
                                <View>
                                    <Typography variant="caption" className="text-textGray mb-1">Harga Jual Unit</Typography>
                                    <Typography variant="h3" weight="bold" className="text-emerald-600">{formatCurrency(Number(activeUnit.harga_jual || 0))}</Typography>
                                </View>
                                <View className="w-12 h-12 bg-emerald-50 rounded-2xl items-center justify-center">
                                    <Tag size={20} color="#10B981" />
                                </View>
                            </View>
                        )}

                        {activeUnit.status?.toUpperCase() === 'TERJUAL' && Number(activeUnit.harga_jual || 0) > 0 && (
                            <>
                                <View className="flex-row justify-between items-center">
                                    <View>
                                        <Typography variant="caption" className="text-blue-500 font-bold mb-1">Terjual Seharga</Typography>
                                        <Typography variant="h2" weight="bold" className="text-blue-600">{formatCurrency(activeUnit.harga_jual)}</Typography>
                                    </View>
                                    <View className="w-12 h-12 bg-blue-50 rounded-2xl items-center justify-center">
                                        <TrendingUp size={20} color="#2563EB" />
                                    </View>
                                </View>
                                
                                {activeTx && (
                                    <View className="bg-blue-50/30 p-4 rounded-2xl border border-blue-100/50 mt-4">
                                        <Typography className="text-blue-700 text-[10px] font-black uppercase tracking-wider mb-3">Detail Transaksi Penjualan</Typography>
                                        
                                        <View className="space-y-2">
                                            {activeTx.nomor_transaksi && (
                                                <View className="flex-row justify-between py-0.5">
                                                    <Typography className="text-textGray text-xs font-semibold">No. Transaksi</Typography>
                                                    <Typography className="text-textMain text-xs font-bold">{activeTx.nomor_transaksi}</Typography>
                                                </View>
                                            )}
                                            {activeTx.id && (
                                                <Button
                                                    title="Kwitansi PDF"
                                                    variant="outline"
                                                    className="mt-3"
                                                    onPress={async () => {
                                                        try {
                                                            await unduhFakturMobil(activeTx.id, activeTx.nomor_transaksi || String(activeTx.id));
                                                        } catch (e: any) {
                                                            appAlert('Gagal', e?.message || 'Faktur tidak bisa dibuat');
                                                        }
                                                    }}
                                                />
                                            )}
                                            {(activeTx.tanggal || activeTx.created_at) && (
                                                <View className="flex-row justify-between py-0.5">
                                                    <Typography className="text-textGray text-xs font-semibold">Tanggal Terjual</Typography>
                                                    <Typography className="text-textMain text-xs font-bold">{formatDate(activeTx.tanggal || activeTx.created_at)}</Typography>
                                                </View>
                                            )}
                                            {activeTx.nama_pembeli && (
                                                <View className="flex-row justify-between py-0.5">
                                                    <Typography className="text-textGray text-xs font-semibold">Pembeli</Typography>
                                                    <Typography className="text-textMain text-xs font-bold">{activeTx.nama_pembeli}</Typography>
                                                </View>
                                            )}
                                            {activeTx.metode_bayar && (
                                                <View className="flex-row justify-between py-0.5">
                                                    <Typography className="text-textGray text-xs font-semibold">Metode Pembayaran</Typography>
                                                    <Typography className="text-textMain text-xs font-bold uppercase">{activeTx.metode_bayar}</Typography>
                                                </View>
                                            )}
                                            {activeTx.status_bayar && (
                                                <View className="flex-row justify-between py-0.5">
                                                    <Typography className="text-textGray text-xs font-semibold">Status Pembayaran</Typography>
                                                    <Typography className={`text-xs font-bold uppercase ${
                                                        activeTx.status_bayar === 'LUNAS' ? 'text-emerald-600' :
                                                        activeTx.status_bayar === 'PARTIAL' ? 'text-amber-600' : 'text-rose-600'
                                                    }`}>{activeTx.status_bayar}</Typography>
                                                </View>
                                            )}
                                        </View>
                                    </View>
                                )}
                            </>
                        )}
                    </Card>

                    {/* PURCHASE Debt Section */}
                    {activeHutang && (
                        <View className="mb-10">
                            <Typography variant="h3" weight="bold" className="mb-6 text-textMain tracking-tight">Status Hutang Pembelian</Typography>
                            <Card className="p-0 rounded-[36px] overflow-hidden border-2 border-rose-200 bg-rose-50/30 shadow-xl shadow-rose-900/5">
                                {/* Header */}
                                <View className="bg-rose-500 px-6 py-4 flex-row items-center justify-between">
                                    <View className="flex-row items-center">
                                        <Wallet size={18} color="white" />
                                        <Typography weight="bold" className="text-white ml-2 uppercase tracking-wider text-xs">Hutang Belum Lunas</Typography>
                                    </View>
                                    <View className="bg-surface/20 px-3 py-1 rounded-full">
                                        <Typography className="text-white text-xs font-bold">{activeHutang.nomor_hutang}</Typography>
                                    </View>
                                </View>

                                {/* Debt Info */}
                                <View className="p-6">
                                    <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-rose-100">
                                        <Typography className="text-textGray">Harga Beli</Typography>
                                        <Typography weight="bold" className="text-textMain">{formatCurrency(activeHutang.nominal_hutang)}</Typography>
                                    </View>
                                    <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-rose-100">
                                        <Typography className="text-textGray">Total Terbayar</Typography>
                                        <Typography weight="bold" className="text-emerald-600">{formatCurrency(activeHutang.total_dibayar)}</Typography>
                                    </View>
                                    <View className="flex-row justify-between items-center mb-6">
                                        <Typography className="text-textGray">Sisa Hutang</Typography>
                                        <Typography variant="h3" weight="bold" className="text-red-500">{formatCurrency(activeHutang.sisa_hutang)}</Typography>
                                    </View>

                                    <Button
                                        title="Pelunasan Hutang Unit"
                                        onPress={() => setHutangModalVisible(true)}
                                        className="rounded-2xl h-14 bg-rose-600 mb-0 shadow-lg shadow-rose-900/20"
                                        icon={<TrendingUp size={20} color="white" />}
                                    />
                                </View>
                            </Card>
                        </View>
                    )}

                    {/* BOOKING Payment Section */}
                    {isBooking && activeTx && (
                        <View className="mb-10">
                            <Typography variant="h3" weight="bold" className="mb-6 text-textMain tracking-tight">Status Booking</Typography>
                            <Card className="p-0 rounded-[36px] overflow-hidden border-2 border-amber-200 bg-amber-50/30 shadow-xl shadow-amber-900/5">
                                {/* Header */}
                                <View className="bg-amber-500 px-6 py-4 flex-row items-center justify-between">
                                    <View className="flex-row items-center">
                                        <Clock size={18} color="white" />
                                        <Typography weight="bold" className="text-white ml-2 uppercase tracking-wider text-xs">Menunggu Pelunasan</Typography>
                                    </View>
                                    <View className="bg-surface/20 px-3 py-1 rounded-full">
                                        <Typography className="text-white text-xs font-bold">{activeTx.nomor_transaksi}</Typography>
                                    </View>
                                </View>

                                {/* Payment Info */}
                                <View className="p-6">
                                    {(activeTx.tanggal || activeTx.created_at) && (
                                        <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                            <Typography className="text-textGray">Tanggal Booking</Typography>
                                            <Typography weight="bold" className="text-textMain">{formatDate(activeTx.tanggal || activeTx.created_at)}</Typography>
                                        </View>
                                    )}
                                    <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                        <Typography className="text-textGray">Pembeli</Typography>
                                        <Typography weight="bold" className="text-textMain">{activeTx.nama_pembeli}</Typography>
                                    </View>
                                    <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                        <Typography className="text-textGray">Harga Jual</Typography>
                                        <Typography weight="bold" className="text-textMain">{formatCurrency(activeTx.harga_jual)}</Typography>
                                    </View>
                                    <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                        <Typography className="text-textGray">DP Terbayar</Typography>
                                        <Typography weight="bold" className="text-emerald-600">{formatCurrency(activeTx.dp)}</Typography>
                                    </View>
                                    {activeTx.metode_bayar && (
                                        <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                            <Typography className="text-textGray">Metode Bayar DP</Typography>
                                            <Typography weight="bold" className="text-textMain uppercase">{activeTx.metode_bayar}</Typography>
                                        </View>
                                    )}
                                    {activeTx.status_bayar && (
                                        <View className="flex-row justify-between items-center mb-4 pb-4 border-b border-amber-100">
                                            <Typography className="text-textGray">Status Pembayaran</Typography>
                                            <Typography weight="bold" className={`uppercase ${
                                                activeTx.status_bayar === 'LUNAS' ? 'text-emerald-600' :
                                                activeTx.status_bayar === 'PARTIAL' ? 'text-amber-600' : 'text-rose-600'
                                            }`}>{activeTx.status_bayar}</Typography>
                                        </View>
                                    )}
                                    <View className="flex-row justify-between items-center mb-6">
                                        <Typography className="text-textGray">Sisa Bayar</Typography>
                                        <Typography variant="h3" weight="bold" className="text-red-500">{formatCurrency(activeTx.sisa_bayar)}</Typography>
                                    </View>

                                    <Pressable
                                        onPress={() => {
                                            setHargaJualInput(String(Number(activeTx.harga_jual || 0)));
                                            setHargaJualError(null);
                                            setHargaModalVisible(true);
                                        }}
                                        className="flex-row items-center justify-center py-3 rounded-2xl border-2 border-amber-300 mb-6"
                                    >
                                        <Typography weight="bold" className="text-amber-700">Ubah Harga Jual</Typography>
                                    </Pressable>

                                    <View className="bg-surface/50 border border-amber-200 py-4 rounded-2xl items-center mb-6">
                                        <Info size={18} color="#D97706" />
                                        <Typography weight="bold" className="text-amber-700 text-xs ml-2 text-center px-4">Pastikan nominal yang diterima sesuai dengan sisa pelunasan</Typography>
                                    </View>

                                    {activeTx.piutang_id && (
                                        <Button
                                            title="Pelunasan / Bayar Cicilan"
                                            onPress={() => setPaymentModalVisible(true)}
                                            className="rounded-2xl h-14 bg-emerald-600 mb-3 shadow-lg shadow-emerald-900/20"
                                            icon={<TrendingUp size={20} color="white" />}
                                        />
                                    )}

                                    {/* Cancel Booking Button */}
                                    <Pressable
                                        onPress={() => {
                                            setCancelPenalti('');
                                            setCancelAlasan('');
                                            setRefundSplits([{ metode: 'TUNAI', nominal: String(activeTx.dp) }]);
                                            setCancelSuccess(false);
                                            setCancelRefundMode('HUTANG');
                                            setCancelRefundKas('KAS_UNIT_MOBIL');
                                            setShowCancelModal(true);
                                        }}
                                        className="bg-surface flex-row items-center justify-center py-4 rounded-2xl border-2 border-red-200"
                                    >
                                        <Ban size={18} color="#EF4444" />
                                        <Typography weight="bold" className="text-red-500 text-base ml-2">Batalkan Booking</Typography>
                                    </Pressable>
                                </View>
                            </Card>
                        </View>
                    )}

                    {/* Pembatalan penjualan LUNAS (refund langsung atau hutang) */}
                    {!isBooking && activeTx?.status_bayar === 'LUNAS' && (
                        <Pressable
                            onPress={() => {
                                setCancelSaleAlasan('');
                                setCancelSaleMode('LANGSUNG');
                                setCancelSaleKas('KAS_UNIT_MOBIL');
                                setCancelSaleError(null);
                                setShowCancelSaleModal(true);
                            }}
                            className="bg-surface flex-row items-center justify-center py-4 rounded-2xl border-2 border-red-200 mb-6"
                        >
                            <Ban size={18} color="#EF4444" />
                            <Typography weight="bold" className="text-red-500 text-base ml-2">Batalkan Penjualan</Typography>
                        </Pressable>
                    )}

                    {/* Related Workshop Transactions */}
                    {activeUnit && <RelatedBengkelTransactions mobil_id={activeUnit.id} onClose={onClose} />}

                    {/* Notes Section with Style */}
                    {activeUnit.catatan && (
                        <View className="mb-10">
                            <Typography variant="h3" weight="bold" className="mb-4 text-textMain">Catatan Unit</Typography>
                            <View className="bg-orange-50/50 p-6 rounded-[32px] border border-orange-100 border-dashed">
                                <Typography variant="body1" className="text-orange-900 leading-relaxed italic opacity-80">
                                    "{activeUnit.catatan}"
                                </Typography>
                            </View>
                        </View>
                    )}

                    {/* Primary Support Action */}
                    <View className="flex-row space-x-3 mb-6">
                        {activeUnit.status?.toUpperCase() === 'TERSEDIA' && (
                            <Pressable
                                onPress={() => onSell?.(activeUnit)}
                                className="flex-1 bg-emerald-600 flex-row items-center justify-center py-5 rounded-[28px] shadow-2xl shadow-emerald-900/20"
                            >
                                <CircleDollarSign size={20} color="white" />
                                <Typography weight="bold" className="text-white text-lg ml-3">Jual Unit</Typography>
                            </Pressable>
                        )}
                        {activeUnit.status?.toUpperCase() !== 'TERJUAL' && (
                            <Pressable
                                onPress={onEdit}
                                className={`flex-1 bg-primary flex-row items-center justify-center py-5 rounded-[28px] shadow-2xl shadow-primary/40 ${!(activeUnit.status?.toLowerCase() === 'tersedia' || activeUnit.status?.toLowerCase() === 'booking') ? 'w-full' : ''}`}
                            >
                                <Edit size={20} color="white" />
                                <Typography weight="bold" className="text-white text-lg ml-3">Edit Data</Typography>
                            </Pressable>
                        )}

                        {activeUnit.status?.toUpperCase() === 'TERJUAL' && (
                            <Pressable
                                onPress={handleShareReceipt}
                                className="flex-1 bg-blue-600 flex-row items-center justify-center py-5 rounded-[28px] shadow-2xl shadow-blue-900/20 w-full"
                            >
                                <Share2 size={20} color="white" />
                                <Typography weight="bold" className="text-white text-lg ml-3">Bagikan Faktur</Typography>
                            </Pressable>
                        )}
                    </View>

                    {/* Extra Bottom Padding */}
                    <View className="h-10" />
                </View>
            </ContentWrapper>

            <AlertDialog
                visible={deleteDialog.visible}
                type="confirm"
                variant="error"
                title="Hapus Media"
                message="Apakah Anda yakin ingin menghapus media ini? Tindakan ini tidak dapat dibatalkan."
                confirmText="Hapus"
                cancelText="Batal"
                loading={deleteMediaAction.isPending}
                onClose={() => setDeleteDialog({ visible: false, mediaId: null })}
                onConfirm={confirmDeleteMedia}
            />

            {/* Image & Video Lightbox Modal with Slide */}
            <Modal
                visible={lightboxIndex !== null}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setLightboxIndex(null)}
            >
                {(() => {
                    const currentMedia = (lightboxIndex !== null && activeUnit.media && activeUnit.media[lightboxIndex])
                        ? activeUnit.media[lightboxIndex]
                        : null;
                    const baseUrl = (FILE_URL || '').replace(/\/$/, '');
                    const mediaUrl = currentMedia
                        ? `${baseUrl}/uploads/${currentMedia.file_path.replace(/^\//, '')}`
                        : '';

                    return (
                        <View
                            className="flex-1 bg-black/95 justify-center items-center relative"
                            onTouchStart={(e) => {
                                touchStartX.current = e.nativeEvent.pageX;
                            }}
                            onTouchEnd={(e) => {
                                const deltaX = e.nativeEvent.pageX - touchStartX.current;
                                if (deltaX < -50) {
                                    setLightboxIndex((prev) =>
                                        prev !== null && prev < (activeUnit.media?.length || 0) - 1 ? prev + 1 : prev
                                    );
                                } else if (deltaX > 50) {
                                    setLightboxIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
                                }
                            }}
                        >
                            {/* Header Controls */}
                            <View className="absolute top-12 left-6 right-6 z-50 flex-row justify-between items-center">
                                <View className="bg-surface/10 px-4 py-2 rounded-full border border-white/20">
                                    <Typography className="text-white text-xs font-bold">
                                        {((lightboxIndex ?? 0) + 1)} / {activeUnit.media?.length || 0}
                                    </Typography>
                                </View>
                                <Pressable
                                    onPress={() => setLightboxIndex(null)}
                                    className="w-12 h-12 bg-surface/10 rounded-full items-center justify-center border border-white/20 active:bg-surface/20"
                                >
                                    <X size={24} color="white" />
                                </Pressable>
                            </View>

                            {/* Main Active Media View */}
                            {currentMedia && (
                                <View style={{ width, height }} className="items-center justify-center p-4">
                                    {currentMedia.file_type === 'video' ? (
                                        <View style={{ width: width - 32, height: height * 0.7 }} className="bg-black rounded-2xl overflow-hidden">
                                            <Video
                                                key={`vid-${currentMedia.id}`}
                                                source={{ uri: mediaUrl }}
                                                rate={1.0}
                                                volume={1.0}
                                                isMuted={false}
                                                resizeMode={ResizeMode.CONTAIN}
                                                shouldPlay={true}
                                                useNativeControls
                                                style={{ width: '100%', height: '100%' }}
                                            />
                                        </View>
                                    ) : (
                                        <Image
                                            key={`img-${currentMedia.id}`}
                                            source={{ uri: mediaUrl }}
                                            style={{ width: width - 32, height: height * 0.75 }}
                                            resizeMode="contain"
                                        />
                                    )}
                                </View>
                            )}

                            {/* Navigation Buttons (Left / Right Arrow) */}
                            {activeUnit.media && activeUnit.media.length > 1 && (
                                <>
                                    {(lightboxIndex ?? 0) > 0 && (
                                        <Pressable
                                            onPress={() => setLightboxIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))}
                                            hitSlop={{ top: 25, bottom: 25, left: 25, right: 25 }}
                                            style={{ zIndex: 99, elevation: 10 }}
                                            className="absolute left-4 w-12 h-12 bg-surface/20 rounded-full items-center justify-center border border-white/30 active:bg-surface/40 shadow-lg cursor-pointer"
                                        >
                                            <ChevronLeft size={28} color="white" />
                                        </Pressable>
                                    )}
                                    {(lightboxIndex ?? 0) < activeUnit.media.length - 1 && (
                                        <Pressable
                                            onPress={() => setLightboxIndex((prev) => (prev !== null && prev < activeUnit.media.length - 1 ? prev + 1 : prev))}
                                            hitSlop={{ top: 25, bottom: 25, left: 25, right: 25 }}
                                            style={{ zIndex: 99, elevation: 10 }}
                                            className="absolute right-4 w-12 h-12 bg-surface/20 rounded-full items-center justify-center border border-white/30 active:bg-surface/40 shadow-lg cursor-pointer"
                                        >
                                            <ChevronRight size={28} color="white" />
                                        </Pressable>
                                    )}
                                </>
                            )}

                            <View className="absolute bottom-10 z-10 pointer-events-none">
                                <Typography className="text-white/50 text-xs font-bold uppercase tracking-widest text-center">
                                    Geser atau gunakan panah (← →) / keyboard untuk media lain
                                </Typography>
                            </View>
                        </View>
                    );
                })()}
            </Modal>


            {/* Cancel Sale Modal (penjualan LUNAS) */}
            <Modal visible={showCancelSaleModal} transparent animationType="slide" statusBarTranslucent onRequestClose={() => setShowCancelSaleModal(false)}>
                <View className="flex-1 bg-black/50 justify-end">
                    <Pressable className="absolute inset-0" onPress={() => setShowCancelSaleModal(false)} />
                    <View className="bg-surface rounded-t-[36px] px-6 pt-8 pb-10">
                        <Typography variant="h2" weight="bold" className="text-red-600">Batalkan Penjualan</Typography>
                        <Typography variant="caption" className="text-textGray mt-1 mb-5">{activeTx?.nomor_transaksi}</Typography>

                        <Typography className="text-textGray text-sm mb-5 leading-relaxed">
                            Unit kembali ke stok TERSEDIA dan jurnal penjualan dibalik. Nota perbaikan unit tidak dibatalkan: sparepart yang sudah terpakai dan biaya bengkel tetap menjadi modal unit. Pilih cara pengembalian uang pembeli.
                        </Typography>

                        <Typography weight="bold" className="text-textMain mb-2">Pengembalian Dana</Typography>
                        <View className="flex-row mb-3">
                            {([
                                { key: 'HUTANG', label: 'Tidak Langsung', desc: 'Masuk hutang, dilunasi dari menu Hutang' },
                                { key: 'LANGSUNG', label: 'Langsung', desc: 'Dikembalikan sekarang dari kas' },
                            ] as const).map((opt) => {
                                const active = cancelSaleMode === opt.key;
                                return (
                                    <Pressable
                                        key={opt.key}
                                        onPress={() => setCancelSaleMode(opt.key)}
                                        className={`flex-1 p-3 rounded-2xl border mr-2 ${active ? 'bg-blue-50 border-blue-300' : 'bg-background border-transparent'}`}
                                    >
                                        <Typography weight="bold" className={`text-xs ${active ? 'text-primary' : 'text-textGray'}`}>{opt.label}</Typography>
                                        <Typography className="text-textGray text-[10px] mt-1">{opt.desc}</Typography>
                                    </Pressable>
                                );
                            })}
                        </View>

                        {cancelSaleMode === 'LANGSUNG' && (
                            <View className="mb-3">
                                <Typography className="text-textGray text-[10px] font-bold uppercase mb-2">Dikembalikan dari</Typography>
                                {REFUND_KAS_OPTIONS.map((opt) => {
                                    const active = cancelSaleKas === opt.key;
                                    return (
                                        <Pressable
                                            key={opt.key}
                                            onPress={() => setCancelSaleKas(opt.key)}
                                            className={`flex-row items-center p-3 rounded-xl border mb-2 ${active ? 'bg-emerald-50 border-emerald-300' : 'bg-background border-transparent'}`}
                                        >
                                            <View className={`w-4 h-4 rounded-full border mr-3 ${active ? 'bg-emerald-500 border-emerald-500' : 'border-border'}`} />
                                            <Typography weight="bold" className="text-xs text-textMain">{opt.label}</Typography>
                                        </Pressable>
                                    );
                                })}
                            </View>
                        )}

                        <Typography weight="bold" className="text-textMain mb-2">Alasan (opsional)</Typography>
                        <TextInput
                            value={cancelSaleAlasan}
                            onChangeText={setCancelSaleAlasan}
                            placeholder="Contoh: pembeli membatalkan pembelian"
                            placeholderTextColor={themeColors.textGray}
                            multiline
                            className="bg-background rounded-2xl px-4 py-3 text-sm text-textMain mb-4"
                        />

                        {cancelSaleError && (
                            <Typography className="text-red-600 text-xs mb-3">{cancelSaleError}</Typography>
                        )}

                        <Pressable
                            disabled={cancelSaleMutation.isPending || !activeTx}
                            onPress={() => {
                                if (!activeTx) return;
                                const kasOpt = REFUND_KAS_OPTIONS.find((o) => o.key === cancelSaleKas);
                                setCancelSaleError(null);
                                cancelSaleMutation.mutate(
                                    {
                                        id: activeTx.id,
                                        data: {
                                            alasan: cancelSaleAlasan,
                                            refund_mode: cancelSaleMode,
                                            refund_kas: cancelSaleMode === 'LANGSUNG' && kasOpt
                                                ? { metode: kasOpt.metode, kas_jenis: kasOpt.key }
                                                : undefined,
                                        },
                                    },
                                    {
                                        onSuccess: () => {
                                            setShowCancelSaleModal(false);
                                            appAlert('Berhasil', 'Penjualan berhasil dibatalkan');
                                        },
                                        onError: (err: any) => {
                                            const detail = err?.response?.data?.detail;
                                            setCancelSaleError(typeof detail === 'string' ? detail : 'Gagal membatalkan penjualan');
                                        },
                                    },
                                );
                            }}
                            className={`py-5 rounded-2xl items-center ${(cancelSaleMutation.isPending || !activeTx) ? 'bg-border' : 'bg-red-600'}`}
                        >
                            <Typography weight="bold" className="text-white">
                                {cancelSaleMutation.isPending ? 'Memproses...' : 'Ya, Batalkan Penjualan'}
                            </Typography>
                        </Pressable>
                    </View>
                </View>
            </Modal>

            {/* Cancel Booking Modal */}
            <Modal
                visible={showCancelModal}
                transparent={true}
                animationType="slide"
                onRequestClose={() => setShowCancelModal(false)}
            >
                <View className="flex-1 bg-black/60 justify-end">
                    <View className="bg-surface rounded-t-[36px] px-6 pt-8 pb-10">
                        {/* Modal Header */}
                        <View className="flex-row justify-between items-center mb-6">
                            <View>
                                <Typography variant="h2" weight="bold" className="text-red-600">Batalkan Booking</Typography>
                                <Typography variant="caption" className="text-textGray mt-1">{activeTx?.nomor_transaksi}</Typography>
                            </View>
                            <Pressable
                                onPress={() => {
                                    setShowCancelModal(false);
                                    setCancelSuccess(false);
                                }}
                                className="w-10 h-10 bg-background rounded-2xl items-center justify-center"
                            >
                                <X size={18} color={themeColors.textGray} />
                            </Pressable>
                        </View>

                        {!activeTx && !cancelSuccess ? (
                            <View className="items-center py-20">
                                <ActivityIndicator size="large" color="#EF4444" />
                                <Typography className="text-textGray mt-6 text-center px-10">
                                    Mengambil data transaksi...{'\n'}Silakan tunggu sebentar.
                                </Typography>
                            </View>
                        ) : cancelSuccess ? (
                            <View className="items-center py-8">
                                <View className="w-20 h-20 bg-red-100 rounded-full items-center justify-center mb-4">
                                    <Ban size={40} color="#EF4444" />
                                </View>
                                <Typography variant="h3" weight="bold" className="text-red-600 mb-2">Booking Dibatalkan</Typography>
                                <Typography className="text-textGray text-center">Mobil kembali ke status TERSEDIA</Typography>
                                <Pressable
                                    onPress={() => {
                                        setShowCancelModal(false);
                                        setCancelSuccess(false);
                                    }}
                                    className="mt-6 bg-textMain px-8 py-4 rounded-2xl"
                                >
                                    <Typography weight="bold" className="text-white">Tutup</Typography>
                                </Pressable>
                            </View>
                        ) : (
                            <View className="h-full max-h-[600px]">
                                {cancelError && (
                                    <View className="bg-red-50 p-4 rounded-xl mb-4 border border-red-200">
                                        <Typography className="text-red-600 text-sm">{cancelError}</Typography>
                                    </View>
                                )}
                                <ScrollView showsVerticalScrollIndicator={false} className="flex-1 pb-4">
                                    {/* Warning Card */}
                                    <View className="bg-red-50 p-5 rounded-2xl mb-6 border border-red-100 flex-row items-start">
                                        <AlertTriangle size={20} color="#EF4444" />
                                        <View className="ml-3 flex-1">
                                            <Typography weight="bold" className="text-red-600 mb-1">Perhatian</Typography>
                                            <Typography variant="caption" className="text-red-500 leading-relaxed">Pembatalan akan mengembalikan mobil ke status TERSEDIA. Anda bisa menentukan penalti dari DP yang sudah dibayar.</Typography>
                                        </View>
                                    </View>

                                {/* DP Summary */}
                                <View className="bg-amber-50 p-5 rounded-2xl mb-6 border border-amber-100">
                                    <Typography variant="caption" className="text-amber-500 font-bold uppercase tracking-wider text-[10px] mb-1">DP yang sudah dibayar</Typography>
                                    <Typography variant="h2" weight="bold" className="text-amber-600">{formatCurrency(activeTx?.dp || 0)}</Typography>
                                </View>

                                {/* Penalty Input */}
                                <View className="mb-5">
                                    <Typography weight="bold" className="text-textMain mb-2">Penalti Pembatalan</Typography>
                                    <TextInput
                                        className="bg-background border border-transparent rounded-2xl px-5 py-4 text-lg font-bold text-textMain"
                                        value={formatNumber(cancelPenalti)}
                                        onChangeText={(val) => {
                                            const cleanVal = String(parseNumber(val));
                                            setCancelPenalti(cleanVal);
                                            // Reset refund splits to use new calculated amount if not in split mode
                                            if (!useRefundSplit) {
                                                const dp = parseFloat(String(activeTx?.dp || 0));
                                                const refundVal = Math.max(0, dp - parseFloat(cleanVal));
                                                setRefundSplits([{ metode: refundSplits[0]?.metode || 'TUNAI', nominal: String(refundVal) }]);
                                            }
                                        }}
                                        keyboardType="numeric"
                                        placeholder="0"
                                    />
                                    <Typography variant="caption" className="text-textGray mt-2">Maks: {formatCurrency(activeTx?.dp || 0)}</Typography>
                                </View>

                                {/* Refund Preview */}
                                {(() => {
                                    const dp = parseFloat(String(activeTx?.dp || 0));
                                    const penaltiVal = parseFloat(cancelPenalti) || 0;
                                    const refundVal = Math.max(0, dp - penaltiVal);
                                    return (
                                        <View className="bg-background p-5 rounded-2xl mb-5 border border-transparent">
                                            <Typography variant="caption" className="text-textGray font-bold uppercase tracking-wider text-[10px] mb-3">Rincian Pembatalan</Typography>
                                            <View className="flex-row justify-between items-center mb-2">
                                                <Typography className="text-textGray">DP Terbayar</Typography>
                                                <Typography weight="bold" className="text-textMain">{formatCurrency(dp)}</Typography>
                                            </View>
                                            <View className="flex-row justify-between items-center mb-2">
                                                <Typography className="text-red-500">Penalti</Typography>
                                                <Typography weight="bold" className="text-red-500">- {formatCurrency(penaltiVal)}</Typography>
                                            </View>
                                            {penaltiVal > 0 && (
                                                <View className="flex-row justify-between items-center mb-2">
                                                    <Typography className="text-amber-600">Pendapatan Penalti</Typography>
                                                    <Typography weight="bold" className="text-amber-600">+ {formatCurrency(penaltiVal)}</Typography>
                                                </View>
                                            )}
                                            <View className="border-t border-transparent mt-2 pt-3 flex-row justify-between items-center">
                                                <View className="flex-row items-center">
                                                    <ArrowDownLeft size={16} color="#10B981" />
                                                    <Typography weight="bold" className="text-emerald-600 ml-1">
                                                        {refundVal > 0 ? (cancelRefundMode === 'LANGSUNG' ? 'Refund Langsung' : 'Sisa DP (Hutang Refund)') : 'Refund ke Pembeli'}
                                                    </Typography>
                                                </View>
                                                <Typography variant="h3" weight="bold" className="text-emerald-600">{formatCurrency(refundVal)}</Typography>
                                            </View>
                                        </View>
                                    );
                                })()}

                                {/* Pengembalian dana: langsung (kas keluar sekarang) atau tidak langsung (hutang) */}
                                {(parseFloat(String(activeTx?.dp || 0)) - (parseNumber(cancelPenalti) || 0)) > 0 && (
                                    <View className="mb-5">
                                        <Typography weight="bold" className="text-textMain mb-2">Pengembalian Dana</Typography>
                                        <View className="flex-row mb-3">
                                            {([
                                                { key: 'HUTANG', label: 'Tidak Langsung', desc: 'Masuk hutang, dilunasi dari menu Hutang' },
                                                { key: 'LANGSUNG', label: 'Langsung', desc: 'Dibayar sekarang dari kas' },
                                            ] as const).map((opt) => {
                                                const active = cancelRefundMode === opt.key;
                                                return (
                                                    <Pressable
                                                        key={opt.key}
                                                        onPress={() => setCancelRefundMode(opt.key)}
                                                        className={`flex-1 p-3 rounded-2xl border mr-2 ${active ? 'bg-blue-50 border-blue-300' : 'bg-background border-transparent'}`}
                                                    >
                                                        <Typography weight="bold" className={`text-xs ${active ? 'text-primary' : 'text-textGray'}`}>{opt.label}</Typography>
                                                        <Typography className="text-textGray text-[10px] mt-1">{opt.desc}</Typography>
                                                    </Pressable>
                                                );
                                            })}
                                        </View>

                                        {cancelRefundMode === 'LANGSUNG' && (
                                            <View className="mb-2">
                                                <Typography className="text-textGray text-[10px] font-bold uppercase mb-2">Dibayar dari</Typography>
                                                {REFUND_KAS_OPTIONS.map((opt) => {
                                                    const active = cancelRefundKas === opt.key;
                                                    return (
                                                        <Pressable
                                                            key={opt.key}
                                                            onPress={() => setCancelRefundKas(opt.key)}
                                                            className={`flex-row items-center p-3 rounded-xl border mb-2 ${active ? 'bg-emerald-50 border-emerald-300' : 'bg-background border-transparent'}`}
                                                        >
                                                            <View className={`w-4 h-4 rounded-full border mr-3 ${active ? 'bg-emerald-500 border-emerald-500' : 'border-border'}`} />
                                                            <Typography weight="bold" className="text-xs text-textMain">{opt.label}</Typography>
                                                        </Pressable>
                                                    );
                                                })}
                                            </View>
                                        )}

                                        <Typography variant="caption" className="text-textGray leading-relaxed">
                                            {cancelRefundMode === 'LANGSUNG'
                                                ? 'Refund langsung dicatat sebagai kas keluar saat pembatalan.'
                                                : 'Sisa DP dicatat sebagai hutang di menu Hutang. Kas tidak keluar saat pembatalan; refund dibayar dari menu Hutang.'}
                                        </Typography>
                                    </View>
                                )}

                                {/* Reason */}
                                <View className="mb-8">
                                    <Typography weight="bold" className="text-textMain mb-2">Alasan Pembatalan (opsional)</Typography>
                                    <TextInput
                                        className="bg-background border border-transparent rounded-2xl px-5 py-4 text-base text-textMain"
                                        value={cancelAlasan}
                                        onChangeText={setCancelAlasan}
                                        placeholder="Contoh: Pembeli mengundurkan diri"
                                        multiline
                                        numberOfLines={3}
                                        textAlignVertical="top"
                                        style={{ minHeight: 80 }}
                                    />
                                </View>
                                </ScrollView>

                                {/* Submit Button - Fixed at bottom */}
                                <View className="pt-6 border-t border-transparent mt-2">
                                    {isConfirmingCancel && (
                                        <View className="bg-red-50 p-5 rounded-2xl mb-4 border border-red-100">
                                            <View className="flex-row items-center mb-2">
                                                <AlertTriangle size={18} color="#EF4444" />
                                                <Typography weight="bold" className="text-red-600 ml-2">Konfirmasi Terakhir</Typography>
                                            </View>
                                            <Typography variant="caption" className="text-red-500 leading-relaxed">
                                                Anda akan membatalkan booking ini dengan penalti {formatCurrency(parseNumber(cancelPenalti))}. 
                                                Tindakan ini tidak dapat dibatalkan.
                                            </Typography>
                                            <TouchableOpacity 
                                                onPress={() => setIsConfirmingCancel(false)}
                                                className="mt-3"
                                            >
                                                <Typography weight="bold" className="text-textGray text-xs">Ubah rincian pembatalan</Typography>
                                            </TouchableOpacity>
                                        </View>
                                    )}

                                    <TouchableOpacity
                                        disabled={cancelMutation.isPending || !activeTx}
                                        onPress={() => {
                                            try {
                                                if (!activeTx) {
                                                    const msg = 'Data transaksi booking tidak ditemukan. Silakan refresh halaman.';
                                                    setCancelError(msg);
                                                    appAlert('Error', msg);
                                                    return;
                                                }

                                                const penaltiVal = parseNumber(cancelPenalti) || 0;
                                                const refundNominal = Math.max(0, parseFloat(String(activeTx.dp || 0)) - penaltiVal);

                                                setCancelError(null);

                                                if (!isConfirmingCancel) {
                                                    setIsConfirmingCancel(true);
                                                } else {
                                                    cancelMutation.mutate(
                                                        {
                                                            id: activeTx.id,
                                                            data: {
                                                                penalti: penaltiVal,
                                                                alasan: cancelAlasan,
                                                                refund_mode: cancelRefundMode,
                                                                refund_payments: cancelRefundMode === 'LANGSUNG' && refundNominal > 0
                                                                    ? [{
                                                                        metode: REFUND_KAS_OPTIONS.find((o) => o.key === cancelRefundKas)?.metode || 'TUNAI',
                                                                        kas_jenis: cancelRefundKas,
                                                                        nominal: refundNominal,
                                                                    }]
                                                                    : [],
                                                            },
                                                        },
                                                        {
                                                            onSuccess: () => {
                                                                setCancelSuccess(true);
                                                                setIsConfirmingCancel(false);
                                                            },
                                                            onError: (err: any) => {
                                                                const detail = err?.response?.data?.detail;
                                                                const errorMsg = typeof detail === 'string' ? detail : (detail?.message || JSON.stringify(detail) || 'Gagal membatalkan booking');
                                                                setCancelError(errorMsg);
                                                                appAlert('Error', errorMsg);
                                                            },
                                                        },
                                                    );
                                                }
                                            } catch (e: any) {
                                                console.error('[Cancel Error]:', e);
                                                setCancelError(`Terjadi kesalahan sistem: ${e.message || 'Unknown error'}`);
                                            }
                                        }}
                                        className={`flex-row items-center justify-center py-5 rounded-2xl shadow-lg ${(cancelMutation.isPending || !activeTx) ? 'bg-border' : 'bg-red-600 shadow-red-900/20'}`}
                                    >
                                        {cancelMutation.isPending ? (
                                            <ActivityIndicator size="small" color="white" />
                                        ) : (
                                            <>
                                                {isConfirmingCancel ? <CheckCircle2 size={20} color="white" /> : <Ban size={20} color="white" />}
                                                <Typography weight="bold" className="text-white text-base ml-2">
                                                    {isConfirmingCancel ? 'Ya, Batalkan Booking Sekarang' : 'Proses Pembatalan'}
                                                </Typography>
                                            </>
                                        )}
                                    </TouchableOpacity>
                                </View>
                            </View>
                        )}
                    </View>
                </View>
            </Modal>


            {/* Ubah Harga Jual Modal */}
            <Modal
                visible={hargaModalVisible}
                transparent
                animationType="slide"
                onRequestClose={() => setHargaModalVisible(false)}
            >
                <View className="flex-1 bg-black/60 justify-end">
                    <View className="bg-surface rounded-t-[36px] px-6 pt-8 pb-10">
                        <View className="flex-row justify-between items-center mb-6">
                            <View>
                                <Typography variant="h2" weight="bold" className="text-textMain">Ubah Harga Jual</Typography>
                                <Typography variant="caption" className="text-textGray mt-1">{activeTx?.nomor_transaksi}</Typography>
                            </View>
                            <Pressable
                                onPress={() => setHargaModalVisible(false)}
                                className="w-10 h-10 bg-background rounded-2xl items-center justify-center"
                            >
                                <X size={18} color={themeColors.textGray} />
                            </Pressable>
                        </View>

                        {hargaJualError && (
                            <View className="bg-red-50 p-4 rounded-xl mb-4 border border-red-200">
                                <Typography className="text-red-600 text-sm">{hargaJualError}</Typography>
                            </View>
                        )}

                        <View className="bg-amber-50 p-5 rounded-2xl mb-6 border border-amber-100">
                            <Typography variant="caption" className="text-amber-500 font-bold uppercase tracking-wider text-[10px] mb-1">Harga jual saat ini</Typography>
                            <Typography variant="h3" weight="bold" className="text-amber-600">{formatCurrency(activeTx?.harga_jual || 0)}</Typography>
                            <Typography variant="caption" className="text-amber-500 mt-2">
                                DP terbayar {formatCurrency(activeTx?.dp || 0)} · sisa {formatCurrency(activeTx?.sisa_bayar || 0)}
                            </Typography>
                        </View>

                        <Typography weight="bold" className="text-textMain mb-2">Harga Jual Baru</Typography>
                        <TextInput
                            className="bg-background border border-transparent rounded-2xl px-5 py-4 text-lg font-bold text-textMain mb-6"
                            value={formatNumber(hargaJualInput)}
                            onChangeText={(val) => setHargaJualInput(String(parseNumber(val)))}
                            keyboardType="numeric"
                            placeholder="0"
                            placeholderTextColor={themeColors.textGray}
                        />

                        <Pressable
                            onPress={handleSimpanHargaJual}
                            disabled={updateHargaJualMutation.isPending}
                            className="bg-primary py-4 rounded-2xl items-center"
                        >
                            {updateHargaJualMutation.isPending ? (
                                <ActivityIndicator color="white" />
                            ) : (
                                <Typography weight="bold" className="text-white">Simpan Harga Baru</Typography>
                            )}
                        </Pressable>
                    </View>
                </View>
            </Modal>

            {activeTx && activeTx.piutang_id && (
                <PaymentModal
                    visible={paymentModalVisible}
                    onClose={() => setPaymentModalVisible(false)}
                    onSuccess={() => {
                        setPaymentModalVisible(false);
                        appAlert('Sukses', 'Pembayaran berhasil dicatat');
                        onClose();
                    }}
                    id={activeTx.piutang_id}
                    initialAmount={Number(activeTx.sisa_bayar)}
                    title="Pelunasan Unit Mobil"
                    unit="JUAL_BELI_MOBIL"
                    kas_jenis="KAS_UNIT_MOBIL"
                />
            )}

            {activeHutang && (
                <PaymentModal
                    visible={hutangModalVisible}
                    onClose={() => setHutangModalVisible(false)}
                    onSuccess={() => {
                        setHutangModalVisible(false);
                        appAlert('Sukses', 'Pelunasan hutang berhasil dicatat');
                        onClose();
                    }}
                    id={activeHutang.id}
                    initialAmount={Number(activeHutang.sisa_hutang)}
                    title="Pelunasan Hutang Unit"
                    type="hutang"
                    unit="JUAL_BELI_MOBIL"
                    kas_jenis="KAS_UNIT_MOBIL"
                />
            )}
        </View>
    );
};

// Helper Component for Premium Specs
const SpecCard = ({ icon: Icon, label, value, color }: any) => (
    <View className="w-[48%] bg-surface p-5 rounded-[32px] border border-transparent shadow-sm">
        <View className="w-11 h-11 rounded-2xl self-start mb-4 items-center justify-center" style={{ backgroundColor: `${color}15` }}>
            <Icon size={20} color={color} />
        </View>
        <Typography variant="caption" className="text-textGray font-bold uppercase tracking-wider text-[9px] mb-1">{label}</Typography>
        <Typography variant="h3" weight="bold" className="text-textMain text-lg" numberOfLines={1}>{value || '-'}</Typography>
    </View>
);

const DetailRow = ({ icon: Icon, label, value, last }: { icon: any, label: string, value?: string | number, last?: boolean }) => (
    <View className={`flex-row justify-between items-center px-6 py-5 ${!last ? 'border-b border-transparent' : ''}`}>
        <View className="flex-row items-center">
            <Icon size={18} color={useUIStore.getState().themeColors.textGray} />
            <Typography className="text-textGray font-medium ml-3">{label}</Typography>
        </View>
        <Typography weight="bold" className="text-textMain">{value || '-'}</Typography>
    </View>
);
