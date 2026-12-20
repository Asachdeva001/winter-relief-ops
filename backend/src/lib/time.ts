import { PRIORITY_RANK, type PriorityLevel } from '../types/domain.js';

export function nowIso(): string {
  return new Date().toISOString();
}

export function isValidIsoTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export function toActivityPartition(isoTimestamp: string): string {
  const day = isoTimestamp.slice(0, 10);
  return `ACTIVITY#${day}`;
}

export function toTtlEpochSeconds(isoTimestamp: string, daysAhead: number): number {
  const baseMs = Date.parse(isoTimestamp);
  return Math.floor((baseMs + daysAhead * 24 * 60 * 60 * 1000) / 1000);
}

export function buildPrioritySortKey(
  priority: PriorityLevel,
  isoTimestamp: string,
  entityId: string,
): string {
  return `${PRIORITY_RANK[priority]}#${isoTimestamp}#${entityId}`;
}

export function buildWorkloadSortKey(
  activeAssignments: number,
  volunteerId: string,
): string {
  return `${String(Math.max(0, activeAssignments)).padStart(4, '0')}#${volunteerId}`;
}
