import React, { useState, useCallback } from 'react';
import { View, ScrollView, Pressable, RefreshControl, StatusBar } from 'react-native';
import { Typography } from '../../components/ui/Typography';
import Users from 'lucide-react-native/dist/esm/icons/users.js';
import Clock from 'lucide-react-native/dist/esm/icons/clock.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import ChevronRight from 'lucide-react-native/dist/esm/icons/chevron-right.js';
import FileText from 'lucide-react-native/dist/esm/icons/file-text.js';
import { useRouter } from 'expo-router';
import { Header } from '../../components/ui/Header';
import { useAuthStore } from '../../store/useAuthStore';
import { useUIStore, findPaletteBorder } from '../../store/useUIStore';

export default function SDMScreen() {
    const themeColors = useUIStore((s) => s.themeColors);
    const router = useRouter();
    const user = useAuthStore((s) => s.user);
    const [refreshing, setRefreshing] = useState(false);

    const handleGoBack = () => {
        if (router.canGoBack()) {
            router.back();
        } else {
            router.replace('/');
        }
    };

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        // Simulate refresh or add relevant refetch if needed in future
        await new Promise(resolve => setTimeout(resolve, 500));
        setRefreshing(false);
    }, []);


    return (
        <View className="flex-1 bg-surface">
            <StatusBar barStyle="light-content" />

            <Header 
                title="SDM dan Penggajian"
                subtitle="Manajemen SDM & Kepegawaian"
                showBackButton={true}
                onBackButtonPress={handleGoBack}
            />

            <ScrollView
                className="flex-1 px-6"
                contentContainerStyle={{ paddingBottom: 100, paddingTop: 16 }}
                showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={themeColors.primary} />}
            >
                {/* Sub-Feature Cards (Premium List Style) */}
                <Typography variant="h3" weight="bold" className="text-textMain mb-6 tracking-tight">Menu SDM</Typography>
                <View className="space-y-4">
                    <Pressable
                        onPress={() => router.push('/sdm/absensi')}
                        className="bg-surface p-6 rounded-[32px] border border-border shadow-sm flex-row items-center justify-between"
                    >
                        <View className="flex-row items-center">
                            <View className="w-12 h-12 bg-emerald-50 rounded-2xl items-center justify-center mr-4 border border-emerald-100">
                                <Clock size={24} color="#10B981" />
                            </View>
                            <View>
                                <Typography variant="h4" weight="bold" className="text-textMain">Absensi</Typography>
                                <Typography className="text-textGray text-xs">Catat Masuk, Pulang & Izin</Typography>
                            </View>
                        </View>
                        <ChevronRight size={18} color={themeColors.textGray} />
                    </Pressable>

                    {(user?.role === 'ADMIN' || user?.role === 'MANAGER') && (
                        <Pressable
                            onPress={() => router.push('/sdm/karyawan')}
                            className="bg-surface p-6 rounded-[32px] border border-border shadow-sm flex-row items-center justify-between"
                        >
                            <View className="flex-row items-center">
                                <View className="w-12 h-12 bg-blue-50 rounded-2xl items-center justify-center mr-4 border border-blue-100">
                                    <Users size={24} color="#3B82F6" />
                                </View>
                                <View>
                                    <Typography variant="h4" weight="bold" className="text-textMain">Data Karyawan</Typography>
                                    <Typography className="text-textGray text-xs">Informasi Data Karyawan</Typography>
                                </View>
                            </View>
                            <ChevronRight size={18} color={themeColors.textGray} />
                        </Pressable>
                    )}

                    <Pressable
                        onPress={() => router.push('/sdm/kasbon')}
                        className="bg-surface p-6 rounded-[32px] border border-border shadow-sm flex-row items-center justify-between"
                    >
                        <View className="flex-row items-center">
                            <View className="w-12 h-12 bg-amber-50 rounded-2xl items-center justify-center mr-4 border border-amber-100">
                                <Wallet size={24} color="#F59E0B" />
                            </View>
                            <View>
                                <Typography variant="h4" weight="bold" className="text-textMain">Pencatatan Kasbon</Typography>
                                <Typography className="text-textGray text-xs">Pinjaman & Riwayat Kasbon</Typography>
                            </View>
                        </View>
                        <ChevronRight size={18} color={themeColors.textGray} />
                    </Pressable>

                    {(user?.role === 'ADMIN' || user?.role === 'MANAGER') && (
                        <Pressable
                            onPress={() => router.push('/sdm/slip-gaji')}
                            className="bg-surface p-6 rounded-[32px] border border-border shadow-sm flex-row items-center justify-between"
                        >
                            <View className="flex-row items-center">
                                <View className="w-12 h-12 bg-purple-50 rounded-2xl items-center justify-center mr-4 border border-purple-100">
                                    <FileText size={24} color="#8B5CF6" />
                                </View>
                                <View>
                                    <Typography variant="h4" weight="bold" className="text-textMain">Slip Gaji</Typography>
                                    <Typography className="text-textGray text-xs">Buat dan unduh slip gaji</Typography>
                                </View>
                            </View>
                            <ChevronRight size={18} color={themeColors.textGray} />
                        </Pressable>
                    )}
                </View>
            </ScrollView>
        </View>
    );
}
