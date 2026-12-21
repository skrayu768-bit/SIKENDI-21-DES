import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import type { DocumentCategory, DocumentReviewOutcome, DocumentReviewRecord, HospitalDocument } from '../types/qr';
import { formatWibDateOnly, formatWibDateTime } from './wibTime';
import { fetchMhknLogoBytes } from './spoGenerator';

export interface ReviewFormPrefill {
  docNumber?: string;
  title?: string;
  category?: DocumentCategory | string;
  unit?: string;
  effectiveDate?: string;
  functionalUnit?: string;
  revisionLabel?: string;
  reviewDate?: string;
  reviewerName?: string;
  reviewerTitle?: string;
  outcome?: DocumentReviewOutcome;
  changeDescription?: string;
  qrApprovedBy?: string;
  qrApprovedTitle?: string;
  qrApprovedAt?: string;
}

const BORDER_ALL = {
  top: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  left: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
  right: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
};

// Official MHKN Formulir Review Dokumen uses Times New Roman throughout
const FONT = 'Times New Roman';
// Exact natural aspect ratio of official LOGO_684a4f40_684a4f40.png (1122 x 329 px)
const LOGO_RATIO = 329 / 1122;

const OFFICIAL_JENIS_TOKENS: Array<{ label: string; sep: string; matches: string[] }> = [
  { label: 'Kebijakan', sep: '/', matches: ['kebijakan'] },
  { label: 'Pedoman', sep: '/', matches: ['pedoman'] },
  { label: 'Panduan', sep: '/', matches: ['panduan'] },
  { label: 'SPO', sep: '/', matches: ['spo'] },
  { label: 'Program Kerja', sep: '/', matches: ['program kerja'] },
  { label: 'SK Tim', sep: '/ ', matches: ['sk', 'sk tim'] },
  { label: 'Laporan Evaluasi)', sep: '', matches: ['laporan evaluasi'] },
];

function uint8ToBase64PngDataUri(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

function buildPrefill(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  overrides?: Partial<ReviewFormPrefill> | null
): ReviewFormPrefill {
  const rawDate = overrides?.reviewDate ?? record?.reviewDate ?? '';
  const formattedDate = rawDate
    ? /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? formatWibDateOnly(rawDate)
      : rawDate
    : '';

  const rawTitle = (overrides?.title ?? record?.docTitle ?? doc?.title ?? '').trim();
  const rawNumber = (overrides?.docNumber ?? record?.docNumber ?? doc?.docNumber ?? '').trim();
  const displayTitle = rawTitle
    ? rawNumber
      ? `${rawTitle} (${rawNumber})`
      : rawTitle
    : '';

  const rawUnit = (
    overrides?.functionalUnit ??
    record?.functionalUnit ??
    record?.reviewerUnit ??
    doc?.unit ??
    ''
  ).trim();

  const rawRevision = (overrides?.revisionLabel ?? record?.revisionLabel ?? doc?.version ?? '').trim();

  const rawEffectiveDate = (overrides?.effectiveDate ?? record?.effectiveDate ?? doc?.effectiveDate ?? '').trim();
  const formattedEffectiveDate = rawEffectiveDate
    ? /^\d{4}-\d{2}-\d{2}/.test(rawEffectiveDate)
      ? formatWibDateOnly(rawEffectiveDate)
      : rawEffectiveDate
    : '';

  const rawQrApprovedAt = (overrides?.qrApprovedAt ?? record?.qrApprovedAt ?? '').trim();
  const formattedQrApprovedAt = rawQrApprovedAt
    ? rawQrApprovedAt.includes('T')
      ? formatWibDateTime(rawQrApprovedAt)
      : /^\d{4}-\d{2}-\d{2}/.test(rawQrApprovedAt)
      ? formatWibDateOnly(rawQrApprovedAt)
      : rawQrApprovedAt
    : '';

  return {
    docNumber: rawNumber,
    title: displayTitle,
    category: overrides?.category ?? record?.category ?? doc?.category,
    unit: (overrides?.unit ?? record?.unit ?? doc?.unit ?? '').trim(),
    effectiveDate: formattedEffectiveDate,
    functionalUnit: rawUnit,
    revisionLabel: rawRevision,
    reviewDate: formattedDate,
    reviewerName: (overrides?.reviewerName ?? record?.reviewerName ?? '').trim(),
    reviewerTitle: (overrides?.reviewerTitle ?? record?.reviewerTitle ?? '').trim(),
    outcome: overrides?.outcome ?? record?.outcome,
    changeDescription: (overrides?.changeDescription ?? record?.changeDescription ?? '').trim(),
    qrApprovedBy: (overrides?.qrApprovedBy ?? record?.qrApprovedBy ?? '').trim(),
    qrApprovedTitle: (overrides?.qrApprovedTitle ?? record?.qrApprovedTitle ?? '').trim(),
    qrApprovedAt: formattedQrApprovedAt,
  };
}

function isTokenSelected(category: string | undefined, matches: string[]): boolean {
  if (!category) return false;
  const lower = category.trim().toLowerCase();
  return matches.some((m) => lower === m || lower.includes(m));
}

function textRun(
  text: string,
  opts?: { bold?: boolean; size?: number; underline?: boolean; strike?: boolean }
) {
  return new TextRun({
    text,
    font: FONT,
    size: opts?.size ?? 22, // 11pt
    bold: opts?.bold ?? false,
    color: '000000',
    underline: opts?.underline ? { type: UnderlineType.SINGLE } : undefined,
    strike: opts?.strike ?? false,
  });
}

function buildJenisDocxParagraphs(selectedCategory?: string): Paragraph[] {
  // Exact two-line layout from Formulir_Review_Dokumen_9c5924ad.pdf:
  // Line 1: Kebijakan/Pedoman/Panduan/SPO/Program
  // Line 2: Kerja/SK Tim/ Laporan Evaluasi)
  const hasCat = Boolean(selectedCategory && selectedCategory.trim());
  const makeRun = (label: string, matches: string[], sep: string) => {
    const selected = isTokenSelected(selectedCategory, matches);
    const runs: TextRun[] = [
      textRun(label, {
        size: 21,
        bold: hasCat && selected,
        underline: hasCat && selected,
      }),
    ];
    if (sep) {
      runs.push(textRun(sep, { size: 21 }));
    }
    return runs;
  };

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 20, after: 20 },
      children: [
        ...makeRun('Kebijakan', ['kebijakan'], '/'),
        ...makeRun('Pedoman', ['pedoman'], '/'),
        ...makeRun('Panduan', ['panduan'], '/'),
        ...makeRun('SPO', ['spo'], '/'),
        ...makeRun('Program', ['program kerja'], ''),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 20 },
      children: [
        ...makeRun('Kerja', ['program kerja'], '/'),
        ...makeRun('SK Tim', ['sk', 'sk tim'], '/ '),
        ...makeRun('Laporan Evaluasi)', ['laporan evaluasi'], ''),
      ],
    }),
  ];
}

/**
 * Generates the official Mayapada Hospital Kuningan "FORMULIR REVIEW DOKUMEN"
 * as an editable Microsoft Word (.docx) Blob matching Formulir_Review_Dokumen_9c5924ad.pdf 100%,
 * using the official Mayapada logo (LOGO_684a4f40_684a4f40.png) and exact Times New Roman grid.
 */
export async function generateReviewFormDocxBlob(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  overrides?: Partial<ReviewFormPrefill> | null
): Promise<Blob> {
  const f = buildPrefill(doc, record, overrides);
  const logoBytes = await fetchMhknLogoBytes();
  const box = (checked?: boolean) => (checked ? '☑' : '☐');

  const isNoChange = f.outcome === 'tidak_perlu_perubahan';
  const isRenewal = f.outcome === 'perlu_pembaruan';
  const isRevision = f.outcome === 'perlu_revisi';

  const tanggalText = f.reviewDate
    ? `Tanggal : ${f.reviewDate}`
    : 'Tanggal : ......................';
  const revisiText = f.revisionLabel ? `Revisi ${f.revisionLabel}` : 'Revisi';

  const changeLineText = f.changeDescription
    ? `${box(isRevision)} Dokumen ada perubahan pada ${f.changeDescription}`
    : `${box(isRevision)} Dokumen ada perubahan pada .................................... (tulis perubahan dokumen)`;

  const jakartaLine = f.reviewDate
    ? `Jakarta, ${f.reviewDate}`
    : 'Jakarta,.................................';
  const namaTerangLine = f.reviewerName
    ? `${f.reviewerName} (Nama terang)`
    : '........................................ (Nama terang)';
  const unitKerjaLabel =
    f.functionalUnit && f.reviewerTitle && !f.functionalUnit.toLowerCase().includes(f.reviewerTitle.toLowerCase())
      ? `${f.functionalUnit} / ${f.reviewerTitle}`
      : f.functionalUnit || f.reviewerTitle || '';
  const unitKerjaLine = unitKerjaLabel
    ? `${unitKerjaLabel} (Unit kerja/fungsional)`
    : '....................................................... (Unit kerja/fungsional)';

  const logoCellChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 0 },
      children: [textRun('Mayapada Hospital', { bold: true, size: 22 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 80 },
      children: [textRun('Kuningan', { bold: true, size: 22 })],
    }),
  ];

  if (logoBytes) {
    const logoWidth = 152;
    const logoHeight = Math.round(logoWidth * LOGO_RATIO);
    logoCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 80 },
        children: [
          new ImageRun({
            data: logoBytes,
            transformation: { width: logoWidth, height: logoHeight },
            type: 'png',
          }),
        ],
      })
    );
  } else {
    logoCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 80 },
        children: [textRun('mayapada hospital', { bold: true, size: 24 })],
      })
    );
  }

  logoCellChildren.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 20, after: 0 },
      children: [textRun('Jl. H. R. Rasuna Said Blok', { size: 20 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0 },
      children: [textRun('Kav C No.17, Karet Kuningan,', { size: 20 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 40 },
      children: [textRun('Setiabudi, Jakarta Selatan', { size: 20 })],
    })
  );

  // 4-column exact grid matching Formulir_Review_Dokumen_9c5924ad.pdf:
  // Col 1: 34% (Logo / Nama/Judul Dokumen)
  // Col 2: 19% (Jenis Dokumen)
  // Col 3: 30% (middle span for Tanggal & Jenis list)
  // Col 4: 17% (Revisi)
  const formTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    columnWidths: [3240, 1810, 2860, 1620],
    rows: [
      // Row 1: [Logo rowspan 3] | [Tanggal colspan 2] | [Revisi]
      new TableRow({
        children: [
          new TableCell({
            rowSpan: 3,
            width: { size: 34, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 80, bottom: 80, left: 100, right: 100 },
            children: logoCellChildren,
          }),
          new TableCell({
            columnSpan: 2,
            width: { size: 49, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 20, after: 20 },
                children: [textRun(tanggalText, { size: 22 })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 17, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 80, bottom: 80, left: 80, right: 80 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 20, after: 20 },
                children: [textRun(revisiText, { size: 22 })],
              }),
            ],
          }),
        ],
      }),
      // Row 2: [FORMULIR REVIEW DOKUMEN colspan 3]
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 3,
            width: { size: 66, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 120, bottom: 120, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 40, after: 40 },
                children: [textRun('FORMULIR REVIEW DOKUMEN', { bold: true, size: 24 })],
              }),
            ],
          }),
        ],
      }),
      // Row 3: [Jenis Dokumen] | [Kebijakan/Pedoman/... colspan 2]
      new TableRow({
        children: [
          new TableCell({
            width: { size: 19, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 100, left: 80, right: 80 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 20, after: 0 },
                children: [textRun('Jenis', { size: 22 })],
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 20 },
                children: [textRun('Dokumen', { size: 22 })],
              }),
            ],
          }),
          new TableCell({
            columnSpan: 2,
            width: { size: 47, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 100, left: 100, right: 100 },
            children: buildJenisDocxParagraphs(f.category),
          }),
        ],
      }),
      // Row 4: [Nama/Judul Dokumen] | [Title value colspan 3]
      new TableRow({
        children: [
          new TableCell({
            width: { size: 34, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 100, left: 120, right: 100 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 20, after: 20 },
                children: [textRun('Nama/Judul Dokumen', { size: 22 })],
              }),
            ],
          }),
          new TableCell({
            columnSpan: 3,
            width: { size: 66, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 100, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 20, after: 20 },
                children: [textRun(f.title || '', { size: 22 })],
              }),
            ],
          }),
        ],
      }),
      // Row 5: [Pertimbangan/alasan review dokumen colspan 4]
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 4,
            width: { size: 100, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.CENTER,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 100, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 20, after: 20 },
                children: [textRun('Pertimbangan/alasan review dokumen', { size: 22 })],
              }),
            ],
          }),
        ],
      }),
      // Row 6: [3 Official Checkboxes with generous vertical whitespace matching original PDF]
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 4,
            width: { size: 100, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.TOP,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 900, left: 160, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 40, after: 60 },
                children: [
                  textRun(`${box(isNoChange)} Dokumen masih berlaku/sesuai dengan regulasi`, {
                    size: 22,
                  }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 40, after: 60 },
                children: [
                  textRun(`${box(isRenewal)} Dokumen sudah lebih dari 3 tahun`, { size: 22 }),
                ],
              }),
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 40, after: 40 },
                children: [textRun(changeLineText, { size: 22 })],
              }),
            ],
          }),
        ],
      }),
      // Row 7: [Signature block matching original PDF]
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 4,
            width: { size: 100, type: WidthType.PERCENTAGE },
            verticalAlign: VerticalAlign.TOP,
            borders: BORDER_ALL,
            margins: { top: 100, bottom: 180, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 20, after: 140 },
                children: [textRun(jakartaLine, { size: 22 })],
              }),
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 640 },
                children: [textRun('Diajukan oleh,', { size: 22 })],
              }),
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 140 },
                children: [textRun(namaTerangLine, { size: 22 })],
              }),
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { before: 0, after: 40 },
                children: [textRun(unitKerjaLine, { size: 22 })],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const document = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
          },
        },
        children: [formTable],
      },
    ],
  });

  return Packer.toBlob(document);
}

/**
 * Generates the official MHKN "FORMULIR REVIEW DOKUMEN" PDF as a data URI
 * matching Formulir_Review_Dokumen_9c5924ad.pdf 100% (Times New Roman, pure white cells,
 * official Mayapada logo, exact cell widths, exact wording and signature block).
 */
export function generateReviewFormPdfDataUri(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  logoDataUri?: string | null,
  overrides?: Partial<ReviewFormPrefill> | null
): string {
  const f = buildPrefill(doc, record, overrides);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Exact margins & geometry from Formulir_Review_Dokumen_9c5924ad.pdf
  const left = 24;
  const width = 162; // A4 width 210mm -> 24mm left & 24mm right margins
  let y = 24;

  pdf.setDrawColor(0, 0, 0);
  pdf.setTextColor(0, 0, 0);
  pdf.setLineWidth(0.3);

  const leftColW = 55; // ~34%
  const rightX = left + leftColW;
  const rightW = width - leftColW; // 107mm (~66%)

  const row1H = 8.5; // Tanggal | Revisi
  const row2H = 12; // FORMULIR REVIEW DOKUMEN
  const row3H = 29; // Jenis Dokumen | Kebijakan/Pedoman/...
  const headerH = row1H + row2H + row3H; // 49.5mm

  // Left Header Cell (Logo + Hospital Name + Address)
  pdf.rect(left, y, leftColW, headerH);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('Mayapada Hospital', left + leftColW / 2, y + 5.2, { align: 'center' });
  pdf.text('Kuningan', left + leftColW / 2, y + 9.6, { align: 'center' });

  if (logoDataUri) {
    const imgW = 47;
    const imgH = imgW * LOGO_RATIO;
    try {
      pdf.addImage(logoDataUri, 'PNG', left + (leftColW - imgW) / 2, y + 12.2, imgW, imgH);
    } catch {
      pdf.setFontSize(11);
      pdf.text('mayapada hospital', left + leftColW / 2, y + 21, { align: 'center' });
    }
  } else {
    pdf.setFontSize(11);
    pdf.text('mayapada hospital', left + leftColW / 2, y + 21, { align: 'center' });
  }

  pdf.setFont('times', 'normal');
  pdf.setFontSize(9.5);
  pdf.text('Jl. H. R. Rasuna Said Blok', left + leftColW / 2, y + 34.5, { align: 'center' });
  pdf.text('Kav C No.17, Karet Kuningan,', left + leftColW / 2, y + 39.2, { align: 'center' });
  pdf.text('Setiabudi, Jakarta Selatan', left + leftColW / 2, y + 43.9, { align: 'center' });

  // Header Row 1: Tanggal : ... | Revisi
  const revisiW = 28;
  const tanggalW = rightW - revisiW;
  pdf.rect(rightX, y, tanggalW, row1H);
  pdf.rect(rightX + tanggalW, y, revisiW, row1H);
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  const tanggalText = f.reviewDate
    ? `Tanggal : ${f.reviewDate}`
    : 'Tanggal : ...........................';
  const revisiText = f.revisionLabel ? `Revisi ${f.revisionLabel}` : 'Revisi';
  pdf.text(tanggalText, rightX + 2.5, y + 5.7);
  pdf.text(revisiText, rightX + tanggalW + revisiW / 2, y + 5.7, { align: 'center' });

  // Header Row 2: FORMULIR REVIEW DOKUMEN (pure white, centered bold)
  pdf.rect(rightX, y + row1H, rightW, row2H);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(11.5);
  pdf.text('FORMULIR REVIEW DOKUMEN', rightX + rightW / 2, y + row1H + 7.5, { align: 'center' });

  // Header Row 3: Jenis Dokumen | Kebijakan/Pedoman/Panduan/SPO/Program Kerja/SK Tim/ Laporan Evaluasi)
  const jenisLabelW = 30.5;
  const jenisListW = rightW - jenisLabelW;
  pdf.rect(rightX, y + row1H + row2H, jenisLabelW, row3H);
  pdf.rect(rightX + jenisLabelW, y + row1H + row2H, jenisListW, row3H);

  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  const jenisMidY = y + row1H + row2H + row3H / 2;
  pdf.text('Jenis', rightX + jenisLabelW / 2, jenisMidY - 1.5, { align: 'center' });
  pdf.text('Dokumen', rightX + jenisLabelW / 2, jenisMidY + 3.5, { align: 'center' });

  const jenisCenterX = rightX + jenisLabelW + jenisListW / 2;
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.2);
  pdf.text('Kebijakan/Pedoman/Panduan/SPO/Program', jenisCenterX, jenisMidY - 1.5, { align: 'center' });
  pdf.text('Kerja/SK Tim/ Laporan Evaluasi)', jenisCenterX, jenisMidY + 3.5, { align: 'center' });

  // When a specific category is selected, show bold underlined indicator below cleanly without altering official text
  if (f.category) {
    const matched = OFFICIAL_JENIS_TOKENS.find((t) => isTokenSelected(String(f.category), t.matches));
    const chosenText = matched ? matched.label.replace(')', '') : String(f.category);
    pdf.setFont('times', 'bold');
    pdf.setFontSize(9.5);
    pdf.text(`[Terpilih: ${chosenText}]`, jenisCenterX, jenisMidY + 9.5, { align: 'center' });
  }

  y += headerH;

  // Row 4: Nama/Judul Dokumen (2 cells matching leftColW & rightW) + Unit & Tanggal Efektif
  const metaSubLine = [
    f.unit ? `Unit: ${f.unit}` : '',
    f.effectiveDate ? `Tanggal Efektif: ${f.effectiveDate}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const fullTitleText = metaSubLine && f.title ? `${f.title}\n${metaSubLine}` : f.title || metaSubLine;
  const titleLines = fullTitleText ? pdf.splitTextToSize(fullTitleText, rightW - 5) : [];
  const row4H = Math.max(9.5, titleLines.length * 4.8 + 4.5);
  pdf.rect(left, y, leftColW, row4H);
  pdf.rect(rightX, y, rightW, row4H);
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  pdf.text('Nama/Judul Dokumen', left + 2.5, y + 6.2);
  if (titleLines.length > 0) {
    pdf.text(titleLines, rightX + 2.5, y + 6.2);
  }
  y += row4H;

  // Row 5: Pertimbangan/alasan review dokumen
  const row5H = 9.5;
  pdf.rect(left, y, width, row5H);
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  pdf.text('Pertimbangan/alasan review dokumen', left + 2.5, y + 6.2);
  y += row5H;

  // Row 6: 3 checkboxes + generous space matching original PDF
  const row6H = 42;
  pdf.rect(left, y, width, row6H);
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);

  const drawCheck = (cx: number, cy: number, checked: boolean, text: string) => {
    pdf.setLineWidth(0.32);
    pdf.rect(cx, cy - 3.0, 3.0, 3.0);
    if (checked) {
      pdf.setLineWidth(0.45);
      pdf.line(cx + 0.5, cy - 1.5, cx + 1.3, cy - 0.5);
      pdf.line(cx + 1.3, cy - 0.5, cx + 2.6, cy - 2.5);
      pdf.setLineWidth(0.3);
    }
    const wrapped = pdf.splitTextToSize(text, width - 15);
    pdf.text(wrapped.slice(0, 3), cx + 4.8, cy);
  };

  drawCheck(
    left + 5,
    y + 7.2,
    f.outcome === 'tidak_perlu_perubahan',
    'Dokumen masih berlaku/sesuai dengan regulasi'
  );
  drawCheck(
    left + 5,
    y + 13.0,
    f.outcome === 'perlu_pembaruan',
    'Dokumen sudah lebih dari 3 tahun'
  );
  const changeText = f.changeDescription
    ? `Dokumen ada perubahan pada ${f.changeDescription}`
    : 'Dokumen ada perubahan pada .................................... (tulis perubahan dokumen)';
  drawCheck(left + 5, y + 18.8, f.outcome === 'perlu_revisi', changeText);
  y += row6H;

  // Row 7: Signature block matching original PDF
  const row7H = 40;
  pdf.rect(left, y, width, row7H);
  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  const jakartaLine = f.reviewDate
    ? `Jakarta, ${f.reviewDate}`
    : 'Jakarta,.....................................';
  const namaLine = f.reviewerName
    ? `${f.reviewerName} (Nama terang)`
    : '........................................ (Nama terang)';
  const unitKerjaVal =
    f.functionalUnit && f.reviewerTitle && !f.functionalUnit.toLowerCase().includes(f.reviewerTitle.toLowerCase())
      ? `${f.functionalUnit} / ${f.reviewerTitle}`
      : f.functionalUnit || f.reviewerTitle || '';
  const unitLine = unitKerjaVal
    ? `${unitKerjaVal} (Unit kerja/fungsional)`
    : '....................................................... (Unit kerja/fungsional)';

  pdf.text(jakartaLine, left + 2.5, y + 6.2);
  pdf.text('Diajukan oleh,', left + 2.5, y + 13.5);
  pdf.text(namaLine, left + 2.5, y + 29.0);
  pdf.text(unitLine, left + 2.5, y + 36.2);
  y += row7H;

  // Row 8 (Auto-generated QR Approval Record — appended after QR approval)
  if (f.qrApprovedBy || f.qrApprovedAt) {
    const row8H = 26;
    pdf.rect(left, y, width, row8H);
    pdf.setFont('times', 'bold');
    pdf.setFontSize(10.5);
    pdf.text('Disetujui oleh Departemen Quality & Risk (QR):', left + 2.5, y + 6.2);
    pdf.setFont('times', 'normal');
    pdf.setFontSize(10.2);
    const approverIdentity = f.qrApprovedTitle
      ? `${f.qrApprovedBy || 'Admin QR'} (${f.qrApprovedTitle})`
      : f.qrApprovedBy || 'Admin QR';
    pdf.text(`Identitas QR : ${approverIdentity}`, left + 2.5, y + 13.0);
    pdf.text(
      `Tanggal Approval : ${f.qrApprovedAt || f.reviewDate || '-'}`,
      left + 2.5,
      y + 19.5
    );
  }

  return pdf.output('datauristring');
}

export async function generateReviewFormPdfBlob(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  overrides?: Partial<ReviewFormPrefill> | null
): Promise<Blob> {
  const logoBytes = await fetchMhknLogoBytes();
  const logoDataUri = logoBytes ? uint8ToBase64PngDataUri(logoBytes) : null;
  const dataUri = generateReviewFormPdfDataUri(doc, record, logoDataUri, overrides);
  const base64 = dataUri.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'application/pdf' });
}

export async function downloadReviewFormDocx(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  overrides?: Partial<ReviewFormPrefill> | null
): Promise<void> {
  const blob = await generateReviewFormDocxBlob(doc, record, overrides);
  const stem = doc?.title
    ? doc.title.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 50)
    : 'Template_Resmi_MHKN';
  const fileName = `Formulir_Review_Dokumen_${stem}.docx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadReviewFormPdf(
  doc?: Partial<HospitalDocument> | null,
  record?: Partial<DocumentReviewRecord> | null,
  overrides?: Partial<ReviewFormPrefill> | null
): Promise<void> {
  const logoBytes = await fetchMhknLogoBytes();
  const logoDataUri = logoBytes ? uint8ToBase64PngDataUri(logoBytes) : null;
  const dataUri = generateReviewFormPdfDataUri(doc, record, logoDataUri, overrides);
  const stem = doc?.title
    ? doc.title.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 50)
    : 'Template_Resmi_MHKN';
  const fileName = `Formulir_Review_Dokumen_${stem}.pdf`;
  const a = document.createElement('a');
  a.href = dataUri;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
