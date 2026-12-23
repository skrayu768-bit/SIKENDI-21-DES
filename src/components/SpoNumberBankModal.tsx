import React, { useEffect, useState } from 'react';
import { AlertTriangle, Layers, X } from 'lucide-react';
import { useAppStore } from '../context/AppStore';
import {
  formatSpoSeqNumber,
  getSpoBankBlockSize,
  getSpoBankMaxNumber,
  getSpoUnitDisplayLabel,
  isSpoNursingUnitCode,
} from '../utils/documentLogic';

interface SpoNumberBankModalProps {
  open: boolean;
  unitCode: string;
  usedCount?: number;
  onClose: () => void;
  onExpanded?: (newBankMax: number) => void;
}

export const SpoNumberBankModal: React.FC<SpoNumberBankModalProps> = ({
  open,
  unitCode,
  usedCount,
  onClose,
  onExpanded,
}) => {
  const { currentUser, masterUnits, spoBankMaxByUnit, expandSpoNumberBank } = useAppStore();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open, unitCode]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !currentUser || currentUser.role !== 'admin_qr') {
    return null;
  }

  const cleanUnitCode = unitCode.trim().toUpperCase() || 'MED';
  const isNursing = isSpoNursingUnitCode(cleanUnitCode, masterUnits);
  const blockSize = getSpoBankBlockSize(cleanUnitCode, masterUnits);
  const currentMax = getSpoBankMaxNumber(cleanUnitCode, masterUnits, spoBankMaxByUnit);
  const nextMax = currentMax + blockSize;
  const currentRange = `001–${formatSpoSeqNumber(currentMax)}`;
  const addedRange = `${formatSpoSeqNumber(currentMax + 1)}–${formatSpoSeqNumber(nextMax)}`;
  const newTotalRange = `001–${formatSpoSeqNumber(nextMax)}`;
  const unitLabel = getSpoUnitDisplayLabel(cleanUnitCode, masterUnits);

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('Mohon isi alasan singkat penambahan bank nomor (minimal 3 karakter).');
      return;
    }
    const res = expandSpoNumberBank(cleanUnitCode, trimmed);
    if (!res.ok) {
      setError(res.error || 'Gagal menambah bank nomor SPO.');
      return;
    }
    onExpanded?.(res.bank?.bankMax ?? nextMax);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="spo-bank-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0065A4]/10 text-[#0065A4]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h3 id="spo-bank-modal-title" className="text-sm font-bold text-slate-900">
                Konfirmasi Tambah Bank Nomor SPO
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Unit {unitLabel} ({cleanUnitCode}) · {isNursing ? 'Kategori Nursing (+500)' : 'Unit Umum (+250)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Tutup dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="space-y-4 px-5 py-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Rentang aktif akan diperluas dari <span className="font-mono">{currentRange}</span> menjadi{' '}
                  <span className="font-mono">{newTotalRange}</span>.
                </p>
                <p className="text-[11px] text-amber-800">
                  Blok lanjutan baru: <span className="font-mono font-bold">{addedRange}</span> (+{blockSize} nomor).
                  {typeof usedCount === 'number' ? ` Saat ini terpakai ${usedCount} dari ${currentMax}.` : ''}
                </p>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="spo-bank-reason" className="block text-xs font-semibold text-slate-700">
              Alasan Penambahan Bank Nomor <span className="text-rose-600">*</span>
            </label>
            <textarea
              id="spo-bank-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Contoh: Bank nomor unit sudah penuh karena penambahan SPO layanan baru 2026."
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#0065A4] focus:outline-none"
              autoFocus
            />
            {error && <p className="mt-1 text-[11px] font-medium text-rose-600">{error}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-full bg-[#0065A4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#004E82]"
            >
              Tambah +{blockSize} Nomor
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
