import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeProductName,
  generateUniqueSku,
  generateUniqueBarcode,
  findDuplicateProduct,
  findAllDuplicateFields,
  analyzeBulkImportDuplicates,
} from './productValidation.ts';
import type { Product } from '../types/pos.ts';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: overrides.id ?? 'p1',
    sku: overrides.sku ?? 'STN-0001',
    barcode: overrides.barcode ?? '890123000001',
    name: overrides.name ?? 'Blue Ballpoint Pen',
    category: overrides.category ?? 'Writing & Pens',
    costPrice: overrides.costPrice ?? 5,
    sellingPrice: overrides.sellingPrice ?? 10,
    stockLevel: overrides.stockLevel ?? 10,
    lowStockThreshold: overrides.lowStockThreshold ?? 5,
    unit: overrides.unit ?? 'pcs',
  };
}

test('normalizeProductName trims, collapses internal spaces, and lowercases', () => {
  assert.equal(normalizeProductName('  Whiteboard   Marker\tBlack  '), 'whiteboard marker black');
  assert.equal(normalizeProductName(''), '');
});

test('findDuplicateProduct detects duplicate SKU, barcode, and name case-insensitively', () => {
  const catalog = [
    makeProduct({ id: 'p1', sku: 'STN-0010', barcode: '890123000010', name: 'Whiteboard Marker' }),
  ];

  assert.equal(
    findDuplicateProduct(catalog, { id: 'p2', sku: ' stn-0010 ', barcode: '999', name: 'Other' })?.field,
    'sku'
  );
  assert.equal(
    findDuplicateProduct(catalog, { id: 'p2', sku: 'STN-0099', barcode: '890123000010', name: 'Other' })?.field,
    'barcode'
  );
  assert.equal(
    findDuplicateProduct(catalog, { id: 'p2', sku: 'STN-0099', barcode: '999', name: '  whiteboard   marker ' })?.field,
    'name'
  );
  assert.equal(
    findDuplicateProduct(catalog, { id: 'p2', sku: 'STN-0099', barcode: '999', name: 'Unique Eraser' }),
    null
  );
});

test('findDuplicateProduct excludes self on edit and supports onlyChangedAgainst for pre-existing duplicates', () => {
  const p1 = makeProduct({ id: 'p1', sku: 'STN-0001', barcode: '111', name: 'Whiteboard Marker' });
  const p2 = makeProduct({ id: 'p2', sku: 'STN-0002', barcode: '222', name: 'Whiteboard Marker' });
  const p3 = makeProduct({ id: 'p3', sku: 'STN-0003', barcode: '333', name: 'Gel Pen' });
  const catalog = [p1, p2, p3];

  // Updating only stock/threshold on p1 should be allowed even though p2 already shares its name
  assert.equal(
    findDuplicateProduct(
      catalog,
      { id: p1.id, name: p1.name, sku: p1.sku, barcode: p1.barcode },
      { excludeId: p1.id, onlyChangedAgainst: p1 }
    ),
    null
  );

  // Renaming p1 to p3's name must still be rejected
  assert.equal(
    findDuplicateProduct(
      catalog,
      { ...p1, name: 'gel pen' },
      { excludeId: p1.id, onlyChangedAgainst: p1 }
    )?.field,
    'name'
  );

  // Checking all fields without onlyChangedAgainst reports duplicate name on p2
  const all = findAllDuplicateFields(catalog, { ...p1, sku: 'STN-0003' }, { excludeId: p1.id });
  assert.equal(all.sku?.id, 'p3');
  assert.equal(all.name?.id, 'p2');
});

test('generateUniqueSku and generateUniqueBarcode advance past max sequence and collisions', () => {
  const catalog = [
    makeProduct({ id: 'p1', sku: 'STN-0001', barcode: '890123000001' }),
    makeProduct({ id: 'p2', sku: 'STN-0105', barcode: '890123000250' }),
  ];

  assert.equal(generateUniqueSku(catalog), 'STN-0106');
  assert.equal(generateUniqueBarcode(catalog), '890123000251');
});

test('analyzeBulkImportDuplicates blocks intra-file duplicates and name conflicts while allowing SKU updates', () => {
  const existing = [
    makeProduct({ id: 'e1', sku: 'STN-0001', barcode: '111', name: 'Notebook A4' }),
    makeProduct({ id: 'e2', sku: 'STN-0002', barcode: '222', name: 'Stapler Mini' }),
  ];

  const batch = [
    makeProduct({ id: 'b1', sku: 'STN-0001', barcode: '111', name: 'Notebook A4' }), // safe update
    makeProduct({ id: 'b2', sku: 'STN-0099', barcode: '999', name: 'notebook   a4' }), // duplicate in file
    makeProduct({ id: 'b3', sku: 'STN-0050', barcode: '555', name: 'stapler mini' }), // duplicate name vs existing
    makeProduct({ id: 'b4', sku: 'STN-0002', barcode: '111', name: 'Bad Mix' }), // sku=e2, bc=e1
    makeProduct({ id: 'b5', sku: 'STN-0100', barcode: '777', name: 'Brand New Item' }), // new
  ];

  const analysis = analyzeBulkImportDuplicates(batch, existing, 'append');
  assert.equal(analysis.rowStatuses.get('b1')?.kind, 'update');
  assert.equal(analysis.rowStatuses.get('b2')?.kind, 'duplicate_in_file');
  assert.equal(analysis.rowStatuses.get('b3')?.kind, 'duplicate_name');
  assert.equal(analysis.rowStatuses.get('b4')?.kind, 'duplicate_in_file');
  assert.equal(analysis.rowStatuses.get('b5')?.kind, 'new');
  assert.equal(analysis.updateCount, 1);
  assert.equal(analysis.newCount, 1);
  assert.equal(analysis.duplicateCount, 3);
  assert.equal(analysis.blockedIds.size, 3);

  // Separate batch testing cross-product SKU vs barcode code_conflict against existing catalog
  const conflictAnalysis = analyzeBulkImportDuplicates(
    [makeProduct({ id: 'c1', sku: 'STN-0002', barcode: '111', name: 'Bad Mix' })],
    existing,
    'append'
  );
  assert.equal(conflictAnalysis.rowStatuses.get('c1')?.kind, 'code_conflict');
  assert.equal(conflictAnalysis.blockedIds.has('c1'), true);

  // Replace mode still blocks duplicate rows inside the same uploaded file
  const replaceAnalysis = analyzeBulkImportDuplicates(batch, existing, 'replace');
  assert.equal(replaceAnalysis.rowStatuses.get('b2')?.kind, 'duplicate_in_file');
  assert.equal(replaceAnalysis.blockedIds.has('b2'), true);
  assert.equal(replaceAnalysis.newCount, 3);
});
