import { randomUUID } from 'node:crypto';
import {
  QueryCommand,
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
  getGenericIdempotencyRecord,
  getIdempotencyRecord,
  getInventoryByHubAndType,
  getInventoryById,
  getPickupMetaById,
  getShelterById,
  getVolunteerById,
  nextPickupCode,
  type IdempotencyRecord,
} from '../lib/repositories.js';
import type { CallerContext } from '../lib/auth.js';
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
  type PaginatedResult,
  type PickupMetaRecord,
  type PickupStatus,
} from '../types/domain.js';
import { CURSOR_SCHEMAS, decodeCursor, encodeCursor } from '../lib/http.js';

export type PublicPickup = Omit<
  PickupMetaRecord,
  'recordKey' | 'prioritySortKey' | 'volunteerSortKey'
>;

export function toPublicPickup(pickup: PickupMetaRecord): PublicPickup {
  const {
    recordKey: _rk,
    prioritySortKey: _psk,
    volunteerSortKey: _vsk,
    ...rest
  } = pickup;
  return rest;
}

const ALL_PICKUP_STATUSES: PickupStatus[] = [
  'Pending',
  'Claimed',
  'In Transit',
  'Delivered',
  'Cancelled',
];

/**
 * Lists pickups strictly via indexed DynamoDB queries (ZERO table scans).
 * - Coordinator: queries GSI-ByStatusPriority for the requested status (or merges
 *   all 5 status partitions sorted by priority when no status filter is passed).
 * - Volunteer: sees ONLY their own assigned pickups (via GSI-ByVolunteer) PLUS
 *   unassigned Pending pickups (via GSI-ByStatusPriority) so they can claim eligible runs.
 *   Never leaks internal DynamoDB sort keys or other volunteers' assigned pickups.
 */
export async function listPickups(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  params: {
    isCoordinator: boolean;
    volunteerId?: string;
    status?: PickupStatus;
    limit: number;
    cursor?: string;
  },
): Promise<PaginatedResult<PublicPickup>> {
  if (params.isCoordinator) {
    if (params.status) {
      const exclusiveStartKey = decodeCursor(
        params.cursor,
        CURSOR_SCHEMAS.pickupsByStatus,
      );
      const res = await ddb.send(
        new QueryCommand({
          TableName: env.pickupsTableName,
          IndexName: 'GSI-ByStatusPriority',
          KeyConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': params.status },
          ScanIndexForward: true,
          Limit: params.limit,
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      return {
        items: ((res.Items ?? []) as PickupMetaRecord[])
          .filter((i) => i.recordKey === 'META')
          .map(toPublicPickup),
        nextCursor: encodeCursor(res.LastEvaluatedKey),
      };
    }

    const exclusiveStartKey = decodeCursor(params.cursor, CURSOR_SCHEMAS.offset);
    // No status filter: query all 5 known status partitions in parallel (zero scan).
    const responses = await Promise.all(
      ALL_PICKUP_STATUSES.map((status) =>
        ddb.send(
          new QueryCommand({
            TableName: env.pickupsTableName,
            IndexName: 'GSI-ByStatusPriority',
            KeyConditionExpression: '#status = :status',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':status': status },
            ScanIndexForward: true,
          }),
        ),
      ),
    );
    const merged = responses
      .flatMap((r) => (r.Items ?? []) as PickupMetaRecord[])
      .filter((i) => i.recordKey === 'META')
      .sort((a, b) => a.prioritySortKey.localeCompare(b.prioritySortKey));

    const startOffset =
      typeof exclusiveStartKey?.offset === 'number'
        ? exclusiveStartKey.offset
        : 0;
    const slice = merged.slice(startOffset, startOffset + params.limit);
    const nextOffset = startOffset + slice.length;

    return {
      items: slice.map(toPublicPickup),
      nextCursor:
        nextOffset < merged.length
          ? encodeCursor({ offset: nextOffset })
          : null,
    };
  }

  // Volunteer view: strict isolation (own assignments + unassigned Pending queue).
  const volunteerId = params.volunteerId;
  if (!volunteerId) {
    throw new AppError(
      'NOT_FOUND',
      'No volunteer profile is linked to this authenticated account.',
    );
  }

  const shouldIncludePending =
    !params.status || params.status === 'Pending';
  const shouldIncludeOwn =
    params.status !== 'Pending';

  const queries: Promise<PickupMetaRecord[]>[] = [];

  if (shouldIncludePending) {
    queries.push(
      ddb
        .send(
          new QueryCommand({
            TableName: env.pickupsTableName,
            IndexName: 'GSI-ByStatusPriority',
            KeyConditionExpression: '#status = :status',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':status': 'Pending' },
            ScanIndexForward: true,
          }),
        )
        .then((r) =>
          ((r.Items ?? []) as PickupMetaRecord[]).filter(
            (i) => i.recordKey === 'META' && !i.assignedVolunteerId,
          ),
        ),
    );
  }

  if (shouldIncludeOwn) {
    queries.push(
      ddb
        .send(
          new QueryCommand({
            TableName: env.pickupsTableName,
            IndexName: 'GSI-ByVolunteer',
            KeyConditionExpression: 'assignedVolunteerId = :volId',
            ExpressionAttributeValues: { ':volId': volunteerId },
          }),
        )
        .then((r) =>
          ((r.Items ?? []) as PickupMetaRecord[]).filter(
            (i) =>
              i.recordKey === 'META' &&
              (!params.status || i.status === params.status),
          ),
        ),
    );
  }

  const batches = await Promise.all(queries);
  const byId = new Map<string, PickupMetaRecord>();
  for (const row of batches.flat()) {
    byId.set(row.pickupId, row);
  }
  const merged = Array.from(byId.values()).sort((a, b) =>
    a.prioritySortKey.localeCompare(b.prioritySortKey),
  );

  const exclusiveStartKey = decodeCursor(params.cursor, CURSOR_SCHEMAS.offset);
  const startOffset =
    typeof exclusiveStartKey?.offset === 'number' ? exclusiveStartKey.offset : 0;
  const slice = merged.slice(startOffset, startOffset + params.limit);
  const nextOffset = startOffset + slice.length;

  return {
    items: slice.map(toPublicPickup),
    nextCursor:
      nextOffset < merged.length ? encodeCursor({ offset: nextOffset }) : null,
  };
}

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

export async function releasePickup(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  pickupId: string,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<{ pickup: PickupMetaRecord }> {
  const timestamp = options?.timestamp ?? nowIso();
  const pickup = await getPickupMetaById(ddb, env, pickupId);
  if (!pickup) {
    throw new AppError('NOT_FOUND', `Pickup ${pickupId} not found.`);
  }

  if (pickup.status !== 'Claimed') {
    throw new AppError(
      'INVALID_TRANSITION',
      `Only Claimed pickups can be released (current status: ${pickup.status}).`,
    );
  }

  if (!pickup.assignedVolunteerId) {
    throw new AppError(
      'CONFLICT',
      `Pickup ${pickup.code} has no assigned volunteer to release.`,
    );
  }

  const volunteer = await getVolunteerById(
    ddb,
    env,
    pickup.assignedVolunteerId,
  );
  if (!volunteer) {
    throw new AppError(
      'NOT_FOUND',
      `Assigned volunteer ${pickup.assignedVolunteerId} not found.`,
    );
  }

  const nextActive = Math.max(0, volunteer.activeAssignments - 1);
  const nextWorkloadSortKey = buildWorkloadSortKey(
    nextActive,
    volunteer.volunteerId,
  );

  const activity = buildActivityRecord({
    type: 'pickup_released',
    entityType: 'PICKUP',
    entityId: pickup.pickupId,
    title: `${pickup.code} released back to Pending`,
    description: `${volunteer.name} released ${pickup.pickupLocation} → ${pickup.destinationShelter}. Inventory remains reserved.`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          // [0] Clear volunteer assignment and return pickup to Pending.
          // Reserved inventory and allocated shelter demand are preserved.
          {
            Update: {
              TableName: env.pickupsTableName,
              Key: { pickupId: pickup.pickupId, recordKey: 'META' },
              ConditionExpression:
                'attribute_exists(pickupId) AND #status = :claimed AND assignedVolunteerId = :volId AND version = :expectedVersion',
              UpdateExpression:
                'SET #status = :pending, updatedAt = :now, version = version + :one REMOVE assignedVolunteerId, assignedVolunteerName, volunteerSortKey',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':claimed': 'Claimed',
                ':pending': 'Pending',
                ':volId': volunteer.volunteerId,
                ':expectedVersion': pickup.version,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          // [1] Decrement volunteer workload (never below 0).
          {
            Update: {
              TableName: env.volunteersTableName,
              Key: { volunteerId: volunteer.volunteerId },
              ConditionExpression:
                'attribute_exists(volunteerId) AND activeAssignments >= :one AND activeAssignments = :expectedActive AND version = :expectedVersion',
              UpdateExpression:
                'SET activeAssignments = activeAssignments - :one, workloadSortKey = :nextWorkloadSk, lastActive = :now, updatedAt = :now, version = version + :one',
              ExpressionAttributeValues: {
                ':one': 1,
                ':expectedActive': volunteer.activeAssignments,
                ':expectedVersion': volunteer.version,
                ':nextWorkloadSk': nextWorkloadSortKey,
                ':now': timestamp,
              },
            },
          },
          // [2] Record pickup_released audit event.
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
      throw new AppError(
        'CONFLICT',
        `Pickup ${pickup.code} release conflicted with another update. Please retry.`,
      );
    }
    throw err;
  }

  const released: PickupMetaRecord = { ...pickup };
  delete released.assignedVolunteerId;
  delete released.assignedVolunteerName;
  delete released.volunteerSortKey;
  return {
    pickup: {
      ...released,
      status: 'Pending',
      updatedAt: timestamp,
      version: pickup.version + 1,
    },
  };
}

export async function transitionPickupStatus(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  pickupId: string,
  nextStatus: PickupStatus,
  caller: CallerContext,
  options?: { idempotencyKey?: string; timestamp?: string },
): Promise<{ pickup: PickupMetaRecord; replayed: boolean }> {
  const timestamp = options?.timestamp ?? nowIso();

  if (nextStatus === 'Claimed') {
    throw new AppError(
      'INVALID_TRANSITION',
      'Use POST /pickups/{pickupId}/claim to assign a volunteer.',
    );
  }
  if (nextStatus === 'Pending') {
    throw new AppError(
      'INVALID_TRANSITION',
      'Use POST /pickups/{pickupId}/release to return a claimed pickup to Pending.',
    );
  }

  const idemHash = options?.idempotencyKey
    ? hashIdempotencyKey(options.idempotencyKey)
    : undefined;
  const requestHash = hashPayload({ pickupId, nextStatus });

  if (idemHash) {
    const existingIdem = await getGenericIdempotencyRecord<PickupMetaRecord>(
      ddb,
      env,
      'PICKUP_STATUS',
      idemHash,
    );
    if (existingIdem) {
      if (existingIdem.requestHash !== requestHash) {
        throw new AppError(
          'CONFLICT',
          'Idempotency-Key was already used with a different pickup status request.',
        );
      }
      return { pickup: existingIdem.responseBody, replayed: true };
    }
  }

  const pickup = await getPickupMetaById(ddb, env, pickupId);
  if (!pickup) {
    throw new AppError('NOT_FOUND', `Pickup ${pickupId} not found.`);
  }

  if (!ALLOWED_PICKUP_TRANSITIONS[pickup.status].includes(nextStatus)) {
    throw new AppError(
      'INVALID_TRANSITION',
      `Invalid pickup transition: ${pickup.status} → ${nextStatus}.`,
    );
  }

  const updatedPickup: PickupMetaRecord = {
    ...pickup,
    status: nextStatus,
    updatedAt: timestamp,
    version: pickup.version + 1,
    ...(nextStatus === 'In Transit' && pickup.assignedVolunteerId
      ? { volunteerSortKey: `In Transit#${pickup.scheduledWindowStart}` }
      : {}),
  };
  if (nextStatus === 'Delivered' || nextStatus === 'Cancelled') {
    delete updatedPickup.volunteerSortKey;
  }

  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
  > = [];

  if (nextStatus === 'In Transit') {
    if (!pickup.assignedVolunteerId) {
      throw new AppError(
        'CONFLICT',
        `Pickup ${pickup.code} cannot start transit without an assigned volunteer.`,
      );
    }

    const [volunteer, shelter] = await Promise.all([
      getVolunteerById(ddb, env, pickup.assignedVolunteerId),
      getShelterById(ddb, env, pickup.shelterId),
    ]);
    if (!volunteer) {
      throw new AppError(
        'NOT_FOUND',
        `Assigned volunteer ${pickup.assignedVolunteerId} not found.`,
      );
    }
    if (!shelter) {
      throw new AppError('NOT_FOUND', `Shelter ${pickup.shelterId} not found.`);
    }

    transactItems.push(
      {
        Update: {
          TableName: env.pickupsTableName,
          Key: { pickupId: pickup.pickupId, recordKey: 'META' },
          ConditionExpression:
            'attribute_exists(pickupId) AND #status = :claimed AND version = :expectedVersion',
          UpdateExpression:
            'SET #status = :inTransit, volunteerSortKey = :volSk, updatedAt = :now, version = version + :one',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':claimed': 'Claimed',
            ':inTransit': 'In Transit',
            ':volSk': `In Transit#${pickup.scheduledWindowStart}`,
            ':expectedVersion': pickup.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      {
        Update: {
          TableName: env.volunteersTableName,
          Key: { volunteerId: volunteer.volunteerId },
          ConditionExpression:
            'attribute_exists(volunteerId) AND version = :expectedVersion',
          UpdateExpression:
            'SET availability = :onDelivery, lastActive = :now, updatedAt = :now, version = version + :one',
          ExpressionAttributeValues: {
            ':onDelivery': 'On Delivery',
            ':expectedVersion': volunteer.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
    );

    if (shelter.status !== 'Fulfilled') {
      transactItems.push({
        Update: {
          TableName: env.sheltersTableName,
          Key: { shelterId: shelter.shelterId },
          ConditionExpression:
            'attribute_exists(shelterId) AND #status <> :fulfilled AND version = :expectedVersion',
          UpdateExpression:
            'SET #status = :inTransit, updatedAt = :now, version = version + :one',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':fulfilled': 'Fulfilled',
            ':inTransit': 'In Transit',
            ':expectedVersion': shelter.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      });
    }

    transactItems.push({
      Put: {
        TableName: env.activitiesTableName,
        Item: buildActivityRecord({
          type: 'status_update',
          entityType: 'PICKUP',
          entityId: pickup.pickupId,
          title: `${pickup.code} is now In Transit`,
          description: `${volunteer.name} departed ${pickup.pickupLocation} toward ${pickup.destinationShelter}.`,
          actorId: caller.actorId,
          actorName: caller.actorName,
          timestamp,
        }),
        ConditionExpression: 'attribute_not_exists(activitySortKey)',
      },
    });
  } else if (nextStatus === 'Delivered') {
    if (!pickup.assignedVolunteerId) {
      throw new AppError(
        'CONFLICT',
        `Pickup ${pickup.code} cannot be delivered without an assigned volunteer.`,
      );
    }

    const [inventory, shelter, volunteer] = await Promise.all([
      getInventoryByHubAndType(ddb, env, pickup.hubId, pickup.itemType),
      getShelterById(ddb, env, pickup.shelterId),
      getVolunteerById(ddb, env, pickup.assignedVolunteerId),
    ]);

    if (!inventory) {
      throw new AppError(
        'NOT_FOUND',
        `Inventory record ${pickup.hubId}/${pickup.itemType} not found.`,
      );
    }
    if (!shelter) {
      throw new AppError('NOT_FOUND', `Shelter ${pickup.shelterId} not found.`);
    }
    if (!volunteer) {
      throw new AppError(
        'NOT_FOUND',
        `Volunteer ${pickup.assignedVolunteerId} not found.`,
      );
    }

    const isBlanket = pickup.itemType === 'Blanket';
    const allocatedField = isBlanket ? 'allocatedBlankets' : 'allocatedJackets';
    const fulfilledField = isBlanket ? 'fulfilledBlankets' : 'fulfilledJackets';

    const currentAllocated = isBlanket
      ? shelter.allocatedBlankets
      : shelter.allocatedJackets;
    const currentFulfilled = isBlanket
      ? shelter.fulfilledBlankets
      : shelter.fulfilledJackets;
    const currentRequired = isBlanket
      ? shelter.requiredBlankets
      : shelter.requiredJackets;

    if (inventory.reservedQuantity < pickup.unitCount) {
      throw new AppError(
        'INSUFFICIENT_INVENTORY',
        `Cannot deliver ${pickup.code}: reserved inventory (${inventory.reservedQuantity}) is less than unitCount (${pickup.unitCount}).`,
      );
    }
    if (currentAllocated < pickup.unitCount) {
      throw new AppError(
        'CONFLICT',
        `Cannot deliver ${pickup.code}: shelter allocated demand (${currentAllocated}) is less than unitCount (${pickup.unitCount}).`,
      );
    }
    if (currentFulfilled + pickup.unitCount > currentRequired) {
      throw new AppError(
        'CONFLICT',
        `Delivery would exceed requested quantity for ${shelter.shelterName}.`,
      );
    }

    const nextFulfilledBlankets = isBlanket
      ? shelter.fulfilledBlankets + pickup.unitCount
      : shelter.fulfilledBlankets;
    const nextFulfilledJackets = isBlanket
      ? shelter.fulfilledJackets
      : shelter.fulfilledJackets + pickup.unitCount;
    const allMet =
      nextFulfilledBlankets >= shelter.requiredBlankets &&
      nextFulfilledJackets >= shelter.requiredJackets;
    const nextShelterStatus = allMet ? 'Fulfilled' : 'Partially Fulfilled';

    const nextActive = Math.max(0, volunteer.activeAssignments - 1);
    const nextWorkloadSortKey = buildWorkloadSortKey(
      nextActive,
      volunteer.volunteerId,
    );
    const nextVolunteerAvailability =
      nextActive === 0 && volunteer.availability === 'On Delivery'
        ? 'Available'
        : volunteer.availability;

    transactItems.push(
      // [0] Mark pickup Delivered (blocks duplicate delivery atomically)
      {
        Update: {
          TableName: env.pickupsTableName,
          Key: { pickupId: pickup.pickupId, recordKey: 'META' },
          ConditionExpression:
            'attribute_exists(pickupId) AND #status = :inTransit AND version = :expectedVersion',
          UpdateExpression:
            'SET #status = :delivered, updatedAt = :now, version = version + :one REMOVE volunteerSortKey',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':inTransit': 'In Transit',
            ':delivered': 'Delivered',
            ':expectedVersion': pickup.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      // [1] Decrement reserved inventory
      {
        Update: {
          TableName: env.inventoryTableName,
          Key: { hubId: inventory.hubId, itemType: inventory.itemType },
          ConditionExpression:
            'attribute_exists(hubId) AND reservedQuantity >= :units AND version = :expectedVersion',
          UpdateExpression:
            'SET reservedQuantity = reservedQuantity - :units, updatedAt = :now, version = version + :one',
          ExpressionAttributeValues: {
            ':units': pickup.unitCount,
            ':expectedVersion': inventory.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      // [2] Decrement allocated demand, increment fulfilled, recompute status
      {
        Update: {
          TableName: env.sheltersTableName,
          Key: { shelterId: shelter.shelterId },
          ConditionExpression:
            'attribute_exists(shelterId) AND #allocated >= :units AND version = :expectedVersion',
          UpdateExpression:
            'SET #allocated = #allocated - :units, #fulfilled = #fulfilled + :units, #status = :nextStatus, updatedAt = :now, version = version + :one',
          ExpressionAttributeNames: {
            '#allocated': allocatedField,
            '#fulfilled': fulfilledField,
            '#status': 'status',
          },
          ExpressionAttributeValues: {
            ':units': pickup.unitCount,
            ':nextStatus': nextShelterStatus,
            ':expectedVersion': shelter.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      // [3] Decrement volunteer workload & increment completed deliveries
      {
        Update: {
          TableName: env.volunteersTableName,
          Key: { volunteerId: volunteer.volunteerId },
          ConditionExpression:
            'attribute_exists(volunteerId) AND activeAssignments >= :one AND activeAssignments = :expectedActive AND version = :expectedVersion',
          UpdateExpression:
            'SET activeAssignments = activeAssignments - :one, completedDeliveries = completedDeliveries + :one, availability = :nextAvail, workloadSortKey = :nextWorkloadSk, lastActive = :now, updatedAt = :now, version = version + :one',
          ExpressionAttributeValues: {
            ':one': 1,
            ':expectedActive': volunteer.activeAssignments,
            ':expectedVersion': volunteer.version,
            ':nextAvail': nextVolunteerAvailability,
            ':nextWorkloadSk': nextWorkloadSortKey,
            ':now': timestamp,
          },
        },
      },
      // [4] Audit event
      {
        Put: {
          TableName: env.activitiesTableName,
          Item: buildActivityRecord({
            type: 'delivery_completed',
            entityType: 'PICKUP',
            entityId: pickup.pickupId,
            title: `${pickup.code} delivered to ${pickup.destinationShelter}`,
            description: `${pickup.bundleQuantity} ${pickup.itemType.toLowerCase()} bundles (${pickup.unitCount} units) confirmed. Shelter status: ${nextShelterStatus}.`,
            actorId: caller.actorId,
            actorName: caller.actorName,
            timestamp,
          }),
          ConditionExpression: 'attribute_not_exists(activitySortKey)',
        },
      },
    );
  } else if (nextStatus === 'Cancelled') {
    const [inventory, shelter] = await Promise.all([
      getInventoryByHubAndType(ddb, env, pickup.hubId, pickup.itemType),
      getShelterById(ddb, env, pickup.shelterId),
    ]);

    if (!inventory) {
      throw new AppError(
        'NOT_FOUND',
        `Inventory record ${pickup.hubId}/${pickup.itemType} not found.`,
      );
    }
    if (!shelter) {
      throw new AppError('NOT_FOUND', `Shelter ${pickup.shelterId} not found.`);
    }

    const isBlanket = pickup.itemType === 'Blanket';
    const allocatedField = isBlanket ? 'allocatedBlankets' : 'allocatedJackets';
    const outstandingField = isBlanket
      ? 'outstandingBlankets'
      : 'outstandingJackets';

    transactItems.push(
      // [0] Cancel pickup (Pending or Claimed only)
      {
        Update: {
          TableName: env.pickupsTableName,
          Key: { pickupId: pickup.pickupId, recordKey: 'META' },
          ConditionExpression:
            'attribute_exists(pickupId) AND #status = :prevStatus AND version = :expectedVersion',
          UpdateExpression:
            'SET #status = :cancelled, updatedAt = :now, version = version + :one REMOVE volunteerSortKey',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':prevStatus': pickup.status,
            ':cancelled': 'Cancelled',
            ':expectedVersion': pickup.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      // [1] Restore reserved inventory -> availableQuantity
      {
        Update: {
          TableName: env.inventoryTableName,
          Key: { hubId: inventory.hubId, itemType: inventory.itemType },
          ConditionExpression:
            'attribute_exists(hubId) AND reservedQuantity >= :units AND version = :expectedVersion',
          UpdateExpression:
            'SET availableQuantity = availableQuantity + :units, reservedQuantity = reservedQuantity - :units, updatedAt = :now, version = version + :one',
          ExpressionAttributeValues: {
            ':units': pickup.unitCount,
            ':expectedVersion': inventory.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
      // [2] Restore allocated shelter demand -> outstanding demand
      {
        Update: {
          TableName: env.sheltersTableName,
          Key: { shelterId: shelter.shelterId },
          ConditionExpression:
            'attribute_exists(shelterId) AND #allocated >= :units AND version = :expectedVersion',
          UpdateExpression:
            'SET #allocated = #allocated - :units, #outstanding = #outstanding + :units, updatedAt = :now, version = version + :one',
          ExpressionAttributeNames: {
            '#allocated': allocatedField,
            '#outstanding': outstandingField,
          },
          ExpressionAttributeValues: {
            ':units': pickup.unitCount,
            ':expectedVersion': shelter.version,
            ':now': timestamp,
            ':one': 1,
          },
        },
      },
    );

    if (pickup.assignedVolunteerId) {
      const volunteer = await getVolunteerById(
        ddb,
        env,
        pickup.assignedVolunteerId,
      );
      if (!volunteer) {
        throw new AppError(
          'NOT_FOUND',
          `Assigned volunteer ${pickup.assignedVolunteerId} not found.`,
        );
      }
      const nextActive = Math.max(0, volunteer.activeAssignments - 1);
      const nextWorkloadSortKey = buildWorkloadSortKey(
        nextActive,
        volunteer.volunteerId,
      );
      transactItems.push({
        Update: {
          TableName: env.volunteersTableName,
          Key: { volunteerId: volunteer.volunteerId },
          ConditionExpression:
            'attribute_exists(volunteerId) AND activeAssignments >= :one AND activeAssignments = :expectedActive AND version = :expectedVersion',
          UpdateExpression:
            'SET activeAssignments = activeAssignments - :one, workloadSortKey = :nextWorkloadSk, lastActive = :now, updatedAt = :now, version = version + :one',
          ExpressionAttributeValues: {
            ':one': 1,
            ':expectedActive': volunteer.activeAssignments,
            ':expectedVersion': volunteer.version,
            ':nextWorkloadSk': nextWorkloadSortKey,
            ':now': timestamp,
          },
        },
      });
    }

    transactItems.push({
      Put: {
        TableName: env.activitiesTableName,
        Item: buildActivityRecord({
          type: 'pickup_cancelled',
          entityType: 'PICKUP',
          entityId: pickup.pickupId,
          title: `${pickup.code} cancelled`,
          description: `Restored ${pickup.unitCount} ${pickup.itemType.toLowerCase()}s to ${pickup.pickupLocation} and shelter demand.`,
          actorId: caller.actorId,
          actorName: caller.actorName,
          timestamp,
        }),
        ConditionExpression: 'attribute_not_exists(activitySortKey)',
      },
    });
  }

  if (idemHash) {
    transactItems.push({
      Put: {
        TableName: env.pickupsTableName,
        Item: {
          pickupId: `IDEM#PICKUP_STATUS#${idemHash}`,
          recordKey: 'META',
          requestHash,
          responseBody: updatedPickup,
          statusCode: 200,
          createdAt: timestamp,
          ttl: toTtlEpochSeconds(timestamp, 1),
        },
        ConditionExpression:
          'attribute_not_exists(pickupId) AND attribute_not_exists(recordKey)',
      },
    });
  }

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: transactItems }));
  } catch (err) {
    if (isTransactionCanceledError(err)) {
      if (idemHash) {
        const raced = await getGenericIdempotencyRecord<PickupMetaRecord>(
          ddb,
          env,
          'PICKUP_STATUS',
          idemHash,
        );
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError(
              'CONFLICT',
              'Idempotency-Key was already used with a different pickup status request.',
            );
          }
          return { pickup: raced.responseBody, replayed: true };
        }
      }
      throw new AppError(
        'CONFLICT',
        `Transition ${pickup.status} → ${nextStatus} for ${pickup.code} conflicted with a concurrent update.`,
      );
    }
    throw err;
  }

  return { pickup: updatedPickup, replayed: false };
}
