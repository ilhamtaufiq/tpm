from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.api.deps import DBSession, ManagerUser
from app.models.tiket import (
    STATUS_BARU,
    STATUS_DIPROSES,
    STATUS_SELESAI,
    Tiket,
    TiketKomentar,
)
from app.schemas.tiket import (
    KomentarCreate,
    KomentarOut,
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
