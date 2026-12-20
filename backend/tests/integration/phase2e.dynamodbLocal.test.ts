import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BackendEnvConfig } from '../../src/config/env.js';
import { handler as listPickupsHandler } from '../../src/handlers/listPickups.js';
import { claimPickup, createPickup } from '../../src/services/pickupService.js';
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

const T0 = '2026-12-20T12:00:00.000Z';

function makeEvent(
  claims: Record<string, unknown>,
  query?: Record<string, string>,
): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'GET /pickups',
    rawPath: '/pickups',
    rawQueryString: '',
    headers: {},
    queryStringParameters: query,
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-p2e',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'GET',
        path: '/pickups',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: `req-${Date.now()}`,
      routeKey: 'GET /pickups',
      stage: 'test',
      time: T0,
      timeEpoch: 0,
      authorizer: { jwt: { claims } },
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describeLocal('Phase 2E — GET /pickups (DynamoDB Local)', () => {
  let rawClient: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  let env: BackendEnvConfig;

  beforeAll(async () => {
    assertLocalEndpoint(endpoint!);
    process.env.DYNAMODB_ENDPOINT = endpoint!;
    process.env.AWS_REGION = 'ap-south-1';
    process.env.AWS_ACCESS_KEY_ID = 'local';
    process.env.AWS_SECRET_ACCESS_KEY = 'local';

    const s = `p2e-${Date.now()}`;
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

    rawClient = new DynamoDBClient({
      region: 'ap-south-1',
      endpoint: endpoint!,
      credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
    });
    ddb = DynamoDBDocumentClient.from(rawClient, {
      marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
      unmarshallOptions: { wrapNumbers: false },
    });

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
          { AttributeName: 'cognitoSub', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'volunteerId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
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

    // Seed 1 hub, 1 shelter, 2 volunteers, 3 pickups (1 Pending, 1 claimed by vol-a, 1 claimed by vol-b)
    const inv: InventoryRecord = {
      hubId: 'hub-1',
      itemType: 'Blanket',
      inventoryId: 'inv-1',
      hubItemKey: 'hub-1#Blanket',
      collectionPointName: 'St. Mark',
      location: '412 Cedar',
      district: 'Central',
      availableQuantity: 200,
      reservedQuantity: 0,
      contactName: 'Hannah',
      version: 1,
      createdAt: T0,
      updatedAt: T0,
    };
    const shelter: ShelterRecord = {
      shelterId: 'shl-1',
      shelterName: 'Mercy Haven',
      location: '214 Foundry',
      district: 'Central',
      requiredBlankets: 100,
      requiredJackets: 0,
      allocatedBlankets: 0,
      allocatedJackets: 0,
      fulfilledBlankets: 0,
      fulfilledJackets: 0,
      outstandingBlankets: 100,
      outstandingJackets: 0,
      priority: 'Critical',
      status: 'Open',
      prioritySortKey: '0#2026-12-20T20:00:00.000Z#shl-1',
      capacityGuests: 100,
      contactPerson: 'Miriam',
      version: 1,
      requestedAt: T0,
      neededBy: '2026-12-20T20:00:00.000Z',
      updatedAt: T0,
    };
    const volA: VolunteerRecord = {
      volunteerId: 'vol-a',
      cognitoSub: 'sub-vol-a',
      name: 'Elena',
      email: 'elena@blanketrun.org',
      phone: '555-1',
      neighborhood: 'Central',
      vehicleType: 'SUV',
      availability: 'Available',
      workloadSortKey: '0000#vol-a',
      activeAssignments: 0,
      maxActiveAssignments: 2,
      completedDeliveries: 0,
      version: 1,
      createdAt: T0,
      lastActive: T0,
      updatedAt: T0,
    };
    const volB: VolunteerRecord = {
      ...volA,
      volunteerId: 'vol-b',
      cognitoSub: 'sub-vol-b',
      name: 'Daniel',
      workloadSortKey: '0000#vol-b',
    };

    await ddb.send(new PutCommand({ TableName: env.inventoryTableName, Item: inv }));
    await ddb.send(new PutCommand({ TableName: env.sheltersTableName, Item: shelter }));
    await ddb.send(new PutCommand({ TableName: env.volunteersTableName, Item: volA }));
    await ddb.send(new PutCommand({ TableName: env.volunteersTableName, Item: volB }));

    const p1 = await createPickup(ddb, env, {
      inventoryId: 'inv-1',
      shelterId: 'shl-1',
      bundleQuantity: 1,
      unitCount: 10,
      priority: 'Critical',
      scheduledWindow: 'Today 18:00',
      idempotencyKey: 'idem-list-1',
    });
    const p2 = await createPickup(ddb, env, {
      inventoryId: 'inv-1',
      shelterId: 'shl-1',
      bundleQuantity: 1,
      unitCount: 10,
      priority: 'High',
      scheduledWindow: 'Today 19:00',
      idempotencyKey: 'idem-list-2',
    });
    await createPickup(ddb, env, {
      inventoryId: 'inv-1',
      shelterId: 'shl-1',
      bundleQuantity: 1,
      unitCount: 10,
      priority: 'Medium',
      scheduledWindow: 'Today 20:00',
      idempotencyKey: 'idem-list-3',
    });
    await claimPickup(ddb, env, p1.pickup.pickupId, { volunteerId: 'vol-a' });
    await claimPickup(ddb, env, p2.pickup.pickupId, { volunteerId: 'vol-b' });
  });

  afterAll(async () => {
    for (const table of [
      env.inventoryTableName,
      env.sheltersTableName,
      env.pickupsTableName,
      env.volunteersTableName,
      env.activitiesTableName,
    ]) {
      await rawClient.send(new DeleteTableCommand({ TableName: table }));
    }
    rawClient.destroy();
  });

  it('lists all pickups for Coordinator with status filtering and cursor pagination (no internal keys)', async () => {
    const coord = { sub: 'sub-c', 'cognito:groups': ['Coordinator'] };

    const page1 = (await listPickupsHandler(makeEvent(coord, { limit: '2' }))) as {
      statusCode: number;
      body: string;
    };
    expect(page1.statusCode).toBe(200);
    const body1 = JSON.parse(page1.body);
    expect(body1.items).toHaveLength(2);
    expect(body1.nextCursor).toBeTruthy();
    expect(page1.body.includes('prioritySortKey')).toBe(false);
    expect(page1.body.includes('recordKey')).toBe(false);

    const page2 = (await listPickupsHandler(
      makeEvent(coord, { limit: '2', cursor: body1.nextCursor }),
    )) as { statusCode: number; body: string };
    const body2 = JSON.parse(page2.body);
    expect(body2.items).toHaveLength(1);
    expect(body2.nextCursor).toBeNull();

    const claimedOnly = (await listPickupsHandler(
      makeEvent(coord, { status: 'Claimed' }),
    )) as { statusCode: number; body: string };
    expect(JSON.parse(claimedOnly.body).items).toHaveLength(2);
  });

  it('isolates Volunteer view to own assignments plus unassigned Pending queue', async () => {
    const volA = { sub: 'sub-vol-a', 'cognito:groups': ['Volunteer'] };
    const res = (await listPickupsHandler(makeEvent(volA))) as {
      statusCode: number;
      body: string;
    };
    expect(res.statusCode).toBe(200);
    const items = JSON.parse(res.body).items as Array<{
      assignedVolunteerId?: string;
      status: string;
    }>;
    expect(items).toHaveLength(2); // 1 Pending + 1 own Claimed (NOT vol-b's!)
    expect(items.some((p) => p.assignedVolunteerId === 'vol-b')).toBe(false);
    expect(items.some((p) => p.assignedVolunteerId === 'vol-a')).toBe(true);
    expect(items.some((p) => p.status === 'Pending')).toBe(true);
  });
});
