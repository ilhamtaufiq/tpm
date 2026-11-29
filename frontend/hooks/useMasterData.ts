import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { masterDataService, AssetJualPayload } from '../services/masterData';

// =============================================
// CUSTOMER
// =============================================
export const useCustomerList = (params?: any) => {
    return useQuery({
        queryKey: ['customers', params],
        queryFn: () => masterDataService.getCustomerList(params),
    });
};

export const useSearchCustomers = (q: string, enabled: boolean = true) => {
    return useQuery({
        queryKey: ['customers_search', q],
        queryFn: () => masterDataService.searchCustomers(q),
        enabled: enabled && q.length > 0,
    });
};

export const useCustomerCities = () => {
    return useQuery({
        queryKey: ['customer_cities'],
        queryFn: () => masterDataService.getCustomerCities(),
    });
};

export const useCustomer = (id: number) => {
    return useQuery({
        queryKey: ['customer', id],
        queryFn: () => masterDataService.getCustomer(id),
        enabled: !!id,
    });
};

export const useCustomerSummary = (id: number) => {
    return useQuery({
        queryKey: ['customer_summary', id],
        queryFn: () => masterDataService.getCustomerSummary(id),
        enabled: !!id,
    });
};

export const useCreateCustomer = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: masterDataService.createCustomer,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['customers'] });
        },
    });
};

export const useUpdateCustomer = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            masterDataService.updateCustomer(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['customers'] });
        },
    });
};

export const useDeleteCustomer = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: number) => masterDataService.deleteCustomer(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['customers'] });
        },
    });
};

// =============================================
// SUPPLIER
// =============================================
export const useSupplierList = (params?: any) => {
    return useQuery({
        queryKey: ['suppliers', params],
        queryFn: () => masterDataService.getSupplierList(params),
    });
};

export const useSearchSuppliers = (q: string, enabled: boolean = true) => {
    return useQuery({
        queryKey: ['suppliers_search', q],
        queryFn: () => masterDataService.searchSuppliers(q),
        enabled: enabled && q.length > 0,
    });
};

export const useSupplierCities = () => {
    return useQuery({
        queryKey: ['supplier_cities'],
        queryFn: () => masterDataService.getSupplierCities(),
    });
};

export const useSupplier = (id: number) => {
    return useQuery({
        queryKey: ['supplier', id],
        queryFn: () => masterDataService.getSupplier(id),
        enabled: !!id,
    });
};

export const useCreateSupplier = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: masterDataService.createSupplier,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['suppliers'] });
        },
    });
};

export const useUpdateSupplier = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            masterDataService.updateSupplier(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['suppliers'] });
        },
    });
};

export const useDeleteSupplier = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: number) => masterDataService.deleteSupplier(id),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['suppliers'] });
        },
    });
};

// =============================================
// ASSET
// =============================================
export const useAssetList = (params?: any) => {
    return useQuery({
        queryKey: ['assets', params],
        queryFn: () => masterDataService.getAssetList(params),
    });
};

export const useAsset = (id: number) => {
    return useQuery({
        queryKey: ['asset', id],
        queryFn: () => masterDataService.getAsset(id),
        enabled: !!id,
    });
};

export const useAssetStats = () => {
    return useQuery({
        queryKey: ['asset_stats'],
        queryFn: () => masterDataService.getAssetStats(),
    });
};

// Pembelian/hapus aset menulis kas, hutang & laporan — segarkan semuanya.
const ASSET_FINANCE_KEYS = [
    'assets', 'asset_stats', 'kas_bank_balances', 'kas_bank_list', 'hutang_list',
    'hutang_summary', 'neraca_report', 'capital_report', 'validate_reports', 'dashboard_summary',
];

export const useCreateAsset = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: masterDataService.createAsset,
        onSuccess: () => {
            ASSET_FINANCE_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
        },
    });
};

export const useUpdateAsset = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, data }: { id: number; data: any }) =>
            masterDataService.updateAsset(id, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets'] });
            queryClient.invalidateQueries({ queryKey: ['asset_stats'] });
        },
    });
};

export const useAssetPenyusutan = (id: number | null | undefined) => {
    return useQuery({
        queryKey: ['asset_penyusutan', id],
        queryFn: () => masterDataService.getPenyusutanAset(id as number),
        enabled: !!id,
    });
};

export const useCatatPenyusutan = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, payload }: { id: number; payload: { periode: string; nominal: number; catatan?: string } }) =>
            masterDataService.catatPenyusutanAset(id, payload),
        onSuccess: (_data, vars) => {
            queryClient.invalidateQueries({ queryKey: ['asset_penyusutan', vars.id] });
            ASSET_FINANCE_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
        },
    });
};

export const useBatalPenyusutan = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, entryId, alasan }: { id: number; entryId: number; alasan: string }) =>
            masterDataService.batalPenyusutanAset(id, entryId, alasan),
        onSuccess: (_data, vars) => {
            queryClient.invalidateQueries({ queryKey: ['asset_penyusutan', vars.id] });
            ASSET_FINANCE_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
        },
    });
};

export const useJualAsset = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, payload }: { id: number; payload: AssetJualPayload }) => masterDataService.jualAsset(id, payload),
        onSuccess: () => {
            ASSET_FINANCE_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
        },
    });
};

export const useDeleteAsset = () => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: number) => masterDataService.deleteAsset(id),
        onSuccess: () => {
            ASSET_FINANCE_KEYS.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
        },
    });
};
