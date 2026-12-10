import React, { useMemo, useState } from 'react';
import { View, ScrollView, Pressable, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Send from 'lucide-react-native/dist/esm/icons/send.js';
import Bot from 'lucide-react-native/dist/esm/icons/bot.js';

import { Header } from '../../components/ui/Header';
import { Typography } from '../../components/ui/Typography';
import { Button } from '../../components/ui/Button';
import { AlertDialog } from '../../components/ui/AlertDialog';
import { useUIStore } from '../../store/useUIStore';
import { useAddTiketKomentar, useTiketDetail, useUpdateTiketStatus } from '../../hooks/useTiket';
import { getErrorMessage } from '../../utils/error';

const STATUS_STYLE: Record<string, { bg: string; text: string; label: string }> = {
    BARU: { bg: 'bg-blue-50', text: 'text-blue-600', label: 'Baru' },
    DIPROSES: { bg: 'bg-amber-50', text: 'text-amber-600', label: 'Diproses' },
    SELESAI: { bg: 'bg-emerald-50', text: 'text-emerald-600', label: 'Selesai' },
};

const formatTanggal = (iso: string) => {
    try {
        return new Date(iso).toLocaleString('id-ID', {
            day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
        });
    } catch {
        return iso;
    }
};

export default function TiketDetailScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const tiketId = Number(id);
    const themeColors = useUIStore((s) => s.themeColors);
    const insets = useSafeAreaInsets();

    const { data: tiket, isLoading } = useTiketDetail(tiketId);
    const updateStatus = useUpdateTiketStatus(tiketId);
    const addKomentar = useAddTiketKomentar(tiketId);

    const [balasan, setBalasan] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [confirmSelesai, setConfirmSelesai] = useState(false);

    const st = useMemo(() => STATUS_STYLE[tiket?.status ?? 'BARU'] ?? STATUS_STYLE.BARU, [tiket?.status]);

    const kirim = async () => {
        if (!balasan.trim()) return;
        setError(null);
        try {
            await addKomentar.mutateAsync(balasan.trim());
            setBalasan('');
        } catch (e) {
            setError(getErrorMessage(e));
        }
    };

    if (isLoading || !tiket) {
        return (
            <View className="flex-1 bg-background">
                <Header title="Detail Tiket" showBackButton showBell={false} />
                <ActivityIndicator className="mt-10" color={themeColors.primary} />
            </View>
        );
    }

    return (
        <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <Header title={tiket.nomor} showBackButton showBell={false} />

            <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 120 }}>
                <View className="bg-surface rounded-[28px] p-5 mb-4">
                    <View className="flex-row items-center mb-3">
                        <View className={`px-3 py-1 rounded-full ${st.bg}`}>
                            <Typography variant="caption" weight="bold" className={st.text}>{st.label}</Typography>
                        </View>
                        <Typography variant="caption" className="text-textGray ml-3">
                            {tiket.kategori} · {formatTanggal(tiket.created_at)}
                        </Typography>
                    </View>
                    <Typography variant="h3" weight="bold" className="text-text mb-2">{tiket.judul}</Typography>
                    <Typography variant="body2" className="text-textGray">{tiket.deskripsi}</Typography>
                </View>

                <Typography variant="caption" weight="bold" className="text-textGray uppercase tracking-[4px] ml-2 mb-3">
                    Percakapan
                </Typography>

                {tiket.komentar.length === 0 ? (
                    <View className="bg-surface rounded-[24px] p-5 mb-4">
                        <Typography variant="body2" className="text-textGray">
                            Belum ada balasan. Bot akan menindaklanjuti tiket ini.
                        </Typography>
                    </View>
                ) : (
                    tiket.komentar.map((k) => (
                        <View
                            key={k.id}
                            className={`rounded-[24px] p-4 mb-3 ${k.is_bot ? 'bg-emerald-50' : 'bg-surface'}`}
                        >
                            <View className="flex-row items-center mb-1">
                                {k.is_bot ? <Bot size={14} color="#059669" /> : null}
                                <Typography variant="caption" weight="bold" className={`ml-1 ${k.is_bot ? 'text-emerald-700' : 'text-text'}`}>
                                    {k.is_bot ? 'Bot TPM' : 'Anda'}
                                </Typography>
                                <Typography variant="caption" className="text-textGray ml-2">
                                    {formatTanggal(k.created_at)}
                                </Typography>
                            </View>
                            <Typography variant="body2" className="text-text">{k.isi}</Typography>
                        </View>
                    ))
                )}

                {error ? (
                    <Typography variant="caption" className="text-red-500 mb-2">{error}</Typography>
                ) : null}

                {tiket.status !== 'SELESAI' ? (
                    <View className="mt-2">
                        <View className="flex-row mb-4">
                            <TextInput
                                value={balasan}
                                onChangeText={setBalasan}
                                placeholder="Tulis balasan..."
                                placeholderTextColor={themeColors.textGray}
                                className="flex-1 bg-surface rounded-2xl px-4 py-3 text-text mr-2"
                                multiline
                                style={{ maxHeight: 120 }}
                            />
                            <Pressable
                                onPress={kirim}
                                disabled={addKomentar.isPending || !balasan.trim()}
                                className="w-12 h-12 bg-primary rounded-2xl items-center justify-center"
                            >
                                <Send size={20} color="#fff" />
                            </Pressable>
                        </View>

                        <View className="flex-row">
                            {tiket.status === 'BARU' ? (
                                <Button
                                    title="Proses"
                                    variant="secondary"
                                    className="flex-1 mr-2"
                                    loading={updateStatus.isPending}
                                    onPress={() => updateStatus.mutate('DIPROSES')}
                                />
                            ) : null}
                            <Button
                                title="Selesai"
                                className="flex-1"
                                loading={updateStatus.isPending}
                                onPress={() => setConfirmSelesai(true)}
                            />
                        </View>
                    </View>
                ) : (
                    <View className="bg-emerald-50 rounded-[24px] p-4">
                        <Typography variant="body2" className="text-emerald-700">
                            Tiket selesai {tiket.closed_at ? `pada ${formatTanggal(tiket.closed_at)}` : ''}.
                        </Typography>
                    </View>
                )}
            </ScrollView>

            <AlertDialog
                visible={confirmSelesai}
                title="Selesaikan tiket?"
                message="Tiket akan ditutup dan tidak bisa dibalas lagi."
                variant="warning"
                type="confirm"
                confirmText="Selesai"
                onClose={() => setConfirmSelesai(false)}
                onConfirm={() => {
                    setConfirmSelesai(false);
                    updateStatus.mutate('SELESAI');
                }}
            />
        </KeyboardAvoidingView>
    );
}
