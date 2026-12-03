import { useQuery, useMutation, useQueryClient, useInfiniteQuery, keepPreviousData } from '@tanstack/react-query';
import { bengkelService, SparePart } from '../services/bengkel';

// =============================================
// TRANSAKSI BENGKEL
// =============================================
export const useTransaksiBengkelList = (params?: any, options?: any) => {
    return useQuery<any>({
        queryKey: ['transaksi_bengkel', params],
        queryFn: () => bengkelService.getTransaksi(params),
        ...options,
    });
};

// Daftar Antrian dipaginasi dari server. Filter status & pencarian dikirim ke backend,
// sehingga "Semua" dan chip tidak lagi hanya melihat 100 baris teratas.
const ANTRIAN_PAGE_SIZE = 25;

export const useTransaksiBengkelAntrian = (params?: any, options?: any) => {
    return useInfiniteQuery<any, Error, any, any[], number>({
        queryKey: ['transaksi_bengkel', 'antrian', params],
        queryFn: ({ pageParam }) =>
            bengkelService.getTransaksi({ ...params, skip: pageParam, limit: ANTRIAN_PAGE_SIZE }),
        initialPageParam: 0,
        getNextPageParam: (lastPage, allPages) => {
            const loaded = allPages.reduce((n, p) => n + (p?.data?.length ?? 0), 0);
            return loaded < Number(lastPage?.total ?? 0) ? loaded : undefined;
        },
        ...options,
    });
};

export const useTransaksiBengkelSummary = (params?: any, options?: any) => {
    return useQuery<any>({
        queryKey: ['transaksi_bengkel_summary', params],
        queryFn: () => bengkelService.getTransaksiSummary(params),
        ...options
    });
};

export const useTransaksiBengkelDetail = (id?: number | null, options?: any) => {
    return useQuery<any>({
        queryKey: ['transaksi_bengkel_detail', id],
        queryFn: () => bengkelService.getDetailTransaksi(id as number),
        enabled: !!id,
        ...options,
    });
};

export const useCreateTransaksiBengkel = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: bengkelService.createTransaksi,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_summary'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['recent_activity'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_list'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['laba_rugi_report'] });
        },
    });
};

export const useUpdateTransaksiBengkel = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            bengkelService.updateTransaksi(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_summary'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['recent_activity'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_list'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['laba_rugi_report'] });
        },
    });
};

export const useUpdateTransaksiBengkelPayment = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            bengkelService.updateTransaksiPayment(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_summary'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['recent_activity'] });
            queryClient.invalidateQueries({ queryKey: ['piutang'] });
            queryClient.invalidateQueries({ queryKey: ['laba_rugi_report'] });
        },
    });
};

export const useUpdateTransaksiBengkelStatus = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, status }: { id: number; status: string }) =>
            bengkelService.updateTransaksiStatus(id, status),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_summary'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['recent_activity'] });
        },
    });
};

export const useUpdateTransaksiBengkelDetailTanggal = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ transaksiId, jenis, detailId, tanggal }: {
            transaksiId: number;
            jenis: 'part' | 'jasa';
            detailId: number;
            tanggal: string;
        }) => bengkelService.updateDetailTanggal(transaksiId, jenis, detailId, tanggal),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
        },
    });
};

export const useVoidTransaksiBengkel = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, alasan }: { id: number; alasan: string }) => bengkelService.voidTransaksi(id, alasan),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_summary'] });
            queryClient.invalidateQueries({ queryKey: ['transaksi_bengkel_detail'] });
            queryClient.invalidateQueries({ queryKey: ['recent_activity'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_list'] });
            queryClient.invalidateQueries({ queryKey: ['piutang_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['laba_rugi_report'] });
            queryClient.invalidateQueries({ queryKey: ['neraca_report'] });
            queryClient.invalidateQueries({ queryKey: ['perubahan_modal_report'] });
        },
    });
};

// =============================================
// SPARE PARTS
// =============================================
export const useSparePartsList = (params?: any) => {
    return useInfiniteQuery({
        queryKey: ['spare_parts', params],
        queryFn: ({ pageParam = 0 }) => 
            bengkelService.getSpareParts({ ...params, skip: pageParam }),
        getNextPageParam: (lastPage) => {
            const nextSkip = lastPage.page * lastPage.size;
            return nextSkip < lastPage.total ? nextSkip : undefined;
        },
        initialPageParam: 0,
        // Saat kata pencarian berganti, hasil lama tetap tampil sampai hasil baru datang
        // (tanpa ini daftar berkedip hilang di setiap ketikan).
        placeholderData: keepPreviousData,
    });
};

export const useSparePartDetail = (id?: number | null, options?: any) => {
    return useQuery<SparePart & { kode_part?: string; merek?: string; lokasi_rak?: string }>({
        queryKey: ['spare_parts_detail', id],
        queryFn: () => bengkelService.getSparePartById(id as number),
        enabled: !!id,
        ...options,
    });
};

export const useLowStockParts = () => {
    return useQuery({
        queryKey: ['spare_parts_low_stock'],
        queryFn: () => bengkelService.getLowStockParts(),
    });
};

export const useSparePartStats = () => {
    return useQuery({
        queryKey: ['spare_parts_stats'],
        queryFn: () => bengkelService.getSparePartStats(),
    });
};

export const useCreateSparePart = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: bengkelService.createSparePart,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
        },
    });
};

export const useBulkDeleteSpareParts = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (ids: number[]) => bengkelService.bulkDeleteSpareParts(ids),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts_low_stock'] });
        },
    });
};

export const useExportSpareParts = () => {
    return useMutation({
        mutationFn: (ids?: number[]) => bengkelService.exportSpareParts(ids),
    });
};

export const useUpdateSparePartStock = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, quantity, operation }: { id: number; quantity: number; operation: 'add' | 'subtract' }) => 
            bengkelService.updateSparePartStock(id, quantity, operation),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts_low_stock'] });
        },
    });
};

export const useUpdateSparePart = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            bengkelService.updateSparePart(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts_low_stock'] });
        },
    });
};

export const useUploadSparePartImage = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, formData }: { id: number; formData: FormData }) =>
            bengkelService.uploadSparePartImage(id, formData),
        onSuccess: (data, variables) => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts', variables.id] });
        },
    });
};

export const useDeleteSparePart = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: number) => bengkelService.deleteSparePart(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts_low_stock'] });
        },
    });
};

export const useImportSpareParts = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (formData: FormData) => bengkelService.importSpareParts(formData),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts_low_stock'] });
        },
    });
};

export const useNextSparePartKode = () => {
    return useQuery({
        queryKey: ['spare_parts_next_kode'],
        queryFn: () => bengkelService.getNextSparePartKode(),
        enabled: false,
    });
};

export const useSparePartStockValue = () => {
    return useQuery({
        queryKey: ['spare_parts_stock_value'],
        queryFn: () => bengkelService.getStockValue(),
    });
};

// =============================================
// PEMBELIAN PARTS
// =============================================
export const usePembelianPartsList = (params?: any) => {
    return useQuery({
        queryKey: ['pembelian_parts', params],
        queryFn: () => bengkelService.getPembelianParts(params),
    });
};

export const useCreatePembelianParts = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (data: any) => bengkelService.createPembelianParts(data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['pembelian_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['hutang_list'] });
            queryClient.invalidateQueries({ queryKey: ['hutang_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard_summary'] });
        },
    });
};

export const useUpdatePembelianParts = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) => bengkelService.updatePembelianParts(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['pembelian_parts'] });
            queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
            queryClient.invalidateQueries({ queryKey: ['hutang_list'] });
            queryClient.invalidateQueries({ queryKey: ['hutang_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard_summary'] });
        },
    });
};

// =============================================
// PENGELUARAN
// =============================================
export const usePengeluaranList = (params?: any) => {
    return useQuery({
        queryKey: ['pengeluaran', params],
        queryFn: () => bengkelService.getPengeluaran(params),
    });
};

export const usePengeluaranSummary = () => {
    return useQuery({
        queryKey: ['pengeluaran_summary'],
        queryFn: () => bengkelService.getPengeluaranSummary(),
    });
};

export const useCreatePengeluaran = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: bengkelService.createPengeluaran,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['pengeluaran'] });
            queryClient.invalidateQueries({ queryKey: ['pengeluaran_summary'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
            queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard_summary'] });
        },
    });
};

// =============================================
// RETUR PEMBELIAN SPARE PART
// =============================================
export const useReturPembelianList = (pembelianId?: number | null) => {
    return useQuery<any[]>({
        queryKey: ['retur_pembelian', pembelianId],
        queryFn: () => bengkelService.getReturPembelian(pembelianId as number),
        enabled: !!pembelianId,
    });
};

export const useReturPembelianPreview = (pembelianId: number | null | undefined, data: any, enabled: boolean) => {
    return useQuery<any>({
        queryKey: ['retur_pembelian_preview', pembelianId, data],
        queryFn: () => bengkelService.previewReturPembelian(pembelianId as number, data),
        enabled: !!pembelianId && enabled,
        staleTime: 0,
    });
};

const invalidateSetelahRetur = (queryClient: ReturnType<typeof useQueryClient>) => {
    queryClient.invalidateQueries({ queryKey: ['retur_pembelian'] });
    queryClient.invalidateQueries({ queryKey: ['pembelian_parts'] });
    queryClient.invalidateQueries({ queryKey: ['spare_parts'] });
    queryClient.invalidateQueries({ queryKey: ['hutang_list'] });
    queryClient.invalidateQueries({ queryKey: ['hutang_summary'] });
    queryClient.invalidateQueries({ queryKey: ['kas_bank_balances'] });
    queryClient.invalidateQueries({ queryKey: ['kas_bank_list'] });
    queryClient.invalidateQueries({ queryKey: ['laba_rugi_report'] });
};

export const useCreateReturPembelian = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ pembelianId, data }: { pembelianId: number; data: any }) =>
            bengkelService.createReturPembelian(pembelianId, data),
        onSuccess: () => invalidateSetelahRetur(queryClient),
    });
};

export const useBatalReturPembelian = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (returId: number) => bengkelService.batalReturPembelian(returId),
        onSuccess: () => invalidateSetelahRetur(queryClient),
    });
};
