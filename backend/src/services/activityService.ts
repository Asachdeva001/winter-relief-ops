import {
  QueryCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import { CURSOR_SCHEMAS, decodeCursor, encodeCursor } from '../lib/http.js';
import { nowIso, toActivityPartition } from '../lib/time.js';
import type {
  ActivityEntityType,
  ActivityRecord,
  PaginatedResult,
  PublicActivity,
} from '../types/domain.js';

const EMAIL_LIKE_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * Strips internal DynamoDB keys and Cognito `actorId` (`sub`), and redacts any
 * legacy email-like `actorName` persisted before Phase 3.2 without modifying
 * historical DynamoDB records.
 */
export function toPublicActivity(record: ActivityRecord): PublicActivity {
  const {
    activityPartition: _p,
    activitySortKey: _sk,
    entityKey: _ek,
    actorId: _aid,
    ttl: _ttl,
    actorName,
    ...rest
  } = record;

  const safeActorName =
    typeof actorName === 'string' &&
    actorName.trim() &&
    !EMAIL_LIKE_PATTERN.test(actorName)
      ? actorName.trim()
      : 'Authorized User';

  return {
    ...rest,
    actorName: safeActorName,
  };
}

/**
 * Lists activities using indexed DynamoDB queries ONLY (no table scans).
 * - If entityType + entityId are provided -> queries GSI-ByEntity.
 * - Otherwise -> queries the requested YYYY-MM-DD partition (defaults to today UTC)
 *   in reverse chronological order with validated cursor pagination.
 */
export async function listActivities(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  params: {
    date?: string;
    entityType?: ActivityEntityType;
    entityId?: string;
    limit: number;
    cursor?: string;
  },
): Promise<PaginatedResult<PublicActivity>> {
  if (params.entityType && params.entityId) {
    const exclusiveStartKey = decodeCursor(
      params.cursor,
      CURSOR_SCHEMAS.activityByEntity,
    );
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.activitiesTableName,
        IndexName: 'GSI-ByEntity',
        KeyConditionExpression: 'entityKey = :entityKey',
        ExpressionAttributeValues: {
          ':entityKey': `${params.entityType}#${params.entityId}`,
        },
        ScanIndexForward: false,
        Limit: params.limit,
        ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
      }),
    );

    return {
      items: ((res.Items ?? []) as ActivityRecord[]).map(toPublicActivity),
      nextCursor: encodeCursor(res.LastEvaluatedKey),
    };
  }

  const exclusiveStartKey = decodeCursor(
    params.cursor,
    CURSOR_SCHEMAS.activityByDate,
  );
  const partition = params.date
    ? `ACTIVITY#${params.date}`
    : toActivityPartition(nowIso());

  const res = await ddb.send(
    new QueryCommand({
      TableName: env.activitiesTableName,
      KeyConditionExpression: 'activityPartition = :partition',
      ExpressionAttributeValues: { ':partition': partition },
      ScanIndexForward: false,
      Limit: params.limit,
      ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
    }),
  );

  return {
    items: ((res.Items ?? []) as ActivityRecord[]).map(toPublicActivity),
    nextCursor: encodeCursor(res.LastEvaluatedKey),
  };
}
