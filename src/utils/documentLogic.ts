import type {
  AccreditationItem,
  AuditActionType,
  DocumentAuditEntry,
  DocumentCategory,
  DocumentHealthStatus,
  ExpiryAlertWindow,
  HospitalDocument,
  HospitalUnit,
  KebijakanDocumentData,
  LegacyUserRole,
  LifecycleStage,
  MainModule,
  ManualSignatureBundle,
  ManualSignatureStatus,
  ManualSignerKey,
  NumberingRequest,
  PedomanSubcategory,
  PortalNotification,
  QrTraining,
  ReleaseMilestoneItem,
  SmartSearchResponse,
  SpoDocumentData,
  SpoRevisionRow,
  Stage7ProgressStatus,
  UmandRecord,
  UnitMasterEntry,
  UserAccount,
  UserPositionLevel,
  UserRole,
  WorkflowEventNotification,
  WorkflowSubStatus,
} from '../types/qr.ts';
import { HOSPITAL_UNITS } from '../types/qr.ts';
import {
  areUnitsEquivalent,
  DEFAULT_MASTER_UNITS,
  formatUnitWithParentLabel,
  getAllAvailableUnits,
  getCategoryForUnit,
  normalizeUnitText,
  OFFICIAL_DEPARTMENT_UNIT_CODES,
  OFFICIAL_DIVISIONS,
  resolveCanonicalUnitName,
  resolveUnitCode,
} from '../data/masterData.ts';
import {
  getAccountParentUnits,
  getActiveSubUnitsForParent,
  getActiveSubUnitsForParents,
  isMedicalParentScopedManager,
} from './unitHierarchy.ts';
import { MHKN_PENOMORAN_RECORDS } from '../data/mhknMasterPenomoranData.ts';
import {
  compareTimestampsDesc,
  diffInWibCalendarDays,
  formatWibDateOnly,
  formatWibDateTime,
  getWibDateKey,
  getWibParts,
  toSortableEpochMs,
  toWibDateKeyFromValue,
} from './wibTime.ts';
import {
  formatMissingFieldsSummary,
  resolveKebijakanApprovalDates,
  validateDocumentForReview,
} from './submissionValidation.ts';

export const CATEGORY_CODES: Record<DocumentCategory, string> = {
  Kebijakan: 'KEB',
  Pedoman: 'PED',
  Panduan: 'PAN',
  SPO: 'SPO',
  SK: 'SK',
  'Program Kerja': 'PRK',
  'Laporan Evaluasi': 'LEV',
};

export const CATEGORY_DISPLAY_LABELS: Record<DocumentCategory, string> = {
  Kebijakan: 'Kebijakan',
  Pedoman: 'Pedoman',
  Panduan: 'Panduan',
  SPO: 'SPO',
  SK: 'SK Tim',
  'Program Kerja': 'Program Kerja',
  'Laporan Evaluasi': 'Laporan Kerja Evaluasi',
};

export const REGULATION_FOLDER_ORDER: DocumentCategory[] = [
  'Kebijakan',
  'Pedoman',
  'Panduan',
  'SK',
  'SPO',
  'Program Kerja',
  'Laporan Evaluasi',
];

export function getRegulationFolderLabel(category: DocumentCategory): string {
  if (category === 'SK') return 'SK Tim';
  if (category === 'Laporan Evaluasi') return 'Laporan Evaluasi';
  return category;
}

export const PEDOMAN_SUBCATEGORIES: PedomanSubcategory[] = [
  'Pedoman Pelayanan',
  'Pedoman Pengorganisasian',
  'Pedoman Kerja',
];

export const PENDING_DOC_NUMBER_LABEL = 'Menunggu Penomoran QR';
export const VIEW_ONLY_OTHER_UNIT_LABEL = 'Hanya lihat · dokumen unit lain';

/**
 * Program Kerja dan Laporan Evaluasi tidak memakai Nomor Dokumen.
 */
export function categoryRequiresDocNumber(category?: DocumentCategory | null): boolean {
  if (!category) return true;
  return category !== 'Program Kerja' && category !== 'Laporan Evaluasi';
}

/**
 * Kebijakan, Pedoman, Panduan, dan SK (SK Tim) wajib Pengajuan Penomoran ke QR sebelum Input Dokumen.
 */
export function categoryRequiresPreNumbering(category?: DocumentCategory | null): boolean {
  return (
    category === 'Kebijakan' ||
    category === 'Pedoman' ||
    category === 'Panduan' ||
    category === 'SK'
  );
}

export function formatDisplayDocNumber(
  doc: Pick<HospitalDocument, 'docNumber' | 'category'> &
    Partial<Pick<HospitalDocument, 'spoData' | 'kebijakanData'>>
): string {
  if (!categoryRequiresDocNumber(doc.category)) {
    return '';
  }
  const raw = (doc.docNumber ?? '').trim();
  if (raw) return raw;
  return PENDING_DOC_NUMBER_LABEL;
}

export interface DocumentWorkflowPolicy {
  category: DocumentCategory;
  displayLabel: string;
  requiredSigners: ManualSignerKey[];
  requiresSignedScan: boolean;
  requiresInitialPdfPair: boolean;
  requiresKadeptReview: boolean;
  requiresQrReview: boolean;
  /** Hanya berlaku untuk SPO dan Kebijakan */
  requiresControlCopy: boolean;
  /** Hanya berlaku untuk SPO */
  requiresSocialization: boolean;
  subcategories?: readonly string[];
  signatureSummary: string;
  workflowSummary: string;
}

export function getDocumentCategoryLabel(category: DocumentCategory): string {
  return CATEGORY_DISPLAY_LABELS[category] ?? category;
}

export function getDocumentWorkflowPolicy(category: DocumentCategory): DocumentWorkflowPolicy {
  switch (category) {
    case 'SPO':
      return {
        category,
        displayLabel: 'SPO',
        requiredSigners: ['kanit', 'kadeptKadiv', 'direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: true,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: true,
        requiresSocialization: true,
        signatureSummary: '3 Tanda Tangan Manual (KANIT, KADEPT/KADIV, DIREKTUR)',
        workflowSummary:
          'Input/Form SPO → Review KADEPT/KADIV → Review QR → Cetak & 3 TTD Manual → CC → Sosialisasi UMAN → Rilis QR',
      };
    case 'Kebijakan':
      return {
        category,
        displayLabel: 'Kebijakan',
        requiredSigners: ['kanit', 'kadeptKadiv', 'direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: true,
        requiresSocialization: false,
        signatureSummary: '3 Tanda Tangan Manual (Prepared By: KANIT, Reviewed By: KADEPT/KADIV, Approved By: DIREKTUR)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 3 TTD Manual → Upload Scan PDF → CC → Rilis QR',
      };
    case 'Pedoman':
      return {
        category,
        displayLabel: 'Pedoman',
        requiredSigners: ['direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: false,
        requiresSocialization: false,
        subcategories: PEDOMAN_SUBCATEGORIES,
        signatureSummary: '1 Tanda Tangan Manual (Approved By: DIREKTUR RS saja)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 1 TTD Direktur RS → Upload Scan PDF → Rilis QR',
      };
    case 'Panduan':
      return {
        category,
        displayLabel: 'Panduan',
        requiredSigners: ['direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: false,
        requiresSocialization: false,
        signatureSummary: '1 Tanda Tangan Manual (Approved By: DIREKTUR RS saja)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 1 TTD Direktur RS → Upload Scan PDF → Rilis QR',
      };
    case 'SK':
      return {
        category,
        displayLabel: 'SK Tim',
        requiredSigners: ['direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: false,
        requiresSocialization: false,
        signatureSummary: '1 Tanda Tangan Manual (Approved By: DIREKTUR RS saja)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 1 TTD Direktur RS → Upload Scan PDF → Rilis QR',
      };
    case 'Program Kerja':
      return {
        category,
        displayLabel: 'Program Kerja',
        requiredSigners: ['programPic', 'direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: false,
        requiresSocialization: false,
        signatureSummary: '2 Tanda Tangan Manual (Ketua Program / PIC & DIREKTUR RS)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 2 TTD Manual (Ketua Program/PIC + Direktur) → Upload Scan PDF → Rilis QR',
      };
    case 'Laporan Evaluasi':
      return {
        category,
        displayLabel: 'Laporan Kerja Evaluasi',
        requiredSigners: ['programPic', 'direktur'],
        requiresSignedScan: true,
        requiresInitialPdfPair: false,
        requiresKadeptReview: true,
        requiresQrReview: true,
        requiresControlCopy: false,
        requiresSocialization: false,
        signatureSummary: '2 Tanda Tangan Manual (Ketua Program / PIC & DIREKTUR RS)',
        workflowSummary:
          'Upload Word → Review KADEPT/KADIV → Review QR → Cetak & 2 TTD Manual (Ketua Program/PIC + Direktur) → Upload Scan PDF → Rilis QR',
      };
  }
}

export const UNIT_CODES: Record<string, string> = Object.fromEntries([
  ...DEFAULT_MASTER_UNITS.map((u) => [u.name, u.code]),
  ['ICU', 'ICU'],
  ['Keperawatan', 'KEP'],
  ['FMS/GA', 'FMS'],
]);

export function getUnitCode(
  unit: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): string {
  return resolveUnitCode(unit, masterUnits);
}

export const MANUAL_SIGNATURE_STATUS_LABELS: Record<ManualSignatureStatus, string> = {
  belum_diproses: 'Belum Diproses',
  menunggu_ttd: 'Menunggu Tanda Tangan',
  sudah_ditandatangani: 'Sudah Ditandatangani',
};

export function createDefaultManualSignatures(
  unit: HospitalUnit,
  kanitName?: string,
  kadeptKadivName?: string,
  direkturName = 'dr. Deasy Sugesty, MARS',
  initialStatus: ManualSignatureStatus = 'belum_diproses',
  programPicName?: string
): ManualSignatureBundle {
  return {
    kanit: {
      roleLabel: 'Kepala Unit (KANIT)',
      signerName: kanitName || `Kepala Unit ${unit}`,
      signerTitle: `Kepala Unit ${unit}`,
      status: initialStatus,
    },
    kadeptKadiv: {
      roleLabel: 'Kepala Departemen / Divisi (KADEPT / KADIV)',
      signerName: kadeptKadivName || `Kadept / Kadiv Pembina ${unit}`,
      signerTitle: 'Kepala Departemen / Kepala Divisi',
      status: initialStatus,
    },
    programPic: {
      roleLabel: 'Ketua Program / PIC Penanggung Jawab',
      signerName: programPicName || kanitName || `Ketua Program Unit ${unit}`,
      signerTitle: `Ketua Program / PIC Unit ${unit}`,
      status: initialStatus,
    },
    direktur: {
      roleLabel: 'Direktur Rumah Sakit',
      signerName: direkturName,
      signerTitle: 'Direktur Mayapada Hospital Kuningan',
      status: initialStatus,
    },
  };
}

export function areAllManualSignaturesVerified(
  bundle?: ManualSignatureBundle,
  category: DocumentCategory = 'SPO'
): boolean {
  const policy = getDocumentWorkflowPolicy(category);
  if (policy.requiredSigners.length === 0) return true;
  if (!bundle) return false;
  return policy.requiredSigners.every(
    (key) => bundle[key]?.status === 'sudah_ditandatangani'
  );
}

export function diffInDays(targetIso: string, referenceDate: Date = new Date()): number {
  return diffInWibCalendarDays(targetIso, referenceDate);
}

/**
 * Program Kerja dan Laporan Evaluasi (Laporan Kerja) menggunakan siklus tahunan,
 * tidak memakai masa berlaku 3 tahun regulasi maupun pengajuan Nomor SK.
 */
export function isAnnualCycleCategory(category?: DocumentCategory | null): boolean {
  return category === 'Program Kerja' || category === 'Laporan Evaluasi';
}

/**
 * Menambahkan sejumlah tahun kalender pada tanggal YYYY-MM-DD secara presisi.
 * Aturan tahun kabisat: 29 Feb pada tahun bukan kabisat menjadi 28 Feb,
 * sedangkan tanggal 29/30/31 pada bulan lain tetap dipertahankan sesuai jumlah hari bulan tujuan.
 */
export function addYearsClamped(dateValue?: string | null, years = 1): string {
  const key = dateValue ? toWibDateKeyFromValue(dateValue) : '';
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return '';
  const targetYear = y + years;
  const maxDayInMonth = new Date(Date.UTC(targetYear, m, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDayInMonth);
  return `${targetYear}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Menghitung tanggal Review Terakhir otomatis = Tanggal Efektif + 1 Tahun (YYYY-MM-DD),
 * dengan aturan tahun kabisat (29 Feb -> 28 Feb bila tahun tujuan bukan kabisat).
 */
export function calculateAutoLastReviewDate(effectiveDate?: string | null): string {
  return addYearsClamped(effectiveDate, 1);
}

/**
 * Menghitung Tanggal Expired resmi = Tanggal Efektif + 3 Tahun (YYYY-MM-DD),
 * dengan aturan tahun kabisat (29 Feb -> 28 Feb bila tahun tujuan bukan kabisat).
 * Tidak pernah mengarang tanggal bila Tanggal Efektif kosong / tidak valid.
 */
export function calculateThreeYearExpiryDate(effectiveDate?: string | null): string {
  return addYearsClamped(effectiveDate, 3);
}

/**
 * Menghitung Jadwal Review Tahunan Berikutnya (+1 Tahun dari tanggal review terakhir atau tanggal efektif).
 */
export function calculateNextAnnualReviewDate(
  effectiveDate?: string | null,
  lastReviewedAt?: string | null
): string {
  const revKey = lastReviewedAt ? toWibDateKeyFromValue(lastReviewedAt) : '';
  const effKey = effectiveDate ? toWibDateKeyFromValue(effectiveDate) : '';
  const validRev = revKey && /^\d{4}-\d{2}-\d{2}$/.test(revKey) ? revKey : '';
  const validEff = effKey && /^\d{4}-\d{2}-\d{2}$/.test(effKey) ? effKey : '';
  const anchor = validRev && validEff ? (validRev >= validEff ? validRev : validEff) : validRev || validEff;
  if (!anchor) return '';
  return addYearsClamped(anchor, 1);
}

/**
 * Menentukan tanggal Review Terakhir untuk ditampilkan pada daftar dokumen:
 * - Jika sudah ada riwayat review yang disetujui QR, gunakan tanggal review terakhir tersebut.
 * - Jika belum ada review disetujui dan Tanggal Efektif valid, otomatis Tanggal Efektif + 1 Tahun
 *   (kecuali lastReviewedAt secara eksplisit lebih baru dari Tanggal Efektif).
 */
export function resolveDisplayLastReviewDate(
  doc: Pick<HospitalDocument, 'effectiveDate' | 'lastReviewedAt' | 'reviewHistory'>
): string {
  const approvedReview = (doc.reviewHistory ?? []).find(
    (r) =>
      r.workflowStatus === 'disetujui_qr' ||
      r.qrDecision === 'approved' ||
      r.reviewerRole === 'admin_qr'
  );
  if (approvedReview?.reviewDate) {
    const revDateKey = toWibDateKeyFromValue(approvedReview.reviewDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(revDateKey)) {
      return revDateKey;
    }
  }
  const effKey = doc.effectiveDate ? toWibDateKeyFromValue(doc.effectiveDate) : '';
  const hasValidEff = Boolean(effKey && /^\d{4}-\d{2}-\d{2}$/.test(effKey));
  const lastRevKey = doc.lastReviewedAt ? toWibDateKeyFromValue(doc.lastReviewedAt) : '';
  const hasValidLastRev = Boolean(lastRevKey && /^\d{4}-\d{2}-\d{2}$/.test(lastRevKey));

  if (hasValidEff) {
    if (hasValidLastRev && lastRevKey > effKey) {
      return lastRevKey;
    }
    return calculateAutoLastReviewDate(effKey);
  }
  return hasValidLastRev ? lastRevKey : '';
}

/**
 * Menentukan Tahun Dokumen untuk Program Kerja / Laporan Evaluasi (atau dokumen regulasi).
 */
export function resolveDocumentYear(
  doc: Pick<HospitalDocument, 'documentYear' | 'effectiveDate' | 'documentDate' | 'title'>
): number | null {
  if (typeof doc.documentYear === 'number' && doc.documentYear >= 2000 && doc.documentYear <= 2100) {
    return doc.documentYear;
  }
  const effKey = doc.effectiveDate ? toWibDateKeyFromValue(doc.effectiveDate) : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(effKey)) return Number(effKey.slice(0, 4));
  const docKey = doc.documentDate ? toWibDateKeyFromValue(doc.documentDate) : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(docKey)) return Number(docKey.slice(0, 4));
  const titleYear = (doc.title || '').match(/\b(20\d{2})\b/);
  if (titleYear) return Number(titleYear[1]);
  return null;
}

/**
 * Resolves the canonical expiry date of a document:
 * - Annual documents (Program Kerja / Laporan Evaluasi) do NOT have a 3-year regulatory expiry.
 * - Regulatory documents use explicit expiryDate when valid, else derive strictly from effectiveDate + 3 years.
 * - Never fabricates a date when both are missing.
 */
export function resolveDocumentExpiryDate(
  doc: Pick<HospitalDocument, 'category' | 'effectiveDate' | 'expiryDate'>
): string {
  if (isAnnualCycleCategory(doc.category)) return '';
  const explicitKey = doc.expiryDate?.trim() ? toWibDateKeyFromValue(doc.expiryDate) : '';
  if (explicitKey && /^\d{4}-\d{2}-\d{2}$/.test(explicitKey)) {
    return explicitKey;
  }
  return calculateThreeYearExpiryDate(doc.effectiveDate);
}

export interface DocumentHealthAnalysis {
  status: DocumentHealthStatus;
  colorTone: 'green' | 'amber' | 'red' | 'blue';
  statusLabel: string;
  daysUntilExpiry: number;
  daysSinceLastReview: number;
  expiryWindow: ExpiryAlertWindow;
  annualReviewDue: boolean;
  effectiveExpiryDate: string;
  autoReviewDate: string;
  nextReviewDate: string;
  daysUntilNextReview: number | null;
  missingEffectiveDate: boolean;
  isAnnualDocument: boolean;
  annualRenewalDue: boolean;
  documentYear: number | null;
}

export function getWorkflowStageLabel(doc: Pick<HospitalDocument, 'stage' | 'workflowSubStatus'>): string {
  if (doc.stage === 'archived') return 'Obsolete / Arsip';
  if (doc.stage === 'evaluation') return 'Berlaku (Aktif)';
  if (doc.stage === 'draft') {
    if (doc.workflowSubStatus === 'revisi_qr') return 'Revisi QR';
    if (doc.workflowSubStatus === 'revisi_kadiv') return 'Revisi Kadiv';
    if (doc.workflowSubStatus === 'revisi_kadep' || doc.workflowSubStatus === 'perlu_revisi') {
      return 'Perlu Revisi – Kadep';
    }
    return 'Draft Unit';
  }
  if (doc.stage === 'kadep_review') {
    if (doc.workflowSubStatus === 'revisi_kadiv') return 'Dikembalikan Kadiv ke Kadep';
    return 'Menunggu Persetujuan Kadep';
  }
  if (doc.stage === 'kadiv_review') {
    if (doc.workflowSubStatus === 'revisi_qr') return 'Dikembalikan QR ke Kadiv';
    return 'Menunggu Persetujuan Kadiv';
  }
  if (doc.stage === 'qr_review') return 'Review QR';
  if (doc.stage === 'ready_to_print') return 'Disetujui QR – Siap Dicetak';
  if (doc.stage === 'pending_verification') return 'Menunggu Verifikasi Dokumen Bertanda Tangan';
  return 'Dalam Proses';
}

export function analyzeDocumentHealth(
  doc: HospitalDocument,
  referenceDate: Date = new Date(),
  nearExpiryDays?: number
): DocumentHealthAnalysis {
  const isAnnualDocument = isAnnualCycleCategory(doc.category);
  const documentYear = resolveDocumentYear(doc);
  const refWib = getWibParts(referenceDate);
  const annualRenewalDue = Boolean(
    isAnnualDocument && documentYear !== null && documentYear < refWib.year
  );

  const effectiveKey = doc.effectiveDate?.trim() ? toWibDateKeyFromValue(doc.effectiveDate) : '';
  const hasValidEffective = Boolean(effectiveKey && /^\d{4}-\d{2}-\d{2}$/.test(effectiveKey));

  const effectiveExpiryDate = resolveDocumentExpiryDate(doc);
  const hasValidExpiry = Boolean(effectiveExpiryDate);
  const missingEffectiveDate = !isAnnualDocument && !hasValidEffective && !hasValidExpiry;

  const daysUntilExpiry = hasValidExpiry ? diffInDays(effectiveExpiryDate, referenceDate) : 9999;

  const lastReviewKey = doc.lastReviewedAt?.trim() ? toWibDateKeyFromValue(doc.lastReviewedAt) : '';
  const hasValidReview = Boolean(lastReviewKey && /^\d{4}-\d{2}-\d{2}$/.test(lastReviewKey));
  const reviewAnchor = hasValidReview ? lastReviewKey : hasValidEffective ? effectiveKey : '';
  const daysSinceLastReview = reviewAnchor
    ? Math.max(0, -diffInDays(reviewAnchor, referenceDate))
    : 0;
  const autoReviewDate = calculateAutoLastReviewDate(doc.effectiveDate);
  const nextReviewDate = calculateNextAnnualReviewDate(doc.effectiveDate, doc.lastReviewedAt);
  const daysUntilNextReview = nextReviewDate ? diffInDays(nextReviewDate, referenceDate) : null;

  const baseMeta = {
    effectiveExpiryDate,
    autoReviewDate,
    nextReviewDate,
    daysUntilNextReview,
    missingEffectiveDate,
    isAnnualDocument,
    annualRenewalDue,
    documentYear,
  };

  if (doc.stage === 'archived') {
    return {
      status: 'obsolete',
      colorTone: 'red',
      statusLabel: 'Obsolete / Arsip',
      daysUntilExpiry,
      daysSinceLastReview,
      expiryWindow: null,
      annualReviewDue: false,
      ...baseMeta,
    };
  }

  if (doc.stage !== 'evaluation') {
    const label = getWorkflowStageLabel(doc);
    const isNeedsRevision =
      doc.workflowSubStatus === 'perlu_revisi' ||
      doc.workflowSubStatus === 'revisi_kadep' ||
      doc.workflowSubStatus === 'revisi_kadiv' ||
      doc.workflowSubStatus === 'revisi_qr';
    return {
      status: 'dalam_proses',
      colorTone: isNeedsRevision ? 'amber' : 'blue',
      statusLabel: label,
      daysUntilExpiry,
      daysSinceLastReview,
      expiryWindow: null,
      annualReviewDue: false,
      ...baseMeta,
    };
  }

  // Annual-cycle documents (Program Kerja & Laporan Evaluasi)
  if (isAnnualDocument) {
    if (annualRenewalDue) {
      return {
        status: 'menunggu_pembaruan',
        colorTone: 'amber',
        statusLabel: `Menunggu Pembaruan Tahun ${refWib.year}`,
        daysUntilExpiry: 9999,
        daysSinceLastReview,
        expiryWindow: null,
        annualReviewDue: true,
        ...baseMeta,
      };
    }
    return {
      status: 'berlaku',
      colorTone: 'green',
      statusLabel: documentYear ? `Berlaku Tahun ${documentYear}` : 'Berlaku (Siklus Tahunan)',
      daysUntilExpiry: 9999,
      daysSinceLastReview,
      expiryWindow: null,
      annualReviewDue: false,
      ...baseMeta,
    };
  }

  // Incomplete Master Data (missing Tanggal Efektif & Tanggal Expired)
  if (missingEffectiveDate) {
    return {
      status: 'data_belum_lengkap',
      colorTone: 'amber',
      statusLabel: 'Data Belum Lengkap',
      daysUntilExpiry: 9999,
      daysSinceLastReview,
      expiryWindow: null,
      annualReviewDue: false,
      ...baseMeta,
    };
  }

  // Stage 6: evaluation (live / released regulatory documents)
  if (hasValidExpiry && daysUntilExpiry < 0) {
    return {
      status: 'expired',
      colorTone: 'red',
      statusLabel: 'Expired',
      daysUntilExpiry,
      daysSinceLastReview,
      expiryWindow: 'Expired',
      annualReviewDue: false,
      ...baseMeta,
    };
  }

  let expiryWindow: ExpiryAlertWindow = null;
  if (hasValidExpiry) {
    if (typeof nearExpiryDays === 'number' && nearExpiryDays > 0) {
      if (daysUntilExpiry <= 30) {
        expiryWindow = 'H-1 Bulan';
      } else if (daysUntilExpiry <= nearExpiryDays) {
        expiryWindow = daysUntilExpiry <= 90 ? 'H-3 Bulan' : 'H-6 Bulan';
      }
    } else {
      if (daysUntilExpiry <= 30) {
        expiryWindow = 'H-1 Bulan';
      } else if (daysUntilExpiry <= 90) {
        expiryWindow = 'H-3 Bulan';
      } else if (daysUntilExpiry <= 180) {
        expiryWindow = 'H-6 Bulan';
      }
    }
  }

  const annualReviewDue =
    daysUntilNextReview !== null
      ? daysUntilNextReview <= 0
      : Boolean(reviewAnchor) && daysSinceLastReview >= 365;

  if (expiryWindow !== null) {
    return {
      status: 'mendekati_expired',
      colorTone: 'amber',
      statusLabel: `Mendekati Expired (${expiryWindow})`,
      daysUntilExpiry,
      daysSinceLastReview,
      expiryWindow,
      annualReviewDue,
      ...baseMeta,
    };
  }

  if (annualReviewDue) {
    return {
      status: 'perlu_review',
      colorTone: 'amber',
      statusLabel: 'Perlu Review Tahunan',
      daysUntilExpiry,
      daysSinceLastReview,
      expiryWindow: null,
      annualReviewDue: true,
      ...baseMeta,
    };
  }

  return {
    status: 'berlaku',
    colorTone: 'green',
    statusLabel: hasValidExpiry ? 'Berlaku (Aktif)' : 'Berlaku (Masa Berlaku Belum Ditetapkan)',
    daysUntilExpiry,
    daysSinceLastReview,
    expiryWindow: null,
    annualReviewDue: false,
    ...baseMeta,
  };
}

/**
 * Extracts trailing/first numeric sequence from a document number like "014/SPO/IGD/MHKN/2026"
 */
export function extractSequenceFromDocNumber(docNumber: string): number | null {
  const clean = docNumber.trim();
  const spoBankMatch = clean.match(/^SPO\/(?:MHKN|MHG)\/[A-Z0-9\-\s]+\/(\d{1,5})(?:-[A-Z0-9]+)?$/i);
  if (spoBankMatch) {
    const parsedSpo = Number.parseInt(spoBankMatch[1], 10);
    return Number.isFinite(parsedSpo) ? parsedSpo : null;
  }
  const match = clean.match(/^(\d{1,5})\b/) ?? docNumber.match(/(\d{1,5})/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Generates the next sequential document number for a category + unit.
 */
export function getNextDocumentNumber(
  documents: HospitalDocument[],
  category: DocumentCategory,
  unit: HospitalUnit,
  year: number = new Date().getFullYear(),
  manualOverride?: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): { docNumber: string; sequenceNumber: number } {
  const catCode = CATEGORY_CODES[category];
  const unitCode = getUnitCode(unit, masterUnits);

  if (manualOverride && manualOverride.trim().length > 0) {
    const clean = manualOverride.trim();
    const extracted = extractSequenceFromDocNumber(clean) ?? 1;
    return {
      docNumber: clean,
      sequenceNumber: extracted,
    };
  }

  const matching = documents.filter((d) => d.category === category && d.unit === unit);
  let maxSeq = 0;
  for (const doc of matching) {
    const fromField = Number.isFinite(doc.sequenceNumber) ? doc.sequenceNumber : 0;
    const fromNumber = extractSequenceFromDocNumber(doc.docNumber) ?? 0;
    maxSeq = Math.max(maxSeq, fromField, fromNumber);
  }

  const nextSeq = maxSeq + 1;
  const padded = String(nextSeq).padStart(3, '0');
  return {
    docNumber: `${padded}/${catCode}/${unitCode}/MHKN/${year}`,
    sequenceNumber: nextSeq,
  };
}

export const SPO_NUMBER_PREFIX_CODES = ['MHKN', 'MHG'] as const;
export type SpoNumberPrefixCode = (typeof SPO_NUMBER_PREFIX_CODES)[number];

export const SPO_REVISION_PRESETS = ['00', '01', '02', '03'] as const;

export interface SpoUnitCodeOption {
  code: string;
  description: string;
  group: 'divisi' | 'unit';
}

export const SPO_DIVISION_UNIT_OPTIONS: SpoUnitCodeOption[] = OFFICIAL_DIVISIONS.map((row) => ({
  code: row.code,
  description: row.description,
  group: 'divisi',
}));

export const SPO_DEPARTMENT_UNIT_OPTIONS: SpoUnitCodeOption[] = (() => {
  const byCode = new Map<string, SpoUnitCodeOption>();
  for (const row of OFFICIAL_DEPARTMENT_UNIT_CODES) {
    const existing = byCode.get(row.code);
    if (existing) {
      if (!existing.description.includes(row.description)) {
        existing.description = `${existing.description} / ${row.description}`;
      }
    } else {
      byCode.set(row.code, {
        code: row.code,
        description: row.description,
        group: 'unit',
      });
    }
  }
  return Array.from(byCode.values());
})();

export const SPO_ALL_UNIT_CODE_OPTIONS: SpoUnitCodeOption[] = [
  ...SPO_DIVISION_UNIT_OPTIONS,
  ...SPO_DEPARTMENT_UNIT_OPTIONS,
];

const SPO_VALID_UNIT_CODE_SET = new Set(
  SPO_ALL_UNIT_CODE_OPTIONS.map((opt) => opt.code.toUpperCase())
);

export function resolveDefaultSpoUnitCode(
  unit: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): string {
  const resolved = resolveUnitCode(unit, masterUnits).trim().toUpperCase();
  if (SPO_VALID_UNIT_CODE_SET.has(resolved)) {
    const exact = SPO_ALL_UNIT_CODE_OPTIONS.find((opt) => opt.code.toUpperCase() === resolved);
    return exact ? exact.code : resolved;
  }
  const cat = getCategoryForUnit(unit, masterUnits);
  if (cat === 'Nursing') return 'NUR';
  if (cat === 'Medical') return 'MED';
  return 'MED';
}

export function isSpoNursingUnitCode(
  unitCode: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  const upper = unitCode.trim().toUpperCase();
  if (upper === 'NUR') return true;
  const matched = masterUnits.find((u) => u.code.trim().toUpperCase() === upper);
  return matched ? getCategoryForUnit(matched.name, masterUnits) === 'Nursing' : false;
}

export function getSpoBankBlockSize(
  unitCode: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): 250 | 500 {
  return isSpoNursingUnitCode(unitCode, masterUnits) ? 500 : 250;
}

export function getSpoUnitDisplayLabel(
  unitCode: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): string {
  const upper = unitCode.trim().toUpperCase();
  const opt = SPO_ALL_UNIT_CODE_OPTIONS.find((o) => o.code.toUpperCase() === upper);
  if (opt?.description) {
    return opt.description;
  }
  const matched = masterUnits.find((u) => u.code.trim().toUpperCase() === upper);
  if (matched?.name) return matched.name;
  return upper || 'Unit';
}

export function formatSpoSeqNumber(sequenceNumber: number): string {
  return String(sequenceNumber).padStart(3, '0');
}

export function getSpoBankMaxNumber(
  unitCode: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS,
  customBankMaxByUnit?: Record<string, number>
): number {
  const upper = unitCode.trim().toUpperCase();
  const baseMax = getSpoBankBlockSize(upper, masterUnits);
  const override = customBankMaxByUnit?.[upper];
  if (typeof override === 'number' && Number.isFinite(override) && override > baseMax) {
    return Math.floor(override);
  }
  return baseMax;
}

export function formatSpoBankNumber(
  kode: SpoNumberPrefixCode,
  unitCode: string,
  sequenceNumber: number,
  revisionCode: string
): string {
  const cleanUnit = unitCode.trim() || 'MED';
  const paddedSeq = formatSpoSeqNumber(sequenceNumber);
  const cleanRev = revisionCode.trim() || '00';
  return `SPO/${kode}/${cleanUnit}/${paddedSeq}-${cleanRev}`;
}

export function parseSpoDocNumberParts(docNumber: string): {
  kode: SpoNumberPrefixCode;
  unitCode: string;
  sequenceNumber: number;
  revisionCode: string;
  format: 'new' | 'legacy';
} | null {
  const clean = docNumber.trim();
  if (!clean) return null;

  const newMatch = clean.match(
    /^SPO\/(MHKN|MHG)\/([A-Za-z0-9\-\s]+)\/(\d{1,5})(?:-([A-Za-z0-9]+))?$/i
  );
  if (newMatch) {
    const seq = Number.parseInt(newMatch[3], 10);
    if (!Number.isFinite(seq) || seq <= 0) return null;
    return {
      kode: newMatch[1].toUpperCase() as SpoNumberPrefixCode,
      unitCode: newMatch[2].trim().toUpperCase(),
      sequenceNumber: seq,
      revisionCode: (newMatch[4] ?? '00').trim(),
      format: 'new',
    };
  }

  const legacyMatch = clean.match(
    /^(\d{1,5})\/SPO\/([A-Za-z0-9\-\s]+)\/(MHKN|MHG)(?:\/\d{4})?$/i
  );
  if (legacyMatch) {
    const seq = Number.parseInt(legacyMatch[1], 10);
    if (!Number.isFinite(seq) || seq <= 0) return null;
    return {
      kode: legacyMatch[3].toUpperCase() as SpoNumberPrefixCode,
      unitCode: legacyMatch[2].trim().toUpperCase(),
      sequenceNumber: seq,
      revisionCode: '00',
      format: 'legacy',
    };
  }

  return null;
}

export function getUsedSpoBankNumbers(
  documents: Pick<HospitalDocument, 'id' | 'category' | 'unit' | 'docNumber' | 'sequenceNumber'>[],
  kode: SpoNumberPrefixCode,
  unitCode: string,
  excludeDocId?: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): Set<number> {
  const targetKode = kode.toUpperCase() as SpoNumberPrefixCode;
  const targetUnit = unitCode.trim().toUpperCase();
  const used = new Set<number>();

  for (const doc of documents) {
    if (doc.category !== 'SPO') continue;
    if (excludeDocId && doc.id === excludeDocId) continue;
    const rawNum = (doc.docNumber ?? '').trim();
    if (!rawNum || rawNum === PENDING_DOC_NUMBER_LABEL || rawNum.toLowerCase().startsWith('draft/')) {
      continue;
    }

    const parsed = parseSpoDocNumberParts(rawNum);
    if (parsed) {
      if (parsed.kode !== targetKode) continue;
      const docIsNursing =
        parsed.unitCode === 'NUR' || getCategoryForUnit(doc.unit, masterUnits) === 'Nursing';
      const matchesUnit =
        parsed.unitCode === targetUnit || (targetUnit === 'NUR' && docIsNursing);
      if (matchesUnit && parsed.sequenceNumber > 0) {
        used.add(parsed.sequenceNumber);
      }
      continue;
    }

    const fallbackSeq = Number.isFinite(doc.sequenceNumber)
      ? doc.sequenceNumber
      : extractSequenceFromDocNumber(rawNum);
    const fallbackUnit = resolveDefaultSpoUnitCode(doc.unit, masterUnits).toUpperCase();
    if (targetKode === 'MHKN' && fallbackUnit === targetUnit && fallbackSeq && fallbackSeq > 0) {
      used.add(fallbackSeq);
    }
  }

  return used;
}

export const SPO_BANK_FULL_WARNING_MESSAGE =
  'Bank nomor unit ini sudah penuh. Admin QR perlu menambah bank nomor.';

export interface SpoBankStatusSummary {
  docNumber: string;
  sequenceNumber: number | null;
  unitCode: string;
  unitLabel: string;
  isNursing: boolean;
  blockSize: 250 | 500;
  bankMax: number;
  usedNumbers: Set<number>;
  usedCount: number;
  remainingCount: number;
  isLow: boolean;
  isBankFull: boolean;
  nextExpansionStart: number;
  nextExpansionEnd: number;
  nextExpansionRange: string;
  currentRange: string;
  statusText: string;
}

export function getNextSpoBankNumber(
  documents: Pick<HospitalDocument, 'id' | 'category' | 'unit' | 'docNumber' | 'sequenceNumber'>[],
  kode: SpoNumberPrefixCode,
  unitCode: string,
  revisionCode: string,
  excludeDocId?: string,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS,
  customBankMaxByUnit?: Record<string, number>
): SpoBankStatusSummary {
  const cleanUnitCode = unitCode.trim().toUpperCase() || 'MED';
  const isNursing = isSpoNursingUnitCode(cleanUnitCode, masterUnits);
  const blockSize = isNursing ? 500 : 250;
  const bankMax = getSpoBankMaxNumber(cleanUnitCode, masterUnits, customBankMaxByUnit);
  const unitLabel = getSpoUnitDisplayLabel(cleanUnitCode, masterUnits);
  const usedNumbers = getUsedSpoBankNumbers(documents, kode, cleanUnitCode, excludeDocId, masterUnits);

  let usedCount = 0;
  let nextSeq: number | null = null;
  for (let n = 1; n <= bankMax; n += 1) {
    if (usedNumbers.has(n)) {
      usedCount += 1;
    } else if (nextSeq === null) {
      nextSeq = n;
    }
  }

  const remainingCount = Math.max(0, bankMax - usedCount);
  const isBankFull = nextSeq === null;
  const lowThreshold = Math.floor(bankMax * 0.1);
  const isLow = !isBankFull && remainingCount <= lowThreshold;
  const nextExpansionStart = bankMax + 1;
  const nextExpansionEnd = bankMax + blockSize;
  const nextExpansionRange = `${formatSpoSeqNumber(nextExpansionStart)}–${formatSpoSeqNumber(nextExpansionEnd)}`;
  const currentRange = `001–${formatSpoSeqNumber(bankMax)}`;
  const statusText = `Bank nomor unit ${unitLabel}: terpakai ${usedCount} dari ${bankMax} · sisa ${remainingCount}`;

  if (isBankFull || nextSeq === null) {
    return {
      docNumber: `BANK PENUH (${bankMax}/${bankMax})`,
      sequenceNumber: null,
      unitCode: cleanUnitCode,
      unitLabel,
      isNursing,
      blockSize,
      bankMax,
      usedNumbers,
      usedCount,
      remainingCount,
      isLow: false,
      isBankFull: true,
      nextExpansionStart,
      nextExpansionEnd,
      nextExpansionRange,
      currentRange,
      statusText,
    };
  }

  return {
    docNumber: formatSpoBankNumber(kode, cleanUnitCode, nextSeq, revisionCode),
    sequenceNumber: nextSeq,
    unitCode: cleanUnitCode,
    unitLabel,
    isNursing,
    blockSize,
    bankMax,
    usedNumbers,
    usedCount,
    remainingCount,
    isLow,
    isBankFull: false,
    nextExpansionStart,
    nextExpansionEnd,
    nextExpansionRange,
    currentRange,
    statusText,
  };
}

export function resolveAndValidateManualSpoNumber(params: {
  rawInput: string;
  documents: Pick<HospitalDocument, 'id' | 'category' | 'unit' | 'docNumber' | 'sequenceNumber'>[];
  kode: SpoNumberPrefixCode;
  unitCode: string;
  revisionCode: string;
  excludeDocId?: string;
  existingDocNumber?: string;
  masterUnits?: UnitMasterEntry[];
  customBankMaxByUnit?: Record<string, number>;
}): {
  ok: boolean;
  docNumber: string;
  sequenceNumber: number | null;
  error?: string;
} {
  const {
    rawInput,
    documents,
    kode,
    unitCode,
    revisionCode,
    excludeDocId,
    existingDocNumber,
    masterUnits = DEFAULT_MASTER_UNITS,
    customBankMaxByUnit,
  } = params;

  const clean = rawInput.trim();
  if (!clean) {
    return { ok: false, docNumber: '', sequenceNumber: null, error: 'Nomor SPO (Mode Manual) wajib diisi.' };
  }

  // Preserve previously saved SPO numbers untouched when editing without changing the number
  if (existingDocNumber && clean === existingDocNumber.trim()) {
    return {
      ok: true,
      docNumber: clean,
      sequenceNumber: extractSequenceFromDocNumber(clean),
    };
  }

  const bankMax = getSpoBankMaxNumber(unitCode, masterUnits, customBankMaxByUnit);
  const usedNumbers = getUsedSpoBankNumbers(documents, kode, unitCode, excludeDocId, masterUnits);

  let seq: number | null = null;
  let targetKode: SpoNumberPrefixCode = kode;
  let targetUnit = unitCode;
  let targetRev = revisionCode.trim() || '00';

  if (/^\d{1,5}$/.test(clean)) {
    seq = Number.parseInt(clean, 10);
  } else {
    const parsed = parseSpoDocNumberParts(clean);
    if (!parsed || parsed.format !== 'new') {
      return {
        ok: false,
        docNumber: clean,
        sequenceNumber: null,
        error: `Format Nomor SPO harus mengikuti SPO/${kode}/${unitCode}/{NOMOR}-${targetRev} atau isi nomor urut (001–${formatSpoSeqNumber(bankMax)}).`,
      };
    }
    targetKode = parsed.kode;
    targetUnit =
      SPO_ALL_UNIT_CODE_OPTIONS.find((o) => o.code.toUpperCase() === parsed.unitCode)?.code ??
      parsed.unitCode;
    seq = parsed.sequenceNumber;
    targetRev = parsed.revisionCode;
  }

  const targetBankMax = getSpoBankMaxNumber(targetUnit, masterUnits, customBankMaxByUnit);
  const targetUsed =
    targetKode === kode && targetUnit.toUpperCase() === unitCode.toUpperCase()
      ? usedNumbers
      : getUsedSpoBankNumbers(documents, targetKode, targetUnit, excludeDocId, masterUnits);

  if (!seq || !Number.isFinite(seq) || seq < 1 || seq > targetBankMax) {
    return {
      ok: false,
      docNumber: clean,
      sequenceNumber: null,
      error: `Nomor urut bank untuk unit ${targetUnit} harus antara 001 sampai ${formatSpoSeqNumber(targetBankMax)}.`,
    };
  }

  if (targetUsed.has(seq)) {
    return {
      ok: false,
      docNumber: formatSpoBankNumber(targetKode, targetUnit, seq, targetRev),
      sequenceNumber: seq,
      error: `Nomor ${formatSpoSeqNumber(seq)} sudah terpakai pada bank nomor ${targetKode}/${targetUnit}. Nomor yang sudah dipakai tidak boleh digunakan lagi.`,
    };
  }

  const formatted = formatSpoBankNumber(targetKode, targetUnit, seq, targetRev);
  const exactDup = documents.some(
    (d) =>
      d.id !== excludeDocId &&
      d.docNumber.trim().toLowerCase() === formatted.toLowerCase()
  );
  if (exactDup) {
    return {
      ok: false,
      docNumber: formatted,
      sequenceNumber: seq,
      error: `Nomor SPO "${formatted}" sudah terdaftar pada dokumen lain.`,
    };
  }

  return {
    ok: true,
    docNumber: formatted,
    sequenceNumber: seq,
  };
}

/**
 * Validasi kesesuaian pola penomoran resmi MHKN (misal: 001/SPO/IGD/MHKN/2026 atau SK-DIR/MHKN/...).
 * Mengembalikan warning bila format manual tidak standar, namun tidak memblokir input manual QR yang sah.
 */
export function validateDocNumberPattern(
  docNumber: string,
  category: DocumentCategory
): { valid: boolean; warning?: string } {
  const clean = docNumber.trim();
  if (!clean) {
    return { valid: false, warning: 'Nomor dokumen wajib diisi.' };
  }
  const hasSlash = clean.includes('/') || clean.includes('-');
  const hasDigits = /\d/.test(clean);
  if (!hasSlash || !hasDigits || clean.length < 6) {
    return {
      valid: true,
      warning: `Format "${clean}" belum mengikuti pola standar MHKN (contoh: 001/${CATEGORY_CODES[category]}/UNIT/MHKN/${getWibParts(new Date()).year}). Pastikan sudah sesuai Master Penomoran.`,
    };
  }
  return { valid: true };
}

/**
 * Menghasilkan Rekomendasi Nomor Dokumen Berikutnya dengan membaca:
 * 1) Seluruh dokumen aktif/arsip di database,
 * 2) Master Data Penomoran Google Sheets MHKN, dan
 * 3) Daftar Permintaan Nomor SK yang sudah terbit.
 * Menjamin nomor rekomendasi tidak pernah duplikat.
 */
export function recommendNextDocNumberFromMaster(params: {
  documents: Pick<HospitalDocument, 'id' | 'docNumber' | 'category' | 'unit' | 'sequenceNumber'>[];
  numberingRequests?: Pick<NumberingRequest, 'id' | 'category' | 'unit' | 'issuedDocNumber'>[];
  category: DocumentCategory;
  unit: HospitalUnit;
  year?: number;
  masterUnits?: UnitMasterEntry[];
}): {
  recommendedNumber: string;
  sequenceNumber: number;
  lastMasterNumber: string | null;
  checkedRecordsCount: number;
} {
  const {
    documents,
    numberingRequests = [],
    category,
    unit,
    year = getWibParts(new Date()).year,
    masterUnits = DEFAULT_MASTER_UNITS,
  } = params;

  const catCode = CATEGORY_CODES[category];
  const unitCode = getUnitCode(unit, masterUnits);

  const usedNormalized = new Set<string>();
  let maxSeq = 0;
  let lastMasterNumber: string | null = null;
  let checkedRecordsCount = 0;

  const inspectCandidate = (
    candNum: string | undefined,
    candCategory: DocumentCategory | undefined,
    candUnit: string | undefined,
    candSeq?: number
  ) => {
    const clean = (candNum ?? '').trim();
    if (clean && !clean.toLowerCase().startsWith('draft/') && clean !== PENDING_DOC_NUMBER_LABEL) {
      usedNormalized.add(clean.toLowerCase());
    }
    if (candCategory !== category) return;
    if (candUnit && !areUnitsEquivalent(candUnit, unit, masterUnits)) return;
    checkedRecordsCount += 1;
    const seq = Math.max(
      Number.isFinite(candSeq) ? (candSeq as number) : 0,
      extractSequenceFromDocNumber(clean) ?? 0
    );
    if (seq >= maxSeq && clean) {
      if (seq > maxSeq || !lastMasterNumber) {
        lastMasterNumber = clean;
      }
      maxSeq = seq;
    }
  };

  for (const doc of documents) {
    inspectCandidate(doc.docNumber, doc.category, doc.unit, doc.sequenceNumber);
  }
  for (const rec of MHKN_PENOMORAN_RECORDS) {
    const primaryNum = (rec.newDocNumber || rec.oldDocNumber || rec.mhgNumber || '').trim();
    if (!primaryNum) continue;
    const upperNum = primaryNum.toUpperCase();
    const inferredCat: DocumentCategory | undefined = upperNum.includes('/SPO/')
      ? 'SPO'
      : upperNum.includes('/KEB/')
      ? 'Kebijakan'
      : upperNum.includes('/PED/')
      ? 'Pedoman'
      : upperNum.includes('/PND/')
      ? 'Panduan'
      : upperNum.includes('/SK/') || upperNum.startsWith('SK-')
      ? 'SK'
      : undefined;
    inspectCandidate(primaryNum, inferredCat, rec.departmentRaw);
    if (rec.oldDocNumber && rec.oldDocNumber !== primaryNum) {
      inspectCandidate(rec.oldDocNumber, inferredCat, rec.departmentRaw);
    }
  }
  for (const req of numberingRequests) {
    inspectCandidate(req.issuedDocNumber, req.category, req.unit);
  }

  let nextSeq = maxSeq + 1;
  let candidate = `${String(nextSeq).padStart(3, '0')}/${catCode}/${unitCode}/MHKN/${year}`;
  while (usedNormalized.has(candidate.toLowerCase())) {
    nextSeq += 1;
    candidate = `${String(nextSeq).padStart(3, '0')}/${catCode}/${unitCode}/MHKN/${year}`;
  }

  return {
    recommendedNumber: candidate,
    sequenceNumber: nextSeq,
    lastMasterNumber,
    checkedRecordsCount,
  };
}

export function incrementVersion(version: string): string {
  const match = version.match(/v?(\d+)(?:\.(\d+))?/i);
  if (!match) return 'v2.0';
  const major = Number.parseInt(match[1], 10);
  return `v${major + 1}.0`;
}

// ---------------------------------------------------------------------------
// Role-Based Access Control (RBAC) Rules — SiKENDI MHKN (5 Distinct Roles)
// 1. admin_qr  -> Admin QR (Akses tertinggi, penomoran, riwayat perubahan, master unit, akun)
// 2. kanit     -> Kepala Unit (Input dokumen unit, revisi, upload scan TTD)
// 3. kadep     -> Kepala Departemen (Review dari Kanit, return ke Kanit, teruskan ke Kadiv, input -> Kadiv)
// 4. kadiv     -> Kepala Divisi (Review dari Kadep, return ke Kadep, teruskan ke QR, input -> QR)
// 5. direktur  -> Direktur (Melihat SEMUA dokumen/status/riwayat lintas unit; read-only pada dokumen pihak lain; input pribadi -> QR)
// ---------------------------------------------------------------------------

export function normalizeUserRole(
  rawRole: LegacyUserRole | string | undefined,
  positionLevel?: UserPositionLevel | string
): UserRole {
  if (rawRole === 'admin_qr') return 'admin_qr';
  if (rawRole === 'kadep') return 'kadep';
  if (rawRole === 'kadiv') return 'kadiv';
  if (rawRole === 'direktur') return 'direktur';
  if (rawRole === 'kanit') return 'kanit';
  if (rawRole === 'approver') {
    return positionLevel === 'kadiv' ? 'kadiv' : 'kadep';
  }
  if (rawRole === 'user_unit') {
    if (positionLevel === 'direktur') return 'direktur';
    return 'kanit';
  }
  return 'kanit';
}

export function getRoleDisplayLabel(role: UserRole | LegacyUserRole): string {
  const normalized = normalizeUserRole(role);
  switch (normalized) {
    case 'admin_qr':
      return 'Admin QR';
    case 'kanit':
      return 'Kanit';
    case 'kadep':
      return 'Kadep';
    case 'kadiv':
      return 'Kadiv';
    case 'direktur':
      return 'Direktur';
  }
}

export const DIREKTUR_READONLY_MESSAGE =
  'Akun Direktur hanya memiliki akses lihat dan unduh';

export function canAccessModule(user: UserAccount, module: MainModule): boolean {
  if (user.role === 'admin_qr') return true;
  if (user.role === 'direktur') {
    return module !== 'accounts' && module !== 'sync_db';
  }
  if (
    module === 'accounts' ||
    module === 'timesheets' ||
    module === 'audit_log' ||
    module === 'sync_db'
  ) {
    return false;
  }
  return true;
}

export function isKanitUser(user: UserAccount | null | undefined): boolean {
  if (!user || !user.active) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role !== 'kanit') return false;
  if (user.positionLevel === 'staff') return false;
  return (
    user.positionLevel === 'kanit' ||
    user.title.toLowerCase().includes('kanit') ||
    user.title.toLowerCase().includes('kepala unit') ||
    user.role === 'kanit'
  );
}

export function isKadepUser(user: UserAccount | null | undefined): boolean {
  if (!user || !user.active) return false;
  return normalizeUserRole(user.role, user.positionLevel) === 'kadep';
}

export function isKadivUser(user: UserAccount | null | undefined): boolean {
  if (!user || !user.active) return false;
  return normalizeUserRole(user.role, user.positionLevel) === 'kadiv';
}

export function isDirekturUser(user: UserAccount | null | undefined): boolean {
  if (!user || !user.active) return false;
  return normalizeUserRole(user.role, user.positionLevel) === 'direktur';
}

export function isManagerReviewer(user: UserAccount | null | undefined): boolean {
  return isKadepUser(user) || isKadivUser(user);
}

/**
 * Returns configured managedUnits (supporting Kadep, Kadiv, and multi-unit accounts such as Ancillary).
 */
export function getApproverManagedUnits(
  user: UserAccount | null | undefined,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): HospitalUnit[] {
  if (!user) return [];
  const base: HospitalUnit[] = [];
  const seen = new Set<string>();
  const pushUnique = (u?: string) => {
    const clean = (u ?? '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      base.push(clean);
    }
  };
  if (Array.isArray(user.managedUnits) && user.managedUnits.length > 0) {
    user.managedUnits.forEach(pushUnique);
  } else {
    const role = normalizeUserRole(user.role, user.positionLevel);
    if (role === 'kadep' || role === 'kadiv' || role === 'kanit') {
      pushUnique(user.unit);
    }
  }
  if (normalizeUserRole(user.role, user.positionLevel) === 'kadiv') {
    const kadivParents = getAccountParentUnits(user, masterUnits);
    getActiveSubUnitsForParents(kadivParents, masterUnits).forEach(pushUnique);
  }
  if (isMedicalParentScopedManager(user)) {
    getActiveSubUnitsForParent('Medical', masterUnits).forEach(pushUnique);
  }
  return base;
}

export function canCreateRegulation(user: UserAccount | null | undefined): boolean {
  if (!user || !user.active) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'direktur') return false;
  if (role === 'admin_qr' || role === 'kadep' || role === 'kadiv') {
    return true;
  }
  return isKanitUser(user);
}

export function getAllowedInputUnits(
  user: UserAccount | null | undefined,
  availableUnits: HospitalUnit[] = HOSPITAL_UNITS,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): HospitalUnit[] {
  if (!user || !user.active) return [];
  if (user.positionLevel === 'staff') return [];
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'direktur') return [];
  if (role === 'admin_qr') return [...availableUnits];
  if (role === 'kadep' || role === 'kadiv') {
    return getApproverManagedUnits(user, masterUnits);
  }
  if (Array.isArray(user.managedUnits) && user.managedUnits.length > 0) {
    return user.managedUnits;
  }
  if (isKanitUser(user)) return [user.unit];
  return [];
}

export function canInputForUnit(
  user: UserAccount | null | undefined,
  unit: HospitalUnit,
  availableUnits: HospitalUnit[] = HOSPITAL_UNITS
): boolean {
  if (!user || !user.active) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'direktur') return false;
  if (role === 'admin_qr') return true;
  return getAllowedInputUnits(user, availableUnits).some((allowed) =>
    areUnitsEquivalent(allowed, unit)
  );
}

/** ONLY Admin QR may set or edit document expiry dates */
export function canManageExpiryDate(user: UserAccount | null | undefined): boolean {
  return Boolean(user && user.active && user.role === 'admin_qr');
}

/** ONLY Admin QR may assign or edit official document numbers */
export function canManageDocNumber(user: UserAccount | null | undefined): boolean {
  return Boolean(user && user.active && user.role === 'admin_qr');
}

/** ONLY Admin QR may fill or edit official document numbers in Riwayat Perubahan */
export function canManageRevisionHistory(user: UserAccount | null | undefined): boolean {
  return Boolean(user && user.active && user.role === 'admin_qr');
}

export const REVISION_DOC_NUMBER_LOCKED_TOOLTIP =
  'Penomoran diisi oleh Departemen QR';

export const REVISION_DOC_NUMBER_PLACEHOLDER = 'Menunggu penomoran QR';

export const REVISION_ROW_DELETE_LOCKED_TOOLTIP =
  'Baris sudah bernomor, hubungi Departemen QR';

const NON_OFFICIAL_DOC_NUMBER_VALUES = new Set([
  '',
  '-',
  '—',
  'draft',
  'menunggu penomoran qr',
  'belum bernomor',
  'belum bernomor (menunggu qr)',
  'menunggu qr',
  'pending',
  'n/a',
]);

/**
 * Returns true if the given Nomor Dokumen value is an official document number
 * assigned by Departemen QR (non-empty and not a placeholder label).
 */
export function isOfficialRevisionDocNumber(value?: string | null): boolean {
  const normalized = (value ?? '').trim();
  if (!normalized) return false;
  return !NON_OFFICIAL_DOC_NUMBER_VALUES.has(normalized.toLowerCase());
}

/**
 * Single source of truth for a document's canonical Nomor Dokumen.
 * Returns the official QR-assigned number when present, or the pending placeholder
 * ONLY when no official number has been assigned yet.
 */
export function resolveCanonicalDocNumber(
  doc: Pick<HospitalDocument, 'docNumber' | 'spoData' | 'kebijakanData'> &
    Partial<Pick<HospitalDocument, 'category'>>
): string {
  if (doc.category && !categoryRequiresDocNumber(doc.category)) {
    return '';
  }
  if (isOfficialRevisionDocNumber(doc.docNumber)) {
    return doc.docNumber.trim();
  }
  if (doc.spoData && isOfficialRevisionDocNumber(doc.spoData.docNumber)) {
    return doc.spoData.docNumber.trim();
  }
  if (doc.kebijakanData && isOfficialRevisionDocNumber(doc.kebijakanData.docNumber)) {
    return doc.kebijakanData.docNumber.trim();
  }
  return PENDING_DOC_NUMBER_LABEL;
}

/**
 * Synchronizes Tabel Riwayat Perubahan rows with the canonical document number:
 * - When QR assigns a new official number, fills empty/placeholder rows AND updates
 *   rows that held the previous official number being replaced.
 * - When no official number exists yet, keeps unnumbered rows empty.
 */
export function syncRevisionHistoryDocNumber(
  rows: SpoRevisionRow[] = [],
  canonicalDocNumber: string,
  previousDocNumber?: string
): SpoRevisionRow[] {
  const hasOfficialNew = isOfficialRevisionDocNumber(canonicalDocNumber);
  const cleanNew = hasOfficialNew ? canonicalDocNumber.trim() : '';
  const cleanPrev = isOfficialRevisionDocNumber(previousDocNumber)
    ? (previousDocNumber ?? '').trim()
    : '';

  return rows.map((row) => {
    const rowNum = (row.docNumber ?? '').trim();
    if (!hasOfficialNew) {
      return {
        ...row,
        docNumber: isOfficialRevisionDocNumber(rowNum) ? rowNum : '',
      };
    }
    if (!isOfficialRevisionDocNumber(rowNum) || (cleanPrev && rowNum === cleanPrev)) {
      return {
        ...row,
        docNumber: cleanNew,
      };
    }
    return {
      ...row,
      docNumber: rowNum,
    };
  });
}

/**
 * Returns SPO structured data strictly synchronized with the document's canonical Nomor Dokumen
 * so header, footer, Tabel Riwayat Perubahan, Word (.docx), and PDF (.pdf) always match.
 */
export function getSyncedSpoData(doc: HospitalDocument): SpoDocumentData | undefined {
  if (!doc.spoData) return undefined;
  const canonical = resolveCanonicalDocNumber(doc);
  return {
    ...doc.spoData,
    docNumber: canonical,
    revisionHistory: syncRevisionHistoryDocNumber(
      doc.spoData.revisionHistory ?? [],
      canonical,
      doc.spoData.docNumber
    ),
  };
}

/**
 * Returns Kebijakan structured data strictly synchronized with the document's canonical Nomor Dokumen
 * so header, footer, Tabel Riwayat Perubahan, Word (.docx), and PDF (.pdf) always match.
 */
export function getSyncedKebijakanData(doc: HospitalDocument): KebijakanDocumentData | undefined {
  if (!doc.kebijakanData) return undefined;
  const canonical = resolveCanonicalDocNumber(doc);
  return {
    ...doc.kebijakanData,
    docNumber: canonical,
    revisionHistory: syncRevisionHistoryDocNumber(
      doc.kebijakanData.revisionHistory ?? [],
      canonical,
      doc.kebijakanData.docNumber
    ),
  };
}

/**
 * ONLY Admin QR / Departemen QR may fill or edit the "Nomor Dokumen" column
 * in Tabel Riwayat Perubahan.
 */
export function canEditRevisionDocNumber(
  user: UserAccount | null | undefined
): boolean {
  return Boolean(
    user &&
      user.active &&
      normalizeUserRole(user.role, user.positionLevel) === 'admin_qr'
  );
}

/**
 * Kanit, Kadept/Kadep, Kadiv (within their unit/department/division scope) and Admin QR
 * may edit "Nomor Revisi" & "Isi Perubahan", add new rows, and delete unnumbered rows.
 * Direktur remains strictly read-only.
 */
export function canEditRevisionContent(
  user: UserAccount | null | undefined,
  unit?: HospitalUnit,
  availableUnits: HospitalUnit[] = HOSPITAL_UNITS
): boolean {
  if (!user || !user.active) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'direktur') return false;
  if (role === 'admin_qr') return true;
  if (role === 'kanit' || role === 'kadep' || role === 'kadiv') {
    if (!unit) return true;
    return (
      canInputForUnit(user, unit, availableUnits) ||
      canApproveForUnit(user, unit)
    );
  }
  return false;
}

/**
 * Row deletion rule for Tabel Riwayat Perubahan:
 * - At least 1 row must remain
 * - Direktur cannot delete rows
 * - Admin QR may delete any row (when totalRows > 1)
 * - Kanit/Kadep/Kadiv may delete ONLY rows whose Nomor Dokumen is NOT yet officially filled by QR
 */
export function canDeleteRevisionRow(
  user: UserAccount | null | undefined,
  row: Pick<SpoRevisionRow, 'docNumber'>,
  totalRows: number,
  unit?: HospitalUnit,
  availableUnits: HospitalUnit[] = HOSPITAL_UNITS
): boolean {
  if (totalRows <= 1) return false;
  if (!canEditRevisionContent(user, unit, availableUnits)) return false;
  if (canEditRevisionDocNumber(user)) return true;
  return !isOfficialRevisionDocNumber(row.docNumber);
}

export type RevisionHistoryColumnName =
  | 'Nomor Dokumen'
  | 'Nomor Revisi'
  | 'Isi Perubahan';

export interface RevisionHistoryFieldChange {
  rowIndex: number;
  rowId: string;
  column: RevisionHistoryColumnName;
  changeKind: 'updated' | 'added' | 'removed';
  oldValue: string;
  newValue: string;
}

export function diffRevisionHistoryChanges(
  previousRows: SpoRevisionRow[] = [],
  nextRows: SpoRevisionRow[] = []
): RevisionHistoryFieldChange[] {
  const changes: RevisionHistoryFieldChange[] = [];
  const prevById = new Map<string, SpoRevisionRow>();
  previousRows.forEach((row) => {
    if (row.id) prevById.set(row.id, row);
  });
  const nextById = new Map<string, SpoRevisionRow>();
  nextRows.forEach((row) => {
    if (row.id) nextById.set(row.id, row);
  });

  nextRows.forEach((nextRow, idx) => {
    const matchedPrev = nextRow.id
      ? prevById.get(nextRow.id)
      : previousRows[idx];

    const nextDoc = isOfficialRevisionDocNumber(nextRow.docNumber)
      ? nextRow.docNumber.trim()
      : '';
    const nextRev = (nextRow.revisionNumber ?? '').trim();
    const nextSummary = (nextRow.changeSummary ?? '').trim();

    if (!matchedPrev) {
      if (nextDoc) {
        changes.push({
          rowIndex: idx + 1,
          rowId: nextRow.id,
          column: 'Nomor Dokumen',
          changeKind: 'added',
          oldValue: '',
          newValue: nextDoc,
        });
      }
      if (nextRev) {
        changes.push({
          rowIndex: idx + 1,
          rowId: nextRow.id,
          column: 'Nomor Revisi',
          changeKind: 'added',
          oldValue: '',
          newValue: nextRev,
        });
      }
      if (nextSummary) {
        changes.push({
          rowIndex: idx + 1,
          rowId: nextRow.id,
          column: 'Isi Perubahan',
          changeKind: 'added',
          oldValue: '',
          newValue: nextSummary,
        });
      }
      return;
    }

    const prevDoc = isOfficialRevisionDocNumber(matchedPrev.docNumber)
      ? matchedPrev.docNumber.trim()
      : '';
    const prevRev = (matchedPrev.revisionNumber ?? '').trim();
    const prevSummary = (matchedPrev.changeSummary ?? '').trim();

    if (prevDoc !== nextDoc) {
      changes.push({
        rowIndex: idx + 1,
        rowId: nextRow.id,
        column: 'Nomor Dokumen',
        changeKind: 'updated',
        oldValue: prevDoc,
        newValue: nextDoc,
      });
    }
    if (prevRev !== nextRev) {
      changes.push({
        rowIndex: idx + 1,
        rowId: nextRow.id,
        column: 'Nomor Revisi',
        changeKind: 'updated',
        oldValue: prevRev,
        newValue: nextRev,
      });
    }
    if (prevSummary !== nextSummary) {
      changes.push({
        rowIndex: idx + 1,
        rowId: nextRow.id,
        column: 'Isi Perubahan',
        changeKind: 'updated',
        oldValue: prevSummary,
        newValue: nextSummary,
      });
    }
  });

  previousRows.forEach((prevRow, idx) => {
    const stillExists = prevRow.id
      ? nextById.has(prevRow.id)
      : idx < nextRows.length;
    if (!stillExists) {
      const prevDoc = isOfficialRevisionDocNumber(prevRow.docNumber)
        ? prevRow.docNumber.trim()
        : '';
      const prevRev = (prevRow.revisionNumber ?? '').trim();
      const prevSummary = (prevRow.changeSummary ?? '').trim();
      if (prevDoc) {
        changes.push({
          rowIndex: idx + 1,
          rowId: prevRow.id,
          column: 'Nomor Dokumen',
          changeKind: 'removed',
          oldValue: prevDoc,
          newValue: '',
        });
      }
      if (prevRev) {
        changes.push({
          rowIndex: idx + 1,
          rowId: prevRow.id,
          column: 'Nomor Revisi',
          changeKind: 'removed',
          oldValue: prevRev,
          newValue: '',
        });
      }
      if (prevSummary) {
        changes.push({
          rowIndex: idx + 1,
          rowId: prevRow.id,
          column: 'Isi Perubahan',
          changeKind: 'removed',
          oldValue: prevSummary,
          newValue: '',
        });
      }
    }
  });

  return changes;
}

export type RevisionHistoryValidationResult =
  | {
      ok: true;
      rows: SpoRevisionRow[];
      changes: RevisionHistoryFieldChange[];
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Enforces column-level and row-level RBAC on Tabel Riwayat Perubahan during save/submit:
 * - Only Admin QR may set, change, or clear official Nomor Dokumen values or delete numbered rows.
 * - Kanit/Kadep/Kadiv (in scope) may edit Nomor Revisi & Isi Perubahan, add unnumbered rows, and delete unnumbered rows.
 * - Direktur and out-of-scope accounts cannot modify Tabel Riwayat Perubahan.
 */
export function validateAndSanitizeRevisionHistory(params: {
  actor: UserAccount | null | undefined;
  unit?: HospitalUnit;
  existingRows?: SpoRevisionRow[];
  incomingRows?: SpoRevisionRow[];
  availableUnits?: HospitalUnit[];
}): RevisionHistoryValidationResult {
  const {
    actor,
    unit,
    existingRows = [],
    incomingRows,
    availableUnits = HOSPITAL_UNITS,
  } = params;

  if (!incomingRows) {
    return { ok: true, rows: existingRows, changes: [] };
  }

  const normalizedIncoming: SpoRevisionRow[] = incomingRows.map((row, idx) => ({
    id: (row.id || `rev-${idx + 1}`).trim(),
    docNumber: (row.docNumber ?? '').trim(),
    revisionNumber: (row.revisionNumber ?? '').trim(),
    changeSummary: (row.changeSummary ?? '').trim(),
    ...(row.effectiveDate ? { effectiveDate: row.effectiveDate } : {}),
  }));

  if (!canEditRevisionContent(actor, unit, availableUnits)) {
    const tentativeChanges = diffRevisionHistoryChanges(
      existingRows,
      normalizedIncoming
    );
    if (tentativeChanges.length === 0) {
      return { ok: true, rows: existingRows, changes: [] };
    }
    return {
      ok: false,
      error:
        'Akun Anda tidak memiliki hak akses untuk mengubah Tabel Riwayat Perubahan.',
    };
  }

  if (canEditRevisionDocNumber(actor)) {
    const qrSanitized = normalizedIncoming.map((row) => ({
      ...row,
      docNumber: isOfficialRevisionDocNumber(row.docNumber)
        ? row.docNumber
        : '',
    }));
    const changes = diffRevisionHistoryChanges(existingRows, qrSanitized);
    return { ok: true, rows: qrSanitized, changes };
  }

  // Non-Admin QR (Kanit, Kadep, Kadiv within scope)
  const existingById = new Map<string, SpoRevisionRow>();
  existingRows.forEach((row) => {
    if (row.id) existingById.set(row.id, row);
  });
  const incomingIds = new Set(normalizedIncoming.map((row) => row.id));

  // Block deleting any row that already has an official QR-assigned docNumber
  for (const prevRow of existingRows) {
    if (isOfficialRevisionDocNumber(prevRow.docNumber)) {
      const preserved = prevRow.id
        ? incomingIds.has(prevRow.id)
        : normalizedIncoming.some(
            (r) => r.docNumber.trim() === prevRow.docNumber.trim()
          );
      if (!preserved) {
        return {
          ok: false,
          error:
            'Baris Riwayat Perubahan yang sudah bernomor resmi tidak dapat dihapus selain oleh Departemen QR.',
        };
      }
    }
  }

  // Block setting, altering, or clearing any official docNumber
  const sanitizedRows: SpoRevisionRow[] = [];
  for (let idx = 0; idx < normalizedIncoming.length; idx += 1) {
    const row = normalizedIncoming[idx];
    const matchedPrev = existingById.get(row.id);

    if (matchedPrev && isOfficialRevisionDocNumber(matchedPrev.docNumber)) {
      const prevOfficial = matchedPrev.docNumber.trim();
      const incomingOfficial = isOfficialRevisionDocNumber(row.docNumber)
        ? row.docNumber.trim()
        : '';
      if (incomingOfficial !== prevOfficial) {
        return {
          ok: false,
          error:
            'Kolom Nomor Dokumen pada Tabel Riwayat Perubahan hanya dapat diisi atau diubah oleh Departemen QR.',
        };
      }
      sanitizedRows.push({
        ...row,
        docNumber: prevOfficial,
      });
    } else {
      if (isOfficialRevisionDocNumber(row.docNumber)) {
        return {
          ok: false,
          error:
            'Kolom Nomor Dokumen pada Tabel Riwayat Perubahan hanya dapat diisi oleh Departemen QR.',
        };
      }
      sanitizedRows.push({
        ...row,
        docNumber: '',
      });
    }
  }

  const changes = diffRevisionHistoryChanges(existingRows, sanitizedRows);
  return { ok: true, rows: sanitizedRows, changes };
}

/**
 * Formats granular Tabel Riwayat Perubahan audit log details containing
 * actor name, role, column name, old → new values, and WIB timestamp.
 */
export function formatRevisionHistoryAuditDetails(
  actor: Pick<UserAccount, 'name' | 'role' | 'positionLevel'>,
  changes: RevisionHistoryFieldChange[],
  timestampIso: string
): string {
  const roleLabel = getRoleDisplayLabel(
    normalizeUserRole(actor.role, actor.positionLevel)
  );
  const wibTime = formatWibDateTime(timestampIso);
  const summaryParts = changes.map((ch) => {
    const oldLabel = ch.oldValue ? `"${ch.oldValue}"` : '(kosong)';
    const newLabel = ch.newValue ? `"${ch.newValue}"` : '(kosong)';
    if (ch.changeKind === 'added') {
      return `Baris #${ch.rowIndex} [${ch.column}]: ditambah ${newLabel}`;
    }
    if (ch.changeKind === 'removed') {
      return `Baris #${ch.rowIndex} [${ch.column}]: dihapus (sebelumnya ${oldLabel})`;
    }
    return `Baris #${ch.rowIndex} [${ch.column}]: ${oldLabel} → ${newLabel}`;
  });
  return `Riwayat Perubahan diubah oleh ${actor.name} (${roleLabel}) pada ${wibTime} — ${summaryParts.join('; ')}`;
}

/** ONLY Admin QR may manage Master Data Units & Accounts */
export function canManageMasterUnits(user: UserAccount | null | undefined): boolean {
  return Boolean(user && user.active && user.role === 'admin_qr');
}

/**
 * Synchronizes uploaded/downloaded Word & PDF file names strictly to the user-entered
 * document title while preserving the original file extension (.doc, .docx, .pdf).
 */
export function buildTitleSyncedFileName(
  title: string,
  originalFileName?: string,
  fallbackExt: '.docx' | '.doc' | '.pdf' = '.pdf'
): string {
  const cleanOriginal = (originalFileName ?? '').trim();
  const extMatch = cleanOriginal.match(/(\.[a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : fallbackExt;

  const normalizedStem = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 90);

  if (!normalizedStem) {
    return cleanOriginal || `Dokumen_MHKN${ext}`;
  }
  return `${normalizedStem}${ext}`;
}

/** ONLY Admin QR may grant/preview/apply CC (Controlled Copy) stamps */
export function canManageCopyStamps(user: UserAccount | null | undefined): boolean {
  return Boolean(user && user.active && user.role === 'admin_qr');
}

export function canApproveKadep(
  user: UserAccount | null | undefined,
  unit?: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  if (!isKadepUser(user)) return false;
  if (!unit) return true;
  return getApproverManagedUnits(user, masterUnits).some((u) =>
    areUnitsEquivalent(u, unit, masterUnits)
  );
}

export function canApproveKadiv(
  user: UserAccount | null | undefined,
  unit?: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  if (!isKadivUser(user)) return false;
  if (!unit) return true;
  return getApproverManagedUnits(user, masterUnits).some((u) =>
    areUnitsEquivalent(u, unit, masterUnits)
  );
}

export function canApproveForUnit(
  user: UserAccount | null | undefined,
  unit: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  return canApproveKadep(user, unit, masterUnits) || canApproveKadiv(user, unit, masterUnits);
}

/**
 * Returns ALL active Kadep / Kadiv accounts whose unit scope covers `unit`
 * (never returns inactive or deleted accounts).
 */
export function getEligibleUnitApprovers(
  users: UserAccount[],
  unit: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): UserAccount[] {
  return users.filter(
    (u) =>
      u.active &&
      (u.role === 'kadep' || u.role === 'kadiv') &&
      canApproveForUnit(u, unit, masterUnits)
  );
}

/**
 * Identifies unsigned documents (still before passing second signature) that reference
 * a Kadiv whose parentUnits were reduced such that the document's unit is no longer covered.
 * Signed documents or documents already past second signature are never returned or modified.
 */
export function findImpactedDocumentsForKadivScopeChange(
  documents: HospitalDocument[],
  kadivUser: Pick<UserAccount, 'id' | 'name' | 'unit' | 'role' | 'positionLevel' | 'parent_unit' | 'parentUnits' | 'managedUnits'>,
  nextParentUnits: string[],
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): HospitalDocument[] {
  const nextSubUnits = getActiveSubUnitsForParents(nextParentUnits, masterUnits);
  const targetNameLower = kadivUser.name.trim().toLowerCase();
  const unsignedStages = new Set<LifecycleStage>(['draft', 'kadep_review', 'kadiv_review']);

  return documents.filter((doc) => {
    if (!unsignedStages.has(doc.stage)) return false;
    if (doc.kadepApprovedAt || doc.kadivApprovedAt) return false;
    const assignedLower = (doc.assignedApproverUnit ?? '').trim().toLowerCase();
    const spoApproverLower = (doc.spoData?.approvedBy?.name ?? '').trim().toLowerCase();
    const kebReviewerLower = (doc.kebijakanData?.reviewedBy?.name ?? '').trim().toLowerCase();
    const referencesThisKadiv =
      (targetNameLower && assignedLower.includes(targetNameLower)) ||
      (targetNameLower && spoApproverLower === targetNameLower) ||
      (targetNameLower && kebReviewerLower === targetNameLower);
    if (!referencesThisKadiv) return false;
    const stillCovered = nextSubUnits.some((u) => areUnitsEquivalent(u, doc.unit, masterUnits));
    return !stillCovered;
  });
}

export function canEditUnit(user: UserAccount, unit: HospitalUnit): boolean {
  if (user.role === 'admin_qr') return true;
  if (isKanitUser(user)) {
    if (Array.isArray(user.managedUnits) && user.managedUnits.length > 0) {
      return user.managedUnits.some((u) => areUnitsEquivalent(u, unit));
    }
    return areUnitsEquivalent(user.unit, unit);
  }
  return false;
}

/**
 * Aturan Unduh / Cetak Dokumen:
 * - Admin QR & Direktur: dapat mengunduh dokumen seluruh unit.
 * - Kanit: hanya dapat mengunduh dokumen milik unitnya sendiri.
 * - Kadept & Kadiv: hanya dapat mengunduh dokumen pada unit dalam cakupan kelolaannya.
 * - Dokumen unit lain untuk Kanit/Kadept/Kadiv: hanya pratinjau (View-Only), tidak boleh unduh/cetak.
 */
export function canDownloadDocument(
  user: UserAccount | null | undefined,
  doc: Pick<HospitalDocument, 'unit'> | null | undefined
): boolean {
  if (!user || !user.active || !doc) return false;
  return isUnitInRoleScope(user, doc.unit);
}

/**
 * Aturan visibilitas informasi Expired / Mendekati Expired / Perlu Review:
 * Hanya unit terkait (Kanit = unit sendiri, Kadept/Kadiv = unit bawahan, Admin QR & Direktur = semua unit).
 */
export function canViewComplianceAlertForDocument(
  user: UserAccount | null | undefined,
  doc: Pick<HospitalDocument, 'unit'> | null | undefined
): boolean {
  if (!user || !user.active || !doc) return false;
  return isUnitInRoleScope(user, doc.unit);
}

/**
 * Hak melihat daftar Pengajuan Penomoran (Pedoman, Panduan, SK):
 * - Admin QR & Direktur: melihat semua pengajuan.
 * - Pemohon: melihat pengajuannya sendiri.
 * - Kadept/Kadiv: melihat pengajuan pada unit dalam cakupan kelolaannya.
 * - Kanit: melihat pengajuan miliknya atau unitnya.
 */
export function canViewNumberingRequest(
  user: UserAccount | null | undefined,
  req: Pick<NumberingRequest, 'unit' | 'requestedByUserId'>
): boolean {
  if (!user || !user.active) return false;
  if (req.requestedByUserId === user.id) return true;
  return isUnitInRoleScope(user, req.unit);
}

/**
 * Direktur is strictly read-only on documents created by other users.
 */
export function canEditDocumentContent(
  user: UserAccount | null | undefined,
  doc: HospitalDocument
): boolean {
  if (!user || !user.active) return false;
  if (user.role === 'admin_qr') return true;
  if (isDirekturUser(user)) {
    return false;
  }
  if (isKadepUser(user)) {
    return (
      (doc.stage === 'kadep_review' && canApproveKadep(user, doc.unit)) ||
      (doc.stage === 'draft' && doc.createdByUserId === user.id)
    );
  }
  if (isKadivUser(user)) {
    return (
      (doc.stage === 'kadiv_review' && canApproveKadiv(user, doc.unit)) ||
      (doc.stage === 'draft' && doc.createdByUserId === user.id)
    );
  }
  if (isKanitUser(user)) {
    return isUnitInRoleScope(user, doc.unit) && doc.stage === 'draft';
  }
  return false;
}

/**
 * Tahap 4 (Siap Cetak & TTD Manual):
 * - Admin QR memiliki akses penuh (lihat, preview, edit, cetak, unggah scan TTD manual, lanjut tahap).
 * - Kanit unit pemilik dokumen (atau pembuat dokumen non-Direktur) dapat mencetak & mengunggah scan TTD manual.
 * - Akun Direktur tetap read-only.
 */
export function canUploadSignedPackage(
  user: UserAccount | null | undefined,
  doc: HospitalDocument
): boolean {
  if (!user || !user.active) return false;
  if (doc.stage !== 'ready_to_print') return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'direktur') return false;
  if (role === 'admin_qr') return true;
  if (role === 'kanit') {
    return isUnitInRoleScope(user, doc.unit) || doc.createdByUserId === user.id;
  }
  if (role === 'kadep' || role === 'kadiv') {
    return doc.createdByUserId === user.id || canApproveForUnit(user, doc.unit);
  }
  return false;
}

/**
 * Determines the initial approval stage when a document is submitted (non-draft):
 * - Kanit    -> kadep_review
 * - Kadep    -> kadiv_review
 * - Kadiv    -> qr_review
 * - Direktur -> qr_review
 * - Admin QR -> qr_review
 */
export function getInitialSubmissionStage(
  actor: UserAccount | UserRole | LegacyUserRole | null | undefined
): LifecycleStage {
  if (!actor) return 'kadep_review';
  const role: UserRole =
    typeof actor === 'string'
      ? normalizeUserRole(actor)
      : normalizeUserRole(actor.role, actor.positionLevel);
  if (role === 'kanit') {
    return 'kadep_review';
  }
  if (role === 'kadep') {
    return 'kadiv_review';
  }
  return 'qr_review';
}

/**
 * Determines the 1-tier-down return target when a reviewer returns a document for revision:
 * - QR returns    -> kadiv_review (if doc passed through Kadiv / submitted by Kanit or Kadep)
 *                 -> draft (if submitted directly by Kadiv, Direktur, or Admin QR)
 * - Kadiv returns -> kadep_review (if submitted by Kanit so Kadep can revise OR forward to Kanit)
 *                 -> draft (if submitted directly by Kadep)
 * - Kadep returns -> draft (Kanit revises & resubmits to Kadep)
 */
export function getReturnTargetStage(
  doc: Pick<HospitalDocument, 'stage' | 'submittedByRole' | 'kadivApprovedBy' | 'kadepApprovedBy'>,
  returningRole: 'kadep' | 'kadiv' | 'qr'
): LifecycleStage {
  if (returningRole === 'kadep') {
    return 'draft';
  }
  if (returningRole === 'kadiv') {
    if (doc.submittedByRole === 'kadep') {
      return 'draft';
    }
    return 'kadep_review';
  }
  // returningRole === 'qr'
  if (
    doc.submittedByRole === 'direktur' ||
    doc.submittedByRole === 'admin_qr' ||
    doc.submittedByRole === 'kadiv'
  ) {
    return 'draft';
  }
  if (doc.kadivApprovedBy || doc.submittedByRole === 'kanit' || doc.submittedByRole === 'kadep') {
    return 'kadiv_review';
  }
  return 'draft';
}

/**
 * Enforces visibility rules across all workflow stages:
 * - Admin QR & Direktur can view ALL documents across ALL units and ALL stages.
 * - Released ('evaluation') and archived documents are visible hospital-wide.
 * - Pre-release stages: owner-unit Kanit, or Kadep/Kadiv managing that unit (or creator).
 */
export function canViewDocument(
  user: UserAccount | null | undefined,
  doc: HospitalDocument,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  if (!user) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'admin_qr' || role === 'direktur') return true;

  // Released & Archived documents are accessible hospital-wide
  if (doc.stage === 'evaluation' || doc.stage === 'archived') {
    return true;
  }

  if (doc.createdByUserId === user.id) return true;

  if (doc.stage === 'ready_to_print') {
    if (isKanitUser(user) && isUnitInRoleScope(user, doc.unit, masterUnits)) return true;
    if ((role === 'kadep' || role === 'kadiv') && canApproveForUnit(user, doc.unit, masterUnits)) return true;
    return false;
  }

  if (isKanitUser(user) && isUnitInRoleScope(user, doc.unit, masterUnits)) {
    return true;
  }

  if ((role === 'kadep' || role === 'kadiv') && canApproveForUnit(user, doc.unit, masterUnits)) {
    return doc.stage !== 'draft' || doc.createdByUserId === user.id;
  }

  return false;
}

export function canViewControlCopyAnalytics(user: UserAccount): boolean {
  return user.role === 'admin_qr';
}

export function canReviewQr(user: UserAccount): boolean {
  return user.role === 'admin_qr';
}

export function canApproveDocument(user: UserAccount): boolean {
  const role = normalizeUserRole(user.role, user.positionLevel);
  return role === 'kadep' || role === 'kadiv' || role === 'admin_qr';
}

export function hasCompleteDraftFilePair(
  doc: Pick<HospitalDocument, 'wordFileName' | 'pdfFileName'> & { category?: DocumentCategory }
): boolean {
  const policy = getDocumentWorkflowPolicy(doc.category ?? 'SPO');
  if (policy.requiresInitialPdfPair) {
    return Boolean(doc.wordFileName?.trim()) && Boolean(doc.pdfFileName?.trim());
  }
  return Boolean(doc.wordFileName?.trim()) || Boolean(doc.pdfFileName?.trim());
}

export function hasCompleteSignedReleasePackage(
  doc: Pick<
    HospitalDocument,
    'category' | 'finalWordFileName' | 'wordFileName' | 'signedPdfFileName' | 'manualSignatures'
  >
): boolean {
  const policy = getDocumentWorkflowPolicy(doc.category);
  const hasWordFinal = Boolean((doc.finalWordFileName ?? doc.wordFileName)?.trim());
  if (!policy.requiresSignedScan) {
    return hasWordFinal;
  }
  const hasSignedPdf = Boolean(doc.signedPdfFileName?.trim());
  const requiredSigned = areAllManualSignaturesVerified(doc.manualSignatures, doc.category);
  return hasWordFinal && hasSignedPdf && requiredSigned;
}

export function isDuplicateDocumentNumber(
  documents: Pick<HospitalDocument, 'id' | 'docNumber'>[],
  candidateNumber: string,
  excludeDocId?: string,
  numberingRequests?: Pick<NumberingRequest, 'id' | 'issuedDocNumber'>[],
  excludeRequestId?: string
): boolean {
  const normalized = candidateNumber.trim().toLowerCase();
  if (
    !normalized ||
    normalized.startsWith('draft/') ||
    normalized === PENDING_DOC_NUMBER_LABEL.toLowerCase()
  ) {
    return false;
  }
  const dupInDocs = documents.some(
    (doc) => doc.id !== excludeDocId && doc.docNumber.trim().toLowerCase() === normalized
  );
  if (dupInDocs) return true;
  if (numberingRequests && numberingRequests.length > 0) {
    const dupInReqs = numberingRequests.some(
      (req) =>
        req.id !== excludeRequestId &&
        Boolean(req.issuedDocNumber?.trim()) &&
        req.issuedDocNumber!.trim().toLowerCase() === normalized
    );
    if (dupInReqs) return true;
  }
  return false;
}

export function isValidNotulenPdfFileName(fileName: string): boolean {
  return fileName.trim().toLowerCase().endsWith('.pdf');
}

/**
 * Enforces strict multi-tier stage progression & role authority:
 * Kanit -> Kadep -> Kadiv -> QR -> Ready to Print -> Pending Verification -> Evaluation
 * Plus direct entry per role (Kadep -> Kadiv, Kadiv/Direktur/Admin QR -> QR)
 * Plus 1-tier return with mandatory notes.
 */
export function validateStageTransition(
  doc: HospitalDocument,
  targetStage: LifecycleStage,
  actor: UserAccount | null | undefined
): { ok: boolean; error?: string } {
  if (!actor || !actor.active) {
    return { ok: false, error: 'Akun pengguna tidak aktif atau belum terautentikasi.' };
  }

  const role = normalizeUserRole(actor.role, actor.positionLevel);
  if (role === 'direktur') {
    return { ok: false, error: DIREKTUR_READONLY_MESSAGE };
  }

  const from = doc.stage;
  if (from === targetStage) {
    return { ok: true };
  }

  const policy = getDocumentWorkflowPolicy(doc.category);

  // Draft -> Kadep Review (Kanit submission)
  if (from === 'draft' && targetStage === 'kadep_review') {
    if (!canInputForUnit(actor, doc.unit)) {
      return {
        ok: false,
        error: 'Anda tidak memiliki kewenangan mengajukan dokumen pada unit ini.',
      };
    }
    const completeness = validateDocumentForReview(doc);
    if (!completeness.ok) {
      return {
        ok: false,
        error: formatMissingFieldsSummary(completeness.missingFields),
      };
    }
    if (!hasCompleteDraftFilePair(doc)) {
      return {
        ok: false,
        error: policy.requiresInitialPdfPair
          ? 'Pasangan berkas Word (.docx) dan PDF (.pdf) wajib lengkap sebelum pengajuan SPO.'
          : 'Berkas Word (.doc/.docx) wajib diunggah sebelum pengajuan dokumen.',
      };
    }
    return { ok: true };
  }

  // Draft -> Kadiv Review (Kadep submission or Kadiv-returned resubmission)
  if (from === 'draft' && targetStage === 'kadiv_review') {
    if (!canInputForUnit(actor, doc.unit) && !canApproveKadep(actor, doc.unit)) {
      return {
        ok: false,
        error: 'Anda tidak memiliki kewenangan mengajukan dokumen ke tahap Kadiv pada unit ini.',
      };
    }
    const completeness = validateDocumentForReview(doc);
    if (!completeness.ok) {
      return {
        ok: false,
        error: formatMissingFieldsSummary(completeness.missingFields),
      };
    }
    if (!hasCompleteDraftFilePair(doc)) {
      return {
        ok: false,
        error: policy.requiresInitialPdfPair
          ? 'Pasangan berkas Word (.docx) dan PDF (.pdf) wajib lengkap sebelum pengajuan SPO.'
          : 'Berkas Word (.doc/.docx) wajib diunggah sebelum pengajuan dokumen.',
      };
    }
    return { ok: true };
  }

  // Draft -> QR Review (Kadiv, Admin QR direct submission, or QR-returned resubmission)
  if (
    from === 'draft' &&
    targetStage === 'qr_review' &&
    (doc.workflowSubStatus === 'revisi_qr' ||
      role === 'kadiv' ||
      role === 'admin_qr')
  ) {
    if (!canInputForUnit(actor, doc.unit)) {
      return {
        ok: false,
        error: 'Anda tidak memiliki kewenangan mengajukan dokumen ke Review QR pada unit ini.',
      };
    }
    const completeness = validateDocumentForReview(doc);
    if (!completeness.ok) {
      return {
        ok: false,
        error: formatMissingFieldsSummary(completeness.missingFields),
      };
    }
    if (!hasCompleteDraftFilePair(doc)) {
      return {
        ok: false,
        error: policy.requiresInitialPdfPair
          ? 'Pasangan berkas Word (.docx) dan PDF (.pdf) wajib lengkap sebelum pengajuan ke QR.'
          : 'Berkas Word (.doc/.docx) wajib tersedia sebelum pengajuan ke QR.',
      };
    }
    return { ok: true };
  }

  // Kadep Review -> Kadiv Review (approve) or Draft (return 1 level down to Kanit)
  if (from === 'kadep_review' && (targetStage === 'kadiv_review' || targetStage === 'draft')) {
    if (!canApproveKadep(actor, doc.unit) && !(role === 'admin_qr' && doc.unit === 'QR')) {
      return {
        ok: false,
        error: 'Hanya Kadep pembina unit terkait yang berwenang memproses tahap Persetujuan Kadep.',
      };
    }
    return { ok: true };
  }

  // Kadiv Review -> QR Review (approve) or Kadep Review / Draft (return 1 level down)
  if (
    from === 'kadiv_review' &&
    (targetStage === 'qr_review' || targetStage === 'kadep_review' || targetStage === 'draft')
  ) {
    if (!canApproveKadiv(actor, doc.unit) && !(role === 'admin_qr' && doc.unit === 'QR')) {
      return {
        ok: false,
        error: 'Hanya Kadiv pembina unit terkait yang berwenang memproses tahap Persetujuan Kadiv.',
      };
    }
    return { ok: true };
  }

  // QR Review -> Ready to Print / Pending Verification (approve) or Kadiv Review / Draft (return 1 level down)
  if (
    from === 'qr_review' &&
    (targetStage === 'ready_to_print' ||
      (!policy.requiresSignedScan && targetStage === 'pending_verification') ||
      targetStage === 'kadiv_review' ||
      targetStage === 'draft')
  ) {
    if (role !== 'admin_qr') {
      return { ok: false, error: 'Hanya Admin Departemen QR yang berwenang memproses Review QR.' };
    }
    if (
      targetStage === 'ready_to_print' &&
      doc.category === 'Kebijakan' &&
      doc.kebijakanData
    ) {
      const resolvedDates = resolveKebijakanApprovalDates(doc.kebijakanData);
      if (!resolvedDates.isComplete) {
        return {
          ok: false,
          error:
            'Tanggal tanda tangan pada tabel APPROVAL Kebijakan wajib diisi oleh Admin QR sebelum dokumen disetujui ke Tahap Siap Cetak.',
        };
      }
    }
    return { ok: true };
  }

  if (from === 'ready_to_print' && targetStage === 'pending_verification') {
    if (!canUploadSignedPackage(actor, doc)) {
      return {
        ok: false,
        error:
          'Hanya Kanit unit pemilik dokumen atau Admin QR yang berwenang mengunggah scan TTD manual pada Tahap Siap Cetak.',
      };
    }
    return { ok: true };
  }

  if (from === 'pending_verification' && targetStage === 'evaluation') {
    if (role !== 'admin_qr') {
      return { ok: false, error: 'Hanya Admin QR yang dapat memverifikasi dan merilis dokumen.' };
    }
    if (!hasCompleteSignedReleasePackage(doc)) {
      return {
        ok: false,
        error: policy.requiresSignedScan
          ? `Verifikasi tanda tangan manual (${policy.signatureSummary}), Scan PDF bertanda tangan, dan Word final wajib lengkap sebelum rilis.`
          : 'Berkas Word final wajib tersedia sebelum dokumen dirilis.',
      };
    }
    return { ok: true };
  }

  if (from === 'evaluation' && (targetStage === 'draft' || targetStage === 'archived')) {
    if (role !== 'admin_qr' && !(isKanitUser(actor) && actor.unit === doc.unit)) {
      return {
        ok: false,
        error: 'Hanya Admin QR atau Kanit pemilik yang dapat melakukan evaluasi berkala/obsolete.',
      };
    }
    return { ok: true };
  }

  return {
    ok: false,
    error: `Transisi tahap dari "${from}" ke "${targetStage}" tidak diizinkan (tahap proses persetujuan tidak boleh dilewati).`,
  };
}

/**
 * Computes the 5 official final-stage release milestones with Date, PIC, and Status
 * adapted cleanly to the document's workflow policy.
 */
export function getReleaseMilestones(
  doc: HospitalDocument,
  linkedUmand?: UmandRecord
): ReleaseMilestoneItem[] {
  const policy = getDocumentWorkflowPolicy(doc.category);
  const reqCount = policy.requiredSigners.length;
  const requiredSigned = areAllManualSignaturesVerified(doc.manualSignatures, doc.category);
  const hasWordFinal = Boolean(doc.finalWordFileName || doc.wordFileName);
  const hasSignedPackage = policy.requiresSignedScan
    ? Boolean(doc.signedPdfFileName) && hasWordFinal
    : hasWordFinal;
  const signaturesDone = hasSignedPackage && requiredSigned;

  const qrVerifiedDone =
    signaturesDone &&
    (Boolean(doc.qrVerifiedAt) ||
      (reqCount > 0 && Boolean(doc.manualSignatures.direktur.verifiedAt)) ||
      (reqCount === 0 && Boolean(doc.qrReviewedAt)) ||
      doc.stage === 'evaluation');

  const ccDone =
    Boolean(doc.ccCompleted) ||
    (doc.stage === 'evaluation' && Boolean(doc.distributed));

  const copyLabel = 'CC';

  const activeLinkedUmand = linkedUmand && !linkedUmand.cancelledAt ? linkedUmand : undefined;
  const umanDone =
    Boolean(activeLinkedUmand) ||
    doc.socializationStatus === 'sosialisasi_selesai' ||
    Boolean(doc.socialized && doc.linkedUmandId) ||
    (doc.stage === 'evaluation' && Boolean(doc.socialized));

  const releasedDone = doc.stage === 'evaluation' && doc.workflowSubStatus === 'rilis';

  const signatureStatusLabel =
    reqCount === 0
      ? 'Tanpa TTD Manual (Sesuai Kebijakan)'
      : signaturesDone
      ? reqCount === 1
        ? 'Selesai (1/1 TTD Direktur)'
        : reqCount === 2
        ? 'Selesai (2/2 TTD Ketua Program & Direktur)'
        : 'Selesai (3/3 TTD Manual)'
      : hasSignedPackage
      ? reqCount === 1
        ? 'Menunggu Verifikasi TTD Direktur'
        : reqCount === 2
        ? 'Menunggu Verifikasi 2 TTD (Ketua Program/PIC & Direktur)'
        : 'Menunggu Verifikasi 3 TTD'
      : 'Belum Unggah Scan TTD';

  const items: ReleaseMilestoneItem[] = [
    {
      key: 'signatures',
      label: reqCount === 0 ? 'Persyaratan Tanda Tangan' : 'Tanda Tangan Lengkap',
      completed: signaturesDone,
      statusLabel: signatureStatusLabel,
      date:
        reqCount === 0
          ? doc.qrReviewedAt || doc.createdAt
          : doc.manualSignatures.direktur.verifiedAt || doc.signedPackageUploadedAt || '-',
      pic:
        reqCount === 0
          ? doc.qrReviewedBy || doc.createdBy
          : doc.signedPackageUploadedBy || doc.manualSignatures.kanit.signerName || doc.createdBy,
    },
    {
      key: 'qr_verified',
      label: 'Verifikasi QR Selesai',
      completed: qrVerifiedDone,
      statusLabel: qrVerifiedDone ? 'Terverifikasi QR' : 'Menunggu Verifikasi QR',
      date:
        doc.qrVerifiedAt ||
        doc.manualSignatures.direktur.verifiedAt ||
        doc.qrReviewedAt ||
        '-',
      pic:
        doc.qrVerifiedBy ||
        doc.manualSignatures.direktur.verifiedBy ||
        doc.qrReviewedBy ||
        doc.assignedReviewer,
    },
  ];

  // Tahap CC (Controlled Copy) HANYA berlaku untuk SPO dan Kebijakan
  if (policy.requiresControlCopy) {
    items.push({
      key: 'cc_done',
      label: 'Pemberian Copy (CC)',
      completed: ccDone,
      statusLabel: ccDone ? `${copyLabel} Terpasang` : 'Belum Proses CC',
      date: doc.ccAppliedAt || doc.distributedAt || '-',
      pic: doc.ccAppliedBy || (ccDone ? doc.assignedReviewer : '-'),
    });
  }

  // Tahap Sosialisasi (UMAN)
  if (policy.requiresSocialization || doc.socializationStatus) {
    items.push({
      key: 'uman_recorded',
      label: 'Sosialisasi (UMAN)',
      completed: umanDone,
      statusLabel: umanDone
        ? activeLinkedUmand?.inputMode === 'upload'
          ? 'Sosialisasi Selesai (Upload UMAN)'
          : 'Sosialisasi Selesai · Portal UMAN'
        : doc.socializationStatus === 'menunggu_sosialisasi'
        ? 'Menunggu Sosialisasi Kanit'
        : 'Belum Sosialisasi (UMAN)',
      date: doc.socializationRecord?.socializationDate || activeLinkedUmand?.eventDate || doc.socializedAt || '-',
      pic: doc.socializationRecord?.submittedBy || activeLinkedUmand?.submittedBy || doc.socializedBy || '-',
    });
  }

  items.push({
    key: 'released',
    label: 'Dokumen Rilis',
    completed: releasedDone,
    statusLabel: releasedDone ? 'Rilis & Berlaku Aktif' : 'Belum Dirilis',
    date: doc.releasedAt || (releasedDone ? doc.distributedAt || doc.effectiveDate : '-'),
    pic: doc.releasedBy || (releasedDone ? doc.assignedReviewer : '-'),
  });

  return items;
}

/**
 * Hard release gate adapted strictly per document category:
 * - SPO: Required TTD + CC + Sosialisasi UMAN -> Rilis
 * - Kebijakan: Required TTD + CC -> Rilis
 * - Pedoman, Panduan, Program Kerja, Laporan Evaluasi, SK: Required TTD -> Rilis
 */
export function canFinalizeDocumentRelease(
  doc: HospitalDocument,
  linkedUmand?: UmandRecord
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  const policy = getDocumentWorkflowPolicy(doc.category);
  const hasWordFinal = Boolean((doc.finalWordFileName || doc.wordFileName)?.trim());

  if (!hasWordFinal) {
    missing.push('Berkas Word final (.doc/.docx) belum tersedia.');
  }
  if (policy.requiresSignedScan) {
    if (!doc.signedPdfFileName?.trim()) {
      missing.push('Scan PDF bertanda tangan manual belum diunggah.');
    }
    if (!areAllManualSignaturesVerified(doc.manualSignatures, doc.category)) {
      missing.push(
        policy.requiredSigners.length === 1
          ? 'Tanda tangan manual DIREKTUR RS belum diverifikasi.'
          : policy.requiredSigners.length === 2
          ? 'Kedua tanda tangan manual (Ketua Program / PIC & DIREKTUR RS) belum seluruhnya terverifikasi.'
          : 'Ketiga tanda tangan manual (KANIT, KADEPT/KADIV, DIREKTUR) belum seluruhnya terverifikasi.'
      );
    }
  }
  if (policy.requiresControlCopy) {
    if (!doc.ccCompleted || !doc.postCcPdfFileName || !doc.postCcWordFileName) {
      missing.push('Proses pemberian stempel CC resmi oleh Admin QR belum disimpan final.');
    }
  }
  if (policy.requiresSocialization) {
    const activeUmand = linkedUmand && !linkedUmand.cancelledAt ? linkedUmand : undefined;
    if (!activeUmand && !doc.linkedUmandId && doc.socializationStatus !== 'sosialisasi_selesai') {
      missing.push('Input UMAN / Sosialisasi Dokumen belum tercatat dan terhubung ke Portal UMAN.');
    }
  }

  return { ok: missing.length === 0, missing };
}

export function applyEvaluationDecision(
  doc: HospitalDocument,
  decision: 'revision' | 'obsolete',
  actor: UserAccount,
  reason: string,
  nowIso: string = new Date().toISOString()
): HospitalDocument {
  if (decision === 'obsolete') {
    return {
      ...doc,
      stage: 'archived',
      workflowSubStatus: 'obsolete',
      obsoleteReason:
        reason.trim() || 'Digantikan atau tidak lagi sesuai standar operasional rumah sakit.',
      history: [
        ...doc.history,
        {
          stage: 'archived',
          actorName: actor.name,
          actorRole: actor.title,
          timestamp: nowIso,
          note: `Dokumen ditetapkan Obsolete / Arsip Usang. Alasan: ${reason.trim() || 'Evaluasi berkala.'}`,
        },
      ],
    };
  }

  const nextVersion = incrementVersion(doc.version);
  const newEffective = toWibDateKeyFromValue(nowIso) || getWibDateKey(new Date());
  const [effY, effM, effD] = newEffective.split('-').map(Number);
  const expiryDateObj = new Date(Date.UTC(effY + 3, (effM || 1) - 1, effD || 1));
  const newExpiry = actor.role === 'admin_qr' ? expiryDateObj.toISOString().slice(0, 10) : '';

  return {
    ...doc,
    version: nextVersion,
    stage: 'draft',
    workflowSubStatus: 'draft_unit',
    effectiveDate: newEffective,
    expiryDate: newExpiry,
    lastReviewedAt: newEffective,
    approverWorkflowApproved: false,
    approverWorkflowBy: undefined,
    approverWorkflowAt: undefined,
    signedPdfFileName: undefined,
    signedPdfBase64: undefined,
    finalWordFileName: undefined,
    finalWordBase64: undefined,
    manualSignatures: createDefaultManualSignatures(
      doc.unit,
      doc.manualSignatures?.kanit.signerName,
      doc.manualSignatures?.kadeptKadiv.signerName,
      doc.manualSignatures?.direktur.signerName,
      'belum_diproses'
    ),
    distributed: false,
    socialized: false,
    history: [
      ...doc.history,
      {
        stage: 'draft',
        actorName: actor.name,
        actorRole: actor.title,
        timestamp: nowIso,
        note: `Evaluasi Berkala: Revisi / Renewal naik ke ${nextVersion} (Draft Unit untuk diajukan ulang). Catatan: ${reason.trim() || 'Pembaruan berkala sesuai regulasi.'}`,
      },
    ],
  };
}

export interface DocumentSearchFilters {
  query?: string;
  category?: DocumentCategory | 'ALL';
  unit?: HospitalUnit | 'ALL';
  includeArchived?: boolean;
}

export interface DocumentSearchHit {
  doc: HospitalDocument;
  score: number;
  matchedFields: string[];
  reason: string;
}

/**
 * Pencarian dokumen resmi SiKENDI berdasarkan judul, nomor dokumen, jenis dokumen, dan unit.
 * Murni untuk Kendali Dokumen (bukan pencarian insiden).
 */
export function searchControlledDocuments(
  documents: HospitalDocument[],
  filters: DocumentSearchFilters
): DocumentSearchHit[] {
  const q = (filters.query ?? '').trim().toLowerCase();
  const tokens = q.split(/[\s,.;:/()-]+/).filter((t) => t.length >= 2);
  const categoryFilter = filters.category && filters.category !== 'ALL' ? filters.category : null;
  const unitFilter = filters.unit && filters.unit !== 'ALL' ? filters.unit : null;

  const scoped = documents.filter((doc) => {
    if (!filters.includeArchived && doc.stage === 'archived') return false;
    if (categoryFilter && doc.category !== categoryFilter) return false;
    if (unitFilter && doc.unit !== unitFilter) return false;
    return true;
  });

  if (!q) {
    return scoped.map((doc) => ({
      doc,
      score: 100,
      matchedFields: [],
      reason: `${getRegulationFolderLabel(doc.category)} · Unit ${doc.unit}`,
    }));
  }

  return scoped
    .map((doc) => {
      const catLabel = getRegulationFolderLabel(doc.category);
      const spoText = doc.spoData
        ? `${doc.spoData.definition} ${doc.spoData.purpose} ${doc.spoData.policy} ${doc.spoData.procedure} ${doc.spoData.relatedUnits}`
        : '';
      const kebText = doc.kebijakanData
        ? `${doc.kebijakanData.policyStatement} ${doc.kebijakanData.purpose} ${doc.kebijakanData.scope} ${doc.kebijakanData.definition} ${doc.kebijakanData.responsibilities ?? doc.kebijakanData.responsibility ?? ''} ${doc.kebijakanData.procedure}`
        : '';
      let score = 0;
      const matchedFields = new Set<string>();

      if (doc.docNumber.toLowerCase().includes(q)) {
        score += 70;
        matchedFields.add('Nomor Dokumen');
      }
      if (doc.title.toLowerCase().includes(q)) {
        score += 65;
        matchedFields.add('Nama Dokumen');
      }
      if (doc.unit.toLowerCase().includes(q)) {
        score += 45;
        matchedFields.add('Unit');
      }
      if (doc.category.toLowerCase().includes(q) || catLabel.toLowerCase().includes(q)) {
        score += 40;
        matchedFields.add('Jenis Dokumen');
      }
      if (doc.description.toLowerCase().includes(q)) {
        score += 25;
        matchedFields.add('Deskripsi');
      }

      for (const token of tokens) {
        if (doc.docNumber.toLowerCase().includes(token)) {
          score += 24;
          matchedFields.add('Nomor Dokumen');
        }
        if (doc.title.toLowerCase().includes(token)) {
          score += 20;
          matchedFields.add('Nama Dokumen');
        }
        if (doc.unit.toLowerCase().includes(token)) {
          score += 18;
          matchedFields.add('Unit');
        }
        if (doc.category.toLowerCase().includes(token) || catLabel.toLowerCase().includes(token)) {
          score += 15;
          matchedFields.add('Jenis Dokumen');
        }
        if (doc.tags.some((t) => t.toLowerCase().includes(token))) {
          score += 14;
          matchedFields.add('Kata Kunci');
        }
        if (doc.description.toLowerCase().includes(token)) {
          score += 10;
          matchedFields.add('Deskripsi');
        }
        if (spoText.toLowerCase().includes(token) || kebText.toLowerCase().includes(token)) {
          score += 8;
          matchedFields.add('Isi Dokumen');
        }
      }

      const fields = Array.from(matchedFields);
      return {
        doc,
        score: Math.min(99, score),
        matchedFields: fields,
        reason:
          fields.length > 0
            ? `Cocok pada ${fields.join(', ')} (${catLabel} · Unit ${doc.unit}).`
            : `${catLabel} · Unit ${doc.unit}`,
      };
    })
    .filter((hit) => hit.score >= 8)
    .sort((a, b) => b.score - a.score);
}

/**
 * Backward-compatible document search helper (pure Document Control).
 */
export function semanticIncidentSearch(
  query: string,
  documents: HospitalDocument[]
): SmartSearchResponse {
  const hits = searchControlledDocuments(documents, { query, includeArchived: false }).slice(0, 12);
  return {
    mode: 'fallback',
    incidentSummary:
      hits.length > 0
        ? `Ditemukan ${hits.length} dokumen terkendali yang sesuai dengan kata kunci "${query}".`
        : `Tidak ditemukan dokumen terkendali untuk kata kunci "${query}". Coba cari berdasarkan judul dokumen, nomor dokumen, kategori, atau nama unit.`,
    quickActions:
      hits.length > 0
        ? [
            `Dokumen paling relevan: ${hits[0].doc.title} (${hits[0].doc.docNumber}).`,
            'Klik dokumen di bawah untuk melihat detail, status berlaku, dan mengunduh salinan resmi.',
          ]
        : [
            'Gunakan kata kunci judul, nomor dokumen, jenis regulasi (SPO, Kebijakan, Pedoman, Panduan, SK Tim), atau nama unit.',
          ],
    matches: hits.map((h) => ({
      documentId: h.doc.id,
      relevanceScore: h.score,
      reason: h.reason,
    })),
  };
}

export function generateTemplateDocumentHtml(
  category: DocumentCategory,
  docNumber: string,
  title: string,
  unit: HospitalUnit
): string {
  const safeTitle = title.trim() || `[JUDUL ${category.toUpperCase()} UNIT ${unit}]`;
  const today = new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });

  const sectionsByCategory: Record<DocumentCategory, string[]> = {
    SPO: ['1. Definisi', '2. Tujuan', '3. Kebijakan', '4. Prosedur', '5. Unit Terkait', '6. Referensi', '7. Dokumen Terkait'],
    Kebijakan: ['1. Latar Belakang', '2. Dasar Hukum & Regulasi', '3. Pernyataan Kebijakan', '4. Ruang Lingkup', '5. Pengawasan & Evaluasi'],
    Pedoman: ['1. Pendahuluan', '2. Standar Ketenagaan & Fasilitas', '3. Tata Laksana Pelayanan', '4. Keselamatan Pasien & Pengendalian Mutu', '5. Penutup'],
    Panduan: ['1. Definisi', '2. Ruang Lingkup', '3. Tata Laksana & Alur Praktis', '4. Dokumentasi & Pelaporan'],
    SK: ['Menimbang', 'Mengingat', 'MEMUTUSKAN / Menetapkan', 'Lampiran & Tanggal Berlaku'],
    'Program Kerja': ['1. Pendahuluan & Latar Belakang', '2. Tujuan Umum & Khusus', '3. Kegiatan Pokok & Rincian Kegiatan', '4. Jadwal & Sasaran', '5. Evaluasi & Pelaporan'],
    'Laporan Evaluasi': ['1. Ringkasan Eksekutif', '2. Capaian Indikator & Realisasi', '3. Analisis Kendala', '4. Rencana Tindak Lanjut (RTL)'],
  };

  const sectionHtml = sectionsByCategory[category]
    .map(
      (sec) =>
        `<h3>${sec}</h3><p style="color:#475569;text-align:justify;">[Lengkapi uraian ${sec} sesuai standar Departemen Quality &amp; Risk Mayapada Hospital Kuningan (MHKN)...]</p>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="id">
<head><meta charset="utf-8"><title>Template ${category} - ${docNumber}</title></head>
<body style="font-family: 'Times New Roman', serif; font-size: 12pt; color: #0f172a; line-height: 1.15;">
  <table border="1" cellspacing="0" cellpadding="8" width="100%" style="border-collapse: collapse; border-color: #334155;">
    <tr>
      <td width="28%" align="center"><strong style="color:#0065A4;">MAYAPADA HOSPITAL KUNINGAN</strong><br/><span style="color:#00A63E;font-size:10pt;">Experience Better Care</span><br/>Departemen Quality &amp; Risk</td>
      <td width="44%" align="center"><strong>${category.toUpperCase()}</strong><br/>${safeTitle}</td>
      <td width="28%"><strong>No. Dokumen:</strong><br/>${docNumber}<br/><strong>Unit:</strong> ${unit}<br/><strong>Tgl:</strong> ${today}</td>
    </tr>
  </table>
  <br/>
  ${sectionHtml}
  <br/>
  <table border="1" cellspacing="0" cellpadding="10" width="100%" style="border-collapse: collapse; border-color: #334155;">
    <tr>
      <td width="33%" align="center">Disiapkan Oleh,<br/><br/><br/>(Kepala Unit / KANIT ${unit})</td>
      <td width="33%" align="center">Disetujui Oleh,<br/><br/><br/>(KADEPT / KADIV)</td>
      <td width="34%" align="center">Ditetapkan Oleh,<br/><br/><br/>(Direktur Mayapada Hospital Kuningan)</td>
    </tr>
  </table>
</body>
</html>`;
}

export interface MonthlyUsagePoint {
  monthKey: string;
  monthLabel: string;
  views: number;
  downloads: number;
  updates: number;
  total: number;
}

export interface DepartmentActivityPoint {
  unit: HospitalUnit;
  shortUnit: string;
  views: number;
  downloads: number;
  approvals: number;
  edits: number;
  totalActivity: number;
  activeDocs: number;
}

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const SHORT_UNIT_MAP: Record<HospitalUnit, string> = {
  IGD: 'IGD',
  ICU: 'ICU',
  Farmasi: 'Farmasi',
  Keperawatan: 'Keperawatan',
  'FMS/GA': 'FMS/GA',
  'Rekam Medis': 'Rek. Medis',
  Laboratorium: 'Lab',
  QR: 'QR',
};

export function buildMonthlyUsageTrends(
  documents: HospitalDocument[],
  auditLogs: DocumentAuditEntry[],
  unitFilter: HospitalUnit | 'ALL' = 'ALL',
  referenceDate: Date = new Date()
): MonthlyUsagePoint[] {
  const filteredDocs =
    unitFilter === 'ALL' ? documents : documents.filter((d) => d.unit === unitFilter);
  const filteredLogs =
    unitFilter === 'ALL' ? auditLogs : auditLogs.filter((l) => l.docUnit === unitFilter);

  const unitScale =
    unitFilter === 'ALL' ? 1 : Math.max(0.14, filteredDocs.length / Math.max(1, documents.length));
  const points: MonthlyUsagePoint[] = [];

  const refWib = getWibParts(referenceDate);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(refWib.year, refWib.month - 1 - i, 1));
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const monthKey = `${yyyy}-${mm}`;
    const monthLabel = `${MONTH_SHORT_ID[d.getUTCMonth()]} ${String(yyyy).slice(-2)}`;

    const wave = Math.sin((11 - i) * 0.55) * 14 + (11 - i) * 2.4;
    const baseViews = Math.round((72 + wave) * unitScale);
    const baseDownloads = Math.round((24 + wave * 0.45) * unitScale);
    const baseUpdates = Math.max(1, Math.round((8 + (i % 3) * 2) * unitScale));

    let liveViews = 0;
    let liveDownloads = 0;
    let liveUpdates = 0;

    for (const log of filteredLogs) {
      const logWibDate = toWibDateKeyFromValue(log.timestamp);
      if (!logWibDate.startsWith(monthKey)) continue;
      if (log.action === 'view' || log.action === 'preview') liveViews++;
      else if (log.action === 'download') liveDownloads++;
      else liveUpdates++;
    }

    const views = baseViews + liveViews;
    const downloads = baseDownloads + liveDownloads;
    const updates = baseUpdates + liveUpdates;

    points.push({
      monthKey,
      monthLabel,
      views,
      downloads,
      updates,
      total: views + downloads + updates,
    });
  }

  return points;
}

export function buildDepartmentActivity12m(
  documents: HospitalDocument[],
  auditLogs: DocumentAuditEntry[]
): DepartmentActivityPoint[] {
  return HOSPITAL_UNITS.map((unit) => {
    const unitDocs = documents.filter((d) => d.unit === unit);
    const activeDocs = unitDocs.filter((d) => d.stage !== 'archived').length;
    const visitorSum = unitDocs.reduce((acc, d) => acc + d.visitorsCount, 0);
    const docDownloadSum = unitDocs.reduce(
      (acc, d) => acc + d.accessLogs.filter((l) => l.action === 'download').length,
      0
    );

    const unitLogs = auditLogs.filter((l) => l.docUnit === unit);
    const logViews = unitLogs.filter((l) => l.action === 'view' || l.action === 'preview').length;
    const logDownloads = unitLogs.filter((l) => l.action === 'download').length;
    const logApprovals = unitLogs.filter(
      (l) => l.action === 'approval' || l.action === 'review' || l.action === 'release'
    ).length;
    const logEdits = unitLogs.filter(
      (l) => l.action === 'create' || l.action === 'edit' || l.action === 'status_change'
    ).length;

    const views = visitorSum + logViews;
    const downloads = Math.max(docDownloadSum, Math.round(visitorSum * 0.28)) + logDownloads;
    const approvals =
      unitDocs.filter((d) => areAllManualSignaturesVerified(d.manualSignatures, d.category)).length * 2 +
      logApprovals;
    const edits = unitDocs.length * 2 + logEdits;

    return {
      unit,
      shortUnit: SHORT_UNIT_MAP[unit],
      views,
      downloads,
      approvals,
      edits,
      totalActivity: views + downloads + approvals + edits,
      activeDocs,
    };
  });
}

export function filterAuditLogs(
  logs: DocumentAuditEntry[],
  filters: {
    action?: AuditActionType | 'ALL';
    unit?: HospitalUnit | 'ALL';
    query?: string;
    dateFrom?: string;
    dateTo?: string;
  }
): DocumentAuditEntry[] {
  const q = (filters.query ?? '').trim().toLowerCase();
  const dateFrom = (filters.dateFrom ?? '').trim();
  const dateTo = (filters.dateTo ?? '').trim();
  return logs.filter((entry) => {
    if (filters.action && filters.action !== 'ALL' && entry.action !== filters.action) {
      return false;
    }
    if (filters.unit && filters.unit !== 'ALL' && entry.docUnit !== filters.unit) {
      return false;
    }
    if (dateFrom || dateTo) {
      const entryDate = toWibDateKeyFromValue(entry.timestamp);
      if (dateFrom && entryDate < dateFrom) return false;
      if (dateTo && entryDate > dateTo) return false;
    }
    if (q) {
      const hay =
        `${entry.docNumber} ${entry.docTitle} ${entry.docUnit} ${entry.actorName} ${entry.actorRole} ${entry.details} ${entry.actionLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function addDaysIso(baseIso: string, days: number): string {
  const cleanDate = toWibDateKeyFromValue(baseIso) || getWibDateKey(new Date());
  const [year, month, day] = cleanDate.split('-').map(Number);
  if (!year || !month || !day) {
    const fallback = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return getWibDateKey(fallback);
  }
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

export function isWorkflowEventRelevantToRole(
  evt: WorkflowEventNotification,
  user: UserAccount
): boolean {
  if (!user.active) return false;
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (evt.recipientUserIds && evt.recipientUserIds.length > 0) {
    if (evt.recipientUserIds.includes(user.id)) return true;
  }
  if (evt.recipientRoles && evt.recipientRoles.length > 0) {
    if (!evt.recipientRoles.includes(role)) return false;
    return isUnitInRoleScope(user, evt.unit);
  }
  if (!isUnitInRoleScope(user, evt.unit)) return false;
  if (role === 'admin_qr') {
    return (
      evt.eventType === 'entered_qr_review' ||
      evt.eventType === 'qr_reviewed' ||
      evt.eventType === 'signed_uploaded' ||
      evt.eventType === 'cc_completed' ||
      evt.eventType === 'uman_recorded' ||
      evt.eventType === 'document_released' ||
      evt.eventType === 'doc_number_issued' ||
      evt.eventType === 'numbering_requested' ||
      evt.eventType === 'numbering_issued' ||
      evt.eventType === 'numbering_rejected' ||
      evt.eventType === 'review_submitted' ||
      evt.eventType === 'review_forwarded_to_kadep_kadiv' ||
      evt.eventType === 'review_forwarded_to_qr' ||
      evt.eventType === 'review_approved_by_qr' ||
      evt.eventType === 'review_followup_by_qr' ||
      evt.eventType === 'socialization_requested' ||
      evt.eventType === 'socialization_completed' ||
      evt.eventType === 'spo_bank_low' ||
      evt.eventType === 'spo_bank_full' ||
      evt.eventType === 'kadiv_scope_warning'
    );
  }
  if (role === 'direktur') {
    return true;
  }
  if (role === 'kadep') {
    return (
      evt.eventType === 'submitted_to_approver' ||
      evt.eventType === 'submitted_to_kadep' ||
      evt.eventType === 'approver_decided' ||
      evt.eventType === 'kadep_decided' ||
      evt.eventType === 'kadiv_decided' ||
      evt.eventType === 'qr_reviewed' ||
      evt.eventType === 'ready_to_print' ||
      evt.eventType === 'document_released' ||
      evt.eventType === 'doc_number_issued' ||
      evt.eventType === 'numbering_issued' ||
      evt.eventType === 'numbering_rejected' ||
      evt.eventType === 'review_submitted' ||
      evt.eventType === 'review_forwarded_to_kadep_kadiv' ||
      evt.eventType === 'review_forwarded_to_qr' ||
      evt.eventType === 'review_approved_by_qr' ||
      evt.eventType === 'review_followup_by_qr' ||
      evt.eventType === 'socialization_requested' ||
      evt.eventType === 'socialization_completed'
    );
  }
  if (role === 'kadiv') {
    return (
      evt.eventType === 'submitted_to_approver' ||
      evt.eventType === 'submitted_to_kadiv' ||
      evt.eventType === 'approver_decided' ||
      evt.eventType === 'kadiv_decided' ||
      evt.eventType === 'qr_reviewed' ||
      evt.eventType === 'ready_to_print' ||
      evt.eventType === 'document_released' ||
      evt.eventType === 'doc_number_issued' ||
      evt.eventType === 'numbering_issued' ||
      evt.eventType === 'numbering_rejected' ||
      evt.eventType === 'review_submitted' ||
      evt.eventType === 'review_forwarded_to_kadep_kadiv' ||
      evt.eventType === 'review_forwarded_to_qr' ||
      evt.eventType === 'review_approved_by_qr' ||
      evt.eventType === 'review_followup_by_qr' ||
      evt.eventType === 'socialization_requested' ||
      evt.eventType === 'socialization_completed'
    );
  }
  return (
    evt.eventType === 'approver_decided' ||
    evt.eventType === 'kadep_decided' ||
    evt.eventType === 'kadiv_decided' ||
    evt.eventType === 'qr_reviewed' ||
    evt.eventType === 'ready_to_print' ||
    evt.eventType === 'document_released' ||
    evt.eventType === 'doc_number_issued' ||
    evt.eventType === 'numbering_issued' ||
    evt.eventType === 'numbering_rejected' ||
    evt.eventType === 'review_approved_by_qr' ||
    evt.eventType === 'review_followup_by_qr' ||
    evt.eventType === 'socialization_requested' ||
    evt.eventType === 'socialization_completed'
  );
}

/**
 * Generates actionable notifications for all regulation workflow stages + expiry/annual review + socialization.
 * When `user` is provided, strictly scopes every notification to the user's role & unit authority.
 */
export function buildPortalNotifications(
  documents: HospitalDocument[],
  referenceDate: Date = new Date(),
  workflowEvents: WorkflowEventNotification[] = [],
  user?: UserAccount | null,
  nearExpiryDays?: number
): PortalNotification[] {
  if (user && !user.active) return [];

  const alerts: PortalNotification[] = [];
  const visibleDocIds = new Set(documents.map((d) => d.id));
  const userRole = user ? normalizeUserRole(user.role, user.positionLevel) : null;

  for (const evt of workflowEvents) {
    const isNumberingEvent =
      evt.eventType === 'numbering_requested' ||
      evt.eventType === 'numbering_issued' ||
      evt.eventType === 'numbering_rejected';
    if (!isNumberingEvent && !visibleDocIds.has(evt.docId)) continue;
    if (user && !isWorkflowEventRelevantToRole(evt, user)) continue;
    alerts.push({
      id: evt.id,
      docId: evt.docId,
      docNumber: evt.docNumber,
      docTitle: evt.docTitle,
      unit: evt.unit,
      category: 'workflow',
      severity: evt.severity,
      badgeLabel: evt.badgeLabel,
      title: evt.title,
      description: `${evt.description} (Oleh: ${evt.actorName})`,
      deadlineDate: evt.createdAt,
      daysRemaining: 0,
      targetAction: evt.targetAction,
      eventType: evt.eventType,
      createdAt: evt.createdAt,
      isEventLog: true,
      numberingRequestId: evt.numberingRequestId,
    });
  }

  for (const doc of documents) {
    if (doc.stage === 'archived') continue;
    if (user && !isUnitInRoleScope(user, doc.unit)) continue;

    // Stage 1 returned for revision
    if (
      doc.stage === 'draft' &&
      (doc.workflowSubStatus === 'perlu_revisi' ||
        doc.workflowSubStatus === 'revisi_kadep' ||
        doc.workflowSubStatus === 'revisi_kadiv' ||
        doc.workflowSubStatus === 'revisi_qr')
    ) {
      const lastTs = doc.reviewFeedback?.date ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 5);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      const badgeLabel =
        doc.workflowSubStatus === 'revisi_qr'
          ? 'Perlu Revisi (QR)'
          : doc.workflowSubStatus === 'revisi_kadiv'
          ? 'Perlu Revisi (Kadiv)'
          : 'Perlu Revisi (Kadep)';
      alerts.push({
        id: `notif-revision-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: 'warning',
        badgeLabel,
        title:
          userRole === 'kanit'
            ? `Perlu revisi: ${doc.title}`
            : `Perbaikan Diperlukan: ${doc.title}`,
        description:
          doc.reviewFeedback?.note ||
          `Dikembalikan ke Unit ${doc.unit} untuk perbaikan sebelum diajukan kembali.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 2A: Waiting Kadep
    if (doc.stage === 'kadep_review') {
      if (userRole && userRole !== 'kadep' && userRole !== 'direktur') continue;
      const lastTs = doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 5);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      const isReturnedFromKadiv = doc.workflowSubStatus === 'revisi_kadiv';
      alerts.push({
        id: `notif-kadep-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: daysRemaining <= 1 || isReturnedFromKadiv ? 'critical' : 'warning',
        badgeLabel: isReturnedFromKadiv
          ? 'Dikembalikan Kadiv ke Kadep'
          : daysRemaining < 0
          ? `Terlambat Approval Kadep (${Math.abs(daysRemaining)} hari)`
          : userRole === 'kadep'
          ? `Perlu persetujuan Kadep · H-${Math.max(0, daysRemaining)}`
          : `Menunggu Kadep · H-${Math.max(0, daysRemaining)}`,
        title: isReturnedFromKadiv
          ? `Dikembalikan Kadiv untuk Tindak Lanjut: ${doc.title}`
          : userRole === 'kadep'
          ? `Perlu persetujuan Anda (Kadep): ${doc.title}`
          : `Menunggu Persetujuan Kadep: ${doc.title}`,
        description:
          (isReturnedFromKadiv && doc.reviewFeedback?.note) ||
          `Dokumen ${doc.category} Unit ${doc.unit} menunggu persetujuan Kadep.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 2B: Waiting Kadiv
    if (doc.stage === 'kadiv_review') {
      if (userRole && userRole !== 'kadiv' && userRole !== 'direktur') continue;
      const lastTs = doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 5);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      const isReturnedFromQr = doc.workflowSubStatus === 'revisi_qr';
      alerts.push({
        id: `notif-kadiv-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: daysRemaining <= 1 || isReturnedFromQr ? 'critical' : 'warning',
        badgeLabel: isReturnedFromQr
          ? 'Dikembalikan QR ke Kadiv'
          : daysRemaining < 0
          ? `Terlambat Approval Kadiv (${Math.abs(daysRemaining)} hari)`
          : userRole === 'kadiv'
          ? `Perlu persetujuan Kadiv · H-${Math.max(0, daysRemaining)}`
          : `Menunggu Kadiv · H-${Math.max(0, daysRemaining)}`,
        title: isReturnedFromQr
          ? `Dikembalikan QR untuk Tindak Lanjut: ${doc.title}`
          : userRole === 'kadiv'
          ? `Perlu persetujuan Anda (Kadiv): ${doc.title}`
          : `Menunggu Persetujuan Kadiv: ${doc.title}`,
        description:
          (isReturnedFromQr && doc.reviewFeedback?.note) ||
          `Dokumen ${doc.category} Unit ${doc.unit} menunggu persetujuan Kadiv.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 3: QR Review — only relevant to Admin QR (or unscoped caller)
    if (doc.stage === 'qr_review') {
      if (user && user.role !== 'admin_qr') continue;
      const lastTs = doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 5);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      alerts.push({
        id: `notif-qr-review-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: daysRemaining <= 1 ? 'critical' : 'warning',
        badgeLabel:
          daysRemaining < 0
            ? `SLA Review QR Terlewati (${Math.abs(daysRemaining)} hari)`
            : `Review QR · H-${Math.max(0, daysRemaining)}`,
        title: `Perlu review QR: ${doc.title}`,
        description: `Dokumen ${doc.category} Unit ${doc.unit} menunggu pemeriksaan dan penomoran Departemen QR.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 4: Disetujui QR – Siap Dicetak (follow-up by unit owner KANIT / Approver in scope, NOT Admin QR)
    if (doc.stage === 'ready_to_print') {
      if (user && user.role === 'admin_qr') continue;
      const lastTs = doc.qrReviewedAt ?? doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 7);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      alerts.push({
        id: `notif-ready-print-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: 'info',
        badgeLabel: 'Disetujui QR – Siap Dicetak',
        title: `Perlu tindak lanjut (Cetak & TTD): ${doc.title}`,
        description: `Review QR selesai! Unduh Word & PDF, cetak untuk TTD manual, lalu unggah hasil scan PDF bertanda tangan.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 5: Menunggu Verifikasi Dokumen Bertanda Tangan — only Admin QR (or unscoped caller)
    if (doc.stage === 'pending_verification') {
      if (user && user.role !== 'admin_qr') continue;
      const lastTs =
        doc.signedPackageUploadedAt ?? doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
      const deadlineDate = addDaysIso(lastTs, 3);
      const daysRemaining = diffInDays(deadlineDate, referenceDate);
      alerts.push({
        id: `notif-verify-${doc.id}`,
        docId: doc.id,
        docNumber: doc.docNumber,
        docTitle: doc.title,
        unit: doc.unit,
        category: 'approval',
        severity: daysRemaining <= 1 ? 'critical' : 'warning',
        badgeLabel: 'Verifikasi TTD & Rilis',
        title: `Menunggu Verifikasi TTD & Rilis: ${doc.title}`,
        description: `Scan PDF bertanda tangan manual & Word final telah diunggah Unit ${doc.unit}. Verifikasi untuk rilis resmi.`,
        deadlineDate,
        daysRemaining,
        targetAction: 'approval_queue',
      });
      continue;
    }

    // Stage 6: Document Expiration, Periodic Annual Review, Annual Renewal & Socialization Alerts
    if (doc.stage === 'evaluation') {
      // Pending socialization request sent by QR to Unit Kanit, Kadep, and Kadiv
      if (
        doc.socializationStatus === 'menunggu_sosialisasi' &&
        (!userRole || userRole === 'kanit' || userRole === 'kadep' || userRole === 'kadiv' || userRole === 'admin_qr')
      ) {
        const reqDate = doc.socializationRequestedAt || doc.releasedAt || doc.createdAt;
        alerts.push({
          id: `notif-soc-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          unit: doc.unit,
          category: 'workflow',
          severity: 'warning',
          badgeLabel: 'PERLU SOSIALISASI',
          title: `PERLU SOSIALISASI: ${doc.title}`,
          description: `Unit ${doc.unit} diminta melaksanakan sosialisasi dokumen ${doc.category} ini dan melengkapi 5 dokumen PDF di Portal UMAN (Tahap 7).`,
          deadlineDate: addDaysIso(reqDate, 14),
          daysRemaining: diffInDays(addDaysIso(reqDate, 14), referenceDate),
          targetAction: 'socialization',
        });
      }

      const health = analyzeDocumentHealth(doc, referenceDate, nearExpiryDays);
      if (health.isAnnualDocument && health.annualRenewalDue) {
        alerts.push({
          id: `notif-annual-renew-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          unit: doc.unit,
          category: 'expiry',
          severity: 'warning',
          badgeLabel: 'MENUNGGU PEMBARUAN',
          title: doc.title,
          description: `${getRegulationFolderLabel(doc.category)} tahun ${health.documentYear ?? '-'} telah memasuki periode tahun baru. Segera buat dokumen tahun berjalan untuk Unit ${doc.unit}.`,
          deadlineDate: getWibDateKey(referenceDate),
          daysRemaining: 0,
          targetAction: 'review_dokumen',
        });
      } else if (health.expiryWindow !== null) {
        const isCritical = health.expiryWindow === 'Expired' || health.expiryWindow === 'H-1 Bulan';
        const expDateDisp = health.effectiveExpiryDate || doc.expiryDate;
        const nextRevDisp = health.nextReviewDate ? formatWibDateOnly(health.nextReviewDate) : '-';
        alerts.push({
          id: `notif-expiry-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          unit: doc.unit,
          category: 'expiry',
          severity: isCritical ? 'critical' : 'warning',
          badgeLabel:
            health.expiryWindow === 'Expired'
              ? `EXPIRED (${Math.abs(health.daysUntilExpiry)} hari lalu)`
              : `MENDEKATI EXPIRED · ${health.expiryWindow}`,
          title: doc.title,
          description:
            health.expiryWindow === 'Expired'
              ? `Jenis: ${getRegulationFolderLabel(doc.category)} · Unit ${doc.unit} · Efektif: ${doc.effectiveDate ? formatWibDateOnly(doc.effectiveDate) : '-'} · Expired: ${formatWibDateOnly(expDateDisp)}. Tindak lanjut: Lakukan Review Dokumen / Revisi atau Obsolete.`
              : `Jenis: ${getRegulationFolderLabel(doc.category)} · Unit ${doc.unit} · Efektif: ${doc.effectiveDate ? formatWibDateOnly(doc.effectiveDate) : '-'} · Expired: ${formatWibDateOnly(expDateDisp)} (Sisa ${health.daysUntilExpiry} hari) · Review Berikutnya: ${nextRevDisp}.`,
          deadlineDate: expDateDisp,
          daysRemaining: health.daysUntilExpiry,
          targetAction: 'review_dokumen',
        });
      } else if (health.annualReviewDue) {
        const expDateDisp = health.effectiveExpiryDate || doc.expiryDate;
        const lastRevDisp = resolveDisplayLastReviewDate(doc);
        alerts.push({
          id: `notif-annual-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          unit: doc.unit,
          category: 'expiry',
          severity: 'warning',
          badgeLabel: 'PERLU REVIEW',
          title: doc.title,
          description: `Jenis: ${getRegulationFolderLabel(doc.category)} · Unit ${doc.unit} · Review terakhir ${lastRevDisp ? formatWibDateOnly(lastRevDisp) : '-'} (${health.daysSinceLastReview} hari lalu) · Jadwal Review: ${health.nextReviewDate ? formatWibDateOnly(health.nextReviewDate) : '-'}. Segera lakukan Review Tahunan.`,
          deadlineDate: expDateDisp || health.nextReviewDate,
          daysRemaining: Math.min(health.daysUntilExpiry, 14),
          targetAction: 'review_dokumen',
        });
      } else if (
        !health.isAnnualDocument &&
        health.daysUntilNextReview !== null &&
        health.daysUntilNextReview > 0 &&
        health.daysUntilNextReview <= 30
      ) {
        alerts.push({
          id: `notif-annual-soon-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          unit: doc.unit,
          category: 'expiry',
          severity: 'warning',
          badgeLabel: `MENDEKATI REVIEW (H-${health.daysUntilNextReview})`,
          title: doc.title,
          description: `Jenis: ${getRegulationFolderLabel(doc.category)} · Unit ${doc.unit} · Jadwal Review Tahunan: ${health.nextReviewDate ? formatWibDateOnly(health.nextReviewDate) : '-'} (Sisa ${health.daysUntilNextReview} hari). Siapkan pelaksanaan Review Tahunan.`,
          deadlineDate: health.nextReviewDate,
          daysRemaining: health.daysUntilNextReview,
          targetAction: 'review_dokumen',
        });
      }
    }
  }

  const severityRank: Record<PortalNotification['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  return alerts.sort((a, b) => {
    if (a.isEventLog && !b.isEventLog) return -1;
    if (!a.isEventLog && b.isEventLog) return 1;
    if (a.isEventLog && b.isEventLog) {
      return compareTimestampsDesc(a.createdAt, b.createdAt);
    }
    const rankDiff = severityRank[a.severity] - severityRank[b.severity];
    if (rankDiff !== 0) return rankDiff;
    return a.daysRemaining - b.daysRemaining;
  });
}

export interface GlobalProjectSearchHit {
  id: string;
  subType: 'akreditasi' | 'umand' | 'training';
  subTypeLabel: string;
  title: string;
  subtitle: string;
  meta: string;
}

export interface GlobalSearchResults {
  documents: HospitalDocument[];
  projects: GlobalProjectSearchHit[];
  users: UserAccount[];
}

export function searchGlobalEntities(params: {
  query: string;
  documents: HospitalDocument[];
  accreditation: AccreditationItem[];
  umands: UmandRecord[];
  trainings: QrTraining[];
  users: UserAccount[];
}): GlobalSearchResults {
  const q = params.query.trim().toLowerCase();

  const documents = (
    q
      ? params.documents.filter((doc) => {
          const hay =
            `${doc.title} ${doc.docNumber} ${doc.category} ${doc.unit} ${doc.description} ${doc.tags.join(' ')} ${doc.version}`.toLowerCase();
          return hay.includes(q);
        })
      : params.documents
  ).slice(0, q ? 8 : 4);

  const projectHits: GlobalProjectSearchHit[] = [];

  for (const acc of params.accreditation) {
    const hay =
      `${acc.standardCode} ${acc.pokja} ${acc.requirementTitle} ${acc.ownerUnit} ${acc.requiredCategory} ${acc.notes ?? ''}`.toLowerCase();
    if (!q || hay.includes(q)) {
      projectHits.push({
        id: acc.id,
        subType: 'akreditasi',
        subTypeLabel: 'Akreditasi',
        title: `${acc.standardCode} — ${acc.requirementTitle}`,
        subtitle: `${acc.pokja} · Unit ${acc.ownerUnit}`,
        meta: acc.linkedDocId ? 'Terpenuhi' : 'Belum Tertaut',
      });
    }
  }

  for (const umand of params.umands) {
    const hay =
      `${umand.eventTitle} ${umand.unit} ${umand.location} ${umand.notulenSummary} ${umand.submittedBy}`.toLowerCase();
    if (!q || hay.includes(q)) {
      projectHits.push({
        id: umand.id,
        subType: 'umand',
        subTypeLabel: 'Portal UMAN',
        title: umand.eventTitle,
        subtitle: `Unit ${umand.unit} · ${umand.location}`,
        meta: `${umand.eventDate} · ${umand.participantCount} peserta`,
      });
    }
  }

  for (const trn of params.trainings) {
    const hay =
      `${trn.title} ${trn.trainer} ${trn.targetUnits.join(' ')} ${trn.notes} ${trn.status}`.toLowerCase();
    if (!q || hay.includes(q)) {
      projectHits.push({
        id: trn.id,
        subType: 'training',
        subTypeLabel: 'Training QR',
        title: trn.title,
        subtitle: `${trn.trainer} · ${trn.targetUnits.join(', ')}`,
        meta: `${trn.date} · ${trn.status}`,
      });
    }
  }

  const users = (
    q
      ? params.users.filter((u) => {
          const hay = `${u.name} ${u.email} ${u.title} ${u.unit} ${u.role}`.toLowerCase();
          return hay.includes(q);
        })
      : params.users.filter((u) => u.active)
  ).slice(0, q ? 8 : 3);

  return {
    documents,
    projects: projectHits.slice(0, q ? 8 : 3),
    users,
  };
}

/**
 * Generates the official unique controlled-document deep-link URL embedded inside portal access QR codes.
 */
export function buildControlledDocumentUrl(
  doc: Pick<HospitalDocument, 'id' | 'docNumber' | 'unit' | 'version'>,
  baseOrigin?: string
): string {
  const origin =
    baseOrigin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://dashboardqr-beta.vercel.app');
  const params = new URLSearchParams({
    doc: doc.id,
    ref: doc.docNumber,
    unit: doc.unit,
    v: doc.version,
  });
  return `${origin.replace(/\/$/, '')}/?${params.toString()}`;
}

export function migrateLegacyStage(rawStage: string): LifecycleStage {
  if (
    rawStage === 'draft' ||
    rawStage === 'kadep_review' ||
    rawStage === 'kadiv_review' ||
    rawStage === 'qr_review' ||
    rawStage === 'ready_to_print' ||
    rawStage === 'pending_verification' ||
    rawStage === 'evaluation' ||
    rawStage === 'archived'
  ) {
    return rawStage;
  }
  if (rawStage === 'approver_review' || rawStage === 'approval') return 'kadep_review';
  if (rawStage === 'review') return 'qr_review';
  if (rawStage === 'release') return 'pending_verification';
  return 'evaluation';
}

export type RoleNotifEventType =
  | 'masuk'
  | 'perlu_acc'
  | 'dikembalikan'
  | 'disetujui'
  | 'perlu_sosialisasi'
  | 'expiry';

export type RoleNotifTone = 'blue' | 'orange' | 'red' | 'green';

export interface RoleLeftNotificationItem {
  id: string;
  docId: string;
  docNumber: string;
  docTitle: string;
  docCategory: DocumentCategory;
  docCategoryLabel: string;
  unit: HospitalUnit;
  kind: 'review' | 'expiry';
  eventType: RoleNotifEventType;
  eventBadgeLabel: string;
  tone: RoleNotifTone;
  severity: 'critical' | 'warning' | 'info';
  soundType: 'biasa' | 'penting';
  isUrgentExpiry: boolean;
  stageLabel: string;
  statusLabel: string;
  notificationText: string;
  actorName?: string;
  noteSummary?: string;
  remainingLabel: string;
  timestamp: string;
  daysRemaining: number;
  targetSubTab: 'files' | 'revisions' | 'approvals' | 'input' | 'review_dokumen' | 'socialization';
  numberingRequestId?: string;
  isEventLog?: boolean;
}

export interface LoginNotificationSummary {
  totalCount: number;
  reviewCount: number;
  masukCount: number;
  perluAccCount: number;
  dikembalikanCount: number;
  disetujuiCount: number;
  perluSosialisasiCount: number;
  expiredCount: number;
  nearExpiryCount: number;
  annualReviewCount: number;
  expiryTotalCount: number;
  hasUrgentExpiry: boolean;
  soundType: 'biasa' | 'penting';
  headline: string;
  message: string;
}

export function isUnitInRoleScope(
  user: UserAccount,
  unit: HospitalUnit,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  const role = normalizeUserRole(user.role, user.positionLevel);
  if (role === 'admin_qr' || role === 'direktur') return true;
  if (areUnitsEquivalent(user.unit, unit, masterUnits)) return true;
  if (Array.isArray(user.managedUnits) && user.managedUnits.length > 0) {
    if (user.managedUnits.some((u) => areUnitsEquivalent(u, unit, masterUnits))) {
      return true;
    }
  }
  if (role === 'kadiv') {
    const kadivParents = getAccountParentUnits(user, masterUnits);
    const kadivSubUnits = getActiveSubUnitsForParents(kadivParents, masterUnits);
    if (kadivSubUnits.some((subUnit) => areUnitsEquivalent(subUnit, unit, masterUnits))) {
      return true;
    }
  }
  if (isMedicalParentScopedManager(user)) {
    const medicalSubUnits = getActiveSubUnitsForParent('Medical', masterUnits);
    if (medicalSubUnits.some((medUnit) => areUnitsEquivalent(medUnit, unit, masterUnits))) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts all HospitalUnits associated with a document (primary owner unit,
 * Control Copy distributed units `ccUnits`, and any recognizable unit names
 * listed in `spoData.relatedUnits` / `kebijakanData.relatedUnits`).
 */
export function getDocumentTargetUnits(
  doc: HospitalDocument,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): HospitalUnit[] {
  const result: HospitalUnit[] = [doc.unit];
  const pushIfUnique = (u: string) => {
    const trimmed = u.trim();
    if (!trimmed) return;
    if (!result.some((existing) => areUnitsEquivalent(existing, trimmed, masterUnits))) {
      result.push(trimmed as HospitalUnit);
    }
  };
  if (Array.isArray(doc.ccUnits)) {
    for (const ccUnit of doc.ccUnits) {
      pushIfUnique(ccUnit);
    }
  }
  const relatedRaw = `${doc.spoData?.relatedUnits ?? ''} ${doc.kebijakanData?.relatedUnits ?? ''}`.trim();
  if (relatedRaw) {
    const relatedLower = relatedRaw.toLowerCase();
    for (const entry of masterUnits) {
      if (entry.name.length >= 3 && relatedLower.includes(entry.name.toLowerCase())) {
        pushIfUnique(entry.name);
      }
    }
  }
  return result;
}

export function isDocumentInUserUnitScope(
  user: UserAccount,
  doc: HospitalDocument,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  const targets = getDocumentTargetUnits(doc, masterUnits);
  return targets.some((unit) => isUnitInRoleScope(user, unit, masterUnits));
}

/**
 * Strict unit-ownership scope check for Stage 7 Sosialisasi, counts, badges,
 * notifications, search, and direct links.
 * - Admin QR & Direktur: all units.
 * - Kanit, Kadept, Kadiv: strictly documents whose owner `doc.unit` is in the
 *   account's assigned unit scope (never leaks documents from other units via ccUnits).
 */
export function isDocumentInStage7Scope(
  user: UserAccount | null | undefined,
  doc: HospitalDocument,
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): boolean {
  if (!user) return false;
  return isUnitInRoleScope(user, doc.unit, masterUnits);
}

export interface Stage7UnitSummaryEntry {
  unit: HospitalUnit;
  totalCount: number;
  pendingCount: number;
  completedCount: number;
}

/**
 * Builds a per-unit breakdown of Stage 7 socialization documents for Admin QR summary
 * and grouped unit headers (unit names without "Unit" prefix).
 */
export function buildStage7PerUnitSummary(
  docs: HospitalDocument[],
  umands: UmandRecord[]
): Stage7UnitSummaryEntry[] {
  const map = new Map<string, Stage7UnitSummaryEntry>();
  for (const doc of docs) {
    const unitName = (doc.unit || '').trim() as HospitalUnit;
    if (!unitName) continue;
    const key = unitName.toLowerCase();
    const linked = umands.find(
      (u) => (u.id === doc.linkedUmandId || u.relatedDocId === doc.id) && !u.cancelledAt
    );
    const evalRes = evaluateStage7ProgressStatus(doc, linked);
    const isCompleted = evalRes.status === 'selesai' || evalRes.status === 'lengkap';
    const existing = map.get(key);
    if (existing) {
      existing.totalCount += 1;
      if (isCompleted) {
        existing.completedCount += 1;
      } else {
        existing.pendingCount += 1;
      }
    } else {
      map.set(key, {
        unit: unitName,
        totalCount: 1,
        pendingCount: isCompleted ? 0 : 1,
        completedCount: isCompleted ? 1 : 0,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
    return a.unit.localeCompare(b.unit, 'id');
  });
}

export interface Stage7StatusEvaluation {
  status: Stage7ProgressStatus;
  label: string;
  uploadedCount: number;
  requiredCount: 5;
  missingLabels: string[];
  isComplete: boolean;
}

/**
 * Evaluates Stage 7 (Sosialisasi Terintegrasi Portal UMAN) progress status
 * strictly requiring all 5 mandatory PDF documents.
 */
export function evaluateStage7ProgressStatus(
  doc: HospitalDocument,
  linkedUmand?: UmandRecord | null
): Stage7StatusEvaluation {
  const requiredDocs: Array<{ key: 'undangan' | 'materi' | 'daftar_hadir' | 'notulen' | 'dokumentasi'; label: string }> = [
    { key: 'undangan', label: 'Undangan sosialisasi' },
    { key: 'materi', label: 'Materi sosialisasi' },
    { key: 'daftar_hadir', label: 'Daftar hadir/absensi' },
    { key: 'notulen', label: 'Notulensi sosialisasi' },
    { key: 'dokumentasi', label: 'Dokumentasi kegiatan' },
  ];

  if (!linkedUmand) {
    const isRequested = doc.socializationStatus === 'menunggu_sosialisasi';
    return {
      status: isRequested ? 'belum_diisi' : 'belum_diisi',
      label: 'Belum Diisi',
      uploadedCount: 0,
      requiredCount: 5,
      missingLabels: requiredDocs.map((d) => d.label),
      isComplete: false,
    };
  }

  const hasUndangan = Boolean(
    linkedUmand.evidenceFiles?.undangan?.length || linkedUmand.undanganFile?.trim()
  );
  const hasMateri = Boolean(
    linkedUmand.evidenceFiles?.materi?.length || linkedUmand.materiFile?.trim()
  );
  const hasAbsensi = Boolean(
    linkedUmand.evidenceFiles?.daftar_hadir?.length || linkedUmand.absensiFile?.trim()
  );
  const hasNotulen = Boolean(
    linkedUmand.evidenceFiles?.notulen?.length || linkedUmand.notulenPdfFileName?.trim()
  );
  const hasDokumentasi = Boolean(
    linkedUmand.evidenceFiles?.dokumentasi?.length ||
      (linkedUmand.dokumentasiFile?.trim() && linkedUmand.dokumentasiFile.trim() !== '-')
  );

  const checks: Record<typeof requiredDocs[number]['key'], boolean> = {
    undangan: hasUndangan,
    materi: hasMateri,
    daftar_hadir: hasAbsensi,
    notulen: hasNotulen,
    dokumentasi: hasDokumentasi,
  };

  const missingLabels = requiredDocs.filter((d) => !checks[d.key]).map((d) => d.label);
  const uploadedCount = 5 - missingLabels.length;
  const hasAllFive = uploadedCount === 5;
  const hasFormMeta = Boolean(linkedUmand.eventTitle?.trim() && linkedUmand.eventDate?.trim());

  if (hasAllFive && hasFormMeta && (doc.socializationStatus === 'sosialisasi_selesai' || doc.socialized)) {
    return {
      status: 'selesai',
      label: 'Selesai',
      uploadedCount: 5,
      requiredCount: 5,
      missingLabels: [],
      isComplete: true,
    };
  }
  if (hasAllFive && hasFormMeta) {
    return {
      status: 'lengkap',
      label: 'Lengkap',
      uploadedCount: 5,
      requiredCount: 5,
      missingLabels: [],
      isComplete: true,
    };
  }
  if (uploadedCount > 0) {
    return {
      status: 'menunggu_kelengkapan',
      label: 'Menunggu Kelengkapan Dokumen',
      uploadedCount,
      requiredCount: 5,
      missingLabels,
      isComplete: false,
    };
  }
  return {
    status: 'dalam_proses',
    label: 'Dalam Proses',
    uploadedCount: 0,
    requiredCount: 5,
    missingLabels,
    isComplete: false,
  };
}

function isDocumentSubmitterOrUnitKanit(user: UserAccount, doc: HospitalDocument): boolean {
  if (doc.createdByUserId) {
    return doc.createdByUserId === user.id || isUnitInRoleScope(user, doc.unit);
  }
  return isUnitInRoleScope(user, doc.unit);
}

function formatReturnerLabel(doc: HospitalDocument): string {
  const fb = doc.reviewFeedback;
  if (fb?.reviewerName) {
    return fb.reviewerRole ? `${fb.reviewerName} (${fb.reviewerRole})` : fb.reviewerName;
  }
  if (doc.workflowSubStatus === 'revisi_qr') return 'Admin QR';
  if (doc.workflowSubStatus === 'revisi_kadiv') return 'Kadiv';
  if (doc.workflowSubStatus === 'revisi_kadep') return 'Kadep';
  return 'Peninjau';
}

function buildRevisionNoteSummary(doc: HospitalDocument): string | undefined {
  const raw = doc.reviewFeedback?.note?.trim();
  if (!raw) return undefined;
  return raw.length > 140 ? `${raw.slice(0, 137)}…` : raw;
}

function isResubmittedAfterRevision(doc: HospitalDocument): boolean {
  if (doc.fileRevisions && doc.fileRevisions.length > 1) return true;
  return doc.history.some(
    (entry) =>
      entry.note.toLowerCase().includes('revisi') ||
      entry.note.toLowerCase().includes('dikembalikan') ||
      entry.note.toLowerCase().includes('diajukan ulang')
  );
}

function mapWorkflowEventToLeftItem(
  evt: WorkflowEventNotification,
  doc?: HospitalDocument
): RoleLeftNotificationItem {
  const docCategory: DocumentCategory = evt.docCategory ?? doc?.category ?? 'SPO';
  const categoryLabel = getRegulationFolderLabel(docCategory);
  const lowerTitle = `${evt.title} ${evt.badgeLabel}`.toLowerCase();
  const isSocializationRequest = evt.eventType === 'socialization_requested';
  const isReturned =
    lowerTitle.includes('revisi') ||
    lowerTitle.includes('dikembalikan') ||
    evt.eventType === 'numbering_rejected';
  const isApproved =
    evt.eventType === 'document_released' ||
    evt.eventType === 'ready_to_print' ||
    evt.eventType === 'doc_number_issued' ||
    evt.eventType === 'numbering_issued' ||
    evt.eventType === 'socialization_completed' ||
    (lowerTitle.includes('disetujui') && !isReturned);
  const isAccRequest =
    evt.eventType === 'submitted_to_approver' ||
    evt.eventType === 'submitted_to_kadep' ||
    evt.eventType === 'submitted_to_kadiv' ||
    evt.eventType === 'review_forwarded_to_qr' ||
    evt.eventType === 'review_forwarded_to_kadep_kadiv';

  const eventType: RoleNotifEventType = isSocializationRequest
    ? 'perlu_sosialisasi'
    : isReturned
    ? 'dikembalikan'
    : isApproved
    ? 'disetujui'
    : isAccRequest
    ? 'perlu_acc'
    : 'masuk';

  const tone: RoleNotifTone =
    eventType === 'perlu_sosialisasi' || eventType === 'dikembalikan'
      ? 'orange'
      : eventType === 'disetujui'
      ? 'green'
      : 'blue';

  const targetSubTab: RoleLeftNotificationItem['targetSubTab'] =
    isSocializationRequest || evt.targetAction === 'socialization'
      ? 'socialization'
      : evt.targetAction === 'review_dokumen'
      ? 'review_dokumen'
      : evt.targetAction === 'numbering_requests'
      ? 'input'
      : evt.targetAction === 'document_detail'
      ? 'files'
      : isReturned
      ? 'revisions'
      : 'approvals';

  return {
    id: `left-evt-${evt.id}`,
    docId: evt.docId,
    docNumber: evt.docNumber,
    docTitle: evt.docTitle,
    docCategory,
    docCategoryLabel: categoryLabel,
    unit: evt.unit,
    kind: 'review',
    eventType,
    eventBadgeLabel: isSocializationRequest ? 'PERLU SOSIALISASI' : evt.badgeLabel,
    tone,
    severity: evt.severity,
    soundType: evt.severity === 'critical' ? 'penting' : 'biasa',
    isUrgentExpiry: false,
    stageLabel: isSocializationRequest ? 'Tahap 7 · Sosialisasi Dokumen' : evt.badgeLabel,
    statusLabel: evt.title,
    notificationText: `${evt.title} · ${evt.unit} (Oleh ${evt.actorName})`,
    actorName: evt.actorName,
    noteSummary: evt.noteSummary ?? evt.description,
    remainingLabel: formatWibDateTime(evt.createdAt),
    timestamp: evt.createdAt,
    daysRemaining: 0,
    targetSubTab,
    numberingRequestId: evt.numberingRequestId,
    isEventLog: true,
  };
}

export function buildRoleLeftNotifications(
  documents: HospitalDocument[],
  user: UserAccount | null | undefined,
  referenceDate: Date = new Date(),
  workflowEvents: WorkflowEventNotification[] = [],
  numberingRequests: NumberingRequest[] = [],
  nearExpiryDays?: number
): RoleLeftNotificationItem[] {
  if (!user || !user.active) return [];

  const role = normalizeUserRole(user.role, user.positionLevel);
  const items: RoleLeftNotificationItem[] = [];
  const seenEventIds = new Set<string>();
  const docsById = new Map(documents.map((d) => [d.id, d]));

  const pushUnique = (item: RoleLeftNotificationItem) => {
    if (seenEventIds.has(item.id)) return;
    seenEventIds.add(item.id);
    items.push(item);
  };

  // 0. Real-time persisted workflow & numbering events (never collide across consecutive submissions)
  for (const evt of workflowEvents) {
    if (!isWorkflowEventRelevantToRole(evt, user)) continue;
    // Do not echo the actor's own outgoing action back unless it's a formal release/number issuance
    if (
      evt.actorId &&
      evt.actorId === user.id &&
      evt.eventType !== 'document_released' &&
      evt.eventType !== 'doc_number_issued' &&
      evt.eventType !== 'numbering_issued'
    ) {
      continue;
    }
    const linkedDoc = docsById.get(evt.docId);
    pushUnique(mapWorkflowEventToLeftItem(evt, linkedDoc));
  }

  // 0b. Active pending numbering requests for Admin QR (so pending requests remain visible across reloads)
  if (role === 'admin_qr') {
    for (const req of numberingRequests) {
      if (req.status !== 'menunggu') continue;
      const catLabel = getRegulationFolderLabel(req.category);
      pushUnique({
        id: `left-numreq-${req.id}`,
        docId: req.id,
        docNumber: 'Menunggu penomoran',
        docTitle: req.title,
        docCategory: req.category,
        docCategoryLabel: catLabel,
        unit: req.unit,
        kind: 'review',
        eventType: 'masuk',
        eventBadgeLabel: 'Pengajuan Nomor',
        tone: 'blue',
        severity: 'warning',
        soundType: 'biasa',
        isUrgentExpiry: false,
        stageLabel: 'Pengajuan Penomoran QR',
        statusLabel: 'Menunggu penomoran dari QR',
        notificationText: `Pengajuan penomoran masuk: ${req.title}, ${catLabel} · ${req.unit}, dari ${req.requestedByName}`,
        actorName: req.requestedByName,
        noteSummary: req.notes || undefined,
        remainingLabel: formatWibDateTime(req.requestedAt),
        timestamp: req.requestedAt,
        daysRemaining: 0,
        targetSubTab: 'input',
        numberingRequestId: req.id,
      });
    }
  }

  for (const doc of documents) {
    if (doc.stage === 'archived') continue;
    const inScope = isUnitInRoleScope(user, doc.unit);
    if (!inScope) continue;

    const categoryLabel = getRegulationFolderLabel(doc.category);
    const lastTs = doc.history[doc.history.length - 1]?.timestamp ?? doc.createdAt;
    const defaultSender = doc.picInputName?.trim() || doc.createdBy?.trim() || `Unit ${doc.unit}`;

    if (role === 'admin_qr') {
      if (doc.stage === 'qr_review') {
        const deadlineDate = addDaysIso(lastTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const senderName =
          doc.kadivApprovedBy?.trim() ||
          doc.kadepApprovedBy?.trim() ||
          doc.approverWorkflowBy?.trim() ||
          defaultSender;
        const isResubmission = isResubmittedAfterRevision(doc);
        pushUnique({
          id: `left-qr-${doc.id}-${lastTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'masuk',
          eventBadgeLabel: isResubmission ? 'Masuk (Revisi)' : 'Masuk',
          tone: 'blue',
          severity: daysRemaining <= 1 ? 'critical' : 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: isResubmission ? 'Tahap Review QR (Ajuan Ulang)' : 'Tahap Review QR',
          statusLabel: 'Perlu review QR',
          notificationText: `Dokumen baru masuk: ${doc.title}, ${categoryLabel} · ${doc.unit}, dari ${senderName}`,
          actorName: senderName,
          remainingLabel:
            daysRemaining < 0
              ? `Terlambat ${Math.abs(daysRemaining)} hari`
              : daysRemaining === 0
              ? 'Jatuh tempo hari ini'
              : `Sisa ${daysRemaining} hari`,
          timestamp: lastTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      } else if (doc.stage === 'pending_verification') {
        const verifyTs = doc.signedUploadedAt ?? doc.signedPackageUploadedAt ?? lastTs;
        const deadlineDate = addDaysIso(verifyTs, 3);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const senderName =
          doc.signedUploadedByName?.trim() ||
          doc.signedPackageUploadedBy?.trim() ||
          defaultSender;
        pushUnique({
          id: `left-verify-${doc.id}-${verifyTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'masuk',
          eventBadgeLabel: 'Masuk',
          tone: 'blue',
          severity: daysRemaining <= 1 ? 'critical' : 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Verifikasi TTD & Rilis',
          statusLabel: 'Verifikasi TTD & Rilis QR',
          notificationText: `Dokumen baru masuk: ${doc.title}, ${categoryLabel} · ${doc.unit}, dari ${senderName}`,
          actorName: senderName,
          remainingLabel:
            daysRemaining < 0
              ? `Terlambat ${Math.abs(daysRemaining)} hari`
              : daysRemaining === 0
              ? 'Jatuh tempo hari ini'
              : `Sisa ${daysRemaining} hari`,
          timestamp: verifyTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      } else if (
        doc.stage === 'draft' &&
        (doc.workflowSubStatus === 'revisi_qr' ||
          doc.workflowSubStatus === 'revisi_kadiv' ||
          doc.workflowSubStatus === 'revisi_kadep' ||
          doc.workflowSubStatus === 'perlu_revisi')
      ) {
        const revTs = doc.reviewFeedback?.date ?? lastTs;
        const deadlineDate = addDaysIso(revTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const returner = formatReturnerLabel(doc);
        pushUnique({
          id: `left-qr-ret-${doc.id}-${revTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'dikembalikan',
          eventBadgeLabel: 'Dikembalikan',
          tone: 'orange',
          severity: 'info',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Dokumen Dikembalikan',
          statusLabel:
            doc.workflowSubStatus === 'revisi_qr'
              ? 'Dikembalikan (Revisi QR)'
              : 'Dikembalikan (Revisi Unit)',
          notificationText: `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`,
          actorName: returner,
          noteSummary: buildRevisionNoteSummary(doc),
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: revTs,
          daysRemaining,
          targetSubTab: 'revisions',
        });
      }
    } else if (role === 'kadep') {
      if (doc.stage === 'kadep_review') {
        const deadlineDate = addDaysIso(lastTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const isFromKadiv = doc.workflowSubStatus === 'revisi_kadiv';
        const returner = formatReturnerLabel(doc);
        pushUnique({
          id: `left-kadep-${doc.id}-${lastTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: isFromKadiv ? 'dikembalikan' : 'perlu_acc',
          eventBadgeLabel: isFromKadiv ? 'Dikembalikan' : 'Perlu ACC',
          tone: isFromKadiv ? 'orange' : 'blue',
          severity: daysRemaining <= 1 || isFromKadiv ? 'critical' : 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: isFromKadiv ? 'Dikembalikan Kadiv' : 'Persetujuan Kadep',
          statusLabel: isFromKadiv
            ? 'Perlu revisi / tindak lanjut (dari Kadiv)'
            : 'Perlu persetujuan Kadep',
          notificationText: isFromKadiv
            ? `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`
            : `Perlu persetujuan Anda: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          actorName: isFromKadiv ? returner : defaultSender,
          noteSummary: isFromKadiv ? buildRevisionNoteSummary(doc) : undefined,
          remainingLabel:
            daysRemaining < 0
              ? `Terlambat ${Math.abs(daysRemaining)} hari`
              : daysRemaining === 0
              ? 'Jatuh tempo hari ini'
              : `Sisa ${daysRemaining} hari`,
          timestamp: lastTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      } else if (
        doc.stage === 'draft' &&
        (doc.workflowSubStatus === 'perlu_revisi' ||
          doc.workflowSubStatus === 'revisi_kadep' ||
          doc.workflowSubStatus === 'revisi_kadiv' ||
          doc.workflowSubStatus === 'revisi_qr')
      ) {
        const revTs = doc.reviewFeedback?.date ?? doc.createdAt;
        const deadlineDate = addDaysIso(revTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const returner = formatReturnerLabel(doc);
        pushUnique({
          id: `left-rev-${doc.id}-${revTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'dikembalikan',
          eventBadgeLabel: 'Dikembalikan',
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Perlu Revisi',
          statusLabel:
            doc.workflowSubStatus === 'revisi_qr'
              ? 'Perlu revisi (dari QR)'
              : doc.workflowSubStatus === 'revisi_kadiv'
              ? 'Perlu revisi (dari Kadiv)'
              : 'Dokumen unit perlu revisi',
          notificationText: `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`,
          actorName: returner,
          noteSummary: buildRevisionNoteSummary(doc),
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: revTs,
          daysRemaining,
          targetSubTab: 'revisions',
        });
      } else if (doc.stage === 'ready_to_print') {
        const readyTs = doc.qrReviewedAt ?? lastTs;
        const deadlineDate = addDaysIso(readyTs, 7);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const qrApprover = doc.qrReviewedBy?.trim() || 'Admin QR';
        pushUnique({
          id: `left-print-${doc.id}-${readyTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'disetujui',
          eventBadgeLabel: 'Disetujui QR',
          tone: 'green',
          severity: 'info',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Disetujui QR · Siap Cetak & TTD',
          statusLabel: 'Siap Dicetak & TTD Manual',
          notificationText: `Dokumen disetujui QR: ${doc.title}`,
          actorName: qrApprover,
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: readyTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      }
    } else if (role === 'kadiv') {
      if (doc.stage === 'kadiv_review') {
        const deadlineDate = addDaysIso(lastTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const isFromQr = doc.workflowSubStatus === 'revisi_qr';
        const returner = formatReturnerLabel(doc);
        const senderName = doc.kadepApprovedBy?.trim() || defaultSender;
        pushUnique({
          id: `left-kadiv-${doc.id}-${lastTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: isFromQr ? 'dikembalikan' : 'perlu_acc',
          eventBadgeLabel: isFromQr ? 'Dikembalikan' : 'Perlu ACC',
          tone: isFromQr ? 'orange' : 'blue',
          severity: daysRemaining <= 1 || isFromQr ? 'critical' : 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: isFromQr ? 'Dikembalikan QR' : 'Persetujuan Kadiv',
          statusLabel: isFromQr
            ? 'Perlu revisi / tindak lanjut (dari QR)'
            : 'Perlu persetujuan Kadiv',
          notificationText: isFromQr
            ? `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`
            : `Perlu persetujuan Anda: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          actorName: isFromQr ? returner : senderName,
          noteSummary: isFromQr ? buildRevisionNoteSummary(doc) : undefined,
          remainingLabel:
            daysRemaining < 0
              ? `Terlambat ${Math.abs(daysRemaining)} hari`
              : daysRemaining === 0
              ? 'Jatuh tempo hari ini'
              : `Sisa ${daysRemaining} hari`,
          timestamp: lastTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      } else if (
        doc.stage === 'draft' &&
        doc.createdByUserId === user.id &&
        doc.workflowSubStatus === 'revisi_qr'
      ) {
        const revTs = doc.reviewFeedback?.date ?? doc.createdAt;
        const deadlineDate = addDaysIso(revTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const returner = formatReturnerLabel(doc);
        pushUnique({
          id: `left-rev-${doc.id}-${revTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'dikembalikan',
          eventBadgeLabel: 'Dikembalikan',
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Perlu Revisi',
          statusLabel: 'Perlu revisi (dari QR)',
          notificationText: `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`,
          actorName: returner,
          noteSummary: buildRevisionNoteSummary(doc),
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: revTs,
          daysRemaining,
          targetSubTab: 'revisions',
        });
      } else if (doc.stage === 'ready_to_print') {
        const readyTs = doc.qrReviewedAt ?? lastTs;
        const deadlineDate = addDaysIso(readyTs, 7);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const qrApprover = doc.qrReviewedBy?.trim() || 'Admin QR';
        pushUnique({
          id: `left-print-${doc.id}-${readyTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'disetujui',
          eventBadgeLabel: 'Disetujui QR',
          tone: 'green',
          severity: 'info',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Disetujui QR · Siap Cetak & TTD',
          statusLabel: 'Siap Dicetak & TTD Manual',
          notificationText: `Dokumen disetujui QR: ${doc.title}`,
          actorName: qrApprover,
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: readyTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      }
    } else if (role === 'kanit') {
      const isSubmitter = isDocumentSubmitterOrUnitKanit(user, doc);
      if (
        isSubmitter &&
        doc.stage === 'draft' &&
        (doc.workflowSubStatus === 'perlu_revisi' ||
          doc.workflowSubStatus === 'revisi_kadep' ||
          doc.workflowSubStatus === 'revisi_kadiv' ||
          doc.workflowSubStatus === 'revisi_qr')
      ) {
        const revTs = doc.reviewFeedback?.date ?? doc.createdAt;
        const deadlineDate = addDaysIso(revTs, 5);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const returner = formatReturnerLabel(doc);
        pushUnique({
          id: `left-rev-${doc.id}-${revTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'dikembalikan',
          eventBadgeLabel: 'Dikembalikan',
          tone: daysRemaining <= 1 ? 'red' : 'orange',
          severity: daysRemaining <= 1 ? 'critical' : 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Dikembalikan untuk Revisi',
          statusLabel:
            doc.workflowSubStatus === 'revisi_qr'
              ? 'Perlu revisi (dari QR)'
              : doc.workflowSubStatus === 'revisi_kadiv'
              ? 'Perlu revisi (dari Kadiv)'
              : 'Perlu revisi (dari Kadep)',
          notificationText: `Dokumen dikembalikan: ${doc.title}, oleh ${returner}`,
          actorName: returner,
          noteSummary: buildRevisionNoteSummary(doc),
          remainingLabel:
            daysRemaining < 0
              ? `Terlambat ${Math.abs(daysRemaining)} hari`
              : daysRemaining === 0
              ? 'Jatuh tempo hari ini'
              : `Sisa ${daysRemaining} hari`,
          timestamp: revTs,
          daysRemaining,
          targetSubTab: 'revisions',
        });
      } else if (isSubmitter && doc.stage === 'ready_to_print') {
        const readyTs = doc.qrReviewedAt ?? lastTs;
        const deadlineDate = addDaysIso(readyTs, 7);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const qrApprover = doc.qrReviewedBy?.trim() || 'Admin QR';
        pushUnique({
          id: `left-print-${doc.id}-${readyTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'disetujui',
          eventBadgeLabel: 'Disetujui QR',
          tone: 'green',
          severity: 'info',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Disetujui QR · Siap Cetak & TTD',
          statusLabel: 'Perlu tindak lanjut (Cetak & TTD)',
          notificationText: `Dokumen disetujui QR: ${doc.title}`,
          actorName: qrApprover,
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: readyTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      }
    } else if (role === 'direktur') {
      if (doc.stage === 'ready_to_print' && doc.createdByUserId === user.id) {
        const readyTs = doc.qrReviewedAt ?? lastTs;
        const deadlineDate = addDaysIso(readyTs, 7);
        const daysRemaining = diffInDays(deadlineDate, referenceDate);
        const qrApprover = doc.qrReviewedBy?.trim() || 'Admin QR';
        pushUnique({
          id: `left-print-${doc.id}-${readyTs}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'disetujui',
          eventBadgeLabel: 'Disetujui QR',
          tone: 'green',
          severity: 'info',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Disetujui QR · Siap Cetak & TTD',
          statusLabel: 'Siap Dicetak & TTD Manual',
          notificationText: `Dokumen disetujui QR: ${doc.title}`,
          actorName: qrApprover,
          remainingLabel:
            daysRemaining < 0
              ? `Lewat ${Math.abs(daysRemaining)} hari`
              : `Sisa ${daysRemaining} hari`,
          timestamp: readyTs,
          daysRemaining,
          targetSubTab: 'approvals',
        });
      }
    }

    // 2. Socialization, Expiry & Annual Review notifications for released documents in scope
    if (doc.stage === 'evaluation') {
      if (
        doc.socializationStatus === 'menunggu_sosialisasi' &&
        (role === 'kanit' || role === 'kadep' || role === 'kadiv' || role === 'admin_qr')
      ) {
        const reqTs = doc.socializationRequestedAt || doc.releasedAt || lastTs;
        pushUnique({
          id: `left-soc-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'review',
          eventType: 'perlu_sosialisasi',
          eventBadgeLabel: 'PERLU SOSIALISASI',
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Tahap 7 · Sosialisasi Dokumen (Portal UMAN)',
          statusLabel: 'PERLU SOSIALISASI',
          notificationText: `PERLU SOSIALISASI: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: 'Lengkapi formulir Portal UMAN & 5 dokumen PDF wajib',
          timestamp: reqTs,
          daysRemaining: 0,
          targetSubTab: 'socialization',
        });
      }

      // 2-Stage Review Workflow Notifications (Stage 1: Unit Review [Kanit/Kadep/Kadiv] -> Stage 2: Approval QR)
      // Legacy `menunggu_kadep_kadiv` records are automatically normalized into QR Approval so zero documents stall.
      const latestReview = doc.reviewHistory?.[0];
      if (latestReview) {
        const revStatus = latestReview.workflowStatus;
        if ((revStatus === 'menunggu_approval_qr' || revStatus === 'menunggu_kadep_kadiv') && role === 'admin_qr') {
          const reviewerDisplay =
            latestReview.reviewerName ||
            latestReview.kadepKadivReviewerName ||
            latestReview.kanitReviewerName ||
            'Reviewer Unit';
          pushUnique({
            id: `left-rev-qr-${doc.id}-${latestReview.id}`,
            docId: doc.id,
            docNumber: doc.docNumber,
            docTitle: doc.title,
            docCategory: doc.category,
            docCategoryLabel: categoryLabel,
            unit: doc.unit,
            kind: 'review',
            eventType: 'perlu_acc',
            eventBadgeLabel: 'Approval Review QR',
            tone: 'blue',
            severity: 'warning',
            soundType: 'biasa',
            isUrgentExpiry: false,
            stageLabel: 'Tahap 2 · Menunggu Approval Review QR',
            statusLabel: 'Menunggu Approval Review oleh QR',
            notificationText: `Review Unit selesai (${reviewerDisplay}): ${doc.title}, ${categoryLabel} · ${doc.unit}`,
            actorName: reviewerDisplay,
            remainingLabel: 'Buka detail review & setujui di QR',
            timestamp: latestReview.submittedAt,
            daysRemaining: 0,
            targetSubTab: 'review_dokumen',
          });
        } else if (revStatus === 'perlu_tindak_lanjut' && (role === 'kanit' || role === 'kadep' || role === 'kadiv')) {
          pushUnique({
            id: `left-rev-fu-${doc.id}-${latestReview.id}`,
            docId: doc.id,
            docNumber: doc.docNumber,
            docTitle: doc.title,
            docCategory: doc.category,
            docCategoryLabel: categoryLabel,
            unit: doc.unit,
            kind: 'review',
            eventType: 'dikembalikan',
            eventBadgeLabel: 'Tindak Lanjut Review',
            tone: 'orange',
            severity: 'warning',
            soundType: 'biasa',
            isUrgentExpiry: false,
            stageLabel: 'Review Perlu Tindak Lanjut (QR)',
            statusLabel: 'Perlu Tindak Lanjut dari QR',
            notificationText: `Review dokumen perlu tindak lanjut: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
            actorName: latestReview.qrApprovedBy || 'Admin QR',
            noteSummary: latestReview.qrFollowUpNote,
            remainingLabel: 'Periksa catatan QR & kirim ulang hasil review',
            timestamp: latestReview.qrApprovedAt || latestReview.submittedAt,
            daysRemaining: 0,
            targetSubTab: 'review_dokumen',
          });
        }
      }

      const health = analyzeDocumentHealth(doc, referenceDate, nearExpiryDays);
      const expDateDisp = health.effectiveExpiryDate || doc.expiryDate;

      if (health.isAnnualDocument && health.annualRenewalDue) {
        pushUnique({
          id: `left-annual-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'expiry',
          eventType: 'expiry',
          eventBadgeLabel: 'Pembaruan Tahunan',
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Dokumen Siklus Tahunan',
          statusLabel: 'Menunggu Pembaruan Tahunan',
          notificationText: `Menunggu pembaruan tahunan: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: `Periode tahun ${health.documentYear ?? '-'} berakhir`,
          timestamp: doc.effectiveDate || lastTs,
          daysRemaining: 0,
          targetSubTab: 'review_dokumen',
        });
      } else if (health.expiryWindow === 'Expired') {
        pushUnique({
          id: `left-exp-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'expiry',
          eventType: 'expiry',
          eventBadgeLabel: 'Expired',
          tone: 'red',
          severity: 'critical',
          soundType: 'penting',
          isUrgentExpiry: true,
          stageLabel: 'Masa Berlaku Berakhir',
          statusLabel: 'Kedaluwarsa (Expired)',
          notificationText: `Dokumen expired: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: `Lewat ${Math.abs(health.daysUntilExpiry)} hari (${formatWibDateOnly(expDateDisp)})`,
          timestamp: expDateDisp || lastTs,
          daysRemaining: health.daysUntilExpiry,
          targetSubTab: 'review_dokumen',
        });
      } else if (health.expiryWindow !== null) {
        const isH1 = health.expiryWindow === 'H-1 Bulan';
        pushUnique({
          id: `left-near-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'expiry',
          eventType: 'expiry',
          eventBadgeLabel: health.expiryWindow,
          tone: isH1 ? 'red' : 'orange',
          severity: isH1 ? 'critical' : 'warning',
          soundType: isH1 ? 'penting' : 'biasa',
          isUrgentExpiry: isH1,
          stageLabel: `Masa Berlaku · ${health.expiryWindow}`,
          statusLabel: `Mendekati Expired · ${health.expiryWindow}`,
          notificationText: `Mendekati expired (${health.expiryWindow}): ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: `Sisa ${health.daysUntilExpiry} hari (${formatWibDateOnly(expDateDisp)})`,
          timestamp: expDateDisp || lastTs,
          daysRemaining: health.daysUntilExpiry,
          targetSubTab: 'review_dokumen',
        });
      } else if (health.annualReviewDue) {
        pushUnique({
          id: `left-annual-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'expiry',
          eventType: 'expiry',
          eventBadgeLabel: 'Review Tahunan',
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Evaluasi Berkala 1 Tahun',
          statusLabel: 'Perlu Review Tahunan',
          notificationText: `Perlu review tahunan: ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: `${health.daysSinceLastReview} hari sejak review terakhir`,
          timestamp: doc.lastReviewedAt || lastTs,
          daysRemaining: Math.min(health.daysUntilExpiry, 14),
          targetSubTab: 'review_dokumen',
        });
      } else if (
        !health.isAnnualDocument &&
        health.daysUntilNextReview !== null &&
        health.daysUntilNextReview > 0 &&
        health.daysUntilNextReview <= 30
      ) {
        pushUnique({
          id: `left-annual-soon-${doc.id}`,
          docId: doc.id,
          docNumber: doc.docNumber,
          docTitle: doc.title,
          docCategory: doc.category,
          docCategoryLabel: categoryLabel,
          unit: doc.unit,
          kind: 'expiry',
          eventType: 'expiry',
          eventBadgeLabel: `Review H-${health.daysUntilNextReview}`,
          tone: 'orange',
          severity: 'warning',
          soundType: 'biasa',
          isUrgentExpiry: false,
          stageLabel: 'Evaluasi Berkala 1 Tahun',
          statusLabel: 'Mendekati Review Tahunan',
          notificationText: `Mendekati review tahunan (H-${health.daysUntilNextReview}): ${doc.title}, ${categoryLabel} · ${doc.unit}`,
          remainingLabel: `Jadwal review ${health.nextReviewDate ? formatWibDateOnly(health.nextReviewDate) : '-'}`,
          timestamp: health.nextReviewDate || lastTs,
          daysRemaining: health.daysUntilNextReview,
          targetSubTab: 'review_dokumen',
        });
      }
    }
  }

  const severityRank: Record<RoleLeftNotificationItem['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };

  return items.sort((a, b) => {
    if (a.isEventLog && !b.isEventLog) return -1;
    if (!a.isEventLog && b.isEventLog) return 1;
    if (a.isEventLog && b.isEventLog) {
      return compareTimestampsDesc(a.timestamp, b.timestamp);
    }
    const sevDiff = severityRank[a.severity] - severityRank[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.daysRemaining - b.daysRemaining;
  });
}

export function buildLoginNotificationSummary(
  items: RoleLeftNotificationItem[],
  user?: UserAccount | null
): LoginNotificationSummary {
  const reviewCount = items.filter((n) => n.kind === 'review').length;
  const masukCount = items.filter((n) => n.eventType === 'masuk').length;
  const perluAccCount = items.filter((n) => n.eventType === 'perlu_acc').length;
  const dikembalikanCount = items.filter((n) => n.eventType === 'dikembalikan').length;
  const disetujuiCount = items.filter((n) => n.eventType === 'disetujui').length;
  const perluSosialisasiCount = items.filter((n) => n.eventType === 'perlu_sosialisasi').length;
  const expiredCount = items.filter(
    (n) => n.kind === 'expiry' && n.id.startsWith('left-exp-')
  ).length;
  const nearExpiryCount = items.filter(
    (n) => n.kind === 'expiry' && n.id.startsWith('left-near-')
  ).length;
  const annualReviewCount = items.filter(
    (n) => n.kind === 'expiry' && n.id.startsWith('left-annual-')
  ).length;
  const expiryTotalCount = expiredCount + nearExpiryCount + annualReviewCount;
  const hasUrgentExpiry = items.some((n) => n.isUrgentExpiry);
  const hasUrgent = items.some((n) => n.soundType === 'penting');
  const role = user ? normalizeUserRole(user.role, user.positionLevel) : null;

  const reviewPhrase =
    role === 'kadep'
      ? `${reviewCount} dokumen perlu persetujuan Kadep`
      : role === 'kadiv'
      ? `${reviewCount} dokumen perlu persetujuan Kadiv`
      : role === 'kanit'
      ? `${reviewCount} dokumen perlu tindak lanjut/revisi`
      : `${reviewCount} dokumen perlu review`;

  const parts: string[] = [];
  if (reviewCount > 0) parts.push(reviewPhrase);
  if (perluSosialisasiCount > 0) parts.push(`${perluSosialisasiCount} perlu sosialisasi`);
  if (expiredCount > 0) parts.push(`${expiredCount} expired`);
  if (nearExpiryCount > 0) parts.push(`${nearExpiryCount} mendekati expired`);
  if (annualReviewCount > 0) parts.push(`${annualReviewCount} wajib review tahunan`);

  let message = 'Tidak ada dokumen yang perlu ditindaklanjuti saat ini.';
  if (parts.length === 1) {
    message = `Anda memiliki ${parts[0]}.`;
  } else if (parts.length === 2) {
    message = `Anda memiliki ${parts[0]} dan ${parts[1]}.`;
  } else if (parts.length > 2) {
    message = `Anda memiliki ${parts.slice(0, -1).join(', ')}, dan ${parts[parts.length - 1]}.`;
  }

  return {
    totalCount: items.length,
    reviewCount,
    masukCount,
    perluAccCount,
    dikembalikanCount,
    disetujuiCount,
    perluSosialisasiCount,
    expiredCount,
    nearExpiryCount,
    annualReviewCount,
    expiryTotalCount,
    hasUrgentExpiry,
    soundType: hasUrgent ? 'penting' : 'biasa',
    headline:
      hasUrgent
        ? 'Perhatian Dokumen Prioritas'
        : 'Ringkasan Tindak Lanjut Dokumen',
    message,
  };
}

export const UNKNOWN_VISIT_UNIT_LABEL = 'Tidak tercatat' as const;

export interface DocumentVisitUserBreakdown {
  userName: string;
  visitCount: number;
  lastVisitedAt: string;
}

export interface DocumentVisitUnitBreakdown {
  unit: string;
  visitCount: number;
  lastVisitedAt: string;
  users: DocumentVisitUserBreakdown[];
}

export interface DocumentVisitRow {
  docId: string;
  docTitle: string;
  docNumber: string;
  category: DocumentCategory;
  categoryLabel: string;
  unit: HospitalUnit;
  visitCount: number;
  lastVisitedAt: string;
  accessingUnits: DocumentVisitUnitBreakdown[];
  primaryAccessingUnit: string;
  lastAccessedBy: string;
  distinctUserCount: number;
  legacyUnattributedCount: number;
}

interface RawVisitEvent {
  unit: string;
  userName: string;
  timestamp: string;
}

function normalizeVisitUnit(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  return trimmed ? trimmed : UNKNOWN_VISIT_UNIT_LABEL;
}

function normalizeVisitUserName(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  return trimmed ? trimmed : UNKNOWN_VISIT_UNIT_LABEL;
}

/**
 * Aggregates visited/opened documents from real document access logs & audit logs
 * into a clean list sorted by most recent visit descending, including per-unit
 * accessing breakdown, user names, optional search, accessing-unit filter, & WIB date filtering.
 * Legacy visit counts without recorded unit metadata are preserved as "Tidak tercatat".
 */
export function buildDocumentVisitList(
  documents: HospitalDocument[],
  auditLogs: DocumentAuditEntry[],
  filters?: {
    query?: string;
    dateFrom?: string;
    dateTo?: string;
    unit?: string;
  }
): DocumentVisitRow[] {
  const q = (filters?.query ?? '').trim().toLowerCase();
  const dateFrom = (filters?.dateFrom ?? '').trim();
  const dateTo = (filters?.dateTo ?? '').trim();
  const unitFilter = (filters?.unit ?? 'ALL').trim();
  const isUnitFilterActive = unitFilter !== '' && unitFilter !== 'ALL';
  const isDateFilterActive = Boolean(dateFrom || dateTo);

  const docById = new Map<string, HospitalDocument>();
  for (const d of documents) {
    docById.set(d.id, d);
  }

  // Track deduplicated visit events & baseline counts per document
  const visitMap = new Map<
    string,
    {
      docId: string;
      docTitle: string;
      docNumber: string;
      category: DocumentCategory;
      unit: HospitalUnit;
      eventMap: Map<string, RawVisitEvent>;
      fallbackTimestamp: string;
      baselineCount: number;
    }
  >();

  const addVisitEvent = (
    eventMap: Map<string, RawVisitEvent>,
    ev: RawVisitEvent,
    fallbackId: string
  ) => {
    const key = ev.timestamp
      ? `${ev.timestamp}|${ev.userName.toLowerCase()}`
      : `noid|${fallbackId}`;
    const existing = eventMap.get(key);
    if (!existing) {
      eventMap.set(key, ev);
      return;
    }
    // Prefer recorded unit/user over 'Tidak tercatat' when merging accessLogs + auditLogs
    if (
      existing.unit === UNKNOWN_VISIT_UNIT_LABEL &&
      ev.unit !== UNKNOWN_VISIT_UNIT_LABEL
    ) {
      existing.unit = ev.unit;
    }
    if (
      existing.userName === UNKNOWN_VISIT_UNIT_LABEL &&
      ev.userName !== UNKNOWN_VISIT_UNIT_LABEL
    ) {
      existing.userName = ev.userName;
    }
  };

  for (const doc of documents) {
    const viewAccessLogs = doc.accessLogs.filter((l) => l.action === 'view');
    if (doc.visitorsCount > 0 || viewAccessLogs.length > 0) {
      const eventMap = new Map<string, RawVisitEvent>();
      for (const log of viewAccessLogs) {
        addVisitEvent(
          eventMap,
          {
            unit: normalizeVisitUnit(log.userUnit),
            userName: normalizeVisitUserName(log.userName),
            timestamp: log.timestamp || '',
          },
          log.id
        );
      }
      visitMap.set(doc.id, {
        docId: doc.id,
        docTitle: doc.title,
        docNumber: doc.docNumber,
        category: doc.category,
        unit: doc.unit,
        eventMap,
        fallbackTimestamp: doc.lastReviewedAt || doc.effectiveDate || doc.createdAt || '',
        baselineCount: doc.visitorsCount,
      });
    }
  }

  for (const entry of auditLogs) {
    if (entry.action !== 'view' && entry.action !== 'preview') continue;
    const key = entry.docId || entry.docNumber;
    const matchedDoc = docById.get(entry.docId);
    let rec = visitMap.get(key);
    if (!rec) {
      rec = {
        docId: key,
        docTitle: matchedDoc?.title ?? entry.docTitle,
        docNumber: matchedDoc?.docNumber ?? entry.docNumber,
        category: matchedDoc?.category ?? 'SPO',
        unit: matchedDoc?.unit ?? entry.docUnit,
        eventMap: new Map<string, RawVisitEvent>(),
        fallbackTimestamp:
          matchedDoc?.lastReviewedAt || matchedDoc?.effectiveDate || matchedDoc?.createdAt || '',
        baselineCount: matchedDoc?.visitorsCount ?? 0,
      };
      visitMap.set(key, rec);
    }
    addVisitEvent(
      rec.eventMap,
      {
        unit: normalizeVisitUnit(entry.actorUnit),
        userName: normalizeVisitUserName(entry.actorName),
        timestamp: entry.timestamp || '',
      },
      entry.id
    );
  }

  const rows: DocumentVisitRow[] = [];
  for (const rec of visitMap.values()) {
    const allEvents = Array.from(rec.eventMap.values());
    const categoryLabel = getRegulationFolderLabel(rec.category);

    // Case 1: Pure legacy visits (visitorsCount > 0 with zero detailed visit logs)
    if (allEvents.length === 0) {
      if (rec.baselineCount <= 0) continue;
      if (isDateFilterActive) {
        if (!rec.fallbackTimestamp) continue;
        const d = toWibDateKeyFromValue(rec.fallbackTimestamp);
        if (dateFrom && d < dateFrom) continue;
        if (dateTo && d > dateTo) continue;
      }
      if (isUnitFilterActive && unitFilter !== UNKNOWN_VISIT_UNIT_LABEL) {
        continue;
      }

      if (q) {
        const hay =
          `${rec.docTitle} ${rec.docNumber} ${categoryLabel} ${rec.category} ${rec.unit} ${UNKNOWN_VISIT_UNIT_LABEL}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      rows.push({
        docId: rec.docId,
        docTitle: rec.docTitle,
        docNumber: rec.docNumber,
        category: rec.category,
        categoryLabel,
        unit: rec.unit,
        visitCount: rec.baselineCount,
        lastVisitedAt: rec.fallbackTimestamp,
        accessingUnits: [
          {
            unit: UNKNOWN_VISIT_UNIT_LABEL,
            visitCount: rec.baselineCount,
            lastVisitedAt: rec.fallbackTimestamp,
            users: [],
          },
        ],
        primaryAccessingUnit: UNKNOWN_VISIT_UNIT_LABEL,
        lastAccessedBy: UNKNOWN_VISIT_UNIT_LABEL,
        distinctUserCount: 0,
        legacyUnattributedCount: rec.baselineCount,
      });
      continue;
    }

    // Case 2: Has detailed visit logs (possibly alongside older baselineCount)
    const dateFilteredEvents = isDateFilterActive
      ? allEvents.filter((ev) => {
          if (!ev.timestamp) return false;
          const d = toWibDateKeyFromValue(ev.timestamp);
          if (dateFrom && d < dateFrom) return false;
          if (dateTo && d > dateTo) return false;
          return true;
        })
      : allEvents;

    const unitFilteredEvents = isUnitFilterActive
      ? dateFilteredEvents.filter((ev) => ev.unit === unitFilter)
      : dateFilteredEvents;

    // If explicitly filtering by "Tidak tercatat" with no date filter and the doc has
    // older unattributed legacy visits beyond its detailed logs, preserve those honestly.
    const rawLegacyDelta = Math.max(0, rec.baselineCount - allEvents.length);
    if (unitFilteredEvents.length === 0) {
      if (
        isUnitFilterActive &&
        unitFilter === UNKNOWN_VISIT_UNIT_LABEL &&
        !isDateFilterActive &&
        rawLegacyDelta > 0
      ) {
        if (q) {
          const hay =
            `${rec.docTitle} ${rec.docNumber} ${categoryLabel} ${rec.category} ${rec.unit} ${UNKNOWN_VISIT_UNIT_LABEL}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        rows.push({
          docId: rec.docId,
          docTitle: rec.docTitle,
          docNumber: rec.docNumber,
          category: rec.category,
          categoryLabel,
          unit: rec.unit,
          visitCount: rawLegacyDelta,
          lastVisitedAt: rec.fallbackTimestamp,
          accessingUnits: [
            {
              unit: UNKNOWN_VISIT_UNIT_LABEL,
              visitCount: rawLegacyDelta,
              lastVisitedAt: rec.fallbackTimestamp,
              users: [],
            },
          ],
          primaryAccessingUnit: UNKNOWN_VISIT_UNIT_LABEL,
          lastAccessedBy: UNKNOWN_VISIT_UNIT_LABEL,
          distinctUserCount: 0,
          legacyUnattributedCount: rawLegacyDelta,
        });
      }
      continue;
    }

    const sortedEvents = [...unitFilteredEvents].sort((a, b) =>
      compareTimestampsDesc(a.timestamp, b.timestamp)
    );

    const unitGroupMap = new Map<
      string,
      {
        unit: string;
        visitCount: number;
        lastVisitedAt: string;
        users: Map<string, DocumentVisitUserBreakdown>;
      }
    >();
    const distinctUsers = new Set<string>();

    for (const ev of sortedEvents) {
      if (ev.userName !== UNKNOWN_VISIT_UNIT_LABEL) {
        distinctUsers.add(ev.userName);
      }
      let ug = unitGroupMap.get(ev.unit);
      if (!ug) {
        ug = {
          unit: ev.unit,
          visitCount: 0,
          lastVisitedAt: ev.timestamp,
          users: new Map<string, DocumentVisitUserBreakdown>(),
        };
        unitGroupMap.set(ev.unit, ug);
      }
      ug.visitCount += 1;
      if (compareTimestampsDesc(ev.timestamp, ug.lastVisitedAt) < 0) {
        ug.lastVisitedAt = ev.timestamp;
      }

      const existingUser = ug.users.get(ev.userName);
      if (!existingUser) {
        ug.users.set(ev.userName, {
          userName: ev.userName,
          visitCount: 1,
          lastVisitedAt: ev.timestamp,
        });
      } else {
        existingUser.visitCount += 1;
        if (compareTimestampsDesc(ev.timestamp, existingUser.lastVisitedAt) < 0) {
          existingUser.lastVisitedAt = ev.timestamp;
        }
      }
    }

    const accessingUnits: DocumentVisitUnitBreakdown[] = Array.from(unitGroupMap.values())
      .map((ug) => ({
        unit: ug.unit,
        visitCount: ug.visitCount,
        lastVisitedAt: ug.lastVisitedAt,
        users: Array.from(ug.users.values()).sort((a, b) => {
          const tDiff = compareTimestampsDesc(a.lastVisitedAt, b.lastVisitedAt);
          if (tDiff !== 0) return tDiff;
          return b.visitCount - a.visitCount;
        }),
      }))
      .sort((a, b) => {
        const tDiff = compareTimestampsDesc(a.lastVisitedAt, b.lastVisitedAt);
        if (tDiff !== 0) return tDiff;
        return b.visitCount - a.visitCount;
      });

    const lastVisitedAt = sortedEvents[0]?.timestamp || rec.fallbackTimestamp || '';
    const lastAccessedBy = sortedEvents[0]?.userName || UNKNOWN_VISIT_UNIT_LABEL;
    const primaryAccessingUnit = accessingUnits[0]?.unit || UNKNOWN_VISIT_UNIT_LABEL;
    const hasActiveFilter = isDateFilterActive || isUnitFilterActive;
    const visitCount = hasActiveFilter
      ? sortedEvents.length
      : Math.max(rec.baselineCount, sortedEvents.length);
    const legacyUnattributedCount = hasActiveFilter ? 0 : rawLegacyDelta;

    if (visitCount <= 0) continue;

    if (q) {
      const unitNames = accessingUnits.map((u) => u.unit).join(' ');
      const userNames = accessingUnits
        .flatMap((u) => u.users.map((usr) => usr.userName))
        .join(' ');
      const hay =
        `${rec.docTitle} ${rec.docNumber} ${categoryLabel} ${rec.category} ${rec.unit} ${unitNames} ${userNames}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    rows.push({
      docId: rec.docId,
      docTitle: rec.docTitle,
      docNumber: rec.docNumber,
      category: rec.category,
      categoryLabel,
      unit: rec.unit,
      visitCount,
      lastVisitedAt,
      accessingUnits,
      primaryAccessingUnit,
      lastAccessedBy,
      distinctUserCount: distinctUsers.size,
      legacyUnattributedCount,
    });
  }

  return rows.sort((a, b) => {
    const timeDiff = compareTimestampsDesc(a.lastVisitedAt, b.lastVisitedAt);
    if (timeDiff !== 0) return timeDiff;
    return b.visitCount - a.visitCount;
  });
}

export interface UnitBreakdownChartRow {
  unit: HospitalUnit;
  /** Unique identifier (master unit ID or parent::unit fallback) so same names under different parents never collide */
  unitId?: string;
  /** Parent unit / division (e.g. "Medical", "Nursing") */
  parentUnit?: string;
  /** Disambiguated display label for flat/cross-parent views (e.g. "IPD (Medical)", "IPD 7 (Nursing)") */
  displayLabel?: string;
  Aktif: number;
  Perhatian: number;
  Proses: number;
  total: number;
}

/**
 * Computes stacked document counts per unit using the exact existing health definitions
 * and sorts units from highest total document count to lowest.
 * Every unit is tracked with its unique ID + parent unit and formatted with its parent
 * unit in `displayLabel` for flat cross-parent views (e.g. "IPD (Medical)", "IPD 7 (Nursing)").
 */
export function buildUnitBreakdownChartData(
  documents: HospitalDocument[],
  referenceDate: Date = new Date(),
  availableUnits?: HospitalUnit[],
  masterUnits: UnitMasterEntry[] = DEFAULT_MASTER_UNITS
): UnitBreakdownChartRow[] {
  const analyzed = documents
    .filter((doc) => doc.stage !== 'archived')
    .map((doc) => ({
      doc,
      health: analyzeDocumentHealth(doc, referenceDate),
    }));

  interface ChartUnitSeed {
    unit: HospitalUnit;
    unitId: string;
    parentUnit?: string;
  }

  const seeds: ChartUnitSeed[] = [];
  const seenParentNameKeys = new Set<string>();
  const coveredNames = new Set<string>();

  const pushSeed = (unitName: string, unitId?: string, parentUnit?: string) => {
    const cleanName = normalizeUnitText(unitName);
    if (!cleanName) return;
    const cleanParent = normalizeUnitText(parentUnit) || undefined;
    const key = `${(cleanParent ?? '').toLowerCase()}::${cleanName.toLowerCase()}`;
    if (seenParentNameKeys.has(key)) return;
    seenParentNameKeys.add(key);
    coveredNames.add(cleanName.toLowerCase());
    seeds.push({
      unit: cleanName,
      unitId: unitId || key,
      parentUnit: cleanParent,
    });
  };

  if (availableUnits && availableUnits.length > 0) {
    // Include active master units whose names are in availableUnits (preserving distinct IDs + parents when same name exists under different parents)
    const allowedLower = new Set(availableUnits.map((u) => normalizeUnitText(u).toLowerCase()));
    for (const entry of masterUnits) {
      if (!entry.active) continue;
      if (allowedLower.has(normalizeUnitText(entry.name).toLowerCase())) {
        pushSeed(entry.name, entry.id, entry.division);
      }
    }
    for (const u of availableUnits) {
      if (!coveredNames.has(normalizeUnitText(u).toLowerCase())) {
        const matched = masterUnits.find(
          (entry) => normalizeUnitText(entry.name).toLowerCase() === normalizeUnitText(u).toLowerCase()
        );
        pushSeed(u, matched?.id, matched?.division);
      }
    }
    for (const a of analyzed) {
      if (!coveredNames.has(normalizeUnitText(a.doc.unit).toLowerCase())) {
        const matched = masterUnits.find(
          (entry) =>
            normalizeUnitText(entry.name).toLowerCase() === normalizeUnitText(a.doc.unit).toLowerCase()
        );
        pushSeed(a.doc.unit, matched?.id, matched?.division);
      }
    }
  } else {
    for (const entry of masterUnits) {
      if (!entry.active) continue;
      pushSeed(entry.name, entry.id, entry.division);
    }
    for (const u of getAllAvailableUnits(masterUnits, documents)) {
      if (!coveredNames.has(normalizeUnitText(u).toLowerCase())) {
        pushSeed(u);
      }
    }
  }

  const rows: UnitBreakdownChartRow[] = seeds.map((seed) => {
    const unitDocs = analyzed.filter((a) => a.doc.unit === seed.unit);
    const Aktif = unitDocs.filter((a) => a.health.status === 'berlaku').length;
    const Perhatian = unitDocs.filter(
      (a) =>
        a.health.status === 'mendekati_expired' ||
        a.health.status === 'perlu_review' ||
        a.health.status === 'expired'
    ).length;
    const Proses = unitDocs.filter((a) => a.health.status === 'dalam_proses').length;
    return {
      unit: seed.unit,
      unitId: seed.unitId,
      parentUnit: seed.parentUnit,
      displayLabel: formatUnitWithParentLabel(seed.unit, masterUnits, seed.parentUnit),
      Aktif,
      Perhatian,
      Proses,
      total: unitDocs.length,
    };
  });

  return rows.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.Perhatian !== a.Perhatian) return b.Perhatian - a.Perhatian;
    return (a.displayLabel ?? a.unit).localeCompare(b.displayLabel ?? b.unit, 'id');
  });
}

/* ============================================================================
 * DASHBOARD MONITORING ENGINES (100% REAL DATABASE-BACKED, ZERO DUMMY DATA)
 * 1. Grafik Kepatuhan Dokumen per Unit
 * 2. Monitoring Approval & Aging
 * 3. Timeline Masa Berlaku Dokumen
 * ============================================================================ */

export type UnitComplianceStatus =
  | 'patuh'
  | 'sebagian'
  | 'perlu_tindak_lanjut'
  | 'data_belum_lengkap';

export interface UnitComplianceRequirementDetail {
  accreditationId: string;
  standardCode: string;
  pokja: string;
  requirementTitle: string;
  requiredCategory: DocumentCategory;
  linkedDocId?: string;
  linkedDocNumber?: string;
  linkedDocTitle?: string;
  isCompliant: boolean;
  reasonLabel: string;
}

export interface UnitComplianceRow {
  unit: HospitalUnit;
  mandatoryCount: number;
  compliantCount: number;
  nonCompliantCount: number;
  /** Null when mandatoryCount === 0 (never fabricates a percentage) */
  compliancePct: number | null;
  /** Chart bar value (0 when data incomplete, visually differentiated) */
  chartPct: number;
  status: UnitComplianceStatus;
  statusLabel: string;
  requirements: UnitComplianceRequirementDetail[];
}

export interface UnitComplianceSummary {
  rows: UnitComplianceRow[];
  totalMandatory: number;
  totalCompliant: number;
  totalNonCompliant: number;
  overallCompliancePct: number | null;
  unitsWithDataCount: number;
  incompleteUnitCount: number;
}

/**
 * Computes unit-level document compliance strictly from actual mandatory
 * accreditation requirements (`accreditation`) and controlled documents (`documents`).
 * Formula: (Compliant Mandatory Docs / Total Mandatory Docs for Unit) * 100%.
 * Units without registered mandatory requirements report `compliancePct: null`
 * ("Data Belum Lengkap") and NEVER fabricate a percentage.
 */
export function buildUnitComplianceChartData(
  accreditation: AccreditationItem[],
  documents: HospitalDocument[],
  referenceDate: Date = new Date(),
  scopedUnits: HospitalUnit[] = HOSPITAL_UNITS
): UnitComplianceSummary {
  const docById = new Map<string, HospitalDocument>();
  for (const doc of documents) {
    if (doc.stage !== 'archived') {
      docById.set(doc.id, doc);
    }
  }

  const unitSet = new Set<HospitalUnit>(scopedUnits);
  for (const item of accreditation) {
    if (item.ownerUnit && !unitSet.has(item.ownerUnit)) {
      unitSet.add(item.ownerUnit);
    }
  }
  const effectiveUnits = Array.from(unitSet);

  const rows: UnitComplianceRow[] = effectiveUnits.map((unit) => {
    const unitReqs = accreditation.filter((item) => item.ownerUnit === unit);
    const requirements: UnitComplianceRequirementDetail[] = unitReqs.map((item) => {
      const linkedDoc = item.linkedDocId ? docById.get(item.linkedDocId) : undefined;
      if (!linkedDoc) {
        return {
          accreditationId: item.id,
          standardCode: item.standardCode,
          pokja: item.pokja,
          requirementTitle: item.requirementTitle,
          requiredCategory: item.requiredCategory,
          linkedDocId: item.linkedDocId,
          isCompliant: false,
          reasonLabel: item.linkedDocId
            ? 'Dokumen tertaut tidak aktif / arsip'
            : 'Dokumen wajib belum tertaut',
        };
      }
      const health = analyzeDocumentHealth(linkedDoc, referenceDate);
      const isCompliant = health.status === 'berlaku';
      return {
        accreditationId: item.id,
        standardCode: item.standardCode,
        pokja: item.pokja,
        requirementTitle: item.requirementTitle,
        requiredCategory: item.requiredCategory,
        linkedDocId: linkedDoc.id,
        linkedDocNumber: linkedDoc.docNumber,
        linkedDocTitle: linkedDoc.title,
        isCompliant,
        reasonLabel: isCompliant ? 'Memenuhi (Aktif Terkendali)' : health.statusLabel,
      };
    });

    const mandatoryCount = requirements.length;
    const compliantCount = requirements.filter((r) => r.isCompliant).length;
    const nonCompliantCount = mandatoryCount - compliantCount;

    if (mandatoryCount === 0) {
      return {
        unit,
        mandatoryCount: 0,
        compliantCount: 0,
        nonCompliantCount: 0,
        compliancePct: null,
        chartPct: 0,
        status: 'data_belum_lengkap',
        statusLabel: 'Data Belum Lengkap',
        requirements: [],
      };
    }

    const compliancePct = Math.round((compliantCount / mandatoryCount) * 100);
    const status: UnitComplianceStatus =
      compliancePct === 100
        ? 'patuh'
        : compliancePct >= 50
        ? 'sebagian'
        : 'perlu_tindak_lanjut';
    const statusLabel =
      status === 'patuh'
        ? 'Patuh'
        : status === 'sebagian'
        ? 'Sebagian Terpenuhi'
        : 'Perlu Tindak Lanjut';

    return {
      unit,
      mandatoryCount,
      compliantCount,
      nonCompliantCount,
      compliancePct,
      chartPct: compliancePct,
      status,
      statusLabel,
      requirements,
    };
  });

  rows.sort((a, b) => {
    const aHas = a.compliancePct !== null ? 1 : 0;
    const bHas = b.compliancePct !== null ? 1 : 0;
    if (bHas !== aHas) return bHas - aHas;
    if (a.compliancePct !== null && b.compliancePct !== null && b.compliancePct !== a.compliancePct) {
      return b.compliancePct - a.compliancePct;
    }
    if (b.mandatoryCount !== a.mandatoryCount) return b.mandatoryCount - a.mandatoryCount;
    return a.unit.localeCompare(b.unit, 'id');
  });

  const totalMandatory = rows.reduce((sum, r) => sum + r.mandatoryCount, 0);
  const totalCompliant = rows.reduce((sum, r) => sum + r.compliantCount, 0);
  const totalNonCompliant = totalMandatory - totalCompliant;
  const unitsWithDataCount = rows.filter((r) => r.mandatoryCount > 0).length;
  const incompleteUnitCount = rows.length - unitsWithDataCount;

  return {
    rows,
    totalMandatory,
    totalCompliant,
    totalNonCompliant,
    overallCompliancePct:
      totalMandatory > 0 ? Math.round((totalCompliant / totalMandatory) * 100) : null,
    unitsWithDataCount,
    incompleteUnitCount,
  };
}

export type ApprovalMonitoringCategory =
  | 'baru_diajukan'
  | 'sedang_review'
  | 'menunggu_approval'
  | 'menunggu_ttd';

export interface ApprovalAgingItem {
  docId: string;
  docNumber: string;
  title: string;
  category: DocumentCategory;
  unit: HospitalUnit;
  stage: LifecycleStage;
  stageLabel: string;
  workflowSubStatus: WorkflowSubStatus;
  monitoringCategory: ApprovalMonitoringCategory;
  monitoringCategoryLabel: string;
  responsiblePic: string;
  submittedDate: string;
  stageEnteredAt: string;
  agingSource: 'stage_timestamp' | 'created_at_fallback';
  agingSourceLabel: string;
  agingDays: number | null;
  slaDays: number | null;
  isOverdue: boolean;
  overdueDays: number;
  needsFollowUp: boolean;
  followUpReason: string;
  priority: 'overdue' | 'high' | 'normal';
  targetSubTab: 'approvals' | 'revisions';
}

export interface ApprovalAgingSummary {
  items: ApprovalAgingItem[];
  totalInProgress: number;
  counts: {
    baru_diajukan: number;
    sedang_review: number;
    menunggu_approval: number;
    menunggu_ttd: number;
    overdue: number;
    needsFollowUp: number;
  };
  averageAgingDays: number | null;
}

function resolveStageEntryTimestamp(doc: HospitalDocument): {
  timestamp: string;
  source: 'stage_timestamp' | 'created_at_fallback';
} {
  if (doc.stage === 'pending_verification' && doc.signedPackageUploadedAt?.trim()) {
    return { timestamp: doc.signedPackageUploadedAt, source: 'stage_timestamp' };
  }
  if (doc.stage === 'ready_to_print' && doc.qrReviewedAt?.trim()) {
    return { timestamp: doc.qrReviewedAt, source: 'stage_timestamp' };
  }
  if (
    doc.stage === 'draft' &&
    (doc.workflowSubStatus === 'perlu_revisi' || doc.workflowSubStatus === 'revisi_qr') &&
    doc.reviewFeedback?.date?.trim()
  ) {
    return { timestamp: doc.reviewFeedback.date, source: 'stage_timestamp' };
  }

  for (let i = doc.history.length - 1; i >= 0; i--) {
    const h = doc.history[i];
    if (h.stage === doc.stage && h.timestamp?.trim()) {
      return { timestamp: h.timestamp, source: 'stage_timestamp' };
    }
  }

  if (doc.createdAt?.trim()) {
    return { timestamp: doc.createdAt, source: 'created_at_fallback' };
  }
  return { timestamp: '', source: 'created_at_fallback' };
}

/**
 * Monitors all active in-progress documents across the 6-stage workflow
 * (draft, approver_review, qr_review, ready_to_print, pending_verification),
 * computing real WIB aging days from stage-transition timestamps (with clear fallback to createdAt)
 * and existing SLA overdue thresholds.
 */
export function buildApprovalAgingMonitoring(
  documents: HospitalDocument[],
  referenceDate: Date = new Date()
): ApprovalAgingSummary {
  const inProgressDocs = documents.filter(
    (doc) => doc.stage !== 'evaluation' && doc.stage !== 'archived'
  );

  const items: ApprovalAgingItem[] = inProgressDocs.map((doc) => {
    const entry = resolveStageEntryTimestamp(doc);
    const entryDateKey = entry.timestamp ? toWibDateKeyFromValue(entry.timestamp) : '';
    const agingDays = entryDateKey
      ? Math.max(0, -diffInWibCalendarDays(entryDateKey, referenceDate))
      : null;

    let monitoringCategory: ApprovalMonitoringCategory = 'baru_diajukan';
    let monitoringCategoryLabel = 'Baru Diajukan';
    let responsiblePic = doc.picInputName || doc.createdBy || `KANIT ${doc.unit}`;
    let slaDays: number | null = null;
    let targetSubTab: 'approvals' | 'revisions' = 'approvals';
    let followUpReason = 'Pemantauan rutin proses berjalan';

    if (doc.stage === 'draft') {
      monitoringCategory = 'baru_diajukan';
      const isReturned =
        doc.workflowSubStatus === 'perlu_revisi' ||
        doc.workflowSubStatus === 'revisi_kadep' ||
        doc.workflowSubStatus === 'revisi_kadiv' ||
        doc.workflowSubStatus === 'revisi_qr';
      monitoringCategoryLabel = isReturned ? 'Perlu Revisi Unit' : 'Baru Diajukan (Draft)';
      responsiblePic = doc.picInputName || doc.createdBy || `Kanit ${doc.unit}`;
      slaDays = isReturned ? 5 : null;
      targetSubTab = 'revisions';
      followUpReason = isReturned
        ? doc.workflowSubStatus === 'revisi_qr'
          ? 'Dikembalikan QR — perlu revisi dan pengajuan ulang'
          : doc.workflowSubStatus === 'revisi_kadiv'
          ? 'Dikembalikan Kadiv — perlu perbaikan dan pengajuan ulang'
          : 'Dikembalikan Kadep — perlu perbaikan oleh unit'
        : 'Draft unit belum dikirim ke proses persetujuan';
    } else if (doc.stage === 'kadep_review') {
      monitoringCategory = 'menunggu_approval';
      monitoringCategoryLabel =
        doc.workflowSubStatus === 'revisi_kadiv' ? 'Dikembalikan Kadiv ke Kadep' : 'Menunggu Kadep';
      responsiblePic = doc.assignedApproverUnit || `Kadep ${doc.unit}`;
      slaDays = 5;
      followUpReason =
        doc.workflowSubStatus === 'revisi_kadiv'
          ? 'Dikembalikan Kadiv ke Kadep — revisi atau teruskan ke Kanit'
          : `Menunggu persetujuan Kadep (${responsiblePic})`;
    } else if (doc.stage === 'kadiv_review') {
      monitoringCategory = 'menunggu_approval';
      monitoringCategoryLabel =
        doc.workflowSubStatus === 'revisi_qr' ? 'Dikembalikan QR ke Kadiv' : 'Menunggu Kadiv';
      responsiblePic = doc.assignedApproverUnit || `Kadiv ${doc.unit}`;
      slaDays = 5;
      followUpReason =
        doc.workflowSubStatus === 'revisi_qr'
          ? 'Dikembalikan QR ke Kadiv — revisi atau teruskan ke Kadep'
          : `Menunggu persetujuan Kadiv (${responsiblePic})`;
    } else if (doc.stage === 'qr_review') {
      monitoringCategory = 'sedang_review';
      monitoringCategoryLabel = 'Sedang Review QR';
      responsiblePic = doc.assignedReviewer || 'Departemen QR';
      slaDays = 5;
      followUpReason = 'Menunggu pemeriksaan standar & penomoran Departemen QR';
    } else if (doc.stage === 'ready_to_print') {
      monitoringCategory = 'menunggu_ttd';
      monitoringCategoryLabel = 'Menunggu Tanda Tangan';
      responsiblePic = doc.picInputName || doc.createdBy || `Kanit ${doc.unit}`;
      slaDays = 7;
      followUpReason = 'Cetak dokumen, lengkapi TTD basah, lalu unggah scan PDF';
    } else if (doc.stage === 'pending_verification') {
      monitoringCategory = 'menunggu_ttd';
      monitoringCategoryLabel = 'Menunggu Verifikasi TTD';
      responsiblePic = doc.assignedReviewer || 'Admin QR';
      slaDays = 3;
      followUpReason = 'Verifikasi scan PDF bertanda tangan & proses rilis QR';
    }

    const isOverdue = slaDays !== null && agingDays !== null && agingDays > slaDays;
    const overdueDays = isOverdue && slaDays !== null && agingDays !== null ? agingDays - slaDays : 0;
    const isNearSla =
      slaDays !== null && agingDays !== null && !isOverdue && agingDays >= Math.max(1, slaDays - 1);
    const isReturnedDraft =
      (doc.stage === 'draft' &&
        (doc.workflowSubStatus === 'perlu_revisi' ||
          doc.workflowSubStatus === 'revisi_kadep' ||
          doc.workflowSubStatus === 'revisi_kadiv' ||
          doc.workflowSubStatus === 'revisi_qr')) ||
      (doc.stage === 'kadep_review' && doc.workflowSubStatus === 'revisi_kadiv') ||
      (doc.stage === 'kadiv_review' && doc.workflowSubStatus === 'revisi_qr');

    const needsFollowUp =
      isOverdue || isNearSla || isReturnedDraft || doc.stage === 'ready_to_print';

    if (isOverdue) {
      followUpReason = `Melewati SLA ${slaDays} hari (+${overdueDays} hari) — tindak lanjut segera`;
    }

    const priority: ApprovalAgingItem['priority'] = isOverdue
      ? 'overdue'
      : needsFollowUp || (agingDays !== null && agingDays >= 3)
      ? 'high'
      : 'normal';

    return {
      docId: doc.id,
      docNumber: doc.docNumber,
      title: doc.title,
      category: doc.category,
      unit: doc.unit,
      stage: doc.stage,
      stageLabel: getWorkflowStageLabel(doc),
      workflowSubStatus: doc.workflowSubStatus,
      monitoringCategory,
      monitoringCategoryLabel,
      responsiblePic,
      submittedDate: doc.createdAt || '',
      stageEnteredAt: entry.timestamp,
      agingSource: entry.source,
      agingSourceLabel:
        entry.source === 'stage_timestamp'
          ? 'Sejak masuk tahap'
          : 'Sejak tgl pengajuan (fallback)',
      agingDays,
      slaDays,
      isOverdue,
      overdueDays,
      needsFollowUp,
      followUpReason,
      priority,
      targetSubTab,
    };
  });

  items.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    const aAge = a.agingDays ?? -1;
    const bAge = b.agingDays ?? -1;
    if (bAge !== aAge) return bAge - aAge;
    return a.title.localeCompare(b.title, 'id');
  });

  const validAges = items
    .map((i) => i.agingDays)
    .filter((d): d is number => d !== null);

  return {
    items,
    totalInProgress: items.length,
    counts: {
      baru_diajukan: items.filter((i) => i.monitoringCategory === 'baru_diajukan').length,
      sedang_review: items.filter((i) => i.monitoringCategory === 'sedang_review').length,
      menunggu_approval: items.filter((i) => i.monitoringCategory === 'menunggu_approval').length,
      menunggu_ttd: items.filter((i) => i.monitoringCategory === 'menunggu_ttd').length,
      overdue: items.filter((i) => i.isOverdue).length,
      needsFollowUp: items.filter((i) => i.needsFollowUp).length,
    },
    averageAgingDays:
      validAges.length > 0
        ? Math.round((validAges.reduce((acc, d) => acc + d, 0) / validAges.length) * 10) / 10
        : null,
  };
}

export type ExpiryTimelineBucket =
  | 'expired'
  | 'exp_1d'
  | 'exp_7d'
  | 'exp_14d'
  | 'exp_30d'
  | 'annual_review'
  | 'active';

export interface ExpiryTimelineItem {
  docId: string;
  docNumber: string;
  title: string;
  category: DocumentCategory;
  unit: HospitalUnit;
  issueDate: string;
  effectiveDate: string;
  expiryDate: string;
  nextAnnualReviewDate: string | null;
  lastReviewedAt: string;
  daysUntilExpiry: number | null;
  daysSinceLastReview: number | null;
  annualReviewDue: boolean;
  bucket: ExpiryTimelineBucket;
  bucketLabel: string;
  followUpStatus: string;
  /** Real elapsed % between effectiveDate and expiryDate; null when either date is missing */
  elapsedProgressPct: number | null;
}

export interface ExpiryTimelineSummary {
  items: ExpiryTimelineItem[];
  totalEvaluated: number;
  counts: Record<ExpiryTimelineBucket, number>;
}

function addOneYearIso(dateStr: string): string | null {
  const key = toWibDateKeyFromValue(dateStr);
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return null;
  const next = new Date(Date.UTC(y + 1, m - 1, d));
  return next.toISOString().slice(0, 10);
}

const TIMELINE_BUCKET_RANK: Record<ExpiryTimelineBucket, number> = {
  expired: 0,
  exp_1d: 1,
  exp_7d: 2,
  exp_14d: 3,
  exp_30d: 4,
  annual_review: 5,
  active: 6,
};

/**
 * Builds the Document Expiry Timeline from released controlled documents (`stage === 'evaluation'`)
 * using exact database dates (documentDate/createdAt, effectiveDate, expiryDate, lastReviewedAt).
 * Never fabricates expiry dates and strictly separates Expired vs Active-but-Annual-Review-Due.
 */
export function buildDocumentExpiryTimeline(
  documents: HospitalDocument[],
  referenceDate: Date = new Date()
): ExpiryTimelineSummary {
  const releasedDocs = documents.filter((doc) => doc.stage === 'evaluation');

  const items: ExpiryTimelineItem[] = releasedDocs.map((doc) => {
    const health = analyzeDocumentHealth(doc, referenceDate);
    const expiryKey = doc.expiryDate?.trim() ? toWibDateKeyFromValue(doc.expiryDate) : '';
    const effectiveKey = doc.effectiveDate?.trim() ? toWibDateKeyFromValue(doc.effectiveDate) : '';
    const lastReviewKey = doc.lastReviewedAt?.trim() ? toWibDateKeyFromValue(doc.lastReviewedAt) : '';

    const daysUntilExpiry = expiryKey ? health.daysUntilExpiry : null;
    const daysSinceLastReview = lastReviewKey ? health.daysSinceLastReview : null;
    const nextAnnualReviewDate = lastReviewKey ? addOneYearIso(lastReviewKey) : null;

    let bucket: ExpiryTimelineBucket = 'active';
    let bucketLabel = 'Aktif & Masih Berlaku';
    let followUpStatus = 'Aktif terkendali — pantau berkala';

    if (daysUntilExpiry !== null && daysUntilExpiry < 0) {
      bucket = 'expired';
      bucketLabel = 'Dokumen Expired';
      followUpStatus = 'Segera Revisi / Renewal atau Arsip Obsolete';
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= 1) {
      bucket = 'exp_1d';
      bucketLabel = 'Expired ≤ 1 Hari';
      followUpStatus = 'Prioritas Kritis — segera proses renewal hari ini';
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= 7) {
      bucket = 'exp_7d';
      bucketLabel = 'Expired ≤ 7 Hari';
      followUpStatus = 'Prioritas Tinggi — jadwalkan revisi & persetujuan segera';
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= 14) {
      bucket = 'exp_14d';
      bucketLabel = 'Expired ≤ 14 Hari';
      followUpStatus = 'Siapkan draf pembaruan dokumen bersama unit';
    } else if (daysUntilExpiry !== null && daysUntilExpiry <= 30) {
      bucket = 'exp_30d';
      bucketLabel = 'Expired ≤ 30 Hari';
      followUpStatus = 'Jadwalkan evaluasi & pengajuan renewal bulan ini';
    } else if (health.annualReviewDue) {
      bucket = 'annual_review';
      bucketLabel = 'Wajib Review Tahunan';
      followUpStatus = 'Masih berlaku, namun wajib evaluasi berkala ≥ 1 tahun';
    } else if (health.expiryWindow === 'H-3 Bulan' || health.expiryWindow === 'H-6 Bulan') {
      bucket = 'active';
      bucketLabel = 'Aktif & Masih Berlaku';
      followUpStatus = `Aktif (${health.expiryWindow}) — rencanakan evaluasi awal`;
    } else if (!expiryKey) {
      bucket = 'active';
      bucketLabel = 'Aktif & Masih Berlaku';
      followUpStatus = 'Tanggal expired belum ditetapkan di database';
    }

    let elapsedProgressPct: number | null = null;
    if (effectiveKey && expiryKey) {
      const totalSpanDays = diffInWibCalendarDays(expiryKey, new Date(`${effectiveKey}T05:00:00.000Z`));
      if (totalSpanDays > 0 && daysUntilExpiry !== null) {
        const elapsedDays = totalSpanDays - daysUntilExpiry;
        elapsedProgressPct = Math.min(100, Math.max(0, Math.round((elapsedDays / totalSpanDays) * 100)));
      }
    }

    const issueDate = doc.documentDate?.trim() || doc.spoData?.issueDate?.trim() || doc.createdAt || '';

    return {
      docId: doc.id,
      docNumber: doc.docNumber,
      title: doc.title,
      category: doc.category,
      unit: doc.unit,
      issueDate,
      effectiveDate: doc.effectiveDate || '',
      expiryDate: doc.expiryDate || '',
      nextAnnualReviewDate,
      lastReviewedAt: doc.lastReviewedAt || '',
      daysUntilExpiry,
      daysSinceLastReview,
      annualReviewDue: health.annualReviewDue,
      bucket,
      bucketLabel,
      followUpStatus,
      elapsedProgressPct,
    };
  });

  items.sort((a, b) => {
    const rankDiff = TIMELINE_BUCKET_RANK[a.bucket] - TIMELINE_BUCKET_RANK[b.bucket];
    if (rankDiff !== 0) return rankDiff;
    if (a.bucket === 'annual_review' && b.bucket === 'annual_review') {
      return (b.daysSinceLastReview ?? 0) - (a.daysSinceLastReview ?? 0);
    }
    const aDays = a.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER;
    const bDays = b.daysUntilExpiry ?? Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) return aDays - bDays;
    return a.title.localeCompare(b.title, 'id');
  });

  const counts: Record<ExpiryTimelineBucket, number> = {
    expired: 0,
    exp_1d: 0,
    exp_7d: 0,
    exp_14d: 0,
    exp_30d: 0,
    annual_review: 0,
    active: 0,
  };
  for (const item of items) {
    counts[item.bucket]++;
  }

  return {
    items,
    totalEvaluated: items.length,
    counts,
  };
}

export type ComplianceRankingPeriod = 'month' | '3months' | 'year';

export type ComplianceScoreBand = 'baik' | 'cukup' | 'rendah' | 'belum_ada_data';

export interface UnitComplianceRankingRow {
  unit: HospitalUnit;
  compositeScore: number | null;
  scoreBand: ComplianceScoreBand;
  scoreBandLabel: string;
  mandatoryPct: number | null;
  mandatoryCount: number;
  compliantCount: number;
  nonCompliantCount: number;
  reviewTimelinessPct: number;
  expiredCount: number;
  onTimeReviewCount: number;
  activeDocCount: number;
  accessCount: number;
  accessScore: number;
  avgResponseDays: number | null;
  responseSpeedScore: number;
  requirements: UnitComplianceRequirementDetail[];
  isEligibleForRanking: boolean;
}

export interface UnitComplianceRankingSummary {
  period: ComplianceRankingPeriod;
  periodLabel: string;
  eligibleRows: UnitComplianceRankingRow[];
  top5: UnitComplianceRankingRow[];
  bottom5: UnitComplianceRankingRow[];
  insufficientDataRows: UnitComplianceRankingRow[];
  allRows: UnitComplianceRankingRow[];
  totalMandatory: number;
  totalCompliant: number;
  totalNonCompliant: number;
  overallCompliancePct: number | null;
}

const RANKING_PERIOD_DAYS: Record<ComplianceRankingPeriod, number> = {
  month: 30,
  '3months': 90,
  year: 365,
};

const RANKING_PERIOD_LABELS: Record<ComplianceRankingPeriod, string> = {
  month: 'Bulan ini',
  '3months': '3 bulan terakhir',
  year: 'Tahun ini',
};

const MIN_MANDATORY_DOCS_FOR_RANKING = 3;

function scoreResponseSpeedDays(avgDays: number | null): number {
  if (avgDays === null) return 70; // Neutral baseline when unit has no recorded review turnaround yet
  if (avgDays <= 2) return 100;
  if (avgDays <= 5) return 85;
  if (avgDays <= 10) return 65;
  if (avgDays <= 14) return 45;
  return 25;
}

/**
 * Computes composite unit compliance ranking (0–100) for the selected time period:
 * - 40% Kepatuhan dokumen wajib STARKES (mandatoryPct)
 * - 30% Ketepatan review & tidak expired (reviewTimelinessPct)
 * - 20% Aktivitas akses dokumen dari Audit Log pada periode terpilih (accessScore)
 * - 10% Kecepatan menanggapi rata-rata hari review (responseSpeedScore)
 *
 * Units with fewer than 3 mandatory STARKES documents are excluded from Top 5 / Bottom 5
 * rankings and grouped into `insufficientDataRows` ("Belum ada data").
 */
export function buildUnitComplianceRanking(
  accreditation: AccreditationItem[],
  documents: HospitalDocument[],
  auditLogs: DocumentAuditEntry[],
  period: ComplianceRankingPeriod = 'month',
  referenceDate: Date = new Date(),
  scopedUnits: HospitalUnit[] = HOSPITAL_UNITS
): UnitComplianceRankingSummary {
  const base = buildUnitComplianceChartData(accreditation, documents, referenceDate, scopedUnits);
  const periodDays = RANKING_PERIOD_DAYS[period];
  const refMs = referenceDate.getTime();
  const cutoffMs = refMs - periodDays * 24 * 60 * 60 * 1000;

  // Pre-filter audit logs within the selected period window
  const periodLogs = auditLogs.filter((entry) => {
    const ts = toSortableEpochMs(entry.timestamp);
    return ts >= cutoffMs && ts <= refMs + 24 * 60 * 60 * 1000;
  });

  const allRows: UnitComplianceRankingRow[] = base.rows.map((baseRow) => {
    const unit = baseRow.unit;
    const unitDocs = documents.filter((d) => d.unit === unit && d.stage !== 'archived');
    const activeDocCount = unitDocs.length;

    // 1. Kepatuhan dokumen wajib STARKES (40%)
    const mandatoryPct = baseRow.compliancePct;
    const isEligibleForRanking =
      baseRow.mandatoryCount >= MIN_MANDATORY_DOCS_FOR_RANKING && mandatoryPct !== null;

    // 2. Ketepatan review & tidak expired (30%)
    let expiredCount = 0;
    let onTimeReviewCount = 0;
    for (const doc of unitDocs) {
      const health = analyzeDocumentHealth(doc, referenceDate);
      const isExpired = health.status === 'expired';
      if (isExpired) {
        expiredCount += 1;
      }
      if (!isExpired && !health.annualReviewDue) {
        onTimeReviewCount += 1;
      }
    }

    const reviewTimelinessPct =
      activeDocCount > 0
        ? Math.round((onTimeReviewCount / activeDocCount) * 100)
        : mandatoryPct ?? 0;

    // 3. Aktivitas akses dokumen dari Audit Log pada periode terpilih (20%)
    const unitPeriodLogs = periodLogs.filter((l) => l.docUnit === unit);
    const accessCount = unitPeriodLogs.length;
    const periodTargetFactor = period === 'month' ? 2 : period === '3months' ? 4 : 8;
    const accessBenchmark = Math.max(
      period === 'month' ? 4 : period === '3months' ? 8 : 14,
      activeDocCount * periodTargetFactor
    );
    const accessScore = Math.min(100, Math.round((accessCount / accessBenchmark) * 100));

    // 4. Kecepatan menanggapi (10%) — average turnaround days between stage transitions
    const periodTurnarounds: number[] = [];
    const fallbackTurnarounds: number[] = [];

    for (const doc of unitDocs) {
      const sortedHistory = [...doc.history]
        .filter((h) => toSortableEpochMs(h.timestamp) > 0)
        .sort((a, b) => toSortableEpochMs(a.timestamp) - toSortableEpochMs(b.timestamp));

      for (let i = 1; i < sortedHistory.length; i++) {
        const prevMs = toSortableEpochMs(sortedHistory[i - 1].timestamp);
        const currMs = toSortableEpochMs(sortedHistory[i].timestamp);
        if (currMs >= prevMs) {
          const deltaDays = Math.max(0, (currMs - prevMs) / (1000 * 60 * 60 * 24));
          if (deltaDays <= 180) {
            fallbackTurnarounds.push(deltaDays);
            if (currMs >= cutoffMs && currMs <= refMs + 24 * 60 * 60 * 1000) {
              periodTurnarounds.push(deltaDays);
            }
          }
        }
      }
    }

    const sampleTurnarounds =
      periodTurnarounds.length > 0 ? periodTurnarounds : fallbackTurnarounds;
    const avgResponseDays =
      sampleTurnarounds.length > 0
        ? Math.round(
            (sampleTurnarounds.reduce((sum, d) => sum + d, 0) / sampleTurnarounds.length) * 10
          ) / 10
        : null;
    const responseSpeedScore = scoreResponseSpeedDays(avgResponseDays);

    const compositeScore = isEligibleForRanking
      ? Math.round(
          (mandatoryPct ?? 0) * 0.4 +
            reviewTimelinessPct * 0.3 +
            accessScore * 0.2 +
            responseSpeedScore * 0.1
        )
      : null;

    const scoreBand: ComplianceScoreBand =
      compositeScore === null
        ? 'belum_ada_data'
        : compositeScore >= 90
        ? 'baik'
        : compositeScore >= 50
        ? 'cukup'
        : 'rendah';

    const scoreBandLabel =
      scoreBand === 'baik'
        ? 'Baik'
        : scoreBand === 'cukup'
        ? 'Cukup'
        : scoreBand === 'rendah'
        ? 'Rendah'
        : 'Belum ada data';

    return {
      unit,
      compositeScore,
      scoreBand,
      scoreBandLabel,
      mandatoryPct,
      mandatoryCount: baseRow.mandatoryCount,
      compliantCount: baseRow.compliantCount,
      nonCompliantCount: baseRow.nonCompliantCount,
      reviewTimelinessPct,
      expiredCount,
      onTimeReviewCount,
      activeDocCount,
      accessCount,
      accessScore,
      avgResponseDays,
      responseSpeedScore,
      requirements: baseRow.requirements,
      isEligibleForRanking,
    };
  });

  const eligibleRows = allRows
    .filter((row) => row.isEligibleForRanking && row.compositeScore !== null)
    .sort((a, b) => {
      const scoreDiff = (b.compositeScore ?? -1) - (a.compositeScore ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      const mandDiff = (b.mandatoryPct ?? -1) - (a.mandatoryPct ?? -1);
      if (mandDiff !== 0) return mandDiff;
      if (b.accessCount !== a.accessCount) return b.accessCount - a.accessCount;
      return a.unit.localeCompare(b.unit, 'id');
    });

  const top5 = eligibleRows.slice(0, 5);

  const bottom5 = [...eligibleRows]
    .sort((a, b) => {
      const scoreDiff = (a.compositeScore ?? 999) - (b.compositeScore ?? 999);
      if (scoreDiff !== 0) return scoreDiff;
      const mandDiff = (a.mandatoryPct ?? 999) - (b.mandatoryPct ?? 999);
      if (mandDiff !== 0) return mandDiff;
      return a.unit.localeCompare(b.unit, 'id');
    })
    .slice(0, 5);

  const insufficientDataRows = allRows
    .filter((row) => !row.isEligibleForRanking)
    .sort((a, b) => b.mandatoryCount - a.mandatoryCount || a.unit.localeCompare(b.unit, 'id'));

  return {
    period,
    periodLabel: RANKING_PERIOD_LABELS[period],
    eligibleRows,
    top5,
    bottom5,
    insufficientDataRows,
    allRows,
    totalMandatory: base.totalMandatory,
    totalCompliant: base.totalCompliant,
    totalNonCompliant: base.totalNonCompliant,
    overallCompliancePct: base.overallCompliancePct,
  };
}


