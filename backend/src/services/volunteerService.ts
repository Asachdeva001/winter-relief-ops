import { randomUUID } from 'node:crypto';
import {
  GetCommand,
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
import type { OnboardVolunteerRequest } from '../lib/validation.js';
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

/**
 * Strips internal Cognito identity mapping metadata before returning volunteer
 * records in API responses.
 */
export type PublicVolunteer = Omit<VolunteerRecord, 'cognitoSub'>;

export function toPublicVolunteer(volunteer: VolunteerRecord): PublicVolunteer {
  const { cognitoSub: _hidden, ...publicFields } = volunteer;
  return publicFields;
}

/**
 * Administratively links a volunteer profile to a single Cognito `sub`.
 * Enforces strict 1:1 mapping using a transaction with:
 * - Volunteer record condition: `attribute_not_exists(cognitoSub)` (cannot re-link)
 * - Uniqueness lock item `SUBLOCK#<cognitoSub>`: `attribute_not_exists(volunteerId)`
 *   (cannot link same Cognito `sub` to multiple volunteer profiles)
 */
/**
 * Idempotent authenticated Volunteer self-onboarding.
 *
 * - Derives `cognitoSub` and `email` exclusively from verified JWT claims.
 * - Generates `volunteerId` server-side.
 * - Initializes safe defaults: availability = 'Off Duty', activeAssignments = 0,
 *   completedDeliveries = 0, maxActiveAssignments = env.maxVolunteerActiveAssignments.
 * - Uses the atomic `SUBLOCK#<cognitoSub>` uniqueness lock inside TransactWriteItems
 *   so repeated or concurrent onboarding calls safely return the existing profile
 *   with zero duplicates.
 */
export async function onboardVolunteer(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  input: OnboardVolunteerRequest,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<{ volunteer: PublicVolunteer; created: boolean }> {
  if (!caller.cognitoSub) {
    throw new AppError(
      'UNAUTHENTICATED',
      'Verified Cognito subject is required for onboarding.',
    );
  }
  if (!caller.email) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Verified email claim is required for volunteer onboarding.',
    );
  }

  const sub = caller.cognitoSub;
  const email = caller.email;
  const timestamp = options?.timestamp ?? nowIso();

  // Fast-path idempotency check: return existing profile if already onboarded.
  const existing = await getVolunteerByCognitoSub(ddb, env, sub);
  if (existing) {
    return { volunteer: toPublicVolunteer(existing), created: false };
  }

  // Strongly consistent check on the uniqueness lock as well (covers GSI lag).
  const existingLock = await ddb.send(
    new GetCommand({
      TableName: env.volunteersTableName,
      Key: { volunteerId: `SUBLOCK#${sub}` },
      ConsistentRead: true,
    }),
  );
  if (existingLock.Item?.mappedVolunteerId) {
    const mapped = await getVolunteerById(
      ddb,
      env,
      String(existingLock.Item.mappedVolunteerId),
    );
    if (mapped) {
      return { volunteer: toPublicVolunteer(mapped), created: false };
    }
  }

  const volunteerId = `vol-${randomUUID()}`;
  const volunteer: VolunteerRecord = {
    volunteerId,
    cognitoSub: sub,
    name: input.name,
    email,
    phone: input.phone,
    neighborhood: input.neighborhood,
    vehicleType: input.vehicleType,
    availability: 'Off Duty', // Safe default until volunteer explicitly opts in
    workloadSortKey: `0000#${volunteerId}`,
    activeAssignments: 0,
    maxActiveAssignments: env.maxVolunteerActiveAssignments,
    completedDeliveries: 0,
    version: 1,
    createdAt: timestamp,
    lastActive: timestamp,
    updatedAt: timestamp,
  };

  const activity = buildActivityRecord({
    type: 'status_update',
    entityType: 'VOLUNTEER',
    entityId: volunteerId,
    title: `Volunteer onboarded: ${input.name}`,
    description: `${input.neighborhood} (${input.vehicleType}) completed profile setup (default: Off Duty).`,
    actorId: caller.actorId,
    actorName: input.name,
    timestamp,
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: env.volunteersTableName,
              Item: volunteer,
              ConditionExpression: 'attribute_not_exists(volunteerId)',
            },
          },
          {
            Put: {
              TableName: env.volunteersTableName,
              Item: {
                volunteerId: `SUBLOCK#${sub}`,
                mappedVolunteerId: volunteerId,
                createdAt: timestamp,
              },
              ConditionExpression: 'attribute_not_exists(volunteerId)',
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
      // Race condition: another concurrent onboarding call won the SUBLOCK#.
      const wonLock = await ddb.send(
        new GetCommand({
          TableName: env.volunteersTableName,
          Key: { volunteerId: `SUBLOCK#${sub}` },
          ConsistentRead: true,
        }),
      );
      if (wonLock.Item?.mappedVolunteerId) {
        const mapped = await getVolunteerById(
          ddb,
          env,
          String(wonLock.Item.mappedVolunteerId),
        );
        if (mapped) {
          return { volunteer: toPublicVolunteer(mapped), created: false };
        }
      }
      throw new AppError(
        'CONFLICT',
        'Volunteer onboarding conflicted with a concurrent request. Please retry.',
      );
    }
    throw err;
  }

  return { volunteer: toPublicVolunteer(volunteer), created: true };
}

export async function linkVolunteerToCognitoSub(
  ddb: DynamoDBDocumentClient,
  env: BackendEnvConfig,
  volunteerId: string,
  cognitoSub: string,
  caller: CallerContext,
  options?: { timestamp?: string },
): Promise<PublicVolunteer> {
  const sub = cognitoSub.trim();
  if (!sub) {
    throw new AppError('VALIDATION_ERROR', 'cognitoSub is required.');
  }
  if (volunteerId.startsWith('SUBLOCK#')) {
    throw new AppError('VALIDATION_ERROR', 'Invalid volunteerId.');
  }

  const timestamp = options?.timestamp ?? nowIso();
  const existing = await getVolunteerById(ddb, env, volunteerId);
  if (!existing) {
    throw new AppError('NOT_FOUND', `Volunteer ${volunteerId} not found.`);
  }
  if (existing.cognitoSub) {
    throw new AppError(
      'CONFLICT',
      `Volunteer ${volunteerId} is already linked to a Cognito identity.`,
    );
  }

  const activity = buildActivityRecord({
    type: 'status_update',
    entityType: 'VOLUNTEER',
    entityId: volunteerId,
    title: `Linked identity for ${existing.name}`,
    description: 'Volunteer profile linked to a verified authentication identity.',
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
                'attribute_exists(volunteerId) AND attribute_not_exists(cognitoSub) AND version = :expectedVersion',
              UpdateExpression:
                'SET cognitoSub = :sub, updatedAt = :now, version = version + :one',
              ExpressionAttributeValues: {
                ':sub': sub,
                ':expectedVersion': existing.version,
                ':now': timestamp,
                ':one': 1,
              },
            },
          },
          {
            Put: {
              TableName: env.volunteersTableName,
              Item: {
                volunteerId: `SUBLOCK#${sub}`,
                mappedVolunteerId: volunteerId,
                createdAt: timestamp,
              },
              ConditionExpression: 'attribute_not_exists(volunteerId)',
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
      if (isConditionalCheckReason(reasons[1])) {
        throw new AppError(
          'CONFLICT',
          'This Cognito identity is already linked to another volunteer profile.',
        );
      }
      throw new AppError(
        'CONFLICT',
        'Volunteer identity mapping conflicted with an existing link or concurrent update.',
      );
    }
    throw err;
  }

  return toPublicVolunteer({
    ...existing,
    cognitoSub: sub,
    updatedAt: timestamp,
    version: existing.version + 1,
  });
}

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
  return (responses.flatMap((r) => (r.Items ?? []) as VolunteerRecord[])).filter(
    (v) => !v.volunteerId.startsWith('SUBLOCK#'),
  );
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
