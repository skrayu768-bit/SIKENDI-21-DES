import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  Files,
  Hash,
  Lock,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';
import { useAppStore } from '../../context/AppStore';
import { groupMasterUnitsByDivision } from '../../data/masterData';
import {
  DOCUMENT_CATEGORIES,
  type DocumentCategory,
  type HospitalDocument,
  type HospitalUnit,
} from '../../types/qr';
import {
  analyzeDocumentHealth,
  canDownloadDocument,
  formatDisplayDocNumber,
  getDocumentCategoryLabel,
  VIEW_ONLY_OTHER_UNIT_LABEL,
} from '../../utils/documentLogic';
import { DocumentDetailModal } from './DocumentDetailModal';
import { PdfPreviewModal } from './PdfPreviewModal';

export type SearchModeKey = 'all' | 'insiden' | 'keyword';

interface IncidentPreset {
  label: string;
  query: string;
  synonyms: string[];
}

const INCIDENT_PRESETS: IncidentPreset[] = [
  {
    label: 'Pasien Jatuh',
    query: 'Pasien Jatuh',
    synonyms: ['pasien jatuh', 'jatuh', 'risiko jatuh', 'fall', 'morse', 'humpty', 'gelang kuning', 'skp 6'],
  },
  {
    label: 'Medication Error',
    query: 'Medication Error',
    synonyms: ['medication error', 'obat', 'high alert', 'lasa', 'farmasi', 'dosis', 'resep', 'pemberian obat', 'pkpo', 'skp 3'],
  },
  {
    label: 'Phlebitis',
    query: 'Phlebitis',
    synonyms: ['phlebitis', 'flebitis', 'infus', 'akses vena', 'kanulasi', 'iv', 'ppi', 'infeksi'],
  },
  {
    label: 'IDO',
    query: 'IDO',
    synonyms: ['ido', 'infeksi daerah operasi', 'operasi', 'bedah', 'steril', 'ppi', 'kamar operasi', 'ot'],
  },
  {
    label: 'KNC',
    query: 'KNC',
    synonyms: ['knc', 'kejadian nyaris cedera', 'insiden', 'keselamatan pasien', 'ikp', 'pelaporan insiden'],
  },
  {
    label: 'KTC',
    query: 'KTC',
    synonyms: ['ktc', 'kejadian tidak cedera', 'insiden', 'keselamatan pasien', 'ikp', 'pelaporan insiden'],
  },
  {
    label: 'KTD',
    query: 'KTD',
    synonyms: ['ktd', 'kejadian tidak diharapkan', 'insiden', 'keselamatan pasien', 'ikp', 'rca', 'mutu'],
  },
  {
    label: 'Salah Identifikasi',
    query: 'Salah Identifikasi',
    synonyms: ['salah identifikasi', 'identifikasi', 'identifikasi pasien', 'gelang identitas', 'nama', 'tanggal lahir', 'skp 1'],
  },
  {
    label: 'Kejadian Sentinel',
    query: 'Kejadian Sentinel',
    synonyms: ['sentinel', 'kejadian sentinel', 'rca', 'akar masalah', 'keselamatan pasien', 'insiden', 'ikp', 'direktur'],
  },
  {
    label: 'Code Blue',
    query: 'Code Blue',
    synonyms: ['code blue', 'henti jantung', 'resusitasi', 'bhd', 'gawat darurat', 'igd', 'icu', 'emergensi'],
  },
];

const KEYWORD_PRESETS = [
  'Antibiotik',
  'Anestesi',
  'Keselamatan Pasien',
  'Rekam Medis',
  'Pencegahan Infeksi',
  'Hand Hygiene',
  'Triase',
  'High Alert',
  'Informed Consent',
  'Sterilisasi',
  'Transfer Pasien',
  'Pengendalian Dokumen',
];

const QUICK_DOCUMENT_FILTERS: DocumentCategory[] = [
  'SPO',
  'Kebijakan',
  'Pedoman',
  'Panduan',
  'SK',
  'Program Kerja',
  'Laporan Evaluasi',
];

function extractFullDocumentBody(doc: HospitalDocument): string {
  const chunks: string[] = [];
  if (doc.description) chunks.push(doc.description);
  if (doc.tags?.length) chunks.push(doc.tags.join(' '));
  if (doc.spoData) {
    const s = doc.spoData;
    chunks.push(
      s.title,
      s.definition,
      s.purpose,
      s.policy,
      s.procedure,
      s.relatedUnits,
      s.references ?? '',
      s.relatedDocuments ?? ''
    );
  }
  if (doc.kebijakanData) {
    const k = doc.kebijakanData;
    chunks.push(
      k.title,
      k.policyStatement,
      k.purpose,
      k.scope,
      k.definition,
      k.responsibility ?? '',
      k.responsibilities ?? '',
      k.procedure,
      k.relatedUnits ?? '',
      k.references ?? '',
      k.attachments ?? ''
    );
  }
  if (doc.reviewHistory?.length) {
    for (const r of doc.reviewHistory) {
      if (r.notes) chunks.push(r.notes);
      if (r.changeDescription) chunks.push(r.changeDescription);
    }
  }
  return chunks.filter(Boolean).join(' ');
}

function buildSnippet(source: string, terms: string[]): string | null {
  if (!source.trim() || terms.length === 0) return null;
  const cleaned = source.replace(/\s+/g, ' ').trim();
  const lower = cleaned.toLowerCase();
  for (const term of terms) {
    if (term.length < 2) continue;
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(cleaned.length, idx + term.length + 110);
      const prefix = start > 0 ? '…' : '';
      const suffix = end < cleaned.length ? '…' : '';
      return `${prefix}${cleaned.slice(start, end)}${suffix}`;
    }
  }
  return null;
}

interface SearchMatchResult {
  doc: HospitalDocument;
  score: number;
  matchedFields: string[];
  snippet: string | null;
}

export const SmartSearchTab: React.FC = () => {
  const {
    currentUser,
    visibleDocuments: documents,
    masterUnits,
    recordDocumentAccess,
  } = useAppStore();

  const [searchMode, setSearchMode] = useState<SearchModeKey>('all');
  const [query, setQuery] = useState('');
  const [unitFilter, setUnitFilter] = useState<HospitalUnit | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'ALL'>('ALL');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);

  const groupedUnits = useMemo(() => groupMasterUnitsByDivision(masterUnits), [masterUnits]);

  const nonArchivedDocs = useMemo(
    () => documents.filter((d) => d.stage !== 'archived'),
    [documents]
  );

  const matchedResults = useMemo<SearchMatchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const rawTokens = q.split(/[\s,.;:/()-]+/).filter((t) => t.length >= 2);

    // Expand incident synonyms when in 'insiden' mode
    const expandedTerms = new Set<string>(rawTokens);
    if (q) expandedTerms.add(q);
    if (searchMode === 'insiden' && q) {
      for (const preset of INCIDENT_PRESETS) {
        if (
          preset.label.toLowerCase().includes(q) ||
          q.includes(preset.label.toLowerCase()) ||
          preset.synonyms.some((syn) => syn === q || q.includes(syn))
        ) {
          preset.synonyms.forEach((syn) => expandedTerms.add(syn));
        }
      }
    }
    const termList = Array.from(expandedTerms);

    const scoped = nonArchivedDocs.filter((doc) => {
      if (unitFilter !== 'ALL' && doc.unit !== unitFilter) return false;
      if (categoryFilter !== 'ALL' && doc.category !== categoryFilter) return false;
      return true;
    });

    if (!q) {
      return scoped.map((doc) => ({
        doc,
        score: 100,
        matchedFields: [],
        snippet: null,
      }));
    }

    return scoped
      .map((doc) => {
        const catLabel = getDocumentCategoryLabel(doc.category);
        const bodyText = extractFullDocumentBody(doc);
        const lowerNumber = doc.docNumber.toLowerCase();
        const lowerTitle = doc.title.toLowerCase();
        const lowerUnit = doc.unit.toLowerCase();
        const lowerCat = `${doc.category} ${catLabel}`.toLowerCase();
        const lowerTags = doc.tags.join(' ').toLowerCase();
        const lowerBody = bodyText.toLowerCase();

        let score = 0;
        const fields = new Set<string>();

        if (lowerNumber.includes(q)) {
          score += searchMode === 'all' ? 80 : 40;
          fields.add('Nomor Dokumen');
        }
        if (lowerTitle.includes(q)) {
          score += 75;
          fields.add('Judul Dokumen');
        }
        if (lowerUnit.includes(q)) {
          score += 40;
          fields.add('Unit');
        }
        if (lowerCat.includes(q)) {
          score += 35;
          fields.add('Jenis Dokumen');
        }
        if (lowerTags.includes(q)) {
          score += 50;
          fields.add('Kata Kunci / Tag');
        }
        if (lowerBody.includes(q)) {
          score += searchMode === 'all' ? 30 : 60;
          fields.add(searchMode === 'insiden' ? 'Terkait Insiden / Isi Dokumen' : 'Isi Dokumen');
        }

        for (const term of termList) {
          if (lowerNumber.includes(term)) {
            score += 20;
            fields.add('Nomor Dokumen');
          }
          if (lowerTitle.includes(term)) {
            score += 25;
            fields.add('Judul Dokumen');
          }
          if (lowerTags.includes(term)) {
            score += 22;
            fields.add('Kata Kunci / Tag');
          }
          if (lowerUnit.includes(term)) {
            score += 14;
            fields.add('Unit');
          }
          if (lowerCat.includes(term)) {
            score += 12;
            fields.add('Jenis Dokumen');
          }
          if (lowerBody.includes(term)) {
            score += searchMode === 'insiden' ? 28 : 20;
            fields.add(searchMode === 'insiden' ? 'Terkait Insiden / Isi Dokumen' : 'Isi Dokumen');
          }
        }

        const snippet = score > 0 ? buildSnippet(bodyText, termList) : null;
        return {
          doc,
          score,
          matchedFields: Array.from(fields),
          snippet,
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title));
  }, [nonArchivedDocs, query, searchMode, unitFilter, categoryFilter]);

  const selectedDoc = useMemo(
    () => documents.find((d) => d.id === selectedDocId) ?? null,
    [documents, selectedDocId]
  );

  const previewDoc = useMemo(
    () => documents.find((d) => d.id === previewDocId) ?? null,
    [documents, previewDocId]
  );

  const hasActiveFilter = Boolean(
    query.trim() || unitFilter !== 'ALL' || categoryFilter !== 'ALL'
  );

  const handleReset = () => {
    setQuery('');
    setUnitFilter('ALL');
    setCategoryFilter('ALL');
  };

  const modeOptions: Array<{
    id: SearchModeKey;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'all',
      label: 'All Documents',
      subtitle: 'Cari seluruh dokumen berdasarkan judul, nomor, unit, atau jenis',
      icon: Files,
    },
    {
      id: 'insiden',
      label: 'By Insiden',
      subtitle: 'Cari regulasi/SPO terkait insiden keselamatan pasien (Pasien Jatuh, Medication Error, IDO, KNC/KTD, dll.)',
      icon: AlertTriangle,
    },
    {
      id: 'keyword',
      label: 'By Kata Kunci',
      subtitle: 'Cari mendalam pada judul, tag, dan seluruh isi prosedur/kebijakan dokumen',
      icon: Hash,
    },
  ];

  const activePlaceholder =
    searchMode === 'insiden'
      ? 'Ketik jenis insiden (mis. Pasien Jatuh, Medication Error, Phlebitis, IDO, KNC, KTC, KTD, Salah Identifikasi)...'
      : searchMode === 'keyword'
      ? 'Ketik kata kunci isi dokumen (mis. Antibiotik, Anestesi, Hand Hygiene, High Alert, Triase, Informed Consent)...'
      : 'Ketik judul dokumen, nomor dokumen (mis. SPO/MHKN/...), jenis dokumen, atau nama unit...';

  return (
    <div className="space-y-6">
      {/* Search Hero Box */}
      <div className="glass-panel p-5 sm:p-6">
        <div className="max-w-5xl space-y-4">
          {/* Search Bar — placed above heading/title */}
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={activePlaceholder}
                  aria-label="Kolom pencarian dokumen"
                  className="w-full rounded-full border border-white/80 bg-white/90 pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0065A4] focus:outline-none focus:ring-2 focus:ring-[#0065A4]/20 shadow-xs"
                />
              </div>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white/85 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:border-[#0065A4] hover:text-[#0065A4] transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </form>

          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Cari Dokumen — Pencarian Dokumen Terkendali SiKENDI
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Temukan regulasi rumah sakit dengan cepat berdasarkan seluruh dokumen, jenis insiden
                klinis, maupun kata kunci di dalam isi dokumen sesuai hak akses akun Anda.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0065A4]/20 bg-[#0065A4]/8 px-3 py-1 text-xs font-semibold text-[#004E82]">
              <FileSearch className="w-3.5 h-3.5" />
              <span>{matchedResults.length} dokumen cocok</span>
            </span>
          </div>

          {/* 3 Mode Pencarian */}
          <div
            role="tablist"
            aria-label="Mode Pencarian Dokumen"
            className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          >
            {modeOptions.map((opt) => {
              const Icon = opt.icon;
              const isActive = searchMode === opt.id;
              return (
                <button
                  key={opt.id}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => setSearchMode(opt.id)}
                  className={`text-left rounded-2xl border px-3.5 py-2.5 transition-all flex items-start gap-2.5 ${
                    isActive
                      ? 'border-[#0065A4] bg-[#0065A4]/10 shadow-xs'
                      : 'border-white/85 bg-white/75 hover:border-[#0065A4]/35 hover:bg-white'
                  }`}
                >
                  <span
                    className={`mt-0.5 w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-[#0065A4] text-white'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p
                      className={`text-xs font-bold ${
                        isActive ? 'text-[#004E82]' : 'text-slate-800'
                      }`}
                    >
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-slate-500 leading-snug mt-0.5 line-clamp-2">
                      {opt.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filter Dropdown Row */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter unit pencarian dokumen"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value as HospitalUnit | 'ALL')}
              className="rounded-full border border-white/85 bg-white/85 px-3.5 py-1.5 text-xs font-medium text-slate-700 focus:border-[#0065A4] focus:outline-none"
            >
              <option value="ALL">Semua Unit ({nonArchivedDocs.length})</option>
              {groupedUnits.map((group) => (
                <optgroup key={group.division} label={group.division}>
                  {group.units.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.code} — {u.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              aria-label="Filter jenis dokumen"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as DocumentCategory | 'ALL')}
              className="rounded-full border border-white/85 bg-white/85 px-3.5 py-1.5 text-xs font-medium text-slate-700 focus:border-[#0065A4] focus:outline-none"
            >
              <option value="ALL">Semua Jenis Dokumen</option>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {getDocumentCategoryLabel(c)}
                </option>
              ))}
            </select>
          </div>

          {/* Mode-Specific Quick Preset Chips */}
          {searchMode === 'insiden' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-semibold text-amber-800 mr-1">
                Pilih Cepat Insiden:
              </span>
              {INCIDENT_PRESETS.map((preset) => {
                const active = query.trim().toLowerCase() === preset.query.toLowerCase();
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setQuery(active ? '' : preset.query)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-amber-200 bg-amber-50/80 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          )}

          {searchMode === 'keyword' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-semibold text-[#004E82] mr-1">
                Kata Kunci Populer:
              </span>
              {KEYWORD_PRESETS.map((kw) => {
                const active = query.trim().toLowerCase() === kw.toLowerCase();
                return (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => setQuery(active ? '' : kw)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#0065A4] bg-[#0065A4] text-white'
                        : 'border-[#0065A4]/25 bg-sky-50/75 text-[#004E82] hover:bg-[#0065A4]/15'
                    }`}
                  >
                    {kw}
                  </button>
                );
              })}
            </div>
          )}

          {searchMode === 'all' && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-semibold text-slate-500 mr-1">Jenis dokumen:</span>
              {QUICK_DOCUMENT_FILTERS.map((cat) => {
                const active = categoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(active ? 'ALL' : cat)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#0065A4] bg-[#0065A4] text-white'
                        : 'border-white/85 bg-white/75 text-slate-700 hover:border-[#0065A4]/40 hover:bg-[#0065A4]/10 hover:text-[#004E82]'
                    }`}
                  >
                    {getDocumentCategoryLabel(cat)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Results Area */}
      <div className="glass-panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900">
            Hasil Pencarian Dokumen ({matchedResults.length})
          </h3>
          <span className="text-xs text-slate-500">
            Mode aktif:{' '}
            <strong className="text-[#004E82]">
              {modeOptions.find((m) => m.id === searchMode)?.label}
            </strong>
            {hasActiveFilter ? ' · Disaring sesuai kriteria' : ' · Seluruh dokumen yang dapat diakses'}
          </span>
        </div>

        {matchedResults.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <FileSearch className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-800">
              Tidak ada dokumen yang cocok dengan pencarian Anda.
            </p>
            <p className="text-xs text-slate-500">
              Coba ganti mode pencarian (All Documents / By Insiden / By Kata Kunci), gunakan kata
              kunci lebih umum, atau reset filter unit.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {matchedResults.map(({ doc, matchedFields, snippet }) => {
              const health = analyzeDocumentHealth(doc);
              const allowDownload = canDownloadDocument(currentUser, doc);
              const displayDocNumber = formatDisplayDocNumber(doc);
              return (
                <div key={doc.id} className="py-4 first:pt-1 last:pb-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-[#0065A4]">
                        {getDocumentCategoryLabel(doc.category)}
                      </span>
                      {displayDocNumber && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{displayDocNumber}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Unit {doc.unit}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#00A63E]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {health.statusLabel}
                    </span>
                  </div>

                  <h4 className="text-sm font-bold text-slate-900">{doc.title}</h4>

                  {matchedFields.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {matchedFields.map((field) => (
                        <span
                          key={field}
                          className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-[#004E82]"
                        >
                          <Tag className="w-2.5 h-2.5" />
                          <span>Cocok di {field}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {snippet ? (
                    <p className="text-xs text-slate-600 bg-slate-50/90 border border-slate-200/70 rounded-xl px-3 py-2 leading-relaxed">
                      {snippet}
                    </p>
                  ) : doc.description ? (
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                      {doc.description}
                    </p>
                  ) : null}

                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        recordDocumentAccess(doc.id, 'preview');
                        setPreviewDocId(doc.id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#0065A4]/25 bg-[#0065A4]/10 px-3.5 py-1.5 text-xs font-semibold text-[#004E82] hover:bg-[#0065A4]/15 transition-colors"
                    >
                      <FileSearch className="w-3.5 h-3.5" />
                      <span>Pratinjau PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        recordDocumentAccess(doc.id, 'view');
                        setSelectedDocId(doc.id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/85 px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:border-[#0065A4] hover:text-[#0065A4] transition-colors"
                    >
                      {allowDownload ? 'Buka Detail & Unduh' : 'Buka Detail'}
                    </button>
                    {!allowDownload && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                        <Lock className="w-3 h-3 shrink-0" />
                        <span>{VIEW_ONLY_OTHER_UNIT_LABEL}</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <DocumentDetailModal document={selectedDoc} onClose={() => setSelectedDocId(null)} />
      <PdfPreviewModal document={previewDoc} onClose={() => setPreviewDocId(null)} />
    </div>
  );
};
