import { randomUUID } from 'node:crypto';
import {
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import type { CallerContext } from '../lib/auth.js';
import {
  AppError,
  getCancellationReasons,
  isConditionalCheckReason,
  isTransactionCanceledError,
} from '../lib/errors.js';
import {
  buildActivityRecord,
  getGenericIdempotencyRecord,
  getInventoryByHubAndType,
} from '../lib/repositories.js';
import { nowIso, toTtlEpochSeconds } from '../lib/time.js';
import {
  hashIdempotencyKey,
  hashPayload,
  type AdjustStockRequest,
  type LogDonationRequest,
} from '../lib/validation.js';
import type { InventoryRecord, ItemType } from '../types/domain.js';

export async function listInventory(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  filters: { district?: string; itemType?: ItemType },
): Promise<InventoryRecord[]> {
  let items: InventoryRecord[];

  if (filters.district) {
    // Indexed query via GSI-ByDistrict (zero table scan).
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.inventoryTableName,
        IndexName: 'GSI-ByDistrict',
        KeyConditionExpression: 'district = :district',
        ExpressionAttributeValues: { ':district': filters.district },
      }),
    );
    items = (res.Items ?? []) as InventoryRecord[];
  } else {
    // Inventory is a small bounded catalog (collection hubs x 2 item types).
    const res = await ddb.send(
      new ScanCommand({
        TableName: env.inventoryTableName,
      }),
    );
    items = (res.Items ?? []) as InventoryRecord[];
  }

  if (filters.itemType) {
    items = items.filter((item) => item.itemType === filters.itemType);
  }

  return items.sort((a, b) =>
    `${a.collectionPointName}#${a.itemType}`.localeCompare(
      `${b.collectionPointName}#${b.itemType}`,
    ),
  );
}

export async function logDonation(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  input: LogDonationRequest,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<{ item: InventoryRecord; replayed: boolean }> {
  const timestamp = options?.timestamp ?? nowIso();
  const idemHash = input.idempotencyKey
    ? hashIdempotencyKey(input.idempotencyKey)
    : undefined;
  const requestHash = hashPayload({
    hubId: input.hubId,
    collectionPointName: input.collectionPointName,
    location: input.location,
    district: input.district,
    itemType: input.itemType,
    quantity: input.quantity,
    contactName: input.contactName,
    notes: input.notes ?? null,
  });

  if (idemHash) {
    const existingIdem = await getGenericIdempotencyRecord<InventoryRecord>(
      ddb,
      env,
      'DONATION',
      idemHash,
    );
    if (existingIdem) {
      if (existingIdem.requestHash !== requestHash) {
        throw new AppError(
          'CONFLICT',
          'Idempotency-Key was already used with a different donation payload.',
        );
      }
      return { item: existingIdem.responseBody, replayed: true };
    }
  }

  const existing = await getInventoryByHubAndType(
    ddb,
    env,
    input.hubId,
    input.itemType,
  );

  const nextItem: InventoryRecord = existing
    ? {
        ...existing,
        availableQuantity: existing.availableQuantity + input.quantity,
        collectionPointName: input.collectionPointName,
        location: input.location,
        district: input.district,
        contactName: input.contactName,
        notes: input.notes ?? existing.notes,
        version: existing.version + 1,
        updatedAt: timestamp,
      }
    : {
        hubId: input.hubId,
        itemType: input.itemType,
        inventoryId: `inv-${randomUUID()}`,
        hubItemKey: `${input.hubId}#${input.itemType}`,
        collectionPointName: input.collectionPointName,
        location: input.location,
        district: input.district,
        availableQuantity: input.quantity,
        reservedQuantity: 0,
        contactName: input.contactName,
        ...(input.notes ? { notes: input.notes } : {}),
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

  const activity = buildActivityRecord({
    type: 'donation',
    entityType: 'INVENTORY',
    entityId: nextItem.inventoryId,
    title: `${input.quantity} ${input.itemType.toLowerCase()}s logged`,
    description: `${input.collectionPointName} (${input.district} District) updated available inventory.`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
  });

  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
  > = [
    existing
      ? {
          Update: {
            TableName: env.inventoryTableName,
            Key: { hubId: existing.hubId, itemType: existing.itemType },
            ConditionExpression:
              'attribute_exists(hubId) AND version = :expectedVersion',
            UpdateExpression:
              'SET availableQuantity = availableQuantity + :qty, collectionPointName = :name, #loc = :loc, district = :district, contactName = :contact, updatedAt = :now, version = version + :one' +
              (input.notes ? ', notes = :notes' : ''),
            ExpressionAttributeNames: { '#loc': 'location' },
            ExpressionAttributeValues: {
              ':qty': input.quantity,
              ':expectedVersion': existing.version,
              ':name': input.collectionPointName,
              ':loc': input.location,
              ':district': input.district,
              ':contact': input.contactName,
              ':now': timestamp,
              ':one': 1,
              ...(input.notes ? { ':notes': input.notes } : {}),
            },
          },
        }
      : {
          Put: {
            TableName: env.inventoryTableName,
            Item: nextItem,
            ConditionExpression:
              'attribute_not_exists(hubId) AND attribute_not_exists(itemType)',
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
          pickupId: `IDEM#DONATION#${idemHash}`,
          recordKey: 'META',
          requestHash,
          responseBody: nextItem,
          statusCode: existing ? 200 : 201,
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
        const raced = await getGenericIdempotencyRecord<InventoryRecord>(
          ddb,
          env,
          'DONATION',
          idemHash,
        );
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError(
              'CONFLICT',
              'Idempotency-Key was already used with a different donation payload.',
            );
          }
          return { item: raced.responseBody, replayed: true };
        }
      }
      throw new AppError(
        'VERSION_CONFLICT',
        'Inventory changed concurrently while logging donation. Please retry.',
      );
    }
    throw err;
  }

  return { item: nextItem, replayed: false };
}

export async function adjustStock(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  hubId: string,
  itemType: ItemType,
  input: AdjustStockRequest,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<{ item: InventoryRecord; replayed: boolean }> {
  const timestamp = options?.timestamp ?? nowIso();
  const idemHash = input.idempotencyKey
    ? hashIdempotencyKey(input.idempotencyKey)
    : undefined;
  const requestHash = hashPayload({
    hubId,
    itemType,
    delta: input.delta,
    expectedVersion: input.expectedVersion,
    reason: input.reason ?? null,
  });

  if (idemHash) {
    const existingIdem = await getGenericIdempotencyRecord<InventoryRecord>(
      ddb,
      env,
      'ADJUST_STOCK',
      idemHash,
    );
    if (existingIdem) {
      if (existingIdem.requestHash !== requestHash) {
        throw new AppError(
          'CONFLICT',
          'Idempotency-Key was already used with a different stock adjustment payload.',
        );
      }
      return { item: existingIdem.responseBody, replayed: true };
    }
  }

  const existing = await getInventoryByHubAndType(ddb, env, hubId, itemType);
  if (!existing) {
    throw new AppError(
      'NOT_FOUND',
      `Inventory record ${hubId}/${itemType} not found.`,
    );
  }

  if (existing.version !== input.expectedVersion) {
    throw new AppError(
      'VERSION_CONFLICT',
      `Stock record version mismatch (expected ${input.expectedVersion}, current ${existing.version}).`,
    );
  }

  const nextAvailable = existing.availableQuantity + input.delta;
  if (nextAvailable < 0) {
    throw new AppError(
      'INSUFFICIENT_INVENTORY',
      `Cannot reduce available stock below zero (current: ${existing.availableQuantity}, delta: ${input.delta}).`,
    );
  }

  const updated: InventoryRecord = {
    ...existing,
    availableQuantity: nextAvailable,
    version: existing.version + 1,
    updatedAt: timestamp,
  };

  const activity = buildActivityRecord({
    type: 'status_update',
    entityType: 'INVENTORY',
    entityId: existing.inventoryId,
    title: `Stock adjusted at ${existing.collectionPointName}`,
    description: `${itemType} changed by ${input.delta > 0 ? `+${input.delta}` : input.delta} units (${nextAvailable} available)${input.reason ? ` — ${input.reason}` : ''}.`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
  });

  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']
  > = [
    {
      Update: {
        TableName: env.inventoryTableName,
        Key: { hubId, itemType },
        ConditionExpression:
          input.delta < 0
            ? 'attribute_exists(hubId) AND version = :expectedVersion AND availableQuantity >= :absDelta'
            : 'attribute_exists(hubId) AND version = :expectedVersion',
        UpdateExpression:
          'SET availableQuantity = availableQuantity + :delta, updatedAt = :now, version = version + :one',
        ExpressionAttributeValues: {
          ':delta': input.delta,
          ':expectedVersion': input.expectedVersion,
          ':now': timestamp,
          ':one': 1,
          ...(input.delta < 0 ? { ':absDelta': Math.abs(input.delta) } : {}),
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
  ];

  if (idemHash) {
    transactItems.push({
      Put: {
        TableName: env.pickupsTableName,
        Item: {
          pickupId: `IDEM#ADJUST_STOCK#${idemHash}`,
          recordKey: 'META',
          requestHash,
          responseBody: updated,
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
        const raced = await getGenericIdempotencyRecord<InventoryRecord>(
          ddb,
          env,
          'ADJUST_STOCK',
          idemHash,
        );
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError(
              'CONFLICT',
              'Idempotency-Key was already used with a different stock adjustment payload.',
            );
          }
          return { item: raced.responseBody, replayed: true };
        }
      }
      const reasons = getCancellationReasons(err);
      if (isConditionalCheckReason(reasons[0])) {
        throw new AppError(
          'VERSION_CONFLICT',
          'Stock record was modified concurrently or would drop below zero. Please retry.',
        );
      }
      throw new AppError('CONFLICT', 'Stock adjustment conflicted with another update.');
    }
    throw err;
  }

  return { item: updated, replayed: false };
}
