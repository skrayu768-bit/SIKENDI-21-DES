import fs from 'node:fs';
import path from 'node:path';
import type { ServerAccountStore } from './accountStore.ts';
import {
  requireAdminQrSession,
  setNoStoreSecurityHeaders,
  type HttpLikeRequest,
  type HttpLikeResponse,
} from './httpAuth.ts';

const VALID_REVIEW_ID_REGEX = /^[a-zA-Z0-9_-]{3,120}$/;
const MAX_REVIEW_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

export function isValidReviewPdfId(reviewId: unknown): reviewId is string {
  return typeof reviewId === 'string' && VALID_REVIEW_ID_REGEX.test(reviewId.trim());
}

export function resolveSafeReviewPdfPath(baseDir: string, reviewId: string): string | null {
  const cleanId = reviewId.trim();
  if (!isValidReviewPdfId(cleanId)) {
    return null;
  }
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, `${cleanId}.pdf`);
  if (!candidate.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return candidate;
}

export function sanitizeDownloadPdfFileName(rawName: unknown, fallbackId: string): string {
  const base =
    typeof rawName === 'string' && rawName.trim()
      ? rawName
          .trim()
          .replace(/[\r\n\0"\\/]+/g, '_')
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(0, 120)
      : `Hasil_Review_QR_${fallbackId}.pdf`;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

export interface ReviewPdfUploadResult {
  ok: boolean;
  status: number;
  errorCode?: string;
  error?: string;
  reviewId?: string;
  fileName?: string;
  byteLength?: number;
}

/**
 * Validates and persists a generated review PDF on the server.
 * Only Admin QR sessions are allowed (non-QR roles receive HTTP 403).
 */
export async function handleSaveQrReviewPdf(params: {
  req: HttpLikeRequest;
  res: HttpLikeResponse;
  store: ServerAccountStore;
  storageDir: string;
}): Promise<ReviewPdfUploadResult | null> {
  const { req, res, store, storageDir } = params;
  setNoStoreSecurityHeaders(res);

  const claims = await requireAdminQrSession(req, res, store);
  if (!claims) {
    // requireAdminQrSession already responded with 401 (unauthenticated) or 403 (non-QR role)
    return null;
  }

  const body =
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const reviewId = typeof body.reviewId === 'string' ? body.reviewId.trim() : '';
  const pdfBase64Raw = typeof body.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
  const safeFileName = sanitizeDownloadPdfFileName(body.fileName, reviewId || 'review');

  const targetPath = resolveSafeReviewPdfPath(storageDir, reviewId);
  if (!targetPath) {
    res.status(400).json({
      ok: false,
      errorCode: 'INVALID_REVIEW_ID',
      error: 'ID review tidak valid.',
    });
    return { ok: false, status: 400, errorCode: 'INVALID_REVIEW_ID' };
  }

  if (!pdfBase64Raw) {
    res.status(400).json({
      ok: false,
      errorCode: 'MISSING_PDF_DATA',
      error: 'Data PDF hasil review kosong.',
    });
    return { ok: false, status: 400, errorCode: 'MISSING_PDF_DATA' };
  }

  const cleanB64 = pdfBase64Raw.includes(',') ? pdfBase64Raw.split(',')[1] : pdfBase64Raw;
  const pdfBuffer = Buffer.from(cleanB64, 'base64');
  if (pdfBuffer.byteLength < 5 || pdfBuffer.byteLength > MAX_REVIEW_PDF_BYTES) {
    res.status(400).json({
      ok: false,
      errorCode: 'INVALID_PDF_SIZE',
      error: 'Ukuran file PDF tidak valid atau melebihi batas maksimal 10 MB.',
    });
    return { ok: false, status: 400, errorCode: 'INVALID_PDF_SIZE' };
  }

  // Verify PDF magic header (%PDF-)
  if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    res.status(400).json({
      ok: false,
      errorCode: 'INVALID_PDF_FORMAT',
      error: 'Berkas yang disimpan harus berformat PDF resmi yang valid.',
    });
    return { ok: false, status: 400, errorCode: 'INVALID_PDF_FORMAT' };
  }

  try {
    const normalizedBase = path.resolve(storageDir);
    fs.mkdirSync(normalizedBase, { recursive: true });
    fs.writeFileSync(targetPath, pdfBuffer, { mode: 0o600 });

    const metaPath = resolveSafeReviewPdfPath(storageDir, reviewId)?.replace(/\.pdf$/, '.meta.json');
    if (metaPath && metaPath.startsWith(normalizedBase + path.sep)) {
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            reviewId,
            fileName: safeFileName,
            savedByUserId: claims.sub,
            savedByEmail: claims.email,
            savedAt: new Date().toISOString(),
            byteLength: pdfBuffer.byteLength,
          },
          null,
          2
        ),
        { encoding: 'utf8', mode: 0o600 }
      );
    }

    res.status(201).json({
      ok: true,
      reviewId,
      fileName: safeFileName,
      byteLength: pdfBuffer.byteLength,
    });
    return {
      ok: true,
      status: 201,
      reviewId,
      fileName: safeFileName,
      byteLength: pdfBuffer.byteLength,
    };
  } catch {
    const safeMsg = 'Gagal menyimpan PDF hasil review di server.';
    res.status(500).json({
      ok: false,
      errorCode: 'PDF_STORAGE_ERROR',
      error: safeMsg,
    });
    return { ok: false, status: 500, errorCode: 'PDF_STORAGE_ERROR', error: safeMsg };
  }
}

export interface ReviewPdfReadResponse extends HttpLikeResponse {
  send?: (body: Buffer | string) => unknown;
}

/**
 * Retrieves a generated review PDF from server storage.
 * Strictly enforces Admin QR role server-side (non-QR roles receive HTTP 403).
 */
export async function handleReadQrReviewPdf(params: {
  req: HttpLikeRequest;
  res: ReviewPdfReadResponse;
  store: ServerAccountStore;
  storageDir: string;
}): Promise<{ ok: boolean; status: number; errorCode?: string } | null> {
  const { req, res, store, storageDir } = params;
  setNoStoreSecurityHeaders(res);

  const claims = await requireAdminQrSession(req, res, store);
  if (!claims) {
    // 401 (unauthenticated) or 403 (non-QR role) already sent
    return null;
  }

  const rawId = typeof req.params?.reviewId === 'string' ? req.params.reviewId.trim() : '';
  const targetPath = resolveSafeReviewPdfPath(storageDir, rawId);
  if (!targetPath) {
    res.status(400).json({
      ok: false,
      errorCode: 'INVALID_REVIEW_ID',
      error: 'ID review tidak valid.',
    });
    return { ok: false, status: 400, errorCode: 'INVALID_REVIEW_ID' };
  }

  if (!fs.existsSync(targetPath)) {
    res.status(404).json({
      ok: false,
      errorCode: 'REVIEW_PDF_NOT_FOUND',
      error: 'PDF hasil review tidak ditemukan di server.',
    });
    return { ok: false, status: 404, errorCode: 'REVIEW_PDF_NOT_FOUND' };
  }

  let fileName = sanitizeDownloadPdfFileName(undefined, rawId);
  const metaPath = targetPath.replace(/\.pdf$/, '.meta.json');
  try {
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { fileName?: string };
      if (parsed.fileName) {
        fileName = sanitizeDownloadPdfFileName(parsed.fileName, rawId);
      }
    }
  } catch {
    // fallback to default sanitized filename
  }

  const pdfBuffer = fs.readFileSync(targetPath);
  const isDownload = req.query?.download === '1' || req.query?.download === 'true';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `${isDownload ? 'attachment' : 'inline'}; filename="${fileName}"`
  );
  if (typeof res.send === 'function') {
    res.status(200);
    res.send(pdfBuffer);
  } else {
    res.status(200).json({
      ok: true,
      reviewId: rawId,
      fileName,
      pdfBase64: pdfBuffer.toString('base64'),
    });
  }
  return { ok: true, status: 200 };
}
