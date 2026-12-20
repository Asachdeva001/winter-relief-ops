import { nowIso } from './time.js';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogContext {
  service: string;
  requestId?: string;
  traceId?: string;
}

export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const REDACTED_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'secretaccesskey',
  'accesskeyid',
  'sessiontoken',
  'password',
  'token',
  'idtoken',
  'accesstoken',
  'refreshtoken',
  'email',
  'phone',
  'cognitosub',
]);

/**
 * Extracts only the `Root=...` X-Ray trace identifier from `_X_AMZN_TRACE_ID`
 * for safe correlation between CloudWatch Logs and AWS X-Ray traces.
 */
export function extractTraceId(
  envValue: string | undefined = process.env._X_AMZN_TRACE_ID,
): string | undefined {
  if (!envValue) return undefined;
  const match = envValue.match(/(?:^|;)Root=([0-9A-Za-z-]+)(?:;|$)/);
  return match?.[1];
}

function sanitizeMeta(
  meta: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      clean[key] = '[REDACTED]';
    } else if (value instanceof Error) {
      clean[key] = { name: value.name, message: value.message };
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export function createLogger(context: LogContext): Logger {
  const traceId = context.traceId ?? extractTraceId();
  const emit = (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ) => {
    const entry = {
      level,
      timestamp: nowIso(),
      service: context.service,
      requestId: context.requestId,
      ...(traceId ? { traceId } : {}),
      message,
      ...(meta ? { meta: sanitizeMeta(meta) } : {}),
    };
    const serialized = JSON.stringify(entry);
    if (level === 'ERROR') {
      console.error(serialized);
    } else if (level === 'WARN') {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  };

  return {
    info: (message, meta) => emit('INFO', message, meta),
    warn: (message, meta) => emit('WARN', message, meta),
    error: (message, meta) => emit('ERROR', message, meta),
  };
}
