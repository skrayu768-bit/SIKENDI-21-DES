import React, { useState } from 'react';
import { Check, Download, Eye, Lock } from 'lucide-react';
import type {
  HospitalDocument,
  ManualSignatureStatus,
  ManualSignerKey,
  ReleaseMilestoneItem,
} from '../../types/qr';
import {
  buildTitleSyncedFileName,
  getDocumentWorkflowPolicy,
  MANUAL_SIGNATURE_STATUS_LABELS,
  VIEW_ONLY_OTHER_UNIT_LABEL,
} from '../../utils/documentLogic';
import { formatWibDateOnly, formatWibDateTime } from '../../utils/wibTime';

function stripFileExtension(fileName: string): string {
  return fileName.replace(/\.(docx|doc|pdf)$/i, '').trim();
}

export interface FormattedDetailFileName {
  displayText: string;
  tooltipText: string;
}

/**
 * Formats the paired Word & PDF filenames into a single readable non-monospace line:
 * "Nama file: [base name without extension] · .docx / .pdf"
 * without modifying any underlying document file names.
 */
export function formatDetailFileNameDisplay(
  wordFileName?: string | null,
  pdfFileName?: string | null
): FormattedDetailFileName {
  const cleanWord = wordFileName && wordFileName !== '-' ? wordFileName.trim() : '';
  const cleanPdf = pdfFileName && pdfFileName !== '-' ? pdfFileName.trim() : '';

  if (!cleanWord && !cleanPdf) {
    return {
      displayText: 'Nama file: -',
      tooltipText: 'Belum ada berkas terlampir',
    };
  }

  const wordBase = cleanWord ? stripFileExtension(cleanWord) : '';
  const pdfBase = cleanPdf ? stripFileExtension(cleanPdf) : '';

  if (cleanWord && cleanPdf) {
    const baseName = wordBase || pdfBase;
    return {
      displayText: `Nama file: ${baseName} · .docx / .pdf`,
      tooltipText: `Word: ${cleanWord} · PDF: ${cleanPdf}`,
    };
  }

  if (cleanWord) {
    return {
      displayText: `Nama file: ${wordBase} · .docx`,
      tooltipText: `Word: ${cleanWord}`,
    };
  }

  return {
    displayText: `Nama file: ${pdfBase} · .pdf`,
    tooltipText: `PDF: ${cleanPdf}`,
  };
}

export function getSignerStageCaption(signerKey: ManualSignerKey): string {
  switch (signerKey) {
    case 'kanit':
    case 'programPic':
      return 'Prepared by';
    case 'kadeptKadiv':
      return 'Reviewed by';
    case 'direktur':
      return 'Approved by';
  }
}

function getDisplayMilestoneTitle(milestone: ReleaseMilestoneItem): string {
  if (milestone.key === 'qr_verified' && milestone.label === 'Verifikasi QR Selesai') {
    return 'Verifikasi QR';
  }
  return milestone.label;
}

function getDisplayMilestoneStatus(
  milestone: ReleaseMilestoneItem,
  state: 'completed' | 'in_progress' | 'pending'
): string {
  if (state === 'pending') {
    return 'Menunggu';
  }
  if (milestone.statusLabel === 'Selesai (3/3 TTD Manual)') {
    return 'Selesai (3/3 TTD)';
  }
  return milestone.statusLabel;
}

interface DocumentFinalStageStepperProps {
  milestones: ReleaseMilestoneItem[];
}

export const DocumentFinalStageStepper: React.FC<DocumentFinalStageStepperProps> = ({
  milestones,
}) => {
  const [openTooltipKey, setOpenTooltipKey] = useState<string | null>(null);

  const completedCount = milestones.filter((m) => m.completed).length;
  const totalCount = milestones.length;
  const allCompleted = totalCount > 0 && completedCount === totalCount;
  const firstIncompleteIdx = milestones.findIndex((m) => !m.completed);

  const badgeToneClass = allCompleted
    ? 'border-emerald-200 bg-emerald-50 text-[#008532]'
    : completedCount > 0
    ? 'border-[#0065A4]/25 bg-[#EFF7FD] text-[#005A94]'
    : 'border-amber-200 bg-amber-50 text-amber-800';

  const desktopGridColsClass =
    totalCount === 3
      ? 'lg:grid-cols-3'
      : totalCount === 5
      ? 'lg:grid-cols-5'
      : 'lg:grid-cols-4';

  const resolveStepState = (
    m: ReleaseMilestoneItem,
    idx: number
  ): 'completed' | 'in_progress' | 'pending' => {
    if (m.completed) return 'completed';
    if (idx === firstIncompleteIdx) return 'in_progress';
    return 'pending';
  };

  const renderCircle = (
    m: ReleaseMilestoneItem,
    idx: number,
    state: 'completed' | 'in_progress' | 'pending'
  ) => {
    const titleLabel = getDisplayMilestoneTitle(m);
    const picText = m.pic && m.pic.trim() && m.pic !== '-' ? m.pic : '-';
    const fullTimeText = m.date && m.date !== '-' ? formatWibDateTime(m.date) : '-';
    const nativeTooltip = `${idx + 1}. ${titleLabel}\nPIC: ${picText}\nWaktu: ${fullTimeText}\nStatus: ${m.statusLabel}`;
    const isTooltipOpen = openTooltipKey === m.key;

    const circleVisualClass =
      state === 'completed'
        ? 'bg-[#00A63E] text-white border border-[#00A63E] shadow-[0_1px_2px_rgba(0,166,62,0.25)]'
        : state === 'in_progress'
        ? 'bg-white border-2 border-[#0065A4] text-[#0065A4]'
        : 'bg-slate-100 border border-slate-200 text-slate-500';

    return (
      <div className="relative shrink-0">
        <button
          type="button"
          title={nativeTooltip}
          aria-label={`Detail tahap ${idx + 1}: ${titleLabel}. PIC: ${picText}. Waktu: ${fullTimeText}`}
          aria-expanded={isTooltipOpen}
          onMouseEnter={() => setOpenTooltipKey(m.key)}
          onMouseLeave={() => setOpenTooltipKey((cur) => (cur === m.key ? null : cur))}
          onFocus={() => setOpenTooltipKey(m.key)}
          onBlur={() => setOpenTooltipKey((cur) => (cur === m.key ? null : cur))}
          onClick={() => setOpenTooltipKey((cur) => (cur === m.key ? null : m.key))}
          className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0065A4]/40 ${circleVisualClass}`}
        >
          {state === 'completed' ? (
            <Check className="w-4 h-4 stroke-[2.75]" aria-hidden="true" />
          ) : state === 'in_progress' ? (
            <span className="w-2.5 h-2.5 rounded-full bg-[#0065A4]" aria-hidden="true" />
          ) : (
            <span className="text-xs font-bold leading-none">{idx + 1}</span>
          )}
        </button>

        {isTooltipOpen && (
          <div
            role="tooltip"
            className={`absolute left-0 top-full mt-2 z-30 w-60 rounded-xl border border-slate-200 bg-slate-900/95 px-3 py-2.5 text-left text-xs text-white shadow-lg pointer-events-none ${
              idx === totalCount - 1 ? 'lg:left-auto lg:right-0' : ''
            }`}
          >
            <p className="font-semibold text-white leading-snug">
              {idx + 1}. {titleLabel}
            </p>
            <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-200">
              <p>
                <span className="text-slate-400">PIC:</span> {picText}
              </p>
              <p>
                <span className="text-slate-400">Waktu:</span> {fullTimeText}
              </p>
              <p>
                <span className="text-slate-400">Status:</span> {m.statusLabel}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Pelacakan Tahapan Dokumen"
      className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h4 className="text-[15px] sm:text-base font-bold text-slate-900 tracking-tight">
          Pelacakan Tahapan Dokumen
        </h4>
        <span
          className={`inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-semibold ${badgeToneClass}`}
        >
          {completedCount}/{totalCount} Selesai
        </span>
      </div>

      {/* Desktop Horizontal Stepper */}
      <div className={`hidden lg:grid ${desktopGridColsClass} gap-0`}>
        {milestones.map((m, idx) => {
          const state = resolveStepState(m, idx);
          const isLast = idx === totalCount - 1;
          const stepTitle = getDisplayMilestoneTitle(m);
          const statusText = getDisplayMilestoneStatus(m, state);
          const dateText =
            state === 'pending' || !m.date || m.date === '-'
              ? '-'
              : formatWibDateOnly(m.date, '-');

          return (
            <div key={m.key} className="min-w-0">
              <div className="flex items-center mb-3.5">
                {renderCircle(m, idx, state)}
                {!isLast && (
                  <div
                    aria-hidden="true"
                    className={`flex-1 h-[3px] rounded-full mx-2.5 ${
                      state === 'completed' ? 'bg-[#00A63E]' : 'bg-slate-200'
                    }`}
                  />
                )}
              </div>

              <div className={isLast ? 'pr-0' : 'pr-5'}>
                <p className="text-[13.5px] font-bold text-slate-900 leading-snug">
                  {idx + 1}. {stepTitle}
                </p>
                <p className="mt-1 text-[13px] text-slate-600 leading-snug">
                  Status: {statusText}
                </p>
                <p className="mt-1 text-[13px] text-slate-500 leading-snug">
                  {dateText}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tablet & Mobile Vertical Stepper */}
      <div className="flex flex-col lg:hidden">
        {milestones.map((m, idx) => {
          const state = resolveStepState(m, idx);
          const isLast = idx === totalCount - 1;
          const stepTitle = getDisplayMilestoneTitle(m);
          const statusText = getDisplayMilestoneStatus(m, state);
          const dateText =
            state === 'pending' || !m.date || m.date === '-'
              ? '-'
              : formatWibDateOnly(m.date, '-');

          return (
            <div key={m.key} className="flex items-stretch gap-3.5">
              <div className="flex flex-col items-center shrink-0">
                {renderCircle(m, idx, state)}
                {!isLast && (
                  <div
                    aria-hidden="true"
                    className={`w-[3px] flex-1 min-h-[24px] my-1.5 rounded-full ${
                      state === 'completed' ? 'bg-[#00A63E]' : 'bg-slate-200'
                    }`}
                  />
                )}
              </div>

              <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-5'}`}>
                <p className="text-sm font-bold text-slate-900 leading-snug">
                  {idx + 1}. {stepTitle}
                </p>
                <p className="mt-1 text-[13px] text-slate-600 leading-snug">
                  Status: {statusText}
                </p>
                <p className="mt-0.5 text-[13px] text-slate-500 leading-snug">
                  {dateText}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

interface DocumentDetailFileActionsProps {
  doc: HospitalDocument;
  allowDownload: boolean;
  onPreviewPdf: () => void;
  onDownloadWord: () => void;
  onDownloadPdf: () => void;
}

export const DocumentDetailFileActions: React.FC<DocumentDetailFileActionsProps> = ({
  doc,
  allowDownload,
  onPreviewPdf,
  onDownloadWord,
  onDownloadPdf,
}) => {
  const displayWordName =
    doc.finalWordFileName || doc.wordFileName
      ? buildTitleSyncedFileName(doc.title, doc.finalWordFileName || doc.wordFileName, '.docx')
      : '';
  const displayPdfName =
    doc.signedPdfFileName || doc.pdfFileName
      ? buildTitleSyncedFileName(doc.title, doc.signedPdfFileName || doc.pdfFileName, '.pdf')
      : '';

  const formattedFile = formatDetailFileNameDisplay(displayWordName, displayPdfName);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onPreviewPdf}
          className="inline-flex items-center gap-2 rounded-full border border-[#0065A4]/25 bg-[#EFF7FD] px-4 py-2 text-[13.5px] font-semibold text-[#005A94] hover:bg-[#0065A4] hover:text-white transition-colors cursor-pointer"
        >
          <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Pratinjau PDF</span>
        </button>

        {allowDownload ? (
          <>
            <button
              type="button"
              onClick={onDownloadWord}
              className="inline-flex items-center gap-2 rounded-full border border-slate-300/90 bg-white px-4 py-2 text-[13.5px] font-semibold text-slate-800 hover:border-[#0065A4]/50 hover:text-[#005A94] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Download Word</span>
            </button>

            <button
              type="button"
              onClick={onDownloadPdf}
              className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50/90 px-4 py-2 text-[13.5px] font-semibold text-[#008532] hover:bg-[#00A63E] hover:text-white transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Download PDF</span>
            </button>
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{VIEW_ONLY_OTHER_UNIT_LABEL}</span>
          </span>
        )}
      </div>

      <p
        title={formattedFile.tooltipText}
        className="text-xs text-slate-500 leading-relaxed break-words"
      >
        {formattedFile.displayText}
      </p>
    </div>
  );
};

interface DocumentManualSignatureSectionProps {
  doc: HospitalDocument;
  isAdminQr: boolean;
  isAlreadyReleased: boolean;
  onUpdateSignatureStatus: (
    docId: string,
    signerKey: ManualSignerKey,
    status: ManualSignatureStatus
  ) => void;
}

export const DocumentManualSignatureSection: React.FC<
  DocumentManualSignatureSectionProps
> = ({ doc, isAdminQr, isAlreadyReleased, onUpdateSignatureStatus }) => {
  const policy = getDocumentWorkflowPolicy(doc.category);
  const totalSigners = policy.requiredSigners.length;

  const signerEntries = policy.requiredSigners.map((signerKey) => {
    const sig =
      doc.manualSignatures[signerKey] ??
      (signerKey === 'programPic'
        ? {
            roleLabel: 'Ketua Program / PIC Penanggung Jawab',
            signerName: doc.programPicName || doc.picInputName || doc.createdBy,
            signerTitle: `Ketua Program / PIC Unit ${doc.unit}`,
            status: 'menunggu_ttd' as const,
          }
        : doc.manualSignatures.direktur);
    return { signerKey, sig };
  });

  const signedCount = signerEntries.filter(
    ({ sig }) => sig.status === 'sudah_ditandatangani'
  ).length;

  const gridColsClass =
    totalSigners === 1
      ? 'md:grid-cols-1 max-w-md'
      : totalSigners === 2
      ? 'md:grid-cols-2'
      : 'md:grid-cols-3';

  return (
    <section aria-label="Verifikasi Tanda Tangan Manual" className="space-y-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <h4 className="text-[15px] sm:text-base font-bold text-slate-900 tracking-tight">
          Verifikasi Tanda Tangan Manual
        </h4>
        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100/90 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
          {signedCount}/{totalSigners} Ditandatangani
        </span>
      </div>

      {totalSigners === 0 ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-[13px] text-slate-600 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          Dokumen ini tidak memerlukan tanda tangan manual tambahan.
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-4 ${gridColsClass}`}>
          {signerEntries.map(({ signerKey, sig }) => {
            const isSigned = sig.status === 'sudah_ditandatangani';
            const stageCaption = getSignerStageCaption(signerKey);
            const dateLabel =
              isSigned && sig.verifiedAt ? formatWibDateOnly(sig.verifiedAt, '-') : '-';
            const dateTooltip =
              isSigned && sig.verifiedAt
                ? `Terverifikasi: ${formatWibDateTime(sig.verifiedAt)}${
                    sig.verifiedBy ? ` oleh ${sig.verifiedBy}` : ''
                  }`
                : MANUAL_SIGNATURE_STATUS_LABELS[sig.status];

            const statusBadgeClass = isSigned
              ? 'border-emerald-200 bg-emerald-50 text-[#008532]'
              : sig.status === 'menunggu_ttd'
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-slate-100 text-slate-600';

            const statusBadgeLabel = isSigned
              ? 'Sudah Ditandatangani'
              : 'Menunggu Tanda Tangan';

            return (
              <div
                key={signerKey}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-4"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[11px] font-medium text-slate-400 leading-tight">
                    {stageCaption}
                  </p>
                  <p className="text-sm font-bold text-slate-900 leading-snug">
                    {sig.roleLabel}
                  </p>
                  <p className="text-[13px] font-normal text-slate-600 leading-snug pt-0.5 break-words">
                    {sig.signerName}
                  </p>
                </div>

                {isAdminQr && !isAlreadyReleased ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <select
                      aria-label={`Status tanda tangan ${sig.roleLabel}`}
                      value={sig.status}
                      onChange={(e) =>
                        onUpdateSignatureStatus(
                          doc.id,
                          signerKey,
                          e.target.value as ManualSignatureStatus
                        )
                      }
                      className="flex-1 min-w-[170px] rounded-full border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-[#0065A4] focus:bg-white focus:outline-none"
                    >
                      <option value="belum_diproses">Belum Diproses</option>
                      <option value="menunggu_ttd">Menunggu Tanda Tangan</option>
                      <option value="sudah_ditandatangani">Sudah Ditandatangani</option>
                    </select>
                    <span
                      title={dateTooltip}
                      className="text-xs text-slate-500 whitespace-nowrap"
                    >
                      {dateLabel}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span
                      title={MANUAL_SIGNATURE_STATUS_LABELS[sig.status]}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap ${statusBadgeClass}`}
                    >
                      {isSigned && <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" aria-hidden="true" />}
                      <span>{statusBadgeLabel}</span>
                    </span>
                    <span
                      title={dateTooltip}
                      className="text-xs text-slate-500 whitespace-nowrap"
                    >
                      {dateLabel}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
