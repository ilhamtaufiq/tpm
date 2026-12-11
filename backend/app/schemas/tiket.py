from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

StatusLiteral = Literal["BARU", "DIPROSES", "SELESAI"]


class TiketCreate(BaseModel):
    judul: str = Field(..., min_length=3, max_length=150)
    deskripsi: str = Field(..., min_length=3)
    kategori: str = Field("LAINNYA", max_length=30)
    prioritas: str = Field("NORMAL", max_length=10)


class TiketUpdate(BaseModel):
    status: Optional[StatusLiteral] = None


class KomentarCreate(BaseModel):
    isi: str = Field(..., min_length=1)


class KomentarOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: Optional[int] = None
    is_bot: bool = False
    isi: str
    created_at: datetime


class LampiranOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    tiket_id: int
    file_path: str
    file_name: str
    content_type: str = ""
    created_at: datetime


class TiketListOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    nomor: str
    user_id: int
    kategori: str
    judul: str
    status: str
    prioritas: str
    created_at: datetime
    updated_at: datetime


class TiketOut(TiketListOut):
    deskripsi: str
    closed_at: Optional[datetime] = None
    komentar: List[KomentarOut] = []
    lampiran: List[LampiranOut] = []
