import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import type { HospitalUnit, UserRole } from '../types/qr';
import { normalizeUnitText } from '../data/masterData';
import {
  UNASSIGNED_PARENT_UNIT_LABEL,
  getParentUnitSelectionState,
  type UnitHierarchyGroup,
} from '../utils/unitHierarchy';

export interface QuickAddUnitInput {
  name: string;
  parentUnit: string;
  isNewParent: boolean;
}

export interface QuickAddUnitResult {
  ok: boolean;
  unitName?: string;
  parentUnit?: string;
  error?: string;
}

interface HierarchicalUnitSelectorProps {
  role: UserRole;
  groups: UnitHierarchyGroup[];
  selectedUnits: HospitalUnit[];
  primaryUnit: HospitalUnit;
  onToggleParent: (parentUnit: string, subUnitNames: HospitalUnit[]) => void;
  onToggleSubUnit: (parentUnit: string, subUnitName: HospitalUnit) => void;
  onSetPrimaryUnit: (unitName: HospitalUnit) => void;
  onSelectAll: (allUnits: HospitalUnit[]) => void;
  onClearAll: () => void;
  idPrefix: string;
  /** Only true for Admin QR; hides "+ Tambah Unit" for all other roles */
  canAddUnit?: boolean;
  /** Called when Admin QR submits the inline "+ Tambah Unit" panel */
  onQuickAddUnit?: (input: QuickAddUnitInput) => QuickAddUnitResult;
}

const CREATE_NEW_PARENT_OPTION = '__CREATE_NEW_PARENT__' as const;
const MAX_UNIT_NAME_LENGTH = 40;

interface ParentCheckboxProps {
  id: string;
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
  ariaLabel: string;
}

const ParentCheckbox: React.FC<ParentCheckboxProps> = ({
  id,
  checked,
  indeterminate,
  onChange,
  ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <input
      ref={inputRef}
      id={id}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={ariaLabel}
      className="h-4 w-4 rounded border-slate-300 text-[#0065A4] focus:ring-[#0065A4] cursor-pointer shrink-0"
    />
  );
};

export const HierarchicalUnitSelector: React.FC<HierarchicalUnitSelectorProps> = ({
  role,
  groups,
  selectedUnits,
  primaryUnit,
  onToggleParent,
  onToggleSubUnit,
  onSetPrimaryUnit,
  onSelectAll,
  onClearAll,
  idPrefix,
  canAddUnit = false,
  onQuickAddUnit,
}) => {
  const isAllUnitsRole = role === 'admin_qr' || role === 'direktur';
  const isCascadeRole = role === 'kadep' || role === 'kadiv';
  const isKadivRole = role === 'kadiv';
  const [searchQuery, setSearchQuery] = useState('');
  const [kanitHintParent, setKanitHintParent] = useState<string | null>(null);

  // Inline "+ Tambah Unit" panel state (Admin QR only)
  const existingParentOptions = useMemo(
    () => groups.filter((g) => !g.isUnassignedGroup).map((g) => g.parentUnit),
    [groups]
  );
  const [showAddUnitPanel, setShowAddUnitPanel] = useState(false);
  const [newUnitNameInput, setNewUnitNameInput] = useState('');
  const [selectedParentOption, setSelectedParentOption] = useState<string>(
    () => existingParentOptions[0] ?? CREATE_NEW_PARENT_OPTION
  );
  const [newParentNameInput, setNewParentNameInput] = useState('');
  const [addUnitError, setAddUnitError] = useState('');

  const openAddUnitPanel = () => {
    setShowAddUnitPanel((prev) => {
      const next = !prev;
      if (next) {
        setAddUnitError('');
        setNewUnitNameInput('');
        setNewParentNameInput('');
        setSelectedParentOption((curr) =>
          curr && (curr === CREATE_NEW_PARENT_OPTION || existingParentOptions.includes(curr))
            ? curr
            : existingParentOptions[0] ?? CREATE_NEW_PARENT_OPTION
        );
      }
      return next;
    });
  };

  const closeAddUnitPanel = () => {
    setShowAddUnitPanel(false);
    setNewUnitNameInput('');
    setNewParentNameInput('');
    setAddUnitError('');
  };

  const handleSaveQuickAddUnit = () => {
    if (!canAddUnit || !onQuickAddUnit) return;
    setAddUnitError('');
    const cleanName = normalizeUnitText(newUnitNameInput);
    if (!cleanName) {
      setAddUnitError('Nama unit wajib diisi.');
      return;
    }
    if (cleanName.length > MAX_UNIT_NAME_LENGTH) {
      setAddUnitError(`Nama unit maksimal ${MAX_UNIT_NAME_LENGTH} karakter.`);
      return;
    }
    const isNewParent = selectedParentOption === CREATE_NEW_PARENT_OPTION;
    const cleanParent = isNewParent
      ? normalizeUnitText(newParentNameInput)
      : normalizeUnitText(selectedParentOption);

    if (!cleanParent) {
      setAddUnitError(
        isNewParent ? 'Nama unit induk baru wajib diisi.' : 'Unit induk wajib dipilih.'
      );
      return;
    }
    if (cleanParent.length > MAX_UNIT_NAME_LENGTH) {
      setAddUnitError(`Nama unit induk maksimal ${MAX_UNIT_NAME_LENGTH} karakter.`);
      return;
    }

    const res = onQuickAddUnit({
      name: cleanName,
      parentUnit: cleanParent,
      isNewParent,
    });
    if (!res.ok) {
      setAddUnitError(res.error ?? 'Gagal menambahkan unit baru.');
      return;
    }
    const resolvedParent = res.parentUnit ?? cleanParent;
    setExpandedParents((prev) => ({
      ...prev,
      [resolvedParent]: true,
    }));
    if (
      searchQuery.trim() &&
      !cleanName.toLowerCase().includes(searchQuery.trim().toLowerCase()) &&
      !resolvedParent.toLowerCase().includes(searchQuery.trim().toLowerCase())
    ) {
      setSearchQuery('');
    }
    setSelectedParentOption(resolvedParent);
    closeAddUnitPanel();
  };

  // Track expanded parent units; auto-open any group that currently has selected sub-units
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const selectedSet = new Set(selectedUnits.map((u) => u.trim().toLowerCase()));
    groups.forEach((g, index) => {
      const hasSelected = g.subUnits.some((u) =>
        selectedSet.has(u.name.trim().toLowerCase())
      );
      initial[g.parentUnit] = hasSelected || index === 0;
    });
    return initial;
  });

  const selectedLowerSet = useMemo(
    () => new Set(selectedUnits.map((u) => u.trim().toLowerCase())),
    [selectedUnits]
  );

  // Keep groups containing active selections visible when external selections change (e.g. role/edit switch)
  useEffect(() => {
    setExpandedParents((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const group of groups) {
        const hasSelected = group.subUnits.some((u) =>
          selectedLowerSet.has(u.name.trim().toLowerCase())
        );
        if (hasSelected && next[group.parentUnit] === undefined) {
          next[group.parentUnit] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [groups, selectedLowerSet]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Filter groups & sub-units by search query
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    const matched: UnitHierarchyGroup[] = [];
    for (const group of groups) {
      const parentMatches = group.parentUnit.toLowerCase().includes(normalizedQuery);
      const matchingSubs = parentMatches
        ? group.subUnits
        : group.subUnits.filter(
            (u) =>
              u.name.toLowerCase().includes(normalizedQuery) ||
              u.code.toLowerCase().includes(normalizedQuery)
          );
      if (matchingSubs.length > 0) {
        matched.push({ ...group, subUnits: matchingSubs });
      }
    }
    return matched;
  }, [groups, normalizedQuery]);

  // All selectable sub-units from standard/visible groups (excluding unassigned when selecting all)
  const allSelectableUnits = useMemo(() => {
    const list: HospitalUnit[] = [];
    const seen = new Set<string>();
    for (const group of filteredGroups) {
      for (const sub of group.subUnits) {
        const key = sub.name.trim().toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push(sub.name);
        }
      }
    }
    return list;
  }, [filteredGroups]);

  // Group active selected units by their Parent Unit for the right-hand summary panel
  const selectedGroupedSummary = useMemo(() => {
    const bucketMap = new Map<
      string,
      { parentUnit: string; isUnassigned: boolean; units: HospitalUnit[] }
    >();

    // Index unit -> parent from groups
    const unitToGroup = new Map<string, { parentUnit: string; isUnassigned: boolean }>();
    for (const group of groups) {
      for (const sub of group.subUnits) {
        unitToGroup.set(sub.name.trim().toLowerCase(), {
          parentUnit: group.parentUnit,
          isUnassigned: Boolean(group.isUnassignedGroup),
        });
      }
    }

    for (const selected of selectedUnits) {
      const meta = unitToGroup.get(selected.trim().toLowerCase()) ?? {
        parentUnit: UNASSIGNED_PARENT_UNIT_LABEL,
        isUnassigned: true,
      };
      const key = meta.parentUnit.toLowerCase();
      const existing = bucketMap.get(key);
      if (existing) {
        existing.units.push(selected);
      } else {
        bucketMap.set(key, {
          parentUnit: meta.parentUnit,
          isUnassigned: meta.isUnassigned,
          units: [selected],
        });
      }
    }

    return Array.from(bucketMap.values());
  }, [groups, selectedUnits]);

  const toggleExpand = (parentUnit: string) => {
    setExpandedParents((prev) => ({
      ...prev,
      [parentUnit]: !prev[parentUnit],
    }));
  };

  if (isAllUnitsRole) {
    return (
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Akses Unit &amp; Hierarki Kerja</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Cakupan akses unit otomatis disesuaikan dengan peran yang dipilih.
          </p>
        </div>
        <div className="rounded-xl border border-sky-200/90 bg-sky-50/75 px-4 py-3.5 flex items-start gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#0065A4]/10 text-[#0065A4] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-slate-900">Seluruh unit</p>
            <p className="text-xs text-slate-600 leading-relaxed">
              {role === 'admin_qr'
                ? 'Akun Admin QR otomatis memiliki akses ke seluruh unit rumah sakit tanpa perlu memilih unit satu per satu.'
                : 'Akun Direktur otomatis memiliki akses pemantauan (hanya lihat) untuk seluruh unit rumah sakit tanpa perlu memilih unit satu per satu.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white p-4 sm:p-5 space-y-4">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Akses Unit &amp; Hierarki Kerja</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Pilih unit induk atau unit di kolom kiri, lalu periksa ringkasan akses aktif di kolom kanan.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* LEFT COLUMN: 1. Pilih Unit & Divisi */}
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900">
              1. Pilih Unit &amp; Divisi
            </h4>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setKanitHintParent(null);
                  onSelectAll(allSelectableUnits);
                }}
                disabled={allSelectableUnits.length === 0}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#0065A4]/40 hover:text-[#004E82] disabled:opacity-40 transition-colors"
              >
                Pilih Semua
              </button>
              <button
                type="button"
                onClick={() => {
                  setKanitHintParent(null);
                  onClearAll();
                }}
                disabled={selectedUnits.length === 0}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-rose-300 hover:text-rose-700 disabled:opacity-40 transition-colors"
              >
                Hapus Semua
              </button>
              {canAddUnit && onQuickAddUnit && (
                <button
                  type="button"
                  onClick={openAddUnitPanel}
                  aria-expanded={showAddUnitPanel}
                  aria-controls={`${idPrefix}-quick-add-unit-panel`}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    showAddUnitPanel
                      ? 'border-[#0065A4] bg-sky-50 text-[#004E82]'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-[#0065A4]/40 hover:text-[#004E82]'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  <span>Tambah Unit</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari unit, divisi, atau sub-unit..."
              aria-label="Cari unit, divisi, atau sub-unit"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0065A4] focus:bg-white focus:outline-none"
            />
          </div>

          {canAddUnit && onQuickAddUnit && showAddUnitPanel && (
            <div
              id={`${idPrefix}-quick-add-unit-panel`}
              role="region"
              aria-label="Tambah unit baru"
              className="rounded-xl border border-[#0065A4]/25 bg-sky-50/55 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#004E82]">Tambah Unit Baru</p>
                <span className="text-[10.5px] text-slate-500">Tersimpan permanen di Master Data Unit</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor={`${idPrefix}-new-unit-name`}
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Nama Unit *
                  </label>
                  <input
                    id={`${idPrefix}-new-unit-name`}
                    type="text"
                    maxLength={MAX_UNIT_NAME_LENGTH}
                    value={newUnitNameInput}
                    onChange={(e) => {
                      setNewUnitNameInput(e.target.value);
                      if (addUnitError) setAddUnitError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSaveQuickAddUnit();
                      }
                    }}
                    placeholder="Contoh: Endoskopi"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0065A4] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-new-unit-parent`}
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Unit Induk *
                  </label>
                  <select
                    id={`${idPrefix}-new-unit-parent`}
                    value={selectedParentOption}
                    onChange={(e) => {
                      setSelectedParentOption(e.target.value);
                      if (addUnitError) setAddUnitError('');
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0065A4] focus:outline-none"
                  >
                    {existingParentOptions.map((parentName) => (
                      <option key={parentName} value={parentName}>
                        {parentName}
                      </option>
                    ))}
                    <option value={CREATE_NEW_PARENT_OPTION}>+ Buat unit induk baru</option>
                  </select>
                </div>
              </div>

              {selectedParentOption === CREATE_NEW_PARENT_OPTION && (
                <div>
                  <label
                    htmlFor={`${idPrefix}-new-parent-name`}
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Nama Unit Induk Baru *
                  </label>
                  <input
                    id={`${idPrefix}-new-parent-name`}
                    type="text"
                    maxLength={MAX_UNIT_NAME_LENGTH}
                    value={newParentNameInput}
                    onChange={(e) => {
                      setNewParentNameInput(e.target.value);
                      if (addUnitError) setAddUnitError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSaveQuickAddUnit();
                      }
                    }}
                    placeholder="Contoh: Pelayanan Khusus"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0065A4] focus:outline-none"
                  />
                </div>
              )}

              {addUnitError && (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700"
                >
                  {addUnitError}
                </p>
              )}

              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={closeAddUnitPanel}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickAddUnit}
                  className="rounded-lg bg-[#0065A4] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#004E82] transition-colors"
                >
                  Simpan
                </button>
              </div>
            </div>
          )}

          <div
            role="group"
            aria-label="Daftar hierarki unit induk dan sub-unit"
            className="max-h-[340px] overflow-y-auto pr-1 space-y-1.5"
          >
            {filteredGroups.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
                Unit yang dicari tidak ditemukan.
              </div>
            ) : (
              filteredGroups.map((group) => {
                const subNames = group.subUnits.map((u) => u.name);
                const parentState = getParentUnitSelectionState(selectedUnits, subNames);
                const parentCheckboxId = `${idPrefix}-parent-${group.parentUnit
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')}`;
                // Auto-expand when searching, otherwise respect toggle state
                const isExpanded = normalizedQuery
                  ? true
                  : Boolean(expandedParents[group.parentUnit]);
                const hasSelection = parentState.selectedCount > 0;

                return (
                  <div key={group.parentUnit} className="rounded-lg overflow-hidden">
                    {/* Parent Unit Row */}
                    <div
                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors ${
                        group.isUnassignedGroup
                          ? 'bg-amber-50/80 border border-amber-200/70'
                          : hasSelection
                          ? 'bg-sky-50/90'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => toggleExpand(group.parentUnit)}
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Tutup' : 'Buka'} daftar unit ${group.parentUnit}`}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 shrink-0"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <ParentCheckbox
                          id={parentCheckboxId}
                          checked={parentState.checked}
                          indeterminate={parentState.indeterminate}
                          onChange={() => {
                            if (isCascadeRole) {
                              setKanitHintParent(null);
                              setExpandedParents((prev) => ({
                                ...prev,
                                [group.parentUnit]: true,
                              }));
                              onToggleParent(group.parentUnit, subNames);
                            } else {
                              // Kanit: NEVER auto-select all sub-units; expand group and let Admin pick sub-units
                              setExpandedParents((prev) => ({
                                ...prev,
                                [group.parentUnit]: true,
                              }));
                              setKanitHintParent(group.parentUnit);
                              onToggleParent(group.parentUnit, subNames);
                            }
                          }}
                          ariaLabel={`Unit induk ${group.parentUnit}`}
                        />

                        <button
                          type="button"
                          onClick={() => toggleExpand(group.parentUnit)}
                          className="text-left text-xs font-bold text-slate-900 truncate flex items-center gap-1.5"
                        >
                          <span
                            className={
                              group.isUnassignedGroup ? 'text-amber-900' : 'text-slate-900'
                            }
                          >
                            {group.parentUnit}
                          </span>
                          <span className="font-medium text-slate-500">
                            · {group.subUnits.length} unit
                          </span>
                        </button>
                      </div>

                      {hasSelection && (
                        <span className="shrink-0 rounded-full bg-[#0065A4]/10 px-2 py-0.5 text-[10px] font-bold text-[#004E82] tabular-nums">
                          {parentState.selectedCount}/{parentState.totalCount}
                        </span>
                      )}
                    </div>

                    {!isCascadeRole && kanitHintParent === group.parentUnit && (
                      <p className="ml-8 mt-1 mb-0.5 text-[11px] text-[#005B94]">
                        Untuk peran Kanit, centang langsung sub-unit di bawah agar tidak seluruh sub-unit terpilih otomatis.
                      </p>
                    )}

                    {/* Indented Sub-Units */}
                    {isExpanded && (
                      <div className="pl-8 pr-2 py-1 space-y-0.5">
                        {group.subUnits.map((sub) => {
                          const isChecked = selectedLowerSet.has(sub.name.trim().toLowerCase());
                          const isPrimary =
                            !isKadivRole &&
                            isChecked &&
                            primaryUnit.trim().toLowerCase() === sub.name.trim().toLowerCase();
                          const subId = `${idPrefix}-sub-${sub.id}`;

                          return (
                            <div
                              key={sub.id}
                              className={`group flex items-center justify-between gap-2 rounded-md px-2 py-1.5 transition-colors ${
                                isChecked
                                  ? 'bg-sky-50/50 text-slate-900'
                                  : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <label
                                htmlFor={subId}
                                className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer text-xs select-none"
                              >
                                <input
                                  id={subId}
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {
                                    setKanitHintParent(null);
                                    onToggleSubUnit(group.parentUnit, sub.name);
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#0065A4] focus:ring-[#0065A4] cursor-pointer shrink-0"
                                />
                                <span
                                  className={`truncate ${
                                    isPrimary
                                      ? 'font-bold text-slate-900'
                                      : isChecked
                                      ? 'font-semibold text-slate-900'
                                      : 'font-medium text-slate-700'
                                  }`}
                                >
                                  {sub.name}
                                  {isPrimary && (
                                    <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#004E82]">
                                      (Unit Utama ★)
                                    </span>
                                  )}
                                </span>
                              </label>

                              {!isKadivRole && isChecked && !isPrimary && (
                                <button
                                  type="button"
                                  onClick={() => onSetPrimaryUnit(sub.name)}
                                  title={`Jadikan ${sub.name} sebagai Unit Utama`}
                                  aria-label={`Jadikan ${sub.name} sebagai Unit Utama`}
                                  className="opacity-70 group-hover:opacity-100 rounded p-1 text-slate-400 hover:bg-amber-50 hover:text-amber-500 transition-colors shrink-0"
                                >
                                  <Star className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: 2. Unit yang Diakses (Terpilih) */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-bold text-slate-900">
              2. Unit yang Diakses (Terpilih)
            </h4>
            <span className="rounded-full border border-[#0065A4]/20 bg-[#0065A4]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#004E82] tabular-nums">
              {selectedUnits.length} Unit Terpilih
            </span>
          </div>

          {selectedUnits.length === 0 ? (
            <div className="flex-1 min-h-[200px] rounded-xl border border-dashed border-slate-200 bg-white/80 flex flex-col items-center justify-center text-center p-6 gap-2">
              <Building2 className="w-6 h-6 text-slate-300" />
              <p className="text-xs font-semibold text-slate-600">Belum ada unit dipilih</p>
              <p className="text-[11px] text-slate-400 max-w-xs">
                Centang unit di kolom kiri untuk menetapkan cakupan akses akun ini.
              </p>
            </div>
          ) : (
            <div className="max-h-[388px] overflow-y-auto pr-1 space-y-2.5">
              {selectedGroupedSummary.map((bucket) => (
                <div
                  key={bucket.parentUnit}
                  className="rounded-xl border border-slate-200/90 bg-white p-3 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {bucket.isUnassigned
                        ? bucket.parentUnit
                        : `${bucket.parentUnit} (Unit Induk)`}
                    </p>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        bucket.isUnassigned
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-sky-200 bg-sky-50 text-[#004E82]'
                      }`}
                    >
                      {bucket.isUnassigned ? 'Belum ada induk' : 'Unit Induk'}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {bucket.units.map((unitName) => {
                      const isPrimary =
                        !isKadivRole &&
                        primaryUnit.trim().toLowerCase() === unitName.trim().toLowerCase();
                      return (
                        <div
                          key={`${bucket.parentUnit}::${unitName}`}
                          className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 border transition-colors ${
                            isPrimary
                              ? 'border-emerald-200/90 bg-emerald-50/75'
                              : isKadivRole
                              ? 'border-sky-100 bg-sky-50/50'
                              : 'border-slate-100 bg-slate-50/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CheckCircle2
                              className={`w-4 h-4 shrink-0 ${
                                isPrimary ? 'text-emerald-600' : 'text-[#0065A4]'
                              }`}
                            />
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {unitName}
                              {isPrimary && (
                                <span className="ml-1.5 text-[11px] font-bold text-[#004E82]">
                                  (Unit Utama ★)
                                </span>
                              )}
                              {isKadivRole && (
                                <span className="ml-1.5 inline-flex items-center rounded-full border border-sky-200 bg-sky-100/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#004E82] align-middle">
                                  Cakupan Divisi
                                </span>
                              )}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {!isKadivRole && (
                              <button
                                type="button"
                                onClick={() => onSetPrimaryUnit(unitName)}
                                title={
                                  isPrimary
                                    ? `${unitName} adalah Unit Utama`
                                    : `Jadikan ${unitName} sebagai Unit Utama`
                                }
                                aria-label={`Jadikan ${unitName} sebagai Unit Utama`}
                                className={`rounded-md p-1 transition-colors ${
                                  isPrimary
                                    ? 'text-amber-500 bg-amber-50 cursor-default'
                                    : 'text-slate-400 hover:bg-white hover:text-[#0065A4]'
                                }`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onToggleSubUnit(bucket.parentUnit, unitName)}
                              title={`Hapus ${unitName} dari daftar terpilih`}
                              aria-label={`Hapus ${unitName} dari daftar terpilih`}
                              className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              <p className="text-[11px] text-slate-500 leading-relaxed px-1">
                {isKadivRole
                  ? 'Seluruh unit di bawah unit induk yang dipilih otomatis menjadi Cakupan Divisi Kadiv dan selalu sinkron dengan isian Unit Induk.'
                  : isCascadeRole
                  ? 'Mencentang unit induk otomatis memilih seluruh sub-unit di bawahnya; Anda tetap dapat melepas sub-unit tertentu secara individual.'
                  : 'Akun Kanit tercatat sesuai unit terpilih beserta unit induknya dari Master Data Unit.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
