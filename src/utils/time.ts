const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function nowIso(): string {
  return new Date().toISOString();
}

export function isValidIsoTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export function formatRelativeTime(
  isoString: string,
  referenceMs: number = Date.now(),
): string {
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return isoString;

  const diffMs = referenceMs - parsed;
  const absMs = Math.abs(diffMs);

  if (absMs < 45 * 1000) return 'Just now';

  const suffix = diffMs >= 0 ? 'ago' : 'from now';

  if (absMs < HOUR_MS) {
    const mins = Math.max(1, Math.round(absMs / MINUTE_MS));
    return `${mins} ${mins === 1 ? 'min' : 'mins'} ${suffix}`;
  }

  if (absMs < DAY_MS) {
    const hrs = Math.max(1, Math.round(absMs / HOUR_MS));
    return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} ${suffix}`;
  }

  const days = Math.max(1, Math.round(absMs / DAY_MS));
  return `${days} ${days === 1 ? 'day' : 'days'} ${suffix}`;
}

export function formatTargetDateTime(isoString: string): string {
  const parsed = Date.parse(isoString);
  if (Number.isNaN(parsed)) return isoString;

  const date = new Date(parsed);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
