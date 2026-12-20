import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import type { ApiErrorResponse } from '../types/domain.js';
import { AppError } from './errors.js';

const JSON_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function jsonResponse(
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { ...JSON_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  };
}

export function errorResponse(
  error: unknown,
  requestId?: string,
): APIGatewayProxyResultV2 {
  if (error instanceof AppError) {
    const payload: ApiErrorResponse = {
      error: {
        code: error.code,
        message: error.message,
      },
      ...(requestId ? { requestId } : {}),
    };
    return jsonResponse(error.statusCode, payload);
  }

  const payload: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred while processing the request.',
    },
    ...(requestId ? { requestId } : {}),
  };
  return jsonResponse(500, payload);
}

export function parseJsonBody(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) {
    throw new AppError('VALIDATION_ERROR', 'Request body is required.');
  }

  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Request body must be valid JSON.');
  }
}

export function getHeader(
  event: APIGatewayProxyEventV2,
  headerName: string,
): string | undefined {
  const headers = event.headers;
  if (!headers) return undefined;
  const target = headerName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && value !== undefined) {
      return value.trim();
    }
  }
  return undefined;
}

export type CursorFieldType = 'string' | 'nonNegativeInt';
export type CursorSchema = Record<string, CursorFieldType>;

export const MAX_CURSOR_LENGTH = 512;
const MAX_CURSOR_STRING_FIELD_LENGTH = 256;
const MAX_CURSOR_OFFSET = 1_000_000;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const CURSOR_SCHEMAS = {
  activityByDate: {
    activityPartition: 'string',
    activitySortKey: 'string',
  },
  activityByEntity: {
    entityKey: 'string',
    activitySortKey: 'string',
    activityPartition: 'string',
  },
  pickupsByStatus: {
    status: 'string',
    prioritySortKey: 'string',
    pickupId: 'string',
    recordKey: 'string',
  },
  offset: {
    offset: 'nonNegativeInt',
  },
} as const satisfies Record<string, CursorSchema>;

export function encodeCursor(
  lastEvaluatedKey: Record<string, unknown> | undefined,
): string | null {
  if (!lastEvaluatedKey) return null;
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf8').toString(
    'base64url',
  );
}

/**
 * Validates and decodes an opaque pagination cursor.
 * - Returns `undefined` only when `cursor` is omitted (`undefined`).
 * - Rejects empty strings, oversized values, malformed base64url/JSON,
 *   prototype-pollution keys, and any key set/types not matching `schema`.
 */
export function decodeCursor(
  cursor: string | undefined,
  schema?: CursorSchema,
): Record<string, unknown> | undefined {
  if (cursor === undefined) return undefined;

  const trimmed = cursor.trim();
  if (!trimmed || trimmed.length > MAX_CURSOR_LENGTH) {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }
  if (!BASE64URL_PATTERN.test(trimmed)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }

  let parsed: unknown;
  try {
    const decoded = Buffer.from(trimmed, 'base64url');
    if (decoded.toString('base64url') !== trimmed) {
      throw new Error('Non-canonical base64url');
    }
    parsed = JSON.parse(decoded.toString('utf8')) as unknown;
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  ) {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }

  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
    }
  }

  if (schema) {
    const allowedKeys = Object.keys(schema);
    if (keys.length !== allowedKeys.length) {
      throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
    }
    for (const key of allowedKeys) {
      if (!Object.prototype.hasOwnProperty.call(record, key)) {
        throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
      }
      const value = record[key];
      const expected = schema[key];
      if (expected === 'string') {
        if (
          typeof value !== 'string' ||
          value.length === 0 ||
          value.length > MAX_CURSOR_STRING_FIELD_LENGTH
        ) {
          throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
        }
      } else if (expected === 'nonNegativeInt') {
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 0 ||
          value > MAX_CURSOR_OFFSET
        ) {
          throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
        }
      }
    }
  }

  return record;
}
