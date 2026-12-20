import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import type { ApiErrorResponse } from '../types/domain.js';
import { AppError } from './errors.js';

const JSON_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store',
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

export function encodeCursor(
  lastEvaluatedKey: Record<string, unknown> | undefined,
): string | null {
  if (!lastEvaluatedKey) return null;
  return Buffer.from(JSON.stringify(lastEvaluatedKey), 'utf8').toString(
    'base64url',
  );
}

export function decodeCursor(
  cursor: string | undefined,
): Record<string, unknown> | undefined {
  if (!cursor || !cursor.trim()) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor.trim(), 'base64url').toString('utf8'),
    ) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Not an object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid pagination cursor.');
  }
}
