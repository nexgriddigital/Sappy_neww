/**
 * Formats a numeric currency amount with thousands separators and fixed decimals
 * (e.g. 232744.5 -> "232,744.50").
 */
export function formatMoney(value: number, decimals = 2): string {
  const num = Number.isFinite(value) ? value : 0;
  const normalized = Object.is(num, -0) ? 0 : num;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(normalized);
}

/**
 * Formats an integer or unit count with thousands separators
 * (e.g. 1870 -> "1,870").
 */
export function formatCount(value: number): string {
  const num = Number.isFinite(value) ? Math.round(value) : 0;
  const normalized = Object.is(num, -0) ? 0 : num;
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(normalized);
}
