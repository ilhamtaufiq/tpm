import React, { useMemo, useState } from 'react';
import { View, FlatList, Pressable, RefreshControl, Modal, TextInput, ActivityIndicator, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import Plus from 'lucide-react-native/dist/esm/icons/plus.js';
import X from 'lucide-react-native/dist/esm/icons/x.js';
import Ticket from 'lucide-react-native/dist/esm/icons/ticket.js';
import ChevronRight from 'lucide-react-native/dist/esm/icons/chevron-right.js';
import ImagePlus from 'lucide-react-native/dist/esm/icons/image-plus.js';
import FileText from 'lucide-react-native/dist/esm/icons/file-text.js';

import { Header } from '../../components/ui/Header';
import { Typography } from '../../components/ui/Typography';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { getCustomTabBarBottomPadding } from '../../components/ui/CustomTabBar';
import { useUIStore, findPaletteBorder } from '../../store/useUIStore';
import { useCreateTiket, useTiketList } from '../../hooks/useTiket';
import { tiketService, TiketKategori, TiketListItem, TiketStatus } from '../../services/tiket';
import { getErrorMessage } from '../../utils/error';

const STATUS_STYLE: Record<string, { bg: string; text: string; label: string }> = {
    BARU: { bg: 'bg-blue-50', text: 'text-blue-600', label: 'Baru' },
    DIPROSES: { bg: 'bg-amber-50', text: 'text-amber-600', label: 'Diproses' },
    SELESAI: { bg: 'bg-emerald-50', text: 'text-emerald-600', label: 'Selesai' },
};

const KATEGORI = ['BUG', 'DATA', 'FITUR', 'LAINNYA'] as const;

const formatTanggal = (iso: string) => {
    try {
        return new Date(iso).toLocaleString('id-ID', {
            day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
        });
    } catch {
        return iso;
    }
};

export default function TiketListScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const insets = useSafeAreaInsets();
    const [filter, setFilter] = useState<TiketStatus | 'SEMUA'>('SEMUA');
    const { data, isLoading, isRefetching, refetch } = useTiketList(filter === 'SEMUA' ? undefined : filter);
    const createTiket = useCreateTiket();

    const [formOpen, setFormOpen] = useState(false);
    const [judul, setJudul] = useState('');
    const [deskripsi, setDeskripsi] = useState('');
    const [kategori, setKategori] = useState<TiketKategori>('BUG');
    const [assets, setAssets] = useState<ImagePicker.ImagePickerAsset[]>([]);
    const [docs, setDocs] = useState<DocumentPicker.DocumentPickerAsset[]>([]);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const pickImages = async () => {
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.7,
            allowsMultipleSelection: true,
            selectionLimit: 5,
        });
        if (!result.canceled) {
            setAssets((prev) => [...prev, ...result.assets].slice(0, 5));
        }
    };

    const pickDocs = async () => {
        const result = await DocumentPicker.getDocumentAsync({
            multiple: true,
            copyToCacheDirectory: true,
        });
        if (!result.canceled) {
            setDocs((prev) => [...prev, ...result.assets].slice(0, 5));
        }
    };

    const list = useMemo(() => data ?? [], [data]);

    const submit = async () => {
        setError(null);
        if (judul.trim().length < 3 || deskripsi.trim().length < 3) {
            setError('Judul dan deskripsi minimal 3 karakter.');
            return;
        }
        try {
            const created = await createTiket.mutateAsync({ judul: judul.trim(), deskripsi: deskripsi.trim(), kategori });
            const files = [
                ...assets.map((a, i) => ({
                    uri: a.uri,
                    name: a.fileName || `lampiran-${i + 1}.jpg`,
                    type: a.mimeType || 'image/jpeg',
                    blob: (a as any).file,
                })),
                ...docs.map((d) => ({
                    uri: d.uri,
                    name: d.name || 'dokumen',
                    type: d.mimeType || 'application/octet-stream',
                    blob: (d as any).file,
                })),
            ];
            if (files.length > 0) {
                setUploading(true);
                await tiketService.uploadLampiran(created.id, files);
            }
            setFormOpen(false);
            setJudul('');
            setDeskripsi('');
            setKategori('BUG');
            setAssets([]);
            setDocs([]);
        } catch (e) {
            setError(getErrorMessage(e));
        } finally {
            setUploading(false);
        }
    };

    const renderItem = ({ item }: { item: TiketListItem }) => {
        const st = STATUS_STYLE[item.status] ?? STATUS_STYLE.BARU;
        return (
            <Pressable
                className="bg-surface p-5 rounded-[28px] border border-transparent shadow-sm flex-row items-center mb-4"
                onPress={() => router.push(`/tiket/${item.id}` as never)}
            >
                <View className="w-11 h-11 bg-sky-50 rounded-[18px] items-center justify-center mr-4">
                    <Ticket size={22} color="#0EA5E9" />
                </View>
                <View className="flex-1">
                    <View className="flex-row items-center mb-1">
                        <View className={`px-2 py-0.5 rounded-full mr-2 ${st.bg}`}>
                            <Typography variant="caption" className={`font-bold ${st.text}`}>{st.label}</Typography>
                        </View>
                        <Typography variant="caption" className="text-textGray">{item.nomor}</Typography>
                    </View>
                    <Typography variant="body1" weight="bold" className="text-text mb-0.5">{item.judul}</Typography>
                    <Typography variant="caption" className="text-textGray">
                        {item.kategori} · {formatTanggal(item.created_at)}
                    </Typography>
                </View>
                <ChevronRight size={20} color={themeColors.textGray} />
            </Pressable>
        );
    };

    return (
        <View className="flex-1 bg-background">
            <Header title="Tiket" showBackButton showBell={false} />
            <View className="flex-row px-5 pb-3">
                {(['SEMUA', 'BARU', 'DIPROSES', 'SELESAI'] as const).map((f) => (
                    <Pressable
                        key={f}
                        onPress={() => setFilter(f)}
                        className={`px-4 py-2 rounded-full mr-2 ${filter === f ? 'bg-primary' : 'bg-surface'}`}
                        style={{ borderWidth: filter === f ? 0 : 1, borderColor: findPaletteBorder(themeColors) }}
                    >
                        <Typography variant="caption" weight="bold" className={filter === f ? 'text-white' : 'text-textGray'}>
                            {f === 'SEMUA' ? 'Semua' : STATUS_STYLE[f].label}
                        </Typography>
                    </Pressable>
                ))}
            </View>

            <FlatList
                data={list}
                keyExtractor={(item) => String(item.id)}
                renderItem={renderItem}
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: getCustomTabBarBottomPadding(insets.bottom) + 90 }}
                refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={themeColors.primary} />}
                ListEmptyComponent={
                    isLoading ? (
                        <ActivityIndicator className="mt-10" color={themeColors.primary} />
                    ) : (
                        <EmptyState icon="empty" title="Belum ada tiket" description="Laporkan masalah atau permintaan fitur lewat tombol +." />
                    )
                }
            />

            <Pressable
                onPress={() => setFormOpen(true)}
                className="absolute right-5 w-14 h-14 bg-primary rounded-full items-center justify-center shadow-lg"
                style={{ bottom: getCustomTabBarBottomPadding(insets.bottom) + 20 }}
            >
                <Plus size={26} color="#fff" />
            </Pressable>

            <Modal visible={formOpen} transparent animationType="slide" onRequestClose={() => setFormOpen(false)}>
                <View className="flex-1 bg-black/40 justify-end">
                    <View className="bg-background rounded-t-[32px] p-6 pb-10">
                        <View className="flex-row items-center justify-between mb-5">
                            <Typography variant="h3" weight="bold" className="text-text">Tiket Baru</Typography>
                            <Pressable onPress={() => setFormOpen(false)} className="w-10 h-10 bg-surface rounded-full items-center justify-center">
                                <X size={20} color={themeColors.textGray} />
                            </Pressable>
                        </View>

                        <Typography variant="caption" weight="bold" className="text-textGray mb-2">Kategori</Typography>
                        <View className="flex-row flex-wrap mb-4">
                            {KATEGORI.map((k) => (
                                <Pressable
                                    key={k}
                                    onPress={() => setKategori(k)}
                                    className={`px-4 py-2 rounded-full mr-2 mb-2 ${kategori === k ? 'bg-primary' : 'bg-surface'}`}
                                >
                                    <Typography variant="caption" weight="bold" className={kategori === k ? 'text-white' : 'text-textGray'}>{k}</Typography>
                                </Pressable>
                            ))}
                        </View>

                        <Typography variant="caption" weight="bold" className="text-textGray mb-2">Judul</Typography>
                        <TextInput
                            value={judul}
                            onChangeText={setJudul}
                            placeholder="Contoh: Stok cat hitam tidak sesuai"
                            placeholderTextColor={themeColors.textGray}
                            className="bg-surface rounded-2xl px-4 py-3 text-text mb-4"
                            maxLength={150}
                        />

                        <Typography variant="caption" weight="bold" className="text-textGray mb-2">Deskripsi</Typography>
                        <TextInput
                            value={deskripsi}
                            onChangeText={setDeskripsi}
                            placeholder="Jelaskan masalah, modul, nomor nota/unit bila ada."
                            placeholderTextColor={themeColors.textGray}
                            className="bg-surface rounded-2xl px-4 py-3 text-text mb-4"
                            multiline
                            numberOfLines={4}
                            style={{ minHeight: 96, textAlignVertical: 'top' }}
                        />

                        <Typography variant="caption" weight="bold" className="text-textGray mb-2">Lampiran (opsional)</Typography>
                        <View className="flex-row flex-wrap mb-2">
                            {assets.map((a, idx) => (
                                <View key={`${a.uri}-${idx}`} className="w-16 h-16 rounded-2xl overflow-hidden mr-2 mb-2 bg-surface">
                                    <Image source={{ uri: a.uri }} style={{ width: 64, height: 64 }} />
                                    <Pressable
                                        onPress={() => setAssets((prev) => prev.filter((_, i) => i !== idx))}
                                        className="absolute top-0 right-0 w-5 h-5 bg-black/60 rounded-full items-center justify-center"
                                    >
                                        <X size={12} color="#fff" />
                                    </Pressable>
                                </View>
                            ))}
                        </View>

                        {docs.length > 0 ? (
                            <View className="mb-2">
                                {docs.map((d, idx) => (
                                    <View key={`${d.uri}-${idx}`} className="flex-row items-center bg-surface rounded-2xl px-3 py-2 mb-2">
                                        <FileText size={16} color={themeColors.textGray} />
                                        <Typography variant="caption" className="flex-1 text-text ml-2" numberOfLines={1}>
                                            {d.name}
                                        </Typography>
                                        <Pressable onPress={() => setDocs((prev) => prev.filter((_, i) => i !== idx))} className="ml-2">
                                            <X size={14} color={themeColors.textGray} />
                                        </Pressable>
                                    </View>
                                ))}
                            </View>
                        ) : null}

                        <View className="flex-row mb-4">
                            {assets.length < 5 ? (
                                <Pressable
                                    onPress={pickImages}
                                    className="flex-1 flex-row items-center justify-center rounded-2xl py-3 mr-2"
                                    style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: findPaletteBorder(themeColors) }}
                                >
                                    <ImagePlus size={16} color={themeColors.textGray} />
                                    <Typography variant="caption" className="text-textGray ml-2">Foto</Typography>
                                </Pressable>
                            ) : null}
                            {docs.length < 5 ? (
                                <Pressable
                                    onPress={pickDocs}
                                    className="flex-1 flex-row items-center justify-center rounded-2xl py-3"
                                    style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: findPaletteBorder(themeColors) }}
                                >
                                    <FileText size={16} color={themeColors.textGray} />
                                    <Typography variant="caption" className="text-textGray ml-2">Dokumen</Typography>
                                </Pressable>
                            ) : null}
                        </View>

                        {error ? (
                            <Typography variant="caption" className="text-red-500 mb-3">{error}</Typography>
                        ) : null}

                        <Button title={uploading ? 'Mengunggah lampiran...' : 'Kirim Tiket'} onPress={submit} loading={createTiket.isPending || uploading} />
                    </View>
                </View>
            </Modal>
        </View>
    );
}
