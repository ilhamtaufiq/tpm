import { Platform } from 'react-native';
import api, { BASE_URL } from '../utils/api';
import { useAuthStore } from '../store/useAuthStore';

export type TiketStatus = 'BARU' | 'DIPROSES' | 'SELESAI';
export type TiketKategori = 'BUG' | 'DATA' | 'FITUR' | 'LAINNYA';

export interface TiketKomentar {
    id: number;
    user_id?: number | null;
    is_bot: boolean;
    isi: string;
    created_at: string;
}

export interface TiketListItem {
    id: number;
    nomor: string;
    user_id: number;
    kategori: string;
    judul: string;
    status: TiketStatus;
    prioritas: string;
    created_at: string;
    updated_at: string;
}

export interface TiketDetail extends TiketListItem {
    deskripsi: string;
    closed_at?: string | null;
    komentar: TiketKomentar[];
    lampiran: TiketLampiran[];
}

export interface TiketLampiran {
    id: number;
    tiket_id: number;
    file_path: string;
    file_name: string;
    content_type: string;
    created_at: string;
}

export interface UploadAsset {
    uri: string;
    name: string;
    type: string;
    blob?: Blob;
}

export interface TiketCreateData {
    judul: string;
    deskripsi: string;
    kategori: TiketKategori;
    prioritas?: string;
}

export const tiketService = {
    async list(status?: TiketStatus): Promise<TiketListItem[]> {
        const { data } = await api.get<TiketListItem[]>('/tiket', { params: status ? { status } : {} });
        return data;
    },
    async get(id: number): Promise<TiketDetail> {
        const { data } = await api.get<TiketDetail>(`/tiket/${id}`);
        return data;
    },
    async create(payload: TiketCreateData): Promise<TiketDetail> {
        const { data } = await api.post<TiketDetail>('/tiket', payload);
        return data;
    },
    async updateStatus(id: number, status: TiketStatus): Promise<TiketDetail> {
        const { data } = await api.patch<TiketDetail>(`/tiket/${id}`, { status });
        return data;
    },
    async addKomentar(id: number, isi: string): Promise<TiketKomentar> {
        const { data } = await api.post<TiketKomentar>(`/tiket/${id}/komentar`, { isi });
        return data;
    },
    async uploadLampiran(id: number, files: UploadAsset[]): Promise<TiketLampiran[]> {
        const formData = new FormData();
        for (const file of files) {
            if (Platform.OS === 'web') {
                let blob = file.blob;
                if (!blob) {
                    const res = await fetch(file.uri);
                    blob = await res.blob();
                }
                formData.append('files', blob, file.name);
            } else {
                formData.append('files', {
                    uri: file.uri,
                    name: file.name,
                    type: file.type,
                } as any);
            }
        }
        const token = useAuthStore.getState().token;
        const res = await fetch(`${BASE_URL}/tiket/${id}/lampiran`, {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            body: formData,
        });
        if (!res.ok) {
            const body = await res.json().catch(() => ({} as any));
            throw new Error(body?.detail || 'Gagal mengunggah lampiran');
        }
        return res.json();
    },
    async deleteLampiran(id: number, lampiranId: number): Promise<void> {
        await api.delete(`/tiket/${id}/lampiran/${lampiranId}`);
    },
};
