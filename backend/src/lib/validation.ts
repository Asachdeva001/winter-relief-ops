import { createHash } from 'node:crypto';
import type { ItemType, PriorityLevel } from '../types/domain.js';
import { AppError } from './errors.js';
import { isValidIsoTimestamp } from './time.js';

const ITEM_TYPES = new Set<ItemType>(['Blanket', 'Jacket']);
const PRIORITIES = new Set<PriorityLevel>(['Critical', 'High', 'Medium', 'Low']);

export interface CreatePickupRequest {
  inventoryId: string;
  shelterId: string;
  itemType?: ItemType;
  bundleQuantity: number;
  unitCount: number;
  priority: PriorityLevel;
  scheduledWindow: string;
  scheduledWindowStart?: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface ClaimPickupRequest {
  volunteerId: string;
  actorId?: string;
  actorName?: string;
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('VALIDATION_ERROR', 'Expected a JSON object body.');
  }
  return value as Record<string, unknown>;
}

function readRequiredString(
  obj: Record<string, unknown>,
  field: string,
  maxLength = 200,
): string {
  const raw = obj[field];
  if (typeof raw !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a non-empty string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AppError('VALIDATION_ERROR', `${field} cannot be empty.`);
  }
  if (trimmed.length > maxLength) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${field} must be at most ${maxLength} characters.`,
    );
  }
  return trimmed;
}

function readOptionalString(
  obj: Record<string, unknown>,
  field: string,
  maxLength = 500,
): string | undefined {
  const raw = obj[field];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new AppError('VALIDATION_ERROR', `${field} must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${field} must be at most ${maxLength} characters.`,
    );
  }
  return trimmed;
}

function readPositiveInteger(
  obj: Record<string, unknown>,
  field: string,
  max = 10000,
): number {
  const raw = obj[field];
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    !Number.isInteger(raw) ||
    raw <= 0
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${field} must be a positive whole number.`,
    );
  }
  if (raw > max) {
    throw new AppError('VALIDATION_ERROR', `${field} cannot exceed ${max}.`);
  }
  return raw;
}

export function validateIdempotencyKey(raw: string | undefined): string {
  if (!raw || !raw.trim()) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Idempotency-Key header (or idempotencyKey body field) is required.',
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Idempotency-Key must be between 8 and 128 characters.',
    );
  }
  if (!/^[A-Za-z0-9._:-]+$/.test(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Idempotency-Key may only contain letters, numbers, ".", "_", ":", and "-".',
    );
  }
  return trimmed;
}

export function hashPayload(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function hashIdempotencyKey(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 32);
}

export function validateCreatePickupInput(
  body: unknown,
  headerIdempotencyKey?: string,
): CreatePickupRequest & { idempotencyKey: string } {
  const obj = asObject(body);

  const inventoryId = readRequiredString(obj, 'inventoryId', 120);
  const shelterId = readRequiredString(obj, 'shelterId', 120);
  const bundleQuantity = readPositiveInteger(obj, 'bundleQuantity', 500);
  const unitCount = readPositiveInteger(obj, 'unitCount', 10000);
  const scheduledWindow = readRequiredString(obj, 'scheduledWindow', 120);

  const priorityRaw = readRequiredString(obj, 'priority', 20) as PriorityLevel;
  if (!PRIORITIES.has(priorityRaw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'priority must be one of: Critical, High, Medium, Low.',
    );
  }

  let itemType: ItemType | undefined;
  if (obj.itemType !== undefined && obj.itemType !== null) {
    const rawType = readRequiredString(obj, 'itemType', 20) as ItemType;
    if (!ITEM_TYPES.has(rawType)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'itemType must be Blanket or Jacket.',
      );
    }
    itemType = rawType;
  }

  const scheduledWindowStart = readOptionalString(
    obj,
    'scheduledWindowStart',
    40,
  );
  if (scheduledWindowStart && !isValidIsoTimestamp(scheduledWindowStart)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'scheduledWindowStart must be a valid ISO-8601 UTC timestamp.',
    );
  }

  const notes = readOptionalString(obj, 'notes', 500);
  const bodyKey = readOptionalString(obj, 'idempotencyKey', 128);
  const idempotencyKey = validateIdempotencyKey(headerIdempotencyKey ?? bodyKey);

  return {
    inventoryId,
    shelterId,
    itemType,
    bundleQuantity,
    unitCount,
    priority: priorityRaw,
    scheduledWindow,
    scheduledWindowStart,
    notes,
    idempotencyKey,
  };
}

export function validatePickupIdParam(raw: string | undefined): string {
  if (!raw || !raw.trim()) {
    throw new AppError('VALIDATION_ERROR', 'pickupId path parameter is required.');
  }
  const trimmed = raw.trim();
  if (trimmed.length > 120 || !/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid pickupId format.');
  }
  return trimmed;
}

export function validateClaimPickupInput(body: unknown): ClaimPickupRequest {
  const obj = asObject(body);
  const volunteerId = readRequiredString(obj, 'volunteerId', 120);
  const actorId = readOptionalString(obj, 'actorId', 120);
  const actorName = readOptionalString(obj, 'actorName', 120);
  return { volunteerId, actorId, actorName };
}
