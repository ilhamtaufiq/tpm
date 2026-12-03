from datetime import date, datetime
from decimal import Decimal
from typing import Dict, Any, Literal, Optional, List

from pydantic import BaseModel, Field
from app.schemas.tanggal import TanggalTransaksi, OptionalTanggalTransaksi

from app.utils.constants import (
    PaymentStatus, 
    PaymentMethod, 
    ExpenseCategory, 
    WorkshopStatus,
    KasBankJenis
)
from app.schemas.master import SupplierResponse


# ============================================
# SPARE PART SCHEMAS
# ============================================

class SparePartBase(BaseModel):
    """Base spare part schema."""

    nama: str = Field(..., min_length=2, max_length=150)
    kode_part: Optional[str] = Field(None, max_length=50)
    kode_ean: Optional[str] = Field(None, max_length=20)
    kategori: Optional[str] = Field(None, max_length=50)
    merek: Optional[str] = Field(None, max_length=50)
    satuan: str = Field(default="pcs", max_length=20)
    stok_minimum: Decimal = Field(default=Decimal("5"), ge=0)
    harga_beli: Decimal = Field(default=Decimal("0"), ge=0)
    harga_jual: Decimal = Field(default=Decimal("0"), ge=0)
    lokasi_rak: Optional[str] = Field(None, max_length=30)
    catatan: Optional[str] = None
    gambar: Optional[str] = None


class SparePartCreate(SparePartBase):
    """Schema for creating spare part."""

    kode: Optional[str] = Field(None, max_length=30)  # Auto-generated if not provided
    stok: Decimal = Field(default=Decimal("0"), ge=0)


class SparePartUpdate(BaseModel):
    """Schema for updating spare part."""

    nama: Optional[str] = Field(None, min_length=2, max_length=150)
    kode_part: Optional[str] = Field(None, max_length=50)
    kode_ean: Optional[str] = Field(None, max_length=20)
    kategori: Optional[str] = Field(None, max_length=50)
    merek: Optional[str] = Field(None, max_length=50)
    satuan: Optional[str] = Field(None, max_length=20)
    stok_minimum: Optional[Decimal] = Field(None, ge=0)
    harga_beli: Optional[Decimal] = Field(None, ge=0)
    harga_jual: Optional[Decimal] = Field(None, ge=0)
    lokasi_rak: Optional[str] = Field(None, max_length=30)
    catatan: Optional[str] = None
    stok: Optional[Decimal] = Field(None, ge=0)
    gambar: Optional[str] = None


class SparePartResponse(BaseModel):
    """Schema for spare part response."""

    id: int
    kode: str
    nama: str
    kode_part: Optional[str] = None
    kode_ean: Optional[str] = None
    kategori: Optional[str] = None
    merek: Optional[str] = None
    satuan: str
    stok: Decimal
    stok_minimum: Decimal
    harga_beli: Decimal
    harga_jual: Decimal
    lokasi_rak: Optional[str] = None
    catatan: Optional[str] = None
    gambar: Optional[str] = None
    is_low_stock: bool
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class SparePartList(BaseModel):
    """Schema for paginated spare part list."""

    data: List[SparePartResponse]
    total: int
    page: int
    size: int
    pages: int


# ============================================
# JASA SERVIS SCHEMAS
# ============================================

class JasaServisBase(BaseModel):
    """Base workshop service schema."""

    nama: str = Field(..., min_length=2, max_length=150)
    kategori: Optional[str] = Field(None, max_length=50)
    harga: Decimal = Field(default=Decimal("0"), ge=0)
    deskripsi: Optional[str] = None


class JasaServisCreate(JasaServisBase):
    """Schema for creating workshop service."""
    pass


class JasaServisUpdate(BaseModel):
    """Schema for updating workshop service."""

    nama: Optional[str] = Field(None, min_length=2, max_length=150)
    kategori: Optional[str] = Field(None, max_length=50)
    harga: Optional[Decimal] = Field(None, ge=0)
    deskripsi: Optional[str] = None


class JasaServisResponse(JasaServisBase):
    """Schema for workshop service response."""

    id: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class JasaServisList(BaseModel):
    """Schema for paginated workshop service list."""

    data: List[JasaServisResponse]
    total: int
    page: int
    size: int
    pages: int


# ============================================
# SHARED SCHEMAS
# ============================================

class PaymentItem(BaseModel):
    """Schema for split payment item."""
    metode: PaymentMethod
    jumlah: Decimal = Field(..., ge=0)
    kas_jenis: Optional[KasBankJenis] = None
    catatan: Optional[str] = None


# ============================================
# PEMBELIAN SPARE PART SCHEMAS
# ============================================

class DetailPembelianCreate(BaseModel):
    """Schema for purchase detail item."""

    spare_part_id: int
    qty: Decimal = Field(..., gt=0)
    harga_satuan: Decimal = Field(..., ge=0)


class PembelianSparePartCreate(BaseModel):
    """Schema for creating spare part purchase."""

    tanggal: TanggalTransaksi
    supplier_id: int
    nomor_faktur: Optional[str] = Field(None, max_length=50)
    detail: List[DetailPembelianCreate] = Field(..., min_length=1)
    diskon: Decimal = Field(default=Decimal("0"), ge=0)
    metode_bayar: Optional[PaymentMethod] = None
    kas_jenis: Optional[KasBankJenis] = None
    payments: List[PaymentItem] = []
    catatan: Optional[str] = None


class DetailPembelianResponse(BaseModel):
    """Schema for purchase detail response."""

    id: int
    spare_part_id: int
    spare_part_nama: Optional[str] = None
    spare_part: Optional['SparePartResponse'] = None
    qty: Decimal
    harga_satuan: Decimal
    subtotal: Decimal

    model_config = {"from_attributes": True}


class PembelianSparePartResponse(BaseModel):
    """Schema for purchase response."""

    id: int
    nomor_transaksi: str
    public_receipt_token: Optional[str] = None
    tanggal: date
    supplier_id: int
    supplier_nama: Optional[str] = None
    supplier: Optional[SupplierResponse] = None
    nomor_faktur: Optional[str] = None
    total: Decimal
    diskon: Decimal
    grand_total: Decimal
    jumlah_bayar: Decimal = Decimal("0")
    status_bayar: PaymentStatus
    metode_bayar: Optional[PaymentMethod] = None
    tanggal_bayar: Optional[date] = None
    catatan: Optional[str] = None
    detail: List[DetailPembelianResponse] = []
    payments: List[PaymentItem] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class RevaluationResponse(BaseModel):
    """Satu event revaluasi harga beli + release-nya (reserve memo)."""

    id: int
    tanggal: date
    spare_part_id: int
    spare_part_nama: Optional[str] = None
    pembelian_id: int
    qty_at_reval: Decimal
    harga_lama: Decimal
    harga_baru: Decimal
    amount: Decimal
    released: Decimal = Decimal("0")

    model_config = {"from_attributes": True}


class RevaluationList(BaseModel):
    data: List[RevaluationResponse]
    total: int
    total_amount: Decimal = Decimal("0")
    total_released: Decimal = Decimal("0")


class PembelianSparePartList(BaseModel):
    """Schema for paginated purchase list."""
    data: List[PembelianSparePartResponse]
    total: int
    page: int
    size: int
    pages: int


# ============================================
# TRANSAKSI BENGKEL SCHEMAS
# ============================================


class DetailPartCreate(BaseModel):
    """Schema for transaction part item."""

    spare_part_id: int
    qty: Decimal = Field(..., gt=0)
    harga_jual: Optional[Decimal] = None  # Use default from spare_part if None


class DetailServiceCreate(BaseModel):
    """Schema for transaction service item."""

    nama_jasa: str = Field(..., min_length=2, max_length=150)
    deskripsi: Optional[str] = None
    harga: Decimal = Field(..., ge=0)
    qty: int = Field(default=1, gt=0)


class DetailTanggalUpdate(BaseModel):
    """Schema for updating the recorded input date of a transaction item."""

    tanggal: TanggalTransaksi


class TransaksiBengkelCreate(BaseModel):
    """Schema for creating workshop transaction."""

    tanggal: OptionalTanggalTransaksi = None
    customer_id: Optional[int] = None
    nama_customer: Optional[str] = Field(None, max_length=100)
    nomor_plat: Optional[str] = Field(None, max_length=15)
    jenis_kendaraan: Optional[str] = Field(None, max_length=50)
    kategori: str = Field(default="umum", pattern="^(umum|jasa_angkut|jual_beli_mobil)$")
    muatan_id: Optional[int] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    detail_parts: List[DetailPartCreate] = []
    detail_services: List[DetailServiceCreate] = []
    diskon: Decimal = Field(default=Decimal("0"), ge=0)
    # Optional so partial clients / status updates do not overwrite stored print preference.
    # Create path defaults to True when omitted (see service).
    tampilkan_diskon_struk: Optional[bool] = None
    metode_bayar: PaymentMethod = PaymentMethod.TUNAI
    jumlah_bayar: Decimal = Field(default=Decimal("0"), ge=0)
    payments: List[PaymentItem] = []  # For split payments
    status_pengerjaan: Optional[WorkshopStatus] = None
    catatan: Optional[str] = None


class TransaksiBengkelUpdate(BaseModel):
    """Schema for updating workshop transaction."""

    tanggal: OptionalTanggalTransaksi = None
    customer_id: Optional[int] = None
    nama_customer: Optional[str] = Field(None, max_length=100)
    nomor_plat: Optional[str] = Field(None, max_length=15)
    jenis_kendaraan: Optional[str] = Field(None, max_length=50)
    kategori: Optional[str] = Field(None, pattern="^(umum|jasa_angkut|jual_beli_mobil)$")
    muatan_id: Optional[int] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    detail_parts: Optional[List[DetailPartCreate]] = None
    detail_services: Optional[List[DetailServiceCreate]] = None
    diskon: Optional[Decimal] = Field(None, ge=0)
    tampilkan_diskon_struk: Optional[bool] = None
    metode_bayar: Optional[PaymentMethod] = None
    jumlah_bayar: Optional[Decimal] = Field(None, ge=0)
    payments: Optional[List[PaymentItem]] = None
    status_pengerjaan: Optional[WorkshopStatus] = None
    catatan: Optional[str] = None


class DetailPartResponse(BaseModel):
    """Schema for transaction part response."""

    id: int
    spare_part_id: int
    spare_part_nama: Optional[str] = None
    qty: Decimal
    harga_beli: Decimal
    harga_jual: Decimal
    subtotal: Decimal
    created_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class DetailServiceResponse(BaseModel):
    """Schema for transaction service response."""

    id: int
    nama_jasa: str
    deskripsi: Optional[str] = None
    harga: Decimal
    qty: int
    subtotal: Decimal
    created_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class PembayaranBengkelRingkas(BaseModel):
    """Ringkasan baris pembayaran (DP / pelunasan) untuk timeline antrian."""

    tanggal: date
    nominal: Decimal
    metode_bayar: Optional[PaymentMethod] = None
    catatan: Optional[str] = None

    model_config = {"from_attributes": True}


class TransaksiBengkelResponse(BaseModel):
    """Schema for workshop transaction response."""

    id: int
    nomor_transaksi: str
    induk_nomor: Optional[str] = None
    # Terisi hanya pada respons edit nota di periode terposting: nota tambahan yang dibuat.
    nota_tambahan_nomor: Optional[str] = None
    # Nota tambahan turunan nota ini (detail nota induk).
    nota_tambahan: List[Dict[str, Any]] = []
    alasan_batal: Optional[str] = None
    public_receipt_token: Optional[str] = None
    tanggal: date
    customer_id: Optional[int] = None
    nama_customer: Optional[str] = None
    nomor_plat: Optional[str] = None
    jenis_kendaraan: Optional[str] = None
    kategori: str = "umum"
    muatan_id: Optional[int] = None
    muatan_nomor: Optional[str] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    total_parts: Decimal
    total_jasa: Decimal
    subtotal: Decimal
    diskon: Decimal
    grand_total: Decimal
    tampilkan_diskon_struk: bool = True
    hpp_parts: Decimal
    laba_kotor: Decimal
    status_pengerjaan: WorkshopStatus
    status_bayar: PaymentStatus
    metode_bayar: PaymentMethod
    jumlah_bayar: Decimal
    kembalian: Decimal
    # Aliases for frontend compatibility
    total_biaya: Decimal
    total_part: Decimal
    customer_nama: Optional[str] = None
    plat_nomor: Optional[str] = None
    catatan: Optional[str] = None
    detail_parts: List[DetailPartResponse] = []
    detail_services: List[DetailServiceResponse] = []
    piutang_id: Optional[int] = None
    jumlah_bayar: Decimal = Decimal("0")
    created_at: datetime
    updated_at: Optional[datetime] = None
    pembayaran: List[PembayaranBengkelRingkas] = []

    model_config = {"from_attributes": True}
    
class TransaksiBengkelList(BaseModel):
    """Schema for paginated workshop transaction list."""
    data: List[TransaksiBengkelResponse]
    total: int
    page: int
    size: int
    pages: int
    # Hitungan per status untuk chip filter (dihitung dari tanggal & pencarian, sebelum filter status).
    counts: Optional[Dict[str, Any]] = None


class PaymentUpdate(BaseModel):
    """Schema for adding payment to transaction."""
    jumlah_bayar: Decimal = Field(..., ge=0)
    metode_bayar: Optional[PaymentMethod] = None
    diskon: Optional[Decimal] = Field(None, ge=0)
    payments: Optional[List[PaymentItem]] = None
    kas_jenis: Optional[KasBankJenis] = None
    status_pengerjaan: Optional[WorkshopStatus] = None


# ============================================
# PENGELUARAN BENGKEL SCHEMAS
# ============================================

class PengeluaranBengkelCreate(BaseModel):
    """Schema for creating workshop expense."""

    tanggal: TanggalTransaksi
    bisnis_kategori: str = "umum"
    muatan_id: Optional[int] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    kategori: ExpenseCategory = ExpenseCategory.BIAYA_OPERASIONAL
    deskripsi: str = Field(..., min_length=2, max_length=255)
    jumlah: Decimal = Field(..., gt=0)
    metode_bayar: PaymentMethod = PaymentMethod.TUNAI
    kas_jenis: Optional[KasBankJenis] = None
    payments: List[PaymentItem] = []
    catatan: Optional[str] = None


class PengeluaranBengkelUpdate(BaseModel):
    """Schema for updating workshop expense."""

    tanggal: OptionalTanggalTransaksi = None
    bisnis_kategori: Optional[str] = None
    muatan_id: Optional[int] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    kategori: Optional[ExpenseCategory] = None
    deskripsi: Optional[str] = Field(None, min_length=2, max_length=255)
    jumlah: Optional[Decimal] = Field(None, gt=0)
    metode_bayar: Optional[PaymentMethod] = None
    kas_jenis: Optional[KasBankJenis] = None
    catatan: Optional[str] = None


class PengeluaranBengkelResponse(BaseModel):
    """Schema for workshop expense response."""

    id: int
    nomor_transaksi: str
    tanggal: date
    bisnis_kategori: str
    muatan_id: Optional[int] = None
    armada_id: Optional[int] = None
    mobil_id: Optional[int] = None
    kategori: ExpenseCategory
    deskripsi: str
    jumlah: Decimal
    metode_bayar: PaymentMethod
    catatan: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class PengeluaranListResponse(BaseModel):
    """Schema for paginated workshop expense list."""

    data: List[PengeluaranBengkelResponse]
    total: int
    page: int
    size: int
    pages: int


class ReturPembelianItem(BaseModel):
    """Satu baris retur: qty dari baris pembelian tertentu."""

    detail_pembelian_id: int
    qty: Decimal = Field(..., gt=0)


class ReturPembelianCreate(BaseModel):
    """Retur barang pembelian ke supplier.

    Nilai yang tidak memotong hutang (seluruh nilai pada pembelian lunas, sisa
    setelah hutang pada pembelian belum lunas) dicairkan ke kas, atau dicatat
    sebagai piutang ke supplier.
    """

    tanggal: TanggalTransaksi
    detail: List[ReturPembelianItem] = Field(..., min_length=1)
    selisih_sebagai: Literal["KAS", "PIUTANG"] = "KAS"
    # True: seluruh nilai retur dicatat sebagai piutang ke supplier, tanpa memotong hutang pembelian.
    sebagai_piutang_semua: bool = False
    metode_refund: Optional[PaymentMethod] = None
    kas_jenis: Optional[KasBankJenis] = None
    catatan: Optional[str] = Field(None, max_length=500)


class DetailReturPembelianResponse(BaseModel):
    id: int
    detail_pembelian_id: int
    spare_part_id: int
    spare_part_nama: Optional[str] = None
    qty: Decimal
    harga_satuan: Decimal
    subtotal: Decimal

    model_config = {"from_attributes": True}


class ReturPembelianBarisPreview(BaseModel):
    detail_pembelian_id: int
    spare_part_nama: str
    qty: Decimal
    subtotal: Decimal


class ReturPembelianPreviewResponse(BaseModel):
    """Pratinjau pembagian retur sebelum disimpan."""

    total_retur: Decimal
    nilai_hutang: Decimal
    nilai_kas: Decimal
    nilai_piutang: Decimal
    sisa_hutang_sebelum: Decimal
    lines: List[ReturPembelianBarisPreview] = []


class ReturPembelianResponse(BaseModel):
    id: int
    nomor_retur: str
    pembelian_id: int
    tanggal: date
    total_retur: Decimal
    nilai_hutang: Decimal
    nilai_kas: Decimal
    nilai_piutang: Decimal = Decimal("0")
    metode_refund: Optional[PaymentMethod] = None
    catatan: Optional[str] = None
    dibatalkan: bool
    detail: List[DetailReturPembelianResponse] = []

    model_config = {"from_attributes": True}
