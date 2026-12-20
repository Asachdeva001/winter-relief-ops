import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import type { BackendEnvConfig } from '../../src/config/env.js';
import { AppError } from '../../src/lib/errors.js';
import { buildActivityRecord } from '../../src/lib/repositories.js';
import { claimPickup, createPickup } from '../../src/services/pickupService.js';
import type {
  ActivityRecord,
  InventoryRecord,
  PickupMetaRecord,
  ShelterRecord,
  VolunteerRecord,
} from '../../src/types/domain.js';

/**
 * Real DynamoDB Local concurrency integration tests.
 *
 * Requires Docker Desktop + DynamoDB Local running:
 *   docker run -d --name blanket-run-dynamodb-local -p 8000:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -sharedDb -inMemory
 *   $env:DYNAMODB_LOCAL_ENDPOINT="http://localhost:8000"
 *   npm run test:integration
 *
 * Skips automatically when DYNAMODB_LOCAL_ENDPOINT is not configured so unit
 * test runs never falsely claim real DynamoDB concurrency verification.
 */
const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
const describeLocal = endpoint ? describe : describe.skip;

function assertLocalEndpoint(url: string): void {
  const parsed = new URL(url);
  const allowedHosts = new Set(['localhost', '127.0.0.1', '::1']);
  if (!allowedHosts.has(parsed.hostname)) {
    throw new Error(
      `Refusing to run integration tests against non-local endpoint: ${url}`,
    );
  }
}

const NOW = '2026-12-19T18:00:00.000Z';

describeLocal('DynamoDB Local — Atomic Concurrency Integration', () => {
  let rawClient: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  let env: BackendEnvConfig;
  let caseCounter = 0;

  beforeAll(async () => {
    assertLocalEndpoint(endpoint!);

    // Explicit local dummy credentials guarantee we never hit real AWS.
    rawClient = new DynamoDBClient({
      region: 'ap-south-1',
      endpoint: endpoint!,
      credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
    });
    ddb = DynamoDBDocumentClient.from(rawClient, {
      marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
      unmarshallOptions: { wrapNumbers: false },
    });
  });

  beforeEach(async () => {
    caseCounter += 1;
    const suffix = `it-${Date.now()}-${caseCounter}`;
    env = {
      environment: 'it',
      region: 'ap-south-1',
      inventoryTableName: `BlanketRunInventory-${suffix}`,
      sheltersTableName: `BlanketRunShelters-${suffix}`,
      pickupsTableName: `BlanketRunPickups-${suffix}`,
      volunteersTableName: `BlanketRunVolunteers-${suffix}`,
      activitiesTableName: `BlanketRunActivities-${suffix}`,
      maxVolunteerActiveAssignments: 2,
    };

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.inventoryTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'hubId', AttributeType: 'S' },
          { AttributeName: 'itemType', AttributeType: 'S' },
          { AttributeName: 'inventoryId', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'hubId', KeyType: 'HASH' },
          { AttributeName: 'itemType', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI-ByInventoryId',
            KeySchema: [{ AttributeName: 'inventoryId', KeyType: 'HASH' }],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.sheltersTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'shelterId', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'shelterId', KeyType: 'HASH' }],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.pickupsTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'pickupId', AttributeType: 'S' },
          { AttributeName: 'recordKey', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'pickupId', KeyType: 'HASH' },
          { AttributeName: 'recordKey', KeyType: 'RANGE' },
        ],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.volunteersTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'volunteerId', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'volunteerId', KeyType: 'HASH' }],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.activitiesTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'activityPartition', AttributeType: 'S' },
          { AttributeName: 'activitySortKey', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'activityPartition', KeyType: 'HASH' },
          { AttributeName: 'activitySortKey', KeyType: 'RANGE' },
        ],
      }),
    );
  });

  afterAll(async () => {
    rawClient?.destroy();
  });

  async function cleanupCurrentTables() {
    for (const table of [
      env.inventoryTableName,
      env.sheltersTableName,
      env.pickupsTableName,
      env.volunteersTableName,
      env.activitiesTableName,
    ]) {
      await rawClient.send(new DeleteTableCommand({ TableName: table }));
    }
  }

  async function seedBase(overrides?: {
    availableQuantity?: number;
    requiredBlankets?: number;
    outstandingBlankets?: number;
  }) {
    const reqBlankets = overrides?.requiredBlankets ?? 40;
    const inv: InventoryRecord = {
      hubId: 'hub-1',
      itemType: 'Blanket',
      inventoryId: 'inv-1',
      hubItemKey: 'hub-1#Blanket',
      collectionPointName: 'St. Mark Hall',
      location: '412 Cedar Ave',
      district: 'Central',
      availableQuantity: overrides?.availableQuantity ?? 50,
      reservedQuantity: 0,
      contactName: 'Hannah Patel',
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const shelter: ShelterRecord = {
      shelterId: 'shl-1',
      shelterName: 'Mercy Haven',
      location: '214 Foundry St',
      district: 'Central',
      requiredBlankets: reqBlankets,
      requiredJackets: 20,
      allocatedBlankets: 0,
      allocatedJackets: 0,
      fulfilledBlankets: 0,
      fulfilledJackets: 0,
      outstandingBlankets: overrides?.outstandingBlankets ?? reqBlankets,
      outstandingJackets: 20,
      priority: 'Critical',
      status: 'Open',
      prioritySortKey: '0#2026-12-19T20:00:00.000Z#shl-1',
      capacityGuests: 100,
      contactPerson: 'Miriam Alvarez',
      version: 1,
      requestedAt: NOW,
      neededBy: '2026-12-19T20:00:00.000Z',
      updatedAt: NOW,
    };
    const volA: VolunteerRecord = {
      volunteerId: 'vol-a',
      name: 'Elena Rostova',
      email: 'elena@blanketrun.org',
      phone: '555-0001',
      neighborhood: 'East',
      vehicleType: 'SUV',
      availability: 'Available',
      workloadSortKey: '0000#vol-a',
      activeAssignments: 0,
      maxActiveAssignments: 2,
      completedDeliveries: 5,
      version: 1,
      createdAt: NOW,
      lastActive: NOW,
      updatedAt: NOW,
    };
    const volB: VolunteerRecord = {
      ...volA,
      volunteerId: 'vol-b',
      name: 'Daniel Cho',
      workloadSortKey: '0000#vol-b',
    };

    await ddb.send(
      new PutCommand({ TableName: env.inventoryTableName, Item: inv }),
    );
    await ddb.send(
      new PutCommand({ TableName: env.sheltersTableName, Item: shelter }),
    );
    await ddb.send(
      new PutCommand({ TableName: env.volunteersTableName, Item: volA }),
    );
    await ddb.send(
      new PutCommand({ TableName: env.volunteersTableName, Item: volB }),
    );
  }

  async function listPickupMetas(): Promise<PickupMetaRecord[]> {
    const scan = await ddb.send(
      new ScanCommand({ TableName: env.pickupsTableName }),
    );
    return (scan.Items ?? []).filter(
      (i) =>
        i.recordKey === 'META' && !String(i.pickupId).startsWith('IDEM#'),
    ) as PickupMetaRecord[];
  }

  async function listActivities(): Promise<ActivityRecord[]> {
    const scan = await ddb.send(
      new ScanCommand({ TableName: env.activitiesTableName }),
    );
    return (scan.Items ?? []) as ActivityRecord[];
  }

  it('A. allows exactly one volunteer to win when two claim the same pickup concurrently', async () => {
    try {
      await seedBase();

      const { pickup } = await createPickup(ddb, env, {
        inventoryId: 'inv-1',
        shelterId: 'shl-1',
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'Critical',
        scheduledWindow: 'Today',
        idempotencyKey: `idem-claim-${caseCounter}`,
      });

      const settled = await Promise.allSettled([
        claimPickup(ddb, env, pickup.pickupId, { volunteerId: 'vol-a' }),
        claimPickup(ddb, env, pickup.pickupId, { volunteerId: 'vol-b' }),
      ]);

      const fulfilled = settled.filter((r) => r.status === 'fulfilled');
      const rejected = settled.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const err = (rejected[0] as PromiseRejectedResult).reason as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect(err.statusCode).toBe(409);

      const winnerId = (
        fulfilled[0] as PromiseFulfilledResult<{ pickup: PickupMetaRecord }>
      ).value.pickup.assignedVolunteerId!;
      const loserId = winnerId === 'vol-a' ? 'vol-b' : 'vol-a';

      // Verify pickup has exactly one assigned volunteer
      const storedPickup = (
        await ddb.send(
          new GetCommand({
            TableName: env.pickupsTableName,
            Key: { pickupId: pickup.pickupId, recordKey: 'META' },
          }),
        )
      ).Item as PickupMetaRecord;
      expect(storedPickup.status).toBe('Claimed');
      expect(storedPickup.assignedVolunteerId).toBe(winnerId);

      // Verify only the winner's workload increased and stayed Available (Decision A)
      const winner = (
        await ddb.send(
          new GetCommand({
            TableName: env.volunteersTableName,
            Key: { volunteerId: winnerId },
          }),
        )
      ).Item as VolunteerRecord;
      const loser = (
        await ddb.send(
          new GetCommand({
            TableName: env.volunteersTableName,
            Key: { volunteerId: loserId },
          }),
        )
      ).Item as VolunteerRecord;
      expect(winner.activeAssignments).toBe(1);
      expect(winner.availability).toBe('Available');
      expect(loser.activeAssignments).toBe(0);
      expect(loser.availability).toBe('Available');

      // Inventory and shelter demand unchanged by claim
      const storedInv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-1', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(storedInv.availableQuantity).toBe(30);
      expect(storedInv.reservedQuantity).toBe(20);

      const storedShelter = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: 'shl-1' },
          }),
        )
      ).Item as ShelterRecord;
      expect(storedShelter.allocatedBlankets).toBe(20);
      expect(storedShelter.outstandingBlankets).toBe(20);

      // 1 pickup_created + 1 pickup_claimed
      const activities = await listActivities();
      expect(activities).toHaveLength(2);
    } finally {
      await cleanupCurrentTables();
    }
  });

  it('B1. prevents inventory over-allocation under competing concurrent pickup creations', async () => {
    try {
      // Inventory = 30, shelter demand = 100 -> two competing 20-unit requests
      await seedBase({
        availableQuantity: 30,
        requiredBlankets: 100,
        outstandingBlankets: 100,
      });

      const settled = await Promise.allSettled([
        createPickup(ddb, env, {
          inventoryId: 'inv-1',
          shelterId: 'shl-1',
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'Critical',
          scheduledWindow: 'Today',
          idempotencyKey: `idem-inv-race-a-${caseCounter}`,
        }),
        createPickup(ddb, env, {
          inventoryId: 'inv-1',
          shelterId: 'shl-1',
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'Critical',
          scheduledWindow: 'Today',
          idempotencyKey: `idem-inv-race-b-${caseCounter}`,
        }),
      ]);

      const fulfilled = settled.filter((r) => r.status === 'fulfilled');
      const rejected = settled.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        ((rejected[0] as PromiseRejectedResult).reason as AppError).statusCode,
      ).toBe(409);

      const inv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-1', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(inv.availableQuantity).toBe(10);
      expect(inv.reservedQuantity).toBe(20);

      const shelter = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: 'shl-1' },
          }),
        )
      ).Item as ShelterRecord;
      expect(shelter.allocatedBlankets).toBe(20);
      expect(shelter.outstandingBlankets).toBe(80);

      expect(await listPickupMetas()).toHaveLength(1);
      expect(await listActivities()).toHaveLength(1);
    } finally {
      await cleanupCurrentTables();
    }
  });

  it('B2. prevents shelter demand over-allocation under competing concurrent pickup creations', async () => {
    try {
      // Inventory = 100, shelter demand = 30 -> two competing 20-unit requests
      await seedBase({
        availableQuantity: 100,
        requiredBlankets: 30,
        outstandingBlankets: 30,
      });

      const settled = await Promise.allSettled([
        createPickup(ddb, env, {
          inventoryId: 'inv-1',
          shelterId: 'shl-1',
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'High',
          scheduledWindow: 'Today',
          idempotencyKey: `idem-dem-race-a-${caseCounter}`,
        }),
        createPickup(ddb, env, {
          inventoryId: 'inv-1',
          shelterId: 'shl-1',
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'High',
          scheduledWindow: 'Today',
          idempotencyKey: `idem-dem-race-b-${caseCounter}`,
        }),
      ]);

      const fulfilled = settled.filter((r) => r.status === 'fulfilled');
      const rejected = settled.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(
        ((rejected[0] as PromiseRejectedResult).reason as AppError).statusCode,
      ).toBe(409);

      const inv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-1', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(inv.availableQuantity).toBe(80);
      expect(inv.reservedQuantity).toBe(20);

      const shelter = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: 'shl-1' },
          }),
        )
      ).Item as ShelterRecord;
      expect(shelter.allocatedBlankets).toBe(20);
      expect(shelter.outstandingBlankets).toBe(10);

      expect(await listPickupMetas()).toHaveLength(1);
      expect(await listActivities()).toHaveLength(1);
    } finally {
      await cleanupCurrentTables();
    }
  });

  it('C. handles concurrent duplicate idempotency keys safely and rejects key reuse with a different payload', async () => {
    try {
      await seedBase({
        availableQuantity: 100,
        requiredBlankets: 60,
        outstandingBlankets: 60,
      });

      const sharedKey = `idem-dup-concurrent-${caseCounter}`;
      const payload = {
        inventoryId: 'inv-1',
        shelterId: 'shl-1',
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'Critical' as const,
        scheduledWindow: 'Today, 19:00 – 20:00',
        idempotencyKey: sharedKey,
      };

      const settled = await Promise.allSettled([
        createPickup(ddb, env, payload, { timestamp: NOW }),
        createPickup(ddb, env, payload, { timestamp: NOW }),
      ]);

      // Both must succeed OR if one collided on inventory/shelter version before idem check,
      // log exact outcome clearly — expected contract is both return the same pickupId.
      const errors = settled.filter((r) => r.status === 'rejected');
      expect(errors).toHaveLength(0);

      const r1 = (
        settled[0] as PromiseFulfilledResult<
          Awaited<ReturnType<typeof createPickup>>
        >
      ).value;
      const r2 = (
        settled[1] as PromiseFulfilledResult<
          Awaited<ReturnType<typeof createPickup>>
        >
      ).value;

      expect(r1.pickup.pickupId).toBe(r2.pickup.pickupId);
      expect([r1.replayed, r2.replayed].sort()).toEqual([false, true]);

      const inv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-1', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(inv.availableQuantity).toBe(80);
      expect(inv.reservedQuantity).toBe(20);

      expect(await listPickupMetas()).toHaveLength(1);
      expect(await listActivities()).toHaveLength(1);

      // Reusing the same idempotency key with a DIFFERENT payload must return 409 CONFLICT
      await expect(
        createPickup(
          ddb,
          env,
          { ...payload, unitCount: 25 },
          { timestamp: NOW },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });

      expect(await listPickupMetas()).toHaveLength(1);
      expect(await listActivities()).toHaveLength(1);
    } finally {
      await cleanupCurrentTables();
    }
  });

  it('D. rolls back all tables cleanly when a DynamoDB TransactWriteItems condition fails', async () => {
    try {
      await seedBase({
        availableQuantity: 50,
        requiredBlankets: 40,
        outstandingBlankets: 40,
      });

      // Pre-seed an activity item to force the LAST item in the transaction to fail.
      const collidingActivity = buildActivityRecord({
        type: 'pickup_created',
        entityType: 'PICKUP',
        entityId: 'pkp-collision',
        title: 'Pre-existing activity',
        description: 'Forces conditional failure on final transaction write.',
        actorId: 'test',
        actorName: 'Test Runner',
        timestamp: NOW,
      });
      await ddb.send(
        new PutCommand({
          TableName: env.activitiesTableName,
          Item: collidingActivity,
        }),
      );

      // Run a 4-table transaction where inventory, shelter, and pickup checks PASS,
      // and ONLY the final activity Put fails attribute_not_exists(activitySortKey).
      await expect(
        ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: env.inventoryTableName,
                  Key: { hubId: 'hub-1', itemType: 'Blanket' },
                  ConditionExpression: 'availableQuantity >= :units',
                  UpdateExpression:
                    'SET availableQuantity = availableQuantity - :units, reservedQuantity = reservedQuantity + :units',
                  ExpressionAttributeValues: { ':units': 20 },
                },
              },
              {
                Update: {
                  TableName: env.sheltersTableName,
                  Key: { shelterId: 'shl-1' },
                  ConditionExpression: 'outstandingBlankets >= :units',
                  UpdateExpression:
                    'SET allocatedBlankets = allocatedBlankets + :units, outstandingBlankets = outstandingBlankets - :units',
                  ExpressionAttributeValues: { ':units': 20 },
                },
              },
              {
                Put: {
                  TableName: env.pickupsTableName,
                  Item: {
                    pickupId: 'pkp-should-rollback',
                    recordKey: 'META',
                    status: 'Pending',
                    unitCount: 20,
                  },
                  ConditionExpression: 'attribute_not_exists(pickupId)',
                },
              },
              {
                Put: {
                  TableName: env.activitiesTableName,
                  Item: collidingActivity,
                  ConditionExpression: 'attribute_not_exists(activitySortKey)',
                },
              },
            ],
          }),
        ),
      ).rejects.toMatchObject({ name: 'TransactionCanceledException' });

      // Assert ZERO partial mutations across all 4 tables.
      const inv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-1', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(inv.availableQuantity).toBe(50);
      expect(inv.reservedQuantity).toBe(0);

      const shelter = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: 'shl-1' },
          }),
        )
      ).Item as ShelterRecord;
      expect(shelter.allocatedBlankets).toBe(0);
      expect(shelter.outstandingBlankets).toBe(40);

      const pickups = await listPickupMetas();
      expect(pickups).toHaveLength(0);

      const activities = await listActivities();
      expect(activities).toHaveLength(1); // Only the pre-seeded item
    } finally {
      await cleanupCurrentTables();
    }
  });
});
