import os
import shutil
import uuid
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, File, HTTPException, Query, UploadFile

from app.api.deps import DBSession, ManagerUser
from app.config import settings
from app.models.tiket import (
    STATUS_BARU,
    STATUS_DIPROSES,
    STATUS_SELESAI,
    Tiket,
    TiketKomentar,
    TiketLampiran,
)
from app.schemas.tiket import (
    KomentarCreate,
    KomentarOut,
    LampiranOut,
    TiketCreate,
    TiketListOut,
    TiketOut,
    TiketUpdate,
)

router = APIRouter(prefix="/tiket", tags=["Tiket"])


def _next_nomor(db) -> str:
    today = datetime.now()
    prefix = f"TKT-{today:%Y%m%d}-"
    last = (
        db.query(Tiket.nomor)
        .filter(Tiket.nomor.like(f"{prefix}%"))
        .order_by(Tiket.nomor.desc())
        .first()
    )
    seq = int(last[0].rsplit("-", 1)[1]) + 1 if last else 1
    return f"{prefix}{seq:04d}"


@router.post("", response_model=TiketOut, status_code=201)
def create_tiket(payload: TiketCreate, db: DBSession, current_user: ManagerUser):
    tiket = Tiket(
        nomor=_next_nomor(db),
        user_id=current_user.id,
        kategori=payload.kategori.upper(),
        judul=payload.judul.strip(),
        deskripsi=payload.deskripsi.strip(),
        prioritas=payload.prioritas.upper(),
        status=STATUS_BARU,
    )
    db.add(tiket)
    db.commit()
    db.refresh(tiket)
    return tiket


@router.get("", response_model=list[TiketListOut])
def list_tiket(
    db: DBSession,
    current_user: ManagerUser,
    status: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
):
    query = db.query(Tiket).order_by(Tiket.created_at.desc())
    if status:
        query = query.filter(Tiket.status == status.upper())
    return query.limit(limit).all()


@router.get("/{tiket_id}", response_model=TiketOut)
def get_tiket(tiket_id: int, db: DBSession, current_user: ManagerUser):
    tiket = db.query(Tiket).filter(Tiket.id == tiket_id).first()
    if not tiket:
        raise HTTPException(status_code=404, detail="Tiket tidak ditemukan")
    return tiket


@router.patch("/{tiket_id}", response_model=TiketOut)
def update_tiket(
    tiket_id: int, payload: TiketUpdate, db: DBSession, current_user: ManagerUser
):
    tiket = db.query(Tiket).filter(Tiket.id == tiket_id).first()
    if not tiket:
        raise HTTPException(status_code=404, detail="Tiket tidak ditemukan")

    if payload.status:
        status = payload.status
        if status == STATUS_SELESAI and tiket.status != STATUS_SELESAI:
            tiket.closed_at = datetime.now()
        if status != STATUS_SELESAI:
            tiket.closed_at = None
        tiket.status = status

    db.commit()
    db.refresh(tiket)
    return tiket


@router.post("/{tiket_id}/komentar", response_model=KomentarOut, status_code=201)
def add_komentar(
    tiket_id: int, payload: KomentarCreate, db: DBSession, current_user: ManagerUser
):
    tiket = db.query(Tiket).filter(Tiket.id == tiket_id).first()
    if not tiket:
        raise HTTPException(status_code=404, detail="Tiket tidak ditemukan")
    if tiket.status == STATUS_SELESAI:
        raise HTTPException(status_code=400, detail="Tiket sudah selesai")

    komentar = TiketKomentar(
        tiket_id=tiket.id,
        user_id=current_user.id,
        is_bot=False,
        isi=payload.isi.strip(),
    )
    db.add(komentar)
    if tiket.status == STATUS_BARU:
        tiket.status = STATUS_DIPROSES
    db.commit()
    db.refresh(komentar)
    return komentar


TIKET_MAX_BYTES = 10 * 1024 * 1024
DOKUMEN_EXTS = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx",
    ".csv", ".txt", ".ppt", ".pptx", ".zip", ".rar",
}


def _lampiran_dir(tiket_id: int) -> str:
    base = os.path.realpath(settings.upload_full_path)
    path = os.path.join(base, "tiket", str(tiket_id))
    os.makedirs(path, exist_ok=True)
    return path


@router.post("/{tiket_id}/lampiran", response_model=list[LampiranOut], status_code=201)
def upload_lampiran(
    tiket_id: int,
    db: DBSession,
    current_user: ManagerUser,
    files: List[UploadFile] = File(...),
):
    tiket = db.query(Tiket).filter(Tiket.id == tiket_id).first()
    if not tiket:
        raise HTTPException(status_code=404, detail="Tiket tidak ditemukan")
    if tiket.status == STATUS_SELESAI:
        raise HTTPException(status_code=400, detail="Tiket sudah selesai")

    prepared = []
    for f in files:
        ct = (f.content_type or "").lower()
        ext = os.path.splitext(f.filename or "")[1].lower()
        if not ct.startswith("image/") and ext not in DOKUMEN_EXTS:
            raise HTTPException(
                status_code=400,
                detail="Hanya gambar atau dokumen (PDF/Word/Excel/CSV/TXT/ZIP) yang dapat dilampirkan",
            )
        f.file.seek(0, os.SEEK_END)
        size = f.file.tell()
        f.file.seek(0)
        if size > TIKET_MAX_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Ukuran {f.filename} melebihi {TIKET_MAX_BYTES // (1024 * 1024)} MB",
            )
        if not ext:
            ext = ".jpg" if ct.startswith("image/") else ".bin"
        prepared.append((f, ct, ext))

    folder = _lampiran_dir(tiket.id)
    rows: list[TiketLampiran] = []
    for f, ct, ext in prepared:
        name = f"{uuid.uuid4().hex}{ext}"
        with open(os.path.join(folder, name), "wb") as buffer:
            shutil.copyfileobj(f.file, buffer)
        row = TiketLampiran(
            tiket_id=tiket.id,
            file_path=f"tiket/{tiket.id}/{name}",
            file_name=(f.filename or name)[:255],
            content_type=ct,
            uploaded_by=current_user.id,
        )
        db.add(row)
        rows.append(row)

    if tiket.status == STATUS_BARU:
        tiket.status = STATUS_DIPROSES
    db.commit()
    for row in rows:
        db.refresh(row)
    return rows


@router.delete("/{tiket_id}/lampiran/{lampiran_id}")
def delete_lampiran(
    tiket_id: int, lampiran_id: int, db: DBSession, current_user: ManagerUser
):
    row = (
        db.query(TiketLampiran)
        .filter(TiketLampiran.id == lampiran_id, TiketLampiran.tiket_id == tiket_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan")

    full_path = os.path.join(os.path.realpath(settings.upload_full_path), row.file_path)
    db.delete(row)
    db.commit()
    try:
        os.remove(full_path)
    except FileNotFoundError:
        pass
    return {"message": "Lampiran dihapus"}
