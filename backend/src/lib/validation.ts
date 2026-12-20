import { createHash } from 'node:crypto';
import type {
  ActivityEntityType,
  ItemType,
  PickupStatus,
  PriorityLevel,
  ShelterRequestStatus,
  VehicleType,
  VolunteerAvailability,
} from '../types/domain.js';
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

const SHELTER_STATUSES = new Set<ShelterRequestStatus>([
  'Open',
  'Partially Fulfilled',
  'In Transit',
  'Fulfilled',
]);
const PICKUP_STATUSES = new Set<PickupStatus>([
  'Pending',
  'Claimed',
  'In Transit',
  'Delivered',
  'Cancelled',
]);
const AVAILABILITIES = new Set<VolunteerAvailability>([
  'Available',
  'On Delivery',
  'Off Duty',
]);
const ENTITY_TYPES = new Set<ActivityEntityType>([
  'INVENTORY',
  'SHELTER',
  'PICKUP',
  'VOLUNTEER',
]);

export interface LogDonationRequest {
  hubId: string;
  collectionPointName: string;
  location: string;
  district: string;
  itemType: ItemType;
  quantity: number;
  contactName: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface AdjustStockRequest {
  delta: number;
  expectedVersion: number;
  reason?: string;
  idempotencyKey?: string;
}

export interface CreateShelterRequest {
  shelterName: string;
  location: string;
  district: string;
  requiredBlankets: number;
  requiredJackets: number;
  priority: PriorityLevel;
  neededBy: string;
  capacityGuests: number;
  contactPerson: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface UpdateShelterRequest {
  priority?: PriorityLevel;
  status?: ShelterRequestStatus;
  neededBy?: string;
  requiredBlankets?: number;
  requiredJackets?: number;
  contactPerson?: string;
  notes?: string;
  expectedVersion: number;
}

export interface PickupStatusTransitionRequest {
  status: PickupStatus;
  idempotencyKey?: string;
}

export interface UpdateVolunteerAvailabilityRequest {
  availability: VolunteerAvailability;
  expectedVersion: number;
}

function readNonNegativeInteger(
  obj: Record<string, unknown>,
  field: string,
  max = 10000,
): number {
  const raw = obj[field];
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    !Number.isInteger(raw) ||
    raw < 0
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${field} must be a non-negative whole number.`,
    );
  }
  if (raw > max) {
    throw new AppError('VALIDATION_ERROR', `${field} cannot exceed ${max}.`);
  }
  return raw;
}

function readInteger(
  obj: Record<string, unknown>,
  field: string,
  min = -10000,
  max = 10000,
): number {
  const raw = obj[field];
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    !Number.isInteger(raw)
  ) {
    throw new AppError('VALIDATION_ERROR', `${field} must be a whole number.`);
  }
  if (raw < min || raw > max) {
    throw new AppError(
      'VALIDATION_ERROR',
      `${field} must be between ${min} and ${max}.`,
    );
  }
  return raw;
}

export function validateOptionalIdempotencyKey(
  raw: string | undefined,
): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  return validateIdempotencyKey(raw);
}

export function validateSafeIdParam(
  raw: string | undefined,
  label: string,
): string {
  if (!raw || !raw.trim()) {
    throw new AppError('VALIDATION_ERROR', `${label} path parameter is required.`);
  }
  const trimmed = decodeURIComponent(raw.trim());
  if (trimmed.length > 120 || !/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    throw new AppError('VALIDATION_ERROR', `Invalid ${label} format.`);
  }
  return trimmed;
}

export function validateItemType(raw: string | undefined): ItemType {
  if (!raw) {
    throw new AppError('VALIDATION_ERROR', 'itemType is required.');
  }
  const trimmed = raw.trim() as ItemType;
  if (!ITEM_TYPES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'itemType must be Blanket or Jacket.',
    );
  }
  return trimmed;
}

export function validateLimitParam(
  raw: string | undefined,
  fallback = 20,
  max = 100,
): number {
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) {
    throw new AppError(
      'VALIDATION_ERROR',
      `limit must be an integer between 1 and ${max}.`,
    );
  }
  return parsed;
}

export function validateDateParam(raw: string | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new AppError('VALIDATION_ERROR', 'date must use YYYY-MM-DD format.');
  }
  if (Number.isNaN(Date.parse(`${trimmed}T00:00:00.000Z`))) {
    throw new AppError('VALIDATION_ERROR', 'date is not a valid calendar date.');
  }
  return trimmed;
}

export function validatePriorityParam(
  raw: string | undefined,
): PriorityLevel | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim() as PriorityLevel;
  if (!PRIORITIES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'priority must be one of: Critical, High, Medium, Low.',
    );
  }
  return trimmed;
}

export function validatePickupStatusParam(
  raw: string | undefined,
): PickupStatus | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim() as PickupStatus;
  if (!PICKUP_STATUSES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'status must be one of: Pending, Claimed, In Transit, Delivered, Cancelled.',
    );
  }
  return trimmed;
}

export function validateShelterStatusParam(
  raw: string | undefined,
): ShelterRequestStatus | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim() as ShelterRequestStatus;
  if (!SHELTER_STATUSES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'status must be one of: Open, Partially Fulfilled, In Transit, Fulfilled.',
    );
  }
  return trimmed;
}

export function validateAvailabilityParam(
  raw: string | undefined,
): VolunteerAvailability | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim() as VolunteerAvailability;
  if (!AVAILABILITIES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'availability must be one of: Available, On Delivery, Off Duty.',
    );
  }
  return trimmed;
}

export function validateEntityTypeParam(
  raw: string | undefined,
): ActivityEntityType | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim().toUpperCase() as ActivityEntityType;
  if (!ENTITY_TYPES.has(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'entityType must be one of: INVENTORY, SHELTER, PICKUP, VOLUNTEER.',
    );
  }
  return trimmed;
}

export function validateLogDonationInput(
  body: unknown,
  headerIdempotencyKey?: string,
): LogDonationRequest {
  const obj = asObject(body);
  const collectionPointName = readRequiredString(obj, 'collectionPointName', 160);
  const hubIdRaw = readOptionalString(obj, 'hubId', 120);
  const hubId =
    hubIdRaw ??
    `hub-${collectionPointName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')}`;
  const location = readRequiredString(obj, 'location', 240);
  const district = readRequiredString(obj, 'district', 80);
  const itemType = validateItemType(
    typeof obj.itemType === 'string' ? obj.itemType : undefined,
  );
  const quantity = readPositiveInteger(obj, 'quantity', 5000);
  const contactName = readRequiredString(obj, 'contactName', 120);
  const notes = readOptionalString(obj, 'notes', 500);
  const bodyKey = readOptionalString(obj, 'idempotencyKey', 128);
  const idempotencyKey = validateOptionalIdempotencyKey(
    headerIdempotencyKey ?? bodyKey,
  );

  return {
    hubId,
    collectionPointName,
    location,
    district,
    itemType,
    quantity,
    contactName,
    notes,
    idempotencyKey,
  };
}

export function validateAdjustStockInput(
  body: unknown,
  headerIdempotencyKey?: string,
): AdjustStockRequest {
  const obj = asObject(body);
  const delta = readInteger(obj, 'delta', -5000, 5000);
  if (delta === 0) {
    throw new AppError('VALIDATION_ERROR', 'delta cannot be zero.');
  }
  const expectedVersion = readPositiveInteger(obj, 'expectedVersion', 1_000_000);
  const reason = readOptionalString(obj, 'reason', 240);
  const bodyKey = readOptionalString(obj, 'idempotencyKey', 128);
  const idempotencyKey = validateOptionalIdempotencyKey(
    headerIdempotencyKey ?? bodyKey,
  );
  return { delta, expectedVersion, reason, idempotencyKey };
}

export function validateCreateShelterInput(
  body: unknown,
  headerIdempotencyKey?: string,
): CreateShelterRequest {
  const obj = asObject(body);
  const shelterName = readRequiredString(obj, 'shelterName', 160);
  const location = readRequiredString(obj, 'location', 240);
  const district = readRequiredString(obj, 'district', 80);
  const requiredBlankets = readNonNegativeInteger(obj, 'requiredBlankets', 5000);
  const requiredJackets = readNonNegativeInteger(obj, 'requiredJackets', 5000);
  if (requiredBlankets === 0 && requiredJackets === 0) {
    throw new AppError(
      'VALIDATION_ERROR',
      'At least one blanket or jacket must be requested.',
    );
  }
  const priorityRaw = readRequiredString(obj, 'priority', 20) as PriorityLevel;
  if (!PRIORITIES.has(priorityRaw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'priority must be one of: Critical, High, Medium, Low.',
    );
  }
  const neededBy = readRequiredString(obj, 'neededBy', 40);
  if (!isValidIsoTimestamp(neededBy)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'neededBy must be a valid ISO-8601 UTC timestamp.',
    );
  }
  const capacityGuests = readPositiveInteger(obj, 'capacityGuests', 5000);
  const contactPerson = readRequiredString(obj, 'contactPerson', 120);
  const notes = readOptionalString(obj, 'notes', 500);
  const bodyKey = readOptionalString(obj, 'idempotencyKey', 128);
  const idempotencyKey = validateOptionalIdempotencyKey(
    headerIdempotencyKey ?? bodyKey,
  );

  return {
    shelterName,
    location,
    district,
    requiredBlankets,
    requiredJackets,
    priority: priorityRaw,
    neededBy,
    capacityGuests,
    contactPerson,
    notes,
    idempotencyKey,
  };
}

export function validateUpdateShelterInput(body: unknown): UpdateShelterRequest {
  const obj = asObject(body);

  // Explicitly reject any attempt to manually override fulfillment counters.
  if (
    'fulfilledBlankets' in obj ||
    'fulfilledJackets' in obj ||
    'allocatedBlankets' in obj ||
    'allocatedJackets' in obj ||
    'outstandingBlankets' in obj ||
    'outstandingJackets' in obj
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Fulfillment, allocated, and outstanding quantities are managed transactionally by pickups and cannot be manually overridden.',
    );
  }

  const expectedVersion = readPositiveInteger(obj, 'expectedVersion', 1_000_000);
  const priorityRaw = readOptionalString(obj, 'priority', 20);
  const priority = validatePriorityParam(priorityRaw);
  const statusRaw = readOptionalString(obj, 'status', 30);
  const status = validateShelterStatusParam(statusRaw);
  const neededBy = readOptionalString(obj, 'neededBy', 40);
  if (neededBy && !isValidIsoTimestamp(neededBy)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'neededBy must be a valid ISO-8601 UTC timestamp.',
    );
  }
  const requiredBlankets =
    obj.requiredBlankets !== undefined
      ? readNonNegativeInteger(obj, 'requiredBlankets', 5000)
      : undefined;
  const requiredJackets =
    obj.requiredJackets !== undefined
      ? readNonNegativeInteger(obj, 'requiredJackets', 5000)
      : undefined;
  const contactPerson = readOptionalString(obj, 'contactPerson', 120);
  const notes = readOptionalString(obj, 'notes', 500);

  if (
    priority === undefined &&
    status === undefined &&
    neededBy === undefined &&
    requiredBlankets === undefined &&
    requiredJackets === undefined &&
    contactPerson === undefined &&
    notes === undefined
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Provide at least one updatable shelter field.',
    );
  }

  return {
    priority,
    status,
    neededBy,
    requiredBlankets,
    requiredJackets,
    contactPerson,
    notes,
    expectedVersion,
  };
}

export function validatePickupStatusInput(
  body: unknown,
  headerIdempotencyKey?: string,
): PickupStatusTransitionRequest {
  const obj = asObject(body);
  const statusRaw = readRequiredString(obj, 'status', 20) as PickupStatus;
  if (!PICKUP_STATUSES.has(statusRaw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'status must be one of: Pending, Claimed, In Transit, Delivered, Cancelled.',
    );
  }
  const bodyKey = readOptionalString(obj, 'idempotencyKey', 128);
  const idempotencyKey = validateOptionalIdempotencyKey(
    headerIdempotencyKey ?? bodyKey,
  );
  return { status: statusRaw, idempotencyKey };
}

export function validateUpdateVolunteerAvailabilityInput(
  body: unknown,
): UpdateVolunteerAvailabilityRequest {
  const obj = asObject(body);
  const availabilityRaw = readRequiredString(
    obj,
    'availability',
    20,
  ) as VolunteerAvailability;
  if (!AVAILABILITIES.has(availabilityRaw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'availability must be one of: Available, On Delivery, Off Duty.',
    );
  }
  const expectedVersion = readPositiveInteger(obj, 'expectedVersion', 1_000_000);
  return { availability: availabilityRaw, expectedVersion };
}

const VEHICLE_TYPES = new Set<VehicleType>([
  'Sedan',
  'SUV',
  'Cargo Van',
  'Hatchback',
]);

export interface OnboardVolunteerRequest {
  name: string;
  phone: string;
  neighborhood: string;
  vehicleType: VehicleType;
}

/**
 * Validates only the minimum legitimate volunteer profile fields.
 * Intentionally ignores any role, cognitoSub, volunteerId, email, actorId,
 * actorName, availability, or workload fields supplied in the request body.
 */
export function validateOnboardVolunteerInput(
  body: unknown,
): OnboardVolunteerRequest {
  const obj = asObject(body);
  const name = readRequiredString(obj, 'name', 120);
  const phone = readRequiredString(obj, 'phone', 40);
  const neighborhood = readRequiredString(obj, 'neighborhood', 100);
  const vehicleTypeRaw = readRequiredString(obj, 'vehicleType', 30) as VehicleType;
  if (!VEHICLE_TYPES.has(vehicleTypeRaw)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'vehicleType must be one of: Sedan, SUV, Cargo Van, Hatchback.',
    );
  }
  return { name, phone, neighborhood, vehicleType: vehicleTypeRaw };
}

