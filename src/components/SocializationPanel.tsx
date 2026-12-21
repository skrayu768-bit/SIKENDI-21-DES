import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Megaphone,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useAppStore } from '../context/AppStore';
import type {
  HospitalDocument,
  HospitalUnit,
  Stage7ProgressStatus,
  UmandEvidenceCategory,
  UmandRecord,
} from '../types/qr';
import {
  buildStage7PerUnitSummary,
  evaluateStage7ProgressStatus,
  formatDisplayDocNumber,
  getDocumentWorkflowPolicy,
  isDocumentInStage7Scope,
} from '../utils/documentLogic';
import {
  getEffectiveUserUnits,
  getStage7UrgencyRank,
} from '../utils/unitHierarchy';
import { formatWibDateOnly } from '../utils/wibTime';
import { UMAND_EVIDENCE_CATEGORY_META } from '../utils/umanPdfMerger';
import { triggerFileDownloadFromDataUrl } from '../utils/spoGenerator';
import { UmandFormPanel } from './UmandFormPanel';

interface SocializationPanelProps {
  compact?: boolean;
  onOpenDocument?: (doc: HospitalDocument) => void;
}

const STAGE7_STATUS_BADGE: Record<
  Stage7ProgressStatus,
  { label: string; className: string }
> = {
  belum_diisi: {
    label: 'Belum Diisi',
    className: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  dalam_proses: {
    label: 'Dalam Proses',
    className: 'border-sky-200 bg-sky-50 text-sky-800',
  },
  menunggu_kelengkapan: {
    label: 'Menunggu Kelengkapan Dokumen',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  lengkap: {
    label: 'Lengkap',
    className: 'border-teal-200 bg-teal-50 text-teal-800',
  },
  selesai: {
    label: 'Selesai',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
};

const STAGE7_FIVE_LABELS: Record<UmandEvidenceCategory, string> = {
  undangan: 'Undangan Sosialisasi',
  materi: 'Materi Sosialisasi',
  daftar_hadir: 'Daftar Hadir / Absensi',
  notulen: 'Notulensi Sosialisasi',
  dokumentasi: 'Dokumentasi Kegiatan',
};

function findLinkedUmandForDoc(
  doc: HospitalDocument,
  umands: UmandRecord[]
): UmandRecord | undefined {
  return umands.find(
    (u) => (u.id === doc.linkedUmandId || u.relatedDocId === doc.id) && !u.cancelledAt
  );
}

function isDocNeedingSocialization(
  doc: HospitalDocument,
  umands: UmandRecord[]
): boolean {
  const linked = findLinkedUmandForDoc(doc, umands);
  const progress = evaluateStage7ProgressStatus(doc, linked);
  return progress.status !== 'selesai' && progress.status !== 'lengkap';
}

export const SocializationPanel: React.FC<SocializationPanelProps> = ({
  compact = false,
  onOpenDocument,
}) => {
  const {
    currentUser,
    documents,
    masterUnits,
    umands,
    focusedSocializationDocId,
    clearFocusedSocializationDoc,
    requestDocumentSocialization,
    resolveVaultBinaryByKey,
    jumpToDocuments,
    jumpToProject,
    addToast,
  } = useAppStore();

  const isAdminQr = currentUser?.role === 'admin_qr';
  const isDirektur = currentUser?.role === 'direktur';
  const isUnitLeaderRole =
    (currentUser?.role === 'kanit' && currentUser?.positionLevel !== 'staff') ||
    currentUser?.role === 'kadep' ||
    currentUser?.role === 'kadiv';
  const canFillUmand = isAdminQr || isUnitLeaderRole;

  const effectiveUserUnits = useMemo(
    () => getEffectiveUserUnits(currentUser, masterUnits),
    [currentUser, masterUnits]
  );

  // Multi-unit accounts (Admin QR, Direktur, Kadept, Kadiv, or Kanit assigned >1 unit)
  // view documents grouped per unit (not merged) with unit filter tabs.
  const isMultiUnitScope =
    isAdminQr ||
    isDirektur ||
    currentUser?.role === 'kadep' ||
    currentUser?.role === 'kadiv' ||
    effectiveUserUnits.length > 1;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Stage7ProgressStatus>('all');
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('ALL');
  const [expandedUnitSections, setExpandedUnitSections] = useState<Record<string, boolean>>({});
  const [highlightedDocId, setHighlightedDocId] = useState<string | null>(null);

  // Portal UMAN Stage 7 Modal (replaces old custom socialization form completely)
  const [activeUmandDoc, setActiveUmandDoc] = useState<HospitalDocument | null>(null);
  // Detail / 5-PDF Evidence Preview Modal
  const [evidenceDetailDoc, setEvidenceDetailDoc] = useState<HospitalDocument | null>(null);
  const [previewPdf, setPreviewPdf] = useState<{
    title: string;
    fileName: string;
    dataUrl: string;
  } | null>(null);

  // Strictly unit-scoped Stage 7 documents sorted by urgency:
  // 1. belum diisi -> 2. menunggu kelengkapan / dalam proses -> 3. lengkap (hampir selesai) -> 4. selesai
  const eligibleDocs = useMemo(() => {
    return documents
      .filter((doc) => {
        if (doc.stage === 'archived') return false;
        const policy = getDocumentWorkflowPolicy(doc.category);
        if (!policy.requiresSocialization) return false;
        const isFinalStage =
          doc.stage === 'evaluation' ||
          doc.stage === 'ready_to_print' ||
          doc.socializationStatus === 'menunggu_sosialisasi' ||
          doc.socializationStatus === 'sosialisasi_selesai';
        if (!isFinalStage) return false;
        return isDocumentInStage7Scope(currentUser, doc, masterUnits);
      })
      .sort((a, b) => {
        const evalA = evaluateStage7ProgressStatus(a, findLinkedUmandForDoc(a, umands));
        const evalB = evaluateStage7ProgressStatus(b, findLinkedUmandForDoc(b, umands));
        const rankA = getStage7UrgencyRank(evalA.status);
        const rankB = getStage7UrgencyRank(evalB.status);
        if (rankA !== rankB) return rankA - rankB;

        const aRequested = a.socializationStatus === 'menunggu_sosialisasi' ? 0 : 1;
        const bRequested = b.socializationStatus === 'menunggu_sosialisasi' ? 0 : 1;
        if (aRequested !== bRequested) return aRequested - bRequested;

        return b.effectiveDate.localeCompare(a.effectiveDate);
      });
  }, [documents, umands, currentUser, masterUnits]);

  // For Kanit/Kadept/Kadiv view, documents needing action (pending socialization or in progress)
  const unitPendingDocs = useMemo(() => {
    return eligibleDocs.filter((doc) => {
      const linked = findLinkedUmandForDoc(doc, umands);
      const progress = evaluateStage7ProgressStatus(doc, linked);
      if (isAdminQr || isDirektur) {
        return progress.status !== 'selesai' && progress.status !== 'lengkap';
      }
      return (
        doc.socializationStatus === 'menunggu_sosialisasi' ||
        (progress.status !== 'selesai' && progress.status !== 'belum_diisi')
      );
    });
  }, [eligibleDocs, umands, isAdminQr, isDirektur]);

  // Unit-level summary strictly from scoped docs (no out-of-scope units ever appear)
  const perUnitSummary = useMemo(
    () => buildStage7PerUnitSummary(eligibleDocs, umands),
    [eligibleDocs, umands]
  );

  // Unit filter options strictly within account scope (unit names without "Unit" prefix)
  const unitFilterOptions = useMemo(() => {
    if (!isMultiUnitScope) return [];
    const map = new Map<string, { unit: HospitalUnit; pendingCount: number; totalCount: number }>();

    // For Kadept / Kadiv, seed with their assigned units so all scoped units appear in filter
    if (!isAdminQr && !isDirektur) {
      for (const u of effectiveUserUnits) {
        map.set(u.toLowerCase(), { unit: u, pendingCount: 0, totalCount: 0 });
      }
    }

    const baseDocs = isAdminQr || isDirektur ? eligibleDocs : unitPendingDocs;
    for (const doc of baseDocs) {
      const key = doc.unit.trim().toLowerCase();
      const pending = isDocNeedingSocialization(doc, umands);
      const existing = map.get(key);
      if (existing) {
        existing.totalCount += 1;
        if (pending) existing.pendingCount += 1;
      } else {
        map.set(key, {
          unit: doc.unit,
          pendingCount: pending ? 1 : 0,
          totalCount: 1,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return a.unit.localeCompare(b.unit, 'id');
    });
  }, [isMultiUnitScope, isAdminQr, isDirektur, effectiveUserUnits, eligibleDocs, unitPendingDocs, umands]);

  // Reset unit filter if account changes and previous unit is no longer in scope
  useEffect(() => {
    if (
      selectedUnitFilter !== 'ALL' &&
      !unitFilterOptions.some((o) => o.unit.toLowerCase() === selectedUnitFilter.toLowerCase())
    ) {
      setSelectedUnitFilter('ALL');
    }
  }, [selectedUnitFilter, unitFilterOptions]);

  // Handle direct navigation from PERLU SOSIALISASI notification — strictly enforces unit scope
  useEffect(() => {
    if (!focusedSocializationDocId) return;
    const target = eligibleDocs.find((d) => d.id === focusedSocializationDocId);
    if (!target) {
      // Document is out of account scope or not eligible -> block silently
      clearFocusedSocializationDoc();
      return;
    }
    setHighlightedDocId(target.id);
    setStatusFilter('all');
    setSelectedUnitFilter('ALL');
    setExpandedUnitSections((prev) => ({ ...prev, [target.unit]: true }));
    const linked = findLinkedUmandForDoc(target, umands);
    const progress = evaluateStage7ProgressStatus(target, linked);
    if (canFillUmand && progress.status !== 'selesai') {
      setActiveUmandDoc(target);
    } else {
      setEvidenceDetailDoc(target);
    }
    clearFocusedSocializationDoc();
  }, [focusedSocializationDocId, eligibleDocs, umands, canFillUmand, clearFocusedSocializationDoc]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewPdf) {
          setPreviewPdf(null);
        } else if (activeUmandDoc) {
          setActiveUmandDoc(null);
        } else if (evidenceDetailDoc) {
          setEvidenceDetailDoc(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewPdf, activeUmandDoc, evidenceDetailDoc]);

  // Filtered documents strictly from scoped dataset
  const filteredDocs = useMemo(() => {
    const base = isAdminQr || isDirektur ? eligibleDocs : unitPendingDocs;
    const q = search.trim().toLowerCase();
    return base.filter((doc) => {
      if (
        selectedUnitFilter !== 'ALL' &&
        doc.unit.trim().toLowerCase() !== selectedUnitFilter.trim().toLowerCase()
      ) {
        return false;
      }
      const linked = findLinkedUmandForDoc(doc, umands);
      const progress = evaluateStage7ProgressStatus(doc, linked);
      if (statusFilter !== 'all' && progress.status !== statusFilter) return false;
      if (q) {
        const hay = `${doc.docNumber} ${doc.title} ${doc.unit} ${doc.category} ${progress.label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [isAdminQr, isDirektur, eligibleDocs, unitPendingDocs, selectedUnitFilter, umands, search, statusFilter]);

  // Group filtered docs per unit (sorted by pending count desc, then unit name asc; docs inside already sorted by urgency)
  const groupedByUnit = useMemo(() => {
    const map = new Map<
      string,
      { unit: HospitalUnit; docs: HospitalDocument[]; pendingCount: number }
    >();
    for (const doc of filteredDocs) {
      const key = doc.unit.trim().toLowerCase();
      const pending = isDocNeedingSocialization(doc, umands);
      const existing = map.get(key);
      if (existing) {
        existing.docs.push(doc);
        if (pending) existing.pendingCount += 1;
      } else {
        map.set(key, {
          unit: doc.unit,
          docs: [doc],
          pendingCount: pending ? 1 : 0,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount;
      return a.unit.localeCompare(b.unit, 'id');
    });
  }, [filteredDocs, umands]);

  const counts = useMemo(() => {
    let belumDiisi = 0;
    let perluKelengkapan = 0;
    let selesai = 0;
    for (const d of eligibleDocs) {
      const evalRes = evaluateStage7ProgressStatus(d, findLinkedUmandForDoc(d, umands));
      if (evalRes.status === 'selesai' || evalRes.status === 'lengkap') {
        selesai++;
      } else if (evalRes.status === 'belum_diisi') {
        belumDiisi++;
      } else {
        perluKelengkapan++;
      }
    }
    return { belumDiisi, perluKelengkapan, selesai };
  }, [eligibleDocs, umands]);

  const isUnitSectionExpanded = (unitName: string, pendingCount: number): boolean => {
    if (selectedUnitFilter !== 'ALL' || search.trim().length > 0) return true;
    if (expandedUnitSections[unitName] !== undefined) {
      return expandedUnitSections[unitName];
    }
    // Sections with documents needing socialization are open by default
    return pendingCount > 0;
  };

  const toggleUnitSection = (unitName: string, currentExpanded: boolean) => {
    setExpandedUnitSections((prev) => ({
      ...prev,
      [unitName]: !currentExpanded,
    }));
  };

  const handleOpenEvidencePdf = async (
    categoryLabel: string,
    fileName: string,
    vaultKey?: string,
    action: 'preview' | 'download' = 'preview'
  ) => {
    if (!vaultKey) {
      addToast({
        type: 'warning',
        title: 'File PDF Belum Tersedia di Penyimpanan Lokal',
        description: `Berkas "${fileName}" belum memiliki salinan biner PDF di perangkat ini. Buka Portal UMAN atau unggah ulang file PDF.`,
      });
      return;
    }
    const raw = await resolveVaultBinaryByKey(vaultKey);
    if (!raw) {
      addToast({
        type: 'warning',
        title: 'PDF Tidak Ditemukan',
        description: `Gagal memuat file "${fileName}". Silakan unggah ulang melalui Form Portal UMAN.`,
      });
      return;
    }
    const dataUrl = raw.startsWith('data:') ? raw : `data:application/pdf;base64,${raw}`;
    if (action === 'download') {
      triggerFileDownloadFromDataUrl(dataUrl, fileName);
      return;
    }
    setPreviewPdf({ title: categoryLabel, fileName, dataUrl });
  };

  const renderUmandStage7Modal = () => {
    if (!activeUmandDoc || typeof window === 'undefined') return null;
    if (!isDocumentInStage7Scope(currentUser, activeUmandDoc, masterUnits)) return null;

    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Form Sosialisasi Tahap 7 Portal UMAN"
        className="fixed inset-0 z-[95] bg-slate-900/45 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 lg:pl-[292px] overflow-y-auto"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setActiveUmandDoc(null);
        }}
      >
        <div className="w-full max-w-4xl my-auto rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-[#0065A4]/8 via-white to-[#00A63E]/8 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0065A4]">
                Tahap 7 · Sosialisasi Terintegrasi Portal UMAN
              </p>
              <h4 className="text-sm sm:text-base font-bold text-slate-900 mt-0.5 truncate">
                {activeUmandDoc.title}
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                <span className="font-mono font-semibold text-[#004E82]">
                  {formatDisplayDocNumber(activeUmandDoc) || 'Dokumen Rilis'}
                </span>{' '}
                · {activeUmandDoc.unit} · Wajib 5 PDF (Undangan, Materi, Daftar Hadir, Notulensi,
                Dokumentasi)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveUmandDoc(null)}
              aria-label="Tutup form sosialisasi Portal UMAN"
              className="rounded-full p-1.5 border border-slate-200 bg-white text-slate-500 hover:text-slate-900 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-5 overflow-y-auto flex-1">
            <UmandFormPanel
              lockedDoc={activeUmandDoc}
              sourceModule="document_release"
              requireAllFiveEvidence
              hidePaketMode
              onSaved={() => {
                setActiveUmandDoc(null);
              }}
            />
          </div>
        </div>
      </div>,
      window.document.body
    );
  };

  const renderEvidenceDetailModal = () => {
    if (!evidenceDetailDoc || typeof window === 'undefined') return null;
    if (!isDocumentInStage7Scope(currentUser, evidenceDetailDoc, masterUnits)) return null;
    const linked = findLinkedUmandForDoc(evidenceDetailDoc, umands);
    const evalRes = evaluateStage7ProgressStatus(evidenceDetailDoc, linked);
    const badge = STAGE7_STATUS_BADGE[evalRes.status];

    const categoryRows: Array<{
      category: UmandEvidenceCategory;
      label: string;
      fileName?: string;
      vaultKey?: string;
      uploadedAt?: string;
      uploadedBy?: string;
    }> = (
      ['undangan', 'materi', 'daftar_hadir', 'notulen', 'dokumentasi'] as UmandEvidenceCategory[]
    ).map((cat) => {
      const fromItems = linked?.evidenceFiles?.[cat]?.[0];
      let fileName = fromItems?.fileName;
      let vaultKey = fromItems?.vaultKey;
      if (!fileName && linked) {
        if (cat === 'undangan') {
          fileName = linked.undanganFile || undefined;
        } else if (cat === 'materi') {
          fileName = linked.materiFile || undefined;
        } else if (cat === 'daftar_hadir') {
          fileName = linked.absensiFile || undefined;
        } else if (cat === 'notulen') {
          fileName = linked.notulenPdfFileName || undefined;
          vaultKey = linked.notulenPdfVaultKey;
        } else if (cat === 'dokumentasi') {
          fileName = linked.dokumentasiFile || undefined;
        }
      }
      const metaLabel = UMAND_EVIDENCE_CATEGORY_META.find((m) => m.key === cat)?.label;
      return {
        category: cat,
        label: metaLabel || STAGE7_FIVE_LABELS[cat],
        fileName,
        vaultKey,
        uploadedAt: fromItems?.uploadedAt || linked?.createdAt,
        uploadedBy: linked?.submittedBy,
      };
    });

    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Detail Kelengkapan 5 PDF Sosialisasi Tahap 7"
        className="fixed inset-0 z-[95] bg-slate-900/45 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 lg:pl-[292px] overflow-y-auto"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setEvidenceDetailDoc(null);
        }}
      >
        <div className="w-full max-w-2xl my-auto rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#0065A4]">
                  Status Tahap 7 · Portal UMAN
                </span>
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${badge.className}`}
                >
                  {badge.label}
                </span>
                <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10.5px] font-bold text-slate-700">
                  {evalRes.uploadedCount}/5 PDF
                </span>
              </div>
              <h4 className="text-sm sm:text-base font-bold text-slate-900 mt-1">
                {evidenceDetailDoc.title}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {formatDisplayDocNumber(evidenceDetailDoc) || 'Dokumen Rilis'} · {evidenceDetailDoc.unit}
                {linked?.eventDate ? ` · Tanggal Sosialisasi: ${formatWibDateOnly(linked.eventDate)}` : ''}
                {linked?.submittedBy ? ` · PIC: ${linked.submittedBy}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEvidenceDetailDoc(null)}
              aria-label="Tutup detail 5 PDF sosialisasi"
              className="rounded-full p-1.5 border border-slate-200 bg-white text-slate-500 hover:text-slate-900 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto space-y-3 flex-1">
            {evalRes.missingLabels.length > 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Dokumen PDF Wajib Belum Lengkap ({evalRes.uploadedCount}/5)</p>
                  <p className="mt-0.5">
                    Belum diunggah: <strong>{evalRes.missingLabels.join(', ')}</strong>. Tahap 7
                    baru berstatus <strong>Selesai</strong> setelah seluruh 5 dokumen PDF lengkap.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Seluruh 5 Dokumen PDF Sosialisasi Lengkap &amp; Tersinkronisasi</p>
                  <p className="mt-0.5">
                    Data telah otomatis tercatat di Portal UMAN dan tersedia untuk preview maupun unduh PDF.
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {categoryRows.map((row, idx) => {
                const uploaded = Boolean(row.fileName);
                return (
                  <div
                    key={row.category}
                    className={`rounded-2xl border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      uploaded
                        ? 'border-emerald-200/80 bg-emerald-50/40'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    <div className="min-w-0 flex items-start gap-2.5">
                      <div
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${
                          uploaded
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {idx + 1}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900">{row.label}</p>
                        {uploaded ? (
                          <p className="text-[11px] font-mono text-emerald-800 truncate flex items-center gap-1 mt-0.5">
                            <FileText className="w-3 h-3 shrink-0" />
                            <span className="truncate">{row.fileName}</span>
                          </p>
                        ) : (
                          <p className="text-[11px] text-amber-700 mt-0.5">
                            Belum diunggah (wajib PDF)
                          </p>
                        )}
                      </div>
                    </div>
                    {uploaded && row.fileName && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleOpenEvidencePdf(
                              row.label,
                              row.fileName!,
                              row.vaultKey,
                              'preview'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/30 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#004E82] hover:bg-sky-50"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleOpenEvidencePdf(
                              row.label,
                              row.fileName!,
                              row.vaultKey,
                              'download'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          <Download className="w-3 h-3" />
                          <span>Unduh</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEvidenceDetailDoc(null);
                jumpToProject('umand');
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0065A4]/25 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#004E82] hover:bg-sky-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Buka Portal UMAN</span>
            </button>
            <div className="flex items-center gap-2">
              {canFillUmand && (
                <button
                  type="button"
                  onClick={() => {
                    const target = evidenceDetailDoc;
                    setEvidenceDetailDoc(null);
                    setActiveUmandDoc(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#0065A4] to-[#00A63E] px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:opacity-95"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>{linked ? 'Lengkapi / Perbarui via Portal UMAN' : 'Isi Form Portal UMAN'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setEvidenceDetailDoc(null)}
                className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      </div>,
      window.document.body
    );
  };

  const renderPdfPreviewModal = () => {
    if (!previewPdf || typeof window === 'undefined') return null;
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${previewPdf.fileName}`}
        className="fixed inset-0 z-[110] bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 lg:pl-[292px]"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setPreviewPdf(null);
        }}
      >
        <div className="w-full max-w-4xl h-[86vh] rounded-3xl bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0065A4]">
                {previewPdf.title}
              </p>
              <p className="text-xs font-mono font-semibold text-slate-800 truncate">
                {previewPdf.fileName}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  triggerFileDownloadFromDataUrl(previewPdf.dataUrl, previewPdf.fileName)
                }
                className="inline-flex items-center gap-1 rounded-full bg-[#0065A4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#004E82]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewPdf(null)}
                className="rounded-full p-1.5 border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <iframe
            src={previewPdf.dataUrl}
            title={`Preview ${previewPdf.fileName}`}
            className="w-full flex-1 border-0 bg-slate-100"
          />
        </div>
      </div>,
      window.document.body
    );
  };

  /**
   * Preserves the exact document row layout (docNumber, status badge, "x/5 PDF", title,
   * "Wajib PDF" list, and action buttons) across both flat Kanit view and per-unit grouped sections.
   */
  const renderDocumentRow = (doc: HospitalDocument, showUnitInline: boolean) => {
    const linked = findLinkedUmandForDoc(doc, umands);
    const evalRes = evaluateStage7ProgressStatus(doc, linked);
    const badge = STAGE7_STATUS_BADGE[evalRes.status];
    const isRequested = doc.socializationStatus === 'menunggu_sosialisasi';
    const isHighlighted = highlightedDocId === doc.id;
    const socDateDisplay =
      linked?.eventDate ||
      doc.socializationRecord?.socializationDate ||
      doc.socializedAt;

    return (
      <div
        key={doc.id}
        className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
          isHighlighted
            ? 'border-[#0065A4] bg-sky-50/70 ring-2 ring-[#0065A4]/20'
            : evalRes.status === 'selesai'
            ? 'border-emerald-200/75 bg-white/95'
            : 'border-amber-200/80 bg-white/95'
        }`}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-bold text-[#0065A4]">
              {formatDisplayDocNumber(doc) || 'Nomor Dokumen'}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
            >
              {evalRes.label}
            </span>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
              {evalRes.uploadedCount}/5 PDF
            </span>
            {isAdminQr && isRequested && evalRes.status !== 'selesai' && (
              <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[9.5px] font-bold text-amber-900">
                Notif Terkirim
              </span>
            )}
            {showUnitInline && (
              <span className="text-[11px] font-medium text-slate-500">{doc.unit}</span>
            )}
            {socDateDisplay && (
              <span className="font-mono text-[10.5px] text-slate-400">
                · {formatWibDateOnly(socDateDisplay)}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
            {doc.title}
          </p>
          {evalRes.missingLabels.length > 0 && (
            <p className="text-[11px] text-amber-800">
              Wajib PDF: {evalRes.missingLabels.join(', ')}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenDocument && (
            <button
              type="button"
              onClick={() => onOpenDocument(doc)}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#0065A4] hover:text-[#0065A4]"
            >
              Lihat Dokumen
            </button>
          )}
          <button
            type="button"
            onClick={() => setEvidenceDetailDoc(doc)}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#0065A4] hover:text-[#0065A4]"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Cek 5 PDF</span>
          </button>

          {/* Active ONLY for Kanit, Kadept, Kadiv of the relevant unit */}
          {isUnitLeaderRole && (
            <button
              type="button"
              onClick={() => setActiveUmandDoc(doc)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#0065A4] to-[#00A63E] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-95"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Isi Sosialisasi (Portal UMAN)</span>
            </button>
          )}

          {/* Admin QR monitoring controls */}
          {isAdminQr && evalRes.status !== 'selesai' && !isRequested && (
            <button
              type="button"
              onClick={() => requestDocumentSocialization(doc.id)}
              className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#0065A4] to-[#00A63E] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95 shadow-xs"
            >
              <Send className="w-3 h-3" />
              <span>Kirim Permintaan Sosialisasi</span>
            </button>
          )}
          {isAdminQr && (
            <button
              type="button"
              onClick={() => setActiveUmandDoc(doc)}
              className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#004E82] hover:bg-[#0065A4] hover:text-white transition-colors"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>{linked ? 'Update UMAN' : 'Input UMAN'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderUnitFilterBar = () => {
    if (!isMultiUnitScope || unitFilterOptions.length <= 1) return null;
    const totalPending = unitFilterOptions.reduce((sum, item) => sum + item.pendingCount, 0);

    return (
      <div
        role="tablist"
        aria-label="Filter unit sosialisasi Tahap 7"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={selectedUnitFilter === 'ALL'}
          onClick={() => setSelectedUnitFilter('ALL')}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border transition-colors ${
            selectedUnitFilter === 'ALL'
              ? 'border-[#0065A4] bg-[#0065A4] text-white shadow-xs'
              : 'border-slate-200 bg-white text-slate-700 hover:border-[#0065A4]/40 hover:text-[#004E82]'
          }`}
        >
          <span>Semua</span>
          <span
            className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold tabular-nums ${
              selectedUnitFilter === 'ALL'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {totalPending}
          </span>
        </button>

        {unitFilterOptions.map((opt) => {
          const isActive =
            selectedUnitFilter.toLowerCase() === opt.unit.toLowerCase();
          return (
            <button
              key={opt.unit}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setSelectedUnitFilter(opt.unit);
                setExpandedUnitSections((prev) => ({ ...prev, [opt.unit]: true }));
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border transition-colors ${
                isActive
                  ? 'border-[#0065A4] bg-[#0065A4] text-white shadow-xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-[#0065A4]/40 hover:text-[#004E82]'
              }`}
            >
              <span>{opt.unit}</span>
              {opt.pendingCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold tabular-nums ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {opt.pendingCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const renderGroupedUnitSections = (
    groupsToShow: Array<{ unit: HospitalUnit; docs: HospitalDocument[]; pendingCount: number }>
  ) => {
    if (groupsToShow.length === 0) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-6 text-center text-xs text-slate-500">
          Tidak ada dokumen yang sesuai filter sosialisasi Tahap 7 pada cakupan unit Anda.
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {groupsToShow.map((group) => {
          const isExpanded = isUnitSectionExpanded(group.unit, group.pendingCount);
          const visibleGroupDocs = compact ? group.docs.slice(0, 5) : group.docs;

          return (
            <div
              key={group.unit}
              className="rounded-2xl border border-slate-200/90 bg-white/95 overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <button
                type="button"
                onClick={() => toggleUnitSection(group.unit, isExpanded)}
                aria-expanded={isExpanded}
                className="w-full px-4 py-3 bg-slate-50/90 hover:bg-slate-100/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                    {group.unit}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    · {group.docs.length} dokumen
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {group.pendingCount > 0 ? (
                    <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums">
                      {group.pendingCount} Perlu Sosialisasi
                    </span>
                  ) : (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      Selesai
                    </span>
                  )}
                </div>
              </button>

              {isExpanded && (
                <div className="p-3 space-y-2 bg-white">
                  {visibleGroupDocs.map((doc) => renderDocumentRow(doc, false))}
                  {compact && group.docs.length > 5 && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => jumpToDocuments('approvals')}
                        className="text-xs font-semibold text-[#0065A4] hover:underline"
                      >
                        Lihat seluruh {group.docs.length} dokumen {group.unit} →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // Non-QR & Non-Direktur view (Kanit, Kadept, Kadiv)
  if (!isAdminQr && !isDirektur) {
    if (unitPendingDocs.length === 0 && compact) return null;

    return (
      <div className="rounded-3xl border border-amber-200/90 bg-gradient-to-br from-amber-50/90 via-white to-sky-50/40 p-4 sm:p-5 shadow-sm space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-300/60 flex items-center justify-center text-amber-700 shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                TAHAP 7 · SOSIALISASI TERINTEGRASI PORTAL UMAN
              </h3>
              <p className="text-xs text-slate-600">
                Kanit, Kadept, dan Kadiv unit terkait melengkapi sosialisasi langsung melalui Form
                Portal UMAN dengan <strong>5 dokumen PDF wajib</strong>.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
              {unitPendingDocs.length} Perlu Sosialisasi
            </span>
            <button
              type="button"
              onClick={() => jumpToProject('umand')}
              className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/25 bg-white px-3 py-1 text-xs font-semibold text-[#004E82] hover:bg-sky-50"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Portal UMAN</span>
            </button>
          </div>
        </div>

        {/* Unit filter bar & search for multi-unit Kadept / Kadiv */}
        {isMultiUnitScope && unitPendingDocs.length > 0 && (
          <div className="space-y-2.5">
            {renderUnitFilterBar()}
            {!compact && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nomor dokumen, judul, atau unit dalam cakupan Anda..."
                  className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-[#0065A4] focus:outline-none"
                />
              </div>
            )}
          </div>
        )}

        {unitPendingDocs.length === 0 ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Seluruh permintaan sosialisasi dokumen untuk unit kewenangan Anda sudah lengkap (5/5
              PDF) dan tersinkronisasi di Portal UMAN.
            </span>
          </div>
        ) : isMultiUnitScope ? (
          renderGroupedUnitSections(groupedByUnit)
        ) : (
          /* Single-unit Kanit: clean flat list as before */
          <div className="space-y-2">
            {(compact ? filteredDocs.slice(0, 5) : filteredDocs).map((doc) =>
              renderDocumentRow(doc, true)
            )}
          </div>
        )}

        {renderUmandStage7Modal()}
        {renderEvidenceDetailModal()}
        {renderPdfPreviewModal()}
      </div>
    );
  }

  // Admin QR & Direktur view: Grouped per unit (not merged) with unit filter bar & per-unit summary
  const pendingUnitsSummary = perUnitSummary.filter((s) => s.pendingCount > 0);
  const totalPendingAllUnits = counts.belumDiisi + counts.perluKelengkapan;

  return (
    <div className="rounded-3xl border border-[#0065A4]/20 bg-white/90 backdrop-blur-md p-4 sm:p-5 shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#0065A4] to-[#00A63E] text-white flex items-center justify-center shrink-0">
            <Megaphone className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              TAHAP 7 · SOSIALISASI TERINTEGRASI PORTAL UMAN
            </h3>
            <p className="text-xs text-slate-500">
              {isAdminQr
                ? 'Kirim notifikasi PERLU SOSIALISASI ke Kanit, Kadept, & Kadiv unit terkait. Daftar dipisahkan per unit agar mudah dipantau.'
                : 'Pemantauan progres sosialisasi dokumen (hanya lihat) dikelompokkan per unit berdasarkan 5 dokumen PDF wajib Portal UMAN.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-amber-900">
            {totalPendingAllUnits} Perlu Sosialisasi
          </span>
          <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-slate-700">
            Belum Diisi: {counts.belumDiisi}
          </span>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800">
            Menunggu Kelengkapan: {counts.perluKelengkapan}
          </span>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800">
            Selesai (5/5 PDF): {counts.selesai}
          </span>
          <button
            type="button"
            onClick={() => jumpToProject('umand')}
            className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/25 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#004E82] hover:bg-sky-50"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Portal UMAN</span>
          </button>
        </div>
      </div>

      {/* Admin QR & Direktur overall summary per unit */}
      {pendingUnitsSummary.length > 0 && (
        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/60 px-3.5 py-2.5 text-xs text-slate-700 flex flex-wrap items-center gap-1.5">
          <span className="font-bold text-[#004E82] mr-1">Ringkasan per unit:</span>
          {pendingUnitsSummary.map((entry) => (
            <button
              key={entry.unit}
              type="button"
              onClick={() => {
                setSelectedUnitFilter(entry.unit);
                setExpandedUnitSections((prev) => ({ ...prev, [entry.unit]: true }));
              }}
              className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-800 hover:border-[#0065A4] hover:text-[#004E82] transition-colors"
            >
              <span>{entry.unit}</span>
              <span className="font-mono font-bold text-amber-700">({entry.pendingCount})</span>
            </button>
          ))}
        </div>
      )}

      {/* Unit Filter Bar ("Semua" + each unit name) */}
      {renderUnitFilterBar()}

      {/* Search & Status Filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor dokumen, judul, unit, atau status tahap 7..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 py-2 text-xs text-slate-900 focus:bg-white focus:border-[#0065A4] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | Stage7ProgressStatus)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#0065A4] focus:outline-none"
        >
          <option value="all">Semua Status Tahap 7</option>
          <option value="belum_diisi">Belum Diisi</option>
          <option value="menunggu_kelengkapan">Menunggu Kelengkapan Dokumen</option>
          <option value="dalam_proses">Dalam Proses</option>
          <option value="lengkap">Lengkap</option>
          <option value="selesai">Selesai</option>
        </select>
      </div>

      {/* Grouped Collapsible Sections Per Unit */}
      {renderGroupedUnitSections(compact ? groupedByUnit.slice(0, 6) : groupedByUnit)}

      {compact && groupedByUnit.length > 6 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => jumpToDocuments('approvals')}
            className="text-xs font-semibold text-[#0065A4] hover:underline"
          >
            Lihat seluruh {groupedByUnit.length} unit sosialisasi →
          </button>
        </div>
      )}

      {renderUmandStage7Modal()}
      {renderEvidenceDetailModal()}
      {renderPdfPreviewModal()}
    </div>
  );
};
