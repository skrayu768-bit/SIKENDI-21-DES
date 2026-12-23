import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, FileText, Loader2, Upload, X } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import type { HospitalDocument } from '../../types/qr';
import { formatDisplayDocNumber } from '../../utils/documentLogic';
import { useAppStore } from '../../context/AppStore';

export const MAX_LEGACY_PDF_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

export function hasUploadedOrStoredPdf(doc: Pick<
  HospitalDocument,
  | 'hasUploadedPdf'
  | 'pdfFileBase64'
  | 'uploadedPdfBase64'
  | 'signedPdfBase64'
  | 'postCcPdfBase64'
  | 'legacyPdfVaultKey'
>): boolean {
  return Boolean(
    doc.hasUploadedPdf ||
      doc.pdfFileBase64 ||
      doc.uploadedPdfBase64 ||
      doc.signedPdfBase64 ||
      doc.postCcPdfBase64 ||
      doc.legacyPdfVaultKey
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

async function validateSelectedPdfFile(file: File): Promise<{ ok: true; pageCount: number } | { ok: false; error: string }> {
  const mime = (file.type || '').trim().toLowerCase();
  if (mime && mime !== 'application/pdf') {
    return {
      ok: false,
      error: 'Format file tidak didukung. Pilih file berformat PDF (application/pdf).',
    };
  }
  if (file.size === 0) {
    return {
      ok: false,
      error: 'File PDF kosong (0 byte) atau rusak. Silakan pilih file PDF lain.',
    };
  }
  if (file.size > MAX_LEGACY_PDF_SIZE_BYTES) {
    return {
      ok: false,
      error: `Ukuran file (${formatFileSize(file.size)}) melebihi batas maksimum 20 MB.`,
    };
  }
  try {
    const headerBuf = await file.slice(0, Math.min(1024, file.size)).arrayBuffer();
    const headerText = new TextDecoder('latin1').decode(headerBuf);
    if (!headerText.includes('%PDF-')) {
      return {
        ok: false,
        error: 'Isi file bukan dokumen PDF asli. Pastikan file benar-benar PDF yang valid.',
      };
    }
    const fullBytes = new Uint8Array(await file.arrayBuffer());
    const parsed = await PDFDocument.load(fullBytes, { ignoreEncryption: true });
    const pageCount = parsed.getPageCount();
    if (pageCount < 1) {
      return {
        ok: false,
        error: 'File PDF tidak memiliki halaman yang dapat dibaca.',
      };
    }
    return { ok: true, pageCount };
  } catch {
    return {
      ok: false,
      error: 'File PDF rusak atau tidak dapat dibuka. Silakan pilih file PDF lain yang valid.',
    };
  }
}

interface LegacyPdfUploadModalProps {
  document: HospitalDocument | null;
  onClose: () => void;
  onUploaded?: () => void;
}

export const LegacyPdfUploadModal: React.FC<LegacyPdfUploadModalProps> = ({
  document: doc,
  onClose,
  onUploaded,
}) => {
  const { uploadLegacyMasterPdf } = useAppStore();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validating, setValidating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setSelectedFile(null);
    setPageCount(null);
    setIsDragging(false);
    setValidating(false);
    setUploading(false);
    setErrorMsg('');
  }, [doc?.id]);

  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, uploading, onClose]);

  if (!doc) return null;

  const isReplace = hasUploadedOrStoredPdf(doc);
  const displayNumber = formatDisplayDocNumber(doc) || '-';

  const handlePickFile = async (file: File | null | undefined) => {
    if (!file) return;
    setErrorMsg('');
    setSelectedFile(null);
    setPageCount(null);
    setValidating(true);
    try {
      const check = await validateSelectedPdfFile(file);
      if (!check.ok) {
        setErrorMsg(check.error);
        return;
      }
      setSelectedFile(file);
      setPageCount(check.pageCount);
    } finally {
      setValidating(false);
    }
  };

  const handleSubmit = async () => {
    if (!selectedFile || uploading || validating) return;
    setErrorMsg('');
    setUploading(true);
    try {
      const res = await uploadLegacyMasterPdf(doc.id, selectedFile);
      if (!res.ok) {
        setErrorMsg(res.error || 'Gagal mengunggah file PDF.');
        return;
      }
      onUploaded?.();
      onClose();
    } finally {
      setUploading(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legacy-pdf-upload-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !uploading) onClose();
      }}
      className="fixed inset-0 z-[80] bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <h2 id="legacy-pdf-upload-title" className="text-base font-bold text-slate-900">
              {isReplace ? 'Ganti PDF Dokumen' : 'Unggah PDF Dokumen'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              File PDF disimpan permanen di server dan langsung terhubung ke dokumen ini.
            </p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Tutup dialog unggah PDF"
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Read-only document info */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 text-xs">
            <div>
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block">
                Nama Dokumen
              </span>
              <p className="font-semibold text-slate-900 mt-0.5">{doc.title}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <div>
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block">
                  Nomor Dokumen
                </span>
                <p className="font-mono font-semibold text-[#004E82] mt-0.5">{displayNumber}</p>
              </div>
              <div>
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide block">
                  Versi / Kategori
                </span>
                <p className="font-medium text-slate-700 mt-0.5">
                  {doc.version} · {doc.category}
                </p>
              </div>
            </div>
          </div>

          {/* Drag-drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!uploading) setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (uploading) return;
              const dropped = e.dataTransfer.files?.[0];
              void handlePickFile(dropped);
            }}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-[#0065A4] bg-[#0065A4]/[0.06]'
                : selectedFile
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-slate-300 bg-slate-50/50 hover:border-[#0065A4]/60'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              disabled={uploading || validating}
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                void handlePickFile(picked);
              }}
            />

            <div className="flex flex-col items-center gap-2">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center ${
                  selectedFile ? 'bg-emerald-100 text-emerald-700' : 'bg-[#0065A4]/10 text-[#0065A4]'
                }`}
              >
                {validating ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : selectedFile ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </div>

              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-800">
                  {validating
                    ? 'Memvalidasi keaslian file PDF...'
                    : 'Tarik & lepas file PDF di sini'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Hanya format PDF asli · Ukuran maksimum 20 MB
                </p>
              </div>

              <button
                type="button"
                disabled={uploading || validating}
                onClick={() => inputRef.current?.click()}
                className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[#0065A4]/30 bg-white px-4 py-1.5 text-xs font-semibold text-[#004E82] hover:bg-[#0065A4] hover:text-white transition-colors disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{selectedFile ? 'Pilih File PDF Lain' : 'Pilih file PDF'}</span>
              </button>
            </div>
          </div>

          {/* Selected file summary */}
          {selectedFile && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <p className="font-semibold text-emerald-950 truncate">{selectedFile.name}</p>
                  <p className="text-[11px] text-emerald-800">
                    {formatFileSize(selectedFile.size)}
                    {pageCount ? ` · ${pageCount} halaman` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setSelectedFile(null);
                  setPageCount(null);
                  setErrorMsg('');
                }}
                aria-label="Hapus file terpilih"
                className="rounded-full p-1 text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Mengunggah PDF tidak mengubah status, versi, nomor dokumen, kategori, tanggal,
            penandatangan, maupun alur persetujuan.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!selectedFile || uploading || validating}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0065A4] hover:bg-[#004E82] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {uploading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Mengunggah...</span>
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                <span>{isReplace ? 'Simpan Pengganti' : 'Unggah'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
