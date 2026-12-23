import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInventoryExportData,
  buildInventoryFilename,
  escapeCsvCell,
  serializeInventoryCsv,
} from './inventoryExport.ts';
import type { Product } from '../types/pos.ts';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    sku: 'STN-0001',
    barcode: '890123000001',
    name: 'Ballpoint Pen, Blue',
    category: 'Writing & Pens',
    costPrice: 5,
    sellingPrice: 10,
    stockLevel: 0,
    lowStockThreshold: 5,
    reorderThreshold: 5,
    unit: 'pcs',
    description: 'Smooth "gel" ink',
  },
  {
    id: 'p2',
    sku: 'STN-0002',
    barcode: '890123000002',
    name: 'A4 Notebook',
    category: 'Paper & Notebooks',
    costPrice: 40,
    sellingPrice: 60,
    stockLevel: 4,
    lowStockThreshold: 6,
    reorderThreshold: 8,
    unit: 'pcs',
  },
  {
    id: 'p3',
    sku: 'STN-0003',
    barcode: '890123000003',
    name: 'Stapler Heavy Duty',
    category: 'Desk & Office',
    costPrice: 100,
    sellingPrice: 150,
    stockLevel: 12,
    lowStockThreshold: 3,
    unit: 'pcs',
  },
];

test('buildInventoryExportData computes stock statuses, margins, and totals accurately', () => {
  const dataset = buildInventoryExportData(sampleProducts, { thresholdMode: 'item' });

  assert.equal(dataset.summary.totalSkus, 3);
  assert.equal(dataset.summary.totalUnits, 16);
  assert.equal(dataset.summary.totalWholesaleValue, 1360);
  assert.equal(dataset.summary.totalRetailValue, 2040);
  assert.equal(dataset.summary.potentialProfit, 680);
  assert.equal(dataset.summary.marginPercent, 33.3);
  assert.equal(dataset.summary.outOfStockCount, 1);
  assert.equal(dataset.summary.belowReorderCount, 2);

  assert.equal(dataset.rows[0].status, 'Out of Stock');
  assert.equal(dataset.rows[0].marginPercent, 50);
  assert.equal(dataset.rows[1].status, 'Below Reorder');
  assert.equal(dataset.rows[1].reorderThreshold, 8);
  assert.equal(dataset.rows[2].status, 'In Stock');
  assert.equal(dataset.rows[2].reorderThreshold, 3);
});

test('buildInventoryExportData respects global reorder threshold mode', () => {
  const dataset = buildInventoryExportData(sampleProducts, {
    thresholdMode: 'global',
    globalThreshold: 12,
  });

  assert.equal(dataset.summary.outOfStockCount, 1);
  assert.equal(dataset.summary.belowReorderCount, 3);
  assert.equal(dataset.rows[2].status, 'Below Reorder');
  assert.equal(dataset.rows[2].reorderThreshold, 12);
});

test('escapeCsvCell and serializeInventoryCsv quote special chars and guard formulas', () => {
  assert.equal(escapeCsvCell('Ballpoint Pen, Blue'), '"Ballpoint Pen, Blue"');
  assert.equal(escapeCsvCell('Smooth "gel" ink'), '"Smooth ""gel"" ink"');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+100'), "'+100");
  assert.equal(escapeCsvCell(-5), '-5');

  const csv = serializeInventoryCsv(['SKU', 'Name'], [['STN-1', 'Pen, "Blue"']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(csv, '\uFEFFSKU,Name\r\nSTN-1,"Pen, ""Blue"""');
});

test('buildInventoryFilename formats store name, scope, local date, and extension', () => {
  const dt = new Date(2026, 11, 23, 23, 30);
  assert.equal(
    buildInventoryFilename('Sappy Stationary', 'Full_Inventory', 'xlsx', dt),
    'Sappy_Stationary_Full_Inventory_2026-12-23.xlsx'
  );
  assert.equal(
    buildInventoryFilename('Sappy / HQ', 'Filtered_Inventory', 'csv', dt),
    'Sappy_HQ_Filtered_Inventory_2026-12-23.csv'
  );
});
