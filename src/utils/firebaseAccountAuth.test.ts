import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canAccessModule } from './documentLogic';
import type { MainModule, UserAccount, UserPositionLevel, UserRole } from '../types/qr';

const ROOT = process.cwd();

function roleToPositionLevel(role: UserRole): UserPositionLevel {
  if (role === 'admin_qr') return 'admin_qr';
  if (role === 'kadep') return 'kadept';
  if (role === 'kadiv') return 'kadiv';
  if (role === 'direktur') return 'direktur';
  return 'kanit';
}

function makeAccount(overrides: Partial<UserAccount> & { role: UserRole }): UserAccount {
  return {
    id: 'usr-test-1',
    name: 'Pengguna Uji',
    email: 'uji@mayapadahospital.com',
    password: '',
    role: overrides.role,
    positionLevel: overrides.positionLevel ?? roleToPositionLevel(overrides.role),
    unit: overrides.unit ?? 'IGD',
    managedUnits: overrides.managedUnits,
    title: overrides.title ?? 'Kepala Unit',
    active: overrides.active ?? true,
    createdAt: '2026-01-01',
    authUid: overrides.authUid ?? 'uid-test-1',
    authProvider: overrides.authProvider ?? 'email_auth',
    authEmail: overrides.authEmail ?? 'uji@mayapadahospital.com',
  };
}

test('RBAC: canAccessModule enforces strict per-role permissions and responds immediately to role updates', () => {
  const allModules: MainModule[] = [
    'dashboard',
    'documents',
    'review_dokumen',
    'project',
    'accounts',
    'timesheets',
    'audit_log',
    'sync_db',
  ];

  // Admin QR gets every module
  const admin = makeAccount({ role: 'admin_qr', unit: 'QR' });
  for (const mod of allModules) {
    assert.equal(canAccessModule(admin, mod), true, `admin_qr must access ${mod}`);
  }

  // Unit & Division roles (kanit, kadep, kadiv) MUST NOT access accounts, timesheets, audit_log, or sync_db
  const unitRoles: UserRole[] = ['kanit', 'kadep', 'kadiv'];
  const restrictedForUnitRoles: MainModule[] = ['accounts', 'timesheets', 'audit_log', 'sync_db'];
  const allowedForUnitRoles: MainModule[] = ['dashboard', 'documents', 'review_dokumen', 'project'];

  for (const role of unitRoles) {
    const account = makeAccount({ role });
    for (const mod of restrictedForUnitRoles) {
      assert.equal(
        canAccessModule(account, mod),
        false,
        `role ${role} must NOT access restricted module ${mod}`
      );
    }
    for (const mod of allowedForUnitRoles) {
      assert.equal(
        canAccessModule(account, mod),
        true,
        `role ${role} should access standard module ${mod}`
      );
    }
  }

  // Direktur has read-only visibility across hospital modules, but MUST NOT access accounts or sync_db
  const direktur = makeAccount({ role: 'direktur', unit: 'QR' });
  assert.equal(canAccessModule(direktur, 'accounts'), false, 'direktur must NOT access accounts');
  assert.equal(canAccessModule(direktur, 'sync_db'), false, 'direktur must NOT access sync_db');
  assert.equal(canAccessModule(direktur, 'dashboard'), true, 'direktur should access dashboard');
  assert.equal(canAccessModule(direktur, 'documents'), true, 'direktur should access documents');

  // Role promotion & demotion immediately changes access
  const promoted: UserAccount = {
    ...makeAccount({ role: 'kanit' }),
    role: 'admin_qr',
    positionLevel: 'admin_qr',
    unit: 'QR',
  };
  assert.equal(canAccessModule(promoted, 'accounts'), true);
  assert.equal(canAccessModule(promoted, 'sync_db'), true);

  const demoted: UserAccount = {
    ...promoted,
    role: 'kadep',
    positionLevel: 'kadept',
    unit: 'Farmasi',
  };
  assert.equal(canAccessModule(demoted, 'accounts'), false);
  assert.equal(canAccessModule(demoted, 'audit_log'), false);
  assert.equal(canAccessModule(demoted, 'sync_db'), false);
});

test('Security & Schema: zero plaintext passwords in blueprint, firestore.rules, and saveFirestoreAccount', () => {
  const blueprintRaw = fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8');
  const blueprint = JSON.parse(blueprintRaw);
  const portalAccountProps = blueprint.entities?.PortalAccount?.properties ?? {};

  assert.equal('password' in portalAccountProps, false, 'PortalAccount blueprint must not contain password');
  assert.equal('passwordHash' in portalAccountProps, false, 'PortalAccount blueprint must not contain passwordHash');
  assert.equal('authUid' in portalAccountProps, true, 'PortalAccount blueprint must define authUid');
  assert.equal('authProvider' in portalAccountProps, true, 'PortalAccount blueprint must define authProvider');
  assert.equal('authEmail' in portalAccountProps, true, 'PortalAccount blueprint must define authEmail');

  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.equal(rules.toLowerCase().includes('password'), false, 'firestore.rules must never reference password fields');

  const firebaseTs = fs.readFileSync(path.join(ROOT, 'src/firebase.ts'), 'utf8');
  const saveFnStart = firebaseTs.indexOf('export async function saveFirestoreAccount');
  const saveFnEnd = firebaseTs.indexOf('export async function deleteFirestoreAccount');
  assert.ok(saveFnStart > 0 && saveFnEnd > saveFnStart, 'saveFirestoreAccount must exist in src/firebase.ts');
  const saveFnBody = firebaseTs.slice(saveFnStart, saveFnEnd);

  assert.equal(
    /\bpassword\b|\bpasswordHash\b/.test(saveFnBody),
    false,
    'saveFirestoreAccount must never persist password or passwordHash to Firestore'
  );
  assert.ok(
    firebaseTs.includes("'staff_directory'") && firebaseTs.includes("'admins'"),
    'src/firebase.ts must synchronize staff_directory and admins collections'
  );
  assert.ok(
    saveFnBody.includes('previousAuthUid'),
    'saveFirestoreAccount must revoke previousAuthUid when an account email/UID is rebound'
  );
});

test('Integration Wiring: Firebase Auth secondary provisioner, real login, live Firestore sync, and RBAC routing are wired', () => {
  const firebaseTs = fs.readFileSync(path.join(ROOT, 'src/firebase.ts'), 'utf8');
  const appStoreTs = fs.readFileSync(path.join(ROOT, 'src/context/AppStore.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const loginTsx = fs.readFileSync(path.join(ROOT, 'src/components/LoginScreen.tsx'), 'utf8');
  const accountsTsx = fs.readFileSync(path.join(ROOT, 'src/components/AccountsView.tsx'), 'utf8');

  // 1. Secondary Firebase App for admin provisioning without logging out Admin QR
  assert.ok(firebaseTs.includes("const PROVISIONER_APP_NAME = 'sikendi-account-provisioner';"));
  assert.ok(firebaseTs.includes('export async function provisionFirebaseEmailPasswordUser'));
  assert.ok(firebaseTs.includes('export async function provisionOrLinkUpdatedFirebaseEmail'));
  assert.ok(firebaseTs.includes('signOut(provisionerAuth)'));

  // 2. Real Firebase Auth login + password reset + profile resolution
  assert.ok(firebaseTs.includes('export async function signInWithFirebaseEmailPassword'));
  assert.ok(firebaseTs.includes('export async function sendFirebasePasswordReset'));
  assert.ok(firebaseTs.includes('export async function resolveFirebasePortalIdentity'));
  assert.ok(firebaseTs.includes('export function subscribeFirestoreAccounts'));
  assert.ok(firebaseTs.includes('export function subscribeCurrentUserAccount'));
  assert.ok(firebaseTs.includes('auth/operation-not-allowed'));

  // 3. AppStore wires real Firebase Auth & live Firestore listeners
  assert.ok(appStoreTs.includes('signInWithFirebaseEmailPassword(normalizedEmail, password)'));
  assert.ok(appStoreTs.includes('provisionFirebaseEmailPasswordUser('));
  assert.ok(appStoreTs.includes('provisionOrLinkUpdatedFirebaseEmail('));
  assert.ok(appStoreTs.includes('updateCurrentUserFirebaseEmail('));
  assert.ok(appStoreTs.includes('subscribeFirestoreAccounts('));
  assert.ok(appStoreTs.includes('subscribeCurrentUserAccount('));
  assert.ok(appStoreTs.includes('sendUserPasswordResetEmail'));

  // 4. App.tsx strictly guards restricted modules with canAccessModule
  assert.ok(appTsx.includes("canAccessModule(currentUser, activeModule) ? activeModule : 'dashboard'"));
  assert.ok(appTsx.includes("const canViewAccounts = canAccessModule(currentUser, 'accounts')"));
  assert.ok(appTsx.includes("const canViewSyncDb = canAccessModule(currentUser, 'sync_db')"));
  assert.ok(appTsx.includes("const canViewTimesheets = canAccessModule(currentUser, 'timesheets')"));
  assert.ok(appTsx.includes("const canViewAuditLog = canAccessModule(currentUser, 'audit_log')"));

  // 5. LoginScreen supports Firebase Auth login + password reset
  assert.ok(loginTsx.includes('sendFirebasePasswordReset'));
  assert.ok(loginTsx.includes('loginWithCredentials(email.trim(), password)'));

  // 6. AccountsView uses Firebase Auth reset email, Trial Arro batch provisioning & email-change sync
  assert.ok(accountsTsx.includes('sendUserPasswordResetEmail'));
  assert.ok(accountsTsx.includes('emailChanged'));
  assert.ok(accountsTsx.includes('Firebase Auth'));
  assert.ok(accountsTsx.includes('provisionTrialAccountsToFirebase'));
});

test('Trial Arro 12 Accounts: exact emails, unit scopes, and read-only staff.igd authority', async () => {
  const { TRIAL_ARRO_ACCOUNTS } = await import('../data/seedData');
  const { canCreateRegulation, canInputForUnit, canApproveForUnit, isUnitInRoleScope } = await import('./documentLogic');

  assert.equal(TRIAL_ARRO_ACCOUNTS.length, 12);

  const byEmail = new Map(
    TRIAL_ARRO_ACCOUNTS.map((a) => [
      a.email.toLowerCase(),
      {
        id: a.id,
        name: a.name,
        email: a.email,
        password: '',
        role: a.role,
        positionLevel: a.positionLevel,
        title: a.title,
        unit: a.unit,
        managedUnits: a.managedUnits ? [...a.managedUnits] : undefined,
        active: true,
        createdAt: a.createdAt,
      } as UserAccount,
    ])
  );

  // Admin QR
  const adminQr = byEmail.get('admin.qr@mayapadahospital.com')!;
  assert.equal(adminQr.role, 'admin_qr');
  assert.equal(canInputForUnit(adminQr, 'IGD'), true);
  assert.equal(canInputForUnit(adminQr, 'Farmasi'), true);

  // Approver: Kadept Keperawatan (Keperawatan, IGD, ICU)
  const kadeptKep = byEmail.get('kadept.keperawatan@mayapadahospital.com')!;
  assert.equal(canApproveForUnit(kadeptKep, 'Keperawatan'), true);
  assert.equal(canApproveForUnit(kadeptKep, 'IGD'), true);
  assert.equal(canApproveForUnit(kadeptKep, 'ICU'), true);
  assert.equal(canApproveForUnit(kadeptKep, 'Intensif'), true);
  assert.equal(canApproveForUnit(kadeptKep, 'Farmasi'), false);

  // Approver: Kadiv Penunjang (Farmasi, Laboratorium, Rekam Medis ONLY)
  const kadivPen = byEmail.get('kadiv.penunjang@mayapadahospital.com')!;
  assert.equal(canApproveForUnit(kadivPen, 'Farmasi'), true);
  assert.equal(canApproveForUnit(kadivPen, 'Laboratorium'), true);
  assert.equal(canApproveForUnit(kadivPen, 'Rekam Medis'), true);
  assert.equal(canApproveForUnit(kadivPen, 'IGD'), false);

  // Approver: Kadept Operasional (FMS/GA, QR)
  const kadeptOps = byEmail.get('kadept.operasional@mayapadahospital.com')!;
  assert.equal(canApproveForUnit(kadeptOps, 'FMS/GA'), true);
  assert.equal(canApproveForUnit(kadeptOps, 'FMS & GA'), true);
  assert.equal(canApproveForUnit(kadeptOps, 'QR'), true);
  assert.equal(canApproveForUnit(kadeptOps, 'IGD'), false);

  // Kanit IGD: input & unit scope ONLY IGD
  const kanitIgd = byEmail.get('kanit.igd@mayapadahospital.com')!;
  assert.equal(canCreateRegulation(kanitIgd), true);
  assert.equal(canInputForUnit(kanitIgd, 'IGD'), true);
  assert.equal(canInputForUnit(kanitIgd, 'Farmasi'), false);
  assert.equal(isUnitInRoleScope(kanitIgd, 'IGD'), true);
  assert.equal(isUnitInRoleScope(kanitIgd, 'Farmasi'), false);

  // Kanit ICU, Farmasi, Keperawatan, FMS/GA, RM, Lab
  assert.equal(canInputForUnit(byEmail.get('kanit.icu@mayapadahospital.com')!, 'Intensif'), true);
  assert.equal(canInputForUnit(byEmail.get('kanit.farmasi@mayapadahospital.com')!, 'Farmasi'), true);
  assert.equal(canInputForUnit(byEmail.get('kanit.keperawatan@mayapadahospital.com')!, 'Nursing Quality'), true);
  assert.equal(canInputForUnit(byEmail.get('kanit.fms@mayapadahospital.com')!, 'FMS & GA'), true);
  assert.equal(canInputForUnit(byEmail.get('kanit.rm@mayapadahospital.com')!, 'Rekam Medis'), true);
  assert.equal(canInputForUnit(byEmail.get('kanit.lab@mayapadahospital.com')!, 'Laboratorium'), true);

  // Staf non-KANIT IGD: strictly view-only, CANNOT create or input regulations
  const staffIgd = byEmail.get('staff.igd@mayapadahospital.com')!;
  assert.equal(staffIgd.positionLevel, 'staff');
  assert.equal(canCreateRegulation(staffIgd), false);
  assert.equal(canInputForUnit(staffIgd, 'IGD'), false);
  assert.equal(isUnitInRoleScope(staffIgd, 'IGD'), true);
});
