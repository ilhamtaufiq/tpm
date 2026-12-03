from typing import Literal, Optional
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Query, status

from app.api.deps import DBSession, CurrentUser, ManagerUser, UnitManagerUser, BengkelPaymentUser
from app.schemas.bengkel import (
    TransaksiBengkelCreate,
    TransaksiBengkelResponse,
    TransaksiBengkelList,
    PaymentUpdate,
    DetailTanggalUpdate,
)
from app.services.transaksi_bengkel_service import TransaksiBengkelService
from app.utils.constants import PaymentStatus, PaymentMethod, WorkshopStatus


router = APIRouter(prefix="/transaksi-bengkel", tags=["Transaksi Bengkel"])


@router.post("", response_model=TransaksiBengkelResponse, status_code=status.HTTP_201_CREATED)
def create_transaksi(
    data: TransaksiBengkelCreate,
    db: DBSession,
    current_user: CurrentUser,
):
    """Create a new workshop sales transaction."""
    service = TransaksiBengkelService(db)
    return service.create(data, current_user.id)


@router.get("", response_model=TransaksiBengkelList)
def list_transaksi(
    db: DBSession,
    current_user: CurrentUser,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    search: Optional[str] = None,
    customer_id: Optional[int] = None,
    mobil_id: Optional[int] = None,
    muatan_id: Optional[int] = None,
    status_bayar: Optional[PaymentStatus] = None,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
    sort_by: str = "id",
    sort_order: str = "desc",
    status_pengerjaan: Optional[str] = None,
    pembayaran: Optional[str] = None,
    sembunyikan_tambahan: bool = Query(False, description="Sembunyikan nota tambahan posting bulanan (antrian)"),
):

    """Get list of workshop transactions with pagination and filters."""
    service = TransaksiBengkelService(db)
    return service.get_list(
        sembunyikan_tambahan=sembunyikan_tambahan,
        skip=skip,
        limit=limit,
        search=search,
        customer_id=customer_id,
        mobil_id=mobil_id,
        muatan_id=muatan_id,
        status_bayar=status_bayar,
        tanggal_dari=tanggal_dari,
        tanggal_sampai=tanggal_sampai,
        sort_by=sort_by,
        sort_order=sort_order,
        status_pengerjaan=status_pengerjaan,
        pembayaran=pembayaran,
    )


@router.get("/summary")
def get_transaksi_summary(
    db: DBSession,
    current_user: UnitManagerUser,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
    search: Optional[str] = None,
    customer_id: Optional[int] = None,
    mobil_id: Optional[int] = None,
    muatan_id: Optional[int] = None,
):
    """Get workshop sales summary statistics with active filters."""
    service = TransaksiBengkelService(db)
    return service.get_summary(
        tanggal_dari=tanggal_dari,
        tanggal_sampai=tanggal_sampai,
        search=search,
        customer_id=customer_id,
        mobil_id=mobil_id,
        muatan_id=muatan_id,
        exclude_sold_internal_jbm=False,
    )


@router.get("/diskon")
def get_laporan_diskon(
    db: DBSession,
    current_user: UnitManagerUser,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
    kategori: Optional[str] = None,
):
    """Statistik diskon bengkel dan daftar transaksi yang memakai diskon."""
    service = TransaksiBengkelService(db)
    return service.laporan_diskon(tanggal_dari=tanggal_dari, tanggal_sampai=tanggal_sampai, kategori=kategori)


@router.get("/daily/{tanggal}")
def get_daily_summary(
    tanggal: date,
    db: DBSession,
    current_user: CurrentUser,
):
    """Get daily sales summary."""
    service = TransaksiBengkelService(db)
    return service.get_daily_summary(tanggal)


@router.get("/{transaksi_id}", response_model=TransaksiBengkelResponse)
def get_transaksi(
    transaksi_id: int,
    db: DBSession,
    current_user: CurrentUser,
):
    """Get transaction by ID."""
    service = TransaksiBengkelService(db)
    return service.get_by_id(transaksi_id)


@router.patch("/{transaksi_id}/payment", response_model=TransaksiBengkelResponse)
def update_payment(
    transaksi_id: int,
    data: PaymentUpdate,
    db: DBSession,
    current_user: BengkelPaymentUser,
):
    """Add payment to transaction."""
    service = TransaksiBengkelService(db)
    return service.update_payment(
        transaksi_id,
        jumlah_bayar=data.jumlah_bayar,
        metode_bayar=data.metode_bayar,
        user_id=current_user.id,
        diskon=data.diskon,
        payments=data.payments,
        status_pengerjaan=data.status_pengerjaan,
        kas_jenis=data.kas_jenis,
    )


@router.put("/{transaksi_id}", response_model=TransaksiBengkelResponse)
def update_transaksi(
    transaksi_id: int,
    data: TransaksiBengkelCreate, # Reusing Create schema as it contains all needed fields for edit
    db: DBSession,
    current_user: UnitManagerUser,
):
    """Update an existing workshop transaction."""
    service = TransaksiBengkelService(db)
    return service.update(transaksi_id, data, current_user.id)


@router.patch("/{transaksi_id}/detail/{jenis}/{detail_id}/tanggal", response_model=TransaksiBengkelResponse)
def update_detail_tanggal(
    transaksi_id: int,
    jenis: Literal["part", "jasa"],
    detail_id: int,
    data: DetailTanggalUpdate,
    db: DBSession,
    current_user: UnitManagerUser,
):
    """Update the recorded input date of one transaction item (display metadata)."""
    service = TransaksiBengkelService(db)
    return service.update_detail_tanggal(
        transaksi_id,
        jenis=jenis,
        detail_id=detail_id,
        tanggal=data.tanggal,
    )


@router.patch("/{transaksi_id}/status", response_model=TransaksiBengkelResponse)
def update_status(
    transaksi_id: int,
    status: WorkshopStatus,
    db: DBSession,
    current_user: UnitManagerUser,
):
    """Update transaction working status."""
    service = TransaksiBengkelService(db)
    return service.update_status(transaksi_id, status, current_user.id)


@router.delete("/{transaksi_id}")
def void_transaksi(
    transaksi_id: int,
    db: DBSession,
    current_user: ManagerUser,
    alasan: str = Query(..., min_length=5, max_length=255, description="Alasan pembatalan, wajib"),
):
    """Void transaction and restore stock. Alasan pembatalan wajib dan disimpan di transaksi."""
    service = TransaksiBengkelService(db)
    service.void_transaction(transaksi_id, alasan.strip())
    return {"message": "Transaksi berhasil dibatalkan"}
