import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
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
import type { CallerContext } from '../../src/lib/auth.js';
import { AppError } from '../../src/lib/errors.js';
import {
  getVolunteerMe,
  linkVolunteerToCognitoSub,
} from '../../src/services/volunteerService.js';
import { handler as claimPickupHandler } from '../../src/handlers/claimPickup.js';
import { handler as releasePickupHandler } from '../../src/handlers/releasePickup.js';
import { handler as updatePickupStatusHandler } from '../../src/handlers/updatePickupStatus.js';
import { handler as logDonationHandler } from '../../src/handlers/logDonation.js';
import { handler as listVolunteersHandler } from '../../src/handlers/listVolunteers.js';
import { handler as dashboardSummaryHandler } from '../../src/handlers/getDashboardSummary.js';
import { createPickup } from '../../src/services/pickupService.js';
import { logDonation } from '../../src/services/inventoryService.js';
import { createShelter } from '../../src/services/shelterService.js';
import type { VolunteerRecord } from '../../src/types/domain.js';

const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
const describeLocal = endpoint ? describe : describe.skip;

function assertLocalEndpoint(url: string): void {
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error(`Refusing non-local DynamoDB endpoint: ${url}`);
  }
}

const T0 = '2026-12-20T12:00:00.000Z';
const COORD: CallerContext = {
  isAuthenticated: true,
  actorId: 'sub-coord',
  actorName: 'Coordinator',
  cognitoSub: 'sub-coord',
  roles: ['Coordinator'],
};

function makeApiEvent(params: {
  method: string;
  path: string;
  pathParameters?: Record<string, string>;
  body?: unknown;
  claims?: Record<string, unknown>;
}): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: `${params.method} ${params.path}`,
    rawPath: params.path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    pathParameters: params.pathParameters,
    body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-p2d',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: params.method,
        path: params.path,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: `req-${Date.now()}`,
      routeKey: `${params.method} ${params.path}`,
      stage: 'test',
      time: T0,
      timeEpoch: 0,
      ...(params.claims ? { authorizer: { jwt: { claims: params.claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describeLocal('Phase 2D — Cognito Identity Mapping & Handler RBAC (DynamoDB Local)', () => {
  let rawClient: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  let env: BackendEnvConfig;
  let counter = 0;

  beforeAll(() => {
    assertLocalEndpoint(endpoint!);
    process.env.DYNAMODB_ENDPOINT = endpoint!;
    process.env.AWS_REGION = 'ap-south-1';
    process.env.AWS_ACCESS_KEY_ID = 'local';
    process.env.AWS_SECRET_ACCESS_KEY = 'local';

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
    const s = `p2d-${Date.now()}-${counter}`;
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

    process.env.INVENTORY_TABLE_NAME = env.inventoryTableName;
    process.env.SHELTERS_TABLE_NAME = env.sheltersTableName;
    process.env.PICKUPS_TABLE_NAME = env.pickupsTableName;
    process.env.VOLUNTEERS_TABLE_NAME = env.volunteersTableName;
    process.env.ACTIVITIES_TABLE_NAME = env.activitiesTableName;
    process.env.MAX_VOLUNTEER_ACTIVE_ASSIGNMENTS = '2';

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
          { AttributeName: 'assignedVolunteerId', AttributeType: 'S' },
          { AttributeName: 'volunteerSortKey', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'pickupId', KeyType: 'HASH' },
          { AttributeName: 'recordKey', KeyType: 'RANGE' },
        ],
        GlobalSecondaryIndexes: [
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
        ],
        KeySchema: [
          { AttributeName: 'activityPartition', KeyType: 'HASH' },
          { AttributeName: 'activitySortKey', KeyType: 'RANGE' },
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

  async function seedUnlinkedVolunteer(id: string, name: string) {
    const vol: VolunteerRecord = {
      volunteerId: id,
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
  }

  it('enforces 1:1 Cognito sub mapping atomically and rejects duplicate or re-linked identities', async () => {
    try {
      await seedUnlinkedVolunteer('vol-1', 'Elena Rostova');
      await seedUnlinkedVolunteer('vol-2', 'Daniel Cho');

      // Concurrent attempt to bind the same cognitoSub to two different volunteer profiles
      const race = await Promise.allSettled([
        linkVolunteerToCognitoSub(ddb, env, 'vol-1', 'sub-unique-1', COORD, {
          timestamp: T0,
        }),
        linkVolunteerToCognitoSub(ddb, env, 'vol-2', 'sub-unique-1', COORD, {
          timestamp: T0,
        }),
      ]);

      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(
        ((race.find((r) => r.status === 'rejected') as PromiseRejectedResult)
          .reason as AppError).statusCode,
      ).toBe(409);

      const winner = (
        race.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{
          volunteerId: string;
        }>
      ).value;

      // Re-linking the already-linked volunteer to a different sub must fail with 409
      await expect(
        linkVolunteerToCognitoSub(
          ddb,
          env,
          winner.volunteerId,
          'sub-different-99',
          COORD,
          { timestamp: T0 },
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });

      // Valid sub resolves the winner
      const me = await getVolunteerMe(ddb, env, 'sub-unique-1');
      expect(me.volunteer.volunteerId).toBe(winner.volunteerId);

      // Unknown sub fails safely with 404
      await expect(
        getVolunteerMe(ddb, env, 'sub-does-not-exist'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404 });
    } finally {
      await cleanup();
    }
  });

  it('enforces authorization matrix end-to-end inside handlers with JWT claim fixtures', async () => {
    try {
      await seedUnlinkedVolunteer('vol-a', 'Elena Rostova');
      await seedUnlinkedVolunteer('vol-b', 'Daniel Cho');
      await linkVolunteerToCognitoSub(ddb, env, 'vol-a', 'sub-vol-a', COORD);
      await linkVolunteerToCognitoSub(ddb, env, 'vol-b', 'sub-vol-b', COORD);

      const { item: inv } = await logDonation(
        ddb,
        env,
        {
          hubId: 'hub-1',
          collectionPointName: 'St. Mark',
          location: '412 Cedar',
          district: 'Central',
          itemType: 'Blanket',
          quantity: 50,
          contactName: 'Hannah',
        },
        COORD,
      );
      const { shelter } = await createShelter(
        ddb,
        env,
        {
          shelterName: 'Mercy Haven',
          location: '214 Foundry',
          district: 'Central',
          requiredBlankets: 40,
          requiredJackets: 0,
          priority: 'Critical',
          neededBy: '2026-12-20T22:00:00.000Z',
          capacityGuests: 80,
          contactPerson: 'Miriam',
        },
        COORD,
      );
      const { pickup } = await createPickup(ddb, env, {
        inventoryId: inv.inventoryId,
        shelterId: shelter.shelterId,
        bundleQuantity: 2,
        unitCount: 20,
        priority: 'Critical',
        scheduledWindow: 'Today',
        idempotencyKey: 'idem-rbac-1',
      });

      const volAClaims = {
        sub: 'sub-vol-a',
        email: 'vola@blanketrun.org',
        'cognito:groups': ['Volunteer'],
      };
      const volBClaims = {
        sub: 'sub-vol-b',
        email: 'volb@blanketrun.org',
        'cognito:groups': ['Volunteer'],
      };
      const coordClaims = {
        sub: 'sub-coord',
        email: 'coord@blanketrun.org',
        'cognito:groups': ['Coordinator'],
      };

      // Volunteer DENIED on Coordinator-only endpoints (403)
      const volDonate = (await logDonationHandler(
        makeApiEvent({
          method: 'POST',
          path: '/inventory/donations',
          claims: volAClaims,
          body: {
            collectionPointName: 'X',
            location: 'Y',
            district: 'Central',
            itemType: 'Blanket',
            quantity: 10,
            contactName: 'Z',
          },
        }),
      )) as { statusCode: number };
      expect(volDonate.statusCode).toBe(403);

      const volListVols = (await listVolunteersHandler(
        makeApiEvent({
          method: 'GET',
          path: '/volunteers',
          claims: volAClaims,
        }),
      )) as { statusCode: number };
      expect(volListVols.statusCode).toBe(403);

      const volDashboard = (await dashboardSummaryHandler(
        makeApiEvent({
          method: 'GET',
          path: '/dashboard/summary',
          claims: volAClaims,
        }),
      )) as { statusCode: number };
      expect(volDashboard.statusCode).toBe(403);

      // Coordinator ALLOWED on GET /volunteers and does NOT leak cognitoSub
      const coordListVols = (await listVolunteersHandler(
        makeApiEvent({
          method: 'GET',
          path: '/volunteers',
          claims: coordClaims,
        }),
      )) as { statusCode: number; body: string };
      expect(coordListVols.statusCode).toBe(200);
      expect(coordListVols.body.includes('cognitoSub')).toBe(false);

      // Volunteer A CANNOT spoof vol-b in claim body (403)
      const spoofClaim = (await claimPickupHandler(
        makeApiEvent({
          method: 'POST',
          path: `/pickups/${pickup.pickupId}/claim`,
          pathParameters: { pickupId: pickup.pickupId },
          claims: volAClaims,
          body: { volunteerId: 'vol-b', actorId: 'sub-coord', role: 'Coordinator' },
        }),
      )) as { statusCode: number };
      expect(spoofClaim.statusCode).toBe(403);

      // Volunteer A claims pickup using verified Cognito sub (no body required)
      const okClaim = (await claimPickupHandler(
        makeApiEvent({
          method: 'POST',
          path: `/pickups/${pickup.pickupId}/claim`,
          pathParameters: { pickupId: pickup.pickupId },
          claims: volAClaims,
        }),
      )) as { statusCode: number; body: string };
      expect(okClaim.statusCode).toBe(200);
      expect(JSON.parse(okClaim.body).pickup.assignedVolunteerId).toBe('vol-a');

      // Volunteer B CANNOT release or transition Volunteer A's pickup (403)
      const crossRelease = (await releasePickupHandler(
        makeApiEvent({
          method: 'POST',
          path: `/pickups/${pickup.pickupId}/release`,
          pathParameters: { pickupId: pickup.pickupId },
          claims: volBClaims,
        }),
      )) as { statusCode: number };
      expect(crossRelease.statusCode).toBe(403);

      const crossStatus = (await updatePickupStatusHandler(
        makeApiEvent({
          method: 'POST',
          path: `/pickups/${pickup.pickupId}/status`,
          pathParameters: { pickupId: pickup.pickupId },
          claims: volBClaims,
          body: { status: 'In Transit' },
        }),
      )) as { statusCode: number };
      expect(crossStatus.statusCode).toBe(403);

      // Volunteer A CAN move their own pickup to In Transit (200)
      const ownStatus = (await updatePickupStatusHandler(
        makeApiEvent({
          method: 'POST',
          path: `/pickups/${pickup.pickupId}/status`,
          pathParameters: { pickupId: pickup.pickupId },
          claims: volAClaims,
          body: { status: 'In Transit' },
        }),
      )) as { statusCode: number };
      expect(ownStatus.statusCode).toBe(200);
    } finally {
      await cleanup();
    }
  });
});
