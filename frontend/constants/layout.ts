/**
 * Token layout bersama. Dipakai primitif dan shell supaya lebar konten,
 * target sentuh, dan ukuran label minimum konsisten antar halaman.
 */
export const LAYOUT = {
    /** Target sentuh minimum (dp) untuk semua kontrol interaktif. */
    minTouchTarget: 44,
    /** Label terkecil yang boleh tampil ke pengguna (dp). */
    minLabelSize: 12,
    /** Lebar maksimum konten di layar lebar; di atas ini konten terpusat. */
    contentMaxWidth: 1200,
    /** Lebar sidebar desktop web. */
    sidebarWidth: 248,
    /** Breakpoint shell desktop web (selaras hooks/useResponsive lg). */
    desktopBreakpoint: 1024,
} as const;
