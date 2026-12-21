import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileText,
  History,
  Search,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAppStore } from '../context/AppStore';
import type {
  DocumentCategory,
  DocumentReviewOutcome,
  DocumentReviewRecord,
  DocumentReviewWorkflowStatus,
  HospitalDocument,
} from '../types/qr';
import {
  analyzeDocumentHealth,
  calculateThreeYearExpiryDate,
  getRegulationFolderLabel,
  isAnnualCycleCategory,
  isUnitInRoleScope,
  REGULATION_FOLDER_ORDER,
  resolveDisplayLastReviewDate,
} from '../utils/documentLogic';
import { areUnitsEquivalent, groupMasterUnitsByDivision } from '../data/masterData';
import {
  downloadReviewFormDocx,
  downloadReviewFormPdf,
} from '../utils/reviewFormGenerator';
import { formatWibDateOnly, formatWibDateTime, getWibDateKey, getWibParts } from '../utils/wibTime';
import { triggerFileDownloadFromDataUrl } from '../utils/spoGenerator';
import { useServerWibClock } from '../hooks/useServerWibClock';
import { EmbeddedPdfViewer } from './documents/EmbeddedPdfViewer';

type ReviewStatusKey =
  | 'perlu_review'
  | 'mendekati_jatuh_tempo'
  | 'review_selesai'
  | 'menunggu_pembaruan'
  | 'data_belum_lengkap';

type QrApprovalFilterKey =
  | 'ALL'
  | 'menunggu_approval_qr'
  | 'disetujui_qr'
  | 'perlu_tindak_lanjut';

interface EnrichedReviewRow {
  doc: HospitalDocument;
  health: ReturnType<typeof analyzeDocumentHealth>;
  reviewStatus: ReviewStatusKey;
  reviewStatusLabel: string;
  latestReview: DocumentReviewRecord | null;
  reviewWorkflowStatus: DocumentReviewWorkflowStatus | null;
  reviewYear: number | null;
  priorityRank: number;
}

const OUTCOME_LABELS: Record<DocumentReviewOutcome, string> = {
  tidak_perlu_perubahan: 'Dokumen masih berlaku/sesuai dengan regulasi',
  perlu_pembaruan: 'Dokumen sudah lebih dari 3 tahun',
  perlu_revisi: 'Dokumen ada perubahan',
};

const WORKFLOW_BADGE: Record<
  DocumentReviewWorkflowStatus,
  { label: string; className: string }
> = {
  menunggu_kadep_kadiv: {
    label: 'Tahap 2: Menunggu Approval QR',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  menunggu_approval_qr: {
    label: 'Tahap 2: Menunggu Approval QR',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  disetujui_qr: {
    label: 'Selesai · Disetujui QR',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  perlu_tindak_lanjut: {
    label: 'Perlu Tindak Lanjut',
    className: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

function formatReviewerRoleBadge(role?: string): string {
  if (role === 'kanit') return 'Kanit';
  if (role === 'kadep') return 'Kadep';
  if (role === 'kadiv') return 'Kadiv';
  if (role === 'admin_qr') return 'Admin QR';
  return 'Reviewer Unit';
}

export const ReviewDokumenView: React.FC = () => {
  const {
    visibleDocuments,
    currentUser,
    masterUnits,
    notificationSettings,
    focusedReviewDocId,
    clearFocusedReviewDoc,
    updateNotificationSettings,
    submitDocumentReview,
    approveDocumentReviewByQr,
    resolveQrReviewPdfBinary,
    openDocumentById,
    resolveDocBinary,
    resolveVaultBinaryByKey,
    addToast,
  } = useAppStore();

  const serverNow = useServerWibClock();
  const nearExpiryDays = notificationSettings?.nearExpiryDays ?? 90;
  const currentYear = getWibParts(serverNow).year;
  const todayWib = getWibDateKey(serverNow);

  const isAdminQr = currentUser?.role === 'admin_qr';
  const isDirektur = currentUser?.role === 'direktur';
  const isUnitReviewer =
    currentUser?.positionLevel !== 'staff' &&
    (currentUser?.role === 'kanit' ||
      currentUser?.role === 'kadep' ||
      currentUser?.role === 'kadiv');
  const canSeeAllUnits = isAdminQr || isDirektur;

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'ALL'>('ALL');
  const [reviewStatusFilter, setReviewStatusFilter] = useState<ReviewStatusKey | 'ALL'>('ALL');
  const [qrApprovalFilter, setQrApprovalFilter] = useState<QrApprovalFilterKey>('ALL');
  const [expiryFilter, setExpiryFilter] = useState<string>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');

  // Admin near-expiry days quick edit
  const [nearDaysDraft, setNearDaysDraft] = useState<string>(String(nearExpiryDays));
  const [showNearDaysConfig, setShowNearDaysConfig] = useState(false);

  // Execute Review Modal state (100% aligned with official MHKN Formulir Review Dokumen)
  const [reviewModalDoc, setReviewModalDoc] = useState<HospitalDocument | null>(null);
  const [reviewDate, setReviewDate] = useState(todayWib);
  const [revisionLabel, setRevisionLabel] = useState('');
  const [outcome, setOutcome] = useState<DocumentReviewOutcome>('tidak_perlu_perubahan');
  const [changeDescription, setChangeDescription] = useState('');
  const [reviewerName, setReviewerName] = useState(currentUser?.name ?? '');
  const [reviewerTitle, setReviewerTitle] = useState(currentUser?.title ?? '');
  const [functionalUnit, setFunctionalUnit] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);

  // Detail & QR Approval Review Modal
  const [detailModalDocId, setDetailModalDocId] = useState<string | null>(null);
  const [qrFollowUpNote, setQrFollowUpNote] = useState('');
  const [previewAttachment, setPreviewAttachment] = useState<{
    fileName: string;
    dataUrl: string;
    isPdf: boolean;
  } | null>(null);

  // History modal
  const [historyModalDoc, setHistoryModalDoc] = useState<HospitalDocument | null>(null);

  // Categorized unit dropdown groups synced to 5 official categories
  const categorizedUnitGroups = useMemo(() => {
    const groups = groupMasterUnitsByDivision(masterUnits);
    return groups
      .map((g) => ({
        division: g.division,
        units: g.units.filter(
          (u) => !currentUser || canSeeAllUnits || isUnitInRoleScope(currentUser, u.name, masterUnits)
        ),
      }))
      .filter((g) => g.units.length > 0);
  }, [masterUnits, currentUser, canSeeAllUnits]);

  // Scope documents to active released docs within role authority
  const scopedReleasedDocs = useMemo(() => {
    return visibleDocuments.filter((doc) => {
      if (doc.stage !== 'evaluation') return false;
      if (!currentUser) return false;
      if (canSeeAllUnits) return true;
      return isUnitInRoleScope(currentUser, doc.unit, masterUnits);
    });
  }, [visibleDocuments, currentUser, canSeeAllUnits, masterUnits]);

  const detailModalDoc = useMemo(
    () => (detailModalDocId ? scopedReleasedDocs.find((d) => d.id === detailModalDocId) ?? null : null),
    [detailModalDocId, scopedReleasedDocs]
  );

  const enrichedRows: EnrichedReviewRow[] = useMemo(() => {
    return scopedReleasedDocs
      .map((doc) => {
        const health = analyzeDocumentHealth(doc, serverNow, nearExpiryDays);
        const historyList = doc.reviewHistory ?? [];
        const latestReview = historyList.length > 0 ? historyList[0] : null;
        const rawWorkflowStatus: DocumentReviewWorkflowStatus | null = latestReview
          ? latestReview.workflowStatus ??
            (latestReview.qrDecision === 'approved'
              ? 'disetujui_qr'
              : latestReview.qrDecision === 'follow_up'
              ? 'perlu_tindak_lanjut'
              : latestReview.reviewerRole === 'admin_qr'
              ? 'disetujui_qr'
              : 'menunggu_approval_qr')
          : null;
        // Normalize any legacy `menunggu_kadep_kadiv` directly into `menunggu_approval_qr` (2-stage workflow)
        const reviewWorkflowStatus: DocumentReviewWorkflowStatus | null =
          rawWorkflowStatus === 'menunggu_kadep_kadiv' ? 'menunggu_approval_qr' : rawWorkflowStatus;

        const latestReviewYear = latestReview
          ? latestReview.reviewYear
          : doc.lastReviewedAt
          ? Number(doc.lastReviewedAt.slice(0, 4)) || null
          : null;

        let reviewStatus: ReviewStatusKey = 'review_selesai';
        let reviewStatusLabel = 'Review Selesai';
        let priorityRank = 4;

        if (health.missingEffectiveDate) {
          reviewStatus = 'data_belum_lengkap';
          reviewStatusLabel = 'Data Belum Lengkap';
          priorityRank = 2;
        } else if (health.isAnnualDocument) {
          if (health.annualRenewalDue) {
            reviewStatus = 'menunggu_pembaruan';
            reviewStatusLabel = `Menunggu Pembaruan ${currentYear}`;
            priorityRank = 1;
          } else {
            reviewStatus = 'review_selesai';
            reviewStatusLabel = `Aktif Tahun ${health.documentYear ?? currentYear}`;
            priorityRank = 5;
          }
        } else if (health.status === 'expired') {
          reviewStatus = 'perlu_review';
          reviewStatusLabel = 'Perlu Review (Expired)';
          priorityRank = 0;
        } else if (health.status === 'mendekati_expired') {
          reviewStatus = 'perlu_review';
          reviewStatusLabel = 'Prioritas Review (Mendekati Expired)';
          priorityRank = 1;
        } else if (
          health.annualReviewDue ||
          (health.daysUntilNextReview !== null && health.daysUntilNextReview <= 0)
        ) {
          reviewStatus = 'perlu_review';
          reviewStatusLabel = 'Perlu Review Tahunan';
          priorityRank = 2;
        } else if (health.daysUntilNextReview !== null && health.daysUntilNextReview <= 60) {
          reviewStatus = 'mendekati_jatuh_tempo';
          reviewStatusLabel = `Mendekati Jatuh Tempo (H-${health.daysUntilNextReview})`;
          priorityRank = 3;
        } else {
          reviewStatus = 'review_selesai';
          reviewStatusLabel = 'Review Selesai';
          priorityRank = 4;
        }

        // Prioritize pending QR approval items at top for Admin QR
        if (isAdminQr && reviewWorkflowStatus === 'menunggu_approval_qr') {
          priorityRank = -1;
        }

        return {
          doc,
          health,
          reviewStatus,
          reviewStatusLabel,
          latestReview,
          reviewWorkflowStatus,
          reviewYear: latestReviewYear ?? health.documentYear,
          priorityRank,
        };
      })
      .sort((a, b) => {
        if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
        return a.health.daysUntilExpiry - b.health.daysUntilExpiry;
      });
  }, [scopedReleasedDocs, serverNow, nearExpiryDays, currentYear, isAdminQr]);

  // Auto-open the target document when navigated from a Review / Expiry notification!
  useEffect(() => {
    if (!focusedReviewDocId) return;
    const targetDoc = scopedReleasedDocs.find((d) => d.id === focusedReviewDocId);
    if (targetDoc) {
      const latest = targetDoc.reviewHistory?.[0];
      const wfStatus = latest?.workflowStatus;
      if (isAdminQr || wfStatus === 'menunggu_approval_qr' || wfStatus === 'menunggu_kadep_kadiv') {
        setDetailModalDocId(targetDoc.id);
      } else if (!isDirektur) {
        setReviewModalDoc(targetDoc);
        setReviewDate(todayWib);
        setRevisionLabel(
          targetDoc.kebijakanData?.revisionNumber ||
            targetDoc.spoData?.revisionNumber ||
            targetDoc.version ||
            '00'
        );
        setOutcome('tidak_perlu_perubahan');
        setChangeDescription('');
        setReviewerName(currentUser?.name ?? '');
        setReviewerTitle(currentUser?.title ?? '');
        setFunctionalUnit(targetDoc.unit || currentUser?.unit || '');
        setFormError(null);
      } else {
        setDetailModalDocId(targetDoc.id);
      }
      setSearchQuery(targetDoc.docNumber || targetDoc.title);
    }
    clearFocusedReviewDoc();
  }, [focusedReviewDocId, scopedReleasedDocs, isAdminQr, isDirektur, todayWib, currentUser, clearFocusedReviewDoc]);

  const summary = useMemo(() => {
    let perluReview = 0;
    let mendekatiJatuhTempo = 0;
    let reviewSelesai = 0;
    let mendekatiExpired = 0;
    let expired = 0;
    let menungguApprovalQr = 0;
    let sudahDisetujuiQr = 0;
    let perluTindakLanjut = 0;

    for (const row of enrichedRows) {
      if (row.reviewStatus === 'perlu_review' || row.reviewStatus === 'menunggu_pembaruan') {
        perluReview += 1;
      } else if (row.reviewStatus === 'mendekati_jatuh_tempo') {
        mendekatiJatuhTempo += 1;
      } else if (row.reviewStatus === 'review_selesai') {
        reviewSelesai += 1;
      }
      if (row.health.status === 'mendekati_expired') mendekatiExpired += 1;
      if (row.health.status === 'expired') expired += 1;

      if (row.reviewWorkflowStatus === 'menunggu_approval_qr') menungguApprovalQr += 1;
      if (row.reviewWorkflowStatus === 'disetujui_qr') sudahDisetujuiQr += 1;
      if (row.reviewWorkflowStatus === 'perlu_tindak_lanjut') perluTindakLanjut += 1;
    }

    return {
      perluReview,
      mendekatiJatuhTempo,
      reviewSelesai,
      mendekatiExpired,
      expired,
      menungguApprovalQr,
      sudahDisetujuiQr,
      perluTindakLanjut,
    };
  }, [enrichedRows]);

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1, currentYear + 1]);
    enrichedRows.forEach((r) => {
      if (r.reviewYear) years.add(r.reviewYear);
      if (r.health.nextReviewDate) {
        const y = Number(r.health.nextReviewDate.slice(0, 4));
        if (y) years.add(y);
      }
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [enrichedRows, currentYear]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedRows.filter((row) => {
      if (unitFilter !== 'ALL' && !areUnitsEquivalent(row.doc.unit, unitFilter, masterUnits)) {
        return false;
      }
      if (categoryFilter !== 'ALL' && row.doc.category !== categoryFilter) {
        return false;
      }
      if (reviewStatusFilter !== 'ALL' && row.reviewStatus !== reviewStatusFilter) {
        return false;
      }
      if (qrApprovalFilter !== 'ALL' && row.reviewWorkflowStatus !== qrApprovalFilter) {
        return false;
      }
      if (expiryFilter !== 'ALL') {
        if (expiryFilter === 'siklus_tahunan' && !row.health.isAnnualDocument) return false;
        if (expiryFilter !== 'siklus_tahunan' && row.health.status !== expiryFilter) return false;
      }
      if (yearFilter !== 'ALL') {
        const targetYr = Number(yearFilter);
        const matchesLast = row.reviewYear === targetYr;
        const matchesNext = row.health.nextReviewDate?.startsWith(String(targetYr));
        if (!matchesLast && !matchesNext) return false;
      }
      if (q) {
        const hay = `${row.doc.docNumber} ${row.doc.title} ${row.doc.unit} ${row.doc.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    enrichedRows,
    unitFilter,
    categoryFilter,
    reviewStatusFilter,
    qrApprovalFilter,
    expiryFilter,
    yearFilter,
    searchQuery,
    masterUnits,
  ]);

  const openExecuteReview = (doc: HospitalDocument) => {
    setReviewModalDoc(doc);
    setReviewDate(todayWib);
    setRevisionLabel(
      doc.kebijakanData?.revisionNumber || doc.spoData?.revisionNumber || doc.version || '00'
    );
    setOutcome('tidak_perlu_perubahan');
    setChangeDescription('');
    setReviewerName(currentUser?.name ?? '');
    setReviewerTitle(currentUser?.title ?? '');
    setFunctionalUnit(doc.unit || currentUser?.unit || '');
    setFormError(null);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewModalDoc) return;
    setFormError(null);

    if (!reviewerName.trim() || !reviewerTitle.trim()) {
      setFormError('Nama terang reviewer dan jabatan wajib diisi.');
      return;
    }

    setSubmitting(true);
    const res = await submitDocumentReview({
      docId: reviewModalDoc.id,
      reviewDate: reviewDate || todayWib,
      revisionLabel: revisionLabel.trim() || undefined,
      functionalUnit: functionalUnit || reviewModalDoc.unit,
      outcome,
      changeDescription: outcome === 'perlu_revisi' ? changeDescription.trim() || undefined : undefined,
      reviewerName,
      reviewerTitle,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error || 'Gagal menyimpan review dokumen.');
      return;
    }
    setReviewModalDoc(null);
  };

  const handlePreviewQrReviewPdf = async (doc: HospitalDocument, review: DocumentReviewRecord) => {
    if (!isAdminQr) return;
    const pdfName =
      review.approvedPdfFileName ||
      review.formFileName ||
      `Hasil_Review_${(doc.docNumber || doc.title).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 42)}.pdf`;
    const dataUrl = await resolveQrReviewPdfBinary(
      review.approvedPdfServerId || review.id,
      review.approvedPdfVaultKey || review.formVaultKey
    );
    if (dataUrl) {
      setPreviewAttachment({ fileName: pdfName, dataUrl, isPdf: true });
      return;
    }
    await downloadReviewFormPdf(doc, review);
  };

  const handleDownloadQrReviewPdf = async (doc: HospitalDocument, review: DocumentReviewRecord) => {
    if (!isAdminQr) return;
    const pdfName =
      review.approvedPdfFileName ||
      review.formFileName ||
      `Hasil_Review_${(doc.docNumber || doc.title).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 42)}.pdf`;
    const dataUrl = await resolveQrReviewPdfBinary(
      review.approvedPdfServerId || review.id,
      review.approvedPdfVaultKey || review.formVaultKey
    );
    if (dataUrl) {
      triggerFileDownloadFromDataUrl(dataUrl, pdfName);
      return;
    }
    await downloadReviewFormPdf(doc, review);
  };

  const handleDownloadVaultAttachment = async (vaultKey: string | undefined, fileName: string) => {
    if (!isAdminQr) return;
    if (!vaultKey) {
      addToast({ type: 'warning', title: 'Berkas Tidak Ditemukan', description: 'Lampiran tidak tersedia di penyimpanan.' });
      return;
    }
    const dataUrl = await resolveVaultBinaryByKey(vaultKey);
    if (!dataUrl) {
      addToast({ type: 'warning', title: 'Berkas Tidak Ditemukan', description: 'File belum tersimpan di brankas lokal perangkat ini.' });
      return;
    }
    triggerFileDownloadFromDataUrl(dataUrl, fileName);
  };

  const handlePreviewVaultAttachment = async (vaultKey: string | undefined, fileName: string) => {
    if (!isAdminQr) return;
    if (!vaultKey) {
      addToast({ type: 'warning', title: 'Berkas Tidak Ditemukan', description: 'Lampiran tidak tersedia di penyimpanan.' });
      return;
    }
    const dataUrl = await resolveVaultBinaryByKey(vaultKey);
    if (!dataUrl) {
      addToast({ type: 'warning', title: 'Berkas Tidak Ditemukan', description: 'File belum tersimpan di brankas lokal perangkat ini.' });
      return;
    }
    const isPdf = /\.pdf$/i.test(fileName) || dataUrl.startsWith('data:application/pdf');
    setPreviewAttachment({ fileName, dataUrl, isPdf });
  };

  const handleDownloadOriginalPdf = async (doc: HospitalDocument) => {
    const slots: Array<'post_cc_pdf' | 'signed_pdf' | 'draft_pdf'> = [
      'post_cc_pdf',
      'signed_pdf',
      'draft_pdf',
    ];
    let dataUrl: string | null = null;
    for (const slot of slots) {
      const candidate = await resolveDocBinary(doc.id, slot);
      if (candidate) {
        dataUrl = candidate;
        break;
      }
    }
    if (!dataUrl && doc.legacyPdfVaultKey) {
      dataUrl = await resolveVaultBinaryByKey(doc.legacyPdfVaultKey);
    }
    if (!dataUrl) {
      dataUrl =
        doc.postCcPdfBase64 || doc.signedPdfBase64 || doc.pdfFileBase64 || doc.uploadedPdfBase64 || null;
    }
    if (!dataUrl) {
      addToast({
        type: 'warning',
        title: 'PDF Asli Tidak Tersedia',
        description: 'File PDF asli belum terunggah di brankas perangkat ini.',
      });
      return;
    }
    const fileName =
      doc.postCcPdfFileName ||
      doc.signedPdfFileName ||
      doc.pdfFileName ||
      `${doc.title.replace(/[^a-zA-Z0-9]+/g, '_')}.pdf`;
    triggerFileDownloadFromDataUrl(dataUrl, fileName);
  };

  const handleDownloadOriginalWord = async (doc: HospitalDocument) => {
    const slots: Array<'post_cc_word' | 'final_word' | 'draft_word'> = [
      'post_cc_word',
      'final_word',
      'draft_word',
    ];
    let dataUrl: string | null = null;
    for (const slot of slots) {
      const candidate = await resolveDocBinary(doc.id, slot);
      if (candidate) {
        dataUrl = candidate;
        break;
      }
    }
    if (!dataUrl) {
      dataUrl = doc.postCcWordBase64 || doc.finalWordBase64 || doc.wordFileBase64 || null;
    }
    if (!dataUrl) {
      addToast({
        type: 'warning',
        title: 'File Word Tidak Tersedia',
        description: 'Dokumen ini belum memiliki file Word (.doc/.docx) tersimpan.',
      });
      return;
    }
    const fileName =
      doc.postCcWordFileName ||
      doc.finalWordFileName ||
      doc.wordFileName ||
      `${doc.title.replace(/[^a-zA-Z0-9]+/g, '_')}.docx`;
    triggerFileDownloadFromDataUrl(dataUrl, fileName);
  };

  const handleQrApprovalDecision = (
    doc: HospitalDocument,
    review: DocumentReviewRecord,
    decision: 'approved' | 'follow_up'
  ) => {
    const res = approveDocumentReviewByQr({
      docId: doc.id,
      reviewId: review.id,
      decision,
      followUpNote: decision === 'follow_up' ? qrFollowUpNote : undefined,
    });
    if (res.ok) {
      setQrFollowUpNote('');
    }
  };

  const handleSaveNearDays = () => {
    const parsed = Number(nearDaysDraft);
    if (!Number.isFinite(parsed) || parsed < 7 || parsed > 365) {
      addToast({ type: 'warning', title: 'Nilai Tidak Valid', description: 'Masukkan angka antara 7 sampai 365 hari.' });
      return;
    }
    const res = updateNotificationSettings({ nearExpiryDays: parsed });
    if (res.ok) {
      setShowNearDaysConfig(false);
    }
  };

  const stageSubmissionTitle = isUnitReviewer
    ? `Tahap 1 – Review Unit (${formatReviewerRoleBadge(currentUser?.role)}) → Langsung ke Approval QR`
    : 'Tahap 2 – Review & Approval QR';

  return (
    <div className="space-y-6">
      {/* Header Banner — Deep Blue Corporate to Teal */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#0B2D72] via-[#0B5A8E] to-[#0E8D9B] p-6 text-white shadow-lg">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm border border-white/25">
              <ClipboardCheck className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">Review Dokumen &amp; Approval QR</h1>
              <p className="mt-1 text-sm text-sky-100 max-w-2xl">
                Alur 2 Tahap: Tahap 1 Review Unit (Kanit / Kadep / Kadiv) → Tahap 2 Approval QR → Selesai (Status ditetapkan berdasarkan Tanggal Efektif +3 Tahun).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUser?.role !== 'kanit' &&
              currentUser?.role !== 'kadep' &&
              currentUser?.role !== 'kadiv' && (
                <>
                  <button
                    type="button"
                    onClick={() => void downloadReviewFormDocx()}
                    className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-[#0B2D72] shadow-sm hover:bg-sky-50 transition"
                  >
                    <Download className="h-4 w-4" />
                    Unduh Formulir Resmi (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadReviewFormPdf()}
                    className="inline-flex items-center gap-2 rounded-xl bg-white/15 border border-white/30 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25 transition"
                  >
                    <FileText className="h-4 w-4" />
                    Unduh Formulir (.pdf)
                  </button>
                </>
              )}
            {isAdminQr && (
              <button
                type="button"
                onClick={() => {
                  setNearDaysDraft(String(nearExpiryDays));
                  setShowNearDaysConfig((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900/25 border border-white/25 px-3 py-2 text-xs font-medium text-white hover:bg-slate-900/40 transition"
              >
                <Settings2 className="h-4 w-4" />
                Batas Mendekati Expired: H-{nearExpiryDays} Hari
              </button>
            )}
          </div>
        </div>

        {isAdminQr && showNearDaysConfig && (
          <div className="relative z-10 mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-white/15 p-3 border border-white/25 backdrop-blur-sm">
            <span className="text-xs font-semibold">
              Atur Periode Peringatan Mendekati Expired (hari sebelum Tanggal Expired):
            </span>
            <input
              type="number"
              min={7}
              max={365}
              value={nearDaysDraft}
              onChange={(e) => setNearDaysDraft(e.target.value)}
              className="w-24 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none"
            />
            <span className="text-xs text-sky-100">hari (default: 90 hari)</span>
            <button
              type="button"
              onClick={handleSaveNearDays}
              className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-600 transition"
            >
              Simpan Pengaturan
            </button>
            <button
              type="button"
              onClick={() => setShowNearDaysConfig(false)}
              className="rounded-lg bg-white/20 px-2.5 py-1 text-xs text-white hover:bg-white/30"
            >
              Batal
            </button>
          </div>
        )}
      </div>

      {/* Tahap 2: Monitoring Bar Approval Review QR (2-Stage Workflow Drill-down) */}
      <div className="rounded-2xl border border-[#D4E4F4] bg-[#F7FBFF] p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#0065A4]" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0B2D72]">
              {isAdminQr
                ? 'Monitoring Approval Review Dokumen (QR)'
                : 'Monitoring Alur 2 Tahap: Review Unit (Kanit / Kadep / Kadiv) → Approval QR'}
            </h2>
          </div>
          {qrApprovalFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setQrApprovalFilter('ALL')}
              className="text-xs font-semibold text-[#0065A4] hover:underline"
            >
              Tampilkan Semua Status Alur
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={() =>
              setQrApprovalFilter((prev) =>
                prev === 'menunggu_approval_qr' ? 'ALL' : 'menunggu_approval_qr'
              )
            }
            className={`text-left rounded-xl border p-3.5 transition ${
              qrApprovalFilter === 'menunggu_approval_qr'
                ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-400/40'
                : 'border-amber-200 bg-white hover:bg-amber-50/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-800">Menunggu Approval QR</span>
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-amber-700 tabular-nums">
              {summary.menungguApprovalQr}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Tahap 1 Review Unit selesai · siap disetujui Departemen QR
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              setQrApprovalFilter((prev) => (prev === 'disetujui_qr' ? 'ALL' : 'disetujui_qr'))
            }
            className={`text-left rounded-xl border p-3.5 transition ${
              qrApprovalFilter === 'disetujui_qr'
                ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-400/40'
                : 'border-emerald-200 bg-white hover:bg-emerald-50/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-800">Sudah Disetujui QR</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-emerald-700 tabular-nums">
              {summary.sudahDisetujuiQr}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Selesai · status dokumen sesuai Tanggal Efektif
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              setQrApprovalFilter((prev) =>
                prev === 'perlu_tindak_lanjut' ? 'ALL' : 'perlu_tindak_lanjut'
              )
            }
            className={`text-left rounded-xl border p-3.5 transition ${
              qrApprovalFilter === 'perlu_tindak_lanjut'
                ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-400/40'
                : 'border-rose-200 bg-white hover:bg-rose-50/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-rose-800">Perlu Tindak Lanjut</span>
              <AlertTriangle className="h-4 w-4 text-rose-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-rose-700 tabular-nums">
              {summary.perluTindakLanjut}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Dikembalikan QR untuk tindak lanjut unit terkait
            </p>
          </button>
        </div>
      </div>

      {/* 5 Summary Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Dokumen Perlu Review</span>
            <ClipboardCheck className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{summary.perluReview}</p>
          <p className="mt-0.5 text-[11px] text-amber-700">Prioritas review tahunan &amp; pembaruan</p>
        </div>

        <div className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Review Mendekati Jatuh Tempo</span>
            <CalendarClock className="h-4 w-4 text-sky-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{summary.mendekatiJatuhTempo}</p>
          <p className="mt-0.5 text-[11px] text-sky-700">Jadwal review ≤ 60 hari ke depan</p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Review Selesai</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{summary.reviewSelesai}</p>
          <p className="mt-0.5 text-[11px] text-emerald-700">Terkendali &amp; masih dalam jadwal</p>
        </div>

        <div className="rounded-2xl border border-orange-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Dokumen Mendekati Expired</span>
            <Clock className="h-4 w-4 text-orange-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{summary.mendekatiExpired}</p>
          <p className="mt-0.5 text-[11px] text-orange-700">Dalam batas H-{nearExpiryDays} hari</p>
        </div>

        <div className="rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Dokumen Expired</span>
            <AlertTriangle className="h-4 w-4 text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{summary.expired}</p>
          <p className="mt-0.5 text-[11px] text-rose-600">Melewati Tanggal Efektif + 3 Tahun</p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nomor dokumen, judul, atau unit..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
          >
            <option value="ALL">{canSeeAllUnits ? 'Semua Unit (5 Kategori)' : 'Semua Unit Wewenang'}</option>
            {categorizedUnitGroups.map((group) => (
              <optgroup key={group.division} label={group.division}>
                {group.units.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as DocumentCategory | 'ALL')}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
          >
            <option value="ALL">Semua Jenis Dokumen</option>
            {REGULATION_FOLDER_ORDER.map((cat) => (
              <option key={cat} value={cat}>
                {getRegulationFolderLabel(cat)}
              </option>
            ))}
          </select>

          <select
            value={reviewStatusFilter}
            onChange={(e) => setReviewStatusFilter(e.target.value as ReviewStatusKey | 'ALL')}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
          >
            <option value="ALL">Semua Status Review</option>
            <option value="perlu_review">Perlu Review</option>
            <option value="mendekati_jatuh_tempo">Mendekati Jatuh Tempo</option>
            <option value="review_selesai">Review Selesai</option>
            <option value="menunggu_pembaruan">Menunggu Pembaruan Tahunan</option>
            <option value="data_belum_lengkap">Data Belum Lengkap</option>
          </select>

          <div className="flex gap-2">
            <select
              value={expiryFilter}
              onChange={(e) => setExpiryFilter(e.target.value)}
              className="w-1/2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
            >
              <option value="ALL">Status Expired</option>
              <option value="berlaku">Berlaku</option>
              <option value="mendekati_expired">Mendekati Expired</option>
              <option value="expired">Expired</option>
              <option value="siklus_tahunan">Siklus Tahunan</option>
              <option value="data_belum_lengkap">Data Belum Lengkap</option>
            </select>
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-1/2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:bg-white focus:outline-none"
            >
              <option value="ALL">Tahun Review</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <div className="text-xs font-semibold text-slate-700">
            Menampilkan <span className="text-[#0B2D72]">{filteredRows.length}</span> dari{' '}
            {enrichedRows.length} dokumen aktif dalam wewenang Anda
          </div>
          <div className="text-[11px] text-slate-500">
            Aturan Status: <span className="font-semibold text-slate-700">Tanggal Efektif + 3 Tahun</span> (≤ 3 Tahun = BERLAKU · &gt; 3 Tahun = EXPIRED)
          </div>
        </div>

        <div className="flex items-center justify-end gap-1.5 border-b border-slate-100 bg-slate-50/50 px-4 py-1.5">
          <button
            type="button"
            onClick={() => tableScrollRef.current?.scrollBy({ left: -280, behavior: 'smooth' })}
            aria-label="Geser tabel ke kiri"
            title="Geser tabel ke kiri"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => tableScrollRef.current?.scrollBy({ left: 280, behavior: 'smooth' })}
            aria-label="Geser tabel ke kanan"
            title="Geser tabel ke kanan"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div ref={tableScrollRef} className="overflow-x-auto">
          <table className="w-full min-w-[1260px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <th className="px-4 py-3">Nomor Dokumen</th>
                <th className="sticky left-0 z-[2] w-[260px] min-w-[260px] max-w-[260px] bg-slate-50 px-4 py-3">Judul Dokumen</th>
                <th className="sticky left-[260px] z-[2] min-w-[120px] bg-slate-50 px-3 py-3 shadow-[inset_-1px_0_0_0_#e2e8f0,4px_0_8px_-4px_rgba(15,23,42,0.08)]">Unit</th>
                <th className="px-3 py-3">Jenis</th>
                <th className="px-3 py-3">Tgl Efektif</th>
                <th className="px-3 py-3">Review Terakhir</th>
                <th className="px-3 py-3">Tanggal Expired</th>
                <th className="px-3 py-3">Alur Approval Review</th>
                <th className="px-3 py-3">Status Review</th>
                <th className="px-3 py-3">Status Dokumen</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-sm text-slate-500">
                    Tidak ada dokumen yang cocok dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                filteredRows.map(
                  ({ doc, health, reviewStatus, reviewStatusLabel, latestReview, reviewWorkflowStatus }) => {
                    const isAnnual = isAnnualCycleCategory(doc.category);
                    const reviewCount = doc.reviewHistory?.length ?? 0;

                    const docStatusBadgeClass =
                      health.status === 'expired'
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : health.status === 'mendekati_expired' ||
                          health.status === 'data_belum_lengkap' ||
                          health.status === 'menunggu_pembaruan'
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200';

                    const reviewBadgeClass =
                      reviewStatus === 'perlu_review' || reviewStatus === 'menunggu_pembaruan'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : reviewStatus === 'mendekati_jatuh_tempo' || reviewStatus === 'data_belum_lengkap'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200';

                    const wfMeta = reviewWorkflowStatus ? WORKFLOW_BADGE[reviewWorkflowStatus] : null;
                    const needsQrAction = isAdminQr && reviewWorkflowStatus === 'menunggu_approval_qr';

                    return (
                      <tr key={doc.id} className="group bg-white hover:bg-sky-50/40 transition-colors">
                        <td className="px-4 py-3 font-mono text-[11px] font-semibold text-slate-800">
                          {isAnnual ? (
                            <span className="text-slate-400 italic">
                              Tanpa Nomor ({health.documentYear ?? '-'})
                            </span>
                          ) : (
                            doc.docNumber || <span className="text-amber-600">Belum Bernomor</span>
                          )}
                        </td>
                        <td className="sticky left-0 z-[1] w-[260px] min-w-[260px] max-w-[260px] bg-white group-hover:bg-[#f9fdff] transition-colors px-4 py-3">
                          <div className="font-semibold text-slate-900 break-words">{doc.title}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Versi {doc.version}
                            {reviewCount > 0 ? ` · ${reviewCount} riwayat review` : ''}
                          </div>
                        </td>
                        <td className="sticky left-[260px] z-[1] min-w-[120px] bg-white group-hover:bg-[#f9fdff] transition-colors px-3 py-3 font-medium text-slate-700 shadow-[inset_-1px_0_0_0_#e2e8f0,4px_0_8px_-4px_rgba(15,23,42,0.08)]">{doc.unit}</td>
                        <td className="px-3 py-3 text-slate-700">{getRegulationFolderLabel(doc.category)}</td>
                        <td className="px-3 py-3 whitespace-nowrap text-slate-700">
                          {doc.effectiveDate ? (
                            formatWibDateOnly(doc.effectiveDate)
                          ) : (
                            <span className="font-semibold text-amber-700">Belum Diisi</span>
                          )}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap text-slate-700">
                          {(() => {
                            const displayLastReview = resolveDisplayLastReviewDate(doc);
                            return displayLastReview ? formatWibDateOnly(displayLastReview) : '-';
                          })()}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap font-medium text-slate-800">
                          {isAnnual
                            ? 'Siklus Tahunan'
                            : health.effectiveExpiryDate
                            ? formatWibDateOnly(health.effectiveExpiryDate)
                            : '-'}
                        </td>
                        <td className="px-3 py-3">
                          {wfMeta ? (
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${wfMeta.className}`}
                            >
                              {wfMeta.label}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Belum diajukan</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${reviewBadgeClass}`}
                          >
                            {reviewStatusLabel}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${docStatusBadgeClass}`}
                          >
                            {health.statusLabel}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {needsQrAction ? (
                              <button
                                type="button"
                                onClick={() => setDetailModalDocId(doc.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700 transition"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Approval QR
                              </button>
                            ) : !isDirektur ? (
                              <button
                                type="button"
                                onClick={() => openExecuteReview(doc)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0B2D72] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0B5A8E] transition"
                              >
                                <FileCheck2 className="h-3.5 w-3.5" />
                                Review
                              </button>
                            ) : null}

                            <button
                              type="button"
                              onClick={() => setDetailModalDocId(doc.id)}
                              title="Detail Review, Preview PDF/Word & Approval QR"
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#005B94] hover:bg-sky-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Detail
                            </button>

                            {isAdminQr && reviewWorkflowStatus === 'disetujui_qr' && latestReview && (
                              <button
                                type="button"
                                onClick={() => void handleDownloadQrReviewPdf(doc, latestReview)}
                                title="Unduh output Formulir Review yang telah disetujui QR (.pdf)"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Form
                              </button>
                            )}

                            {reviewCount > 0 && (
                              <button
                                type="button"
                                onClick={() => setHistoryModalDoc(doc)}
                                title="Riwayat Review"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                <History className="h-3.5 w-3.5" />
                                {reviewCount}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  }
                )
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Portal Modal 1: Detail Review Dokumen, Preview PDF/Word Asli, Tahap 1 Review Unit, & Tahap 2 Approval QR */}
      {detailModalDoc &&
        typeof window !== 'undefined' &&
        createPortal(
          (() => {
            const latestReview = detailModalDoc.reviewHistory?.[0] ?? null;
            const rawWfStatus = latestReview?.workflowStatus ?? null;
            const wfStatus =
              rawWfStatus === 'menunggu_kadep_kadiv' ? 'menunggu_approval_qr' : rawWfStatus;
            const computedExpiry = detailModalDoc.effectiveDate
              ? calculateThreeYearExpiryDate(detailModalDoc.effectiveDate)
              : detailModalDoc.expiryDate;
            const projectedStatus: 'berlaku' | 'expired' =
              computedExpiry && todayWib > computedExpiry ? 'expired' : 'berlaku';
            const wordFileName =
              detailModalDoc.postCcWordFileName ||
              detailModalDoc.finalWordFileName ||
              detailModalDoc.wordFileName;

            const primaryFormName =
              latestReview?.formFileName ||
              latestReview?.kadepKadivFormFileName ||
              latestReview?.kanitFormFileName;
            const primaryFormVaultKey =
              latestReview?.formVaultKey ||
              latestReview?.kadepKadivFormVaultKey ||
              latestReview?.kanitFormVaultKey;

            return (
              <div
                className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 lg:pl-[292px] backdrop-blur-xs"
                role="dialog"
                aria-modal="true"
                aria-label="Detail Review Dokumen"
              >
                <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                  {/* Sticky Modal Header */}
                  <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-[#0B2D72] to-[#0E8D9B] px-5 py-3.5 text-white">
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold truncate">
                        Detail Review &amp; Dokumen Asli · {detailModalDoc.title}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-sky-100 mt-0.5 truncate">
                        {detailModalDoc.docNumber || 'Tanpa Nomor'} · Unit {detailModalDoc.unit} ·{' '}
                        {getRegulationFolderLabel(detailModalDoc.category)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailModalDocId(null);
                        setPreviewAttachment(null);
                      }}
                      aria-label="Tutup pop-up detail review"
                      className="rounded-lg p-1.5 hover:bg-white/15 shrink-0 transition"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  {/* Scrollable Modal Body */}
                  <div className="flex-1 overflow-y-auto p-5 space-y-5">
                    {/* Metadata & Masa Berlaku Strip */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                      <div>
                        <span className="text-[11px] text-slate-500 block">Tanggal Efektif</span>
                        <span className="font-bold text-slate-900">
                          {detailModalDoc.effectiveDate
                            ? formatWibDateOnly(detailModalDoc.effectiveDate)
                            : 'Belum Diisi'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Tanggal Expired (+3 Tahun)</span>
                        <span className="font-bold text-slate-900">
                          {computedExpiry ? formatWibDateOnly(computedExpiry) : '-'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Status Berdasarkan Tgl Efektif</span>
                        <span
                          className={`inline-flex mt-0.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                            projectedStatus === 'berlaku'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {projectedStatus === 'berlaku' ? 'BERLAKU' : 'EXPIRED'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Status Alur Review (2 Tahap)</span>
                        <span className="font-bold text-[#005B94]">
                          {wfStatus ? WORKFLOW_BADGE[wfStatus].label : 'Belum Ada Pengajuan Review'}
                        </span>
                      </div>
                    </div>

                    {/* Original Uploaded Document Files (PDF Preview + Download PDF + Word Download) */}
                    <div className="rounded-xl border border-[#DCE6F1] bg-white p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-[#0B2D72]">
                            Dokumen Asli (Tersinkronisasi &amp; Utuh)
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            Preview PDF asli yang telah diunggah, tombol unduh PDF, serta file Word (.doc/.docx) apabila tersedia.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDownloadOriginalPdf(detailModalDoc)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0065A4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#004E82]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download PDF
                          </button>
                          {wordFileName && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadOriginalWord(detailModalDoc)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-[#005B94] hover:bg-sky-100"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Download Word
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const docId = detailModalDoc.id;
                              setDetailModalDocId(null);
                              openDocumentById(docId);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Buka di File Per Unit
                          </button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
                        <EmbeddedPdfViewer document={detailModalDoc} heightClassName="h-[300px]" />
                      </div>
                    </div>

                    {/* Tahap 1: Unified Unit Review Card (Kanit / Kadep / Kadiv) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-4 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="font-bold text-[#0B2D72]">
                            Tahap 1 – Hasil Review Unit (Kanit / Kadep / Kadiv)
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            Salah satu dari Kanit, Kadep, atau Kadiv yang berwenang melakukan review langsung diteruskan ke QR.
                          </p>
                        </div>
                        {latestReview ? (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            Review Unit Selesai
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            Belum Diunggah
                          </span>
                        )}
                      </div>

                      {latestReview ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 rounded-lg border border-slate-200 bg-white p-3">
                            <div>
                              <span className="text-[10.5px] text-slate-500 block">Direview Oleh</span>
                              <p className="font-bold text-slate-900">
                                {latestReview.reviewerName}{' '}
                                <span className="inline-flex ml-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-[#005B94]">
                                  {formatReviewerRoleBadge(latestReview.reviewerRole)}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-600">
                                {latestReview.reviewerTitle} · {latestReview.functionalUnit || detailModalDoc.unit}
                              </p>
                            </div>
                            <div>
                              <span className="text-[10.5px] text-slate-500 block">Tanggal &amp; Hasil Pertimbangan</span>
                              <p className="font-semibold text-slate-800">
                                {formatWibDateOnly(latestReview.reviewDate)} ({formatWibDateTime(latestReview.submittedAt)})
                              </p>
                              <p className="text-[11px] font-bold text-[#0B2D72]">
                                {OUTCOME_LABELS[latestReview.outcome]}
                                {latestReview.changeDescription ? ` — ${latestReview.changeDescription}` : ''}
                              </p>
                            </div>
                          </div>

                          {/* Post-QR-approval active revision bar (ONLY when outcome === 'perlu_revisi' & disetujui QR) */}
                          {wfStatus === 'disetujui_qr' && latestReview.outcome === 'perlu_revisi' && (
                            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5">
                              <p className="text-xs font-semibold text-[#0B2D72]">
                                Silakan input dokumen revisi di Document Management setelah disetujui oleh QR
                              </p>
                              <p className="text-[11px] text-slate-600 mt-0.5">
                                Review telah disetujui QR. Anda dapat langsung menginput dokumen revisi di menu Document Management.
                              </p>
                            </div>
                          )}

                          {/* QR-ONLY Review PDF Output & Attachments */}
                          {isAdminQr && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {wfStatus === 'disetujui_qr' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handlePreviewQrReviewPdf(detailModalDoc, latestReview)
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#005B94] hover:bg-sky-50"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    Lihat PDF Review (Khusus QR)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleDownloadQrReviewPdf(detailModalDoc, latestReview)
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#0065A4] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#004E82]"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Unduh PDF Review (Khusus QR)
                                  </button>
                                </>
                              )}
                              {primaryFormName && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handlePreviewVaultAttachment(
                                        primaryFormVaultKey,
                                        primaryFormName
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#005B94] hover:bg-sky-50"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                    Preview Formulir Review
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleDownloadVaultAttachment(
                                        primaryFormVaultKey,
                                        primaryFormName
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] font-semibold text-[#005B94] hover:bg-sky-100"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Unduh: {primaryFormName}
                                  </button>
                                </>
                              )}
                              {wfStatus !== 'disetujui_qr' && (
                                <button
                                  type="button"
                                  onClick={() => void downloadReviewFormPdf(detailModalDoc, latestReview)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  Cetak Formulir Resmi PDF
                                </button>
                              )}
                              {latestReview.revisionFileName && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDownloadVaultAttachment(
                                      latestReview.revisionVaultKey,
                                      latestReview.revisionFileName!
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  Draft Revisi: {latestReview.revisionFileName}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-slate-500">
                          Belum ada pengajuan Formulir Review dari Kanit, Kadep, atau Kadiv untuk siklus ini.
                        </p>
                      )}
                    </div>

                    {/* Inline Preview for QR-Only Review PDF / Attachment */}
                    {isAdminQr && previewAttachment && (
                      <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#0B2D72] truncate">
                            Preview Lampiran Hasil Review (Khusus QR): {previewAttachment.fileName}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                triggerFileDownloadFromDataUrl(
                                  previewAttachment.dataUrl,
                                  previewAttachment.fileName
                                )
                              }
                              className="rounded-lg bg-[#0065A4] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewAttachment(null)}
                              className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {previewAttachment.isPdf ? (
                          <iframe
                            src={previewAttachment.dataUrl}
                            title={previewAttachment.fileName}
                            className="w-full h-[300px] rounded-lg border border-slate-200 bg-white"
                          />
                        ) : (
                          <p className="text-xs text-slate-600">
                            Berkas format Word (.doc/.docx) siap diunduh untuk dibuka di Microsoft Word.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Tahap 2: QR Approval Review Action Panel */}
                    {isAdminQr && latestReview && (
                      <div className="rounded-xl border-2 border-[#0065A4]/30 bg-[#F4F9FF] p-4 space-y-3">
                        <div>
                          <h4 className="text-sm font-bold text-[#0B2D72]">
                            Tahap 2 – Approval Review QR &amp; Penetapan Status Dokumen
                          </h4>
                          <p className="text-xs text-slate-600 mt-0.5">
                            Saat disetujui, sistem menetapkan status otomatis dari Tanggal Efektif (+3 Tahun):{' '}
                            <strong
                              className={
                                projectedStatus === 'berlaku' ? 'text-emerald-700' : 'text-rose-700'
                              }
                            >
                              {projectedStatus === 'berlaku'
                                ? 'BERLAKU (≤ 3 Tahun — tetap aktif, tidak auto-expired)'
                                : 'EXPIRED (> 3 Tahun)'}
                            </strong>
                          </p>
                        </div>

                        {wfStatus === 'disetujui_qr' ? (
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                            <strong>Sudah Disetujui QR</strong> oleh {latestReview.qrApprovedBy || 'Admin QR'}{' '}
                            {latestReview.qrApprovedAt ? `pada ${formatWibDateTime(latestReview.qrApprovedAt)}` : ''}.
                            Status dokumen ditetapkan:{' '}
                            <strong>
                              {(latestReview.statusAfterApproval ?? projectedStatus) === 'berlaku'
                                ? 'BERLAKU'
                                : 'EXPIRED'}
                            </strong>
                            .
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <input
                              type="text"
                              value={qrFollowUpNote}
                              onChange={(e) => setQrFollowUpNote(e.target.value)}
                              placeholder="Catatan singkat (opsional apabila memilih Perlu Tindak Lanjut)..."
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0065A4] focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handleQrApprovalDecision(detailModalDoc, latestReview, 'approved')
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#00A63E] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#008C34] transition"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                Setujui Hasil Review
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleQrApprovalDecision(detailModalDoc, latestReview, 'follow_up')
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-rose-700 transition"
                              >
                                <AlertTriangle className="h-4 w-4" />
                                Perlu Tindak Lanjut
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sticky Modal Footer — always visible on ALL roles & screen sizes */}
                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                    <span className="text-[11px] text-slate-500">
                      Alur 2 Tahap: Review Unit (Kanit / Kadep / Kadiv) → Approval QR
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isDirektur && !isAdminQr && (
                        <button
                          type="button"
                          onClick={() => {
                            const docRef = detailModalDoc;
                            setDetailModalDocId(null);
                            openExecuteReview(docRef);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0065A4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#004E82] transition"
                        >
                          <FileCheck2 className="h-4 w-4" />
                          Isi Formulir Review
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setDetailModalDocId(null);
                          setPreviewAttachment(null);
                        }}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })(),
          window.document.body
        )}

      {/* Portal Modal 2: Laksanakan Review Dokumen (100% Official MHKN Formulir Review Dokumen) */}
      {reviewModalDoc &&
        typeof window !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 lg:pl-[292px] backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Formulir Review Dokumen"
          >
            <form
              onSubmit={handleSubmitReview}
              className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              {/* Sticky Header */}
              <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-[#0B2D72] to-[#0E8D9B] px-5 py-3.5 text-white">
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold">Formulir Review Dokumen (Resmi MHKN)</h2>
                  <p className="text-[11px] sm:text-xs text-sky-100 mt-0.5 truncate">{stageSubmissionTitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewModalDoc(null)}
                  aria-label="Tutup formulir review"
                  className="rounded-lg p-1.5 hover:bg-white/15 shrink-0"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Scrollable Body — header & footer stay pinned */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4">
                {/* Document Metadata Info Card */}
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#0B2D72]">
                      {reviewModalDoc.docNumber || 'Tanpa Nomor (Siklus Tahunan)'}
                    </span>
                  </div>
                  <p className="font-semibold text-slate-900 text-sm">{reviewModalDoc.title}</p>
                  <p className="text-slate-600">
                    Jenis Dokumen: <strong>{getRegulationFolderLabel(reviewModalDoc.category)}</strong> · Unit:{' '}
                    <strong>{reviewModalDoc.unit}</strong> · Tanggal Efektif:{' '}
                    <strong>
                      {reviewModalDoc.effectiveDate
                        ? formatWibDateOnly(reviewModalDoc.effectiveDate)
                        : 'Belum Diisi'}
                    </strong>
                  </p>
                </div>

                {formError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
                    {formError}
                  </div>
                )}

                {/* Bar Tanggal Review & Nomor Revisi (tanpa fitur hapus) */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tanggal Review *
                    </label>
                    <input
                      type="date"
                      required
                      value={reviewDate}
                      onChange={(e) => setReviewDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Revisi
                    </label>
                    <input
                      type="text"
                      value={revisionLabel}
                      onChange={(e) => setRevisionLabel(e.target.value)}
                      placeholder="Contoh: 00"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Pertimbangan/alasan review dokumen (Exact 3 radio options) */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Pertimbangan / alasan review dokumen *
                  </label>
                  <div className="space-y-2 text-xs">
                    <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50">
                      <input
                        type="radio"
                        name="review-outcome"
                        checked={outcome === 'tidak_perlu_perubahan'}
                        onChange={() => setOutcome('tidak_perlu_perubahan')}
                        className="mt-0.5 accent-[#0065A4]"
                      />
                      <span className="font-medium text-slate-800">
                        Dokumen masih berlaku/sesuai dengan regulasi
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50">
                      <input
                        type="radio"
                        name="review-outcome"
                        checked={outcome === 'perlu_pembaruan'}
                        onChange={() => setOutcome('perlu_pembaruan')}
                        className="mt-0.5 accent-[#0065A4]"
                      />
                      <span className="font-medium text-slate-800">
                        Dokumen sudah lebih dari 3 tahun
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50">
                      <input
                        type="radio"
                        name="review-outcome"
                        checked={outcome === 'perlu_revisi'}
                        onChange={() => setOutcome('perlu_revisi')}
                        className="mt-0.5 accent-[#0065A4]"
                      />
                      <span className="font-medium text-slate-800">
                        Dokumen ada perubahan pada ... (tulis perubahan dokumen)
                      </span>
                    </label>

                    {outcome === 'perlu_revisi' && (
                      <div className="pl-6 space-y-2.5 pt-1">
                        <textarea
                          rows={2}
                          value={changeDescription}
                          onChange={(e) => setChangeDescription(e.target.value)}
                          placeholder="Tuliskan bagian/isi perubahan dokumen..."
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-[#0B5A8E] focus:outline-none"
                        />
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                          <p className="text-xs font-semibold text-slate-700">
                            Silakan input dokumen revisi di Document Management setelah disetujui oleh QR
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Diajukan oleh (Signature Block Metadata) */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Diajukan oleh (Nama terang) *
                    </label>
                    <input
                      type="text"
                      required
                      value={reviewerName}
                      onChange={(e) => setReviewerName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Unit kerja/fungsional *
                    </label>
                    <input
                      type="text"
                      required
                      value={functionalUnit}
                      onChange={(e) => setFunctionalUnit(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Jabatan Reviewer *
                    </label>
                    <input
                      type="text"
                      required
                      value={reviewerTitle}
                      onChange={(e) => setReviewerTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setReviewModalDoc(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#0B2D72] to-[#0E8D9B] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {submitting
                    ? 'Menyimpan...'
                    : isUnitReviewer
                    ? 'Simpan & Teruskan ke Approval QR'
                    : 'Simpan & Setujui Review'}
                </button>
              </div>
            </form>
          </div>,
          window.document.body
        )}

      {/* Portal Modal 3: Riwayat Review Dokumen */}
      {historyModalDoc &&
        typeof window !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 lg:pl-[292px] backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Riwayat Review Dokumen"
          >
            <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">Riwayat Review Dokumen</h2>
                  <p className="text-xs text-slate-600 mt-0.5 truncate">
                    {historyModalDoc.docNumber || 'Dokumen Tahunan'} · {historyModalDoc.title}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryModalDoc(null)}
                  aria-label="Tutup riwayat review"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 shrink-0"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                {(historyModalDoc.reviewHistory ?? []).length === 0 ? (
                  <p className="text-center text-xs text-slate-500 py-8">Belum ada riwayat review dokumen.</p>
                ) : (
                  (historyModalDoc.reviewHistory ?? []).map((rev) => {
                    const normalizedStatus =
                      rev.workflowStatus === 'menunggu_kadep_kadiv'
                        ? 'menunggu_approval_qr'
                        : rev.workflowStatus;
                    return (
                      <div key={rev.id} className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[#0B2D72]">
                            Review Tahun {rev.reviewYear} · {formatWibDateOnly(rev.reviewDate)}
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {normalizedStatus && (
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${WORKFLOW_BADGE[normalizedStatus].className}`}
                              >
                                {WORKFLOW_BADGE[normalizedStatus].label}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                                rev.outcome === 'tidak_perlu_perubahan'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {OUTCOME_LABELS[rev.outcome]}
                            </span>
                          </div>
                        </div>
                        <p className="text-slate-600">
                          Reviewer Unit: <strong>{rev.reviewerName}</strong> ({formatReviewerRoleBadge(rev.reviewerRole)} · {rev.reviewerTitle})
                          {rev.qrApprovedBy ? ` · Approval QR: ${rev.qrApprovedBy}` : ''}
                        </p>
                        {rev.changeDescription && (
                          <p className="text-slate-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                            Perubahan: {rev.changeDescription}
                          </p>
                        )}
                        {isAdminQr && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {normalizedStatus === 'disetujui_qr' && (
                              <button
                                type="button"
                                onClick={() => void handleDownloadQrReviewPdf(historyModalDoc, rev)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0065A4] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#004E82]"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Unduh PDF Review (Khusus QR)
                              </button>
                            )}
                            {rev.formFileName && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDownloadVaultAttachment(rev.formVaultKey, rev.formFileName!)
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Formulir: {rev.formFileName}
                              </button>
                            )}
                            {rev.kanitFormFileName && rev.kanitFormFileName !== rev.formFileName && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDownloadVaultAttachment(
                                    rev.kanitFormVaultKey,
                                    rev.kanitFormFileName!
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Lampiran Kanit: {rev.kanitFormFileName}
                              </button>
                            )}
                            {rev.kadepKadivFormFileName &&
                              rev.kadepKadivFormFileName !== rev.formFileName && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDownloadVaultAttachment(
                                      rev.kadepKadivFormVaultKey,
                                      rev.kadepKadivFormFileName!
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  Lampiran Kadep/Kadiv: {rev.kadepKadivFormFileName}
                                </button>
                              )}
                            {normalizedStatus !== 'disetujui_qr' && (
                              <button
                                type="button"
                                onClick={() => void downloadReviewFormPdf(historyModalDoc, rev)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                Unduh Formulir Resmi PDF
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="shrink-0 flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setHistoryModalDoc(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>,
          window.document.body
        )}
    </div>
  );
};
