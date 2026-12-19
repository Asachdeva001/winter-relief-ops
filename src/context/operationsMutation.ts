import type { OperationResult, OperationsState } from '../types/domain';

/**
 * Pure helper applying a domain mutation against the latest state snapshot
 * via a mutable ref so consecutive synchronous calls never overwrite one another.
 */
export function applyOperationsMutation(
  stateRef: { current: OperationsState },
  updater: (current: OperationsState) => OperationResult,
): OperationResult {
  const result = updater(stateRef.current);
  if (result.ok) {
    stateRef.current = result.state;
  }
  return result;
}
