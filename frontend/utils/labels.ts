/**
 * Label manusia untuk kode internal (enum/akun) yang tampil ke pengguna.
 * Nilai data dan API tidak diubah; ini hanya pemetaan tampilan.
 */
const KNOWN_LABELS: Record<string, string> = {
    KAS_UTAMA: 'Kas Utama',
    KAS_UNIT_BENGKEL: 'Kas Unit Bengkel',
    KAS_UNIT_JASA_ANGKUT: 'Kas Unit Jasa Angkut',
    KAS_UNIT_MOBIL: 'Kas Unit Mobil',
    BELUM_LUNAS: 'Belum lunas',
    LUNAS: 'Lunas',
    UNPAID: 'Belum lunas',
    PAID: 'Lunas',
    PARTIAL: 'Sebagian',
    PENDING: 'Menunggu',
    TUNAI: 'Tunai',
    TRANSFER: 'Transfer',
    KREDIT: 'Kredit',
    QRIS: 'QRIS',
};

/** "KAS_UNIT_BENGKEL" -> "Kas Unit Bengkel"; kode tak dikenal dirapikan seperlunya. */
export function labelKode(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) return '-';
    const upper = raw.toUpperCase();
    if (KNOWN_LABELS[upper]) return KNOWN_LABELS[upper];
    if (/^[A-Z0-9_]+$/.test(upper) && upper.includes('_')) {
        return upper
            .replace(/^BANK_/, 'Bank ')
            .split('_')
            .filter(Boolean)
            .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
            .join(' ');
    }
    return raw;
}

/** Ganti kode internal di dalam kalimat, mis. subtitle aktivitas dari server. */
export function labelKodeDalamTeks(text: unknown): string {
    return String(text ?? '').replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (code) => labelKode(code));
}
