import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import type { ServerAccountStore } from './accountStore.ts';
import {
  hasValidCsrfGuard,
  parseCookieToken,
  setNoStoreSecurityHeaders,
  type HttpLikeRequest,
  type HttpLikeResponse,
} from './httpAuth.ts';

export const MAX_LEGACY_PDF_BYTES = 20 * 1024 * 1024; // 20 MB
const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'ratna.indriatna@gmail.com',
  'nafisarahmat03@gmail.com',
  'skrayu768@gmail.com',
]);

interface FirebaseConfigLite {
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseConfigLite | null = null;
function loadFirebaseConfig(): FirebaseConfigLite | null {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<FirebaseConfigLite>;
    if (parsed.projectId && parsed.firestoreDatabaseId) {
      cachedFirebaseConfig = {
        projectId: parsed.projectId,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
      return cachedFirebaseConfig;
    }
  } catch {
    // ignore missing config in isolated tests
  }
  return null;
}

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;
async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 6 * 3600) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAtMs: now + ttlSec * 1000 };
  return certs;
}

interface VerifiedFirebaseIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string
): Promise<VerifiedFirebaseIdentity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return null;
    }
    const certs = await getGooglePublicCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigValid = verifier.verify(certPem, base64UrlDecode(parts[2]));
    if (!sigValid) return null;

    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== expectedProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) return null;
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : '',
      emailVerified: payload.email_verified === true,
      idToken: token,
    };
  } catch {
    return null;
  }
}

async function isFirebaseUserAdminQr(identity: VerifiedFirebaseIdentity, cfg: FirebaseConfigLite): Promise<boolean> {
  if (identity.emailVerified && BOOTSTRAPPED_ADMIN_EMAILS.has(identity.email)) {
    return true;
  }
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
  const headers = { Authorization: `Bearer ${identity.idToken}` };
  try {
    const adminResp = await fetch(`${base}/admins/${encodeURIComponent(identity.uid)}`, { headers });
    if (adminResp.ok) return true;
  } catch {
    // fallback to staff_directory
  }
  try {
    const staffResp = await fetch(`${base}/staff_directory/${encodeURIComponent(identity.uid)}`, {
      headers,
    });
    if (!staffResp.ok) return false;
    const docData = (await staffResp.json()) as {
      fields?: {
        role?: { stringValue?: string };
        active?: { booleanValue?: boolean };
      };
    };
    return (
      docData.fields?.role?.stringValue === 'admin_qr' &&
      docData.fields?.active?.booleanValue === true
    );
  } catch {
    return false;
  }
}

function getHeader(req: HttpLikeRequest, name: string): string {
  const headers = req.headers ?? {};
  const val = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(val)) return val[0] ?? '';
  return typeof val === 'string' ? val : '';
}

function extractBearer(authHeader: string): string | null {
  const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

export interface VerifiedActor {
  uid: string;
  email: string;
  isAdminQr: boolean;
}

async function resolveVerifiedActor(
  req: HttpLikeRequest,
  store: ServerAccountStore,
  options: { requireAdmin: boolean }
): Promise<{ ok: true; actor: VerifiedActor } | { ok: false; status: number; error: string }> {
  const bearer = extractBearer(getHeader(req, 'authorization'));
  const cookieHeader = getHeader(req, 'cookie');
  const cookieToken = bearer ? null : parseCookieToken(cookieHeader);

  // 1. Check Firebase ID Token when Bearer is a JWT (3 dot-separated parts)
  if (bearer && bearer.split('.').length === 3) {
    const fbCfg = loadFirebaseConfig();
    if (fbCfg) {
      const fbIdentity = await verifyFirebaseIdToken(bearer, fbCfg.projectId);
      if (fbIdentity) {
        const isAdmin = await isFirebaseUserAdminQr(fbIdentity, fbCfg);
        if (options.requireAdmin && !isAdmin) {
          return {
            ok: false,
            status: 403,
            error: 'Hanya Admin QR yang berwenang mengunggah atau mengganti file PDF dokumen lama.',
          };
        }
        return {
          ok: true,
          actor: { uid: fbIdentity.uid, email: fbIdentity.email, isAdminQr: isAdmin },
        };
      }
    }
  }

  // 2. Fallback to existing ServerAccountStore session (Bearer or HttpOnly cookie)
  const sessionToken = bearer ?? cookieToken;
  if (sessionToken) {
    const claims = await store.verifySessionTokenAsync(sessionToken);
    if (claims) {
      const method = (req.method ?? 'GET').toUpperCase();
      const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
      if (!bearer && cookieToken && isMutating && !hasValidCsrfGuard(req)) {
        return {
          ok: false,
          status: 403,
          error: 'Permintaan ditolak oleh perlindungan keamanan sesi. Muat ulang halaman lalu coba kembali.',
        };
      }
      const liveAccount = await store.getPublicAccountById(claims.sub, false);
      if (!liveAccount || !liveAccount.active) {
        return {
          ok: false,
          status: 401,
          error: 'Akun Anda tidak aktif atau sesi telah berakhir. Silakan masuk kembali.',
        };
      }
      const isAdmin = liveAccount.role === 'admin_qr';
      if (options.requireAdmin && !isAdmin) {
        return {
          ok: false,
          status: 403,
          error: 'Hanya Admin QR yang berwenang mengunggah atau mengganti file PDF dokumen lama.',
        };
      }
      return {
        ok: true,
        actor: { uid: liveAccount.id, email: liveAccount.email, isAdminQr: isAdmin },
      };
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Sesi login tidak valid atau telah berakhir. Silakan masuk kembali.',
  };
}

export function isValidLegacyDocId(docId: unknown): docId is string {
  return typeof docId === 'string' && VALID_DOC_ID_REGEX.test(docId.trim());
}

export function resolveSafeDocumentPdfPath(baseDir: string, docId: string): string | null {
  const cleanId = docId.trim();
  if (!isValidLegacyDocId(cleanId)) return null;
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, `${cleanId}.pdf`);
  if (!candidate.startsWith(normalizedBase + path.sep)) return null;
  return candidate;
}

export function sanitizePdfDisplayFileName(rawName: unknown, fallbackId: string): string {
  let clean = '';
  if (typeof rawName === 'string' && rawName.trim()) {
    clean = path
      .basename(rawName.trim())
      .replace(/[\r\n\0"\\/:*?<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 120);
  }
  if (!clean) {
    clean = `Dokumen_${fallbackId}.pdf`;
  }
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

export interface DocumentPdfMeta {
  docId: string;
  fileName: string;
  byteLength: number;
  pageCount: number;
  uploadedAt: string;
  uploadedByEmail: string;
  uploadedByName: string;
}

export async function validatePdfBuffer(
  buffer: Buffer
): Promise<{ ok: true; pageCount: number } | { ok: false; status: number; error: string }> {
  if (!buffer || buffer.byteLength === 0) {
    return { ok: false, status: 400, error: 'File PDF kosong atau tidak terbaca.' };
  }
  if (buffer.byteLength > MAX_LEGACY_PDF_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Ukuran file PDF melebihi batas maksimum 20 MB.',
    };
  }
  const headStr = buffer.subarray(0, Math.min(1024, buffer.byteLength)).toString('latin1');
  if (!headStr.includes('%PDF-')) {
    return {
      ok: false,
      status: 400,
      error: 'Format file tidak valid. Hanya file PDF asli yang diperbolehkan.',
    };
  }
  try {
    const parsed = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = parsed.getPageCount();
    if (pageCount < 1) {
      return { ok: false, status: 400, error: 'File PDF tidak memiliki halaman yang dapat dibaca.' };
    }
    return { ok: true, pageCount };
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'File PDF rusak atau tidak dapat diproses. Silakan pilih file PDF lain yang valid.',
    };
  }
}

export async function handleUploadLegacyDocumentPdf(params: {
  req: HttpLikeRequest & { body: unknown };
  res: HttpLikeResponse;
  store: ServerAccountStore;
  storageDir: string;
}): Promise<void> {
  const { req, res, store, storageDir } = params;
  setNoStoreSecurityHeaders(res);

  const authResult = await resolveVerifiedActor(req, store, { requireAdmin: true });
  if (!authResult.ok) {
    res.status(authResult.status).json({ ok: false, error: authResult.error });
    return;
  }

  const rawDocId = typeof req.params?.docId === 'string' ? req.params.docId.trim() : '';
  const targetPath = resolveSafeDocumentPdfPath(storageDir, rawDocId);
  if (!targetPath) {
    res.status(400).json({ ok: false, error: 'ID dokumen tidak valid.' });
    return;
  }

  const contentType = getHeader(req, 'content-type').toLowerCase();
  if (!contentType.includes('application/pdf')) {
    res.status(400).json({
      ok: false,
      error: 'Tipe konten harus application/pdf. Hanya file PDF yang diizinkan.',
    });
    return;
  }

  const pdfBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const validation = await validatePdfBuffer(pdfBuffer);
  if (!validation.ok) {
    res.status(validation.status).json({ ok: false, error: validation.error });
    return;
  }

  const rawFileNameHeader = getHeader(req, 'x-pdf-filename');
  let decodedFileName = rawFileNameHeader;
  try {
    decodedFileName = rawFileNameHeader ? decodeURIComponent(rawFileNameHeader) : '';
  } catch {
    decodedFileName = rawFileNameHeader;
  }
  const safeFileName = sanitizePdfDisplayFileName(decodedFileName, rawDocId);

  const rawActorNameHeader = getHeader(req, 'x-actor-name');
  let actorName = authResult.actor.email || 'Admin QR';
  if (rawActorNameHeader) {
    try {
      actorName = decodeURIComponent(rawActorNameHeader).trim().slice(0, 120) || actorName;
    } catch {
      actorName = rawActorNameHeader.trim().slice(0, 120) || actorName;
    }
  }

  try {
    const normalizedBase = path.resolve(storageDir);
    fs.mkdirSync(normalizedBase, { recursive: true });

    const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    if (!tmpPath.startsWith(normalizedBase + path.sep)) {
      res.status(400).json({ ok: false, error: 'Path penyimpanan tidak valid.' });
      return;
    }
    fs.writeFileSync(tmpPath, pdfBuffer, { mode: 0o600 });
    fs.renameSync(tmpPath, targetPath);

    const meta: DocumentPdfMeta = {
      docId: rawDocId,
      fileName: safeFileName,
      byteLength: pdfBuffer.byteLength,
      pageCount: validation.pageCount,
      uploadedAt: new Date().toISOString(),
      uploadedByEmail: authResult.actor.email,
      uploadedByName: actorName,
    };
    const metaPath = targetPath.replace(/\.pdf$/, '.meta.json');
    if (metaPath.startsWith(normalizedBase + path.sep)) {
      const tmpMeta = `${metaPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpMeta, JSON.stringify(meta, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpMeta, metaPath);
    }

    res.status(200).json({
      ok: true,
      meta,
      url: `/api/document-pdf/${encodeURIComponent(rawDocId)}`,
    });
  } catch {
    res.status(500).json({
      ok: false,
      error: 'Gagal menyimpan file PDF secara permanen di server.',
    });
  }
}

export async function handleReadLegacyDocumentPdf(params: {
  req: HttpLikeRequest;
  res: HttpLikeResponse & { send?: (body: Buffer | string) => unknown };
  store: ServerAccountStore;
  storageDir: string;
}): Promise<void> {
  const { req, res, store, storageDir } = params;
  setNoStoreSecurityHeaders(res);

  const authResult = await resolveVerifiedActor(req, store, { requireAdmin: false });
  if (!authResult.ok) {
    res.status(authResult.status).json({ ok: false, error: authResult.error });
    return;
  }

  const rawDocId = typeof req.params?.docId === 'string' ? req.params.docId.trim() : '';
  const targetPath = resolveSafeDocumentPdfPath(storageDir, rawDocId);
  if (!targetPath) {
    res.status(400).json({ ok: false, error: 'ID dokumen tidak valid.' });
    return;
  }

  if (!fs.existsSync(targetPath)) {
    res.status(404).json({ ok: false, error: 'File PDF belum tersedia di penyimpanan server.' });
    return;
  }

  let fileName = sanitizePdfDisplayFileName(req.query?.fileName, rawDocId);
  const metaPath = targetPath.replace(/\.pdf$/, '.meta.json');
  if (!req.query?.fileName && fs.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<DocumentPdfMeta>;
      if (parsed.fileName) {
        fileName = sanitizePdfDisplayFileName(parsed.fileName, rawDocId);
      }
    } catch {
      // ignore invalid meta
    }
  }

  try {
    const pdfBuffer = fs.readFileSync(targetPath);
    const isDownload = req.query?.download === '1' || req.query?.download === 'true';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuffer.byteLength));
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
        fileName,
        pdfBase64: pdfBuffer.toString('base64'),
      });
    }
  } catch {
    res.status(500).json({ ok: false, error: 'Gagal membaca file PDF dari penyimpanan server.' });
  }
}

export async function handleListLegacyDocumentPdfs(params: {
  req: HttpLikeRequest;
  res: HttpLikeResponse;
  store: ServerAccountStore;
  storageDir: string;
}): Promise<void> {
  const { req, res, store, storageDir } = params;
  setNoStoreSecurityHeaders(res);

  const authResult = await resolveVerifiedActor(req, store, { requireAdmin: false });
  if (!authResult.ok) {
    res.status(authResult.status).json({ ok: false, error: authResult.error });
    return;
  }

  try {
    const normalizedBase = path.resolve(storageDir);
    if (!fs.existsSync(normalizedBase)) {
      res.status(200).json({ ok: true, items: {} });
      return;
    }
    const entries = fs.readdirSync(normalizedBase);
    const items: Record<string, DocumentPdfMeta> = {};
    for (const name of entries) {
      if (!name.endsWith('.meta.json')) continue;
      const metaPath = path.resolve(normalizedBase, name);
      if (!metaPath.startsWith(normalizedBase + path.sep)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DocumentPdfMeta;
        if (parsed && isValidLegacyDocId(parsed.docId)) {
          items[parsed.docId] = parsed;
        }
      } catch {
        // skip corrupted meta
      }
    }
    res.status(200).json({ ok: true, items });
  } catch {
    res.status(500).json({ ok: false, error: 'Gagal memuat daftar file PDF server.' });
  }
}
