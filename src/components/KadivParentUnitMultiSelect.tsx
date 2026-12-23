import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { UnitHierarchyGroup } from '../utils/unitHierarchy';

interface KadivParentUnitMultiSelectProps {
  groups: UnitHierarchyGroup[];
  selectedParentUnits: string[];
  onChange: (nextParentUnits: string[]) => void;
  idPrefix: string;
  error?: string;
}

export const KadivParentUnitMultiSelect: React.FC<KadivParentUnitMultiSelectProps> = ({
  groups,
  selectedParentUnits,
  onChange,
  idPrefix,
  error,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const availableGroups = useMemo(
    () => groups.filter((g) => !g.isUnassignedGroup),
    [groups]
  );

  const allParentNames = useMemo(
    () => availableGroups.map((g) => g.parentUnit),
    [availableGroups]
  );

  const selectedLowerSet = useMemo(
    () => new Set(selectedParentUnits.map((p) => p.trim().toLowerCase())),
    [selectedParentUnits]
  );

  const selectedCount = useMemo(
    () => allParentNames.filter((name) => selectedLowerSet.has(name.toLowerCase())).length,
    [allParentNames, selectedLowerSet]
  );

  const isAllSelected = allParentNames.length > 0 && selectedCount === allParentNames.length;
  const isIndeterminate = selectedCount > 0 && selectedCount < allParentNames.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = isIndeterminate;
    }
  }, [isIndeterminate]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return availableGroups;
    return availableGroups.filter(
      (g) =>
        g.parentUnit.toLowerCase().includes(q) ||
        g.subUnits.some((u) => u.name.toLowerCase().includes(q))
    );
  }, [availableGroups, search]);

  const toggleAll = () => {
    if (isAllSelected) {
      onChange([]);
    } else {
      onChange(allParentNames);
    }
  };

  const toggleParent = (parentName: string) => {
    const key = parentName.trim().toLowerCase();
    if (selectedLowerSet.has(key)) {
      onChange(selectedParentUnits.filter((p) => p.trim().toLowerCase() !== key));
    } else {
      onChange([...selectedParentUnits, parentName]);
    }
  };

  const triggerLabel =
    selectedCount === 0
      ? 'Pilih unit induk...'
      : selectedCount === allParentNames.length && allParentNames.length > 0
      ? `Semua unit induk (${selectedCount})`
      : selectedParentUnits.slice(0, 2).join(', ') +
        (selectedParentUnits.length > 2 ? ` +${selectedParentUnits.length - 2} lainnya` : '');

  return (
    <div ref={containerRef} className="relative md:col-span-2 lg:col-span-3">
      <label
        htmlFor={`${idPrefix}-trigger`}
        className="block text-xs font-semibold text-slate-700"
      >
        Unit Induk <span className="text-rose-600">*</span>
      </label>

      <button
        id={`${idPrefix}-trigger`}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className={`mt-1.5 w-full flex items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2 text-left text-sm transition-colors focus:outline-none ${
          error
            ? 'border-rose-400 focus:border-rose-500'
            : open
            ? 'border-[#0065A4]'
            : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <span className={selectedCount === 0 ? 'text-slate-400 truncate' : 'text-slate-900 truncate'}>
          {triggerLabel}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label="Daftar pilihan unit induk Kadiv"
          className="absolute z-30 mt-1.5 w-full rounded-xl border border-slate-200 bg-white shadow-lg p-2.5 space-y-2"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari unit induk..."
              aria-label="Cari unit induk"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0065A4] focus:bg-white focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer border-b border-slate-100">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={isAllSelected}
              onChange={toggleAll}
              className="h-4 w-4 rounded border-slate-300 text-[#0065A4] focus:ring-[#0065A4] cursor-pointer shrink-0"
            />
            <span>Pilih semua unit induk</span>
          </label>

          <div className="max-h-56 overflow-y-auto space-y-0.5 pr-0.5">
            {filteredGroups.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                Unit induk tidak ditemukan.
              </p>
            ) : (
              filteredGroups.map((group) => {
                const checked = selectedLowerSet.has(group.parentUnit.toLowerCase());
                return (
                  <label
                    key={group.parentUnit}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#0065A4]/[0.06] text-slate-900 font-medium'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleParent(group.parentUnit)}
                        className="h-4 w-4 rounded border-slate-300 text-[#0065A4] focus:ring-[#0065A4] cursor-pointer shrink-0"
                      />
                      <span className="truncate">{group.parentUnit}</span>
                    </span>
                    <span className="text-[10.5px] text-slate-500 shrink-0">
                      {group.subUnits.length} unit
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}

      <p className={`mt-1 text-[11px] ${error ? 'font-medium text-rose-600' : 'text-slate-500'}`}>
        {error ? error : `${selectedCount} unit induk dipilih`}
      </p>
    </div>
  );
};
