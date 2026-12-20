import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  assertAuthenticated,
  assertCoordinator,
  assertCoordinatorOrVolunteer,
  assertSelfOrCoordinator,
  assertVolunteer,
  extractCallerContext,
} from '../../src/lib/auth.js';
import { toPublicVolunteer } from '../../src/services/volunteerService.js';
import type { VolunteerRecord } from '../../src/types/domain.js';

function makeJwtEvent(
  claims?: Record<string, unknown>,
  body?: Record<string, unknown>,
): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'POST /test',
    rawPath: '/test',
    rawQueryString: '',
    headers: {},
    body: body ? JSON.stringify(body) : undefined,
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-test',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'POST',
        path: '/test',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-p2d',
      routeKey: 'POST /test',
      stage: 'test',
      time: '2026-12-20T12:00:00Z',
      timeEpoch: 0,
      ...(claims ? { authorizer: { jwt: { claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Phase 2D — Authentication & Strict RBAC (unit)', () => {
  it('rejects missing JWT claims and missing sub with 401 UNAUTHENTICATED', () => {
    expect(() => assertAuthenticated(makeJwtEvent())).toThrowError(
      /Authentication required/,
    );
    expect(() =>
      assertAuthenticated(
        makeJwtEvent({ email: 'no-sub@blanketrun.org', 'cognito:groups': ['Coordinator'] }),
      ),
    ).toThrowError(/Authentication required/);
    expect(() =>
      assertAuthenticated(makeJwtEvent({ sub: '   ' })),
    ).toThrowError(/Authentication required/);
  });

  it('accepts valid verified identity and ignores body actorId / actorName / role spoofing', () => {
    const event = makeJwtEvent(
      {
        sub: 'sub-real-vol',
        email: 'real@blanketrun.org',
        'cognito:groups': ['Volunteer'],
      },
      {
        actorId: 'sub-fake-coord',
        actorName: 'Fake Coordinator',
        role: 'Coordinator',
        roles: ['Coordinator'],
      },
    );

    const caller = extractCallerContext(event);
    expect(caller.isAuthenticated).toBe(true);
    expect(caller.actorId).toBe('sub-real-vol');
    expect(caller.actorName).toBe('Volunteer');
    expect(caller.actorName).not.toContain('@');
    expect(caller.roles).toEqual(['Volunteer']);
    expect(() => assertCoordinator(event)).toThrowError(/Coordinator role/);
  });

  it('grants NO privileged or volunteer access when group claim is missing or unknown', () => {
    const noGroup = makeJwtEvent({
      sub: 'sub-no-group',
      email: 'nogroup@blanketrun.org',
    });
    expect(extractCallerContext(noGroup).roles).toEqual([]);
    expect(() => assertCoordinator(noGroup)).toThrowError(/Coordinator role/);
    expect(() => assertVolunteer(noGroup)).toThrowError(/Volunteer role/);
    expect(() => assertCoordinatorOrVolunteer(noGroup)).toThrowError(
      /Coordinator or Volunteer role/,
    );

    const unknownGroup = makeJwtEvent({
      sub: 'sub-unknown',
      'cognito:groups': ['Admin', 'SuperUser', 'Dispatcher'],
    });
    expect(extractCallerContext(unknownGroup).roles).toEqual([]);
    expect(() => assertCoordinator(unknownGroup)).toThrowError(
      /Coordinator role/,
    );
    expect(() => assertCoordinatorOrVolunteer(unknownGroup)).toThrowError(
      /Coordinator or Volunteer role/,
    );
  });

  it('enforces Coordinator vs Volunteer permissions including self-only checks', () => {
    const coord = makeJwtEvent({
      sub: 'sub-coord',
      email: 'coord@blanketrun.org',
      'cognito:groups': ['Coordinator'],
    });
    const volA = makeJwtEvent({
      sub: 'sub-vol-a',
      email: 'vola@blanketrun.org',
      'cognito:groups': ['Volunteer'],
    });

    expect(() => assertCoordinator(coord)).not.toThrow();
    expect(() => assertCoordinatorOrVolunteer(coord)).not.toThrow();
    expect(() => assertSelfOrCoordinator(coord, 'sub-vol-a')).not.toThrow();
    expect(() => assertVolunteer(coord)).toThrowError(/Volunteer role/);

    expect(() => assertCoordinator(volA)).toThrowError(/Coordinator role/);
    expect(() => assertVolunteer(volA)).not.toThrow();
    expect(() => assertCoordinatorOrVolunteer(volA)).not.toThrow();
    expect(() => assertSelfOrCoordinator(volA, 'sub-vol-a')).not.toThrow();
    expect(() => assertSelfOrCoordinator(volA, 'sub-vol-b')).toThrowError(
      /not authorized/,
    );
    expect(() => assertSelfOrCoordinator(volA, undefined)).toThrowError(
      /not authorized/,
    );
  });

  it('strips internal cognitoSub from public volunteer API responses', () => {
    const raw: VolunteerRecord = {
      volunteerId: 'vol-1',
      cognitoSub: 'secret-sub-uuid',
      name: 'Elena Rostova',
      email: 'elena@blanketrun.org',
      phone: '555-0100',
      neighborhood: 'East',
      vehicleType: 'SUV',
      availability: 'Available',
      workloadSortKey: '0000#vol-1',
      activeAssignments: 0,
      maxActiveAssignments: 2,
      completedDeliveries: 5,
      version: 1,
      createdAt: '2026-12-20T00:00:00.000Z',
      lastActive: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    };

    const sanitized = toPublicVolunteer(raw);
    expect('cognitoSub' in sanitized).toBe(false);
    expect(sanitized.volunteerId).toBe('vol-1');
    expect(sanitized.name).toBe('Elena Rostova');
  });
});
