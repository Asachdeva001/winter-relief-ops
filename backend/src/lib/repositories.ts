import { randomUUID } from 'node:crypto';
import {
  GetCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import type {
  ActivityEntityType,
  ActivityRecord,
  ActivityType,
  InventoryRecord,
  PickupMetaRecord,
  ShelterRecord,
  VolunteerRecord,
} from '../types/domain.js';
import { toActivityPartition, toTtlEpochSeconds } from './time.js';

export interface IdempotencyRecord {
  pickupId: string; // `IDEM#${keyHash}`
  recordKey: 'META';
  requestHash: string;
  targetPickupId: string;
  responseBody: PickupMetaRecord;
  statusCode: number;
  createdAt: string;
  ttl: number;
}

export async function getInventoryById(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  inventoryId: string,
): Promise<InventoryRecord | null> {
  const result = await ddb.send(
    new QueryCommand({
      TableName: env.inventoryTableName,
      IndexName: 'GSI-ByInventoryId',
      KeyConditionExpression: 'inventoryId = :inventoryId',
      ExpressionAttributeValues: { ':inventoryId': inventoryId },
      Limit: 1,
    }),
  );
  return (result.Items?.[0] as InventoryRecord | undefined) ?? null;
}

export async function getShelterById(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  shelterId: string,
): Promise<ShelterRecord | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.sheltersTableName,
      Key: { shelterId },
      ConsistentRead: true,
    }),
  );
  return (result.Item as ShelterRecord | undefined) ?? null;
}

export async function getPickupMetaById(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  pickupId: string,
): Promise<PickupMetaRecord | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.pickupsTableName,
      Key: { pickupId, recordKey: 'META' },
      ConsistentRead: true,
    }),
  );
  return (result.Item as PickupMetaRecord | undefined) ?? null;
}

export async function getVolunteerById(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  volunteerId: string,
): Promise<VolunteerRecord | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.volunteersTableName,
      Key: { volunteerId },
      ConsistentRead: true,
    }),
  );
  return (result.Item as VolunteerRecord | undefined) ?? null;
}

export async function getInventoryByHubAndType(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  hubId: string,
  itemType: string,
): Promise<InventoryRecord | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.inventoryTableName,
      Key: { hubId, itemType },
      ConsistentRead: true,
    }),
  );
  return (result.Item as InventoryRecord | undefined) ?? null;
}

export async function getVolunteerByCognitoSub(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  cognitoSub: string,
): Promise<VolunteerRecord | null> {
  const result = await ddb.send(
    new QueryCommand({
      TableName: env.volunteersTableName,
      IndexName: 'GSI-ByCognitoSub',
      KeyConditionExpression: 'cognitoSub = :sub',
      ExpressionAttributeValues: { ':sub': cognitoSub },
      Limit: 1,
    }),
  );
  return (result.Items?.[0] as VolunteerRecord | undefined) ?? null;
}

export async function getGenericIdempotencyRecord<T>(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  scope: string,
  idempotencyKeyHash: string,
): Promise<{
  pickupId: string;
  recordKey: 'META';
  requestHash: string;
  responseBody: T;
  statusCode: number;
  createdAt: string;
  ttl: number;
} | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.pickupsTableName,
      Key: {
        pickupId: `IDEM#${scope}#${idempotencyKeyHash}`,
        recordKey: 'META',
      },
      ConsistentRead: true,
    }),
  );
  return (
    (result.Item as
      | {
          pickupId: string;
          recordKey: 'META';
          requestHash: string;
          responseBody: T;
          statusCode: number;
          createdAt: string;
          ttl: number;
        }
      | undefined) ?? null
  );
}

export async function getIdempotencyRecord(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  idempotencyKeyHash: string,
): Promise<IdempotencyRecord | null> {
  const result = await ddb.send(
    new GetCommand({
      TableName: env.pickupsTableName,
      Key: {
        pickupId: `IDEM#${idempotencyKeyHash}`,
        recordKey: 'META',
      },
      ConsistentRead: true,
    }),
  );
  return (result.Item as IdempotencyRecord | undefined) ?? null;
}

export async function nextPickupCode(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
): Promise<string> {
  const result = await ddb.send(
    new UpdateCommand({
      TableName: env.pickupsTableName,
      Key: {
        pickupId: 'COUNTER#PICKUP',
        recordKey: 'SEQ',
      },
      UpdateExpression: 'SET seq = if_not_exists(seq, :start) + :inc',
      ExpressionAttributeValues: {
        ':start': 2044,
        ':inc': 1,
      },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  const seq = Number(result.Attributes?.seq ?? 2045);
  return `BR-${seq}`;
}

export function buildActivityRecord(params: {
  type: ActivityType;
  entityType: ActivityEntityType;
  entityId: string;
  title: string;
  description: string;
  actorId: string;
  actorName: string;
  timestamp: string;
  isUrgent?: boolean;
}): ActivityRecord {
  const eventId = randomUUID();
  return {
    activityPartition: toActivityPartition(params.timestamp),
    activitySortKey: `${params.timestamp}#${eventId}`,
    eventId,
    type: params.type,
    entityType: params.entityType,
    entityId: params.entityId,
    entityKey: `${params.entityType}#${params.entityId}`,
    title: params.title,
    description: params.description,
    actorId: params.actorId,
    actorName: params.actorName,
    ...(params.isUrgent ? { isUrgent: true } : {}),
    timestamp: params.timestamp,
    ttl: toTtlEpochSeconds(params.timestamp, 90),
  };
}
