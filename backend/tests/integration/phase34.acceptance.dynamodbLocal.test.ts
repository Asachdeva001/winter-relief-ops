import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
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
  assertCoordinator,
  assertSelfOrCoordinator,
  assertVolunteer,
  type CallerContext,
} from '../../src/lib/auth.js';
import { listActivities } from '../../src/services/activityService.js';
import { getDashboardSummary } from '../../src/services/dashboardService.js';
import {
  listInventory,
  logDonation,
} from '../../src/services/inventoryService.js';
import {
  claimPickup,
  createPickup,
  listPickups,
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
  onboardVolunteer,
  updateVolunteerAvailability,
} from '../../src/services/volunteerService.js';
import type {
  InventoryRecord,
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
const ts = (hhmm: string) => `${DAY}T${hhmm}:00.000Z`;

const COORD_CALLER: CallerContext = {
  isAuthenticated: true,
  actorId: 'sub-coord-demo',
  actorName: 'Operations Coordinator',
  cognitoSub: 'sub-coord-demo',
  email: 'coordinator.demo@example.test',
  roles: ['Coordinator'],
  hasRoleConflict: false,
};

function makeVolunteerCaller(
  sub: string,
  email: string,
  name: string,
): CallerContext {
  return {
    isAuthenticated: true,
    actorId: sub,
    actorName: name,
    cognitoSub: sub,
    email,
    roles: ['Volunteer'],
    hasRoleConflict: false,
  };
}

function makeJwtEvent(claims?: Record<string, unknown>): APIGatewayProxyEventV2 {
  return {
    requestContext: claims
      ? { authorizer: { jwt: { claims } } }
      : {},
  } as unknown as APIGatewayProxyEventV2;
}

describeLocal('Phase 3.4 — End-to-End Acceptance Suite (DynamoDB Local)', () => {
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
    const s = `p34-${Date.now()}-${counter}`;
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

  async function seedSyntheticDemoScenario() {
    // 3 donation hubs (6 inventory records)
    const centralBlankets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-central',
          collectionPointName: 'Central Community Hall',
          location: '100 Civic Plaza, Central',
          district: 'Central',
          itemType: 'Blanket',
          quantity: 150,
          contactName: 'Synthetic Hub Lead A',
          idempotencyKey: 'idem-seed-inv-1',
        },
        COORD_CALLER,
        { timestamp: ts('07:00') },
      )
    ).item;

    const centralJackets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-central',
          collectionPointName: 'Central Community Hall',
          location: '100 Civic Plaza, Central',
          district: 'Central',
          itemType: 'Jacket',
          quantity: 85,
          contactName: 'Synthetic Hub Lead A',
          idempotencyKey: 'idem-seed-inv-2',
        },
        COORD_CALLER,
        { timestamp: ts('07:05') },
      )
    ).item;

    const northBlankets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-north',
          collectionPointName: 'Northside Library Depot',
          location: '420 Birch Road, North',
          district: 'North',
          itemType: 'Blanket',
          quantity: 100,
          contactName: 'Synthetic Hub Lead B',
          idempotencyKey: 'idem-seed-inv-3',
        },
        COORD_CALLER,
        { timestamp: ts('07:10') },
      )
    ).item;

    const northJackets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-north',
          collectionPointName: 'Northside Library Depot',
          location: '420 Birch Road, North',
          district: 'North',
          itemType: 'Jacket',
          quantity: 60,
          contactName: 'Synthetic Hub Lead B',
          idempotencyKey: 'idem-seed-inv-4',
        },
        COORD_CALLER,
        { timestamp: ts('07:15') },
      )
    ).item;

    const eastBlankets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-east',
          collectionPointName: 'Eastside Civic Annex',
          location: '88 Harbor Way, East',
          district: 'East',
          itemType: 'Blanket',
          quantity: 80,
          contactName: 'Synthetic Hub Lead C',
          idempotencyKey: 'idem-seed-inv-5',
        },
        COORD_CALLER,
        { timestamp: ts('07:20') },
      )
    ).item;

    const eastJackets = (
      await logDonation(
        ddb,
        env,
        {
          hubId: 'demo-hub-east',
          collectionPointName: 'Eastside Civic Annex',
          location: '88 Harbor Way, East',
          district: 'East',
          itemType: 'Jacket',
          quantity: 35,
          contactName: 'Synthetic Hub Lead C',
          idempotencyKey: 'idem-seed-inv-6',
        },
        COORD_CALLER,
        { timestamp: ts('07:25') },
      )
    ).item;

    // 4 shelters
    const shlCritical = (
      await createShelter(
        ddb,
        env,
        {
          shelterName: 'Mercy Creek Night Shelter',
          location: '214 Foundry St, Central',
          district: 'Central',
          requiredBlankets: 50,
          requiredJackets: 30,
          priority: 'Critical',
          neededBy: ts('20:00'),
          capacityGuests: 140,
          contactPerson: 'Synthetic Shelter Contact A',
          idempotencyKey: 'idem-seed-shl-1',
        },
        COORD_CALLER,
        { timestamp: ts('07:30') },
      )
    ).shelter;

    const shlHigh = (
      await createShelter(
        ddb,
        env,
        {
          shelterName: 'Pinewood Family Refuge',
          location: '790 Elmwood Dr, North',
          district: 'North',
          requiredBlankets: 40,
          requiredJackets: 25,
          priority: 'High',
          neededBy: ts('21:30'),
          capacityGuests: 96,
          contactPerson: 'Synthetic Shelter Contact B',
          idempotencyKey: 'idem-seed-shl-2',
        },
        COORD_CALLER,
        { timestamp: ts('07:35') },
      )
    ).shelter;

    const shlPartial = (
      await createShelter(
        ddb,
        env,
        {
          shelterName: 'Harbor Veterans Lodge',
          location: '19 Wharf Lane, East',
          district: 'East',
          requiredBlankets: 40,
          requiredJackets: 20,
          priority: 'Medium',
          neededBy: `${DAY}T23:00:00.000Z`,
          capacityGuests: 64,
          contactPerson: 'Synthetic Shelter Contact C',
          idempotencyKey: 'idem-seed-shl-3',
        },
        COORD_CALLER,
        { timestamp: ts('07:40') },
      )
    ).shelter;

    const shlFulfilled = (
      await createShelter(
        ddb,
        env,
        {
          shelterName: 'Southside Hope Station',
          location: '52 Willow Ave, East',
          district: 'East',
          requiredBlankets: 0,
          requiredJackets: 15,
          priority: 'Low',
          neededBy: ts('16:00'),
          capacityGuests: 48,
          contactPerson: 'Synthetic Shelter Contact D',
          idempotencyKey: 'idem-seed-shl-4',
        },
        COORD_CALLER,
        { timestamp: ts('07:45') },
      )
    ).shelter;

    // 4 synthetic volunteers via real onboarding flow
    const cVol1 = makeVolunteerCaller('sub-demo-v1', 'asha.verma@example.test', 'Asha Verma');
    const cVol2 = makeVolunteerCaller('sub-demo-v2', 'tomas.rivera@example.test', 'Tomas Rivera');
    const cVol3 = makeVolunteerCaller('sub-demo-v3', 'noor.haddad@example.test', 'Noor Haddad');
    const cVol4 = makeVolunteerCaller('sub-demo-v4', 'kieran.patel@example.test', 'Kieran Patel');

    const v1 = (await onboardVolunteer(ddb, env, { name: 'Asha Verma (Demo)', phone: '(555) 010-1001', neighborhood: 'Central', vehicleType: 'SUV' }, cVol1, { timestamp: ts('07:50') })).volunteer;
    const v2 = (await onboardVolunteer(ddb, env, { name: 'Tomas Rivera (Demo)', phone: '(555) 010-1002', neighborhood: 'North', vehicleType: 'Cargo Van' }, cVol2, { timestamp: ts('07:51') })).volunteer;
    const v3 = (await onboardVolunteer(ddb, env, { name: 'Noor Haddad (Demo)', phone: '(555) 010-1003', neighborhood: 'East', vehicleType: 'Hatchback' }, cVol3, { timestamp: ts('07:52') })).volunteer;
    const v4 = (await onboardVolunteer(ddb, env, { name: 'Kieran Patel (Demo)', phone: '(555) 010-1004', neighborhood: 'Central', vehicleType: 'Sedan' }, cVol4, { timestamp: ts('07:53') })).volunteer;

    await updateVolunteerAvailability(ddb, env, v1.volunteerId, 'Available', v1.version, cVol1, { timestamp: ts('07:55') });
    await updateVolunteerAvailability(ddb, env, v2.volunteerId, 'Available', v2.version, cVol2, { timestamp: ts('07:56') });
    await updateVolunteerAvailability(ddb, env, v3.volunteerId, 'Available', v3.version, cVol3, { timestamp: ts('07:57') });
    // v4 stays Off Duty

    return {
      inventory: {
        centralBlankets,
        centralJackets,
        northBlankets,
        northJackets,
        eastBlankets,
        eastJackets,
      },
      shelters: { shlCritical, shlHigh, shlPartial, shlFulfilled },
      volunteers: { v1, v2, v3, v4 },
      callers: { cVol1, cVol2, cVol3, cVol4 },
    };
  }

  it('executes full 15-scenario E2E acceptance workflow across Coordinator, Volunteers, concurrency, RBAC, pagination, and privacy', async () => {
    try {
      const seed = await seedSyntheticDemoScenario();

      // Create 6 pickups covering all 5 states
      const p1Pending = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.centralBlankets.inventoryId,
            shelterId: seed.shelters.shlCritical.shelterId,
            bundleQuantity: 3,
            unitCount: 30,
            priority: 'Critical',
            scheduledWindow: 'Today 18:00',
            idempotencyKey: 'idem-p34-p1',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:00') },
        )
      ).pickup;

      const p2Claimed = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.centralJackets.inventoryId,
            shelterId: seed.shelters.shlCritical.shelterId,
            bundleQuantity: 2,
            unitCount: 15,
            priority: 'Critical',
            scheduledWindow: 'Today 18:30',
            idempotencyKey: 'idem-p34-p2',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:02') },
        )
      ).pickup;
      await claimPickup(ddb, env, p2Claimed.pickupId, { volunteerId: seed.volunteers.v1.volunteerId }, { timestamp: ts('08:05') });

      const p3Transit = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.northBlankets.inventoryId,
            shelterId: seed.shelters.shlHigh.shelterId,
            bundleQuantity: 2,
            unitCount: 20,
            priority: 'High',
            scheduledWindow: 'Today 17:00',
            idempotencyKey: 'idem-p34-p3',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:06') },
        )
      ).pickup;
      await claimPickup(ddb, env, p3Transit.pickupId, { volunteerId: seed.volunteers.v2.volunteerId }, { timestamp: ts('08:08') });
      await transitionPickupStatus(ddb, env, p3Transit.pickupId, 'In Transit', seed.callers.cVol2, { timestamp: ts('08:10') });

      const p4Delivered = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.eastBlankets.inventoryId,
            shelterId: seed.shelters.shlPartial.shelterId,
            bundleQuantity: 3,
            unitCount: 25,
            priority: 'Medium',
            scheduledWindow: 'Today 08:00',
            idempotencyKey: 'idem-p34-p4',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:12') },
        )
      ).pickup;
      await claimPickup(ddb, env, p4Delivered.pickupId, { volunteerId: seed.volunteers.v3.volunteerId }, { timestamp: ts('08:14') });
      await transitionPickupStatus(ddb, env, p4Delivered.pickupId, 'In Transit', seed.callers.cVol3, { timestamp: ts('08:16') });
      await transitionPickupStatus(ddb, env, p4Delivered.pickupId, 'Delivered', seed.callers.cVol3, { timestamp: ts('08:18') });

      const p5Fulfilled = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.northJackets.inventoryId,
            shelterId: seed.shelters.shlFulfilled.shelterId,
            bundleQuantity: 2,
            unitCount: 15,
            priority: 'Low',
            scheduledWindow: 'Today 07:30',
            idempotencyKey: 'idem-p34-p5',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:20') },
        )
      ).pickup;
      await claimPickup(ddb, env, p5Fulfilled.pickupId, { volunteerId: seed.volunteers.v3.volunteerId }, { timestamp: ts('08:22') });
      await transitionPickupStatus(ddb, env, p5Fulfilled.pickupId, 'In Transit', seed.callers.cVol3, { timestamp: ts('08:24') });
      await transitionPickupStatus(ddb, env, p5Fulfilled.pickupId, 'Delivered', seed.callers.cVol3, { timestamp: ts('08:26') });

      const p6Cancelled = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.eastJackets.inventoryId,
            shelterId: seed.shelters.shlHigh.shelterId,
            bundleQuantity: 1,
            unitCount: 10,
            priority: 'High',
            scheduledWindow: 'Today 16:00',
            idempotencyKey: 'idem-p34-p6',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:28') },
        )
      ).pickup;
      await transitionPickupStatus(ddb, env, p6Cancelled.pickupId, 'Cancelled', COORD_CALLER, { timestamp: ts('08:30') });

      // Scenario 1 & 3: Coordinator dashboard summary & reconciled inventory/shelters
      const summary = await getDashboardSummary(ddb, env, { activityDate: DAY });
      expect(summary.availableBlankets).toBe(255); // 120 + 80 + 55
      expect(summary.availableJackets).toBe(150); // 70 + 45 + 35
      expect(summary.reservedBlankets).toBe(50); // 30 (p1) + 20 (p3)
      expect(summary.reservedJackets).toBe(15); // 15 (p2)
      expect(summary.activeShelterRequests).toBe(3);
      expect(summary.criticalShelterRequests).toBe(1);
      expect(summary.pendingPickups).toBe(1);
      expect(summary.claimedPickups).toBe(1);
      expect(summary.inTransitPickups).toBe(1);
      expect(summary.completedDeliveries).toBe(2);

      const invRows = await listInventory(ddb, env, {});
      expect(invRows).toHaveLength(6);
      const shelterRows = await listShelters(ddb, env, {});
      expect(shelterRows).toHaveLength(4);
      for (const s of shelterRows) {
        expect(s.requiredBlankets).toBe(
          s.allocatedBlankets + s.fulfilledBlankets + s.outstandingBlankets,
        );
        expect(s.requiredJackets).toBe(
          s.allocatedJackets + s.fulfilledJackets + s.outstandingJackets,
        );
      }

      // Manual Fulfilled override blocked
      await expect(
        updateShelter(
          ddb,
          env,
          seed.shelters.shlCritical.shelterId,
          { status: 'Fulfilled', expectedVersion: 3 },
          COORD_CALLER,
          { timestamp: ts('08:31') },
        ),
      ).rejects.toMatchObject({ statusCode: 409 });

      // Scenario 4: Coordinator releases Claimed pickup -> returns to Pending, stock stays reserved
      await releasePickup(ddb, env, p2Claimed.pickupId, COORD_CALLER, { timestamp: ts('08:35') });
      const v1AfterRelease = (
        await ddb.send(new GetCommand({ TableName: env.volunteersTableName, Key: { volunteerId: seed.volunteers.v1.volunteerId } }))
      ).Item as VolunteerRecord;
      expect(v1AfterRelease.activeAssignments).toBe(0);

      // Scenario 10: Concurrent volunteers claim the SAME Pending pickup -> exactly 1 wins
      const claimRace = await Promise.allSettled([
        claimPickup(ddb, env, p1Pending.pickupId, { volunteerId: seed.volunteers.v1.volunteerId }, { timestamp: ts('08:40') }),
        claimPickup(ddb, env, p1Pending.pickupId, { volunteerId: seed.volunteers.v3.volunteerId }, { timestamp: ts('08:40') }),
      ]);
      expect(claimRace.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(claimRace.filter((r) => r.status === 'rejected')).toHaveLength(1);

      // Scenario 11: Off Duty volunteer (v4) cannot claim
      await expect(
        claimPickup(ddb, env, p2Claimed.pickupId, { volunteerId: seed.volunteers.v4.volunteerId }, { timestamp: ts('08:41') }),
      ).rejects.toMatchObject({ statusCode: 409 });

      // Scenario 12: Volunteer workload limit (max 2) enforced
      const v1Cur = await getVolunteerMe(ddb, env, 'sub-demo-v1');
      if (v1Cur.volunteer.activeAssignments === 1) {
        await claimPickup(ddb, env, p2Claimed.pickupId, { volunteerId: seed.volunteers.v1.volunteerId }, { timestamp: ts('08:42') });
      } else {
        await claimPickup(ddb, env, p2Claimed.pickupId, { volunteerId: seed.volunteers.v3.volunteerId }, { timestamp: ts('08:42') });
      }
      const winnerVolId = v1Cur.volunteer.activeAssignments === 1 ? seed.volunteers.v1.volunteerId : seed.volunteers.v3.volunteerId;
      const pExtra = (
        await createPickup(
          ddb,
          env,
          {
            inventoryId: seed.inventory.centralBlankets.inventoryId,
            shelterId: seed.shelters.shlCritical.shelterId,
            bundleQuantity: 2,
            unitCount: 20,
            priority: 'Critical',
            scheduledWindow: 'Today 20:00',
            idempotencyKey: 'idem-p34-extra',
          },
          { actorId: COORD_CALLER.actorId, actorName: COORD_CALLER.actorName, timestamp: ts('08:43') },
        )
      ).pickup;
      await expect(
        claimPickup(ddb, env, pExtra.pickupId, { volunteerId: winnerVolId }, { timestamp: ts('08:44') }),
      ).rejects.toMatchObject({ statusCode: 409 });

      // Scenario 13: Duplicate delivery & invalid transitions rejected
      await expect(
        transitionPickupStatus(ddb, env, p4Delivered.pickupId, 'Delivered', COORD_CALLER, { timestamp: ts('08:45') }),
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        transitionPickupStatus(ddb, env, pExtra.pickupId, 'Delivered', COORD_CALLER, { timestamp: ts('08:45') }),
      ).rejects.toMatchObject({ statusCode: 409 });
      await expect(
        transitionPickupStatus(ddb, env, p3Transit.pickupId, 'Cancelled', COORD_CALLER, { timestamp: ts('08:45') }),
      ).rejects.toMatchObject({ statusCode: 409 });

      // Scenario 5: Cancel pExtra (Pending) restores 20 blankets & demand
      await transitionPickupStatus(ddb, env, pExtra.pickupId, 'Cancelled', COORD_CALLER, { timestamp: ts('08:46') });
      const centralAfterCancel = (
        await ddb.send(new GetCommand({ TableName: env.inventoryTableName, Key: { hubId: 'demo-hub-central', itemType: 'Blanket' } }))
      ).Item as InventoryRecord;
      expect(centralAfterCancel.availableQuantity).toBe(120);
      expect(centralAfterCancel.reservedQuantity).toBe(30);

      // Scenario 14: RBAC boundaries & Volunteer pickup isolation
      expect(() => assertCoordinator(makeJwtEvent(undefined))).toThrowError(
        expect.objectContaining({ statusCode: 401 }),
      );
      expect(() =>
        assertCoordinator(makeJwtEvent({ sub: 'sub-demo-v1', 'cognito:groups': ['Volunteer'] })),
      ).toThrowError(expect.objectContaining({ statusCode: 403 }));
      expect(() =>
        assertVolunteer(makeJwtEvent({ sub: 'sub-coord-demo', 'cognito:groups': ['Coordinator'] })),
      ).toThrowError(expect.objectContaining({ statusCode: 403 }));
      expect(() =>
        assertSelfOrCoordinator(
          makeJwtEvent({ sub: 'sub-demo-v1', 'cognito:groups': ['Volunteer'] }),
          'sub-demo-v2',
        ),
      ).toThrowError(expect.objectContaining({ statusCode: 403 }));

      const vol2Pickups = await listPickups(ddb, env, {
        isCoordinator: false,
        volunteerId: seed.volunteers.v2.volunteerId,
        limit: 50,
      });
      // Volunteer sees only Pending (unassigned) + their own assigned pickups — never other volunteers' active/delivered runs
      expect(
        vol2Pickups.items.every(
          (p) =>
            p.status === 'Pending' ||
            p.assignedVolunteerId === seed.volunteers.v2.volunteerId,
        ),
      ).toBe(true);
      expect(
        vol2Pickups.items.some((p) => p.pickupId === p3Transit.pickupId),
      ).toBe(true);

      // Coordinator sees all pickups across all statuses (zero scan)
      const coordPickups = await listPickups(ddb, env, {
        isCoordinator: true,
        limit: 50,
      });
      expect(coordPickups.items.length).toBeGreaterThanOrEqual(6);

      // Scenario 15: Activity pagination & zero email/sub exposure
      const actPage1 = await listActivities(ddb, env, { date: DAY, limit: 5 });
      expect(actPage1.items).toHaveLength(5);
      expect(actPage1.nextCursor).toBeTruthy();
      const actPage2 = await listActivities(ddb, env, {
        date: DAY,
        limit: 5,
        cursor: actPage1.nextCursor!,
      });
      expect(actPage2.items.length).toBeGreaterThan(0);

      for (const act of [...actPage1.items, ...actPage2.items, ...summary.recentActivity]) {
        expect(act.actorName).not.toMatch(/@/);
        expect(act).not.toHaveProperty('actorId');
      }

      // Final spot-check: Southside Hope shelter is Fulfilled
      const doneShl = (
        await ddb.send(new GetCommand({ TableName: env.sheltersTableName, Key: { shelterId: seed.shelters.shlFulfilled.shelterId } }))
      ).Item as ShelterRecord;
      expect(doneShl.status).toBe('Fulfilled');
      expect(doneShl.fulfilledJackets).toBe(15);
      expect(doneShl.outstandingJackets).toBe(0);
    } finally {
      await cleanup();
    }
  });
});
