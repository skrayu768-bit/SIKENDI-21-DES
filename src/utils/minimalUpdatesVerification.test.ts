import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addYearsClamped,
  analyzeDocumentHealth,
  buildPortalNotifications,
  buildRoleLeftNotifications,
  calculateAutoLastReviewDate,
  calculateNextAnnualReviewDate,
  calculateThreeYearExpiryDate,
  resolveDisplayLastReviewDate,
} from './documentLogic.ts';
import {
  handleReadQrReviewPdf,
  handleSaveQrReviewPdf,
  isValidReviewPdfId,
  resolveSafeReviewPdfPath,
} from '../server/reviewPdfAccess.ts';
import { ServerAccountStore } from '../server/accountStore.ts';
import type { HospitalDocument, UserAccount } from '../types/qr.ts';

function makeDoc(overrides: Partial<HospitalDocument> = {}): HospitalDocument {
  return {
    id: 'doc-test-1',
    docNumber: '001/SPO/IGD/MHKN/2024',
    title: 'SPO Triase Gawat Darurat',
    category: 'SPO',
    unit: 'IGD',
    version: '1.0',
    effectiveDate: '2024-04-14',
    expiryDate: '',
    lastReviewedAt: '2024-04-14',
    stage: 'evaluation',
    ownerName: 'Kepala Unit IGD',
    createdAt: '2024-04-14T08:00:00Z',
    updatedAt: '2024-04-14T08:00:00Z',
    history: [],
    reviewHistory: [],
    ...overrides,
  } as HospitalDocument;
}

const qrUser: UserAccount = {
  id: 'u-qr',
  name: 'Admin QR',
  email: 'qr.admin@mayapadahospital.com',
  password: 'demo',
  role: 'admin_qr',
  positionLevel: 'admin_qr',
  title: 'Kepala Departemen QR',
  unit: 'QR',
  active: true,
  createdAt: '2024-01-01',
};

const kanitUser: UserAccount = {
  id: 'u-kanit-igd',
  name: 'Kepala Unit IGD',
  email: 'kanit.igd@mayapadahospital.com',
  password: 'demo',
  role: 'kanit',
  positionLevel: 'kanit',
  title: 'Kepala Unit IGD',
  unit: 'IGD',
  active: true,
  createdAt: '2024-01-01',
};

test('Change 3: Auto Review (+1 year) & Expired (+3 years) date calculation with Feb 29 leap-year clamping', () => {
  // Standard date: 14 Apr 2024 -> Review 14 Apr 2025, Expired 14 Apr 2027
  assert.equal(calculateAutoLastReviewDate('2024-04-14'), '2025-04-14');
  assert.equal(calculateThreeYearExpiryDate('2024-04-14'), '2027-04-14');
  assert.equal(calculateNextAnnualReviewDate('2024-04-14', '2024-04-14'), '2025-04-14');

  // Leap year Feb 29 -> non-leap year clamps to Feb 28
  assert.equal(calculateAutoLastReviewDate('2024-02-29'), '2025-02-28');
  assert.equal(calculateThreeYearExpiryDate('2024-02-29'), '2027-02-28');
  assert.equal(calculateNextAnnualReviewDate('2024-02-29', null), '2025-02-28');

  // Leap year + 4 years preserves Feb 29
  assert.equal(addYearsClamped('2020-02-29', 4), '2024-02-29');

  // Non-Feb day 31 preserved accurately (no bogus 28 clamp)
  assert.equal(calculateAutoLastReviewDate('2024-01-31'), '2025-01-31');
  assert.equal(calculateThreeYearExpiryDate('2024-01-31'), '2027-01-31');

  // Display last review defaults to effectiveDate + 1yr when unreviewed
  const unreviewedDoc = makeDoc({ effectiveDate: '2024-04-14', lastReviewedAt: '2024-04-14' });
  assert.equal(resolveDisplayLastReviewDate(unreviewedDoc), '2025-04-14');

  // Display last review uses approved review date once QR approves a review
  const reviewedDoc = makeDoc({
    effectiveDate: '2024-04-14',
    lastReviewedAt: '2025-04-20',
    reviewHistory: [
      {
        id: 'rev-1',
        docId: 'doc-test-1',
        reviewDate: '2025-04-20',
        reviewYear: 2025,
        outcome: 'tidak_perlu_perubahan',
        reviewerName: 'Kepala Unit IGD',
        reviewerTitle: 'Kepala Unit IGD',
        reviewerRole: 'kanit',
        workflowStatus: 'disetujui_qr',
        qrDecision: 'approved',
        submittedAt: '2025-04-20T09:00:00Z',
      },
    ],
  });
  assert.equal(resolveDisplayLastReviewDate(reviewedDoc), '2025-04-20');
});

test('Change 3: Annual review approaching (<= 30 days) and due notifications trigger for both portal & role-left feeds', () => {
  const doc = makeDoc({
    id: 'doc-annual-notif',
    effectiveDate: '2024-04-14',
    expiryDate: '',
    lastReviewedAt: '2024-04-14',
  });

  // 15 days before 2025-04-14 -> approaching annual review notification
  const approachingRef = new Date('2025-03-30T05:00:00Z');
  const approachingHealth = analyzeDocumentHealth(doc, approachingRef, 90);
  assert.equal(approachingHealth.effectiveExpiryDate, '2027-04-14');
  assert.equal(approachingHealth.autoReviewDate, '2025-04-14');
  assert.equal(approachingHealth.nextReviewDate, '2025-04-14');
  assert.equal(approachingHealth.annualReviewDue, false);
  assert.equal(approachingHealth.daysUntilNextReview, 15);

  const portalSoon = buildPortalNotifications([doc], approachingRef, [], qrUser, 90);
  assert.ok(
    portalSoon.some((n) => n.id === 'notif-annual-soon-doc-annual-notif' && n.badgeLabel.includes('H-15')),
    'Portal notifications must include approaching annual review alert'
  );

  const leftSoon = buildRoleLeftNotifications([doc], kanitUser, approachingRef, [], [], 90);
  assert.ok(
    leftSoon.some((n) => n.id === 'left-annual-soon-doc-annual-notif'),
    'Role left notifications must include approaching annual review alert'
  );

  // On 2025-04-14 -> annual review due notification
  const dueRef = new Date('2025-04-14T05:00:00Z');
  const dueHealth = analyzeDocumentHealth(doc, dueRef, 90);
  assert.equal(dueHealth.annualReviewDue, true);
  assert.equal(dueHealth.status, 'perlu_review');

  const portalDue = buildPortalNotifications([doc], dueRef, [], qrUser, 90);
  assert.ok(
    portalDue.some((n) => n.id === 'notif-annual-doc-annual-notif' && n.badgeLabel === 'PERLU REVIEW'),
    'Portal notifications must include annual review due alert'
  );

  const leftDue = buildRoleLeftNotifications([doc], kanitUser, dueRef, [], [], 90);
  assert.ok(
    leftDue.some((n) => n.id === 'left-annual-doc-annual-notif'),
    'Role left notifications must include annual review due alert'
  );
});

test('Change 1c Security: /api/review-pdf enforces 401 unauthenticated, 403 non-QR roles, path-traversal protection, and QR-only read/write', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sikendi-review-pdf-test-'));
  const storePath = path.join(tmpDir, 'accounts.json');
  const pdfDir = path.join(tmpDir, 'pdfs');

  try {
    const store = new ServerAccountStore({
      accountsFilePath: storePath,
      getGasWebAppUrl: () => '',
      kvConfig: null,
      isReadOnlyRuntime: false,
    });
    const accounts = await store.listPublicAccounts(false);
    const adminAcc = accounts.find((a) => a.role === 'admin_qr')!;
    const kanitAcc = accounts.find((a) => a.role === 'kanit')!;
    assert.ok(adminAcc && kanitAcc, 'Seed accounts must contain admin_qr and kanit');

    const adminToken = await store.signSessionTokenAsync({
      id: adminAcc.id,
      email: adminAcc.email,
      role: adminAcc.role,
    });
    const kanitToken = await store.signSessionTokenAsync({
      id: kanitAcc.id,
      email: kanitAcc.email,
      role: kanitAcc.role,
    });

    const createMockRes = () => {
      const state: {
        status: number;
        headers: Record<string, string>;
        jsonBody?: unknown;
        rawBody?: Buffer | string;
      } = { status: 200, headers: {} };
      return {
        state,
        res: {
          status(code: number) {
            state.status = code;
            return this;
          },
          setHeader(name: string, value: string | string[]) {
            state.headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
          },
          json(body: unknown) {
            state.jsonBody = body;
          },
          send(body: Buffer | string) {
            state.rawBody = body;
          },
        },
      };
    };

    const samplePdfB64 = Buffer.from('%PDF-1.4\n%MockReviewPdf\n%%EOF', 'ascii').toString('base64');

    // 1. Unauthenticated caller -> 401
    {
      const { res, state } = createMockRes();
      await handleSaveQrReviewPdf({
        req: { headers: {}, body: { reviewId: 'rev-sec-1', pdfBase64: samplePdfB64 } },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 401);
    }

    // 2. Non-QR authenticated role (Kanit) -> 403 on write
    {
      const { res, state } = createMockRes();
      await handleSaveQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${kanitToken}` },
          body: { reviewId: 'rev-sec-1', pdfBase64: samplePdfB64 },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 403);
    }

    // 3. Admin QR path traversal attempt -> 400
    assert.equal(isValidReviewPdfId('../etc/passwd'), false);
    assert.equal(resolveSafeReviewPdfPath(pdfDir, '../escape'), null);
    {
      const { res, state } = createMockRes();
      await handleSaveQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${adminToken}` },
          body: { reviewId: '../escape', pdfBase64: samplePdfB64 },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 400);
    }

    // 4. Admin QR non-PDF payload -> 400
    {
      const { res, state } = createMockRes();
      await handleSaveQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${adminToken}` },
          body: {
            reviewId: 'rev-not-pdf',
            pdfBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
          },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 400);
    }

    // 5. Admin QR valid PDF save -> 201
    {
      const { res, state } = createMockRes();
      await handleSaveQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${adminToken}` },
          body: {
            reviewId: 'rev-sec-1',
            fileName: 'Hasil_Review_001.pdf',
            pdfBase64: `data:application/pdf;base64,${samplePdfB64}`,
          },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 201);
    }

    // 6. Non-QR authenticated role (Kanit) trying to read saved PDF -> 403
    {
      const { res, state } = createMockRes();
      await handleReadQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${kanitToken}` },
          params: { reviewId: 'rev-sec-1' },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 403);
    }

    // 7. Admin QR reading saved PDF -> 200 application/pdf
    {
      const { res, state } = createMockRes();
      await handleReadQrReviewPdf({
        req: {
          headers: { authorization: `Bearer ${adminToken}` },
          params: { reviewId: 'rev-sec-1' },
        },
        res,
        store,
        storageDir: pdfDir,
      });
      assert.equal(state.status, 200);
      assert.equal(state.headers['content-type'], 'application/pdf');
      assert.ok(Buffer.isBuffer(state.rawBody) && state.rawBody.subarray(0, 5).toString('ascii') === '%PDF-');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Change 1a-1d & Change 2 UI contracts: scrollable Review modal, QR-only PDF controls, and Cari Dokumen search bar above heading', () => {
  const reviewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReviewDokumenView.tsx'),
    'utf8'
  );
  assert.ok(
    reviewSrc.includes('flex-1 min-h-0 overflow-y-auto overscroll-contain'),
    'Review modal body must be scrollable with pinned header and footer'
  );
  assert.equal(
    reviewSrc.includes('Unduh Form Asli (.docx)'),
    false,
    'Unduh Form Asli (.docx) inside Review modal must be removed'
  );
  assert.equal(
    reviewSrc.includes('Unduh Form Asli (.pdf)'),
    false,
    'Unduh Form Asli (.pdf) inside Review modal must be removed'
  );
  assert.ok(
    reviewSrc.includes('Lihat PDF Review (Khusus QR)') &&
      reviewSrc.includes('Unduh PDF Review (Khusus QR)'),
    'QR-only review PDF view and download controls must exist'
  );
  assert.equal(
    reviewSrc.includes('Tombol akan aktif setelah review disetujui oleh QR.'),
    false,
    'Removed status helper text must not exist'
  );
  assert.equal(
    reviewSrc.includes('Input Dokumen Revisi di Document Management'),
    false,
    'Removed Input Dokumen Revisi button must not exist'
  );
  assert.ok(
    reviewSrc.includes('isAdminQr && reviewWorkflowStatus === \'disetujui_qr\' && latestReview'),
    'Table Form download button must be visible only to QR for QR-approved reviews'
  );
  assert.ok(
    reviewSrc.includes(
      "currentUser?.role !== 'kanit' &&\n              currentUser?.role !== 'kadep' &&\n              currentUser?.role !== 'kadiv'"
    ),
    'Unduh Formulir buttons must not render for kanit, kadep, or kadiv roles'
  );

  const searchSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/documents/SmartSearchTab.tsx'),
    'utf8'
  );
  const searchInputIdx = searchSrc.indexOf('aria-label="Kolom pencarian dokumen"');
  const headingIdx = searchSrc.indexOf('Cari Dokumen — Pencarian Dokumen Terkendali SiKENDI');
  const descIdx = searchSrc.indexOf('Temukan regulasi rumah sakit dengan cepat');
  assert.ok(searchInputIdx > -1 && headingIdx > -1 && descIdx > -1);
  assert.ok(
    searchInputIdx < headingIdx && headingIdx < descIdx,
    'Search bar must appear ABOVE the Cari Dokumen heading and subtitle'
  );
});
