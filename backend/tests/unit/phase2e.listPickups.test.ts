import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { handler as listPickupsHandler } from '../../src/handlers/listPickups.js';
import { toPublicPickup } from '../../src/services/pickupService.js';
import type { PickupMetaRecord } from '../../src/types/domain.js';

function makeEvent(claims?: Record<string, unknown>): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'GET /pickups',
    rawPath: '/pickups',
    rawQueryString: '',
    headers: {},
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
      requestId: 'req-list-pickups',
      routeKey: 'GET /pickups',
      stage: 'test',
      time: '2026-12-20T12:25:00Z',
      timeEpoch: 0,
      ...(claims ? { authorizer: { jwt: { claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Phase 2E — GET /pickups auth & response hygiene (unit)', () => {
  it('returns 401 when JWT claims are missing', async () => {
    process.env.INVENTORY_TABLE_NAME = 'inv';
    process.env.SHELTERS_TABLE_NAME = 'shl';
    process.env.PICKUPS_TABLE_NAME = 'pkp';
    process.env.VOLUNTEERS_TABLE_NAME = 'vol';
    process.env.ACTIVITIES_TABLE_NAME = 'act';

    const res = (await listPickupsHandler(makeEvent())) as {
      statusCode: number;
    };
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 for unknown or conflicting groups', async () => {
    const unknown = (await listPickupsHandler(
      makeEvent({ sub: 's1', 'cognito:groups': ['Admin'] }),
    )) as { statusCode: number };
    expect(unknown.statusCode).toBe(403);

    const conflict = (await listPickupsHandler(
      makeEvent({ sub: 's2', 'cognito:groups': ['Coordinator', 'Volunteer'] }),
    )) as { statusCode: number };
    expect(conflict.statusCode).toBe(403);
  });

  it('strips internal DynamoDB keys from public pickup responses', () => {
    const raw: PickupMetaRecord = {
      pickupId: 'pkp-1',
      recordKey: 'META',
      code: 'BR-2045',
      inventoryId: 'inv-1',
      hubId: 'hub-1',
      itemType: 'Blanket',
      pickupLocation: 'St. Mark',
      pickupAddress: '412 Cedar',
      shelterId: 'shl-1',
      destinationShelter: 'Mercy Haven',
      destinationAddress: '214 Foundry',
      assignedVolunteerId: 'vol-a',
      assignedVolunteerName: 'Elena',
      volunteerSortKey: 'Claimed#2026-12-20T12:00:00.000Z',
      bundleQuantity: 2,
      unitCount: 20,
      priority: 'Critical',
      status: 'Claimed',
      prioritySortKey: '0#2026-12-20T12:00:00.000Z#pkp-1',
      scheduledWindow: 'Today',
      scheduledWindowStart: '2026-12-20T12:00:00.000Z',
      version: 2,
      createdAt: '2026-12-20T12:00:00.000Z',
      updatedAt: '2026-12-20T12:05:00.000Z',
    };

    const pub = toPublicPickup(raw);
    expect('recordKey' in pub).toBe(false);
    expect('prioritySortKey' in pub).toBe(false);
    expect('volunteerSortKey' in pub).toBe(false);
    expect(pub.pickupId).toBe('pkp-1');
  });
});
