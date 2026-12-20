import type { ApiErrorResponse } from '../types/domain.js';

export type ErrorCode = ApiErrorResponse['error']['code'];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  INSUFFICIENT_INVENTORY: 409,
  INSUFFICIENT_DEMAND: 409,
  VOLUNTEER_UNAVAILABLE: 409,
  ASSIGNMENT_LIMIT_EXCEEDED: 409,
  VERSION_CONFLICT: 409,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;

  constructor(code: ErrorCode, message: string, statusCode?: number) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode ?? STATUS_BY_CODE[code];
  }
}

export function statusCodeForError(code: ErrorCode): number {
  return STATUS_BY_CODE[code];
}

export interface CancellationReason {
  Code?: string;
  Message?: string;
}

export function isTransactionCanceledError(err: unknown): err is Error & {
  CancellationReasons?: CancellationReason[];
} {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'TransactionCanceledException'
  );
}

export function getCancellationReasons(err: unknown): CancellationReason[] {
  if (!isTransactionCanceledError(err)) return [];
  return Array.isArray(err.CancellationReasons) ? err.CancellationReasons : [];
}

export function isConditionalCheckReason(
  reason: CancellationReason | undefined,
): boolean {
  return reason?.Code === 'ConditionalCheckFailed';
}
