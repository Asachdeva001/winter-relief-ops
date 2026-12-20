import { randomUUID } from 'node:crypto';
import {
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import {
  AppError,
  getCancellationReasons,
  isConditionalCheckReason,
  isTransactionCanceledError,
} from '../lib/errors.js';
import {
  buildActivityRecord,
  getIdempotencyRecord,
  getInventoryById,
  getPickupMetaById,
  getShelterById,
  getVolunteerById,
  nextPickupCode,
  type IdempotencyRecord,
} from '../lib/repositories.js';
import {
  buildPrioritySortKey,
  buildWorkloadSortKey,
  nowIso,
  toTtlEpochSeconds,
} from '../lib/time.js';
import {
  hashIdempotencyKey,
  hashPayload,
  type ClaimPickupRequest,
  type CreatePickupRequest,
} from '../lib/validation.js';
import {
  ALLOWED_PICKUP_TRANSITIONS,
  type PickupMetaRecord,
} from '../types/domain.js';

export interface CreatePickupServiceResult {
  pickup: PickupMetaRecord;
  replayed: boolean;
}

export interface ClaimPickupServiceResult {
  pickup: PickupMetaRecord;
}

function resolveIdempotencyReplay(
  existing: IdempotencyRecord,
  requestHash: string,
): CreatePickupServiceResult {
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      'CONFLICT',
      'Idempotency-Key was already used with a different pickup request payload.',
    );
  }
  return {
    pickup: existing.responseBody,
    replayed: true,
  };
}

export async function createPickup(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  input: CreatePickupRequest & { idempotencyKey: string },
  options?: { actorId?: string; actorName?: string; timestamp?: string },
): Promise<CreatePickupServiceResult> {
  const timestamp = options?.timestamp ?? nowIso();
  const actorId = options?.actorId ?? 'system-dispatcher';
  const actorName = options?.actorName ?? 'Dispatch Coordinator';

  const idempotencyKeyHash = hashIdempotencyKey(input.idempotencyKey);
  const requestHash = hashPayload({
    inventoryId: input.inventoryId,
    shelterId: input.shelterId,
    itemType: input.itemType ?? null,
    bundleQuantity: input.bundleQuantity,
    unitCount: input.unitCount,
    priority: input.priority,
    scheduledWindow: input.scheduledWindow,
    scheduledWindowStart: input.scheduledWindowStart ?? null,
    notes: input.notes ?? null,
  });

  // Fast-path idempotency replay before reserving stock or allocating demand.
  const existingIdem = await getIdempotencyRecord(ddb, env, idempotencyKeyHash);
  if (existingIdem) {
    return resolveIdempotencyReplay(existingIdem, requestHash);
  }

  // 1. Validate inventory exists & matches item type.
  const inventory = await getInventoryById(ddb, env, input.inventoryId);
  if (!inventory) {
    throw new AppError('NOT_FOUND', `Inventory item ${input.inventoryId} not found.`);
  }

  if (input.itemType && input.itemType !== inventory.itemType) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Item type mismatch: inventory record holds ${inventory.itemType}s, not ${input.itemType}s.`,
    );
  }

  // 2. Validate sufficient available stock.
  if (inventory.availableQuantity < input.unitCount) {
    throw new AppError(
      'INSUFFICIENT_INVENTORY',
      `Only ${inventory.availableQuantity} ${inventory.itemType.toLowerCase()}s are available at ${inventory.collectionPointName}.`,
    );
  }

  // 3. Validate shelter exists and is not fulfilled.
  const shelter = await getShelterById(ddb, env, input.shelterId);
  if (!shelter) {
    throw new AppError('NOT_FOUND', `Shelter ${input.shelterId} not found.`);
  }

  if (shelter.status === 'Fulfilled') {
    throw new AppError(
      'INSUFFICIENT_DEMAND',
      `${shelter.shelterName} is already fulfilled.`,
    );
  }

  // 4. Validate sufficient outstanding demand for the item type.
  const isBlanket = inventory.itemType === 'Blanket';
  const outstandingField = isBlanket ? 'outstandingBlankets' : 'outstandingJackets';
  const allocatedField = isBlanket ? 'allocatedBlankets' : 'allocatedJackets';
  const outstandingDemand = isBlanket
    ? shelter.outstandingBlankets
    : shelter.outstandingJackets;

  if (outstandingDemand < input.unitCount) {
    throw new AppError(
      'INSUFFICIENT_DEMAND',
      `${shelter.shelterName} only has ${outstandingDemand} unallocated ${inventory.itemType.toLowerCase()}${outstandingDemand === 1 ? '' : 's'} of remaining demand.`,
    );
  }

  const pickupId = `pkp-${randomUUID()}`;
  const code = await nextPickupCode(ddb, env);
  const scheduledWindowStart = input.scheduledWindowStart ?? timestamp;

  const pickup: PickupMetaRecord = {
    pickupId,
    recordKey: 'META',
    code,
    inventoryId: inventory.inventoryId,
    hubId: inventory.hubId,
    itemType: inventory.itemType,
    pickupLocation: inventory.collectionPointName,
    pickupAddress: inventory.location,
    shelterId: shelter.shelterId,
    destinationShelter: shelter.shelterName,
    destinationAddress: shelter.location,
    bundleQuantity: input.bundleQuantity,
    unitCount: input.unitCount,
    priority: input.priority,
    status: 'Pending',
    prioritySortKey: buildPrioritySortKey(
      input.priority,
      scheduledWindowStart,
      pickupId,
    ),
    scheduledWindow: input.scheduledWindow,
    scheduledWindowStart,
    ...(input.notes ? { notes: input.notes } : {}),
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const idempotencyRecord: IdempotencyRecord = {
    pickupId: `IDEM#${idempotencyKeyHash}`,
    recordKey: 'META',
    requestHash,
    targetPickupId: pickupId,
    responseBody: pickup,
    statusCode: 201,
    createdAt: timestamp,
    ttl: toTtlEpochSeconds(timestamp, 1),
  };

  const activity = buildActivityRecord({
    type: 'pickup_created',
    entityType: 'PICKUP',
    entityId: pickupId,
    title: `Dispatch ${code} queued for pickup`,
    description: `${input.bundleQuantity} ${inventory.itemType.toLowerCase()} bundles (${input.unitCount} units) → ${shelter.shelterName}.`,
    actorId,
    actorName,
    timestamp,
    isUrgent: input.priority === 'Critical',
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        // Note: Idempotency is enforced atomically via the 24h IDEM# record inside
        // TransactItems[3] rather than ClientRequestToken, because pickupId, code,
        // and activity eventId are generated per attempt.
        TransactItems: [
          // [0] Reserve inventory atomically
          {
            Update: {
              TableName: env.inventoryTableName,
              Key: {
                hubId: inventory.hubId,
                itemType: inventory.itemType,
              },
              ConditionExpression:
                'attribute_exists(hubId) AND availableQuantity >= :units AND version = :expectedVersion',
              UpdateExpression:
                'SET availableQuantity = availableQuantity - :units, reservedQuantity = reservedQuantity + :units, updatedAt = :now, version = version + :one',
              ExpressionAttributeValues: {
                ':units': input.unitCount,
                ':expectedVersion': inventory.version,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          // [1] Allocate shelter demand & decrement outstanding atomically
          {
            Update: {
              TableName: env.sheltersTableName,
              Key: { shelterId: shelter.shelterId },
              ConditionExpression:
                'attribute_exists(shelterId) AND #status <> :fulfilled AND #outstanding >= :units AND version = :expectedVersion',
              UpdateExpression:
                'SET #allocated = #allocated + :units, #outstanding = #outstanding - :units, updatedAt = :now, version = version + :one',
              ExpressionAttributeNames: {
                '#status': 'status',
                '#allocated': allocatedField,
                '#outstanding': outstandingField,
              },
              ExpressionAttributeValues: {
                ':fulfilled': 'Fulfilled',
                ':units': input.unitCount,
                ':expectedVersion': shelter.version,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          // [2] Create pickup META record in Pending state
          {
            Put: {
              TableName: env.pickupsTableName,
              Item: pickup,
              ConditionExpression:
                'attribute_not_exists(pickupId) AND attribute_not_exists(recordKey)',
            },
          },
          // [3] Store idempotency record in the same transaction
          {
            Put: {
              TableName: env.pickupsTableName,
              Item: idempotencyRecord,
              ConditionExpression:
                'attribute_not_exists(pickupId) AND attribute_not_exists(recordKey)',
            },
          },
          // [4] Write audit activity event
          {
            Put: {
              TableName: env.activitiesTableName,
              Item: activity,
              ConditionExpression: 'attribute_not_exists(activitySortKey)',
            },
          },
        ],
      }),
    );
  } catch (err) {
    if (isTransactionCanceledError(err)) {
      // Always check the IDEM# record first on any cancellation: under concurrent
      // retries, inventory/shelter version checks (reasons[0]/[1]) can fail at the
      // same time as the IDEM# uniqueness check (reasons[3]).
      const raced = await getIdempotencyRecord(ddb, env, idempotencyKeyHash);
      if (raced) {
        return resolveIdempotencyReplay(raced, requestHash);
      }

      const reasons = getCancellationReasons(err);

      if (isConditionalCheckReason(reasons[0])) {
        throw new AppError(
          'INSUFFICIENT_INVENTORY',
          'Inventory changed or has insufficient available stock. Please retry.',
        );
      }

      if (isConditionalCheckReason(reasons[1])) {
        throw new AppError(
          'INSUFFICIENT_DEMAND',
          'Shelter demand changed or is insufficient for this pickup. Please retry.',
        );
      }

      throw new AppError(
        'CONFLICT',
        'Pickup creation transaction conflicted with another update. Please retry.',
      );
    }
    throw err;
  }

  return { pickup, replayed: false };
}

export async function claimPickup(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  pickupId: string,
  input: ClaimPickupRequest,
  options?: { timestamp?: string },
): Promise<ClaimPickupServiceResult> {
  const timestamp = options?.timestamp ?? nowIso();

  // 1. Load pickup and validate status & unassigned state.
  const pickup = await getPickupMetaById(ddb, env, pickupId);
  if (!pickup) {
    throw new AppError('NOT_FOUND', `Pickup ${pickupId} not found.`);
  }

  if (!ALLOWED_PICKUP_TRANSITIONS[pickup.status].includes('Claimed')) {
    throw new AppError(
      'INVALID_TRANSITION',
      `Pickup ${pickup.code} cannot be claimed from status ${pickup.status}.`,
    );
  }

  if (pickup.assignedVolunteerId) {
    throw new AppError(
      'CONFLICT',
      `Pickup ${pickup.code} is already assigned to another volunteer.`,
    );
  }

  // 2. Load volunteer and enforce availability + workload cap (Decision A).
  const volunteer = await getVolunteerById(ddb, env, input.volunteerId);
  if (!volunteer) {
    throw new AppError(
      'NOT_FOUND',
      `Volunteer ${input.volunteerId} not found.`,
    );
  }

  if (volunteer.availability !== 'Available') {
    throw new AppError(
      'VOLUNTEER_UNAVAILABLE',
      `${volunteer.name} is currently ${volunteer.availability} and cannot claim new pickups.`,
    );
  }

  const maxAllowed = Math.min(
    volunteer.maxActiveAssignments || env.maxVolunteerActiveAssignments,
    env.maxVolunteerActiveAssignments,
  );
  if (volunteer.activeAssignments >= maxAllowed) {
    throw new AppError(
      'ASSIGNMENT_LIMIT_EXCEEDED',
      `${volunteer.name} already has ${volunteer.activeAssignments} active assignments (limit: ${maxAllowed}).`,
    );
  }

  const nextActiveAssignments = volunteer.activeAssignments + 1;
  const nextVolunteerSortKey = `Claimed#${pickup.scheduledWindowStart}`;
  const nextWorkloadSortKey = buildWorkloadSortKey(
    nextActiveAssignments,
    volunteer.volunteerId,
  );

  const actorId = input.actorId ?? volunteer.volunteerId;
  const actorName = input.actorName ?? volunteer.name;

  const activity = buildActivityRecord({
    type: 'pickup_claimed',
    entityType: 'PICKUP',
    entityId: pickup.pickupId,
    title: `${pickup.code} claimed by ${volunteer.name}`,
    description: `${pickup.pickupLocation} → ${pickup.destinationShelter} (${pickup.bundleQuantity} bundles).`,
    actorId,
    actorName,
    timestamp,
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          // [0] Assign volunteer to pickup atomically (Pending + unassigned)
          {
            Update: {
              TableName: env.pickupsTableName,
              Key: {
                pickupId: pickup.pickupId,
                recordKey: 'META',
              },
              ConditionExpression:
                'attribute_exists(pickupId) AND #status = :pending AND attribute_not_exists(assignedVolunteerId) AND version = :expectedVersion',
              UpdateExpression:
                'SET #status = :claimed, assignedVolunteerId = :volId, assignedVolunteerName = :volName, volunteerSortKey = :volSk, updatedAt = :now, version = version + :one',
              ExpressionAttributeNames: {
                '#status': 'status',
              },
              ExpressionAttributeValues: {
                ':pending': 'Pending',
                ':claimed': 'Claimed',
                ':volId': volunteer.volunteerId,
                ':volName': volunteer.name,
                ':volSk': nextVolunteerSortKey,
                ':expectedVersion': pickup.version,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          // [1] Increment volunteer workload WITHOUT changing availability (Decision A)
          {
            Update: {
              TableName: env.volunteersTableName,
              Key: { volunteerId: volunteer.volunteerId },
              ConditionExpression:
                'attribute_exists(volunteerId) AND availability = :available AND activeAssignments < :maxAllowed AND activeAssignments = :expectedActive AND version = :expectedVersion',
              UpdateExpression:
                'SET activeAssignments = activeAssignments + :one, workloadSortKey = :nextWorkloadSk, lastActive = :now, updatedAt = :now, version = version + :one',
              ExpressionAttributeValues: {
                ':available': 'Available',
                ':maxAllowed': maxAllowed,
                ':expectedActive': volunteer.activeAssignments,
                ':expectedVersion': volunteer.version,
                ':nextWorkloadSk': nextWorkloadSortKey,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          // [2] Record pickup_claimed audit event
          {
            Put: {
              TableName: env.activitiesTableName,
              Item: activity,
              ConditionExpression: 'attribute_not_exists(activitySortKey)',
            },
          },
        ],
      }),
    );
  } catch (err) {
    if (isTransactionCanceledError(err)) {
      const reasons = getCancellationReasons(err);
      if (isConditionalCheckReason(reasons[0])) {
        throw new AppError(
          'CONFLICT',
          `Pickup ${pickup.code} was already claimed or modified concurrently.`,
        );
      }
      if (isConditionalCheckReason(reasons[1])) {
        throw new AppError(
          'CONFLICT',
          `${volunteer.name}'s availability or workload changed concurrently. Please retry.`,
        );
      }
      throw new AppError(
        'CONFLICT',
        'Pickup claim conflicted with another concurrent update.',
      );
    }
    throw err;
  }

  return {
    pickup: {
      ...pickup,
      status: 'Claimed',
      assignedVolunteerId: volunteer.volunteerId,
      assignedVolunteerName: volunteer.name,
      volunteerSortKey: nextVolunteerSortKey,
      updatedAt: timestamp,
      version: pickup.version + 1,
    },
  };
}
