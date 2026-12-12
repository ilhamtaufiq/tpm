from typing import Literal, Optional, List
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.api.deps import DBSession, CurrentUser, ManagerUser, MobilUnitUser
from app.schemas.mobil import (
    HargaJualUpdate,
    TransaksiMobilCreate,
    TransaksiMobilResponse,
    InvestorDisbursementDetailResponse,
)
from app.services.penjualan_mobil_service import PenjualanMobilService
from app.utils.constants import PaymentStatus, OwnershipType, PaymentMethod, KasBankJenis


class PaymentEntry(BaseModel):
    """Single payment entry for split payments."""
    metode: PaymentMethod = PaymentMethod.TUNAI
    nominal: Decimal = Field(..., gt=0)
    kas_jenis: Optional[KasBankJenis] = None


class SplitPaymentRequest(BaseModel):
    """Schema for processing payment (supports split)."""
    jumlah_bayar: Decimal = Field(..., ge=0)
    metode_bayar: Optional[PaymentMethod] = None
    payments: List[PaymentEntry] = []


class CancelBookingRequest(BaseModel):
    """Schema for cancelling a booking.

    refund_mode LANGSUNG: refund dibayar sekarang, `refund_payments` wajib berisi
    metode + kas/bank per baris dengan total = sisa DP.
    refund_mode HUTANG (default): sisa DP dicatat sebagai hutang, dilunasi dari menu Hutang.
    """
    penalti: Decimal = Field(default=Decimal("0"), ge=0, description="Penalty amount to deduct from DP")
    refund_mode: Literal["LANGSUNG", "HUTANG"] = "HUTANG"
    refund_payments: List[PaymentEntry] = []
    alasan: Optional[str] = Field(default="", max_length=500, description="Reason for cancellation")


class RefundKasRequest(BaseModel):
    """Kas/bank tempat refund penjualan dibayar langsung."""
    metode: PaymentMethod
    kas_jenis: KasBankJenis


class CancelSaleRequest(BaseModel):
    """Schema for cancelling a completed sale.

    refund_mode LANGSUNG: uang pembeli dikembalikan sekarang dari `refund_kas`.
    refund_mode HUTANG: sisa uang diterima dicatat sebagai hutang, dilunasi dari menu Hutang.
    """
    alasan: Optional[str] = Field(default="", max_length=500, description="Reason for cancellation")
    refund_mode: Literal["LANGSUNG", "HUTANG"] = "LANGSUNG"
    refund_kas: Optional[RefundKasRequest] = None


class ReverseInvestorDisbursementRequest(BaseModel):
    """Schema for reversing investor disbursement."""
    alasan: Optional[str] = Field(default="", max_length=500, description="Reason for reversal")


router = APIRouter(prefix="/penjualan-mobil", tags=["Penjualan Mobil"])


@router.post("", response_model=TransaksiMobilResponse, status_code=status.HTTP_201_CREATED)
def create_transaksi(
    data: TransaksiMobilCreate,
    db: DBSession,
    current_user: MobilUnitUser,
):
    """Create a new car sales transaction."""
    service = PenjualanMobilService(db)
    return service.create(data, current_user.id)


@router.get("")
def list_transaksi(
    db: DBSession,
    current_user: CurrentUser,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    search: Optional[str] = None,
    customer_id: Optional[int] = None,
    status_bayar: Optional[PaymentStatus] = None,
    tipe_kepemilikan: Optional[OwnershipType] = None,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
    sort_by: str = "tanggal",
    sort_order: str = "desc",
    mobil_id: Optional[int] = None,
):
    """Get list of car sales transactions with pagination and filters."""
    service = PenjualanMobilService(db)
    return service.get_list(
        skip=skip,
        limit=limit,
        search=search,
        customer_id=customer_id,
        status_bayar=status_bayar,
        tipe_kepemilikan=tipe_kepemilikan,
        tanggal_dari=tanggal_dari,
        tanggal_sampai=tanggal_sampai,
        sort_by=sort_by,
        sort_order=sort_order,
        mobil_id=mobil_id,
    )


@router.get("/summary")
def get_summary(
    db: DBSession,
    current_user: MobilUnitUser,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
    search: Optional[str] = None,
):
    """Get car sales summary statistics."""
    service = PenjualanMobilService(db)
    return service.get_summary(tanggal_dari, tanggal_sampai, search)



@router.get("/investor-report")
def get_investor_report(
    db: DBSession,
    current_user: ManagerUser,
    nama_investor: Optional[str] = None,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
):
    """Get investor profit report."""
    service = PenjualanMobilService(db)
    return service.get_investor_report(nama_investor, tanggal_dari, tanggal_sampai)


# --- Investor Disbursement Endpoints ---
# NOTE: These MUST be before /{transaksi_id} to avoid path parameter conflict

class DisbursementRequest(BaseModel):
    """Schema for processing investor disbursement."""
    nominal: Optional[Decimal] = Field(None, ge=0)
    metode_bayar: Optional[PaymentMethod] = PaymentMethod.TUNAI
    payments: List[PaymentEntry] = []  # For split payment
    tanggal: Optional[date] = None
    catatan: Optional[str] = ""


@router.get("/investor/pending-disbursements")
def get_pending_disbursements(
    db: DBSession,
    current_user: ManagerUser,
    nama_investor: Optional[str] = None,
):
    """Get list of investor sales pending disbursement."""
    service = PenjualanMobilService(db)
    return service.get_pending_disbursements(nama_investor)


@router.get("/investor/disbursement-summary")
def get_disbursement_summary(
    db: DBSession,
    current_user: ManagerUser,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
):
    """Get summary of investor disbursements."""
    service = PenjualanMobilService(db)
    return service.get_disbursement_summary(tanggal_dari, tanggal_sampai)


@router.get("/investor/disbursement-history", response_model=List[InvestorDisbursementDetailResponse])
def get_disbursement_history(
    db: DBSession,
    current_user: ManagerUser,
    nama_investor: Optional[str] = None,
    tanggal_dari: Optional[date] = None,
    tanggal_sampai: Optional[date] = None,
):
    """Get history of all investor disbursements."""
    service = PenjualanMobilService(db)
    return service.get_disbursement_history(nama_investor, tanggal_dari, tanggal_sampai)


# --- Transaction-specific routes (use /{transaksi_id} path parameter) ---

@router.get("/{transaksi_id}/faktur.pdf")
def get_faktur_pdf(
    transaksi_id: int,
    db: DBSession,
    current_user: CurrentUser,
):
    """Faktur penjualan mobil (PDF A4 dengan kotak materai)."""
    from fastapi.responses import Response

    from app.models.mobil import Mobil, TransaksiPenjualanMobil
    from app.services.faktur_mobil_service import build_faktur_pdf

    transaksi = db.query(TransaksiPenjualanMobil).filter(TransaksiPenjualanMobil.id == transaksi_id).first()
    if transaksi is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaksi tidak ditemukan")
    mobil = db.query(Mobil).filter(Mobil.id == transaksi.mobil_id).first()
    if mobil is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data mobil tidak ditemukan")

    pdf = build_faktur_pdf(transaksi, mobil)
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="faktur-{transaksi.nomor_transaksi}.pdf"'},
    )


@router.get("/{transaksi_id}", response_model=TransaksiMobilResponse)
def get_transaksi(
    transaksi_id: int,
    db: DBSession,
    current_user: CurrentUser,
):
    """Get transaction by ID."""
    service = PenjualanMobilService(db)
    return service.get_by_id(transaksi_id)


@router.patch("/{transaksi_id}/payment", response_model=TransaksiMobilResponse)
def update_payment(
    transaksi_id: int,
    data: SplitPaymentRequest,
    db: DBSession,
    current_user: MobilUnitUser,
):
    """Process payment for transaction (supports split payments)."""
    service = PenjualanMobilService(db)
    # Build payment entries list
    if data.payments:
        payment_entries = [(p.metode, p.nominal, p.kas_jenis) for p in data.payments]
    else:
        payment_entries = [(data.metode_bayar or PaymentMethod.TUNAI, data.jumlah_bayar, None)]
    return service.update_payment(transaksi_id, data.jumlah_bayar, payment_entries, current_user.id)


@router.patch("/{transaksi_id}/harga-jual", response_model=TransaksiMobilResponse)
def update_harga_jual(
    transaksi_id: int,
    data: HargaJualUpdate,
    db: DBSession,
    current_user: MobilUnitUser,
):
    """Ubah harga jual transaksi booking/cicilan sebelum lunas."""
    service = PenjualanMobilService(db)
    return service.update_harga_jual(transaksi_id, data.harga_jual, current_user.id)


@router.post("/{transaksi_id}/cancel", response_model=TransaksiMobilResponse)
def cancel_booking(
    transaksi_id: int,
    data: CancelBookingRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Cancel a booking, recognize penalty income, and defer refund via hutang."""
    service = PenjualanMobilService(db)
    refund_payments = [
        {"metode": p.metode, "nominal": p.nominal, "kas_jenis": p.kas_jenis}
        for p in data.refund_payments
    ]
    return service.cancel_booking(
        transaksi_id=transaksi_id,
        penalti=data.penalti,
        refund_mode=data.refund_mode,
        refund_payments=refund_payments,
        alasan=data.alasan or "",
        user_id=current_user.id,
    )


@router.post("/{transaksi_id}/cancel-sale", response_model=TransaksiMobilResponse)
def cancel_sale(
    transaksi_id: int,
    data: CancelSaleRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Cancel a completed sale and reverse finance."""
    service = PenjualanMobilService(db)
    refund_kas = None
    if data.refund_kas is not None:
        refund_kas = {"metode": data.refund_kas.metode, "kas_jenis": data.refund_kas.kas_jenis}
    return service.cancel_sale(
        transaksi_id=transaksi_id,
        alasan=data.alasan or "",
        user_id=current_user.id,
        refund_mode=data.refund_mode,
        refund_kas=refund_kas,
    )


@router.post("/{transaksi_id}/investor/reversal", response_model=TransaksiMobilResponse)
def reverse_investor_disbursement(
    transaksi_id: int,
    data: ReverseInvestorDisbursementRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Reverse all investor disbursement for a sold car."""
    service = PenjualanMobilService(db)
    return service.reverse_investor_disbursement(
        transaksi_id=transaksi_id,
        alasan=data.alasan or "",
        user_id=current_user.id,
    )


@router.post("/{transaksi_id}/disburse")
def process_disbursement(
    transaksi_id: int,
    data: DisbursementRequest,
    db: DBSession,
    current_user: ManagerUser,
):
    """Process investor fund disbursement for a sold car."""
    service = PenjualanMobilService(db)
    # Build payment entries list
    if data.payments:
        payment_entries = [(p.metode, p.nominal) for p in data.payments]
        total_payout = sum(p.nominal for p in data.payments)
    else:
        # Fallback to single payment if provided, or use calculated default in service
        total_payout = data.nominal
        payment_entries = [(data.metode_bayar or PaymentMethod.TUNAI, data.nominal)]

    result = service.process_disbursement(
        transaksi_id=transaksi_id,
        payment_entries=payment_entries,
        total_nominal=total_payout,
        tanggal=data.tanggal,
        catatan=data.catatan or "",
        user_id=current_user.id,
    )
    return {
        "message": "Dana investor berhasil dicairkan",
        "transaksi_id": result.id,
        "nominal_pencairan": float(result.nominal_pencairan),
        "tanggal_pencairan": result.tanggal_pencairan.isoformat(),
        "status_pencairan": result.status_pencairan.value,
    }
