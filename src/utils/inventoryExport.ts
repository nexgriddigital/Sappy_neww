import { Product } from '../types/pos.ts';
import { toLocalDateString } from './dateUtils.ts';

export type InventoryStockStatus = 'Out of Stock' | 'Below Reorder' | 'In Stock';

export interface InventoryExportOptions {
  thresholdMode?: 'item' | 'global';
  globalThreshold?: number;
}

export interface InventoryExportSummary {
  totalSkus: number;
  totalUnits: number;
  totalWholesaleValue: number;
  totalRetailValue: number;
  potentialProfit: number;
  marginPercent: number;
  outOfStockCount: number;
  belowReorderCount: number;
}

export interface InventoryExportRow {
  sku: string;
  barcode: string;
  name: string;
  category: string;
  stockLevel: number;
  unit: string;
  reorderThreshold: number;
  status: InventoryStockStatus;
  costPrice: number;
  sellingPrice: number;
  unitMargin: number;
  marginPercent: number;
  wholesaleValue: number;
  retailValue: number;
  description: string;
}

export interface InventoryExportDataset {
  headers: string[];
  rows: InventoryExportRow[];
  matrix: (string | number)[][];
  summary: InventoryExportSummary;
}

export const INVENTORY_EXPORT_HEADERS: string[] = [
  'SKU',
  'Barcode',
  'Product Name',
  'Category',
  'Stock Level',
  'Unit',
  'Reorder Threshold',
  'Status',
  'Cost Price',
  'Retail Price',
  'Unit Margin',
  'Margin %',
  'Wholesale Value',
  'Retail Value',
  'Description',
];

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round1(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function getEffectiveInventoryThreshold(
  product: Product,
  options?: InventoryExportOptions
): number {
  if (options?.thresholdMode === 'global') {
    return Math.max(1, Number(options.globalThreshold ?? 10) || 10);
  }
  return Number(product.reorderThreshold ?? product.lowStockThreshold ?? 5);
}

export function buildInventoryExportData(
  products: Product[],
  options?: InventoryExportOptions
): InventoryExportDataset {
  let totalUnits = 0;
  let totalWholesaleValue = 0;
  let totalRetailValue = 0;
  let outOfStockCount = 0;
  let belowReorderCount = 0;

  const rows: InventoryExportRow[] = products.map((product) => {
    const stockLevel = Number(product.stockLevel) || 0;
    const costPrice = Number(product.costPrice) || 0;
    const sellingPrice = Number(product.sellingPrice) || 0;
    const reorderThreshold = getEffectiveInventoryThreshold(product, options);

    let status: InventoryStockStatus = 'In Stock';
    if (stockLevel <= 0) {
      status = 'Out of Stock';
      outOfStockCount += 1;
      belowReorderCount += 1;
    } else if (stockLevel <= reorderThreshold) {
      status = 'Below Reorder';
      belowReorderCount += 1;
    }

    const unitMargin = round2(sellingPrice - costPrice);
    const marginPercent = sellingPrice > 0 ? round1(((sellingPrice - costPrice) / sellingPrice) * 100) : 0;
    const wholesaleValue = round2(stockLevel * costPrice);
    const retailValue = round2(stockLevel * sellingPrice);

    totalUnits += stockLevel;
    totalWholesaleValue += wholesaleValue;
    totalRetailValue += retailValue;

    return {
      sku: String(product.sku || ''),
      barcode: String(product.barcode || ''),
      name: String(product.name || ''),
      category: String(product.category || 'General'),
      stockLevel,
      unit: String(product.unit || 'pcs'),
      reorderThreshold,
      status,
      costPrice: round2(costPrice),
      sellingPrice: round2(sellingPrice),
      unitMargin,
      marginPercent,
      wholesaleValue,
      retailValue,
      description: String(product.description || ''),
    };
  });

  const roundedWholesale = round2(totalWholesaleValue);
  const roundedRetail = round2(totalRetailValue);
  const potentialProfit = round2(roundedRetail - roundedWholesale);
  const marginPercent = roundedRetail > 0 ? round1((potentialProfit / roundedRetail) * 100) : 0;

  const matrix: (string | number)[][] = rows.map((r) => [
    r.sku,
    r.barcode,
    r.name,
    r.category,
    r.stockLevel,
    r.unit,
    r.reorderThreshold,
    r.status,
    r.costPrice,
    r.sellingPrice,
    r.unitMargin,
    r.marginPercent,
    r.wholesaleValue,
    r.retailValue,
    r.description,
  ]);

  return {
    headers: INVENTORY_EXPORT_HEADERS,
    rows,
    matrix,
    summary: {
      totalSkus: products.length,
      totalUnits,
      totalWholesaleValue: roundedWholesale,
      totalRetailValue: roundedRetail,
      potentialProfit,
      marginPercent,
      outOfStockCount,
      belowReorderCount,
    },
  };
}

/**
 * Escapes a value for safe CSV export, guarding against spreadsheet formula injection
 * when string values begin with formula trigger characters.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);

  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeInventoryCsv(
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][]
): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildInventoryFilename(
  storeName: string | undefined,
  scopeLabel: 'Full_Inventory' | 'Filtered_Inventory',
  ext: 'xlsx' | 'csv' | 'pdf',
  date: Date = new Date()
): string {
  const safeStore = String(storeName || 'Sappy_Stationary')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Sappy_Stationary';
  return `${safeStore}_${scopeLabel}_${toLocalDateString(date)}.${ext}`;
}
