import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../context/AppStore';
import {
  type HospitalUnit,
  type UnitMasterEntry,
  type UserAccount,
  type UserPositionLevel,
  type UserRole,
} from '../types/qr';
import { PageHeroBanner } from './PageHeroBanner';
import { HorizontalScrollContainer } from './HorizontalScrollContainer';
import {
  getDivisionUnits,
  groupMasterUnitsByDivision,
} from '../data/masterData';
import {
  KADIV_MIN_PARENT_UNIT_ERROR,
  buildAccountUnitHierarchyPayload,
  buildAutoJobTitle,
  buildUnitHierarchy,
  formatParentUnitsShortSummary,
  getAccountParentUnits,
  getActiveSubUnitsForParents,
  hasIncompleteAccountUnitScope,
  resolveParentUnitForUnit,
  resolveParentUnitsForSelection,
  toggleParentUnitForRole,
  toggleSubUnitSelection,
} from '../utils/unitHierarchy';
import { HierarchicalUnitSelector } from './HierarchicalUnitSelector';
import { KadivParentUnitMultiSelect } from './KadivParentUnitMultiSelect';
import { TRIAL_ARRO_ACCOUNTS } from '../data/seedData';

const MHKN_DIVISIONS = ['Medical', 'Ancillary', 'Komite', 'Nursing', 'Management'] as const;

const ROLE_LABELS: Record<UserRole, string> = {
  admin_qr: 'Admin QR',
  kanit: 'Kanit (Kepala Unit)',
  kadep: 'Kadep (Kepala Departemen)',
  kadiv: 'Kadiv (Kepala Divisi)',
  direktur: 'Direktur',
};

const POSITION_LABELS: Record<UserPositionLevel, string> = {
  admin_qr: 'Admin QR',
  kanit: 'Kepala Unit (KANIT)',
  kadept: 'Kepala Departemen (KADEP)',
  kadiv: 'Kepala Divisi (KADIV)',
  direktur: 'Direktur Rumah Sakit',
  staff: 'Staf Pelaksana (View Only)',
};

export const AccountsView: React.FC = () => {
  const {
    users,
    currentUser,
    allUnits,
    masterUnits,
    accountStorageStatus,
    isFirebaseAuthenticated,
    loginWithGoogle,
    refreshAccountsFromServer,
    createUserAccount,
    updateUserAccount,
    resetUserPassword,
    sendUserPasswordResetEmail,
    deleteUserAccount,
    toggleUserActive,
    provisionTrialAccountsToFirebase,
    addMasterUnit,
    updateMasterUnit,
    toggleMasterUnitActive,
  } = useAppStore();

  const [activeSubTab, setActiveSubTab] = useState<'accounts' | 'units'>('accounts');
  const [refreshingAccounts, setRefreshingAccounts] = useState(false);
  const [activatingFirebase, setActivatingFirebase] = useState(false);
  const [provisioningTrials, setProvisioningTrials] = useState(false);
  const [trialProgressLabel, setTrialProgressLabel] = useState('');
  const [trialResultMsg, setTrialResultMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleActivateFirebaseSession = async () => {
    setActivatingFirebase(true);
    setErrorMsg('');
    setEditError('');
    try {
      const res = await loginWithGoogle({ keepCurrentModule: true });
      if (!res.ok) {
        const err = res.error || 'Gagal mengaktifkan sesi Firebase Admin QR.';
        setErrorMsg(err);
        setEditError(err);
      }
    } finally {
      setActivatingFirebase(false);
    }
  };

  const trialAccountsFirebaseCount = useMemo(() => {
    const emailMap = new Map(users.map((u) => [u.email.toLowerCase(), u]));
    return TRIAL_ARRO_ACCOUNTS.filter((trial) => {
      const match = emailMap.get(trial.email.toLowerCase());
      return Boolean(match && match.active && match.authUid);
    }).length;
  }, [users]);

  const handleProvisionTrialAccounts = async () => {
    if (provisioningTrials) return;
    setProvisioningTrials(true);
    setTrialResultMsg(null);
    setTrialProgressLabel('Memeriksa sesi Firebase Admin QR...');
    try {
      if (!isFirebaseAuthenticated) {
        const authRes = await loginWithGoogle({ keepCurrentModule: true });
        if (!authRes.ok) {
          setTrialResultMsg({
            type: 'error',
            text: authRes.error || 'Gagal menghubungkan sesi Firebase Admin QR.',
          });
          return;
        }
      }
      const res = await provisionTrialAccountsToFirebase((done, total, currentEmail) => {
        setTrialProgressLabel(`Mendaftarkan ${done}/${total}: ${currentEmail}`);
      });
      if (!res.ok && res.error) {
        setTrialResultMsg({ type: 'error', text: res.error });
      } else if (res.failed.length > 0) {
        const summary = res.failed
          .slice(0, 3)
          .map((item) => `${item.email}: ${item.reason}`)
          .join(' | ');
        setTrialResultMsg({
          type: 'error',
          text:
            res.error ||
            `${res.failed.length} akun gagal disinkronkan (${summary}).`,
        });
      } else {
        setTrialResultMsg({
          type: 'success',
          text: `Seluruh 12 akun Trial Arro berhasil aktif & tercatat di Firebase Authentication dan Firestore (${res.activated} baru didaftarkan, ${res.alreadySynced} sudah aktif). Akun lain yang sudah ada tetap dipertahankan.`,
        });
      }
    } finally {
      setProvisioningTrials(false);
      setTrialProgressLabel('');
    }
  };

  useEffect(() => {
    if (currentUser?.role === 'admin_qr') {
      void refreshAccountsFromServer();
    }
  }, [currentUser?.role, refreshAccountsFromServer]);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'ALL'>('ALL');

  // Create account form state
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [title, setTitle] = useState('Kanit IGD');
  const [isCreateTitleManual, setIsCreateTitleManual] = useState(false);
  const [role, setRole] = useState<UserRole>('kanit');
  const [positionLevel, setPositionLevel] = useState<UserPositionLevel>('kanit');
  const [unit, setUnit] = useState<HospitalUnit>('IGD');
  const [parentUnit, setParentUnit] = useState<string | undefined>('Nursing');
  const [kadivParentUnits, setKadivParentUnits] = useState<string[]>([]);
  const [kadivParentError, setKadivParentError] = useState('');
  const [managedUnits, setManagedUnits] = useState<HospitalUnit[]>(['IGD']);
  const [errorMsg, setErrorMsg] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Edit account state
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('kanit');
  const [editPosition, setEditPosition] = useState<UserPositionLevel>('kanit');
  const [editTitle, setEditTitle] = useState('');
  const [editUnit, setEditUnit] = useState<HospitalUnit>('IGD');
  const [editParentUnit, setEditParentUnit] = useState<string | undefined>('Nursing');
  const [editKadivParentUnits, setEditKadivParentUnits] = useState<string[]>([]);
  const [editKadivParentError, setEditKadivParentError] = useState('');
  const [editManagedUnits, setEditManagedUnits] = useState<HospitalUnit[]>([]);
  const [editActive, setEditActive] = useState<boolean>(true);
  const [editNewAuthPassword, setEditNewAuthPassword] = useState('');
  const [showEditNewAuthPassword, setShowEditNewAuthPassword] = useState(false);
  const [editUseGoogleForNewEmail, setEditUseGoogleForNewEmail] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // Reset password state
  const [resetTarget, setResetTarget] = useState<UserAccount | null>(null);
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showConfirmResetPassword, setShowConfirmResetPassword] = useState(false);
  const [isSendingResetEmail, setIsSendingResetEmail] = useState(false);
  const [isUpdatingOwnPassword, setIsUpdatingOwnPassword] = useState(false);
  const [resetError, setResetError] = useState('');

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);

  // Master Data Unit state
  const [unitSearch, setUnitSearch] = useState('');
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitCode, setNewUnitCode] = useState('');
  const [newUnitDivision, setNewUnitDivision] = useState('');
  const [unitFormError, setUnitFormError] = useState('');
  const [editingMasterUnit, setEditingMasterUnit] = useState<UnitMasterEntry | null>(null);
  const [editUnitName, setEditUnitName] = useState('');
  const [editUnitCode, setEditUnitCode] = useState('');
  const [editUnitDivision, setEditUnitDivision] = useState('');
  const [editUnitError, setEditUnitError] = useState('');

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.title.toLowerCase().includes(q) ||
        u.unit.toLowerCase().includes(q) ||
        (ROLE_LABELS[u.role] ?? u.role).toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter]);

  const groupedMasterUnits = useMemo(
    () => groupMasterUnitsByDivision(masterUnits),
    [masterUnits]
  );

  const unitHierarchyGroups = useMemo(
    () => buildUnitHierarchy(masterUnits, { includeUnassignedGroup: true }),
    [masterUnits]
  );

  const createParentResolution = useMemo(
    () => resolveParentUnitsForSelection(managedUnits, unit, masterUnits),
    [managedUnits, unit, masterUnits]
  );

  const createMissingFields = useMemo(() => {
    const missing: string[] = [];
    if (!name.trim()) missing.push('Nama Lengkap & Gelar');
    if (!email.trim() || !email.includes('@')) missing.push('Email Karyawan');
    if (password.trim().length < 6) missing.push('Kata Sandi Awal (min. 6 karakter)');
    if (!title.trim()) missing.push('Nama Jabatan Lengkap');
    if (role === 'kadiv') {
      if (kadivParentUnits.length === 0) {
        missing.push('Minimal 1 unit induk');
      }
    } else if (role === 'kanit' || role === 'kadep') {
      if (managedUnits.length === 0) {
        missing.push('Minimal 1 unit di kolom kiri');
      } else if (!unit.trim()) {
        missing.push('Unit Utama');
      }
    }
    return missing;
  }, [name, email, password, title, role, managedUnits, unit, kadivParentUnits]);

  const editMissingFields = useMemo(() => {
    const missing: string[] = [];
    if (!editName.trim()) missing.push('Nama Lengkap');
    if (!editEmail.trim() || !editEmail.includes('@')) missing.push('Email Karyawan');
    if (!editTitle.trim()) missing.push('Nama Jabatan Lengkap');
    if (editRole === 'kadiv') {
      if (editKadivParentUnits.length === 0) {
        missing.push('Minimal 1 unit induk');
      }
    } else if (editRole === 'kanit' || editRole === 'kadep') {
      if (editManagedUnits.length === 0) {
        missing.push('Minimal 1 unit di kolom kiri');
      } else if (!editUnit.trim()) {
        missing.push('Unit Utama');
      }
    }
    return missing;
  }, [editName, editEmail, editTitle, editRole, editManagedUnits, editUnit, editKadivParentUnits]);

  const ancillaryUnitNames = useMemo(
    () => getDivisionUnits('Ancillary', masterUnits).map((u) => u.name),
    [masterUnits]
  );

  const filteredMasterUnits = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    if (!q) return masterUnits;
    return masterUnits.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.code.toLowerCase().includes(q) ||
        (u.division ?? '').toLowerCase().includes(q)
    );
  }, [masterUnits, unitSearch]);

  if (currentUser?.role !== 'admin_qr') {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-bold text-red-900">Akses Khusus Admin QR</h2>
          <p className="mt-1 text-xs text-red-700">
            Menu Daftar Akun &amp; Master Unit hanya dapat diakses oleh Admin Departemen Quality &amp; Risk.
          </p>
        </div>
      </div>
    );
  }

  const syncAutoCreateTitle = (params: {
    nextRole: UserRole;
    nextPosition: UserPositionLevel;
    nextUnit: HospitalUnit;
    nextParent?: string;
    force?: boolean;
  }) => {
    if (!isCreateTitleManual || params.force) {
      setTitle(
        buildAutoJobTitle({
          role: params.nextRole,
          positionLevel: params.nextPosition,
          primaryUnit: params.nextUnit,
          parentUnit: params.nextParent,
        })
      );
    }
  };

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    let nextPos: UserPositionLevel = 'kanit';
    if (nextRole === 'admin_qr') {
      nextPos = 'admin_qr';
    } else if (nextRole === 'kadep') {
      nextPos = 'kadept';
    } else if (nextRole === 'kadiv') {
      nextPos = 'kadiv';
    } else if (nextRole === 'direktur') {
      nextPos = 'direktur';
    } else {
      nextPos = 'kanit';
    }
    setPositionLevel(nextPos);

    if (nextRole === 'admin_qr' || nextRole === 'direktur') {
      syncAutoCreateTitle({
        nextRole,
        nextPosition: nextPos,
        nextUnit: 'QR',
        nextParent: undefined,
      });
      return;
    }

    const nextUnits = managedUnits.length > 0 ? managedUnits : unit ? [unit] : [];
    const nextPrimary =
      nextUnits.find((u) => u.toLowerCase() === unit.toLowerCase()) ?? nextUnits[0] ?? '';
    setManagedUnits(nextUnits);
    setUnit(nextPrimary);
    const resolvedRes = resolveParentUnitsForSelection(
      nextUnits,
      nextPrimary || undefined,
      masterUnits
    );
    const resolvedParent = resolvedRes.parent_unit;
    setParentUnit(resolvedParent);
    if (nextRole === 'kadiv') {
      const nextParents =
        kadivParentUnits.length > 0 ? kadivParentUnits : resolvedRes.parentUnits;
      setKadivParentUnits(nextParents);
      setKadivParentError('');
      if (nextParents.length > 0) {
        const expanded = getActiveSubUnitsForParents(nextParents, masterUnits);
        setManagedUnits(expanded);
        if (!expanded.some((u) => u.toLowerCase() === nextPrimary.toLowerCase())) {
          setUnit(expanded[0] ?? nextPrimary);
        }
      }
    } else {
      setKadivParentError('');
    }
    syncAutoCreateTitle({
      nextRole,
      nextPosition: nextPos,
      nextUnit: nextPrimary,
      nextParent: resolvedParent,
    });
  };

  const handleCreateKadivParentUnitsChange = (nextParents: string[]) => {
    setKadivParentUnits(nextParents);
    if (nextParents.length > 0 && kadivParentError) setKadivParentError('');
    const expanded = getActiveSubUnitsForParents(nextParents, masterUnits);
    setManagedUnits(expanded);
    const nextPrimary = expanded.some((u) => u.toLowerCase() === unit.toLowerCase())
      ? unit
      : expanded[0] ?? '';
    setUnit(nextPrimary);
    const nextPrimaryParent =
      resolveParentUnitForUnit(nextPrimary, masterUnits) ?? nextParents[0];
    setParentUnit(nextPrimaryParent);
    syncAutoCreateTitle({
      nextRole: role,
      nextPosition: positionLevel,
      nextUnit: nextPrimary,
      nextParent: nextParents.length > 1 ? nextParents.join(', ') : nextPrimaryParent,
    });
  };

  const handleCreatePositionChange = (nextPos: UserPositionLevel) => {
    setPositionLevel(nextPos);
    syncAutoCreateTitle({
      nextRole: role,
      nextPosition: nextPos,
      nextUnit: unit,
      nextParent: parentUnit ?? createParentResolution.parent_unit,
    });
  };

  const handleSetCreatePrimaryUnit = (nextUnit: HospitalUnit) => {
    if (!nextUnit) return;
    setUnit(nextUnit);
    const nextParent = resolveParentUnitForUnit(nextUnit, masterUnits);
    setParentUnit(nextParent);
    syncAutoCreateTitle({
      nextRole: role,
      nextPosition: positionLevel,
      nextUnit,
      nextParent,
    });
  };

  const handleToggleCreateParentUnit = (
    parentName: string,
    subUnitNames: HospitalUnit[]
  ) => {
    const { nextSelected, isNowSelected, didCascade } = toggleParentUnitForRole(
      role,
      managedUnits,
      parentName,
      subUnitNames
    );
    if (!didCascade) {
      // Kanit: never auto-select all sub-units when parent is toggled
      return;
    }
    if (role === 'kadiv') {
      const resolvedParents = resolveParentUnitsForSelection(
        nextSelected,
        undefined,
        masterUnits
      ).parentUnits;
      setKadivParentUnits(resolvedParents);
      if (resolvedParents.length > 0 && kadivParentError) setKadivParentError('');
    }
    setManagedUnits(nextSelected);
    if (isNowSelected) {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === unit.toLowerCase())
        ? unit
        : subUnitNames[0] ?? nextSelected[0] ?? '';
      setUnit(nextPrimary);
      const nextParent = resolveParentUnitForUnit(nextPrimary, masterUnits) ?? parentName;
      setParentUnit(nextParent);
      syncAutoCreateTitle({
        nextRole: role,
        nextPosition: positionLevel,
        nextUnit: nextPrimary,
        nextParent,
      });
    } else {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === unit.toLowerCase())
        ? unit
        : nextSelected[0] ?? '';
      setUnit(nextPrimary);
      const resolved = resolveParentUnitsForSelection(
        nextSelected,
        nextPrimary || undefined,
        masterUnits
      );
      setParentUnit(resolved.parent_unit);
      syncAutoCreateTitle({
        nextRole: role,
        nextPosition: positionLevel,
        nextUnit: nextPrimary,
        nextParent: resolved.parent_unit,
      });
    }
  };

  const handleToggleCreateSubUnit = (
    parentName: string,
    subUnitName: HospitalUnit
  ) => {
    const wasSelected = managedUnits.some(
      (u) => u.toLowerCase() === subUnitName.toLowerCase()
    );
    const nextSelected = toggleSubUnitSelection(managedUnits, subUnitName);
    setManagedUnits(nextSelected);

    const resolvedAll = resolveParentUnitsForSelection(
      nextSelected,
      undefined,
      masterUnits
    );
    if (role === 'kadiv') {
      setKadivParentUnits(resolvedAll.parentUnits);
      if (resolvedAll.parentUnits.length > 0 && kadivParentError) {
        setKadivParentError('');
      }
    }

    if (!wasSelected) {
      const nextPrimary =
        !unit.trim() ||
        !managedUnits.some((u) => u.toLowerCase() === unit.toLowerCase()) ||
        (role === 'kanit' && nextSelected.length === 1)
          ? subUnitName
          : unit;
      setUnit(nextPrimary);
      const resolvedParent =
        resolveParentUnitsForSelection(nextSelected, nextPrimary, masterUnits).parent_unit ??
        resolveParentUnitForUnit(nextPrimary, masterUnits) ??
        (parentName === 'Belum ada unit induk' ? undefined : parentName);
      setParentUnit(resolvedParent);
      syncAutoCreateTitle({
        nextRole: role,
        nextPosition: positionLevel,
        nextUnit: nextPrimary,
        nextParent: resolvedParent,
      });
    } else {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === unit.toLowerCase())
        ? unit
        : nextSelected[0] ?? '';
      setUnit(nextPrimary);
      const resolved = resolveParentUnitsForSelection(
        nextSelected,
        nextPrimary || undefined,
        masterUnits
      );
      setParentUnit(resolved.parent_unit);
      syncAutoCreateTitle({
        nextRole: role,
        nextPosition: positionLevel,
        nextUnit: nextPrimary,
        nextParent: resolved.parent_unit,
      });
    }
  };

  const handleSelectAllCreateUnits = (allAvailable: HospitalUnit[]) => {
    const nextSelected = Array.from(new Set(allAvailable));
    setManagedUnits(nextSelected);
    const nextPrimary = nextSelected.some((u) => u.toLowerCase() === unit.toLowerCase())
      ? unit
      : nextSelected[0] ?? '';
    setUnit(nextPrimary);
    const resolved = resolveParentUnitsForSelection(
      nextSelected,
      nextPrimary || undefined,
      masterUnits
    );
    if (role === 'kadiv') {
      const allParents = unitHierarchyGroups
        .filter((g) => !g.isUnassignedGroup)
        .map((g) => g.parentUnit);
      setKadivParentUnits(allParents.length > 0 ? allParents : resolved.parentUnits);
      setKadivParentError('');
    }
    setParentUnit(resolved.parent_unit);
    syncAutoCreateTitle({
      nextRole: role,
      nextPosition: positionLevel,
      nextUnit: nextPrimary,
      nextParent: resolved.parent_unit,
    });
  };

  const handleClearAllCreateUnits = () => {
    setManagedUnits([]);
    setUnit('');
    setParentUnit(undefined);
    if (role === 'kadiv') {
      setKadivParentUnits([]);
    }
    syncAutoCreateTitle({
      nextRole: role,
      nextPosition: positionLevel,
      nextUnit: '',
      nextParent: undefined,
    });
  };

  const handleQuickAddCreateUnit = (input: {
    name: string;
    parentUnit: string;
    isNewParent: boolean;
  }) => {
    const res = addMasterUnit({
      name: input.name,
      division: input.parentUnit,
      isNewParent: input.isNewParent,
    });
    if (!res.ok || !res.unit) {
      return { ok: false, error: res.error ?? 'Gagal menambahkan unit baru.' };
    }
    const createdUnit = res.unit;
    const resolvedParent = createdUnit.division ?? input.parentUnit;
    // Automatically check the newly added unit for the account currently being created
    // (except for Admin QR & Direktur whose scope is all units), keeping all filled fields intact.
    if (role !== 'admin_qr' && role !== 'direktur') {
      const nextSelected = managedUnits.some(
        (u) => u.trim().toLowerCase() === createdUnit.name.trim().toLowerCase()
      )
        ? managedUnits
        : [...managedUnits, createdUnit.name];
      setManagedUnits(nextSelected);
      if (role === 'kadiv') {
        const syncedParents = resolveParentUnitsForSelection(
          nextSelected,
          undefined,
          masterUnits
        ).parentUnits;
        setKadivParentUnits(syncedParents);
        if (syncedParents.length > 0 && kadivParentError) setKadivParentError('');
      }
      const nextPrimary = unit.trim() && nextSelected.some((u) => u.toLowerCase() === unit.toLowerCase())
        ? unit
        : createdUnit.name;
      setUnit(nextPrimary);
      const nextParent = parentUnit || resolvedParent;
      setParentUnit(nextParent);
      syncAutoCreateTitle({
        nextRole: role,
        nextPosition: positionLevel,
        nextUnit: nextPrimary,
        nextParent,
      });
    }
    return { ok: true, unitName: createdUnit.name, parentUnit: resolvedParent };
  };

  const handleSetEditPrimaryUnit = (nextUnit: HospitalUnit) => {
    if (!nextUnit) return;
    setEditUnit(nextUnit);
    const nextParent = resolveParentUnitForUnit(nextUnit, masterUnits);
    setEditParentUnit(nextParent);
  };

  const handleToggleEditParentUnit = (
    parentName: string,
    subUnitNames: HospitalUnit[]
  ) => {
    const { nextSelected, isNowSelected, didCascade } = toggleParentUnitForRole(
      editRole,
      editManagedUnits,
      parentName,
      subUnitNames
    );
    if (!didCascade) {
      return;
    }
    if (editRole === 'kadiv') {
      const resolvedParents = resolveParentUnitsForSelection(
        nextSelected,
        undefined,
        masterUnits
      ).parentUnits;
      setEditKadivParentUnits(resolvedParents);
      if (resolvedParents.length > 0 && editKadivParentError) setEditKadivParentError('');
    }
    setEditManagedUnits(nextSelected);
    if (isNowSelected) {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === editUnit.toLowerCase())
        ? editUnit
        : subUnitNames[0] ?? nextSelected[0] ?? '';
      setEditUnit(nextPrimary);
      setEditParentUnit(resolveParentUnitForUnit(nextPrimary, masterUnits) ?? parentName);
    } else {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === editUnit.toLowerCase())
        ? editUnit
        : nextSelected[0] ?? '';
      setEditUnit(nextPrimary);
      const resolved = resolveParentUnitsForSelection(
        nextSelected,
        nextPrimary || undefined,
        masterUnits
      );
      setEditParentUnit(resolved.parent_unit);
    }
  };

  const handleEditKadivParentUnitsChange = (nextParents: string[]) => {
    setEditKadivParentUnits(nextParents);
    if (nextParents.length > 0 && editKadivParentError) setEditKadivParentError('');
    const expanded = getActiveSubUnitsForParents(nextParents, masterUnits);
    setEditManagedUnits(expanded);
    const nextPrimary = expanded.some((u) => u.toLowerCase() === editUnit.toLowerCase())
      ? editUnit
      : expanded[0] ?? '';
    setEditUnit(nextPrimary);
    setEditParentUnit(resolveParentUnitForUnit(nextPrimary, masterUnits) ?? nextParents[0]);
  };

  const handleToggleEditSubUnit = (
    parentName: string,
    subUnitName: HospitalUnit
  ) => {
    const wasSelected = editManagedUnits.some(
      (u) => u.toLowerCase() === subUnitName.toLowerCase()
    );
    const nextSelected = toggleSubUnitSelection(editManagedUnits, subUnitName);
    setEditManagedUnits(nextSelected);

    if (editRole === 'kadiv') {
      const resolvedParents = resolveParentUnitsForSelection(
        nextSelected,
        undefined,
        masterUnits
      ).parentUnits;
      setEditKadivParentUnits(resolvedParents);
      if (resolvedParents.length > 0 && editKadivParentError) {
        setEditKadivParentError('');
      }
    }

    if (!wasSelected) {
      const nextPrimary =
        !editUnit.trim() ||
        !editManagedUnits.some((u) => u.toLowerCase() === editUnit.toLowerCase()) ||
        (editRole === 'kanit' && nextSelected.length === 1)
          ? subUnitName
          : editUnit;
      setEditUnit(nextPrimary);
      setEditParentUnit(
        resolveParentUnitsForSelection(nextSelected, nextPrimary, masterUnits).parent_unit ??
          resolveParentUnitForUnit(nextPrimary, masterUnits) ??
          (parentName === 'Belum ada unit induk' ? undefined : parentName)
      );
    } else {
      const nextPrimary = nextSelected.some((u) => u.toLowerCase() === editUnit.toLowerCase())
        ? editUnit
        : nextSelected[0] ?? '';
      setEditUnit(nextPrimary);
      const resolved = resolveParentUnitsForSelection(
        nextSelected,
        nextPrimary || undefined,
        masterUnits
      );
      setEditParentUnit(resolved.parent_unit);
    }
  };

  const handleSelectAllEditUnits = (allAvailable: HospitalUnit[]) => {
    const nextSelected = Array.from(new Set(allAvailable));
    setEditManagedUnits(nextSelected);
    const nextPrimary = nextSelected.some((u) => u.toLowerCase() === editUnit.toLowerCase())
      ? editUnit
      : nextSelected[0] ?? '';
    setEditUnit(nextPrimary);
    const resolved = resolveParentUnitsForSelection(
      nextSelected,
      nextPrimary || undefined,
      masterUnits
    );
    if (editRole === 'kadiv') {
      const allParents = unitHierarchyGroups
        .filter((g) => !g.isUnassignedGroup)
        .map((g) => g.parentUnit);
      setEditKadivParentUnits(allParents.length > 0 ? allParents : resolved.parentUnits);
      setEditKadivParentError('');
    }
    setEditParentUnit(resolved.parent_unit);
  };

  const handleClearAllEditUnits = () => {
    setEditManagedUnits([]);
    setEditUnit('');
    setEditParentUnit(undefined);
    if (editRole === 'kadiv') {
      setEditKadivParentUnits([]);
    }
  };

  const handleQuickAddEditUnit = (input: {
    name: string;
    parentUnit: string;
    isNewParent: boolean;
  }) => {
    const res = addMasterUnit({
      name: input.name,
      division: input.parentUnit,
      isNewParent: input.isNewParent,
    });
    if (!res.ok || !res.unit) {
      return { ok: false, error: res.error ?? 'Gagal menambahkan unit baru.' };
    }
    const createdUnit = res.unit;
    const resolvedParent = createdUnit.division ?? input.parentUnit;
    // Automatically check the newly added unit for the account currently being edited
    // (except Admin QR & Direktur), keeping all already-filled form fields intact.
    if (editRole !== 'admin_qr' && editRole !== 'direktur') {
      const nextSelected = editManagedUnits.some(
        (u) => u.trim().toLowerCase() === createdUnit.name.trim().toLowerCase()
      )
        ? editManagedUnits
        : [...editManagedUnits, createdUnit.name];
      setEditManagedUnits(nextSelected);
      if (editRole === 'kadiv') {
        const syncedParents = resolveParentUnitsForSelection(
          nextSelected,
          undefined,
          masterUnits
        ).parentUnits;
        setEditKadivParentUnits(syncedParents);
        if (syncedParents.length > 0 && editKadivParentError) setEditKadivParentError('');
      }
      const nextPrimary =
        editUnit.trim() && nextSelected.some((u) => u.toLowerCase() === editUnit.toLowerCase())
          ? editUnit
          : createdUnit.name;
      setEditUnit(nextPrimary);
      setEditParentUnit(editParentUnit || resolvedParent);
    }
    return { ok: true, unitName: createdUnit.name, parentUnit: resolvedParent };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setErrorMsg('');
    if (!name.trim() || !email.trim() || !password.trim() || !title.trim()) {
      setErrorMsg('Semua kolom wajib diisi untuk membuat akun karyawan.');
      return;
    }
    if (password.trim().length < 6) {
      setErrorMsg('Kata sandi minimal 6 karakter.');
      return;
    }
    if (role === 'kadiv') {
      if (kadivParentUnits.length === 0) {
        setKadivParentError(KADIV_MIN_PARENT_UNIT_ERROR);
        setErrorMsg(KADIV_MIN_PARENT_UNIT_ERROR);
        return;
      }
    } else if ((role === 'kanit' || role === 'kadep') && managedUnits.length === 0) {
      setErrorMsg('Pilih minimal 1 unit/sub-unit wewenang pada hierarki unit.');
      return;
    }
    const hierarchyPayload = buildAccountUnitHierarchyPayload({
      role,
      primaryUnit: unit,
      selectedUnits: managedUnits,
      explicitParentUnit: parentUnit,
      explicitParentUnits: role === 'kadiv' ? kadivParentUnits : undefined,
      masterUnits,
    });
    setIsCreating(true);
    try {
      const res = await createUserAccount({
        name: name.trim(),
        email: email.trim(),
        password: password.trim(),
        title: title.trim(),
        role,
        positionLevel,
        unit: hierarchyPayload.unit,
        parent_unit: hierarchyPayload.parent_unit,
        parentUnits:
          hierarchyPayload.parentUnits.length > 0
            ? hierarchyPayload.parentUnits
            : undefined,
        managedUnits:
          role === 'kadep' || role === 'kadiv' || role === 'kanit'
            ? hierarchyPayload.managedUnits
            : undefined,
      });
      if (!res.ok && res.error) {
        setErrorMsg(res.error);
        return;
      }
      setName('');
      setEmail('');
      setPassword('');
      setTitle('Kanit IGD');
      setIsCreateTitleManual(false);
      setRole('kanit');
      setPositionLevel('kanit');
      setUnit('IGD');
      setParentUnit(resolveParentUnitForUnit('IGD', masterUnits) ?? 'Nursing');
      setKadivParentUnits([]);
      setKadivParentError('');
      setManagedUnits(['IGD']);
      setShowCreate(false);
    } finally {
      setIsCreating(false);
    }
  };

  const openEditUser = (u: UserAccount) => {
    const initialParents = getAccountParentUnits(u, masterUnits);
    const baseManaged =
      u.managedUnits && u.managedUnits.length > 0 ? u.managedUnits : [u.unit];
    const initialManaged =
      u.role === 'kadiv' && initialParents.length > 0
        ? Array.from(
            new Set([
              ...getActiveSubUnitsForParents(initialParents, masterUnits),
              ...baseManaged.filter((name) => {
                const p = resolveParentUnitForUnit(name, masterUnits);
                return Boolean(
                  p && initialParents.some((ip) => ip.toLowerCase() === p.toLowerCase())
                );
              }),
            ])
          )
        : baseManaged;
    setEditingUser(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditRole(u.role);
    setEditPosition(u.positionLevel);
    setEditTitle(u.title);
    setEditUnit(u.unit);
    setEditManagedUnits(initialManaged);
    setEditKadivParentUnits(initialParents);
    setEditKadivParentError('');
    setEditParentUnit(
      u.parent_unit ||
        resolveParentUnitsForSelection(initialManaged, u.unit, masterUnits)
          .parent_unit
    );
    setEditActive(u.active);
    setEditNewAuthPassword('');
    setShowEditNewAuthPassword(false);
    setEditUseGoogleForNewEmail(u.authProvider === 'google');
    setEditError('');
    setResetTarget(null);
    setDeleteTarget(null);
  };

  const handleEditRoleChange = (nextRole: UserRole) => {
    setEditRole(nextRole);
    setEditKadivParentError('');
    if (nextRole === 'admin_qr') {
      setEditPosition('admin_qr');
    } else if (nextRole === 'kadep') {
      setEditPosition('kadept');
      if (editManagedUnits.length === 0) setEditManagedUnits([editUnit]);
    } else if (nextRole === 'kadiv') {
      setEditPosition('kadiv');
      const nextParents =
        editKadivParentUnits.length > 0
          ? editKadivParentUnits
          : resolveParentUnitsForSelection(
              editManagedUnits.length > 0 ? editManagedUnits : [editUnit],
              editUnit,
              masterUnits
            ).parentUnits;
      setEditKadivParentUnits(nextParents);
      if (nextParents.length > 0) {
        const expanded = getActiveSubUnitsForParents(nextParents, masterUnits);
        setEditManagedUnits(expanded);
        if (!expanded.some((u) => u.toLowerCase() === editUnit.toLowerCase())) {
          setEditUnit(expanded[0] ?? editUnit);
        }
      } else if (editManagedUnits.length === 0) {
        setEditManagedUnits([editUnit]);
      }
    } else if (nextRole === 'direktur') {
      setEditPosition('direktur');
    } else {
      setEditPosition('kanit');
      if (editManagedUnits.length === 0) setEditManagedUnits([editUnit]);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || isSavingEdit) return;
    setEditError('');
    setEditKadivParentError('');
    if (!editName.trim() || !editEmail.trim() || !editTitle.trim()) {
      setEditError('Nama, email, dan jabatan wajib diisi.');
      return;
    }
    if (editRole === 'kadiv') {
      if (editKadivParentUnits.length === 0) {
        setEditKadivParentError(KADIV_MIN_PARENT_UNIT_ERROR);
        setEditError(KADIV_MIN_PARENT_UNIT_ERROR);
        return;
      }
    } else if (
      (editRole === 'kanit' || editRole === 'kadep') &&
      editManagedUnits.length === 0
    ) {
      setEditError('Pilih minimal 1 unit/sub-unit wewenang pada hierarki unit.');
      return;
    }
    const emailChanged = editEmail.trim().toLowerCase() !== editingUser.email.toLowerCase();
    const isEditingSelf = editingUser.id === currentUser.id;
    if (
      emailChanged &&
      !isEditingSelf &&
      !editUseGoogleForNewEmail &&
      editNewAuthPassword.trim().length < 6
    ) {
      setEditError(
        'Masukkan kata sandi login (min. 6 karakter) untuk mengaktifkan email baru di Firebase Authentication, atau centang opsi Login Google.'
      );
      return;
    }
    const hierarchyPayload = buildAccountUnitHierarchyPayload({
      role: editRole,
      primaryUnit: editUnit,
      selectedUnits: editManagedUnits,
      explicitParentUnit: editParentUnit,
      explicitParentUnits: editRole === 'kadiv' ? editKadivParentUnits : undefined,
      masterUnits,
    });
    setIsSavingEdit(true);
    try {
      const res = await updateUserAccount(editingUser.id, {
        name: editName.trim(),
        email: editEmail.trim(),
        role: editRole,
        positionLevel: editPosition,
        title: editTitle.trim(),
        unit: hierarchyPayload.unit,
        parent_unit: hierarchyPayload.parent_unit,
        parentUnits:
          hierarchyPayload.parentUnits.length > 0
            ? hierarchyPayload.parentUnits
            : undefined,
        active: editingUser.id === currentUser.id ? true : editActive,
        managedUnits:
          editRole === 'kadep' || editRole === 'kadiv' || editRole === 'kanit'
            ? hierarchyPayload.managedUnits
            : undefined,
        newAuthPassword:
          emailChanged && !isEditingSelf && !editUseGoogleForNewEmail
            ? editNewAuthPassword.trim()
            : undefined,
        useGoogleForNewEmail: emailChanged && !isEditingSelf && editUseGoogleForNewEmail,
      });
      if (!res.ok) {
        setEditError(res.error ?? 'Gagal menyimpan perubahan akun.');
        return;
      }
      setEditNewAuthPassword('');
      setEditingUser(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (!resetTarget || isSendingResetEmail) return;
    setResetError('');
    setIsSendingResetEmail(true);
    try {
      const res = await sendUserPasswordResetEmail(resetTarget.id);
      if (!res.ok) {
        setResetError(res.error ?? 'Gagal mengirim email reset kata sandi Firebase.');
        return;
      }
      setResetTarget(null);
    } finally {
      setIsSendingResetEmail(false);
    }
  };

  const handleSaveResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || isUpdatingOwnPassword) return;
    setResetError('');
    if (newResetPassword.trim().length < 6) {
      setResetError('Kata sandi baru minimal 6 karakter.');
      return;
    }
    if (newResetPassword !== confirmResetPassword) {
      setResetError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setIsUpdatingOwnPassword(true);
    try {
      const res = await resetUserPassword(resetTarget.id, newResetPassword.trim());
      if (!res.ok) {
        setResetError(res.error ?? 'Gagal memperbarui kata sandi.');
        return;
      }
      setResetTarget(null);
      setNewResetPassword('');
      setConfirmResetPassword('');
    } finally {
      setIsUpdatingOwnPassword(false);
    }
  };

  const handleAddUnit = (e: React.FormEvent) => {
    e.preventDefault();
    setUnitFormError('');
    const res = addMasterUnit({
      name: newUnitName.trim(),
      code: newUnitCode.trim().toUpperCase(),
      division: newUnitDivision.trim() || undefined,
    });
    if (!res.ok) {
      setUnitFormError(res.error ?? 'Gagal menambahkan unit.');
      return;
    }
    setNewUnitName('');
    setNewUnitCode('');
    setNewUnitDivision('');
  };

  const openEditUnit = (entry: UnitMasterEntry) => {
    setEditingMasterUnit(entry);
    setEditUnitName(entry.name);
    setEditUnitCode(entry.code);
    setEditUnitDivision(entry.division ?? '');
    setEditUnitError('');
  };

  const handleSaveEditUnit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMasterUnit) return;
    setEditUnitError('');
    const res = updateMasterUnit(editingMasterUnit.id, {
      name: editUnitName.trim(),
      code: editUnitCode.trim().toUpperCase(),
      division: editUnitDivision.trim() || undefined,
    });
    if (!res.ok) {
      setEditUnitError(res.error ?? 'Gagal memperbarui data unit.');
      return;
    }
    setEditingMasterUnit(null);
  };

  const activeCount = users.filter((u) => u.active).length;
  const activeUnitCount = masterUnits.filter((u) => u.active).length;

  return (
    <div data-sikendi-corporate="true" className="space-y-6">
      <PageHeroBanner
        eyebrow="Manajemen Akses, RBAC 5 Peran & Master Unit"
        title="Daftar Akun Karyawan & Master Data Unit"
        subtitle="Kelola 5 peran terpisah (Admin QR, Kanit, Kadep, Kadiv, dan Direktur) serta master daftar unit rumah sakit Mayapada Hospital Kuningan. Kredensial dikelola aman oleh Firebase Authentication dan profil tersinkron real-time di Firestore."
        pills={[
          { label: 'Total Akun', value: `${users.length} pengguna` },
          { label: 'Akun Aktif', value: `${activeCount} akun` },
          { label: 'Unit Aktif', value: `${activeUnitCount} unit` },
        ]}
        actions={
          activeSubTab === 'accounts' ? (
            <button
              type="button"
              onClick={() => {
                setShowCreate((v) => !v);
                setEditingUser(null);
                setResetTarget(null);
              }}
              className="btn-shimmer inline-flex items-center gap-2 rounded-full bg-white/95 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#004E82] shadow-[0_8px_24px_rgba(0,40,80,0.18)] hover:bg-white transition-all whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4 text-[#00A63E]" />
              <span>{showCreate ? 'Tutup Form Akun' : 'Tambah Akun Baru'}</span>
            </button>
          ) : undefined
        }
      />

      {/* Sub-Tab Switcher: Akun Pengguna vs Master Data Unit */}
      <div className="ios-glass p-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveSubTab('accounts')}
          aria-pressed={activeSubTab === 'accounts'}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
            activeSubTab === 'accounts'
              ? 'bg-gradient-to-r from-[#0065A4] to-[#00A63E] text-white shadow-sm'
              : 'text-slate-700 hover:bg-white/80'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Akun Pengguna</span>
          <span
            className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-full tabular-nums ${
              activeSubTab === 'accounts'
                ? 'bg-white/25 text-white'
                : 'bg-[#0065A4]/10 text-[#004E82]'
            }`}
          >
            {users.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('units')}
          aria-pressed={activeSubTab === 'units'}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold transition-all ${
            activeSubTab === 'units'
              ? 'bg-gradient-to-r from-[#0065A4] to-[#00A63E] text-white shadow-sm'
              : 'text-slate-700 hover:bg-white/80'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Master Data Unit</span>
          <span
            className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-full tabular-nums ${
              activeSubTab === 'units'
                ? 'bg-white/25 text-white'
                : 'bg-slate-200/80 text-slate-700'
            }`}
          >
            {masterUnits.length}
          </span>
        </button>
      </div>

      {activeSubTab === 'accounts' && (
        <>
          {!isFirebaseAuthenticated && (
            <div
              role="alert"
              className="rounded-2xl border border-amber-300 bg-amber-50/95 p-4 flex flex-wrap items-center justify-between gap-3 text-amber-950"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-bold">Sesi Firebase Admin QR Belum Terhubung</p>
                  <p className="leading-relaxed opacity-90">
                    Anda masih memakai sesi lokal lama. Aktifkan sesi Firebase Admin QR dengan 1 klik
                    tombol di kanan agar penambahan, edit, dan penghapusan akun langsung tercatat ke{' '}
                    <strong>Firebase Authentication &amp; Firestore</strong> (form yang sedang diisi
                    tidak akan hilang).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={activatingFirebase}
                onClick={handleActivateFirebaseSession}
                className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#0065A4] to-[#00A63E] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition-all shrink-0 disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {activatingFirebase
                    ? 'Menghubungkan Firebase...'
                    : 'Aktifkan Sesi Firebase (Masuk Google)'}
                </span>
              </button>
            </div>
          )}

          {accountStorageStatus && (
            <div
              role={accountStorageStatus.cloudSynced ? 'status' : 'alert'}
              className={`rounded-2xl border p-4 flex flex-wrap items-start justify-between gap-3 ${
                accountStorageStatus.cloudSynced
                  ? 'border-emerald-200 bg-emerald-50/90 text-emerald-950'
                  : 'border-amber-300 bg-amber-50/95 text-amber-950'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                {accountStorageStatus.cloudSynced ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                )}
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-bold">{accountStorageStatus.label}</p>
                  {accountStorageStatus.detail && (
                    <p className="leading-relaxed opacity-90">{accountStorageStatus.detail}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={refreshingAccounts}
                onClick={async () => {
                  setRefreshingAccounts(true);
                  try {
                    await refreshAccountsFromServer();
                  } finally {
                    setRefreshingAccounts(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors shrink-0 disabled:opacity-60 ${
                  accountStorageStatus.cloudSynced
                    ? 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100'
                    : 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingAccounts ? 'animate-spin' : ''}`} />
                <span>{refreshingAccounts ? 'Menyinkronkan...' : 'Sinkronkan Akun'}</span>
              </button>
            </div>
          )}

          {/* 12 Akun Trial Arro — Aktivasi & Sinkronisasi ke Firebase */}
          <div className="rounded-2xl border border-[#0065A4]/20 bg-[#0065A4]/[0.04] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <ShieldCheck className="w-5 h-5 text-[#0065A4] shrink-0 mt-0.5" />
                <div className="text-xs space-y-1 min-w-0">
                  <p className="font-bold text-slate-900">
                    Akun Trial Arro (Opsional · Contoh Awal) ·{' '}
                    <span className="text-[#0065A4]">
                      {trialAccountsFirebaseCount}/{TRIAL_ARRO_ACCOUNTS.length} aktif di Firebase
                    </span>{' '}
                    <span className="text-slate-500 font-medium">
                      · Total akun terdaftar: {users.length} (tanpa batas jumlah)
                    </span>
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    Bagian ini hanya alat bantu untuk mengaktifkan 12 akun contoh awal ke{' '}
                    <strong>Firebase Authentication &amp; Firestore</strong>. Admin QR dapat
                    menambahkan akun karyawan baru dalam jumlah berapa pun melalui tombol{' '}
                    <strong>Tambah Akun</strong> tanpa menghapus atau mengubah akun yang sudah ada.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={provisioningTrials || activatingFirebase}
                onClick={handleProvisionTrialAccounts}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0065A4] hover:bg-[#004E82] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${provisioningTrials ? 'animate-spin' : ''}`} />
                <span>
                  {provisioningTrials
                    ? trialProgressLabel || 'Mengaktifkan ke Firebase...'
                    : trialAccountsFirebaseCount === TRIAL_ARRO_ACCOUNTS.length
                    ? 'Sinkronkan Ulang 12 Akun Trial'
                    : 'Aktifkan 12 Akun Trial di Firebase'}
                </span>
              </button>
            </div>
            {trialResultMsg && (
              <div
                role={trialResultMsg.type === 'error' ? 'alert' : 'status'}
                className={`rounded-xl border px-3.5 py-2 text-xs ${
                  trialResultMsg.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                {trialResultMsg.text}
              </div>
            )}
          </div>

          {/* CREATE ACCOUNT FORM */}
          {showCreate && (
            <form
              onSubmit={handleSubmit}
              className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm space-y-5"
            >
              <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Buat Akun Karyawan Baru</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Lengkapi data karyawan dan atur hak akses unit kerja
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  aria-label="Tutup form buat akun"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="acc-name" className="block text-xs font-semibold text-slate-700">
                    Nama Lengkap &amp; Gelar *
                  </label>
                  <input
                    id="acc-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Contoh: dr. Dimas Pratama, Sp.EM"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="acc-email" className="block text-xs font-semibold text-slate-700">
                    Email Karyawan *
                  </label>
                  <input
                    id="acc-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="kanit.unit@mayapadahospital.com"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="acc-pass" className="block text-xs font-semibold text-slate-700">
                    Kata Sandi Awal (Min. 6 karakter) *
                  </label>
                  <div className="mt-1.5 relative">
                    <input
                      id="acc-pass"
                      type={showCreatePassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimal 6 karakter"
                      className="w-full rounded-xl border border-slate-200 bg-white pl-3 pr-10 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePassword((prev) => !prev)}
                      aria-label={showCreatePassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-[#0065A4] transition-colors"
                    >
                      {showCreatePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="acc-role" className="block text-xs font-semibold text-slate-700">
                    Peran / Jabatan *
                  </label>
                  <select
                    id="acc-role"
                    value={role}
                    onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  >
                    <option value="kanit">Kepala Unit (Kanit)</option>
                    <option value="kadep">Kepala Departemen (Kadept)</option>
                    <option value="kadiv">Kepala Divisi (Kadiv)</option>
                    <option value="direktur">Direktur (Hanya Lihat)</option>
                    <option value="admin_qr">Admin QR</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="acc-pos" className="block text-xs font-semibold text-slate-700">
                    Tingkat Jabatan *
                  </label>
                  <select
                    id="acc-pos"
                    value={positionLevel}
                    onChange={(e) => handleCreatePositionChange(e.target.value as UserPositionLevel)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  >
                    {role === 'kanit' && (
                      <>
                        <option value="kanit">Kepala Unit (KANIT — Boleh membuat regulasi)</option>
                        <option value="staff">Staf Pelaksana (Hanya lihat dokumen rilis)</option>
                      </>
                    )}
                    {role === 'kadep' && (
                      <option value="kadept">Kepala Departemen (KADEPT)</option>
                    )}
                    {role === 'kadiv' && (
                      <option value="kadiv">Kepala Divisi (KADIV)</option>
                    )}
                    {role === 'direktur' && (
                      <option value="direktur">Direktur Rumah Sakit (Hanya lihat)</option>
                    )}
                    {role === 'admin_qr' && (
                      <option value="admin_qr">Admin QR (Akses penuh sistem)</option>
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="acc-unit" className="block text-xs font-semibold text-slate-700">
                    Unit Utama {role === 'kanit' || role === 'kadep' ? '*' : ''}
                  </label>
                  {role === 'admin_qr' || role === 'direktur' ? (
                    <div
                      id="acc-unit"
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-600"
                    >
                      Seluruh unit
                    </div>
                  ) : role === 'kadiv' ? (
                    (() => {
                      const summary = formatParentUnitsShortSummary(kadivParentUnits, 3);
                      return (
                        <div
                          id="acc-unit"
                          title={summary.full || 'Belum ada unit induk dipilih'}
                          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700 cursor-not-allowed select-none"
                        >
                          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
                            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {summary.count === 0
                                ? 'Belum ada unit induk dipilih'
                                : `Semua unit induk terpilih (${summary.count} unit induk)`}
                            </span>
                          </div>
                          {summary.count > 0 && (
                            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                              {summary.label}
                            </p>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <select
                      id="acc-unit"
                      value={managedUnits.some((u) => u === unit) ? unit : ''}
                      disabled={managedUnits.length === 0}
                      onChange={(e) =>
                        handleSetCreatePrimaryUnit(e.target.value as HospitalUnit)
                      }
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                    >
                      {managedUnits.length === 0 ? (
                        <option value="">Pilih unit di kolom kiri terlebih dahulu</option>
                      ) : (
                        managedUnits.map((selectedUnitName) => (
                          <option key={selectedUnitName} value={selectedUnitName}>
                            {selectedUnitName}
                          </option>
                        ))
                      )}
                    </select>
                  )}
                </div>

                <div className="md:col-span-2 lg:col-span-3">
                  <label htmlFor="acc-title" className="block text-xs font-semibold text-slate-700">
                    Nama Jabatan Lengkap *
                  </label>
                  <input
                    id="acc-title"
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setIsCreateTitleManual(true);
                      setTitle(e.target.value);
                    }}
                    placeholder="Contoh: Kanit IPD 7 / Kadept Nursing / Kadiv Ancillary"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Terisi otomatis mengikuti peran dan unit terpilih, dan dapat diubah secara manual.
                  </p>
                </div>

                {role === 'kadiv' && (
                  <KadivParentUnitMultiSelect
                    groups={unitHierarchyGroups}
                    selectedParentUnits={kadivParentUnits}
                    onChange={handleCreateKadivParentUnitsChange}
                    idPrefix="create-kadiv-parent"
                    error={kadivParentError}
                  />
                )}
              </div>

              <HierarchicalUnitSelector
                role={role}
                groups={unitHierarchyGroups}
                selectedUnits={managedUnits}
                primaryUnit={unit}
                onToggleParent={handleToggleCreateParentUnit}
                onToggleSubUnit={handleToggleCreateSubUnit}
                onSetPrimaryUnit={handleSetCreatePrimaryUnit}
                onSelectAll={handleSelectAllCreateUnits}
                onClearAll={handleClearAllCreateUnits}
                idPrefix="create-unit-tree"
                canAddUnit={currentUser.role === 'admin_qr'}
                onQuickAddUnit={handleQuickAddCreateUnit}
              />

              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-[11px] text-emerald-900 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  Akun baru langsung didaftarkan ke <strong>Firebase Authentication</strong> dan profil
                  jabatannya disimpan ke <strong>Firebase Firestore</strong>. Kata sandi tidak pernah
                  disimpan di Firestore dan tidak ditampilkan kembali setelah akun dibuat.
                </span>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex flex-wrap items-center justify-between gap-2.5">
                  <span className="flex-1 min-w-[220px]">{errorMsg}</span>
                  {!isFirebaseAuthenticated && (
                    <button
                      type="button"
                      disabled={activatingFirebase}
                      onClick={handleActivateFirebaseSession}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0065A4] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#004E82] transition-colors shrink-0 disabled:opacity-60"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {activatingFirebase
                          ? 'Menghubungkan...'
                          : 'Aktifkan Sesi Firebase (Masuk Google)'}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-500">
                  {createMissingFields.length > 0 ? (
                    <span className="text-amber-700 font-medium">
                      Lengkapi terlebih dahulu: {createMissingFields.join(', ')}.
                    </span>
                  ) : (
                    <span className="text-emerald-700 font-medium">
                      Semua data wajib telah lengkap dan siap disimpan.
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => setShowCreate(false)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isCreating || createMissingFields.length > 0}
                    className="rounded-xl bg-[#0065A4] hover:bg-[#004E82] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {isCreating ? 'Menyimpan...' : 'Simpan & Buat Akun'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* EDIT ACCOUNT PANEL */}
          {editingUser && (
            <form onSubmit={handleSaveEdit} className="glass-panel p-5 space-y-4 border-2 border-[#0065A4]/30">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Edit Profil &amp; Kewenangan Akun — {editingUser.name}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Perubahan peran, unit induk, dan unit wewenang langsung berlaku.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Nama Lengkap *</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Email Karyawan *</label>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Jabatan Lengkap *</label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Peran / Jabatan *</label>
                  <select
                    value={editRole}
                    disabled={editingUser.id === currentUser.id}
                    onChange={(e) => handleEditRoleChange(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    <option value="kanit">Kepala Unit (Kanit)</option>
                    <option value="kadep">Kepala Departemen (Kadept)</option>
                    <option value="kadiv">Kepala Divisi (Kadiv)</option>
                    <option value="direktur">Direktur (Hanya Lihat)</option>
                    <option value="admin_qr">Admin QR</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Tingkat Jabatan *</label>
                  <select
                    value={editPosition}
                    onChange={(e) => setEditPosition(e.target.value as UserPositionLevel)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    {editRole === 'kanit' && (
                      <>
                        <option value="kanit">Kepala Unit (KANIT — Boleh membuat regulasi)</option>
                        <option value="staff">Staf Pelaksana (Hanya lihat dokumen rilis)</option>
                      </>
                    )}
                    {editRole === 'kadep' && <option value="kadept">Kepala Departemen (KADEPT)</option>}
                    {editRole === 'kadiv' && <option value="kadiv">Kepala Divisi (KADIV)</option>}
                    {editRole === 'direktur' && <option value="direktur">Direktur Rumah Sakit (Hanya lihat)</option>}
                    {editRole === 'admin_qr' && <option value="admin_qr">Admin QR</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Unit Utama {editRole === 'kanit' || editRole === 'kadep' ? '*' : ''}
                  </label>
                  {editRole === 'admin_qr' || editRole === 'direktur' ? (
                    <div className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-600">
                      Seluruh unit
                    </div>
                  ) : editRole === 'kadiv' ? (
                    (() => {
                      const summary = formatParentUnitsShortSummary(editKadivParentUnits, 3);
                      return (
                        <div
                          title={summary.full || 'Belum ada unit induk dipilih'}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700 cursor-not-allowed select-none"
                        >
                          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-700">
                            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {summary.count === 0
                                ? 'Belum ada unit induk dipilih'
                                : `Semua unit induk terpilih (${summary.count} unit induk)`}
                            </span>
                          </div>
                          {summary.count > 0 && (
                            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                              {summary.label}
                            </p>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <select
                      value={editManagedUnits.some((u) => u === editUnit) ? editUnit : ''}
                      disabled={editManagedUnits.length === 0}
                      onChange={(e) =>
                        handleSetEditPrimaryUnit(e.target.value as HospitalUnit)
                      }
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                    >
                      {editManagedUnits.length === 0 ? (
                        <option value="">Pilih unit di kolom kiri terlebih dahulu</option>
                      ) : (
                        editManagedUnits.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))
                      )}
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Status Akun</label>
                  <select
                    value={editActive ? 'active' : 'inactive'}
                    disabled={editingUser.id === currentUser.id}
                    onChange={(e) => setEditActive(e.target.value === 'active')}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  >
                    <option value="active">Aktif</option>
                    <option value="inactive">Nonaktif</option>
                  </select>
                </div>

                {editRole === 'kadiv' && (
                  <KadivParentUnitMultiSelect
                    groups={unitHierarchyGroups}
                    selectedParentUnits={editKadivParentUnits}
                    onChange={handleEditKadivParentUnitsChange}
                    idPrefix="edit-kadiv-parent"
                    error={editKadivParentError}
                  />
                )}
              </div>

              <HierarchicalUnitSelector
                role={editRole}
                groups={unitHierarchyGroups}
                selectedUnits={editManagedUnits}
                primaryUnit={editUnit}
                onToggleParent={handleToggleEditParentUnit}
                onToggleSubUnit={handleToggleEditSubUnit}
                onSetPrimaryUnit={handleSetEditPrimaryUnit}
                onSelectAll={handleSelectAllEditUnits}
                onClearAll={handleClearAllEditUnits}
                idPrefix="edit-unit-tree"
                canAddUnit={currentUser.role === 'admin_qr'}
                onQuickAddUnit={handleQuickAddEditUnit}
              />

              {/* Firebase Auth Email Synchronization Section when email is edited */}
              {editEmail.trim().toLowerCase() !== editingUser.email.toLowerCase() && (
                <div className="rounded-2xl border border-sky-200 bg-sky-50/80 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Mail className="w-4 h-4 text-[#0065A4] shrink-0 mt-0.5" />
                    <div className="text-xs text-sky-950 space-y-1">
                      <p className="font-bold">Sinkronisasi Email Baru ke Firebase Authentication</p>
                      {editingUser.id === currentUser.id ? (
                        <p className="leading-relaxed">
                          Karena Anda mengubah email akun sendiri, Firebase akan mengirim tautan
                          verifikasi ke <strong>{editEmail.trim().toLowerCase()}</strong> sebelum
                          email login baru aktif.
                        </p>
                      ) : (
                        <p className="leading-relaxed">
                          Untuk memastikan pengguna langsung bisa login dengan email terbaru (
                          <strong>{editEmail.trim().toLowerCase()}</strong>) dan akses email lama
                          otomatis dicabut, tentukan metode autentikasi Firebase di bawah ini:
                        </p>
                      )}
                    </div>
                  </div>

                  {editingUser.id !== currentUser.id && (
                    <div className="space-y-3 pl-6">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editUseGoogleForNewEmail}
                          onChange={(e) => setEditUseGoogleForNewEmail(e.target.checked)}
                          className="rounded border-slate-300 text-[#0065A4] focus:ring-[#0065A4]"
                        />
                        <span>Akun ini menggunakan Google Sign-In untuk email baru (tanpa sandi)</span>
                      </label>

                      {!editUseGoogleForNewEmail && (
                        <div className="max-w-md">
                          <label className="block text-xs font-semibold text-slate-700">
                            Kata Sandi Login Firebase untuk Email Baru (Min. 6 karakter) *
                          </label>
                          <div className="mt-1 relative">
                            <input
                              type={showEditNewAuthPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={editNewAuthPassword}
                              onChange={(e) => setEditNewAuthPassword(e.target.value)}
                              placeholder="Minimal 6 karakter (dikelola Firebase Auth)"
                              className="w-full rounded-xl border border-sky-300 bg-white pl-3 pr-10 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowEditNewAuthPassword((prev) => !prev)}
                              aria-label={
                                showEditNewAuthPassword
                                  ? 'Sembunyikan kata sandi'
                                  : 'Tampilkan kata sandi'
                              }
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-[#0065A4]"
                            >
                              {showEditNewAuthPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-600">
                            Kata sandi hanya dikirim ke Firebase Authentication dan tidak pernah
                            disimpan di Firestore.
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {editError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex flex-wrap items-center justify-between gap-2.5">
                  <span className="flex-1 min-w-[220px]">{editError}</span>
                  {!isFirebaseAuthenticated && (
                    <button
                      type="button"
                      disabled={activatingFirebase}
                      onClick={handleActivateFirebaseSession}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0065A4] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#004E82] transition-colors shrink-0 disabled:opacity-60"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {activatingFirebase
                          ? 'Menghubungkan...'
                          : 'Aktifkan Sesi Firebase (Masuk Google)'}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="text-xs">
                  {editMissingFields.length > 0 && (
                    <span className="text-amber-700 font-medium">
                      Lengkapi terlebih dahulu: {editMissingFields.join(', ')}.
                    </span>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    onClick={() => setEditingUser(null)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit || editMissingFields.length > 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0065A4] px-5 py-2 text-xs font-semibold text-white hover:bg-[#004E82] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isSavingEdit ? 'Menyimpan ke Firebase...' : 'Simpan Perubahan'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* RESET PASSWORD PANEL (FIREBASE AUTHENTICATION) */}
          {resetTarget && (
            <div className="glass-panel p-5 space-y-4 border-2 border-amber-300">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-amber-600" />
                    <span>Kelola Kata Sandi Firebase — {resetTarget.name}</span>
                  </h2>
                  <p className="text-[11px] text-slate-500 font-mono">{resetTarget.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-amber-50/75 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-amber-950 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-amber-700" />
                    <span>Reset Kata Sandi Resmi via Firebase Authentication</span>
                  </p>
                  <p className="leading-relaxed">
                    Firebase akan mengirim tautan reset kata sandi aman langsung ke{' '}
                    <span className="font-mono font-semibold">{resetTarget.email}</span>. Kata
                    sandi pengguna tidak pernah disimpan di Firestore maupun ditampilkan ke admin.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSendingResetEmail}
                  onClick={handleSendResetEmail}
                  className="inline-flex items-center justify-center gap-1.5 rounded-full bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 shrink-0 whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {isSendingResetEmail
                      ? 'Mengirim Email...'
                      : 'Kirim Email Reset Sandi (Firebase)'}
                  </span>
                </button>
              </div>

              {resetTarget.id === currentUser.id && (
                <form onSubmit={handleSaveResetPassword} className="space-y-4 pt-2 border-t border-slate-100">
                  <p className="text-xs font-bold text-slate-800">
                    Atau Ubah Langsung Kata Sandi Akun Anda Sendiri (Firebase Auth)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Kata Sandi Baru (Min. 6 karakter) *
                      </label>
                      <div className="mt-1 relative">
                        <input
                          type={showResetPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={newResetPassword}
                          onChange={(e) => setNewResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-xl border border-slate-200 bg-white pl-3 pr-10 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowResetPassword((prev) => !prev)}
                          aria-label={
                            showResetPassword
                              ? 'Sembunyikan kata sandi baru'
                              : 'Tampilkan kata sandi baru'
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-[#0065A4] transition-colors"
                        >
                          {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Konfirmasi Kata Sandi Baru *
                      </label>
                      <div className="mt-1 relative">
                        <input
                          type={showConfirmResetPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={confirmResetPassword}
                          onChange={(e) => setConfirmResetPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-xl border border-slate-200 bg-white pl-3 pr-10 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmResetPassword((prev) => !prev)}
                          aria-label={
                            showConfirmResetPassword
                              ? 'Sembunyikan konfirmasi kata sandi'
                              : 'Tampilkan konfirmasi kata sandi'
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-[#0065A4] transition-colors"
                        >
                          {showConfirmResetPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setResetTarget(null)}
                      className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                    >
                      Tutup
                    </button>
                    <button
                      type="submit"
                      disabled={isUpdatingOwnPassword}
                      className="rounded-full bg-[#0065A4] px-5 py-2 text-xs font-semibold text-white hover:bg-[#004E82] disabled:opacity-60"
                    >
                      {isUpdatingOwnPassword ? 'Menyimpan...' : 'Perbarui Kata Sandi Saya'}
                    </button>
                  </div>
                </form>
              )}

              {resetError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
                  {resetError}
                </div>
              )}

              {resetTarget.id !== currentUser.id && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setResetTarget(null)}
                    className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Tutup
                  </button>
                </div>
              )}
            </div>
          )}

          {/* DELETE CONFIRMATION BANNER */}
          {deleteTarget && (
            <div className="glass-panel p-4 border-2 border-rose-300 bg-rose-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-rose-900">
                <p className="font-bold">Konfirmasi Penghapusan Akun</p>
                <p className="mt-0.5">
                  Hapus akun <strong>{deleteTarget.name}</strong> ({deleteTarget.email})? Akun yang
                  dihapus tidak dapat login kembali ke portal.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await deleteUserAccount(deleteTarget.id);
                    if (res.ok) {
                      setDeleteTarget(null);
                    }
                  }}
                  className="rounded-full bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Ya, Hapus Akun
                </button>
              </div>
            </div>
          )}

          {/* Search & 5-Role Filter */}
          <div className="glass-panel p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama, email, jabatan, peran, atau unit..."
                className="w-full rounded-full border border-slate-200 bg-white/90 pl-9 pr-4 py-2 text-xs text-slate-900 focus:border-[#0065A4] focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['ALL', 'Semua'],
                  ['admin_qr', 'Admin QR'],
                  ['kanit', 'Kanit'],
                  ['kadep', 'Kadep'],
                  ['kadiv', 'Kadiv'],
                  ['direktur', 'Direktur'],
                ] as Array<[UserRole | 'ALL', string]>
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRoleFilter(val)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all ${
                    roleFilter === val
                      ? 'bg-[#0065A4] text-white'
                      : 'bg-white/80 text-slate-600 border border-slate-200 hover:text-[#0065A4]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
              <button
                type="button"
                disabled={refreshingAccounts}
                onClick={async () => {
                  setRefreshingAccounts(true);
                  await refreshAccountsFromServer();
                  setRefreshingAccounts(false);
                }}
                title="Muat ulang daftar akun terbaru dari server cloud"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#0065A4]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#004E82] hover:bg-[#0065A4]/5 disabled:opacity-60 transition-all"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingAccounts ? 'animate-spin' : ''}`} />
                <span>Sinkronkan</span>
              </button>
            </div>
          </div>

          {/* Responsive Accounts Table */}
          <div className="glass-panel overflow-hidden">
            <HorizontalScrollContainer
              ariaLabel="Tabel daftar akun pengguna"
              hintLabel="Geser tabel daftar akun"
            >
              <table className="w-full min-w-[780px] text-left border-collapse">
                <thead className="bg-white/60 border-b border-slate-200/70 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Nama &amp; Email Karyawan</th>
                    <th className="py-3 px-3 font-semibold">Jabatan &amp; Peran</th>
                    <th className="py-3 px-3 font-semibold">Unit / Wewenang</th>
                    <th className="py-3 px-3 font-semibold">Keamanan Sandi</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Aksi Manajemen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredUsers.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-900">
                            {u.name}
                            {isSelf && (
                              <span className="ml-1.5 rounded-full bg-[#0065A4]/10 px-2 py-0.5 text-[10px] font-semibold text-[#0065A4]">
                                Anda
                              </span>
                            )}
                          </p>
                          <p className="text-xs font-mono text-slate-500">{u.email}</p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="text-xs font-semibold text-slate-800">{u.title}</p>
                          <p className="text-[11px] text-slate-500">
                            {ROLE_LABELS[u.role] ?? u.role} · {POSITION_LABELS[u.positionLevel] ?? u.positionLevel}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-xs font-medium text-slate-700">
                          {(() => {
                            const isAllUnits = u.role === 'admin_qr' || u.role === 'direktur';
                            const needsUnitCompletion = hasIncompleteAccountUnitScope(u, masterUnits);
                            const resolvedParent =
                              u.parent_unit || resolveParentUnitForUnit(u.unit, masterUnits);
                            const kadivParents =
                              u.role === 'kadiv' ? getAccountParentUnits(u, masterUnits) : [];
                            const kadivParentSummary =
                              u.role === 'kadiv'
                                ? formatParentUnitsShortSummary(kadivParents, 3)
                                : null;
                            return (
                              <>
                                {isAllUnits ? (
                                  <>
                                    <p className="font-semibold text-slate-900">Seluruh unit</p>
                                    {u.role === 'direktur' && (
                                      <p className="text-[11px] text-sky-700 mt-0.5">
                                        Hanya lihat seluruh unit
                                      </p>
                                    )}
                                  </>
                                ) : u.role === 'kadiv' && kadivParentSummary && kadivParentSummary.count > 0 ? (
                                  <>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p
                                        className="font-semibold text-slate-900"
                                        title={`Unit Induk (${kadivParentSummary.count}): ${kadivParentSummary.full}`}
                                      >
                                        {kadivParentSummary.label}
                                      </p>
                                      {needsUnitCompletion && (
                                        <button
                                          type="button"
                                          onClick={() => openEditUser(u)}
                                          title="Cakupan unit atau unit induk akun lama belum lengkap. Klik untuk melengkapi."
                                          className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 transition-colors"
                                        >
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>Lengkapi unit</span>
                                        </button>
                                      )}
                                    </div>
                                    {u.managedUnits && u.managedUnits.length > 0 && (
                                      <p
                                        className="text-[11px] text-[#0065A4] mt-0.5 max-w-xs truncate"
                                        title={u.managedUnits.join(', ')}
                                      >
                                        Unit diakses: {u.managedUnits.join(', ')}
                                      </p>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-semibold text-slate-900">
                                        {resolvedParent &&
                                        resolvedParent.toLowerCase() !== u.unit.toLowerCase() ? (
                                          <>
                                            <span>{resolvedParent}</span>
                                            <span aria-hidden="true" className="mx-1 text-slate-400">
                                              /
                                            </span>
                                            <span className="font-medium text-slate-700">{u.unit}</span>
                                          </>
                                        ) : (
                                          u.unit || '-'
                                        )}
                                      </p>
                                      {needsUnitCompletion && (
                                        <button
                                          type="button"
                                          onClick={() => openEditUser(u)}
                                          title="Cakupan unit atau unit induk akun lama belum lengkap. Klik untuk melengkapi."
                                          className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 transition-colors"
                                        >
                                          <AlertTriangle className="w-3 h-3 shrink-0" />
                                          <span>Lengkapi unit</span>
                                        </button>
                                      )}
                                    </div>
                                    {u.managedUnits && u.managedUnits.length > 0 && (
                                      <p
                                        className="text-[11px] text-[#0065A4] mt-0.5 max-w-xs truncate"
                                        title={u.managedUnits.join(', ')}
                                      >
                                        {u.role === 'kanit' ? 'Cakupan' : 'Unit diakses'}:{' '}
                                        {u.managedUnits.join(', ')}
                                      </p>
                                    )}
                                  </>
                                )}
                              </>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {u.authUid ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              <ShieldCheck className="w-3 h-3 text-emerald-600" />
                              <span>
                                {u.authProvider === 'google' ? 'Firebase Google' : 'Firebase Auth'}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                              <Lock className="w-3 h-3 text-[#0065A4]" />
                              <span>Terproteksi Firebase</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                              u.active
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {u.active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/25 bg-[#0065A4]/8 px-2.5 py-1 text-[11px] font-semibold text-[#004E82] hover:bg-[#0065A4] hover:text-white transition-colors"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(u);
                                setNewResetPassword('');
                                setConfirmResetPassword('');
                                setResetError('');
                                setEditingUser(null);
                                setDeleteTarget(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-600 hover:text-white transition-colors"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>Reset Sandi</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => void toggleUserActive(u.id)}
                              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
                            >
                              {u.active ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => {
                                setDeleteTarget(u);
                                setEditingUser(null);
                                setResetTarget(null);
                              }}
                              aria-label={`Hapus akun ${u.name}`}
                              className="rounded-full border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-600 hover:text-white disabled:opacity-35 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </HorizontalScrollContainer>
          </div>
        </>
      )}

      {/* TAB 2: MASTER DATA UNIT (ADMIN QR CRUD) */}
      {activeSubTab === 'units' && (
        <div className="space-y-5">
          {/* Add New Unit Form */}
          <form onSubmit={handleAddUnit} className="glass-panel p-5 space-y-4">
            <div className="pb-2.5 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#00A63E]" />
                <span>Tambah Unit Baru ke Master Data Unit MHKN</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Unit yang ditambahkan otomatis muncul di Dashboard, Input Dokumen, Files, Proses Persetujuan, Daftar Akun, Project, dan Audit Log.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <label htmlFor="new-unit-name" className="block text-xs font-semibold text-slate-700">
                  Nama Unit *
                </label>
                <input
                  id="new-unit-name"
                  type="text"
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                  placeholder="Contoh: Endoskopi / Hemodialisa"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-unit-code" className="block text-xs font-semibold text-slate-700">
                  Kode Unit *
                </label>
                <input
                  id="new-unit-code"
                  type="text"
                  value={newUnitCode}
                  onChange={(e) => setNewUnitCode(e.target.value.toUpperCase())}
                  placeholder="Contoh: END / HD"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-sm uppercase focus:border-[#0065A4] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="new-unit-div" className="block text-xs font-semibold text-slate-700">
                  Divisi
                </label>
                <select
                  id="new-unit-div"
                  value={newUnitDivision}
                  onChange={(e) => setNewUnitDivision(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#0065A4] focus:outline-none"
                >
                  <option value="">-- Pilih Divisi --</option>
                  {MHKN_DIVISIONS.map((div) => (
                    <option key={div} value={div}>
                      {div}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {unitFormError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
                {unitFormError}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#0065A4] to-[#00A63E] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Unit Baru</span>
              </button>
            </div>
          </form>

          {/* Edit Unit Inline Form */}
          {editingMasterUnit && (
            <form onSubmit={handleSaveEditUnit} className="glass-panel p-5 space-y-4 border-2 border-[#0065A4]/30">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">
                  Edit Master Unit — {editingMasterUnit.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingMasterUnit(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Nama Unit *</label>
                  <input
                    type="text"
                    value={editUnitName}
                    onChange={(e) => setEditUnitName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Kode Unit *</label>
                  <input
                    type="text"
                    value={editUnitCode}
                    onChange={(e) => setEditUnitCode(e.target.value.toUpperCase())}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Divisi</label>
                  <select
                    value={editUnitDivision}
                    onChange={(e) => setEditUnitDivision(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">-- Pilih Divisi --</option>
                    {MHKN_DIVISIONS.map((div) => (
                      <option key={div} value={div}>
                        {div}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {editUnitError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
                  {editUnitError}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMasterUnit(null)}
                  className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0065A4] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#004E82]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Simpan Perubahan Unit</span>
                </button>
              </div>
            </form>
          )}

          {/* Unit Search & Table */}
          <div className="glass-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={unitSearch}
                onChange={(e) => setUnitSearch(e.target.value)}
                placeholder="Cari nama unit, kode unit, atau divisi..."
                className="w-full rounded-full border border-slate-200 bg-white/90 pl-9 pr-4 py-2 text-xs text-slate-900 focus:border-[#0065A4] focus:outline-none"
              />
            </div>
            <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums shrink-0">
              Menampilkan {filteredMasterUnits.length} dari {masterUnits.length} unit
            </span>
          </div>

          <div className="glass-panel overflow-hidden">
            <HorizontalScrollContainer
              ariaLabel="Tabel master data unit"
              hintLabel="Geser tabel master unit"
            >
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead className="bg-white/60 border-b border-slate-200/70 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Nama Unit</th>
                    <th className="py-3 px-3 font-semibold">Kode Unit</th>
                    <th className="py-3 px-3 font-semibold">Divisi</th>
                    <th className="py-3 px-3 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {filteredMasterUnits.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        <span>{entry.name}</span>
                        {entry.isLegacy && (
                          <span className="ml-2 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            Unit Eksisting
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs font-bold text-[#004E82]">
                        {entry.code}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        {entry.division || '-'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                            entry.active
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {entry.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditUnit(entry)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#0065A4]/25 bg-[#0065A4]/8 px-2.5 py-1 text-[11px] font-semibold text-[#004E82] hover:bg-[#0065A4] hover:text-white transition-colors"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleMasterUnitActive(entry.id)}
                            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                          >
                            {entry.active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </HorizontalScrollContainer>
          </div>
        </div>
      )}
    </div>
  );
};
