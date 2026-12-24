import { Product } from '../types/pos.ts';
import { getNextSequenceNumber } from './dateUtils.ts';

export type DuplicateField = 'sku' | 'barcode' | 'name';

export interface DuplicateProductConflict {
  field: DuplicateField;
  match: Product;
  message: string;
}

export interface DuplicateFieldMap {
  sku?: Product;
  barcode?: Product;
  name?: Product;
}

export interface BulkRowStatus {
  kind: 'new' | 'update' | 'duplicate_in_file' | 'duplicate_name' | 'code_conflict';
  field?: DuplicateField;
  reason?: string;
  matchedProduct?: Product;
}

export interface BulkDuplicateAnalysis {
  rowStatuses: Map<string, BulkRowStatus>;
  blockedIds: Set<string>;
  duplicateCount: number;
  updateCount: number;
  newCount: number;
}

export function normalizeProductName(value?: string | null): string {
  if (!value || typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeProductCode(value?: string | null): string {
  if (!value || typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

export function generateUniqueSku(
  existingProducts: Array<{ sku?: string | null }>,
  prefix = 'STN-',
  pad = 4
): string {
  const taken = new Set(
    existingProducts
      .map((p) => normalizeProductCode(p.sku))
      .filter((code) => code.length > 0)
  );
  let seq = getNextSequenceNumber(
    existingProducts.map((p) => p.sku),
    prefix
  );
  let candidate = `${prefix}${String(seq).padStart(pad, '0')}`;
  while (taken.has(candidate.toLowerCase())) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(pad, '0')}`;
  }
  return candidate;
}

export function generateUniqueBarcode(
  existingProducts: Array<{ barcode?: string | null }>,
  prefix = '890123',
  pad = 6
): string {
  const taken = new Set(
    existingProducts
      .map((p) => normalizeProductCode(p.barcode))
      .filter((code) => code.length > 0)
  );
  let seq = getNextSequenceNumber(
    existingProducts.map((p) => p.barcode),
    prefix
  );
  let candidate = `${prefix}${String(seq).padStart(pad, '0')}`;
  while (taken.has(candidate.toLowerCase())) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(pad, '0')}`;
  }
  return candidate;
}

function buildConflictMessage(field: DuplicateField, match: Product): string {
  if (field === 'sku') {
    return `Duplicate SKU: "${match.sku}" is already assigned to "${match.name}".`;
  }
  if (field === 'barcode') {
    return `Duplicate barcode: "${match.barcode}" is already assigned to "${match.name}" (${match.sku}).`;
  }
  return `Duplicate item name: "${match.name}" already exists (SKU: ${match.sku}).`;
}

export function findAllDuplicateFields(
  existingProducts: Product[],
  candidate: { id?: string; name?: string; sku?: string; barcode?: string },
  options?: {
    excludeId?: string;
    onlyChangedAgainst?: Product;
  }
): DuplicateFieldMap {
  const conflicts: DuplicateFieldMap = {};
  const excludeId = options?.excludeId ?? candidate.id;
  const baseline = options?.onlyChangedAgainst;

  const normSku = normalizeProductCode(candidate.sku);
  const normBarcode = normalizeProductCode(candidate.barcode);
  const normName = normalizeProductName(candidate.name);

  const checkSku = normSku.length > 0 && (!baseline || normSku !== normalizeProductCode(baseline.sku));
  const checkBarcode =
    normBarcode.length > 0 && (!baseline || normBarcode !== normalizeProductCode(baseline.barcode));
  const checkName =
    normName.length > 0 && (!baseline || normName !== normalizeProductName(baseline.name));

  for (const existing of existingProducts) {
    if (!existing) continue;
    if (excludeId && existing.id === excludeId) continue;

    if (checkSku && !conflicts.sku && normalizeProductCode(existing.sku) === normSku) {
      conflicts.sku = existing;
    }
    if (
      checkBarcode &&
      !conflicts.barcode &&
      normalizeProductCode(existing.barcode) === normBarcode
    ) {
      conflicts.barcode = existing;
    }
    if (checkName && !conflicts.name && normalizeProductName(existing.name) === normName) {
      conflicts.name = existing;
    }

    if (
      (!checkSku || conflicts.sku) &&
      (!checkBarcode || conflicts.barcode) &&
      (!checkName || conflicts.name)
    ) {
      break;
    }
  }

  return conflicts;
}

export function findDuplicateProduct(
  existingProducts: Product[],
  candidate: { id?: string; name?: string; sku?: string; barcode?: string },
  options?: {
    excludeId?: string;
    onlyChangedAgainst?: Product;
  }
): DuplicateProductConflict | null {
  const fields = findAllDuplicateFields(existingProducts, candidate, options);
  if (fields.sku) {
    return { field: 'sku', match: fields.sku, message: buildConflictMessage('sku', fields.sku) };
  }
  if (fields.barcode) {
    return {
      field: 'barcode',
      match: fields.barcode,
      message: buildConflictMessage('barcode', fields.barcode),
    };
  }
  if (fields.name) {
    return { field: 'name', match: fields.name, message: buildConflictMessage('name', fields.name) };
  }
  return null;
}

export function analyzeBulkImportDuplicates(
  incomingProducts: Product[],
  existingProducts: Product[],
  mode: 'append' | 'replace'
): BulkDuplicateAnalysis {
  const rowStatuses = new Map<string, BulkRowStatus>();
  const blockedIds = new Set<string>();

  const seenSkus = new Map<string, Product>();
  const seenBarcodes = new Map<string, Product>();
  const seenNames = new Map<string, Product>();

  const existingBySku = new Map<string, Product>();
  const existingByBarcode = new Map<string, Product>();
  const existingByName = new Map<string, Product>();

  for (const p of existingProducts) {
    const s = normalizeProductCode(p.sku);
    const b = normalizeProductCode(p.barcode);
    const n = normalizeProductName(p.name);
    if (s && !existingBySku.has(s)) existingBySku.set(s, p);
    if (b && !existingByBarcode.has(b)) existingByBarcode.set(b, p);
    if (n && !existingByName.has(n)) existingByName.set(n, p);
  }

  let duplicateCount = 0;
  let updateCount = 0;
  let newCount = 0;

  for (const row of incomingProducts) {
    const normSku = normalizeProductCode(row.sku);
    const normBarcode = normalizeProductCode(row.barcode);
    const normName = normalizeProductName(row.name);

    // 1. Check duplicates within the uploaded batch itself
    const fileSkuDup = normSku ? seenSkus.get(normSku) : undefined;
    const fileBcDup = normBarcode ? seenBarcodes.get(normBarcode) : undefined;
    const fileNameDup = normName ? seenNames.get(normName) : undefined;

    if (fileSkuDup || fileBcDup || fileNameDup) {
      const field: DuplicateField = fileSkuDup ? 'sku' : fileBcDup ? 'barcode' : 'name';
      const first = (fileSkuDup || fileBcDup || fileNameDup)!;
      rowStatuses.set(row.id, {
        kind: 'duplicate_in_file',
        field,
        reason: `Duplicate ${field === 'name' ? 'item name' : field.toUpperCase()} in file (matches "${first.name}")`,
        matchedProduct: first,
      });
      blockedIds.add(row.id);
      duplicateCount += 1;
      continue;
    }

    if (normSku) seenSkus.set(normSku, row);
    if (normBarcode) seenBarcodes.set(normBarcode, row);
    if (normName) seenNames.set(normName, row);

    if (mode === 'replace') {
      rowStatuses.set(row.id, { kind: 'new' });
      newCount += 1;
      continue;
    }

    // 2. In append/merge mode, check against existing catalog
    const skuMatch = normSku ? existingBySku.get(normSku) : undefined;
    const bcMatch = normBarcode ? existingByBarcode.get(normBarcode) : undefined;
    const nameMatch = normName ? existingByName.get(normName) : undefined;

    if (skuMatch && bcMatch && skuMatch.id !== bcMatch.id) {
      rowStatuses.set(row.id, {
        kind: 'code_conflict',
        field: 'barcode',
        reason: `SKU matches "${skuMatch.name}" but barcode matches "${bcMatch.name}"`,
        matchedProduct: bcMatch,
      });
      blockedIds.add(row.id);
      duplicateCount += 1;
      continue;
    }

    const codeTarget = skuMatch || bcMatch;

    if (codeTarget) {
      if (nameMatch && nameMatch.id !== codeTarget.id) {
        rowStatuses.set(row.id, {
          kind: 'duplicate_name',
          field: 'name',
          reason: `Name already belongs to "${nameMatch.name}" (${nameMatch.sku})`,
          matchedProduct: nameMatch,
        });
        blockedIds.add(row.id);
        duplicateCount += 1;
        continue;
      }

      rowStatuses.set(row.id, {
        kind: 'update',
        field: skuMatch ? 'sku' : 'barcode',
        reason: `Updates existing item "${codeTarget.name}" (${codeTarget.sku})`,
        matchedProduct: codeTarget,
      });
      updateCount += 1;
      continue;
    }

    if (nameMatch) {
      rowStatuses.set(row.id, {
        kind: 'duplicate_name',
        field: 'name',
        reason: `Duplicate name: "${nameMatch.name}" already exists (${nameMatch.sku})`,
        matchedProduct: nameMatch,
      });
      blockedIds.add(row.id);
      duplicateCount += 1;
      continue;
    }

    rowStatuses.set(row.id, { kind: 'new' });
    newCount += 1;
  }

  return {
    rowStatuses,
    blockedIds,
    duplicateCount,
    updateCount,
    newCount,
  };
}
