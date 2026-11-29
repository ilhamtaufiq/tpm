import api from '../utils/api';

// --- Customer Interfaces ---
export interface Vehicle {
    id?: number;
    plat_nomor: string;
    jenis_unit: string;
    catatan?: string;
}

export interface Customer {
    id: number;
    kode: string;
    nama: string;
    tipe: string; // 'Perorangan' | 'Perusahaan'
    alamat?: string;
    kota?: string;
    telepon?: string;
    email?: string;
    npwp?: string;
    catatan?: string;
    vehicles?: Vehicle[];
    created_at: string;
    updated_at: string;
}

export interface CustomerSummary {
    customer: Customer;
    total_transaksi: number;
    total_piutang: number;
    transaksi_terakhir?: string;
}

// --- Supplier Interfaces ---
export interface Supplier {
    id: number;
    kode: string;
    nama: string;
    alamat?: string;
    kota?: string;
    telepon?: string;
    email?: string;
    npwp?: string;
    rekening?: string;
    bank?: string;
    catatan?: string;
    created_at: string;
    updated_at: string;
}

// --- Asset Interfaces ---
export interface Asset {
    id: number;
    kode: string;
    nama: string;
    kategori: string;
    tanggal_beli: string;
    harga_beli: number;
    nilai_residu: number;
    umur_ekonomis: number;
    status: string;
    lokasi?: string;
    catatan?: string;
    /** KAS / HUTANG / SETORAN_MODAL — kosong untuk aset lama / import saldo awal. */
    sumber_dana?: 'KAS' | 'HUTANG' | 'SETORAN_MODAL' | null;
    penyusutan_per_bulan?: number;
    akumulasi_penyusutan?: number;
    nilai_buku?: number;
    sumber_aset?: 'MANUAL' | 'MOBIL' | 'ARMADA' | null;
    tanggal_jual?: string | null;
    harga_jual?: number | null;
    created_at: string;
}

export interface AssetPenyusutan {
    id: number;
    aset_id: number;
    periode: string;
    nominal: number;
    catatan?: string | null;
    dibatalkan_at?: string | null;
    alasan_batal?: string | null;
    created_at?: string | null;
}

export interface AssetJualPayload {
    tanggal_jual: string;
    harga_jual: number;
    metode: 'TUNAI' | 'TRANSFER';
    kas_jenis: 'KAS_UTAMA' | 'BANK_UTAMA';
}

export interface AssetJualResult {
    id: number;
    kode: string;
    status: string;
    tanggal_jual: string;
    harga_jual: number;
    nilai_buku: number;
    laba_rugi_pelepasan: number;
}

export interface AssetPaymentItem {
    metode: 'TUNAI' | 'TRANSFER';
    jumlah: number;
    kas_jenis?: string;
}

/** Payload pembelian aset (seperti pembelian spare part). */
export type AssetPurchasePayload = Partial<Omit<Asset, 'sumber_dana'>> & {
    sumber_dana?: 'KAS' | 'HUTANG' | 'SETORAN_MODAL';
    payments?: AssetPaymentItem[];
    supplier_id?: number;
    nama_penjual?: string;
};

// --- Service ---
export const masterDataService = {
    // =============================================
    // CUSTOMER METHODS
    // =============================================
    getCustomerList: async (params?: {
        skip?: number;
        limit?: number;
        search?: string;
        tipe?: string;
        kota?: string;
        sort_by?: string;
        sort_order?: 'asc' | 'desc';
    }) => {
        const response = await api.get('/customers', { params });
        return response.data;
    },

    searchCustomers: async (q: string, limit: number = 10) => {
        const response = await api.get('/customers/search', { params: { q, limit } });
        return response.data;
    },

    getCustomerCities: async (): Promise<string[]> => {
        const response = await api.get('/customers/cities');
        return response.data;
    },

    getCustomer: async (id: number): Promise<Customer> => {
        const response = await api.get(`/customers/${id}`);
        return response.data;
    },

    getCustomerSummary: async (id: number): Promise<CustomerSummary> => {
        const response = await api.get(`/customers/${id}/summary`);
        return response.data;
    },

    getCustomerPiutang: async (id: number) => {
        const response = await api.get(`/customers/${id}/piutang`);
        return response.data;
    },

    getCustomerTransactions: async (id: number, params?: { skip?: number; limit?: number; source?: string }) => {
        const response = await api.get(`/customers/${id}/transactions`, { params });
        return response.data;
    },

    createCustomer: async (data: Partial<Customer>): Promise<Customer> => {
        const response = await api.post('/customers', data);
        return response.data;
    },

    updateCustomer: async (id: number, data: Partial<Customer>): Promise<Customer> => {
        const response = await api.put(`/customers/${id}`, data);
        return response.data;
    },

    deleteCustomer: async (id: number) => {
        const response = await api.delete(`/customers/${id}`);
        return response.data;
    },

    // =============================================
    // SUPPLIER METHODS
    // =============================================
    getSupplierList: async (params?: {
        skip?: number;
        limit?: number;
        search?: string;
        kota?: string;
        sort_by?: string;
        sort_order?: 'asc' | 'desc';
    }) => {
        const response = await api.get('/suppliers', { params });
        return response.data;
    },

    searchSuppliers: async (q: string, limit: number = 10) => {
        const response = await api.get('/suppliers/search', { params: { q, limit } });
        return response.data;
    },

    getSupplierCities: async (): Promise<string[]> => {
        const response = await api.get('/suppliers/cities');
        return response.data;
    },

    getSupplier: async (id: number): Promise<Supplier> => {
        const response = await api.get(`/suppliers/${id}`);
        return response.data;
    },

    createSupplier: async (data: Partial<Supplier>): Promise<Supplier> => {
        const response = await api.post('/suppliers', data);
        return response.data;
    },

    updateSupplier: async (id: number, data: Partial<Supplier>): Promise<Supplier> => {
        const response = await api.put(`/suppliers/${id}`, data);
        return response.data;
    },

    deleteSupplier: async (id: number) => {
        const response = await api.delete(`/suppliers/${id}`);
        return response.data;
    },

    // =============================================
    // MASTER DATA STATS
    // =============================================
    getMasterDataStats: async () => {
        const response = await api.get('/master-data/stats');
        return response.data;
    },

    // =============================================
    // ASSET METHODS
    // =============================================
    getAssetList: async (params?: {
        page?: number;
        size?: number;
        search?: string;
        kategori?: string;
        status?: string;
    }) => {
        const response = await api.get('/assets', { params });
        return response.data;
    },

    getAsset: async (id: number): Promise<Asset> => {
        const response = await api.get(`/assets/${id}`);
        return response.data;
    },

    createAsset: async (data: AssetPurchasePayload): Promise<Asset> => {
        const response = await api.post('/assets', data);
        return response.data;
    },

    updateAsset: async (id: number, data: Partial<Asset>): Promise<Asset> => {
        const response = await api.put(`/assets/${id}`, data);
        return response.data;
    },

    getPenyusutanAset: async (id: number): Promise<AssetPenyusutan[]> => {
        const response = await api.get(`/assets/${id}/penyusutan`);
        return response.data;
    },

    catatPenyusutanAset: async (id: number, payload: { periode: string; nominal: number; catatan?: string }): Promise<AssetPenyusutan> => {
        const response = await api.post(`/assets/${id}/penyusutan`, payload);
        return response.data;
    },

    batalPenyusutanAset: async (id: number, entryId: number, alasan: string): Promise<AssetPenyusutan> => {
        const response = await api.post(`/assets/${id}/penyusutan/${entryId}/batal`, { alasan });
        return response.data;
    },

    jualAsset: async (id: number, payload: AssetJualPayload): Promise<AssetJualResult> => {
        const response = await api.post(`/assets/${id}/jual`, payload);
        return response.data;
    },

    deleteAsset: async (id: number) => {
        const response = await api.delete(`/assets/${id}`);
        return response.data;
    },

    getAssetStats: async () => {
        const response = await api.get('/assets/summary/stats');
        return response.data;
    },
};
