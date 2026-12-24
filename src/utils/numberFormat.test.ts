import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, formatCount } from './numberFormat.ts';

test('formatMoney adds thousands separators and preserves fixed decimal places', () => {
  assert.equal(formatMoney(232744.5), '232,744.50');
  assert.equal(formatMoney(56088), '56,088.00');
  assert.equal(formatMoney(176656.5), '176,656.50');
  assert.equal(formatMoney(1234567.896), '1,234,567.90');
  assert.equal(formatMoney(0), '0.00');
  assert.equal(formatMoney(-0), '0.00');
  assert.equal(formatMoney(-1500.25), '-1,500.25');
  assert.equal(formatMoney(Number.NaN), '0.00');
});

test('formatCount adds thousands separators for integer unit counts', () => {
  assert.equal(formatCount(1870), '1,870');
  assert.equal(formatCount(204), '204');
  assert.equal(formatCount(1000000), '1,000,000');
  assert.equal(formatCount(-0), '0');
  assert.equal(formatCount(Number.POSITIVE_INFINITY), '0');
});
