/**
 * Formats a Date into YYYY-MM-DD using the user's LOCAL calendar date
 * (avoiding UTC shifts from `.toISOString().slice(0, 10)` in UTC+ timezones like EAT UTC+3).
 */
export function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Date into YYYY-MM using the user's LOCAL calendar month.
 */
export function toLocalMonthString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Converts an ISO timestamp string (e.g. `...Z` or `...+00:00`) into epoch milliseconds.
 * Returns 0 for missing or invalid values so numeric comparisons never fail due to
 * ASCII differences between `Z` (90) and `+` (43).
 */
export function parseTimestampMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Returns true if the local ISO timestamp represents a strictly newer instant than the remote one.
 */
export function isTimestampNewer(localIso?: string | null, remoteIso?: string | null): boolean {
  const localMs = parseTimestampMs(localIso);
  if (localMs === 0) return false;
  const remoteMs = parseTimestampMs(remoteIso);
  return localMs > remoteMs;
}

/**
 * Computes the next sequential invoice or receipt number by inspecting existing formatted numbers
 * (e.g. `INV-2026-0004` -> 5) rather than relying on `array.length + 1`, preventing duplicates.
 */
export function getNextSequenceNumber(existingNumbers: Array<string | undefined | null>, prefix: string): number {
  let maxSeq = 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}(\\d+)$`);

  for (const raw of existingNumbers) {
    if (!raw || typeof raw !== 'string') continue;
    const match = raw.trim().match(pattern);
    if (!match) continue;
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num > maxSeq) {
      maxSeq = num;
    }
  }

  return maxSeq + 1;
}

/**
 * Determines whether an incoming BroadcastChannel payload should be ignored as a self-echo.
 */
export function shouldIgnoreBroadcastMessage(
  msgSenderId: unknown,
  currentInstanceId: string
): boolean {
  return typeof msgSenderId === 'string' && msgSenderId.length > 0 && msgSenderId === currentInstanceId;
}
