import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, usePathname, type Href } from 'expo-router';
import Home from 'lucide-react-native/dist/esm/icons/house.js';
import Wrench from 'lucide-react-native/dist/esm/icons/wrench.js';
import Truck from 'lucide-react-native/dist/esm/icons/truck.js';
import CarFront from 'lucide-react-native/dist/esm/icons/car-front.js';
import Wallet from 'lucide-react-native/dist/esm/icons/wallet.js';
import Database from 'lucide-react-native/dist/esm/icons/database.js';
import Users from 'lucide-react-native/dist/esm/icons/users.js';
import BarChart3 from 'lucide-react-native/dist/esm/icons/chart-column.js';
import History from 'lucide-react-native/dist/esm/icons/history.js';
import Settings from 'lucide-react-native/dist/esm/icons/settings.js';
import Package from 'lucide-react-native/dist/esm/icons/package.js';
import ShieldCheck from 'lucide-react-native/dist/esm/icons/shield-check.js';
import Smartphone from 'lucide-react-native/dist/esm/icons/smartphone.js';
import { Typography } from './Typography';
import { LAYOUT } from '../../constants/layout';
import { useAuthStore } from '../../store/useAuthStore';
import { useUIStore, findPaletteBorder } from '../../store/useUIStore';

interface SidebarItem {
    id: string;
    label: string;
    path: string;
    icon: any;
    /** Awalan rute yang menandai item ini aktif. */
    match: string[];
}

const ADMIN_ITEMS: SidebarItem[] = [
    { id: 'home', label: 'Beranda', path: '/home', icon: Home, match: ['/home'] },
    { id: 'bengkel', label: 'Bengkel', path: '/bengkel', icon: Wrench, match: ['/bengkel'] },
    { id: 'angkut', label: 'Jasa Angkut', path: '/jasa-angkut', icon: Truck, match: ['/jasa-angkut'] },
    { id: 'mobil', label: 'Jual Beli Mobil', path: '/mobil', icon: CarFront, match: ['/mobil'] },
    { id: 'keuangan', label: 'Keuangan', path: '/finance', icon: Wallet, match: ['/finance'] },
    { id: 'master', label: 'Master', path: '/master-data', icon: Database, match: ['/master-data'] },
    { id: 'sdm', label: 'SDM', path: '/sdm', icon: Users, match: ['/sdm'] },
    { id: 'laporan', label: 'Laporan', path: '/laporan', icon: BarChart3, match: ['/laporan'] },
    { id: 'riwayat', label: 'Riwayat', path: '/history', icon: History, match: ['/history'] },
    { id: 'pengaturan', label: 'Pengaturan', path: '/profile', icon: Settings, match: ['/profile', '/settings'] },
];

const BENGKEL_ITEMS: SidebarItem[] = [
    { id: 'bengkel', label: 'Bengkel', path: '/bengkel', icon: Wrench, match: ['/bengkel'] },
    { id: 'inventori', label: 'Inventori', path: '/bengkel/inventory', icon: Package, match: ['/bengkel/inventory'] },
    { id: 'master', label: 'Master', path: '/master-data', icon: Database, match: ['/master-data'] },
    { id: 'absensi', label: 'Absensi', path: '/sdm/absensi', icon: ShieldCheck, match: ['/sdm'] },
    { id: 'riwayat', label: 'Riwayat', path: '/history', icon: History, match: ['/history'] },
    { id: 'pengaturan', label: 'Pengaturan', path: '/profile', icon: Settings, match: ['/profile', '/settings'] },
];

function isItemActive(item: SidebarItem, pathname: string): boolean {
    if (item.id === 'home') return pathname === '/home' || pathname === '/';
    // Inventori adalah sub-rute bengkel; item Bengkel tidak ikut aktif di sana.
    if (item.id === 'bengkel' && pathname.startsWith('/bengkel/inventory')) return false;
    return item.match.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'));
}

/**
 * Sidebar khusus web desktop (>=1024px, di luar pratinjau mobile).
 * Navigasi bawah tetap dipakai di layar kecil dan native; tombol menu cepat
 * dan FAB halaman tetap ada dengan fungsi masing-masing.
 */
export const DesktopSidebar = ({ onPreviewMobile }: { onPreviewMobile: () => void }) => {
    const pathname = usePathname() || '';
    const role = useAuthStore((s) => s.user?.role);
    const appName = useUIStore((s) => s.appName);
    const themeColors = useUIStore((s) => s.themeColors);
    const items = role === 'BENGKEL' ? BENGKEL_ITEMS : ADMIN_ITEMS;

    return (
        <View
            style={{
                width: LAYOUT.sidebarWidth,
                borderRightWidth: 1,
                borderRightColor: findPaletteBorder(themeColors),
                backgroundColor: themeColors.surface,
            }}
            className="h-full flex-col"
        >
            <View className="px-5 pt-6 pb-4">
                <Typography variant="h3" weight="bold" className="text-primary" numberOfLines={1}>
                    {appName}
                </Typography>
                <Typography variant="caption" className="text-textGray mt-0.5">
                    Manajemen Sistem Terpadu
                </Typography>
            </View>

            <ScrollView className="flex-1 px-3" showsVerticalScrollIndicator={false}>
                {items.map((item) => {
                    const active = isItemActive(item, pathname);
                    const Icon = item.icon;
                    return (
                        <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityLabel={item.label}
                            accessibilityState={{ selected: active }}
                            onPress={() => {
                                if (!active) router.navigate(item.path as Href);
                            }}
                            className={`flex-row items-center gap-3 px-3 rounded-xl mb-1 active:opacity-70 ${active ? 'bg-primary/10' : ''}`}
                            style={{ minHeight: LAYOUT.minTouchTarget }}
                        >
                            <Icon
                                size={20}
                                color={active ? themeColors.primary : themeColors.textGray}
                                strokeWidth={active ? 2.5 : 2}
                            />
                            <Typography
                                variant="body2"
                                weight={active ? 'bold' : 'medium'}
                                className={active ? 'text-primary' : 'text-text'}
                            >
                                {item.label}
                            </Typography>
                        </Pressable>
                    );
                })}
            </ScrollView>

            <View className="p-3">
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Pratinjau mobile"
                    onPress={onPreviewMobile}
                    className="flex-row items-center gap-3 px-3 rounded-xl border border-border active:opacity-70"
                    style={{ minHeight: LAYOUT.minTouchTarget }}
                >
                    <Smartphone size={18} color={themeColors.textGray} />
                    <Typography variant="body2" weight="medium" className="text-text">
                        Pratinjau mobile
                    </Typography>
                </Pressable>
            </View>
        </View>
    );
};
