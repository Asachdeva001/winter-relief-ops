import { nowIso } from './time.js';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogContext {
  service: string;
  requestId?: string;
}

export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const REDACTED_KEYS = new Set([
  'authorization',
  'secretaccesskey',
  'accesskeyid',
  'sessiontoken',
  'password',
  'token',
]);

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
