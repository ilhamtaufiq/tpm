import { Buffer } from 'buffer';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { queryClient } from '../utils/queryClient';
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { persistQueryClient } from '@tanstack/react-query-persist-client';
import { Stack, SplashScreen, useSegments, useRouter, router } from 'expo-router';
import { enableFreeze } from 'react-native-screens';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useEffect, useState, useMemo, memo } from 'react';
import * as Updates from 'expo-updates';
import { View, Text, ActivityIndicator, AppState, AppStateStatus, Platform, Pressable } from 'react-native';
import {
    PERSIST_QUERY_ROOTS,
    startOfflineSyncWorker,
} from '../services/offlineQueue';
import { OfflineQueueSheet } from '../components/OfflineQueueSheet';
// Hermes has no Node Buffer — thermal print (EPToolkit) and some utils need it.
const __g = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
if (!__g.Buffer) {
    __g.Buffer = Buffer;
}
import {
    useFonts,
    Outfit_400Regular,
    Outfit_500Medium,
    Outfit_600SemiBold,
    Outfit_700Bold,
} from '@expo-google-fonts/outfit';
import { useAuthStore } from '../store/useAuthStore';
import { authService } from '../services/auth';
import { useSecurityStore, SEGMENT_TO_FEATURE } from '../store/useSecurityStore';
import { useMonitorStore } from '../store/useMonitorStore';
import { useSecurityStatus } from '../hooks/useSecurityAPI';
import { vars } from 'nativewind';
import { useUIStore, findPaletteBorder } from '../store/useUIStore';
import { settingsService } from '../services/settings';
import { useOrientationLock } from '../hooks/useOrientationLock';
import { useDimensionsListener } from '../hooks/useResponsive';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import '../global.css';
import { ConnectivityBanner } from '../components/ConnectivityBanner';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AlertProvider } from '../context/AlertContext';
import { CustomTabBar } from '../components/ui/CustomTabBar';
import { DesktopSidebar } from '../components/ui/DesktopSidebar';
import { LAYOUT } from '../constants/layout';
import RotateCw from 'lucide-react-native/dist/esm/icons/rotate-cw.js';
import Monitor from 'lucide-react-native/dist/esm/icons/monitor.js';
import Smartphone from 'lucide-react-native/dist/esm/icons/smartphone.js';
import { useRealtimeSync } from '../services/realtime';
import { usePushNotifications } from '../services/pushNotifications';
import { ReceiptHtmlCaptureHost } from '../components/print/ReceiptHtmlCaptureHost';
import { preloadHtml2CanvasScript } from '../utils/html2canvasBundle';
import { syncJamServer } from '../services/serverTime';
// Build produksi: console.log/info/debug tetap diserialisasi & dikirim lewat bridge
// di Hermes Android (119+ panggilan, sebagian di jalur render/request). warn/error dipertahankan.
if (!__DEV__) {
    const noop = () => {};
    console.log = noop;
    console.info = noop;
    console.debug = noop;
}
// Online manager — use isConnected only for gate (isInternetReachable is slow/null on boot
// and was marking the app offline at startup on some devices).
onlineManager.setEventListener((setOnline) => {
    return NetInfo.addEventListener((state) => {
        setOnline(!!state.isConnected);
    });
});
// Suppress harmless AbortError from media play() — triggered when
// html5-qrcode or scanner components unmount before audio/video starts.
// RN/Hermes may define `window` without DOM APIs; guard addEventListener explicitly.
if (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
) {
    window.addEventListener('unhandledrejection', (event) => {
        if (event.reason instanceof DOMException && event.reason.name === 'AbortError') {
            event.preventDefault();
        }
    });
}
// Configure offline persistence (read cache only — writes use durable offlineQueue store)
const asyncStoragePersister = createAsyncStoragePersister({
    storage: AsyncStorage,
    key: 'TPM_OFFLINE_CACHE',
    throttleTime: 5000,
});
persistQueryClient({
    queryClient,
    persister: asyncStoragePersister,
    maxAge: 1000 * 60 * 60 * 24, // 24 jam, selaras gcTime — cache 7 hari bikin stringify AsyncStorage MB-an tiap persist
    dehydrateOptions: {
        shouldDehydrateQuery: (query) => {
            const root = query.queryKey?.[0];
            if (typeof root !== 'string') return false;
            // Skip error / empty states
            if (query.state.status !== 'success') return false;
            return PERSIST_QUERY_ROOTS.has(root);
        },
    },
});
// Enable native screen freezing for background navigation stacks
enableFreeze(true);
// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();
// Konstanta modul: objek options inline dibuat ulang tiap render root (tiap navigasi,
// karena useSegments) dan memicu update options di semua screen Stack.
const STACK_SCREEN_OPTIONS = {
    headerShown: false,
    // Keep previously visited menu screens mounted but frozen —
    // critical for CustomTabBar stack routes (bengkel/mobil/angkut).
    // Avoid exotic animation options — some OTA/native stacks hang on them.
    freezeOnBlur: true,
} as const;
const NO_HEADER = { headerShown: false } as const;
const NOT_FOUND_OPTIONS = { title: 'Oops!' } as const;
const BackgroundServices = memo(function BackgroundServices() {
    useRealtimeSync();
    usePushNotifications();
    return null;
});
// Deteksi lag JS thread per tick, bukan drift kumulatif.
// Drift kumulatif (elapsed - ticks*1000) tidak pernah reset: Android menahan
// timer saat background, jadi satu jeda 2 detik terlapor berulang tiap 10 detik
// selamanya meski thread sudah idle. Ukur jarak antar-fire; baseline 2x interval
// biar tick pertama setelah resume tidak ikut terhitung stall.
const LAG_INTERVAL_MS = 1000;
const LAG_THRESHOLD_MS = 1000;
const LAG_LOG_GAP_MS = 10000;
const LAG_BACKGROUND_GAP_MS = 10000;
const SYNC_JAM_SERVER_MS = 10 * 60 * 1000;

function useSinkronJamServer() {
    useEffect(() => {
        syncJamServer();
        const timer = setInterval(syncJamServer, SYNC_JAM_SERVER_MS);
        return () => clearInterval(timer);
    }, []);
}

function useJSLagMonitor() {
    useEffect(() => {
        let expectedAt = Date.now() + LAG_INTERVAL_MS;
        let lastFire = 0;
        let suppressNext = false;
        const resetBaseline = () => {
            expectedAt = Date.now() + LAG_INTERVAL_MS * 2;
            suppressNext = true;
        };
        const timer = setInterval(() => {
            const now = Date.now();
            const lag = now - expectedAt;
            expectedAt = now + LAG_INTERVAL_MS;
            if (suppressNext) {
                suppressNext = false;
                return;
            }
            if (lag > LAG_BACKGROUND_GAP_MS) return;
            if (lag > LAG_THRESHOLD_MS && now - lastFire > LAG_LOG_GAP_MS) {
                lastFire = now;
                useMonitorStore.getState().logLag(
                    'JS Thread Lag',
                    Math.round(lag),
                    `Event loop tertunda ${Math.round(lag)}ms`
                );
            }
        }, LAG_INTERVAL_MS);
        // Resume dari background: timer sempat beku, tick pertama pasti telat.
        // Itu bukan stall JS — geser baseline supaya tidak lapor palsu.
        const appStateSub = AppState.addEventListener('change', (next: AppStateStatus) => {
            if (next === 'active') resetBaseline();
        });
        // Web: AppState tidak andal untuk tab hidden/visible. Pakai visibility API.
        let removeVisibility: (() => void) | undefined;
        if (
            Platform.OS === 'web' &&
            typeof document !== 'undefined' &&
            typeof document.addEventListener === 'function'
        ) {
            const onVisibility = () => {
                if (!document.hidden) resetBaseline();
            };
            document.addEventListener('visibilitychange', onVisibility);
            removeVisibility = () => document.removeEventListener('visibilitychange', onVisibility);
        }
        return () => {
            clearInterval(timer);
            appStateSub.remove();
            removeVisibility?.();
        };
    }, []);
}
function RootLayoutContent() {
    const [loaded, error] = useFonts({
        Outfit_400Regular,
        Outfit_500Medium,
        Outfit_600SemiBold,
        Outfit_700Bold,
    });
    const segments = useSegments();
    const [isReady, setIsReady] = useState(false);
    // Monitor event loop lag global (log ke server monitoring).
    useJSLagMonitor();
    useSinkronJamServer();
    const isAuthenticated = useAuthStore(state => state.isAuthenticated);
    const hasHydrated = useAuthStore(state => state.hasHydrated);

    // Tema perusahaan dari server dimuat setelah login, sehingga berlaku untuk semua pengguna.
    useEffect(() => {
        if (!isAuthenticated || !hasHydrated) return;
        settingsService.getSettings()
            .then((s) => {
                if (!s.theme) return;
                const colors = { ...s.theme };
                useUIStore.getState().setPalette({ id: 'server', name: 'Tema Perusahaan', colors, border: findPaletteBorder(colors) });
            })
            .catch(() => {});
    }, [isAuthenticated, hasHydrated]);
    // Selector per field: destructure store utuh = root (seluruh Stack) render ulang
    // tiap ada perubahan apa pun di store.
    const webMobilePreview = useUIStore(s => s.webMobilePreview);
    const setWebMobilePreview = useUIStore(s => s.setWebMobilePreview);
    const webPreviewOrientation = useUIStore(s => s.webPreviewOrientation);
    const setWebPreviewOrientation = useUIStore(s => s.setWebPreviewOrientation);
    // Listener dimensi hanya dibutuhkan untuk preview web; di Android event ini muncul tiap keyboard
    // (softwareKeyboardLayoutMode: resize) dan memicu render ulang seluruh root.
    const dimensions = useDimensionsListener(Platform.OS === 'web');
    const windowWidth = Platform.OS === 'web' ? dimensions.width : dimensions.width;
    useOrientationLock();
    // API state fetching
    const { data: securityStatus, isLoading: isLoadingSecurity } = useSecurityStatus();
    const isLocked = useSecurityStore(s => s.isLocked);
    const isPinEnabled = useSecurityStore(s => s.isPinEnabled);
    const lock = useSecurityStore(s => s.lock);
    const syncWithBackend = useSecurityStore(s => s.syncWithBackend);
    const protectedFeatures = useSecurityStore(s => s.protectedFeatures);
    const unlockedFeatures = useSecurityStore(s => s.unlockedFeatures);
    const themeColors = useUIStore(s => s.themeColors);
    const updateUser = useAuthStore(s => s.updateUser);
    const user = useAuthStore(state => state.user);
    const isImpersonating = useAuthStore(state => state.isImpersonating);
    // Garis tepi ikut palet aktif, tapi tidak disimpan di themeColors (lihat useUIStore).
    const borderColor = useMemo(() => findPaletteBorder(themeColors), [themeColors]);
    const theme = useMemo(() => vars({
        '--color-primary': themeColors.primary,
        '--color-secondary': themeColors.secondary,
        '--color-background': themeColors.background,
        '--color-surface': themeColors.surface,
        '--color-text': themeColors.text,
        '--color-text-gray': themeColors.textGray,
        '--color-border': borderColor,
    }), [themeColors.primary, themeColors.secondary, themeColors.background, themeColors.surface, themeColors.text, themeColors.textGray, borderColor]);
    // OTA: cek setelah app siap — jangan block splash / auto-reload terlalu awal
    useEffect(() => {
        if (__DEV__ || !Updates.isEnabled || !loaded || !hasHydrated || !isReady) {
            return;
        }
        let cancelled = false;
        async function onFetchUpdateAsync() {
            try {
                const update = await Updates.checkForUpdateAsync();
                if (!update.isAvailable || cancelled) {
                    return;
                }
                await Updates.fetchUpdateAsync();
                if (!cancelled) {
                    await Updates.reloadAsync();
                }
            } catch (error) {
                console.log('Update check failed:', error);
            }
        }
        const timer = setTimeout(() => {
            void onFetchUpdateAsync();
        }, 1500);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [loaded, hasHydrated, isReady]);
    // Sync remote API settings to local store
    useEffect(() => {
        if (securityStatus) {
            syncWithBackend(securityStatus.is_pin_enabled, securityStatus.protected_features);
        }
    }, [securityStatus]);
    useEffect(() => {
        console.log('LAYOUT: Initializing app fonts');
        if (loaded || error) {
            console.log('LAYOUT: Hiding splash screen');
            SplashScreen.hideAsync().catch(() => {});
            // Shorter delay — 500ms felt like a hang after OTA
            const t = setTimeout(() => setIsReady(true), 150);
            return () => clearTimeout(t);
        }
        // Fonts must not block forever (OTA / font download edge cases)
        const fontFailsafe = setTimeout(() => {
            console.warn('[LAYOUT] Font load timeout — continuing without waiting');
            SplashScreen.hideAsync().catch(() => {});
            setIsReady(true);
        }, 4000);
        return () => clearTimeout(fontFailsafe);
    }, [loaded, error]);
    useEffect(() => {
        if (hasHydrated) {
            return;
        }
        const timeout = setTimeout(() => {
            if (!useAuthStore.getState().hasHydrated) {
                console.warn('[LAYOUT] Auth hydration timeout — continuing startup');
                useAuthStore.getState().setHasHydrated(true);
            }
        }, 2500);
        return () => clearTimeout(timeout);
    }, [hasHydrated]);
    useEffect(() => {
        const handleAppStateChange = (nextAppState: AppStateStatus) => {
            // Only lock if PIN is enabled AND we are NOT in development mode
            // This avoids annoying locks while developer is testing/switching windows
            if (nextAppState.match(/inactive|background/) && isPinEnabled && !__DEV__) {
                console.log('LAYOUT: App going to background, locking...');
                lock();
            } else if (__DEV__ && nextAppState.match(/inactive|background/)) {
                console.log('LAYOUT: App backgrounded (Locking skipped in DEV mode)');
            }
        };
        const subscription = AppState.addEventListener('change', handleAppStateChange);
        return () => {
            subscription.remove();
        };
    }, [isPinEnabled]);
    // Sync profile on startup
    useEffect(() => {
        if (isAuthenticated && isReady && hasHydrated) {
            // Tanpa token jangan tembak /auth/me — pasti 401 dan memicu badai logout.
            if (!useAuthStore.getState().token) return;
            const syncProfile = async () => {
                try {
                    const freshUser = await authService.getMe();
                    const currentToken = useAuthStore.getState().token;
                    if (currentToken) {
                        updateUser(freshUser);
                    }
                } catch (err) {
                    console.error('LAYOUT: Failed to sync profile:', err);
                }
            };
            syncProfile();
        }
    }, [isAuthenticated, isReady, hasHydrated]);
    useEffect(() => {
        if (!isReady || !loaded) return;
        const isWeb = Platform.OS === 'web';
        const isEnvDisabled = process.env.EXPO_PUBLIC_DISABLE_WEB_ACCESS === 'true';
        const inAuthGroup = segments[0] === '(auth)';
        const inSecurityGroup = segments[0] === '(security)';
        // Public share/QR receipt pages must work without login (customer-facing)
        // /s/{kode} adalah kode pendek ke halaman struk, jadi juga publik.
        const inPublicReceipt = segments[0] === 'receipt' || segments[0] === 's';
        const inLanding = segments[0] === 'landing';
        // Web lock: allow landing + public receipt so shared struk still opens in browser
        if (
            isWeb &&
            (protectedFeatures.disable_web_access || isEnvDisabled) &&
            !inLanding &&
            !inPublicReceipt
        ) {
            console.log('LAYOUT: Web access restricted (Setting or ENV)');
            router.replace('/landing?reason=mobile_only');
            return;
        }
        // 1. Auth guard — skip for public receipt & landing
        if (!isAuthenticated && !inAuthGroup && !inPublicReceipt && !inLanding) {
            router.replace('/(auth)/login');
            return;
        }
        if (isAuthenticated && inAuthGroup) {
            router.replace('/(tabs)/home');
            return;
        }
        // 2. PIN guard — only applies when PIN is enabled
        if (!isPinEnabled || !isAuthenticated || inSecurityGroup || inAuthGroup || inPublicReceipt) return;
        // 2a. Global app lock (after background / restart)
        if (isLocked && protectedFeatures.app_lock) {
            // Get current path to redirect back after unlock — add leading / for whitelist in pin.tsx
            const path = segments.length > 0 ? '/' + segments.join('/') : '/(tabs)/home';
            router.replace({
                pathname: '/(security)/pin',
                params: { mode: 'verify', redirect: path }
            } as any);
            return;
        }
        // 2b. Per-feature protection — check on EVERY navigation
        // Find which protected feature the current route maps to
        let currentFeature: string | null = null;
        for (const seg of segments) {
            const feature = SEGMENT_TO_FEATURE[seg as string];
            if (feature && protectedFeatures[feature]) {
                currentFeature = feature;
                break;
            }
        }
        if (currentFeature && !unlockedFeatures.includes(currentFeature)) {
            // This feature is protected and NOT yet unlocked — redirect to PIN
            // Join segments to create the full path (e.g., "(tabs)/finance")
            const path = segments.join('/');
            router.replace({
                pathname: '/(security)/pin',
                params: {
                    mode: 'verify',
                    feature: currentFeature,
                    redirect: path
                }
            } as any);
        }
    }, [isAuthenticated, isLocked, segments, loaded, isReady, isPinEnabled, unlockedFeatures]);
    // Show error message if fonts failed to load
    if (error) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 }}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 10, color: '#ef4444' }}>
                    Font Loading Error
                </Text>
                <Text style={{ fontSize: 14, textAlign: 'center', color: '#666' }}>
                    Failed to load fonts. Please restart the app.
                </Text>
                <Text style={{ fontSize: 12, marginTop: 10, color: '#999' }}>
                    {error.message}
                </Text>
            </View>
        );
    }
    // Show loading indicator while fonts are loading or update is downloading
    if (!loaded || !isReady || !hasHydrated) {
        const loadingMessage = "Memuat TPM Super App...";
        return (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: themeColors.background }}>
                <ActivityIndicator size="large" color="#3b82f6" />
                <Text style={{ marginTop: 16, fontSize: 14, color: '#666', fontWeight: '600' }}>
                    {loadingMessage}
                </Text>
            </View>
        );
    }
    const inAppShell = isAuthenticated && segments[0] !== '(auth)' && segments[0] !== 'landing' && segments[0] !== 'index' && segments[0] !== '(security)' && segments[0] !== 'receipt' && segments[0] !== 's';
    const isDesktopWeb = Platform.OS === 'web' && !webMobilePreview && windowWidth >= LAYOUT.desktopBreakpoint;
    const showSidebar = isDesktopWeb && inAppShell && (user?.role === 'ADMIN' || user?.role === 'MANAGER' || user?.role === 'BENGKEL');
    const renderAppContent = (tabBarMode: 'bar' | 'quick-only') => (
        <>
            <BackgroundServices />
            {Platform.OS === 'android' ? <ReceiptHtmlCaptureHost /> : null}
            <ConnectivityBanner />
            <OfflineQueueSheet />
            <ErrorBoundary>
                <BottomSheetModalProvider>
                    <Stack screenOptions={STACK_SCREEN_OPTIONS}>
                        <Stack.Screen name="index" options={NO_HEADER} />
                        <Stack.Screen name="landing" options={NO_HEADER} />
                        <Stack.Screen name="(auth)" options={NO_HEADER} />
                        <Stack.Screen name="(tabs)" options={NO_HEADER} />
                        <Stack.Screen name="(security)" options={NO_HEADER} />
                        <Stack.Screen name="bengkel" options={NO_HEADER} />
                        <Stack.Screen name="finance" options={NO_HEADER} />
                        <Stack.Screen name="jasa-angkut" options={NO_HEADER} />
                        <Stack.Screen name="laporan" options={NO_HEADER} />
                        <Stack.Screen name="master-data" options={NO_HEADER} />
                        <Stack.Screen name="mobil" options={NO_HEADER} />
                        <Stack.Screen name="receipt" options={NO_HEADER} />
                        <Stack.Screen name="s" options={NO_HEADER} />
                        <Stack.Screen name="sdm" options={NO_HEADER} />
                        <Stack.Screen name="settings" options={NO_HEADER} />
                        <Stack.Screen name="monitor" options={NO_HEADER} />
                        <Stack.Screen name="+not-found" options={NOT_FOUND_OPTIONS} />
                    </Stack>
                                    {/* Global Custom Bottom Navigation */}
                    {inAppShell && (user?.role === 'ADMIN' || user?.role === 'BENGKEL') && (
                        <CustomTabBar mode={tabBarMode} />
                    )}
                </BottomSheetModalProvider>
            </ErrorBoundary>
        </>
    );
    const showMobilePreview = Platform.OS === 'web' && webMobilePreview && windowWidth > 640;
    const previewIsLandscape = webPreviewOrientation === 'landscape';
    const previewWidth = previewIsLandscape ? 844 : 430;
    const previewHeight = previewIsLandscape ? 390 : 844;
    const webControlButtonStyle = {
        minHeight: 44,
        borderRadius: 22,
        paddingHorizontal: 14,
        flexDirection: 'row' as const,
        gap: 8,
        backgroundColor: 'rgba(255,255,255,0.95)',
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.1,
        shadowRadius: 8,
        elevation: 4,
    };
    const webControlLabelStyle = { fontSize: 13, fontWeight: '600' as const, color: themeColors.text };
    return (
        <SafeAreaProvider>
            <GestureHandlerRootView style={[{ flex: 1 }, theme]}>
                {showMobilePreview ? (
                    <View style={{ flex: 1, backgroundColor: themeColors.background, alignItems: 'center', justifyContent: 'center' }}>
                        <View
                            className="bg-background"
                            style={{
                                width: previewWidth,
                                height: previewHeight,
                                maxWidth: '96vw' as any,
                                maxHeight: '92vh' as any,
                                overflow: 'hidden',
                                position: 'relative',
                                borderRadius: previewIsLandscape ? 20 : 32,
                                shadowColor: '#000',
                                shadowOffset: { width: 0, height: 12 },
                                shadowOpacity: 0.08,
                                shadowRadius: 24,
                                elevation: 8,
                            }}
                        >
                            {renderAppContent('bar')}
                        </View>
                        <View
                            style={{
                                position: 'absolute',
                                top: 24,
                                right: 24,
                                zIndex: 99999,
                                flexDirection: 'row',
                                gap: 10,
                            }}
                        >
                            <Pressable
                                onPress={() => setWebPreviewOrientation(previewIsLandscape ? 'portrait' : 'landscape')}
                                accessibilityRole="button"
                                accessibilityLabel={previewIsLandscape ? 'Pratinjau portrait' : 'Pratinjau landscape'}
                                style={webControlButtonStyle}
                            >
                                <RotateCw size={16} color={themeColors.text} />
                                <Text style={webControlLabelStyle}>{previewIsLandscape ? 'Portrait' : 'Landscape'}</Text>
                            </Pressable>
                            <Pressable
                                onPress={() => setWebMobilePreview(false)}
                                accessibilityRole="button"
                                accessibilityLabel="Tampilan desktop"
                                style={webControlButtonStyle}
                            >
                                <Monitor size={16} color={themeColors.text} />
                                <Text style={webControlLabelStyle}>Desktop</Text>
                            </Pressable>
                        </View>
                    </View>
                ) : isDesktopWeb && inAppShell ? (
                    // Shell desktop: sidebar (bila peran punya navigasi utama) +
                    // konten terpusat selebar maksimum, tidak lagi meregang penuh.
                    // Peran unit tanpa sidebar tetap mendapat konten terpusat.
                    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: themeColors.background }}>
                        {showSidebar && (
                            <DesktopSidebar onPreviewMobile={() => setWebMobilePreview(true)} />
                        )}
                        <View style={{ flex: 1, alignItems: 'center' }}>
                            <View style={{ flex: 1, width: '100%', maxWidth: LAYOUT.contentMaxWidth, position: 'relative' }}>
                                {renderAppContent(showSidebar ? 'quick-only' : 'bar')}
                            </View>
                        </View>
                        {!showSidebar && (
                            <View style={{ position: 'absolute', top: 24, right: 24, zIndex: 99999 }}>
                                <Pressable
                                    onPress={() => setWebMobilePreview(true)}
                                    accessibilityRole="button"
                                    accessibilityLabel="Pratinjau mobile"
                                    style={webControlButtonStyle}
                                >
                                    <Smartphone size={16} color={themeColors.text} />
                                    <Text style={webControlLabelStyle}>Pratinjau mobile</Text>
                                </Pressable>
                            </View>
                        )}
                    </View>
                ) : (
                    <>
                        {renderAppContent('bar')}
                        {Platform.OS === 'web' && windowWidth > 640 && (
                            <View
                                style={{
                                    position: 'absolute',
                                    top: 24,
                                    right: 24,
                                    zIndex: 99999,
                                    flexDirection: 'row',
                                    gap: 10,
                                }}
                            >
                                <Pressable
                                    onPress={() => setWebMobilePreview(true)}
                                    accessibilityRole="button"
                                    accessibilityLabel="Pratinjau mobile"
                                    style={webControlButtonStyle}
                                >
                                    <Smartphone size={16} color={themeColors.text} />
                                    <Text style={webControlLabelStyle}>Pratinjau mobile</Text>
                                </Pressable>
                            </View>
                        )}
                    </>
                )}
            </GestureHandlerRootView>
        </SafeAreaProvider>
    );
}
export default function RootLayout() {
    return (
        <QueryClientProvider client={queryClient}>
            <AlertProvider>
                <RootLayoutContent />
            </AlertProvider>
        </QueryClientProvider>
    );
}
