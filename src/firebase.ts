import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  verifyBeforeUpdateEmail,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  DocumentReviewRecord,
  HospitalDocument,
  HospitalUnit,
  NotificationSettings,
  NumberingRequest,
  NumberingRequestCategory,
  NumberingRequestStatus,
  SocializationStatus,
  SpoNumberBankConfig,
  SpoNumberBankExpansionEntry,
  UnitMasterEntry,
  UserAccount,
  UserPositionLevel,
  UserRole,
  WorkflowEventNotification,
  WorkflowEventType,
} from './types/qr';

const app = getApps().find((item) => item.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAIL = 'ratna.indriatna@gmail.com';
export const BOOTSTRAPPED_ADMIN_EMAILS: readonly string[] = [
  'ratna.indriatna@gmail.com',
  'nafisarahmat03@gmail.com',
  'skrayu768@gmail.com',
];

const PROVISIONER_APP_NAME = 'sikendi-account-provisioner';

function getProvisionerAuth(): Auth {
  const existingApp = getApps().find((item) => item.name === PROVISIONER_APP_NAME);
  const provisionerApp = existingApp ?? initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  return getAuth(provisionerApp);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'rec'): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  const resolved = trimmed.length > 0 ? trimmed : fallback;
  return resolved.slice(0, maxLen);
}

function clampStringList(list: unknown, maxItems: number, maxItemLen = 80): string[] {
  if (!Array.isArray(list)) return [];
  return Array.from(
    new Set(
      list
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, maxItemLen))
    )
  ).slice(0, maxItems);
}

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  if (typeof email !== 'string') return false;
  return BOOTSTRAPPED_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${message}`.toLowerCase();

  if (combined.includes('auth/operation-not-allowed')) {
    return 'Metode login Email/Password belum diaktifkan di Firebase Console. Buka Firebase Console → Authentication → Sign-in method → aktifkan Email/Password.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'Email tersebut sudah terdaftar pada Firebase Authentication.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Format email karyawan tidak valid untuk Firebase Authentication.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Kata sandi terlalu lemah. Gunakan minimal 6 karakter.';
  }
  if (
    combined.includes('auth/invalid-credential') ||
    combined.includes('auth/wrong-password') ||
    combined.includes('auth/user-not-found')
  ) {
    return 'Email atau kata sandi tidak sesuai dengan akun yang terdaftar di Firebase Authentication.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'Akun Firebase ini sedang dinonaktifkan.';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit lalu coba lagi.';
  }
  if (combined.includes('auth/requires-recent-login')) {
    return 'Demi keamanan Firebase, silakan keluar lalu masuk kembali sebelum mengubah email atau kata sandi akun Anda sendiri.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Koneksi ke server Firebase terputus. Periksa jaringan internet Anda.';
  }
  if (combined.includes('popup-closed-by-user') || combined.includes('cancelled-popup-request')) {
    return 'Jendela login Google ditutup sebelum selesai.';
  }
  if (combined.includes('unauthorized-domain')) {
    return 'Domain ini belum ditambahkan ke Authorized Domains di Firebase Console (Authentication → Settings → Authorized domains).';
  }
  return message || 'Terjadi kesalahan pada Firebase Authentication.';
}

export async function signInWithFirebaseGoogle(): Promise<FirebaseUser> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signInWithFirebaseEmailPassword(
  email: string,
  password: string
): Promise<FirebaseUser> {
  const normalizedEmail = email.trim().toLowerCase();
  const result = await signInWithEmailAndPassword(auth, normalizedEmail, password);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

/**
 * Creates a real Firebase Authentication Email/Password account using a secondary
 * Firebase App instance so the currently signed-in Admin QR session is never interrupted.
 */
export async function provisionFirebaseEmailPasswordUser(
  email: string,
  password: string
): Promise<{ ok: boolean; uid?: string; errorCode?: string; error?: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const provisionerAuth = getProvisionerAuth();
  try {
    const cred = await createUserWithEmailAndPassword(provisionerAuth, normalizedEmail, password);
    const uid = cred.user.uid;
    // Best-effort verification email without blocking immediate activation
    void sendEmailVerification(cred.user).catch(() => {});
    return { ok: true, uid };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    return {
      ok: false,
      errorCode: code,
      error: formatFirebaseAuthError(error),
    };
  } finally {
    await signOut(provisionerAuth).catch(() => {});
  }
}

/**
 * Provisions or verifies an Email/Password credential on a secondary Firebase App when
 * Admin QR updates another user's login email so the user can immediately log in with the new email.
 */
export async function provisionOrLinkUpdatedFirebaseEmail(
  newEmail: string,
  password: string,
  options?: { skipVerificationEmail?: boolean }
): Promise<{ ok: boolean; uid?: string; errorCode?: string; error?: string }> {
  const normalizedEmail = newEmail.trim().toLowerCase();
  const provisionerAuth = getProvisionerAuth();
  try {
    try {
      const created = await createUserWithEmailAndPassword(
        provisionerAuth,
        normalizedEmail,
        password
      );
      if (!options?.skipVerificationEmail) {
        void sendEmailVerification(created.user).catch(() => {});
      }
      return { ok: true, uid: created.user.uid };
    } catch (createErr) {
      const code =
        typeof createErr === 'object' && createErr !== null && 'code' in createErr
          ? String((createErr as { code?: unknown }).code ?? '')
          : '';
      if (code === 'auth/email-already-in-use') {
        const existingCred = await signInWithEmailAndPassword(
          provisionerAuth,
          normalizedEmail,
          password
        );
        return { ok: true, uid: existingCred.user.uid };
      }
      throw createErr;
    }
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    return {
      ok: false,
      errorCode: code,
      error: formatFirebaseAuthError(error),
    };
  } finally {
    await signOut(provisionerAuth).catch(() => {});
  }
}

export async function sendFirebasePasswordReset(
  email: string
): Promise<{ ok: boolean; error?: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return { ok: false, error: 'Email akun tidak valid.' };
  }
  try {
    await sendPasswordResetEmail(auth, normalizedEmail);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: formatFirebaseAuthError(error) };
  }
}

export async function updateCurrentUserFirebasePassword(
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  if (!auth.currentUser) {
    return { ok: false, error: 'Tidak ada sesi Firebase Auth aktif.' };
  }
  try {
    await updatePassword(auth.currentUser, newPassword);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: formatFirebaseAuthError(error) };
  }
}

export async function updateCurrentUserFirebaseEmail(
  newEmail: string
): Promise<{ ok: boolean; error?: string }> {
  if (!auth.currentUser) {
    return { ok: false, error: 'Tidak ada sesi Firebase Auth aktif.' };
  }
  const normalizedEmail = newEmail.trim().toLowerCase();
  try {
    await verifyBeforeUpdateEmail(auth.currentUser, normalizedEmail);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: formatFirebaseAuthError(error) };
  }
}

function mapDocToUserAccount(id: string, data: Record<string, unknown>): UserAccount {
  const role = (typeof data.role === 'string' ? data.role : 'kanit') as UserRole;
  const positionLevel = (
    typeof data.positionLevel === 'string'
      ? data.positionLevel
      : role === 'kadep'
      ? 'kadept'
      : role
  ) as UserPositionLevel;
  return {
    id,
    name: clampString(data.name, 120, 'Pengguna SIKENDI'),
    email: clampString(data.email, 160, '').toLowerCase(),
    password: '',
    role,
    positionLevel,
    title: clampString(data.title, 120, 'Staf MHKN'),
    unit: clampString(data.unit, 80, 'QR') as HospitalUnit,
    parent_unit:
      typeof data.parent_unit === 'string' && data.parent_unit.trim()
        ? clampString(data.parent_unit, 80)
        : undefined,
    parentUnits: Array.isArray(data.parentUnits)
      ? clampStringList(data.parentUnits, 30)
      : undefined,
    managedUnits: Array.isArray(data.managedUnits)
      ? clampStringList(data.managedUnits, 120)
      : undefined,
    active: data.active !== false,
    authUid: typeof data.authUid === 'string' && data.authUid ? data.authUid : undefined,
    authProvider:
      data.authProvider === 'email_auth' || data.authProvider === 'google'
        ? data.authProvider
        : undefined,
    authEmail: typeof data.authEmail === 'string' && data.authEmail ? data.authEmail : undefined,
    createdAt: clampString(data.createdDate, 32, new Date().toISOString().slice(0, 10)),
  };
}

export interface FirebasePortalIdentityResult {
  ok: boolean;
  user?: UserAccount;
  isAdmin?: boolean;
  errorCode?: string;
  error?: string;
}

/**
 * Resolves a Firebase Authenticated user (either Email/Password provisioned by Admin QR
 * or verified Google Sign-In) against Firestore `/admins`, `/staff_directory`, and `/portal_accounts`.
 */
export async function resolveFirebasePortalIdentity(
  fbUser: FirebaseUser
): Promise<FirebasePortalIdentityResult> {
  const email = (fbUser.email ?? '').trim().toLowerCase();
  const isEmailVerified = Boolean(fbUser.emailVerified);

  let isAdminUser = isEmailVerified && isBootstrappedAdminEmail(email);
  if (!isAdminUser) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
      isAdminUser = adminSnap.exists();
    } catch {
      isAdminUser = false;
    }
  }

  let matchedAccount: UserAccount | null = null;

  // 1. Primary UID-bound resolution via /staff_directory/{uid} -> /portal_accounts/{accountId}
  try {
    const staffSnap = await getDoc(doc(db, 'staff_directory', fbUser.uid));
    if (staffSnap.exists()) {
      const staffData = staffSnap.data();
      if (staffData.active === false) {
        return {
          ok: false,
          errorCode: 'ACCOUNT_INACTIVE',
          error: 'Akun Anda sedang dinonaktifkan oleh Admin QR.',
        };
      }
      if (staffData.active !== false && staffData.role === 'admin_qr') {
        isAdminUser = true;
      }
      const linkedAccountId =
        typeof staffData.accountId === 'string' ? staffData.accountId.trim() : '';
      if (linkedAccountId) {
        const acctSnap = await getDoc(doc(db, 'portal_accounts', linkedAccountId));
        if (!acctSnap.exists()) {
          return {
            ok: false,
            errorCode: 'ACCOUNT_DELETED',
            error: 'Akun Anda sudah dihapus dari Daftar Akun SiKENDI oleh Admin QR.',
          };
        }
        matchedAccount = mapDocToUserAccount(acctSnap.id, acctSnap.data());
      }
    }
  } catch {
    // Fall through to authUid / verified email lookup
  }

  // 2. Fallback UID query on /portal_accounts where authUid == fbUser.uid
  if (!matchedAccount) {
    try {
      const qUid = query(
        collection(db, 'portal_accounts'),
        where('authUid', '==', fbUser.uid),
        limit(3)
      );
      const snap = await getDocs(qUid);
      if (!snap.empty) {
        const firstDoc = snap.docs[0];
        matchedAccount = mapDocToUserAccount(firstDoc.id, firstDoc.data());
      }
    } catch {
      // Fall through to verified email lookup
    }
  }

  // 3. Verified email lookup on /portal_accounts (for Google Sign-In or verified email accounts)
  if (!matchedAccount && email && isEmailVerified) {
    const accountsPath = 'portal_accounts';
    try {
      const qEmail = query(collection(db, accountsPath), where('email', '==', email), limit(5));
      const snap = await getDocs(qEmail);
      if (!snap.empty) {
        const firstDoc = snap.docs[0];
        matchedAccount = mapDocToUserAccount(firstDoc.id, firstDoc.data());
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, accountsPath);
    }
  }

  if (matchedAccount) {
    if (!matchedAccount.active) {
      return {
        ok: false,
        errorCode: 'ACCOUNT_INACTIVE',
        error: 'Akun Anda sedang dinonaktifkan oleh Admin QR.',
      };
    }

    // Ensure /staff_directory/{uid} is bound & synchronized when user is verified, UID-bound, or admin
    const isUidBoundAccount = Boolean(matchedAccount.authUid && matchedAccount.authUid === fbUser.uid);
    if (isEmailVerified || isAdminUser || isUidBoundAccount) {
      const staffPath = `staff_directory/${fbUser.uid}`;
      try {
        const staffRef = doc(db, 'staff_directory', fbUser.uid);
        const existingStaff = await getDoc(staffRef);
        const expandedMedicalUnits =
          isAdminUser &&
          (matchedAccount.role === 'kadep' || matchedAccount.role === 'kadiv') &&
          ((matchedAccount.parent_unit ?? '').trim().toLowerCase() === 'medical' ||
            (matchedAccount.parentUnits ?? []).some(
              (p) => p.trim().toLowerCase() === 'medical'
            ) ||
            matchedAccount.unit.trim().toLowerCase() === 'medis' ||
            (matchedAccount.managedUnits ?? []).some(
              (u) => u.trim().toLowerCase() === 'medis'
            ))
            ? ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']
            : [];
        const mergedManaged = Array.from(
          new Set([
            ...(matchedAccount.managedUnits ?? []),
            ...expandedMedicalUnits,
          ])
        );
        const staffManagedUnits =
          mergedManaged.length > 0
            ? clampStringList(mergedManaged, 120)
            : undefined;
        const staffParentUnit =
          typeof matchedAccount.parent_unit === 'string' && matchedAccount.parent_unit.trim()
            ? clampString(matchedAccount.parent_unit, 80)
            : undefined;
        if (existingStaff.exists()) {
          const staffPatch: Record<string, unknown> = {
            accountId: matchedAccount.id,
            role: matchedAccount.role,
            unit: matchedAccount.unit,
            active: true,
            updatedAt: serverTimestamp(),
          };
          if (staffParentUnit) {
            staffPatch.parent_unit = staffParentUnit;
          }
          if (staffManagedUnits) {
            staffPatch.managedUnits = staffManagedUnits;
          }
          await updateDoc(staffRef, staffPatch);
        } else {
          const staffPayload: Record<string, unknown> = {
            uid: fbUser.uid,
            accountId: matchedAccount.id,
            role: matchedAccount.role,
            unit: matchedAccount.unit,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (staffParentUnit) {
            staffPayload.parent_unit = staffParentUnit;
          }
          if (staffManagedUnits) {
            staffPayload.managedUnits = staffManagedUnits;
          }
          await setDoc(staffRef, staffPayload);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, staffPath);
      }

      if (matchedAccount.role === 'admin_qr' && !isAdminUser) {
        isAdminUser = true;
        try {
          const adminRef = doc(db, 'admins', fbUser.uid);
          const existingAdmin = await getDoc(adminRef);
          if (!existingAdmin.exists()) {
            await setDoc(adminRef, {
              uid: fbUser.uid,
              email: clampString(matchedAccount.email, 160, email || 'admin.qr@mayapadahospital.com').toLowerCase(),
              grantedByUid: fbUser.uid,
              createdAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-fatal: active admin_qr staff_directory entry already grants isAdmin()
        }
      }
    }

    return {
      ok: true,
      user: {
        ...matchedAccount,
        authUid: matchedAccount.authUid || fbUser.uid,
      },
      isAdmin: isAdminUser || matchedAccount.role === 'admin_qr',
    };
  }

  // 4. Bootstrapped Admin QR auto-provisions their own official Admin QR record in Firestore
  if (isAdminUser && email) {
    const accountId = sanitizeFirestoreId(`usr_admin_${fbUser.uid.slice(0, 12)}`);
    const displayName = clampString(fbUser.displayName, 120, 'Admin QR MHKN');
    const createdDate = new Date().toISOString().slice(0, 10);
    const adminAccount: UserAccount = {
      id: accountId,
      name: displayName,
      email,
      password: '',
      role: 'admin_qr',
      positionLevel: 'admin_qr',
      title: 'Admin Departemen Quality & Risk',
      unit: 'QR',
      active: true,
      authUid: fbUser.uid,
      authProvider: 'google',
      authEmail: email,
      createdAt: createdDate,
    };

    try {
      await setDoc(doc(db, 'portal_accounts', accountId), {
        id: accountId,
        name: adminAccount.name,
        email: adminAccount.email,
        role: adminAccount.role,
        positionLevel: adminAccount.positionLevel,
        title: adminAccount.title,
        unit: adminAccount.unit,
        active: true,
        authUid: fbUser.uid,
        authProvider: 'google',
        authEmail: email,
        createdByUid: fbUser.uid,
        createdDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `portal_accounts/${accountId}`);
    }

    try {
      const staffRef = doc(db, 'staff_directory', fbUser.uid);
      const existingStaff = await getDoc(staffRef);
      if (existingStaff.exists()) {
        await updateDoc(staffRef, {
          accountId,
          role: 'admin_qr',
          unit: 'QR',
          active: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(staffRef, {
          uid: fbUser.uid,
          accountId,
          role: 'admin_qr',
          unit: 'QR',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `staff_directory/${fbUser.uid}`);
    }

    return {
      ok: true,
      user: adminAccount,
      isAdmin: true,
    };
  }

  return {
    ok: false,
    errorCode: 'EMAIL_NOT_FOUND',
    error: `Akun Firebase (${email || fbUser.uid}) belum terdaftar di Daftar Akun SiKENDI. Minta Admin QR mendaftarkan akun tersebut terlebih dahulu.`,
  };
}

const ACCOUNTS_PAGE_SIZE = 200;
const ACCOUNTS_MAX_PAGES = 250; // Guard terhadap loop tak terbatas (hingga 50.000 akun)
const ACCOUNTS_LIVE_WINDOW = 500;

export async function listFirestoreAccounts(): Promise<UserAccount[]> {
  if (!auth.currentUser) return [];
  const path = 'portal_accounts';
  try {
    const colRef = collection(db, path);
    const allItems: UserAccount[] = [];
    let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

    for (let page = 0; page < ACCOUNTS_MAX_PAGES; page += 1) {
      const q: Query<DocumentData> = lastDoc
        ? query(
            colRef,
            orderBy(documentId()),
            startAfter(lastDoc),
            limit(ACCOUNTS_PAGE_SIZE)
          )
        : query(colRef, orderBy(documentId()), limit(ACCOUNTS_PAGE_SIZE));

      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snap.docs) {
        allItems.push(mapDocToUserAccount(d.id, d.data()));
      }
      if (snap.size < ACCOUNTS_PAGE_SIZE) {
        break;
      }
      lastDoc = snap.docs[snap.docs.length - 1] ?? null;
      if (!lastDoc) {
        break;
      }
    }

    return allItems;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeFirestoreAccounts(
  onUpdate: (accounts: UserAccount[]) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const path = 'portal_accounts';
  const q = query(
    collection(db, path),
    orderBy(documentId()),
    limit(ACCOUNTS_LIVE_WINDOW)
  );
  let active = true;
  let fullFetchSeq = 0;
  const unsubscribe = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const items = snap.docs.map((d) => mapDocToUserAccount(d.id, d.data()));
      if (snap.size < ACCOUNTS_LIVE_WINDOW) {
        onUpdate(items);
        return;
      }
      const seq = ++fullFetchSeq;
      void listFirestoreAccounts()
        .then((all) => {
          if (active && seq === fullFetchSeq) {
            onUpdate(all);
          }
        })
        .catch(() => {
          if (active && seq === fullFetchSeq) {
            onUpdate(items);
          }
        });
    },
    (error) => {
      console.error('Firestore portal_accounts listener error:', error.message);
    }
  );
  return () => {
    active = false;
    unsubscribe();
  };
}

export function subscribeCurrentUserAccount(
  accountId: string,
  onUpdate: (account: UserAccount) => void,
  onRemoved: () => void
): Unsubscribe {
  if (!auth.currentUser || !accountId) {
    return () => {};
  }
  const safeId = sanitizeFirestoreId(accountId, 'usr');
  const ref = doc(db, 'portal_accounts', safeId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onRemoved();
        return;
      }
      onUpdate(mapDocToUserAccount(snap.id, snap.data()));
    },
    (error) => {
      console.error('Firestore active account listener error:', error.message);
    }
  );
}

async function syncStaffAndAdminBindings(
  account: UserAccount,
  adminUid: string,
  previousAuthUid?: string
): Promise<void> {
  const safeAccountId = sanitizeFirestoreId(account.id, 'usr');
  const expandedMedicalForStaff =
    (account.role === 'kadep' || account.role === 'kadiv') &&
    ((account.parent_unit ?? '').trim().toLowerCase() === 'medical' ||
      (account.parentUnits ?? []).some((p) => p.trim().toLowerCase() === 'medical') ||
      account.unit.trim().toLowerCase() === 'medis' ||
      (account.managedUnits ?? []).some((u) => u.trim().toLowerCase() === 'medis'))
      ? ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']
      : [];
  const mergedStaffUnits = Array.from(
    new Set([
      ...(Array.isArray(account.managedUnits) ? account.managedUnits : []),
      ...expandedMedicalForStaff,
    ])
  );
  const managedUnits =
    mergedStaffUnits.length > 0
      ? clampStringList(mergedStaffUnits, 120)
      : account.role === 'kadep' || account.role === 'kadiv'
      ? clampStringList([account.unit], 120)
      : undefined;
  const safeParentUnit =
    typeof account.parent_unit === 'string' && account.parent_unit.trim()
      ? clampString(account.parent_unit, 80)
      : undefined;

  // Revoke previous Auth UID if account was rebound to a newly updated email credential
  if (previousAuthUid && previousAuthUid !== account.authUid) {
    const safePrevUid = sanitizeFirestoreId(previousAuthUid, 'uid');
    await deleteDoc(doc(db, 'staff_directory', safePrevUid)).catch(() => {});
    if (safePrevUid !== adminUid) {
      await deleteDoc(doc(db, 'admins', safePrevUid)).catch(() => {});
    }
  }

  if (!account.authUid) return;
  const targetUid = sanitizeFirestoreId(account.authUid, 'uid');
  const staffRef = doc(db, 'staff_directory', targetUid);
  const staffPath = `staff_directory/${targetUid}`;

  try {
    const existingStaff = await getDoc(staffRef);
    if (existingStaff.exists()) {
      const staffPatch: Record<string, unknown> = {
        accountId: safeAccountId,
        role: account.role,
        unit: clampString(account.unit, 80, 'QR'),
        active: Boolean(account.active),
        updatedAt: serverTimestamp(),
      };
      if (safeParentUnit) {
        staffPatch.parent_unit = safeParentUnit;
      } else {
        staffPatch.parent_unit = deleteField();
      }
      if (managedUnits) {
        staffPatch.managedUnits = managedUnits;
      } else {
        staffPatch.managedUnits = deleteField();
      }
      await updateDoc(staffRef, staffPatch);
    } else {
      const staffPayload: Record<string, unknown> = {
        uid: targetUid,
        accountId: safeAccountId,
        role: account.role,
        unit: clampString(account.unit, 80, 'QR'),
        active: Boolean(account.active),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeParentUnit) {
        staffPayload.parent_unit = safeParentUnit;
      }
      if (managedUnits) {
        staffPayload.managedUnits = managedUnits;
      }
      await setDoc(staffRef, staffPayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, staffPath);
  }

  // Synchronize /admins/{uid} role elevation/demotion
  const adminRef = doc(db, 'admins', targetUid);
  try {
    const existingAdmin = await getDoc(adminRef);
    if (account.role === 'admin_qr' && account.active) {
      if (!existingAdmin.exists()) {
        await setDoc(adminRef, {
          uid: targetUid,
          email: clampString(account.email, 160, '').toLowerCase(),
          grantedByUid: adminUid,
          createdAt: serverTimestamp(),
        });
      }
    } else if (existingAdmin.exists() && targetUid !== adminUid) {
      await deleteDoc(adminRef);
    }
  } catch {
    // Non-fatal if admin record already managed
  }
}

export async function saveFirestoreAccount(
  account: UserAccount,
  options?: { previousAuthUid?: string }
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const accountId = sanitizeFirestoreId(account.id, 'usr');
  const docPath = `portal_accounts/${accountId}`;
  const ref = doc(db, 'portal_accounts', accountId);
  const managedUnits =
    Array.isArray(account.managedUnits) && account.managedUnits.length > 0
      ? clampStringList(account.managedUnits, 120)
      : account.role === 'kadep' || account.role === 'kadiv'
      ? clampStringList([account.unit], 120)
      : undefined;
  const safeParentUnit =
    typeof account.parent_unit === 'string' && account.parent_unit.trim()
      ? clampString(account.parent_unit, 80)
      : undefined;
  const safeParentUnits =
    Array.isArray(account.parentUnits) && account.parentUnits.length > 0
      ? clampStringList(account.parentUnits, 30)
      : safeParentUnit
      ? [safeParentUnit]
      : undefined;

  const safeAuthUid =
    typeof account.authUid === 'string' && account.authUid.trim()
      ? sanitizeFirestoreId(account.authUid, 'uid')
      : undefined;
  const safeAuthEmail =
    typeof account.authEmail === 'string' && account.authEmail.trim()
      ? clampString(account.authEmail, 160).toLowerCase()
      : undefined;

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const patch: Record<string, unknown> = {
        name: clampString(account.name, 120, 'Pengguna'),
        email: clampString(account.email, 160, '').toLowerCase(),
        role: account.role,
        positionLevel: account.positionLevel,
        title: clampString(account.title, 120, 'Staf MHKN'),
        unit: clampString(account.unit, 80, 'QR'),
        active: Boolean(account.active),
        updatedAt: serverTimestamp(),
      };
      if (safeParentUnit) {
        patch.parent_unit = safeParentUnit;
      } else {
        patch.parent_unit = deleteField();
      }
      if (safeParentUnits) {
        patch.parentUnits = safeParentUnits;
      } else {
        patch.parentUnits = deleteField();
      }
      if (managedUnits) {
        patch.managedUnits = managedUnits;
      } else {
        patch.managedUnits = deleteField();
      }
      if (safeAuthUid) {
        patch.authUid = safeAuthUid;
      }
      if (account.authProvider === 'email_auth' || account.authProvider === 'google') {
        patch.authProvider = account.authProvider;
      }
      if (safeAuthEmail) {
        patch.authEmail = safeAuthEmail;
      }
      await updateDoc(ref, patch);
    } else {
      const payload: Record<string, unknown> = {
        id: accountId,
        name: clampString(account.name, 120, 'Pengguna'),
        email: clampString(account.email, 160, '').toLowerCase(),
        role: account.role,
        positionLevel: account.positionLevel,
        title: clampString(account.title, 120, 'Staf MHKN'),
        unit: clampString(account.unit, 80, 'QR'),
        active: Boolean(account.active),
        createdByUid: uid,
        createdDate: clampString(account.createdAt, 32, new Date().toISOString().slice(0, 10)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeParentUnit) {
        payload.parent_unit = safeParentUnit;
      }
      if (safeParentUnits) {
        payload.parentUnits = safeParentUnits;
      }
      if (managedUnits) {
        payload.managedUnits = managedUnits;
      }
      if (safeAuthUid) {
        payload.authUid = safeAuthUid;
      }
      if (account.authProvider === 'email_auth' || account.authProvider === 'google') {
        payload.authProvider = account.authProvider;
      }
      if (safeAuthEmail) {
        payload.authEmail = safeAuthEmail;
      }
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }

  await syncStaffAndAdminBindings(
    { ...account, id: accountId, authUid: safeAuthUid },
    uid,
    options?.previousAuthUid
  );
}

export async function deleteFirestoreAccount(
  accountId: string,
  authUid?: string
): Promise<void> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) return;
  const safeId = sanitizeFirestoreId(accountId, 'usr');
  const docPath = `portal_accounts/${safeId}`;
  const ref = doc(db, 'portal_accounts', safeId);
  let resolvedAuthUid = authUid;
  try {
    if (!resolvedAuthUid) {
      const snap = await getDoc(ref);
      if (snap.exists() && typeof snap.data().authUid === 'string') {
        resolvedAuthUid = snap.data().authUid as string;
      }
    }
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }

  if (resolvedAuthUid) {
    const safeTargetUid = sanitizeFirestoreId(resolvedAuthUid, 'uid');
    await deleteDoc(doc(db, 'staff_directory', safeTargetUid)).catch(() => {});
    if (safeTargetUid !== adminUid) {
      await deleteDoc(doc(db, 'admins', safeTargetUid)).catch(() => {});
    }
  }
}

export async function listFirestoreUnits(isAdminUser: boolean): Promise<UnitMasterEntry[]> {
  if (!auth.currentUser) return [];
  const path = 'portal_units';
  try {
    const q = isAdminUser
      ? query(collection(db, path), limit(200))
      : query(collection(db, path), where('active', '==', true), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: clampString(data.name, 80, d.id),
        code: clampString(data.code, 24, 'UNIT'),
        division: typeof data.division === 'string' && data.division ? data.division : undefined,
        active: data.active !== false,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeFirestoreUnits(
  isAdminUser: boolean,
  onUpdate: (units: UnitMasterEntry[]) => void
): () => void {
  if (!auth.currentUser) return () => {};
  const path = 'portal_units';
  const q = isAdminUser
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('active', '==', true), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const units: UnitMasterEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: clampString(data.name, 80, d.id),
          code: clampString(data.code, 24, 'UNIT'),
          division:
            typeof data.division === 'string' && data.division ? data.division : undefined,
          active: data.active !== false,
        };
      });
      onUpdate(units);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Non-fatal real-time listener error; hydrated units remain active
      }
    }
  );
}

export async function saveFirestoreUnit(unit: UnitMasterEntry): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeFirestoreId(unit.id, 'unit');
  const docPath = `portal_units/${safeId}`;
  const ref = doc(db, 'portal_units', safeId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const patch: Record<string, unknown> = {
        name: clampString(unit.name, 80, safeId),
        code: clampString(unit.code, 24, 'UNIT'),
        active: Boolean(unit.active),
        updatedAt: serverTimestamp(),
      };
      if (unit.division) {
        patch.division = clampString(unit.division, 120);
      }
      await updateDoc(ref, patch);
    } else {
      const payload: Record<string, unknown> = {
        id: safeId,
        name: clampString(unit.name, 80, safeId),
        code: clampString(unit.code, 24, 'UNIT'),
        active: Boolean(unit.active),
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (unit.division) {
        payload.division = clampString(unit.division, 120);
      }
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function listFirestoreDocuments(
  scopeOrIsAdmin: FirestoreSubscriptionScope | boolean
): Promise<Partial<HospitalDocument>[]> {
  if (!auth.currentUser) return [];
  const path = 'portal_documents';
  const uid = auth.currentUser.uid;
  const scope: FirestoreSubscriptionScope =
    typeof scopeOrIsAdmin === 'boolean'
      ? {
          isAdmin: scopeOrIsAdmin,
          role: scopeOrIsAdmin ? 'admin_qr' : 'kanit',
          unit: '',
          managedUnits: [],
        }
      : scopeOrIsAdmin;

  const mapDoc = (d: { id: string; data: () => Record<string, unknown> }): Partial<HospitalDocument> => {
    const data = d.data();
    const cat = data.category as HospitalDocument['category'];
    const noNumCat = cat === 'Program Kerja' || cat === 'Laporan Evaluasi';
    return {
      id: d.id,
      docNumber: noNumCat ? '' : clampString(data.docNumber, 120, 'DRAFT'),
      sequenceNumber: typeof data.sequenceNumber === 'number' ? data.sequenceNumber : 0,
      title: clampString(data.title, 240, 'Dokumen'),
      category: cat,
      unit: clampString(data.unit, 80, 'QR') as HospitalUnit,
      version: clampString(data.version, 32, 'v1.0'),
      inputType: (data.inputType || 'upload') as HospitalDocument['inputType'],
      description: clampString(data.description, 2000, ''),
      tags: clampStringList(data.tags, 25),
      stage: data.stage as HospitalDocument['stage'],
      workflowSubStatus:
        typeof data.workflowSubStatus === 'string'
          ? (data.workflowSubStatus as HospitalDocument['workflowSubStatus'])
          : undefined,
      createdBy: clampString(data.createdBy, 120, 'Staf MHKN'),
      effectiveDate: clampString(data.effectiveDate, 32, ''),
      expiryDate: clampString(data.expiryDate, 32, ''),
      createdAt: clampString(data.createdAtDate, 32, ''),
      lastReviewedAt: clampString(data.lastReviewedAt, 32, ''),
      distributed: Boolean(data.distributed),
      socialized: Boolean(data.socialized),
      documentYear: typeof data.documentYear === 'number' ? data.documentYear : undefined,
      hasUploadedPdf: typeof data.hasUploadedPdf === 'boolean' ? data.hasUploadedPdf : undefined,
      socializationStatus:
        data.socializationStatus === 'belum_disosialisasikan' ||
        data.socializationStatus === 'menunggu_sosialisasi' ||
        data.socializationStatus === 'sosialisasi_selesai'
          ? (data.socializationStatus as SocializationStatus)
          : undefined,
      wordFileName: typeof data.wordFileName === 'string' ? data.wordFileName : undefined,
      pdfFileName: typeof data.pdfFileName === 'string' ? data.pdfFileName : undefined,
      numberingRequestId:
        typeof data.numberingRequestId === 'string' ? data.numberingRequestId : undefined,
    };
  };

  try {
    if (scope.isAdmin || scope.role === 'admin_qr' || scope.role === 'direktur') {
      const q = query(collection(db, path), limit(200));
      const snap = await getDocs(q);
      return snap.docs.map((d) => mapDoc({ id: d.id, data: () => d.data() as Record<string, unknown> }));
    }

    // Strict unit-scoped query for Kanit, Kadept, and Kadiv (chunked to respect Firestore `in` 30-item cap)
    const allowedUnits = Array.from(
      new Set([scope.unit, ...(scope.managedUnits || [])].map((u) => u.trim()).filter(Boolean))
    );

    const queries = [
      query(collection(db, path), where('ownerUid', '==', uid), limit(200)),
    ];

    if (allowedUnits.length === 1) {
      queries.push(
        query(
          collection(db, path),
          where('visibility', '==', 'hospital_staff'),
          where('unit', '==', allowedUnits[0]),
          limit(200)
        )
      );
    } else if (allowedUnits.length > 1) {
      for (let i = 0; i < allowedUnits.length; i += 30) {
        const batch = allowedUnits.slice(i, i + 30);
        queries.push(
          query(
            collection(db, path),
            where('visibility', '==', 'hospital_staff'),
            where('unit', 'in', batch),
            limit(200)
          )
        );
      }
    }

    const snapshots = await Promise.all(queries.map((q) => getDocs(q)));
    const merged = new Map<string, Partial<HospitalDocument>>();
    for (const snap of snapshots) {
      for (const d of snap.docs) {
        merged.set(
          d.id,
          mapDoc({ id: d.id, data: () => d.data() as Record<string, unknown> })
        );
      }
    }
    return Array.from(merged.values());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveFirestoreDocumentMetadata(
  docItem: HospitalDocument,
  isAdminUser: boolean
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeFirestoreId(docItem.id, 'doc');
  const docPath = `portal_documents/${safeId}`;
  const ref = doc(db, 'portal_documents', safeId);
  const noNumCat = docItem.category === 'Program Kerja' || docItem.category === 'Laporan Evaluasi';
  const normalizedDocNum = noNumCat ? '' : clampString(docItem.docNumber, 120, 'DRAFT');
  const contributorStages = new Set([
    'draft',
    'kadep_review',
    'kadiv_review',
    'qr_review',
    'ready_to_print',
    'pending_verification',
  ]);
  const validDocumentYear =
    typeof docItem.documentYear === 'number' &&
    Number.isFinite(docItem.documentYear) &&
    docItem.documentYear >= 2000 &&
    docItem.documentYear <= 2100
      ? Math.trunc(docItem.documentYear)
      : undefined;

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data() as Record<string, unknown>;
      const existingStage = typeof existingData.stage === 'string' ? existingData.stage : '';
      const existingOwnerUid =
        typeof existingData.ownerUid === 'string' ? existingData.ownerUid : '';

      if (!isAdminUser) {
        if (existingStage === 'archived') {
          return;
        }
        const canUseTier2 =
          contributorStages.has(existingStage) &&
          existingOwnerUid === uid &&
          contributorStages.has(docItem.stage);
        if (!canUseTier2) {
          const tier3Patch: Record<string, unknown> = {
            lastReviewedAt: clampString(docItem.lastReviewedAt, 32, ''),
            socialized: Boolean(docItem.socialized),
            updatedAt: serverTimestamp(),
          };
          if (docItem.socializationStatus) {
            tier3Patch.socializationStatus = docItem.socializationStatus;
          }
          await updateDoc(ref, tier3Patch);
          return;
        }
      }

      const patch: Record<string, unknown> = {
        title: clampString(docItem.title, 240, 'Dokumen'),
        description: clampString(docItem.description, 2000, ''),
        tags: clampStringList(docItem.tags, 25),
        version: clampString(docItem.version, 32, 'v1.0'),
        stage: docItem.stage,
        effectiveDate: clampString(docItem.effectiveDate, 32, ''),
        expiryDate: clampString(docItem.expiryDate, 32, ''),
        updatedAt: serverTimestamp(),
      };
      if (docItem.workflowSubStatus) {
        patch.workflowSubStatus = clampString(docItem.workflowSubStatus, 80);
      }
      if (docItem.wordFileName) {
        patch.wordFileName = clampString(docItem.wordFileName, 240);
      }
      if (docItem.pdfFileName) {
        patch.pdfFileName = clampString(docItem.pdfFileName, 240);
      }
      if (validDocumentYear !== undefined) {
        patch.documentYear = validDocumentYear;
      }
      if (typeof docItem.hasUploadedPdf === 'boolean') {
        patch.hasUploadedPdf = docItem.hasUploadedPdf;
      }
      if (docItem.socializationStatus) {
        patch.socializationStatus = docItem.socializationStatus;
      }
      if (isAdminUser) {
        patch.docNumber = normalizedDocNum;
        patch.sequenceNumber = noNumCat
          ? 0
          : Math.max(0, Math.min(999999, Number(docItem.sequenceNumber || 0)));
        patch.category = docItem.category;
        patch.unit = clampString(docItem.unit, 80, 'QR');
        patch.inputType = docItem.inputType || 'baru';
        patch.visibility = 'hospital_staff';
        patch.lastReviewedAt = clampString(docItem.lastReviewedAt, 32, '');
        patch.distributed = Boolean(docItem.distributed);
        patch.socialized = Boolean(docItem.socialized);
      }
      await updateDoc(ref, patch);
    } else {
      if (!isAdminUser && !contributorStages.has(docItem.stage)) {
        return;
      }
      const payload: Record<string, unknown> = {
        id: safeId,
        docNumber: normalizedDocNum,
        sequenceNumber: noNumCat
          ? 0
          : Math.max(0, Math.min(999999, Number(docItem.sequenceNumber || 0))),
        title: clampString(docItem.title, 240, 'Dokumen'),
        category: docItem.category,
        unit: clampString(docItem.unit, 80, 'QR'),
        version: clampString(docItem.version, 32, 'v1.0'),
        inputType: docItem.inputType || 'baru',
        description: clampString(docItem.description, 2000, ''),
        tags: clampStringList(docItem.tags, 25),
        stage: docItem.stage,
        visibility: 'hospital_staff',
        createdBy: clampString(docItem.createdBy, 120, 'Staf MHKN'),
        ownerUid: uid,
        effectiveDate: clampString(docItem.effectiveDate, 32, ''),
        expiryDate: clampString(docItem.expiryDate, 32, ''),
        createdAtDate: clampString(docItem.createdAt, 32, new Date().toISOString().slice(0, 10)),
        lastReviewedAt: clampString(docItem.lastReviewedAt, 32, ''),
        distributed: Boolean(docItem.distributed),
        socialized: Boolean(docItem.socialized),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (validDocumentYear !== undefined) {
        payload.documentYear = validDocumentYear;
      }
      if (typeof docItem.hasUploadedPdf === 'boolean') {
        payload.hasUploadedPdf = docItem.hasUploadedPdf;
      }
      if (docItem.socializationStatus) {
        payload.socializationStatus = docItem.socializationStatus;
      }
      if (docItem.workflowSubStatus) {
        payload.workflowSubStatus = clampString(docItem.workflowSubStatus, 80);
      }
      if (docItem.wordFileName) {
        payload.wordFileName = clampString(docItem.wordFileName, 240);
      }
      if (docItem.pdfFileName) {
        payload.pdfFileName = clampString(docItem.pdfFileName, 240);
      }
      if (docItem.numberingRequestId) {
        payload.numberingRequestId = clampString(docItem.numberingRequestId, 120);
      }
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function saveFirestoreNotification(
  evt: WorkflowEventNotification
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeFirestoreId(evt.id, 'notif');
  const docPath = `portal_notifications/${safeId}`;
  const ref = doc(db, 'portal_notifications', safeId);
  try {
    const payload: Record<string, unknown> = {
      id: safeId,
      eventType: evt.eventType,
      docId: clampString(evt.docId, 120, 'doc'),
      docNumber: clampString(evt.docNumber, 120, ''),
      docTitle: clampString(evt.docTitle, 240, 'Dokumen'),
      unit: clampString(evt.unit, 80, 'QR'),
      actorName: clampString(evt.actorName, 120, 'Staf MHKN'),
      badgeLabel: clampString(evt.badgeLabel, 80, 'Notifikasi'),
      title: clampString(evt.title, 240, 'Notifikasi Dokumen'),
      description: clampString(evt.description, 1000, ''),
      severity: evt.severity,
      targetAction: evt.targetAction,
      createdAtIso: clampString(evt.createdAt, 48, new Date().toISOString()),
      ownerUid: uid,
      createdAt: serverTimestamp(),
    };
    if (evt.docCategory) payload.docCategory = evt.docCategory;
    if (evt.noteSummary) payload.noteSummary = clampString(evt.noteSummary, 400);
    if (evt.actorId) payload.actorId = clampString(evt.actorId, 120);
    if (evt.recipientRoles && evt.recipientRoles.length > 0) {
      payload.recipientRoles = clampStringList(evt.recipientRoles, 10, 32);
    }
    if (evt.recipientUserIds && evt.recipientUserIds.length > 0) {
      payload.recipientUserIds = clampStringList(evt.recipientUserIds, 20, 120);
    }
    if (evt.numberingRequestId) {
      payload.numberingRequestId = clampString(evt.numberingRequestId, 120);
    }
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export interface FirestoreSubscriptionScope {
  isAdmin: boolean;
  role: UserRole;
  unit: string;
  managedUnits?: string[];
}

function buildScopedCollectionQuery(
  colName: string,
  scope: FirestoreSubscriptionScope,
  maxItems: number
) {
  if (scope.isAdmin || scope.role === 'admin_qr' || scope.role === 'direktur') {
    return query(collection(db, colName), limit(maxItems));
  }
  const allowedUnits = Array.from(
    new Set([scope.unit, ...(scope.managedUnits || [])].map((u) => u.trim()).filter(Boolean))
  ).slice(0, 30);
  if (allowedUnits.length === 1) {
    return query(collection(db, colName), where('unit', '==', allowedUnits[0]), limit(maxItems));
  }
  if (allowedUnits.length > 1) {
    return query(collection(db, colName), where('unit', 'in', allowedUnits), limit(maxItems));
  }
  return query(
    collection(db, colName),
    where('ownerUid', '==', auth.currentUser?.uid || ''),
    limit(maxItems)
  );
}

export function subscribeFirestoreNotifications(
  scope: FirestoreSubscriptionScope,
  onUpdate: (items: WorkflowEventNotification[]) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const q = buildScopedCollectionQuery('portal_notifications', scope, 100);
  return onSnapshot(
    q,
    (snap) => {
      const items: WorkflowEventNotification[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: clampString(data.id, 120, d.id),
          eventType: clampString(data.eventType, 64, 'entered_qr_review') as WorkflowEventType,
          docId: clampString(data.docId, 120, ''),
          docNumber: clampString(data.docNumber, 120, ''),
          docTitle: clampString(data.docTitle, 240, 'Dokumen'),
          docCategory:
            typeof data.docCategory === 'string'
              ? (data.docCategory as HospitalDocument['category'])
              : undefined,
          unit: clampString(data.unit, 80, 'QR') as HospitalUnit,
          actorName: clampString(data.actorName, 120, 'Staf MHKN'),
          actorId: typeof data.actorId === 'string' ? data.actorId : undefined,
          badgeLabel: clampString(data.badgeLabel, 80, 'Notifikasi'),
          title: clampString(data.title, 240, 'Notifikasi Dokumen'),
          description: clampString(data.description, 1000, ''),
          noteSummary: typeof data.noteSummary === 'string' ? data.noteSummary : undefined,
          severity:
            data.severity === 'critical' || data.severity === 'warning' || data.severity === 'info'
              ? data.severity
              : 'info',
          targetAction:
            data.targetAction === 'document_detail' ||
            data.targetAction === 'numbering_requests' ||
            data.targetAction === 'review_dokumen' ||
            data.targetAction === 'socialization'
              ? data.targetAction
              : 'approval_queue',
          createdAt: clampString(data.createdAtIso, 48, new Date().toISOString()),
          recipientRoles: Array.isArray(data.recipientRoles)
            ? (clampStringList(data.recipientRoles, 10, 32) as UserRole[])
            : undefined,
          recipientUserIds: Array.isArray(data.recipientUserIds)
            ? clampStringList(data.recipientUserIds, 20, 120)
            : undefined,
          numberingRequestId:
            typeof data.numberingRequestId === 'string' ? data.numberingRequestId : undefined,
        };
      });
      onUpdate(items);
    },
    (error) => {
      console.error('Firestore notifications listener error:', error.message);
    }
  );
}

export async function saveFirestoreNumberingRequest(
  req: NumberingRequest
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeFirestoreId(req.id, 'numreq');
  const docPath = `numbering_requests/${safeId}`;
  const ref = doc(db, 'numbering_requests', safeId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const patch: Record<string, unknown> = {
        status: req.status,
        updatedAt: serverTimestamp(),
      };
      if (req.issuedDocNumber !== undefined) {
        patch.issuedDocNumber = clampString(req.issuedDocNumber, 120);
      }
      if (req.rejectionReason !== undefined) {
        patch.rejectionReason = clampString(req.rejectionReason, 500);
      }
      if (req.processedByUserId !== undefined) {
        patch.processedByUserId = clampString(req.processedByUserId, 120);
      }
      if (req.processedByName !== undefined) {
        patch.processedByName = clampString(req.processedByName, 120);
      }
      if (req.processedAt !== undefined) {
        patch.processedAt = clampString(req.processedAt, 48);
      }
      if (req.usedDocumentId !== undefined) {
        patch.usedDocumentId = clampString(req.usedDocumentId, 120);
      }
      await updateDoc(ref, patch);
    } else {
      const payload: Record<string, unknown> = {
        id: safeId,
        category: req.category,
        title: clampString(req.title, 240, 'Dokumen'),
        unit: clampString(req.unit, 80, 'QR'),
        notes: clampString(req.notes, 1000, ''),
        status: req.status,
        requestedByUserId: clampString(req.requestedByUserId, 120, uid),
        requestedByName: clampString(req.requestedByName, 120, 'Pemohon'),
        requestedByRole: req.requestedByRole,
        requestedAt: clampString(req.requestedAt, 48, new Date().toISOString()),
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (req.issuedDocNumber) payload.issuedDocNumber = clampString(req.issuedDocNumber, 120);
      if (req.rejectionReason) payload.rejectionReason = clampString(req.rejectionReason, 500);
      if (req.processedByUserId) payload.processedByUserId = clampString(req.processedByUserId, 120);
      if (req.processedByName) payload.processedByName = clampString(req.processedByName, 120);
      if (req.processedAt) payload.processedAt = clampString(req.processedAt, 48);
      if (req.usedDocumentId) payload.usedDocumentId = clampString(req.usedDocumentId, 120);
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export function subscribeFirestoreNumberingRequests(
  scope: FirestoreSubscriptionScope,
  onUpdate: (items: NumberingRequest[]) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const q = buildScopedCollectionQuery('numbering_requests', scope, 200);
  return onSnapshot(
    q,
    (snap) => {
      const items: NumberingRequest[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: clampString(data.id, 120, d.id),
          category: clampString(data.category, 32, 'Pedoman') as NumberingRequestCategory,
          title: clampString(data.title, 240, 'Dokumen'),
          unit: clampString(data.unit, 80, 'QR') as HospitalUnit,
          notes: clampString(data.notes, 1000, ''),
          status:
            data.status === 'diterbitkan' || data.status === 'ditolak'
              ? (data.status as NumberingRequestStatus)
              : 'menunggu',
          requestedByUserId: clampString(data.requestedByUserId, 120, ''),
          requestedByName: clampString(data.requestedByName, 120, 'Pemohon'),
          requestedByRole: clampString(data.requestedByRole, 32, 'kanit') as UserRole,
          requestedAt: clampString(data.requestedAt, 48, new Date().toISOString()),
          issuedDocNumber:
            typeof data.issuedDocNumber === 'string' && data.issuedDocNumber
              ? data.issuedDocNumber
              : undefined,
          rejectionReason:
            typeof data.rejectionReason === 'string' && data.rejectionReason
              ? data.rejectionReason
              : undefined,
          processedByUserId:
            typeof data.processedByUserId === 'string' ? data.processedByUserId : undefined,
          processedByName:
            typeof data.processedByName === 'string' ? data.processedByName : undefined,
          processedAt: typeof data.processedAt === 'string' ? data.processedAt : undefined,
          usedDocumentId:
            typeof data.usedDocumentId === 'string' ? data.usedDocumentId : undefined,
        };
      });
      onUpdate(items);
    },
    (error) => {
      console.error('Firestore numbering_requests listener error:', error.message);
    }
  );
}

export async function saveFirestoreDocumentReview(
  review: DocumentReviewRecord,
  docMeta: { docNumber: string; docTitle: string; unit: HospitalUnit }
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeFirestoreId(review.id, 'rev');
  const docPath = `document_reviews/${safeId}`;
  const ref = doc(db, 'document_reviews', safeId);
  const safeFormFile = clampString(review.formFileName, 240, '');
  const safeRevisionFile = clampString(review.revisionFileName, 240, '');
  const safeApprovedPdf = clampString(review.approvedPdfFileName, 240, '');
  const safeChangeDesc = clampString(review.changeDescription, 1500, '');
  const safeQrApprovedBy = clampString(review.qrApprovedBy, 120, '');
  const safeQrApprovedAt = clampString(review.qrApprovedAt, 48, '');
  const safeQrFollowUpNote = clampString(review.qrFollowUpNote, 500, '');

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const patch: Record<string, unknown> = {
        notes: clampString(review.notes ?? '', 1500, ''),
        recommendation: clampString(review.recommendation ?? '', 1500, ''),
        updatedAt: serverTimestamp(),
      };
      if (review.workflowStatus) patch.workflowStatus = review.workflowStatus;
      if (review.qrDecision) patch.qrDecision = review.qrDecision;
      if (safeQrApprovedBy) patch.qrApprovedBy = safeQrApprovedBy;
      if (safeQrApprovedAt) patch.qrApprovedAt = safeQrApprovedAt;
      if (safeQrFollowUpNote) patch.qrFollowUpNote = safeQrFollowUpNote;
      if (review.statusAfterApproval) patch.statusAfterApproval = review.statusAfterApproval;
      if (safeApprovedPdf) patch.approvedPdfFileName = safeApprovedPdf;
      if (safeFormFile) patch.formFileName = safeFormFile;
      await updateDoc(ref, patch);
      return;
    }

    const payload: Record<string, unknown> = {
      id: safeId,
      docId: clampString(review.docId, 120, 'doc'),
      docNumber: clampString(docMeta.docNumber, 120, ''),
      docTitle: clampString(docMeta.docTitle, 240, 'Dokumen'),
      unit: clampString(docMeta.unit, 80, 'QR'),
      reviewYear: Math.max(2000, Math.min(2100, Number(review.reviewYear || new Date().getFullYear()))),
      reviewDate: clampString(review.reviewDate, 32, new Date().toISOString().slice(0, 10)),
      reviewerName: clampString(review.reviewerName, 120, 'Reviewer'),
      reviewerTitle: clampString(review.reviewerTitle, 120, 'Staf MHKN'),
      reviewerRole: review.reviewerRole || 'kanit',
      matchesCurrentCondition: Boolean(review.matchesCurrentCondition),
      matchesLatestRegulation: Boolean(review.matchesLatestRegulation),
      outcome: review.outcome,
      notes: clampString(review.notes ?? '', 1500, ''),
      recommendation: clampString(review.recommendation ?? '', 1500, ''),
      submittedAt: clampString(review.submittedAt, 48, new Date().toISOString()),
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (safeChangeDesc) payload.changeDescription = safeChangeDesc;
    if (safeFormFile) payload.formFileName = safeFormFile;
    if (safeRevisionFile) payload.revisionFileName = safeRevisionFile;
    if (safeApprovedPdf) payload.approvedPdfFileName = safeApprovedPdf;
    if (review.workflowStatus) payload.workflowStatus = review.workflowStatus;
    if (review.qrDecision) payload.qrDecision = review.qrDecision;
    if (safeQrApprovedBy) payload.qrApprovedBy = safeQrApprovedBy;
    if (safeQrApprovedAt) payload.qrApprovedAt = safeQrApprovedAt;
    if (safeQrFollowUpNote) payload.qrFollowUpNote = safeQrFollowUpNote;
    if (review.statusAfterApproval) payload.statusAfterApproval = review.statusAfterApproval;

    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function saveFirestoreNotificationSettings(
  settings: NotificationSettings
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = 'portal_settings/notifications';
  const ref = doc(db, 'portal_settings', 'notifications');
  try {
    await setDoc(ref, {
      id: 'notifications',
      nearExpiryDays: Math.max(7, Math.min(365, Number(settings.nearExpiryDays || 90))),
      updatedBy: clampString(settings.updatedBy, 120, 'Admin QR'),
      updatedAtIso: clampString(settings.updatedAt, 48, new Date().toISOString()),
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadFirestoreNotificationSettings(): Promise<NotificationSettings | null> {
  if (!auth.currentUser) return null;
  const docPath = 'portal_settings/notifications';
  try {
    const snap = await getDoc(doc(db, 'portal_settings', 'notifications'));
    if (!snap.exists()) return null;
    const data = snap.data();
    const days = Number(data.nearExpiryDays);
    return {
      nearExpiryDays: Number.isFinite(days) && days >= 7 && days <= 365 ? days : 90,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
      updatedAt: typeof data.updatedAtIso === 'string' ? data.updatedAtIso : undefined,
    };
  } catch {
    return null;
  }
}

export function subscribeFirestoreSpoNumberBanks(
  onUpdate: (banks: Record<string, SpoNumberBankConfig>) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const q = query(
    collection(db, 'spo_number_banks'),
    where('blockSize', 'in', [250, 500]),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const banks: Record<string, SpoNumberBankConfig> = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        const unitCode = clampString(data.unitCode, 32, d.id).toUpperCase();
        const isNursing = Boolean(data.isNursing);
        const blockSize = isNursing ? 500 : 250;
        const bankMax = Number(data.bankMax);
        if (!unitCode || !Number.isFinite(bankMax) || bankMax < blockSize) return;
        const expansions: SpoNumberBankExpansionEntry[] = Array.isArray(data.expansions)
          ? data.expansions.slice(-50).map((item: unknown, idx: number) => {
              const e = (item ?? {}) as Record<string, unknown>;
              return {
                id: clampString(e.id, 120, `exp-${unitCode}-${idx}`),
                unitCode: clampString(e.unitCode, 32, unitCode).toUpperCase(),
                oldRange: clampString(e.oldRange, 40, ''),
                newRange: clampString(e.newRange, 40, ''),
                oldMax: Number(e.oldMax) || blockSize,
                newMax: Number(e.newMax) || bankMax,
                addedCount: Number(e.addedCount) || blockSize,
                reason: clampString(e.reason, 500, ''),
                actorName: clampString(e.actorName, 120, 'Admin QR'),
                actorRole: clampString(e.actorRole, 120, 'Admin QR'),
                timestamp: clampString(e.timestamp, 48, new Date().toISOString()),
              };
            })
          : [];
        banks[unitCode] = {
          unitCode,
          isNursing,
          blockSize,
          bankMax,
          lastReason: clampString(data.lastReason, 500, ''),
          updatedBy: clampString(data.updatedBy, 120, 'Admin QR'),
          updatedAt: clampString(data.updatedAtIso, 48, new Date().toISOString()),
          expansions,
        };
      });
      onUpdate(banks);
    },
    (error) => {
      console.error('Firestore spo_number_banks listener error:', error.message);
    }
  );
}

export async function saveFirestoreSpoNumberBank(
  bank: SpoNumberBankConfig
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const normalizedCode = bank.unitCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const safeId = sanitizeFirestoreId(normalizedCode, 'BANK');
  const docPath = `spo_number_banks/${safeId}`;
  const ref = doc(db, 'spo_number_banks', safeId);
  const blockSize = bank.isNursing ? 500 : 250;
  const cleanExpansions = bank.expansions.slice(-50).map((item) => ({
    id: clampString(item.id, 120, `exp-${Date.now()}`),
    unitCode: normalizedCode,
    oldRange: clampString(item.oldRange, 40, ''),
    newRange: clampString(item.newRange, 40, ''),
    oldMax: Number(item.oldMax) || blockSize,
    newMax: Number(item.newMax) || bank.bankMax,
    addedCount: Number(item.addedCount) || blockSize,
    reason: clampString(item.reason, 500, ''),
    actorName: clampString(item.actorName, 120, 'Admin QR'),
    actorRole: clampString(item.actorRole, 120, 'Admin QR'),
    timestamp: clampString(item.timestamp, 48, new Date().toISOString()),
  }));

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        bankMax: bank.bankMax,
        lastReason: clampString(bank.lastReason, 500, 'Penambahan bank nomor SPO'),
        updatedBy: clampString(bank.updatedBy, 120, 'Admin QR'),
        updatedAtIso: clampString(bank.updatedAt, 48, new Date().toISOString()),
        expansions: cleanExpansions,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: safeId,
        unitCode: normalizedCode,
        isNursing: Boolean(bank.isNursing),
        blockSize,
        bankMax: bank.bankMax,
        lastReason: clampString(bank.lastReason, 500, 'Penambahan bank nomor SPO'),
        updatedBy: clampString(bank.updatedBy, 120, 'Admin QR'),
        updatedAtIso: clampString(bank.updatedAt, 48, new Date().toISOString()),
        expansions: cleanExpansions,
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}



