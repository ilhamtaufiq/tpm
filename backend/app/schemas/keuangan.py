from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Optional, List

from pydantic import BaseModel, Field, model_validator
from app.schemas.tanggal import TanggalTransaksi, OptionalTanggalTransaksi

from app.utils.constants import (
    PiutangStatus,
    HutangStatus,
    PaymentMethod,
    KasBankType,
    PiutangSource,
    HutangSource,
    KasBankSource,
    KasBankJenis,
    AssetCategory,
    AssetStatus,
)


# ============================================
# SHARED SCHEMAS
# ============================================

class PaymentDetail(BaseModel):
    """Schema for individual payment detail in a split payment."""

    metode: PaymentMethod
    nominal: Decimal = Field(..., gt=0)
    kas_jenis: Optional[KasBankJenis] = None
    catatan: Optional[str] = None


class PaymentDetailHutang(PaymentDetail):
    """Detail pembayaran hutang: hanya TUNAI atau TRANSFER (sesuai pilihan PaymentModal)."""

    metode: Literal[PaymentMethod.TUNAI, PaymentMethod.TRANSFER]


# ============================================
# PIUTANG USAHA (RECEIVABLES) SCHEMAS
# ============================================

class PiutangCreate(BaseModel):
    """Schema for creating receivable."""

    tanggal: TanggalTransaksi
    sumber: PiutangSource
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = Field(None, max_length=30)
    unit: Optional[KasBankSource] = None
    customer_id: Optional[int] = None
    nama_debitur: str = Field(..., min_length=2, max_length=100)
    telepon_debitur: Optional[str] = Field(None, max_length=20)
    alamat_debitur: Optional[str] = None
    nominal_piutang: Decimal = Field(..., gt=0)
    tanggal_jatuh_tempo: Optional[date] = None
    metode_pembayaran: Optional[PaymentMethod] = None
    payments: Optional[List[PaymentDetail]] = None
    catatan: Optional[str] = None

    @model_validator(mode="after")
    def wajib_metode_atau_payments(self):
        # Piutang tanpa kas keluar tidak punya lawan di kas dan masuk Modal di Neraca.
        if not self.payments and self.metode_pembayaran is None:
            raise ValueError("Pilih metode pencairan TUNAI atau TRANSFER")
        return self


class PiutangUpdate(BaseModel):
    """Schema for updating receivable."""

    tanggal_jatuh_tempo: Optional[date] = None
    catatan: Optional[str] = None


class PiutangResponse(BaseModel):
    """Schema for receivable response."""

    id: int
    nomor_piutang: str
    tanggal: date
    sumber: PiutangSource
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = None
    unit: Optional[KasBankSource] = None
    customer_id: Optional[int] = None
    nama_debitur: str
    telepon_debitur: Optional[str] = None
    alamat_debitur: Optional[str] = None
    nominal_piutang: Decimal
    total_dibayar: Decimal
    sisa_piutang: Decimal
    persentase_terbayar: float
    tanggal_jatuh_tempo: Optional[date] = None
    tanggal_lunas: Optional[date] = None
    status: PiutangStatus
    is_overdue: bool = False
    catatan: Optional[str] = None
    pembayaran: List["PembayaranPiutangResponse"] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class PiutangList(BaseModel):
    """Schema for paginated receivable list."""

    data: List[PiutangResponse]
    total: int
    page: int
    size: int
    pages: int
    total_piutang: Decimal = Decimal("0")
    total_terbayar: Decimal = Decimal("0")
    total_sisa: Decimal = Decimal("0")


class PiutangSummary(BaseModel):
    """Schema for receivable summary."""

    total_piutang: Decimal
    total_terbayar: Decimal
    total_sisa: Decimal
    jumlah_lunas: int
    jumlah_belum_lunas: int
    jumlah_overdue: int
    by_sumber: dict


# ============================================
# HUTANG USAHA (PAYABLES) SCHEMAS
# ============================================

class HutangCreate(BaseModel):
    """Schema for creating payable."""

    tanggal: TanggalTransaksi
    sumber: HutangSource
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = Field(None, max_length=30)
    unit: Optional[KasBankSource] = None
    supplier_id: Optional[int] = None
    nama_kreditur: str = Field(..., min_length=2, max_length=100)
    telepon_kreditur: Optional[str] = Field(None, max_length=20)
    alamat_kreditur: Optional[str] = None
    nominal_hutang: Decimal = Field(..., gt=0)
    tanggal_jatuh_tempo: Optional[date] = None
    metode_pembayaran: Optional[Literal[PaymentMethod.TUNAI, PaymentMethod.TRANSFER]] = None
    payments: Optional[List[PaymentDetailHutang]] = None
    catatan: Optional[str] = None

    @model_validator(mode="after")
    def wajib_metode_atau_payments(self):
        # Hutang wajib punya metode penerimaan (TUNAI/TRANSFER), sama dengan form di layar.
        if not self.payments and self.metode_pembayaran is None:
            raise ValueError("Pilih metode penerimaan TUNAI atau TRANSFER")
        return self


class HutangUpdate(BaseModel):
    """Schema for updating payable."""

    tanggal_jatuh_tempo: Optional[date] = None
    catatan: Optional[str] = None


class HutangResponse(BaseModel):
    """Schema for payable response."""

    id: int
    nomor_hutang: str
    tanggal: date
    sumber: HutangSource
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = None
    unit: Optional[KasBankSource] = None
    supplier_id: Optional[int] = None
    nama_kreditur: str
    telepon_kreditur: Optional[str] = None
    alamat_kreditur: Optional[str] = None
    nominal_hutang: Decimal
    total_dibayar: Decimal
    sisa_hutang: Decimal
    persentase_terbayar: float
    tanggal_jatuh_tempo: Optional[date] = None
    tanggal_lunas: Optional[date] = None
    status: HutangStatus
    catatan: Optional[str] = None
    pembayaran: List["PembayaranHutangResponse"] = []
    created_at: datetime

    model_config = {"from_attributes": True}


class HutangList(BaseModel):
    """Schema for paginated payable list."""

    data: List[HutangResponse]
    total: int
    page: int
    size: int
    pages: int
    total_hutang: Decimal = Decimal("0")
    total_terbayar: Decimal = Decimal("0")
    total_sisa: Decimal = Decimal("0")


class HutangSummary(BaseModel):
    """Schema for payable summary."""

    total_hutang: Decimal
    total_terbayar: Decimal
    total_sisa: Decimal
    jumlah_lunas: int
    jumlah_belum_lunas: int
    by_sumber: dict


# ============================================
# PEMBAYARAN PIUTANG SCHEMAS
# ============================================

class PembayaranPiutangCreate(BaseModel):
    """Schema for creating receivable payment."""

    piutang_id: int
    tanggal: TanggalTransaksi
    nominal: Decimal = Field(..., gt=0)
    metode_bayar: PaymentMethod = PaymentMethod.TUNAI
    kas_jenis: Optional[KasBankJenis] = None
    catatan: Optional[str] = None



class PembayaranPiutangSplit(BaseModel):
    """Schema for processing multiple payments for a receivable at once."""

    piutang_id: int
    tanggal: TanggalTransaksi
    payments: List[PaymentDetail]
    catatan: Optional[str] = None


class PembayaranPiutangResponse(BaseModel):
    """Schema for receivable payment response."""

    id: int
    piutang_id: int
    tanggal: date
    nominal: Decimal
    metode_bayar: PaymentMethod
    catatan: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


# ============================================
# PEMBAYARAN HUTANG SCHEMAS
# ============================================

class PembayaranHutangCreate(BaseModel):
    """Schema for creating payable payment."""

    hutang_id: int
    tanggal: TanggalTransaksi
    nominal: Decimal = Field(..., gt=0)
    metode_bayar: Literal[PaymentMethod.TUNAI, PaymentMethod.TRANSFER] = PaymentMethod.TUNAI
    catatan: Optional[str] = None


class PembayaranHutangSplit(BaseModel):
    """Schema for processing multiple payments for a payable at once."""

    hutang_id: int
    tanggal: TanggalTransaksi
    payments: List[PaymentDetailHutang]
    catatan: Optional[str] = None


class PembayaranHutangResponse(BaseModel):
    """Schema for payable payment response."""

    id: int
    hutang_id: int
    tanggal: date
    nominal: Decimal
    metode_bayar: PaymentMethod
    catatan: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


# ============================================
# KAS BANK SCHEMAS
# ============================================

class KasBankCreate(BaseModel):
    """Schema for creating cash/bank transaction."""

    tanggal: date
    jenis: KasBankJenis = KasBankJenis.CASH
    tipe: KasBankType
    nominal: Decimal = Field(..., gt=0)
    sumber: KasBankSource
    metode_bayar: Optional[PaymentMethod] = None
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = Field(None, max_length=30)
    keterangan: str = Field(..., min_length=2, max_length=255)
    catatan: Optional[str] = None
    allow_negative: bool = False


class KasBankResponse(BaseModel):
    """Schema for cash/bank transaction response."""

    id: int
    nomor_transaksi: str
    tanggal: date
    jenis: KasBankJenis
    tipe: KasBankType
    nominal: Decimal
    sumber: KasBankSource
    referensi_id: Optional[int] = None
    nomor_referensi: Optional[str] = None
    saldo_sebelum: Decimal
    saldo_sesudah: Decimal
    keterangan: str
    catatan: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class KasBankList(BaseModel):
    """Schema for paginated cash/bank transaction list."""

    data: List[KasBankResponse]
    total: int
    page: int
    size: int
    pages: int
    saldo_awal: Decimal = Decimal("0")
    total_masuk: Decimal = Decimal("0")
    total_keluar: Decimal = Decimal("0")
    saldo_akhir: Decimal = Decimal("0")


class KasBankSummary(BaseModel):
    """Schema for cash/bank summary."""

    jenis: KasBankJenis
    saldo: Decimal
    total_masuk_bulan_ini: Decimal
    total_keluar_bulan_ini: Decimal
    sub_balances: Optional[dict] = None


class KasBankAllSummary(BaseModel):
    """Schema for all cash/bank summary."""

    cash: KasBankSummary
    kas_unit_bengkel: Optional[KasBankSummary] = None
    kas_unit_jasa_angkut: Optional[KasBankSummary] = None
    kas_unit_mobil: Optional[KasBankSummary] = None
    kas_utama: Optional[KasBankSummary] = None
    bank_utama: Optional[KasBankSummary] = None
    bank_bca: Optional[KasBankSummary] = None
    bank_mandiri: Optional[KasBankSummary] = None
    bank_bri: Optional[KasBankSummary] = None
    bank_lainnya: Optional[KasBankSummary] = None
    total_saldo: Decimal


# ============================================
# ASSET (ASET) SCHEMAS
# ============================================

class AssetCreate(BaseModel):
    """Schema for creating asset."""

    tanggal_beli: TanggalTransaksi
    nama: str = Field(..., min_length=2, max_length=100)
    kategori: AssetCategory = AssetCategory.PERALATAN
    harga_beli: Decimal = Field(..., gt=0)
    nilai_residu: Decimal = Field(0, ge=0)
    umur_ekonomis: int = Field(4, ge=1)
    status: AssetStatus = AssetStatus.AKTIF
    lokasi: Optional[str] = Field(None, max_length=100)
    catatan: Optional[str] = None
    # Pembelian (seperti pembelian spare part). None = hanya daftar (klien lama).
    #   KAS           : payments dari kas/bank; sisa yang belum dibayar jadi hutang
    #   HUTANG        : seluruh harga jadi hutang ke penjual
    #   SETORAN_MODAL : aset disetor pemilik (non-kas), tidak ada kas/hutang
    sumber_dana: Optional[str] = Field(None, pattern="^(KAS|HUTANG|SETORAN_MODAL)$")
    # Asal aset. ARMADA: unit jasa angkut yang didaftarkan sebagai aset tetap (harga wajib diisi,
    # dicatat sebagai setoran modal non-kas). MANUAL: input biasa.
    sumber_aset: str = Field("MANUAL", pattern="^(MANUAL|MOBIL)$")
    referensi_id: Optional[int] = None
    payments: List["AssetPaymentItem"] = []
    supplier_id: Optional[int] = None
    nama_penjual: Optional[str] = Field(None, max_length=100)


class AssetPaymentItem(BaseModel):
    """Satu baris pembayaran pembelian aset (split payment)."""

    metode: PaymentMethod
    jumlah: Decimal = Field(..., gt=0)
    kas_jenis: Optional[KasBankJenis] = None


AssetCreate.model_rebuild()


class AssetUpdate(BaseModel):
    """Schema for updating asset."""

    nama: Optional[str] = Field(None, min_length=2, max_length=100)
    kategori: Optional[AssetCategory] = None
    status: Optional[AssetStatus] = None
    lokasi: Optional[str] = Field(None, max_length=100)
    catatan: Optional[str] = None
    nilai_residu: Optional[Decimal] = Field(None, ge=0)
    umur_ekonomis: Optional[int] = Field(None, ge=1)


class AssetResponse(BaseModel):
    """Schema for asset response."""

    id: int
    kode: str
    nama: str
    kategori: AssetCategory
    tanggal_beli: date
    harga_beli: Decimal
    nilai_residu: Decimal
    umur_ekonomis: int
    status: AssetStatus
    lokasi: Optional[str] = None
    catatan: Optional[str] = None
    sumber_dana: Optional[str] = None
    sumber_aset: str = "MANUAL"
    referensi_id: Optional[int] = None
    penyusutan_per_bulan: Optional[Decimal] = None
    akumulasi_penyusutan: Optional[Decimal] = None
    nilai_buku: Optional[Decimal] = None
    tanggal_jual: Optional[date] = None
    harga_jual: Optional[Decimal] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class AssetJualRequest(BaseModel):
    """Pelepasan aset: jual dengan kas, atau nominal 0 untuk dihapus (hilang/rusak)."""

    tanggal_jual: TanggalTransaksi
    harga_jual: Decimal = Field(0, ge=0)
    metode: PaymentMethod = PaymentMethod.TUNAI
    kas_jenis: Optional[KasBankJenis] = None


class AssetList(BaseModel):
    """Schema for paginated asset list."""

    data: List[AssetResponse]
    total: int
    page: int
    size: int
    pages: int
    total_value: Decimal = Decimal("0")


# Update forward references
PiutangResponse.model_rebuild()
HutangResponse.model_rebuild()


class PenyusutanAsetCreate(BaseModel):
    """Catat penyusutan satu bulan (input manual). `periode` boleh tanggal mana saja dalam bulan tersebut."""

    periode: date
    nominal: Decimal = Field(..., gt=0)
    catatan: Optional[str] = Field(None, max_length=255)


class PenyusutanAsetBatalRequest(BaseModel):
    alasan: str = Field(..., min_length=5, max_length=255)


class PenyusutanAsetResponse(BaseModel):
    id: int
    aset_id: int
    periode: date
    nominal: Decimal
    catatan: Optional[str] = None
    dibatalkan_at: Optional[datetime] = None
    alasan_batal: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True
