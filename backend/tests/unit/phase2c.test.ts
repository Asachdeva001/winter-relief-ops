import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  assertAuthenticated,
  assertCoordinator,
  assertSelfOrCoordinator,
  extractCallerContext,
} from '../../src/lib/auth.js';
import { decodeCursor, encodeCursor } from '../../src/lib/http.js';
import {
  validateAdjustStockInput,
  validateDateParam,
  validateUpdateShelterInput,
} from '../../src/lib/validation.js';

function makeEvent(claims?: Record<string, unknown>): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'PATCH /volunteers/vol-1/availability',
    rawPath: '/volunteers/vol-1/availability',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-id',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'PATCH',
        path: '/volunteers/vol-1/availability',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: 'PATCH /volunteers/vol-1/availability',
      stage: 'test',
      time: '2026-12-20T00:00:00Z',
      timeEpoch: 0,
      ...(claims ? { authorizer: { jwt: { claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Phase 2C — Auth, RBAC, Validation & Pagination (unit)', () => {
  it('returns 401 UNAUTHENTICATED when JWT claims are absent', () => {
    const caller = extractCallerContext(makeEvent());
    expect(caller.isAuthenticated).toBe(false);
    expect(() => assertAuthenticated(caller)).toThrowError(
      /Authentication required/,
    );
  });

  it('distinguishes 401 authentication from 403 authorization for volunteers vs coordinators', () => {
    const volCaller = extractCallerContext(
      makeEvent({
        sub: 'sub-vol-1',
        name: 'Elena Rostova',
        'cognito:groups': ['Volunteer'],
      }),
    );
    expect(volCaller.isAuthenticated).toBe(true);
    expect(() => assertSelfOrCoordinator(volCaller, 'sub-vol-1')).not.toThrow();
    expect(() => assertSelfOrCoordinator(volCaller, 'sub-vol-2')).toThrowError(
      /not authorized/,
    );
    expect(() => assertCoordinator(volCaller)).toThrowError(
      /Coordinator role is required/,
    );

    const coordinator = extractCallerContext(
      makeEvent({
        sub: 'sub-coord-1',
        email: 'coord@blanketrun.org',
        'cognito:groups': '[Coordinator]',
      }),
    );
    expect(() =>
      assertSelfOrCoordinator(coordinator, 'sub-vol-2'),
    ).not.toThrow();
    expect(() => assertCoordinator(coordinator)).not.toThrow();
  });

  it('rejects manual fulfillment, allocated, and outstanding overrides in shelter PATCH', () => {
    for (const forbidden of [
      { fulfilledBlankets: 10, expectedVersion: 1 },
      { fulfilledJackets: 5, expectedVersion: 1 },
      { allocatedBlankets: 0, expectedVersion: 1 },
      { outstandingBlankets: 0, expectedVersion: 1 },
    ]) {
      expect(() => validateUpdateShelterInput(forbidden)).toThrowError(
        /cannot be manually overridden/,
      );
    }
  });

  it('validates stock adjustments, dates, and round-trips pagination cursors', () => {
    expect(() =>
      validateAdjustStockInput({ delta: 0, expectedVersion: 1 }),
    ).toThrowError(/zero/);
    expect(() => validateDateParam('2026-13-45')).toThrowError(/valid/);
    expect(validateDateParam('2026-12-20')).toBe('2026-12-20');

    const key = { activityPartition: 'ACTIVITY#2026-12-20', activitySortKey: 'k1' };
    const encoded = encodeCursor(key);
    expect(encoded).toBeTruthy();
    expect(decodeCursor(encoded!)).toEqual(key);
    expect(() => decodeCursor('%%%not-valid%%%')).toThrowError(/cursor/);
  });
});
