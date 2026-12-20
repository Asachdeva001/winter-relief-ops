import type { APIGatewayProxyEventV2 } from 'aws-lambda';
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
import {
  assertSelfOrCoordinator,
  extractCallerContext,
  type CallerContext,
} from '../../src/lib/auth.js';
import { AppError } from '../../src/lib/errors.js';
import { listActivities } from '../../src/services/activityService.js';
import { getDashboardSummary } from '../../src/services/dashboardService.js';
import {
  adjustStock,
  listInventory,
  logDonation,
} from '../../src/services/inventoryService.js';
import {
  claimPickup,
  createPickup,
  releasePickup,
  transitionPickupStatus,
} from '../../src/services/pickupService.js';
import {
  createShelter,
  listShelters,
  updateShelter,
} from '../../src/services/shelterService.js';
import {
  getVolunteerMe,
  updateVolunteerAvailability,
} from '../../src/services/volunteerService.js';
import type {
  InventoryRecord,
  PickupMetaRecord,
  ShelterRecord,
  VolunteerRecord,
} from '../../src/types/domain.js';

const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
const describeLocal = endpoint ? describe : describe.skip;

function assertLocalEndpoint(url: string): void {
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error(`Refusing non-local DynamoDB endpoint: ${url}`);
  }
}

const DAY = '2026-12-20';
const T0 = `${DAY}T10:00:00.000Z`;

const DISPATCHER: CallerContext = {
  isAuthenticated: true,
  actorId: 'sub-dispatch',
  actorName: 'Dispatch Lead',
  cognitoSub: 'sub-dispatch',
  roles: ['Dispatcher'],
};

describeLocal('Phase 2C — DynamoDB Local Complete Operations', () => {
  let rawClient: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  let env: BackendEnvConfig;
  let counter = 0;

  beforeAll(() => {
    assertLocalEndpoint(endpoint!);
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
    counter += 1;
    const s = `p2c-${Date.now()}-${counter}`;
    env = {
      environment: 'it',
      region: 'ap-south-1',
      inventoryTableName: `BlanketRunInventory-${s}`,
      sheltersTableName: `BlanketRunShelters-${s}`,
      pickupsTableName: `BlanketRunPickups-${s}`,
      volunteersTableName: `BlanketRunVolunteers-${s}`,
      activitiesTableName: `BlanketRunActivities-${s}`,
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
          { AttributeName: 'district', AttributeType: 'S' },
          { AttributeName: 'hubItemKey', AttributeType: 'S' },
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
          {
            IndexName: 'GSI-ByDistrict',
            KeySchema: [
              { AttributeName: 'district', KeyType: 'HASH' },
              { AttributeName: 'hubItemKey', KeyType: 'RANGE' },
            ],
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
          { AttributeName: 'status', AttributeType: 'S' },
          { AttributeName: 'prioritySortKey', AttributeType: 'S' },
          { AttributeName: 'district', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'shelterId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI-ByStatusPriority',
            KeySchema: [
              { AttributeName: 'status', KeyType: 'HASH' },
              { AttributeName: 'prioritySortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
          {
            IndexName: 'GSI-ByDistrict',
            KeySchema: [
              { AttributeName: 'district', KeyType: 'HASH' },
              { AttributeName: 'prioritySortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.pickupsTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'pickupId', AttributeType: 'S' },
          { AttributeName: 'recordKey', AttributeType: 'S' },
          { AttributeName: 'status', AttributeType: 'S' },
          { AttributeName: 'prioritySortKey', AttributeType: 'S' },
          { AttributeName: 'assignedVolunteerId', AttributeType: 'S' },
          { AttributeName: 'volunteerSortKey', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'pickupId', KeyType: 'HASH' },
          { AttributeName: 'recordKey', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI-ByStatusPriority',
            KeySchema: [
              { AttributeName: 'status', KeyType: 'HASH' },
              { AttributeName: 'prioritySortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
          {
            IndexName: 'GSI-ByVolunteer',
            KeySchema: [
              { AttributeName: 'assignedVolunteerId', KeyType: 'HASH' },
              { AttributeName: 'volunteerSortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.volunteersTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'volunteerId', AttributeType: 'S' },
          { AttributeName: 'availability', AttributeType: 'S' },
          { AttributeName: 'workloadSortKey', AttributeType: 'S' },
          { AttributeName: 'cognitoSub', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'volunteerId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI-ByAvailability',
            KeySchema: [
              { AttributeName: 'availability', KeyType: 'HASH' },
              { AttributeName: 'workloadSortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
          {
            IndexName: 'GSI-ByCognitoSub',
            KeySchema: [{ AttributeName: 'cognitoSub', KeyType: 'HASH' }],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    );

    await rawClient.send(
      new CreateTableCommand({
        TableName: env.activitiesTableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'activityPartition', AttributeType: 'S' },
          { AttributeName: 'activitySortKey', AttributeType: 'S' },
          { AttributeName: 'entityKey', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'activityPartition', KeyType: 'HASH' },
          { AttributeName: 'activitySortKey', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'GSI-ByEntity',
            KeySchema: [
              { AttributeName: 'entityKey', KeyType: 'HASH' },
              { AttributeName: 'activitySortKey', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    );
  });

  afterAll(() => {
    rawClient?.destroy();
  });

  async function cleanup() {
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

  async function seedVolunteer(
    id: string,
    sub: string,
    name: string,
  ): Promise<VolunteerRecord> {
    const vol: VolunteerRecord = {
      volunteerId: id,
      cognitoSub: sub,
      name,
      email: `${id}@blanketrun.org`,
      phone: '555-0100',
      neighborhood: 'Central',
      vehicleType: 'SUV',
      availability: 'Available',
      workloadSortKey: `0000#${id}`,
      activeAssignments: 0,
      maxActiveAssignments: 2,
      completedDeliveries: 0,
      version: 1,
      createdAt: T0,
      lastActive: T0,
      updatedAt: T0,
    };
    await ddb.send(
      new PutCommand({ TableName: env.volunteersTableName, Item: vol }),
    );
    return vol;
  }

  it('runs full lifecycle: donate -> shelter -> create -> claim -> release -> re-claim -> transit -> deliver (partial & full) + blocks invalid transitions & duplicate delivery', async () => {
    try {
      const { item: inv } = await logDonation(
        ddb,
        env,
        {
          hubId: 'hub-central',
          collectionPointName: 'St. Mark Hall',
          location: '412 Cedar Ave',
          district: 'Central',
          itemType: 'Blanket',
          quantity: 100,
          contactName: 'Hannah Patel',
          idempotencyKey: 'idem-don-1',
        },
        DISPATCHER,
        { timestamp: T0 },
      );
      expect(inv.availableQuantity).toBe(100);

      const { shelter } = await createShelter(
        ddb,
        env,
        {
          shelterName: 'Mercy Haven',
          location: '214 Foundry St',
          district: 'Central',
          requiredBlankets: 40,
          requiredJackets: 0,
          priority: 'Critical',
          neededBy: `${DAY}T20:00:00.000Z`,
          capacityGuests: 100,
          contactPerson: 'Miriam Alvarez',
          idempotencyKey: 'idem-shl-1',
        },
        DISPATCHER,
        { timestamp: T0 },
      );

      // Reject manual Fulfilled override
      await expect(
        updateShelter(
          ddb,
          env,
          shelter.shelterId,
          { status: 'Fulfilled', expectedVersion: 1 },
          DISPATCHER,
          { timestamp: T0 },
        ),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      const vol = await seedVolunteer('vol-1', 'sub-vol-1', 'Elena Rostova');

      // Create two 20-unit pickups (total 40 blankets)
      const { pickup: p1 } = await createPickup(
        ddb,
        env,
        {
          inventoryId: inv.inventoryId,
          shelterId: shelter.shelterId,
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'Critical',
          scheduledWindow: 'Today 18:00',
          idempotencyKey: 'idem-pkp-life-1',
        },
        { actorId: DISPATCHER.actorId, actorName: DISPATCHER.actorName, timestamp: T0 },
      );

      // Invalid transition: Pending -> Delivered
      await expect(
        transitionPickupStatus(ddb, env, p1.pickupId, 'Delivered', DISPATCHER, {
          timestamp: T0,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      // Pending -> Claimed
      await claimPickup(ddb, env, p1.pickupId, { volunteerId: vol.volunteerId }, { timestamp: T0 });

      // Release Claimed -> Pending (inventory stays reserved, shelter stays allocated)
      const { pickup: released } = await releasePickup(
        ddb,
        env,
        p1.pickupId,
        DISPATCHER,
        { timestamp: T0 },
      );
      expect(released.status).toBe('Pending');
      expect(released.assignedVolunteerId).toBeUndefined();

      const invAfterRelease = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-central', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(invAfterRelease.reservedQuantity).toBe(20);
      const volAfterRelease = (
        await ddb.send(
          new GetCommand({
            TableName: env.volunteersTableName,
            Key: { volunteerId: vol.volunteerId },
          }),
        )
      ).Item as VolunteerRecord;
      expect(volAfterRelease.activeAssignments).toBe(0);

      // Re-claim -> In Transit
      await claimPickup(ddb, env, p1.pickupId, { volunteerId: vol.volunteerId }, { timestamp: T0 });
      const { pickup: inTransit } = await transitionPickupStatus(
        ddb,
        env,
        p1.pickupId,
        'In Transit',
        DISPATCHER,
        { timestamp: T0 },
      );
      expect(inTransit.status).toBe('In Transit');

      // Invalid: In Transit -> Cancelled
      await expect(
        transitionPickupStatus(ddb, env, p1.pickupId, 'Cancelled', DISPATCHER, {
          timestamp: T0,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      // Concurrent delivery attempts on the SAME pickup -> exactly ONE wins!
      const deliverRace = await Promise.allSettled([
        transitionPickupStatus(ddb, env, p1.pickupId, 'Delivered', DISPATCHER, {
          timestamp: `${DAY}T11:00:00.000Z`,
        }),
        transitionPickupStatus(ddb, env, p1.pickupId, 'Delivered', DISPATCHER, {
          timestamp: `${DAY}T11:00:00.000Z`,
        }),
      ]);
      expect(deliverRace.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(deliverRace.filter((r) => r.status === 'rejected')).toHaveLength(1);

      // Duplicate delivery rejected after completion
      await expect(
        transitionPickupStatus(ddb, env, p1.pickupId, 'Delivered', DISPATCHER, {
          timestamp: `${DAY}T11:05:00.000Z`,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      // Invalid: Delivered -> Cancelled
      await expect(
        transitionPickupStatus(ddb, env, p1.pickupId, 'Cancelled', DISPATCHER, {
          timestamp: `${DAY}T11:05:00.000Z`,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      // Shelter is now Partially Fulfilled (20/40)
      const shlPartial = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: shelter.shelterId },
          }),
        )
      ).Item as ShelterRecord;
      expect(shlPartial.status).toBe('Partially Fulfilled');
      expect(shlPartial.fulfilledBlankets).toBe(20);
      expect(shlPartial.allocatedBlankets).toBe(0);
      expect(shlPartial.outstandingBlankets).toBe(20);

      // Deliver second 20-unit pickup -> shelter becomes Fulfilled (40/40)
      const { pickup: p2 } = await createPickup(
        ddb,
        env,
        {
          inventoryId: inv.inventoryId,
          shelterId: shelter.shelterId,
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'Critical',
          scheduledWindow: 'Today 19:00',
          idempotencyKey: 'idem-pkp-life-2',
        },
        { actorId: DISPATCHER.actorId, actorName: DISPATCHER.actorName, timestamp: `${DAY}T11:10:00.000Z` },
      );
      await claimPickup(ddb, env, p2.pickupId, { volunteerId: vol.volunteerId }, { timestamp: `${DAY}T11:11:00.000Z` });
      await transitionPickupStatus(ddb, env, p2.pickupId, 'In Transit', DISPATCHER, { timestamp: `${DAY}T11:12:00.000Z` });
      await transitionPickupStatus(ddb, env, p2.pickupId, 'Delivered', DISPATCHER, { timestamp: `${DAY}T11:13:00.000Z` });

      const shlDone = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: shelter.shelterId },
          }),
        )
      ).Item as ShelterRecord;
      expect(shlDone.status).toBe('Fulfilled');
      expect(shlDone.fulfilledBlankets).toBe(40);
      expect(shlDone.allocatedBlankets).toBe(0);
      expect(shlDone.outstandingBlankets).toBe(0);

      const finalVol = (
        await ddb.send(
          new GetCommand({
            TableName: env.volunteersTableName,
            Key: { volunteerId: vol.volunteerId },
          }),
        )
      ).Item as VolunteerRecord;
      expect(finalVol.activeAssignments).toBe(0);
      expect(finalVol.completedDeliveries).toBe(2);
      expect(finalVol.availability).toBe('Available');

      const finalInv = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-central', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(finalInv.availableQuantity).toBe(60);
      expect(finalInv.reservedQuantity).toBe(0);

      // Verify Dashboard summary reflects exact counts
      const summary = await getDashboardSummary(ddb, env, { activityDate: DAY });
      expect(summary.availableBlankets).toBe(60);
      expect(summary.reservedBlankets).toBe(0);
      expect(summary.activeShelterRequests).toBe(0);
      expect(summary.completedDeliveries).toBe(2);
      expect(summary.availableVolunteers).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('restores inventory, shelter demand, and volunteer workload on Pending & Claimed cancellation', async () => {
    try {
      const { item: inv } = await logDonation(
        ddb,
        env,
        {
          hubId: 'hub-west',
          collectionPointName: 'Westgate Annex',
          location: '890 Oakridge St',
          district: 'West',
          itemType: 'Jacket',
          quantity: 50,
          contactName: 'Carlos Mendez',
        },
        DISPATCHER,
        { timestamp: T0 },
      );
      const { shelter } = await createShelter(
        ddb,
        env,
        {
          shelterName: 'Cedar Ridge',
          location: '640 Ridgeway',
          district: 'West',
          requiredBlankets: 0,
          requiredJackets: 30,
          priority: 'High',
          neededBy: `${DAY}T22:00:00.000Z`,
          capacityGuests: 60,
          contactPerson: 'Thomas Nguyen',
        },
        DISPATCHER,
        { timestamp: T0 },
      );
      const vol = await seedVolunteer('vol-c', 'sub-vol-c', 'Daniel Cho');

      const { pickup: p } = await createPickup(
        ddb,
        env,
        {
          inventoryId: inv.inventoryId,
          shelterId: shelter.shelterId,
          bundleQuantity: 2,
          unitCount: 20,
          priority: 'High',
          scheduledWindow: 'Today',
          idempotencyKey: 'idem-cancel-claimed-1',
        },
        { actorId: DISPATCHER.actorId, actorName: DISPATCHER.actorName, timestamp: T0 },
      );
      await claimPickup(ddb, env, p.pickupId, { volunteerId: vol.volunteerId }, { timestamp: T0 });

      // Off-duty must be rejected while active assignment exists
      await expect(
        updateVolunteerAvailability(ddb, env, vol.volunteerId, 'Off Duty', 2, DISPATCHER, {
          timestamp: T0,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', statusCode: 409 });

      // Cancel Claimed pickup
      const { pickup: cancelled } = await transitionPickupStatus(
        ddb,
        env,
        p.pickupId,
        'Cancelled',
        DISPATCHER,
        { timestamp: `${DAY}T10:30:00.000Z` },
      );
      expect(cancelled.status).toBe('Cancelled');

      const invAfter = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-west', itemType: 'Jacket' },
          }),
        )
      ).Item as InventoryRecord;
      expect(invAfter.availableQuantity).toBe(50);
      expect(invAfter.reservedQuantity).toBe(0);

      const shlAfter = (
        await ddb.send(
          new GetCommand({
            TableName: env.sheltersTableName,
            Key: { shelterId: shelter.shelterId },
          }),
        )
      ).Item as ShelterRecord;
      expect(shlAfter.allocatedJackets).toBe(0);
      expect(shlAfter.outstandingJackets).toBe(30);

      const volAfter = (
        await ddb.send(
          new GetCommand({
            TableName: env.volunteersTableName,
            Key: { volunteerId: vol.volunteerId },
          }),
        )
      ).Item as VolunteerRecord;
      expect(volAfter.activeAssignments).toBe(0);

      // Now Off Duty succeeds
      const updatedVol = await updateVolunteerAvailability(
        ddb,
        env,
        vol.volunteerId,
        'Off Duty',
        volAfter.version,
        DISPATCHER,
        { timestamp: `${DAY}T10:35:00.000Z` },
      );
      expect(updatedVol.availability).toBe('Off Duty');
    } finally {
      await cleanup();
    }
  });

  it('prevents concurrent stock adjustments with optimistic locking and paginates activities chronologically without scans', async () => {
    try {
      await logDonation(
        ddb,
        env,
        {
          hubId: 'hub-east',
          collectionPointName: 'Harborview',
          location: '75 Pier Rd',
          district: 'East',
          itemType: 'Blanket',
          quantity: 50,
          contactName: 'Mei-Ling Zhou',
        },
        DISPATCHER,
        { timestamp: `${DAY}T10:01:00.000Z` },
      );
      await logDonation(
        ddb,
        env,
        {
          hubId: 'hub-east',
          collectionPointName: 'Harborview',
          location: '75 Pier Rd',
          district: 'East',
          itemType: 'Jacket',
          quantity: 30,
          contactName: 'Mei-Ling Zhou',
        },
        DISPATCHER,
        { timestamp: `${DAY}T10:02:00.000Z` },
      );

      // Query inventory by district via GSI
      const eastItems = await listInventory(ddb, env, { district: 'East' });
      expect(eastItems).toHaveLength(2);

      // Concurrent adjustments with SAME expectedVersion=1 -> exactly one wins
      const race = await Promise.allSettled([
        adjustStock(
          ddb,
          env,
          'hub-east',
          'Blanket',
          { delta: -10, expectedVersion: 1 },
          DISPATCHER,
          { timestamp: `${DAY}T10:03:00.000Z` },
        ),
        adjustStock(
          ddb,
          env,
          'hub-east',
          'Blanket',
          { delta: -15, expectedVersion: 1 },
          DISPATCHER,
          { timestamp: `${DAY}T10:03:00.000Z` },
        ),
      ]);
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(
        ((race.find((r) => r.status === 'rejected') as PromiseRejectedResult)
          .reason as AppError).statusCode,
      ).toBe(409);

      // Negative stock rejected
      const latest = (
        await ddb.send(
          new GetCommand({
            TableName: env.inventoryTableName,
            Key: { hubId: 'hub-east', itemType: 'Blanket' },
          }),
        )
      ).Item as InventoryRecord;
      await expect(
        adjustStock(
          ddb,
          env,
          'hub-east',
          'Blanket',
          { delta: -100, expectedVersion: latest.version },
          DISPATCHER,
          { timestamp: `${DAY}T10:04:00.000Z` },
        ),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_INVENTORY', statusCode: 409 });

      // Paginated activity query (descending chronological, limit 2 per page)
      const page1 = await listActivities(ddb, env, { date: DAY, limit: 2 });
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toBeTruthy();
      expect(page1.items[0]!.timestamp >= page1.items[1]!.timestamp).toBe(true);

      const page2 = await listActivities(ddb, env, {
        date: DAY,
        limit: 2,
        cursor: page1.nextCursor!,
      });
      expect(page2.items).toHaveLength(1);
      expect(page2.nextCursor).toBeNull();

      // Verify GSI-ByStatusPriority shelter filtering works
      await createShelter(
        ddb,
        env,
        {
          shelterName: 'East Shelter',
          location: '10 Wharf',
          district: 'East',
          requiredBlankets: 10,
          requiredJackets: 10,
          priority: 'High',
          neededBy: `${DAY}T21:00:00.000Z`,
          capacityGuests: 40,
          contactPerson: 'Nadia Hassan',
        },
        DISPATCHER,
        { timestamp: `${DAY}T10:05:00.000Z` },
      );
      const highOpen = await listShelters(ddb, env, {
        status: 'Open',
        priority: 'High',
      });
      expect(highOpen).toHaveLength(1);

      // Verify volunteer /me lookup via GSI-ByCognitoSub & RBAC check
      await seedVolunteer('vol-me', 'sub-me', 'Priya Sharma');
      const me = await getVolunteerMe(ddb, env, 'sub-me');
      expect(me.volunteer.volunteerId).toBe('vol-me');

      const otherCaller = extractCallerContext({
        requestContext: {
          authorizer: {
            jwt: { claims: { sub: 'sub-other', 'cognito:groups': ['Volunteer'] } },
          },
        },
      } as unknown as APIGatewayProxyEventV2);
      expect(() =>
        assertSelfOrCoordinator(otherCaller, me.volunteer.cognitoSub),
      ).toThrowError(/not authorized/);

      // Ensure no stray pickup items leaked
      const allPickups = (
        await ddb.send(new ScanCommand({ TableName: env.pickupsTableName }))
      ).Items as PickupMetaRecord[];
      expect(
        allPickups.filter((p) => !p.pickupId.startsWith('IDEM#')),
      ).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});
