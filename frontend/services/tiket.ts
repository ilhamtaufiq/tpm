import api from '../utils/api';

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
};
