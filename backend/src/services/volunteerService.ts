import {
  QueryCommand,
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
  getVolunteerByCognitoSub,
  getVolunteerById,
} from '../lib/repositories.js';
import { nowIso } from '../lib/time.js';
import type {
  PickupMetaRecord,
  VolunteerAvailability,
  VolunteerRecord,
} from '../types/domain.js';

const ALL_AVAILABILITIES: VolunteerAvailability[] = [
  'Available',
  'On Delivery',
  'Off Duty',
];

export async function listVolunteers(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  availability?: VolunteerAvailability,
): Promise<VolunteerRecord[]> {
  if (availability) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.volunteersTableName,
        IndexName: 'GSI-ByAvailability',
        KeyConditionExpression: 'availability = :availability',
        ExpressionAttributeValues: { ':availability': availability },
        ScanIndexForward: true,
      }),
    );
    return (res.Items ?? []) as VolunteerRecord[];
  }

  // Query all 3 known availability partitions in parallel (zero table scan).
  const responses = await Promise.all(
    ALL_AVAILABILITIES.map((status) =>
      ddb.send(
        new QueryCommand({
          TableName: env.volunteersTableName,
          IndexName: 'GSI-ByAvailability',
          KeyConditionExpression: 'availability = :availability',
          ExpressionAttributeValues: { ':availability': status },
          ScanIndexForward: true,
        }),
      ),
    ),
  );
  return responses.flatMap((r) => (r.Items ?? []) as VolunteerRecord[]);
}

export async function getVolunteerMe(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  cognitoSub: string,
): Promise<{ volunteer: VolunteerRecord; activePickups: PickupMetaRecord[] }> {
  const volunteer = await getVolunteerByCognitoSub(ddb, env, cognitoSub);
  if (!volunteer) {
    throw new AppError(
      'NOT_FOUND',
      'No volunteer profile is linked to this authenticated account.',
    );
  }

  const runsRes = await ddb.send(
    new QueryCommand({
      TableName: env.pickupsTableName,
      IndexName: 'GSI-ByVolunteer',
      KeyConditionExpression: 'assignedVolunteerId = :volId',
      ExpressionAttributeValues: { ':volId': volunteer.volunteerId },
    }),
  );

  const activePickups = ((runsRes.Items ?? []) as PickupMetaRecord[]).filter(
    (p) => p.status === 'Claimed' || p.status === 'In Transit',
  );

  return { volunteer, activePickups };
}

export async function updateVolunteerAvailability(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  volunteerId: string,
  availability: VolunteerAvailability,
  expectedVersion: number,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<VolunteerRecord> {
  const timestamp = options?.timestamp ?? nowIso();
  const existing = await getVolunteerById(ddb, env, volunteerId);
  if (!existing) {
    throw new AppError('NOT_FOUND', `Volunteer ${volunteerId} not found.`);
  }

  if (existing.version !== expectedVersion) {
    throw new AppError(
      'VERSION_CONFLICT',
      `Volunteer version mismatch (expected ${expectedVersion}, current ${existing.version}).`,
    );
  }

  if (availability === 'Off Duty' && existing.activeAssignments > 0) {
    throw new AppError(
      'INVALID_TRANSITION',
      `${existing.name} has ${existing.activeAssignments} active assignment(s). Release or complete them before going Off Duty.`,
    );
  }

  const updated: VolunteerRecord = {
    ...existing,
    availability,
    lastActive: timestamp,
    updatedAt: timestamp,
    version: existing.version + 1,
  };

  const activity = buildActivityRecord({
    type: 'status_update',
    entityType: 'VOLUNTEER',
    entityId: volunteerId,
    title: `${existing.name} set to ${availability}`,
    description: `Availability changed from ${existing.availability} to ${availability}.`,
    actorId: caller.actorId,
    actorName: caller.actorName,
    timestamp,
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: env.volunteersTableName,
              Key: { volunteerId },
              ConditionExpression:
                availability === 'Off Duty'
                  ? 'attribute_exists(volunteerId) AND version = :expectedVersion AND activeAssignments = :zero'
                  : 'attribute_exists(volunteerId) AND version = :expectedVersion',
              UpdateExpression:
                'SET availability = :availability, lastActive = :now, updatedAt = :now, version = version + :one',
              ExpressionAttributeValues: {
                ':availability': availability,
                ':expectedVersion': expectedVersion,
                ':now': timestamp,
                ':one': 1,
                ...(availability === 'Off Duty' ? { ':zero': 0 } : {}),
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
      const reasons = getCancellationReasons(err);
      if (isConditionalCheckReason(reasons[0])) {
        throw new AppError(
          'CONFLICT',
          'Volunteer profile changed concurrently or still has active assignments.',
        );
      }
      throw new AppError(
        'CONFLICT',
        'Availability update conflicted with another concurrent write.',
      );
    }
    throw err;
  }

  return updated;
}
