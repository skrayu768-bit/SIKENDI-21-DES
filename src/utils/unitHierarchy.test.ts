import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MASTER_UNITS } from '../data/masterData';
import {
  buildAccountUnitHierarchyPayload,
  buildUnitHierarchy,
  getParentUnitSelectionState,
  resolveParentUnitForUnit,
  toggleParentUnitCascade,
  toggleSubUnitSelection,
} from './unitHierarchy';
import type { UnitMasterEntry } from '../types/qr';

test('Dynamic Unit Hierarchy: builds Komite, Nursing, and custom parent units with indented sub-units', () => {
  const customMaster: UnitMasterEntry[] = [
    ...DEFAULT_MASTER_UNITS,
    {
      id: 'unit-endoskopi',
      code: 'END',
      name: 'Endoskopi',
      division: 'Layanan Khusus',
      active: true,
    },
    {
      id: 'unit-kemoterapi',
      code: 'KEMO',
      name: 'Kemoterapi',
      division: 'Layanan Khusus',
      active: true,
    },
  ];

  const hierarchy = buildUnitHierarchy(customMaster);
  const komite = hierarchy.find((g) => g.parentUnit === 'Komite');
  const nursing = hierarchy.find((g) => g.parentUnit === 'Nursing');
  const custom = hierarchy.find((g) => g.parentUnit === 'Layanan Khusus');

  assert.ok(komite, 'Komite parent unit must exist');
  assert.ok(
    komite.subUnits.some((u) => u.name === 'QR') && komite.subUnits.some((u) => u.name === 'PPI'),
    'Komite must contain QR and PPI sub-units'
  );

  assert.ok(nursing, 'Nursing parent unit must exist');
  for (const expectedSub of [
    'CSSD',
    'Intensif',
    'Nursing Quality',
    'MMCK',
    'LDR',
    'IPD 8',
    'IPD 7',
    'IPD 5',
    'Hemodialisis',
    'Cathlab',
  ]) {
    assert.ok(
      nursing.subUnits.some((u) => u.name === expectedSub),
      `Nursing must contain sub-unit ${expectedSub}`
    );
  }

  assert.ok(custom, 'Custom parent unit added to Master Data Unit must appear dynamically');
  assert.deepEqual(
    custom.subUnits.map((u) => u.name),
    ['Endoskopi', 'Kemoterapi']
  );
});

test('Kadiv & Kadept Multi-Select Cascade: checking parent selects all sub-units, unchecking deselects all sub-units', () => {
  const hierarchy = buildUnitHierarchy(DEFAULT_MASTER_UNITS);
  const nursing = hierarchy.find((g) => g.parentUnit === 'Nursing')!;
  const nursingSubNames = nursing.subUnits.map((u) => u.name);

  // Check Nursing parent -> all 12 Nursing sub-units become selected
  const checkedRes = toggleParentUnitCascade([], 'Nursing', nursingSubNames);
  assert.equal(checkedRes.isNowSelected, true);
  assert.equal(checkedRes.nextSelected.length, nursingSubNames.length);
  for (const sub of nursingSubNames) {
    assert.ok(checkedRes.nextSelected.includes(sub));
  }
  assert.deepEqual(getParentUnitSelectionState(checkedRes.nextSelected, nursingSubNames), {
    checked: true,
    indeterminate: false,
    selectedCount: nursingSubNames.length,
    totalCount: nursingSubNames.length,
  });

  // Uncheck a single sub-unit -> parent becomes indeterminate
  const partial = toggleSubUnitSelection(checkedRes.nextSelected, 'CSSD');
  assert.equal(partial.includes('CSSD'), false);
  const partialState = getParentUnitSelectionState(partial, nursingSubNames);
  assert.equal(partialState.checked, false);
  assert.equal(partialState.indeterminate, true);

  // Clicking parent while indeterminate selects all sub-units again
  const rechecked = toggleParentUnitCascade(partial, 'Nursing', nursingSubNames);
  assert.equal(rechecked.isNowSelected, true);
  assert.equal(rechecked.nextSelected.length, nursingSubNames.length);

  // Uncheck Nursing parent when fully checked -> all Nursing sub-units removed
  const uncheckedRes = toggleParentUnitCascade(rechecked.nextSelected, 'Nursing', nursingSubNames);
  assert.equal(uncheckedRes.isNowSelected, false);
  assert.deepEqual(uncheckedRes.nextSelected, []);
});

test('Kanit Hierarchy Payload: records parent_unit whether parent unit or specific sub-unit is selected across all parent units', () => {
  // 1. Selecting a single sub-unit under Nursing (e.g. CSSD) records parent_unit = "Nursing"
  const kanitCssd = buildAccountUnitHierarchyPayload({
    role: 'kanit',
    primaryUnit: 'CSSD',
    selectedUnits: ['CSSD'],
    masterUnits: DEFAULT_MASTER_UNITS,
  });
  assert.equal(kanitCssd.unit, 'CSSD');
  assert.equal(kanitCssd.parent_unit, 'Nursing');
  assert.deepEqual(kanitCssd.parentUnits, ['Nursing']);
  assert.deepEqual(kanitCssd.managedUnits, ['CSSD']);

  // 2. Selecting specific sub-units under Komite (QR, PPI) records parent_unit = "Komite"
  const kanitKomite = buildAccountUnitHierarchyPayload({
    role: 'kanit',
    primaryUnit: 'QR',
    selectedUnits: ['QR', 'PPI'],
    masterUnits: DEFAULT_MASTER_UNITS,
  });
  assert.equal(kanitKomite.unit, 'QR');
  assert.equal(kanitKomite.parent_unit, 'Komite');
  assert.deepEqual(kanitKomite.parentUnits, ['Komite']);

  // 3. Selecting entire Nursing parent unit for Kanit records parent_unit = "Nursing" + all sub-units
  const nursingSubs = buildUnitHierarchy(DEFAULT_MASTER_UNITS)
    .find((g) => g.parentUnit === 'Nursing')!
    .subUnits.map((u) => u.name);
  const kanitAllNursing = buildAccountUnitHierarchyPayload({
    role: 'kanit',
    primaryUnit: 'IGD',
    selectedUnits: nursingSubs,
    explicitParentUnit: 'Nursing',
    masterUnits: DEFAULT_MASTER_UNITS,
  });
  assert.equal(kanitAllNursing.parent_unit, 'Nursing');
  assert.equal(kanitAllNursing.managedUnits.length, nursingSubs.length);

  // 4. Works dynamically for Ancillary, Medical, Management, and custom parent units
  assert.equal(resolveParentUnitForUnit('Farmasi', DEFAULT_MASTER_UNITS), 'Ancillary');
  assert.equal(resolveParentUnitForUnit('OPD', DEFAULT_MASTER_UNITS), 'Medical');
  assert.equal(resolveParentUnitForUnit('FMS & GA', DEFAULT_MASTER_UNITS), 'Management');
  assert.equal(resolveParentUnitForUnit('Nursing', DEFAULT_MASTER_UNITS), 'Nursing');
});

test('Review Dokumen modal keeps template buttons and mandatory upload removed while restoring Tanggal Review & Revisi bar (without delete), 3 radios, and revision guidance text', () => {
  const reviewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReviewDokumenView.tsx'),
    'utf8'
  );
  assert.ok(
    reviewSrc.includes('setReviewDate') && reviewSrc.includes('setRevisionLabel'),
    'Tanggal Review & Revisi bar must be present in Review modal'
  );
  assert.equal(
    reviewSrc.includes('Upload Hasil Formulir Review Dokumen (PDF / DOCX)'),
    false,
    'Mandatory upload block in Review modal must be removed'
  );
  assert.equal(
    reviewSrc.includes('Lampirkan Formulir PDF Terisi'),
    false,
    'Lampirkan Formulir PDF Terisi button in Review modal must be removed'
  );
  assert.ok(
    reviewSrc.includes('Dokumen masih berlaku/sesuai dengan regulasi') &&
      reviewSrc.includes('Dokumen sudah lebih dari 3 tahun') &&
      reviewSrc.includes('Dokumen ada perubahan pada ... (tulis perubahan dokumen)'),
    'All 3 radio button options must remain intact'
  );
  assert.ok(
    reviewSrc.includes('Silakan input dokumen revisi di Document Management setelah disetujui oleh QR'),
    'Revision guidance text must be present for perlu_revisi option'
  );
});

test('Part A: Kanit parent toggle NEVER cascades all sub-units; Kadep/Kadiv cascades properly; unassigned group is Admin-QR only', async () => {
  const {
    UNASSIGNED_PARENT_UNIT_LABEL,
    buildAutoJobTitle,
    formatAccountScopeSummary,
    hasIncompleteAccountUnitScope,
    toggleParentUnitForRole,
  } = await import('./unitHierarchy');

  const hierarchy = buildUnitHierarchy(DEFAULT_MASTER_UNITS);
  const nursingSubs = hierarchy.find((g) => g.parentUnit === 'Nursing')!.subUnits.map((u) => u.name);

  // Kanit clicking Nursing parent MUST NOT auto-select all sub-units
  const kanitParentClick = toggleParentUnitForRole('kanit', ['IPD 7'], 'Nursing', nursingSubs);
  assert.equal(kanitParentClick.didCascade, false);
  assert.deepEqual(kanitParentClick.nextSelected, ['IPD 7']);

  // Kadep clicking Nursing parent selects all Nursing sub-units
  const kadepParentClick = toggleParentUnitForRole('kadep', [], 'Nursing', nursingSubs);
  assert.equal(kadepParentClick.didCascade, true);
  assert.equal(kadepParentClick.nextSelected.length, nursingSubs.length);

  // Unassigned unit (no division) appears ONLY when includeUnassignedGroup is true (Admin QR)
  const masterWithOrphan: UnitMasterEntry[] = [
    ...DEFAULT_MASTER_UNITS,
    { id: 'unit-orphan', code: 'ORP', name: 'Unit Khusus Baru', active: true },
  ];
  const nonAdminTree = buildUnitHierarchy(masterWithOrphan, { includeUnassignedGroup: false });
  assert.equal(
    nonAdminTree.some((g) => g.parentUnit === UNASSIGNED_PARENT_UNIT_LABEL),
    false,
    'Non-Admin hierarchy must not display Belum ada unit induk'
  );
  const adminTree = buildUnitHierarchy(masterWithOrphan, { includeUnassignedGroup: true });
  const unassignedGroup = adminTree.find((g) => g.parentUnit === UNASSIGNED_PARENT_UNIT_LABEL);
  assert.ok(unassignedGroup, 'Admin QR hierarchy must place orphan units in Belum ada unit induk');
  assert.deepEqual(unassignedGroup.subUnits.map((u) => u.name), ['Unit Khusus Baru']);
  assert.equal(
    resolveParentUnitForUnit('Unit Khusus Baru', masterWithOrphan),
    undefined,
    'System must never guess a parent unit for an unassigned unit'
  );

  // Legacy incomplete account detection -> "Lengkapi unit" badge
  assert.equal(
    hasIncompleteAccountUnitScope(
      {
        id: 'u-legacy',
        name: 'Legacy Kanit',
        email: 'legacy@mayapadahospital.com',
        password: '',
        role: 'kanit',
        positionLevel: 'kanit',
        title: 'Kanit',
        unit: 'IGD',
        active: true,
        createdAt: '2024-01-01',
      },
      DEFAULT_MASTER_UNITS
    ),
    true,
    'Legacy Kanit without managedUnits must be flagged for Lengkapi unit'
  );
  assert.equal(
    hasIncompleteAccountUnitScope(
      {
        id: 'u-complete',
        name: 'Kanit IPD 7',
        email: 'ipd7@mayapadahospital.com',
        password: '',
        role: 'kanit',
        positionLevel: 'kanit',
        title: 'Kanit IPD 7',
        unit: 'IPD 7',
        parent_unit: 'Nursing',
        managedUnits: ['IPD 7'],
        active: true,
        createdAt: '2026-01-01',
      },
      DEFAULT_MASTER_UNITS
    ),
    false,
    'Complete Kanit account must not be flagged'
  );

  // Auto job title & Audit Log scope formatting
  assert.equal(buildAutoJobTitle({ role: 'kanit', primaryUnit: 'IPD 7', parentUnit: 'Nursing' }), 'Kanit IPD 7');
  assert.equal(buildAutoJobTitle({ role: 'kadep', primaryUnit: 'IGD', parentUnit: 'Nursing' }), 'Kadept Nursing');
  assert.equal(buildAutoJobTitle({ role: 'kadiv', primaryUnit: 'Farmasi', parentUnit: 'Ancillary' }), 'Kadiv Ancillary');
  assert.equal(formatAccountScopeSummary({ role: 'admin_qr', unit: 'QR' }), 'Seluruh unit');
  assert.ok(
    formatAccountScopeSummary({
      role: 'kanit',
      unit: 'IPD 7',
      parent_unit: 'Nursing',
      managedUnits: ['IPD 7'],
    }).includes('Unit Induk: Nursing')
  );

  // Zero technical jargon in account form UI
  const selectorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/HierarchicalUnitSelector.tsx'),
    'utf8'
  );
  const accountsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AccountsView.tsx'),
    'utf8'
  );
  assert.equal(selectorSrc.includes('parent_unit'), false, 'HierarchicalUnitSelector must not render parent_unit jargon');
  assert.equal(accountsSrc.includes('5 Role Terpisah'), false, 'AccountsView form must not render (5 Role Terpisah)');
  assert.ok(accountsSrc.includes('Simpan & Buat Akun'), 'Submit button must read Simpan & Buat Akun');
  assert.ok(accountsSrc.includes('Lengkapi unit'), 'Legacy incomplete badge must read Lengkapi unit');
});

test('Part B: Stage 7 socialization strictly scopes per unit, sorts by urgency, and groups per unit without "Unit" prefix', async () => {
  const { getStage7UrgencyRank } = await import('./unitHierarchy');
  const { isDocumentInStage7Scope, buildStage7PerUnitSummary } = await import('./documentLogic');

  // Urgency order: belum_diisi < menunggu_kelengkapan < dalam_proses < lengkap < selesai
  assert.ok(getStage7UrgencyRank('belum_diisi') < getStage7UrgencyRank('menunggu_kelengkapan'));
  assert.ok(getStage7UrgencyRank('menunggu_kelengkapan') < getStage7UrgencyRank('dalam_proses'));
  assert.ok(getStage7UrgencyRank('dalam_proses') < getStage7UrgencyRank('lengkap'));
  assert.ok(getStage7UrgencyRank('lengkap') < getStage7UrgencyRank('selesai'));

  const nursingSubs = buildUnitHierarchy(DEFAULT_MASTER_UNITS)
    .find((g) => g.parentUnit === 'Nursing')!
    .subUnits.map((u) => u.name);

  const kanitIpd7 = {
    id: 'u-ipd7',
    name: 'Ns. IPD 7',
    email: 'ipd7@mayapadahospital.com',
    password: '',
    role: 'kanit' as const,
    positionLevel: 'kanit' as const,
    title: 'Kanit IPD 7',
    unit: 'IPD 7',
    parent_unit: 'Nursing',
    managedUnits: ['IPD 7'],
    active: true,
    createdAt: '2026-01-01',
  };
  const kadeptNursing = {
    ...kanitIpd7,
    id: 'u-kadept-nursing',
    role: 'kadep' as const,
    positionLevel: 'kadept' as const,
    title: 'Kadept Nursing',
    unit: 'IGD',
    managedUnits: nursingSubs,
  };
  const adminQr = {
    ...kanitIpd7,
    id: 'u-admin',
    role: 'admin_qr' as const,
    positionLevel: 'admin_qr' as const,
    title: 'Admin QR',
    unit: 'QR',
    managedUnits: undefined,
  };

  const makeSocDoc = (id: string, unit: string, ccUnits?: string[]) =>
    ({
      id,
      docNumber: `SPO/${unit}/001`,
      title: `SPO ${unit}`,
      category: 'SPO',
      unit,
      ccUnits,
      version: 'v1.0',
      inputType: 'upload',
      description: '',
      tags: [],
      stage: 'evaluation',
      socializationStatus: 'menunggu_sosialisasi',
      createdBy: 'Admin',
      effectiveDate: '2026-05-01',
      expiryDate: '2029-05-01',
      createdAt: '2026-05-01',
      history: [],
    }) as any;

  const docIpd7 = makeSocDoc('d-ipd7', 'IPD 7');
  const docCathlab = makeSocDoc('d-cathlab', 'Cathlab', ['IPD 7']);
  const docMedical = makeSocDoc('d-opd', 'OPD', ['IGD', 'IPD 7']);

  // Kanit IPD 7 sees ONLY IPD 7 (not Cathlab, not OPD even if ccUnits mentions IPD 7)
  assert.equal(isDocumentInStage7Scope(kanitIpd7, docIpd7, DEFAULT_MASTER_UNITS), true);
  assert.equal(isDocumentInStage7Scope(kanitIpd7, docCathlab, DEFAULT_MASTER_UNITS), false);
  assert.equal(isDocumentInStage7Scope(kanitIpd7, docMedical, DEFAULT_MASTER_UNITS), false);

  // Kadept Nursing sees IPD 7 and Cathlab, NEVER Medical (OPD)
  assert.equal(isDocumentInStage7Scope(kadeptNursing, docIpd7, DEFAULT_MASTER_UNITS), true);
  assert.equal(isDocumentInStage7Scope(kadeptNursing, docCathlab, DEFAULT_MASTER_UNITS), true);
  assert.equal(isDocumentInStage7Scope(kadeptNursing, docMedical, DEFAULT_MASTER_UNITS), false);

  // Admin QR sees all units + gets per-unit breakdown summary
  assert.equal(isDocumentInStage7Scope(adminQr, docIpd7, DEFAULT_MASTER_UNITS), true);
  assert.equal(isDocumentInStage7Scope(adminQr, docMedical, DEFAULT_MASTER_UNITS), true);

  const summary = buildStage7PerUnitSummary([docIpd7, docCathlab, docMedical], []);
  assert.equal(summary.length, 3);
  assert.ok(summary.every((s) => !s.unit.startsWith('Unit ')));
});

test('Medical sub-units (Medis, IPD, OPD, Critical, MCU): distinct from Nursing IPD 5/7/8, Kadept auto-scope, disambiguated labels, and Files Per Unit', async () => {
  const {
    areUnitsEquivalent,
    buildFilesDivisionSections,
    formatUnitWithParentLabel,
    mergeCanonicalMasterUnits,
  } = await import('../data/masterData');
  const {
    buildAccountUnitHierarchyPayload,
    buildUniqueMasterUnitId,
    getEffectiveUserUnits,
    isDuplicateUnitInParent,
    toggleParentUnitForRole,
  } = await import('./unitHierarchy');
  const {
    buildUnitBreakdownChartData,
    getAllowedInputUnits,
    isUnitInRoleScope,
  } = await import('./documentLogic');

  // 1. Medical has Medis (preserved) + IPD, OPD, Critical, MCU (5 units total)
  const groups = buildUnitHierarchy(DEFAULT_MASTER_UNITS);
  const medicalGroup = groups.find((g) => g.parentUnit === 'Medical');
  assert.ok(medicalGroup, 'Medical parent group must exist');
  const medicalSubNames = medicalGroup.subUnits.map((u) => u.name);
  assert.deepEqual(medicalSubNames, ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']);

  // Nursing still has IPD 5, IPD 7, IPD 8 and IPD (Medical) is NOT equivalent to Medis or IPD 5/7/8
  const nursingGroup = groups.find((g) => g.parentUnit === 'Nursing');
  assert.ok(nursingGroup, 'Nursing parent group must exist');
  const nursingSubNames = nursingGroup.subUnits.map((u) => u.name);
  assert.ok(nursingSubNames.includes('IPD 5'));
  assert.ok(nursingSubNames.includes('IPD 7'));
  assert.ok(nursingSubNames.includes('IPD 8'));
  assert.equal(areUnitsEquivalent('IPD', 'Medis', DEFAULT_MASTER_UNITS), false);
  assert.equal(areUnitsEquivalent('IPD', 'IPD 7', DEFAULT_MASTER_UNITS), false);

  // 2. Kadept checking Medical gets all 5 units; Kanit picking OPD records under Medical only
  const kadepToggle = toggleParentUnitForRole('kadep', [], 'Medical', medicalSubNames);
  assert.equal(kadepToggle.didCascade, true);
  assert.deepEqual(kadepToggle.nextSelected, ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']);

  const kanitOpdPayload = buildAccountUnitHierarchyPayload({
    role: 'kanit',
    primaryUnit: 'OPD',
    selectedUnits: ['OPD'],
    masterUnits: DEFAULT_MASTER_UNITS,
  });
  assert.equal(kanitOpdPayload.unit, 'OPD');
  assert.equal(kanitOpdPayload.parent_unit, 'Medical');
  assert.deepEqual(kanitOpdPayload.managedUnits, ['OPD']);

  // 3. Existing Kadept/Kadiv with Medical scope auto-includes IPD, OPD, Critical, MCU; Kanit Medis & Kadept Nursing untouched
  const legacyMedicalKadept = {
    id: 'u-kadep-medis',
    name: 'dr. Kadept Medis',
    email: 'kadept.medis@mayapadahospital.com',
    password: '',
    role: 'kadep' as const,
    positionLevel: 'kadept' as const,
    title: 'Kadept Medical',
    unit: 'Medis',
    parent_unit: 'Medical',
    managedUnits: ['Medis'],
    active: true,
    createdAt: '2025-01-01',
  };
  const effectiveMedUnits = getEffectiveUserUnits(legacyMedicalKadept, DEFAULT_MASTER_UNITS);
  for (const expected of ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']) {
    assert.ok(effectiveMedUnits.includes(expected), `Medical Kadept must auto-include ${expected}`);
    assert.equal(isUnitInRoleScope(legacyMedicalKadept, expected, DEFAULT_MASTER_UNITS), true);
  }
  const allowedInputMed = getAllowedInputUnits(legacyMedicalKadept, undefined, DEFAULT_MASTER_UNITS);
  assert.ok(allowedInputMed.includes('MCU'));
  assert.equal(isUnitInRoleScope(legacyMedicalKadept, 'IPD 7', DEFAULT_MASTER_UNITS), false);

  const kanitMedisOnly = {
    ...legacyMedicalKadept,
    id: 'u-kanit-medis',
    role: 'kanit' as const,
    positionLevel: 'kanit' as const,
    title: 'Kanit Medis',
  };
  assert.deepEqual(getEffectiveUserUnits(kanitMedisOnly, DEFAULT_MASTER_UNITS), ['Medis']);
  assert.equal(isUnitInRoleScope(kanitMedisOnly, 'IPD', DEFAULT_MASTER_UNITS), false);

  // 4. Flat cross-parent disambiguation labels & 0-doc units in Dashboard breakdown
  assert.equal(formatUnitWithParentLabel('IPD', DEFAULT_MASTER_UNITS), 'IPD (Medical)');
  assert.equal(formatUnitWithParentLabel('IPD 7', DEFAULT_MASTER_UNITS), 'IPD 7 (Nursing)');

  const chartRows = buildUnitBreakdownChartData([], new Date('2026-05-01T05:00:00.000Z'), undefined, DEFAULT_MASTER_UNITS);
  const ipdRow = chartRows.find((r) => r.unit === 'IPD' && r.parentUnit === 'Medical');
  const ipd7Row = chartRows.find((r) => r.unit === 'IPD 7' && r.parentUnit === 'Nursing');
  const mcuRow = chartRows.find((r) => r.unit === 'MCU' && r.parentUnit === 'Medical');
  assert.equal(ipdRow?.displayLabel, 'IPD (Medical)');
  assert.equal(ipdRow?.total, 0);
  assert.equal(ipd7Row?.displayLabel, 'IPD 7 (Nursing)');
  assert.equal(mcuRow?.displayLabel, 'MCU (Medical)');

  // 5. Duplicate unit name rejected within same parent, ALLOWED under different parent, preserved across merge
  assert.equal(isDuplicateUnitInParent(DEFAULT_MASTER_UNITS, '  ipd ', 'Medical'), true);
  assert.equal(isDuplicateUnitInParent(DEFAULT_MASTER_UNITS, 'IPD', 'Nursing'), false);

  const customUnit1 = {
    id: buildUniqueMasterUnitId('Nursing', 'Poli Khusus', DEFAULT_MASTER_UNITS),
    name: 'Poli Khusus',
    code: 'PK',
    division: 'Nursing',
    active: true,
  };
  const withCustom1 = [...DEFAULT_MASTER_UNITS, customUnit1];
  const customUnit2 = {
    id: buildUniqueMasterUnitId('Pelayanan Baru', 'Poli Khusus', withCustom1),
    name: 'Poli Khusus',
    code: 'PK',
    division: 'Pelayanan Baru',
    active: true,
  };
  assert.notEqual(customUnit1.id, customUnit2.id, 'Same unit name under different parents must get unique IDs');
  const merged = mergeCanonicalMasterUnits(withCustom1, [customUnit2]);
  assert.equal(
    merged.filter((u) => u.name === 'Poli Khusus').length,
    2,
    'Both same-name units under different parents must coexist after Firestore merge'
  );

  // 6. Files (Per Unit) shows all 5 Medical units AND dynamically includes custom units & new custom parent divisions
  const fileSections = buildFilesDivisionSections([], merged);
  const medSection = fileSections.find((s) => s.id === 'Medical');
  assert.deepEqual(
    medSection?.slots.map((s) => s.displayName),
    ['Medis', 'IPD', 'OPD', 'Critical', 'MCU']
  );
  const nursingSection = fileSections.find((s) => s.id === 'Nursing');
  assert.ok(
    nursingSection?.slots.some((s) => s.primaryUnit === 'Poli Khusus'),
    'Newly added unit under Nursing must appear inside Nursing folder section'
  );
  const customParentSection = fileSections.find((s) => s.id === 'Pelayanan Baru');
  assert.ok(
    customParentSection?.slots.some((s) => s.primaryUnit === 'Poli Khusus'),
    'Unit under newly created parent division must appear under its own parent section'
  );

  // 7. "+ Tambah Unit" UI order (Pilih Semua, Hapus Semua, + Tambah Unit), Admin QR gate, and "+ Buat unit induk baru"
  const selectorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/HierarchicalUnitSelector.tsx'),
    'utf8'
  );
  const idxPilihSemua = selectorSrc.indexOf('Pilih Semua');
  const idxHapusSemua = selectorSrc.indexOf('Hapus Semua');
  const idxTambahUnit = selectorSrc.indexOf('<span>Tambah Unit</span>');
  assert.ok(idxPilihSemua > 0 && idxHapusSemua > idxPilihSemua && idxTambahUnit > idxHapusSemua);
  assert.ok(selectorSrc.includes('canAddUnit && onQuickAddUnit'));
  assert.ok(selectorSrc.includes('+ Buat unit induk baru'));
});


