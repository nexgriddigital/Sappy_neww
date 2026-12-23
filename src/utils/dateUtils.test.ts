import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextSequenceNumber,
  isTimestampNewer,
  parseTimestampMs,
  shouldIgnoreBroadcastMessage,
  toLocalDateString,
  toLocalMonthString,
} from './dateUtils';

test('toLocalDateString and toLocalMonthString use local calendar date without UTC shift', () => {
  const localFirstOfMonth = new Date(2026, 11, 1, 0, 15, 0); // Dec 1, 2026 00:15 local
  assert.equal(toLocalDateString(localFirstOfMonth), '2026-12-01');
  assert.equal(toLocalMonthString(localFirstOfMonth), '2026-12');

  const localNewYear = new Date(2026, 0, 1, 0, 5, 0); // Jan 1, 2026 00:05 local
  assert.equal(toLocalDateString(localNewYear), '2026-01-01');
});

test('parseTimestampMs and isTimestampNewer handle Z vs +00:00 identically', () => {
  const zFormat = '2026-11-25T10:00:54.844Z';
  const offsetFormat = '2026-11-25T10:00:54.844+00:00';
  assert.equal(parseTimestampMs(zFormat), parseTimestampMs(offsetFormat));
  assert.equal(isTimestampNewer(zFormat, offsetFormat), false);
  assert.equal(isTimestampNewer(offsetFormat, zFormat), false);
  assert.equal(isTimestampNewer('2026-11-25T10:00:55.000Z', offsetFormat), true);
  assert.equal(isTimestampNewer(undefined, offsetFormat), false);
  assert.equal(isTimestampNewer('invalid-date', offsetFormat), false);
  assert.equal(isTimestampNewer(zFormat, undefined), true);
});

test('getNextSequenceNumber finds max numeric suffix instead of using array length', () => {
  assert.equal(getNextSequenceNumber([], 'INV-2026-'), 1);
  assert.equal(
    getNextSequenceNumber(['INV-2026-0001', 'INV-2026-0004', 'INV-2025-0099'], 'INV-2026-'),
    5
  );
  assert.equal(
    getNextSequenceNumber(['RCPT-PAY-0010', 'RCPT-EXT-0020', 'RCPT-PAY-0002'], 'RCPT-PAY-'),
    11
  );
});

test('shouldIgnoreBroadcastMessage suppresses self-echoes only', () => {
  assert.equal(shouldIgnoreBroadcastMessage('abc123', 'abc123'), true);
  assert.equal(shouldIgnoreBroadcastMessage('other456', 'abc123'), false);
  assert.equal(shouldIgnoreBroadcastMessage(undefined, 'abc123'), false);
});
