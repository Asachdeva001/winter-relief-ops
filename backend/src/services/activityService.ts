import {
  QueryCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import type { BackendEnvConfig } from '../config/env.js';
import { decodeCursor, encodeCursor } from '../lib/http.js';
import { nowIso, toActivityPartition } from '../lib/time.js';
import type {
  ActivityEntityType,
  ActivityRecord,
  PaginatedResult,
} from '../types/domain.js';

/**
 * Lists activities using indexed DynamoDB queries ONLY (no table scans).
 * - If entityType + entityId are provided -> queries GSI-ByEntity.
 * - Otherwise -> queries the requested YYYY-MM-DD partition (defaults to today UTC)
 *   in reverse chronological order with cursor pagination.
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
): Promise<PaginatedResult<ActivityRecord>> {
  const exclusiveStartKey = decodeCursor(params.cursor);

  if (params.entityType && params.entityId) {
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
      items: (res.Items ?? []) as ActivityRecord[],
      nextCursor: encodeCursor(res.LastEvaluatedKey),
    };
  }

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
    items: (res.Items ?? []) as ActivityRecord[],
    nextCursor: encodeCursor(res.LastEvaluatedKey),
  };
}
