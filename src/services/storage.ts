import { INITIAL_OPERATIONS_STATE } from '../data/mockData';
import type { OperationsState } from '../types/domain';

const STORAGE_KEY = 'blanket-run-phase1-5-state-v2';

/**
 * Lightweight local snapshot repository for Phase 1.5.
 * Bumped storage key ensures browsers drop stale v1 snapshots containing
 * unreconciled reserved counts or non-ISO timestamps.
 */
export function loadOperationsState(): OperationsState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(INITIAL_OPERATIONS_STATE);
    const parsed = JSON.parse(raw) as Partial<OperationsState>;
    if (
      Array.isArray(parsed.inventory) &&
      Array.isArray(parsed.shelters) &&
      Array.isArray(parsed.pickups) &&
      Array.isArray(parsed.volunteers) &&
      Array.isArray(parsed.activities)
    ) {
      return parsed as OperationsState;
    }
    return structuredClone(INITIAL_OPERATIONS_STATE);
  } catch {
    return structuredClone(INITIAL_OPERATIONS_STATE);
  }
}

export function saveOperationsState(state: OperationsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota or private browsing storage errors.
  }
}

export function resetOperationsState(): OperationsState {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
  return structuredClone(INITIAL_OPERATIONS_STATE);
}
