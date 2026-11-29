from typing import Optional

from fastapi import APIRouter, HTTPException, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import DBSession, CurrentUser, ManagerUser
from app.services.asset_service import AssetService
from app.schemas.keuangan import (
    AssetCreate, AssetUpdate, AssetResponse, AssetList, AssetJualRequest,
    PenyusutanAsetCreate, PenyusutanAsetBatalRequest, PenyusutanAsetResponse,
)
from app.utils.constants import AssetStatus

router = APIRouter(prefix="/assets", tags=["Assets"])


@router.post("", response_model=AssetResponse)
def create_asset(
    obj_in: AssetCreate,
    db: DBSession,
    current_user: ManagerUser,
):
    """Create new asset."""
    service = AssetService(db)
    return service.create(obj_in, current_user.id)


@router.get("", response_model=AssetList)
def get_assets(
    db: DBSession,
    current_user: ManagerUser,
    page: int = 1,
    size: int = 20,
    search: Optional[str] = None,
    kategori: Optional[str] = None,
    status: Optional[AssetStatus] = None,
):
    """Retrieve assets."""
    service = AssetService(db)
    skip = (page - 1) * size
    result = service.get_list(skip=skip, limit=size, search=search, kategori=kategori, status=status)
    
    return {
        **result,
        "page": page,
        "size": size,
        "pages": (result["total"] + size - 1) // size,
    }


@router.get("/{id}", response_model=AssetResponse)
def get_asset(
    id: int,
    db: DBSession,
    current_user: ManagerUser,
):
    """Get asset by ID."""
    service = AssetService(db)
    asset = service.get(id)
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    return asset


@router.post("/{id}/jual")
def jual_asset(
    id: int,
    data: AssetJualRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Jual / lepas aset tetap. Kas masuk sebesar harga jual; laba atau rugi pelepasan dicatat di periode penjualan."""
    service = AssetService(db)
    hasil = service.jual(id, data.tanggal_jual, data.harga_jual, data.metode, data.kas_jenis, current_user.id)
    aset = hasil["aset"]
    return {
        "id": aset.id,
        "kode": aset.kode,
        "status": aset.status.value if hasattr(aset.status, "value") else aset.status,
        "tanggal_jual": aset.tanggal_jual.isoformat(),
        "harga_jual": float(aset.harga_jual or 0),
        "nilai_buku": float(hasil["nilai_buku"]),
        "laba_rugi_pelepasan": float(hasil["laba_rugi_pelepasan"]),
    }


@router.get("/{id}/penyusutan", response_model=list[PenyusutanAsetResponse])
def list_penyusutan_aset(
    id: int,
    db: DBSession,
    current_user: ManagerUser,
):
    """Riwayat penyusutan aset (termasuk entri yang dibatalkan)."""
    return AssetService(db).list_penyusutan(id)


@router.post("/{id}/penyusutan", response_model=PenyusutanAsetResponse)
def catat_penyusutan_aset(
    id: int,
    data: PenyusutanAsetCreate,
    db: DBSession,
    current_user: ManagerUser,
):
    """Catat penyusutan satu bulan secara manual."""
    return AssetService(db).catat_penyusutan(id, data.periode, data.nominal, data.catatan, current_user.id)


@router.post("/{id}/penyusutan/{entry_id}/batal", response_model=PenyusutanAsetResponse)
def batal_penyusutan_aset(
    id: int,
    entry_id: int,
    data: PenyusutanAsetBatalRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Batalkan entri penyusutan yang salah, dengan alasan. Entri tidak dihapus fisik."""
    return AssetService(db).batal_penyusutan(id, entry_id, data.alasan)


@router.put("/{id}", response_model=AssetResponse)
def update_asset(
    id: int,
    obj_in: AssetUpdate,
    db: DBSession,
    current_user: ManagerUser,
):
    """Update asset."""
    service = AssetService(db)
    asset = service.update(id, obj_in)
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    return asset


@router.delete("/{id}")
def delete_asset(
    id: int,
    db: DBSession,
    current_user: ManagerUser,
):
    """Delete asset."""
    service = AssetService(db)
    if not service.delete(id):
        raise HTTPException(status_code=404, detail="Asset not found")
    return {"message": "Asset deleted successfully"}


@router.get("/summary/stats")
def get_asset_summary(
    db: DBSession,
    current_user: ManagerUser,
):
    """Get asset summary."""
    service = AssetService(db)
    return service.get_summary()
