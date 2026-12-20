import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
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
import { handler as onboardHandler } from '../../src/handlers/onboardVolunteer.js';
import { handler as logDonationHandler } from '../../src/handlers/logDonation.js';
import type { VolunteerRecord } from '../../src/types/domain.js';

const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
const describeLocal = endpoint ? describe : describe.skip;

function assertLocalEndpoint(url: string): void {
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
    throw new Error(`Refusing non-local DynamoDB endpoint: ${url}`);
  }
}

function makeApiEvent(params: {
  method: string;
  path: string;
  body?: unknown;
  claims?: Record<string, unknown>;
}): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: `${params.method} ${params.path}`,
    rawPath: params.path,
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-p2d1',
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
      time: '2026-12-20T12:20:00Z',
      timeEpoch: 0,
      ...(params.claims ? { authorizer: { jwt: { claims: params.claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describeLocal('Phase 2D.1 — Volunteer Onboarding & Fail-Closed Groups (DynamoDB Local)', () => {
  let rawClient: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  let volunteersTable: string;
  let activitiesTable: string;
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
    const s = `p2d1-${Date.now()}-${counter}`;
    volunteersTable = `BlanketRunVolunteers-${s}`;
    activitiesTable = `BlanketRunActivities-${s}`;

    process.env.INVENTORY_TABLE_NAME = `BlanketRunInventory-${s}`;
    process.env.SHELTERS_TABLE_NAME = `BlanketRunShelters-${s}`;
    process.env.PICKUPS_TABLE_NAME = `BlanketRunPickups-${s}`;
    process.env.VOLUNTEERS_TABLE_NAME = volunteersTable;
    process.env.ACTIVITIES_TABLE_NAME = activitiesTable;
    process.env.MAX_VOLUNTEER_ACTIVE_ASSIGNMENTS = '2';

    await rawClient.send(
      new CreateTableCommand({
        TableName: volunteersTable,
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
        TableName: activitiesTable,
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
    await rawClient.send(new DeleteTableCommand({ TableName: volunteersTable }));
    await rawClient.send(new DeleteTableCommand({ TableName: activitiesTable }));
  }

  it('onboards once with safe defaults, ignores spoofed body fields, is idempotent on repeat & concurrent requests', async () => {
    try {
      const volClaims = {
        sub: 'sub-new-vol-1',
        email: 'maya.rao@blanketrun.org',
        'cognito:groups': ['Volunteer'],
      };
      const payload = {
        name: 'Maya Rao',
        phone: '(555) 222-3333',
        neighborhood: 'Northside',
        vehicleType: 'Hatchback',
        role: 'Coordinator',
        cognitoSub: 'spoofed-sub',
        volunteerId: 'spoofed-id',
        email: 'spoofed@evil.example',
        availability: 'Available',
        activeAssignments: 5,
      };

      // Concurrent onboarding calls race against SUBLOCK#
      const settled = await Promise.all([
        onboardHandler(
          makeApiEvent({
            method: 'POST',
            path: '/volunteers/onboard',
            claims: volClaims,
            body: payload,
          }),
        ),
        onboardHandler(
          makeApiEvent({
            method: 'POST',
            path: '/volunteers/onboard',
            claims: volClaims,
            body: payload,
          }),
        ),
      ]) as Array<{ statusCode: number; body: string }>;

      const parsed = settled.map((r) => ({
        statusCode: r.statusCode,
        data: JSON.parse(r.body) as {
          volunteer: VolunteerRecord;
          created: boolean;
        },
      }));

      expect(parsed.map((p) => p.statusCode).sort()).toEqual([200, 201]);
      expect(parsed[0]!.data.volunteer.volunteerId).toBe(
        parsed[1]!.data.volunteer.volunteerId,
      );

      const profile = parsed[0]!.data.volunteer;
      expect(profile.email).toBe('maya.rao@blanketrun.org');
      expect(profile.availability).toBe('Off Duty');
      expect(profile.activeAssignments).toBe(0);
      expect(profile.completedDeliveries).toBe(0);
      expect('cognitoSub' in profile).toBe(false);
      expect(profile.volunteerId).not.toBe('spoofed-id');

      // Sequential repeat returns 200 created: false
      const repeat = (await onboardHandler(
        makeApiEvent({
          method: 'POST',
          path: '/volunteers/onboard',
          claims: volClaims,
          body: payload,
        }),
      )) as { statusCode: number; body: string };
      expect(repeat.statusCode).toBe(200);
      expect(JSON.parse(repeat.body).created).toBe(false);

      // Verify exactly 1 volunteer record + 1 SUBLOCK# + 1 activity record in DynamoDB Local
      const allVolRows = (
        await ddb.send(new ScanCommand({ TableName: volunteersTable }))
      ).Items ?? [];
      expect(
        allVolRows.filter((r) => !String(r.volunteerId).startsWith('SUBLOCK#')),
      ).toHaveLength(1);
      expect(
        allVolRows.filter((r) => String(r.volunteerId).startsWith('SUBLOCK#')),
      ).toHaveLength(1);

      const activities = (
        await ddb.send(new ScanCommand({ TableName: activitiesTable }))
      ).Items ?? [];
      expect(activities).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('denies missing, unknown, and conflicting groups across onboarding and coordinator endpoints', async () => {
    try {
      const body = {
        name: 'Test User',
        phone: '555-0000',
        neighborhood: 'Central',
        vehicleType: 'Sedan',
      };

      const noGroup = (await onboardHandler(
        makeApiEvent({
          method: 'POST',
          path: '/volunteers/onboard',
          claims: { sub: 's1', email: 'a@b.org' },
          body,
        }),
      )) as { statusCode: number };
      expect(noGroup.statusCode).toBe(403);

      const unknownGroup = (await onboardHandler(
        makeApiEvent({
          method: 'POST',
          path: '/volunteers/onboard',
          claims: { sub: 's2', email: 'b@b.org', 'cognito:groups': ['Admin'] },
          body,
        }),
      )) as { statusCode: number };
      expect(unknownGroup.statusCode).toBe(403);

      const conflictOnboard = (await onboardHandler(
        makeApiEvent({
          method: 'POST',
          path: '/volunteers/onboard',
          claims: {
            sub: 's3',
            email: 'c@b.org',
            'cognito:groups': ['Coordinator', 'Volunteer'],
          },
          body,
        }),
      )) as { statusCode: number };
      expect(conflictOnboard.statusCode).toBe(403);

      const conflictCoord = (await logDonationHandler(
        makeApiEvent({
          method: 'POST',
          path: '/inventory/donations',
          claims: {
            sub: 's3',
            email: 'c@b.org',
            'cognito:groups': ['Coordinator', 'Volunteer'],
          },
          body: {
            collectionPointName: 'Hub',
            location: 'Addr',
            district: 'Central',
            itemType: 'Blanket',
            quantity: 5,
            contactName: 'C',
          },
        }),
      )) as { statusCode: number };
      expect(conflictCoord.statusCode).toBe(403);
    } finally {
      await cleanup();
    }
  });
});
