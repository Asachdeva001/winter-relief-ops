import { randomUUID } from 'node:crypto';
import {
  QueryCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import type { CallerContext } from '../lib/auth.js';
import {
  AppError,
  isTransactionCanceledError,
} from '../lib/errors.js';
import {
  buildActivityRecord,
  getGenericIdempotencyRecord,
  getShelterById,
} from '../lib/repositories.js';
import {
  buildPrioritySortKey,
  nowIso,
  toTtlEpochSeconds,
} from '../lib/time.js';
import {
  hashIdempotencyKey,
  hashPayload,
  type CreateShelterRequest,
  type UpdateShelterRequest,
} from '../lib/validation.js';
import {
  PRIORITY_RANK,
  type PriorityLevel,
  type ShelterRecord,
  type ShelterRequestStatus,
} from '../types/domain.js';

const ALL_SHELTER_STATUSES: ShelterRequestStatus[] = [
  'Open',
  'Partially Fulfilled',
  'In Transit',
  'Fulfilled',
];

export async function listShelters(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  filters: {
    status?: ShelterRequestStatus;
    priority?: PriorityLevel;
    district?: string;
  },
): Promise<ShelterRecord[]> {
  const priorityPrefix = filters.priority
    ? `${PRIORITY_RANK[filters.priority]}#`
    : undefined;

  let items: ShelterRecord[];

  if (filters.status) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.sheltersTableName,
        IndexName: 'GSI-ByStatusPriority',
        KeyConditionExpression: priorityPrefix
          ? '#status = :status AND begins_with(prioritySortKey, :prefix)'
          : '#status = :status',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: {
          ':status': filters.status,
          ...(priorityPrefix ? { ':prefix': priorityPrefix } : {}),
        },
        ScanIndexForward: true,
      }),
    );
    items = (res.Items ?? []) as ShelterRecord[];
  } else if (filters.district) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.sheltersTableName,
        IndexName: 'GSI-ByDistrict',
        KeyConditionExpression: priorityPrefix
          ? 'district = :district AND begins_with(prioritySortKey, :prefix)'
          : 'district = :district',
        ExpressionAttributeValues: {
          ':district': filters.district,
          ...(priorityPrefix ? { ':prefix': priorityPrefix } : {}),
        },
        ScanIndexForward: true,
      }),
    );
    items = (res.Items ?? []) as ShelterRecord[];
  } else {
    // Query the 4 known status partitions in parallel (zero full-table scan).
    const responses = await Promise.all(
      ALL_SHELTER_STATUSES.map((status) =>
        ddb.send(
          new QueryCommand({
            TableName: env.sheltersTableName,
            IndexName: 'GSI-ByStatusPriority',
            KeyConditionExpression: priorityPrefix
              ? '#status = :status AND begins_with(prioritySortKey, :prefix)'
              : '#status = :status',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':status': status,
              ...(priorityPrefix ? { ':prefix': priorityPrefix } : {}),
            },
            ScanIndexForward: true,
          }),
        ),
      ),
    );
    items = responses.flatMap((r) => (r.Items ?? []) as ShelterRecord[]);
  }

  if (filters.district && filters.status) {
    items = items.filter((s) => s.district === filters.district);
  }

  return items.sort((a, b) => a.prioritySortKey.localeCompare(b.prioritySortKey));
}

export async function createShelter(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  input: CreateShelterRequest,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<{ shelter: ShelterRecord; replayed: boolean }> {
  const timestamp = options?.timestamp ?? nowIso();
  const idemHash = input.idempotencyKey
    ? hashIdempotencyKey(input.idempotencyKey)
    : undefined;
  const requestHash = hashPayload({
    shelterName: input.shelterName,
    location: input.location,
    district: input.district,
    requiredBlankets: input.requiredBlankets,
    requiredJackets: input.requiredJackets,
    priority: input.priority,
    neededBy: input.neededBy,
    capacityGuests: input.capacityGuests,
    contactPerson: input.contactPerson,
    notes: input.notes ?? null,
  });

  if (idemHash) {
    const existingIdem = await getGenericIdempotencyRecord<ShelterRecord>(
      ddb,
      env,
      'SHELTER',
      idemHash,
    );
    if (existingIdem) {
      if (existingIdem.requestHash !== requestHash) {
        throw new AppError(
          'CONFLICT',
          'Idempotency-Key was already used with a different shelter request payload.',
        );
      }
      return { shelter: existingIdem.responseBody, replayed: true };
    }
  }

  const shelterId = `shl-${randomUUID()}`;
  const shelter: ShelterRecord = {
    shelterId,
    shelterName: input.shelterName,
    location: input.location,
    district: input.district,
    requiredBlankets: input.requiredBlankets,
    requiredJackets: input.requiredJackets,
    allocatedBlankets: 0,
    allocatedJackets: 0,
    fulfilledBlankets: 0,
    fulfilledJackets: 0,
    outstandingBlankets: input.requiredBlankets,
    outstandingJackets: input.requiredJackets,
    priority: input.priority,
    status: 'Open',
    prioritySortKey: buildPrioritySortKey(
      input.priority,
      input.neededBy,
      shelterId,
    ),
    capacityGuests: input.capacityGuests,
    contactPerson: input.contactPerson,
    ...(input.notes ? { notes: input.notes } : {}),
    version: 1,
    requestedAt: timestamp,
    neededBy: input.neededBy,
    updatedAt: timestamp,
  };

  const activity = buildActivityRecord({
    type: input.priority === 'Critical' ? 'shelter_urgent' : 'status_update',
    entityType: 'SHELTER',
    entityId: shelterId,
    title: `New request from ${shelter.shelterName}`,
    description: `Requested ${shelter.requiredBlankets} blankets and ${shelter.requiredJackets} jackets (${shelter.priority}).`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
    isUrgent: input.priority === 'Critical',
  });

  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
  > = [
    {
      Put: {
        TableName: env.sheltersTableName,
        Item: shelter,
        ConditionExpression: 'attribute_not_exists(shelterId)',
      },
    },
    {
      Put: {
        TableName: env.activitiesTableName,
        Item: activity,
        ConditionExpression: 'attribute_not_exists(activitySortKey)',
      },
    },
  ];

  if (idemHash) {
    transactItems.push({
      Put: {
        TableName: env.pickupsTableName,
        Item: {
          pickupId: `IDEM#SHELTER#${idemHash}`,
          recordKey: 'META',
          requestHash,
          responseBody: shelter,
          statusCode: 201,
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
    if (isTransactionCanceledError(err) && idemHash) {
      const raced = await getGenericIdempotencyRecord<ShelterRecord>(
        ddb,
        env,
        'SHELTER',
        idemHash,
      );
      if (raced) {
        if (raced.requestHash !== requestHash) {
          throw new AppError(
            'CONFLICT',
            'Idempotency-Key was already used with a different shelter request payload.',
          );
        }
        return { shelter: raced.responseBody, replayed: true };
      }
    }
    throw err;
  }

  return { shelter, replayed: false };
}

export async function updateShelter(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  shelterId: string,
  input: UpdateShelterRequest,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<ShelterRecord> {
  const timestamp = options?.timestamp ?? nowIso();
  const existing = await getShelterById(ddb, env, shelterId);
  if (!existing) {
    throw new AppError('NOT_FOUND', `Shelter ${shelterId} not found.`);
  }

  if (existing.version !== input.expectedVersion) {
    throw new AppError(
      'VERSION_CONFLICT',
      `Shelter version mismatch (expected ${input.expectedVersion}, current ${existing.version}).`,
    );
  }

  const nextRequiredBlankets =
    input.requiredBlankets ?? existing.requiredBlankets;
  const nextRequiredJackets = input.requiredJackets ?? existing.requiredJackets;

  const minBlankets = existing.allocatedBlankets + existing.fulfilledBlankets;
  const minJackets = existing.allocatedJackets + existing.fulfilledJackets;

  if (nextRequiredBlankets < minBlankets) {
    throw new AppError(
      'VALIDATION_ERROR',
      `requiredBlankets (${nextRequiredBlankets}) cannot be lower than allocated + fulfilled (${minBlankets}).`,
    );
  }
  if (nextRequiredJackets < minJackets) {
    throw new AppError(
      'VALIDATION_ERROR',
      `requiredJackets (${nextRequiredJackets}) cannot be lower than allocated + fulfilled (${minJackets}).`,
    );
  }

  const nextOutstandingBlankets = nextRequiredBlankets - minBlankets;
  const nextOutstandingJackets = nextRequiredJackets - minJackets;

  const requirementsMet =
    existing.fulfilledBlankets >= nextRequiredBlankets &&
    existing.fulfilledJackets >= nextRequiredJackets;

  // Never allow manually forcing Fulfilled before deliveries meet requirements.
  if (input.status === 'Fulfilled' && !requirementsMet) {
    throw new AppError(
      'INVALID_TRANSITION',
      `Cannot mark ${existing.shelterName} as Fulfilled until delivered quantities meet required totals.`,
    );
  }

  if (input.status && input.status !== 'Fulfilled' && requirementsMet) {
    throw new AppError(
      'INVALID_TRANSITION',
      `${existing.shelterName} already meets all requirements and cannot be set to ${input.status}.`,
    );
  }

  const nextStatus: ShelterRequestStatus =
    input.status ??
    (existing.status === 'Fulfilled' && !requirementsMet
      ? existing.fulfilledBlankets > 0 || existing.fulfilledJackets > 0
        ? 'Partially Fulfilled'
        : 'Open'
      : existing.status);

  const nextPriority = input.priority ?? existing.priority;
  const nextNeededBy = input.neededBy ?? existing.neededBy;
  const nextPrioritySortKey = buildPrioritySortKey(
    nextPriority,
    nextNeededBy,
    shelterId,
  );

  const updated: ShelterRecord = {
    ...existing,
    requiredBlankets: nextRequiredBlankets,
    requiredJackets: nextRequiredJackets,
    outstandingBlankets: nextOutstandingBlankets,
    outstandingJackets: nextOutstandingJackets,
    priority: nextPriority,
    status: nextStatus,
    neededBy: nextNeededBy,
    prioritySortKey: nextPrioritySortKey,
    contactPerson: input.contactPerson ?? existing.contactPerson,
    notes: input.notes ?? existing.notes,
    version: existing.version + 1,
    updatedAt: timestamp,
  };

  const activity = buildActivityRecord({
    type:
      nextPriority === 'Critical' && existing.priority !== 'Critical'
        ? 'shelter_urgent'
        : 'status_update',
    entityType: 'SHELTER',
    entityId: shelterId,
    title: `${existing.shelterName} updated`,
    description: `Status: ${updated.status} · Priority: ${updated.priority} · Outstanding: ${updated.outstandingBlankets}B / ${updated.outstandingJackets}J.`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
    isUrgent: nextPriority === 'Critical' && existing.priority !== 'Critical',
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: env.sheltersTableName,
              Key: { shelterId },
              ConditionExpression:
                'attribute_exists(shelterId) AND version = :expectedVersion',
              UpdateExpression:
                'SET requiredBlankets = :rb, requiredJackets = :rj, outstandingBlankets = :ob, outstandingJackets = :oj, priority = :priority, #status = :status, neededBy = :neededBy, prioritySortKey = :psk, contactPerson = :contact, updatedAt = :now, version = version + :one' +
                (updated.notes ? ', notes = :notes' : ''),
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':expectedVersion': input.expectedVersion,
                ':rb': nextRequiredBlankets,
                ':rj': nextRequiredJackets,
                ':ob': nextOutstandingBlankets,
                ':oj': nextOutstandingJackets,
                ':priority': nextPriority,
                ':status': nextStatus,
                ':neededBy': nextNeededBy,
                ':psk': nextPrioritySortKey,
                ':contact': updated.contactPerson,
                ':now': timestamp,
                ':one': 1,
                ...(updated.notes ? { ':notes': updated.notes } : {}),
              },
            },
          },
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
        'VERSION_CONFLICT',
        `Shelter ${existing.shelterName} was modified concurrently. Please retry.`,
      );
    }
    throw err;
  }

  return updated;
}
