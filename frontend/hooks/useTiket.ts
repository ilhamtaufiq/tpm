import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { tiketService, TiketCreateData, TiketStatus, UploadAsset } from '../services/tiket';

export const useTiketList = (status?: TiketStatus) =>
    useQuery({
        queryKey: ['tiket', 'list', status ?? 'SEMUA'],
        queryFn: () => tiketService.list(status),
        refetchInterval: 60_000,
    });

export const useTiketDetail = (id: number) =>
    useQuery({
        queryKey: ['tiket', 'detail', id],
        queryFn: () => tiketService.get(id),
        enabled: !!id,
        refetchInterval: 30_000,
    });

export const useCreateTiket = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (data: TiketCreateData) => tiketService.create(data),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['tiket'] }),
    });
};

export const useUpdateTiketStatus = (id: number) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (status: TiketStatus) => tiketService.updateStatus(id, status),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['tiket'] }),
    });
};

export const useAddTiketKomentar = (id: number) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (isi: string) => tiketService.addKomentar(id, isi),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['tiket'] }),
    });
};

export const useUploadTiketLampiran = (id: number) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (files: UploadAsset[]) => tiketService.uploadLampiran(id, files),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['tiket'] }),
    });
};

export const useDeleteTiketLampiran = (id: number) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (lampiranId: number) => tiketService.deleteLampiran(id, lampiranId),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['tiket'] }),
    });
};
