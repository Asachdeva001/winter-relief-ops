import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { handler as healthHandler } from '../../src/handlers/health.js';
import { extractCallerContext } from '../../src/lib/auth.js';
import { AppError } from '../../src/lib/errors.js';
import {
  CURSOR_SCHEMAS,
  MAX_CURSOR_LENGTH,
  decodeCursor,
  encodeCursor,
  errorResponse,
  jsonResponse,
} from '../../src/lib/http.js';
import { toPublicActivity } from '../../src/services/activityService.js';
import type { ActivityRecord } from '../../src/types/domain.js';

function eventWithClaims(claims: Record<string, unknown>): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'GET /test',
    rawPath: '/test',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-test',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'GET',
        path: '/test',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-p32',
      routeKey: 'GET /test',
      stage: 'test',
      time: '2026-12-20T00:00:00.000Z',
      timeEpoch: 0,
      authorizer: { jwt: { claims } },
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Phase 3.2 — Activity Actor Email Privacy', () => {
  it('uses role-based labels instead of email or sub when JWT name claim is absent', () => {
    const coord = extractCallerContext(
      eventWithClaims({
        sub: 'sub-coord-1',
        email: 'coord@example.org',
        'cognito:groups': ['Coordinator'],
      }),
    );
    expect(coord.actorName).toBe('Operations Coordinator');
    expect(coord.actorName).not.toContain('@');
    expect(coord.actorName).not.toBe('sub-coord-1');

    const vol = extractCallerContext(
      eventWithClaims({
        sub: 'sub-vol-1',
        email: 'vol@example.org',
        'cognito:groups': ['Volunteer'],
      }),
    );
    expect(vol.actorName).toBe('Volunteer');
    expect(vol.actorName).not.toContain('@');

    const unknown = extractCallerContext(
      eventWithClaims({
        sub: 'sub-unknown-1',
        email: 'u@example.org',
        'cognito:groups': ['Viewer'],
      }),
    );
    expect(unknown.actorName).toBe('Authenticated User');
  });

  it('keeps non-email display names and rejects email-shaped name claims', () => {
    const named = extractCallerContext(
      eventWithClaims({
        sub: 'sub-vol-2',
        name: 'Maya Patel',
        email: 'maya@example.org',
        'cognito:groups': ['Volunteer'],
      }),
    );
    expect(named.actorName).toBe('Maya Patel');

    const emailAsName = extractCallerContext(
      eventWithClaims({
        sub: 'sub-coord-2',
        name: 'lead@example.org',
        email: 'lead@example.org',
        'cognito:groups': ['Coordinator'],
      }),
    );
    expect(emailAsName.actorName).toBe('Operations Coordinator');
    expect(emailAsName.actorName).not.toContain('@');
  });

  it('strips internal keys and Cognito actorId and redacts legacy email actorName in API output', () => {
    const legacyRecord: ActivityRecord = {
      activityPartition: 'ACTIVITY#2026-12-20',
      activitySortKey: '2026-12-20T08:00:00.000Z#evt-1',
      eventId: 'evt-1',
      type: 'donation',
      entityType: 'INVENTORY',
      entityId: 'inv-1',
      entityKey: 'INVENTORY#inv-1',
      title: '50 blankets logged',
      description: 'Hub Central updated stock.',
      actorId: '7103dd6a-30b1-70b7-39d4-db34e035dac3',
      actorName: 'person@example.org',
      timestamp: '2026-12-20T08:00:00.000Z',
      ttl: 1805529544,
    };

    const pub = toPublicActivity(legacyRecord) as Record<string, unknown>;
    expect(pub.actorName).toBe('Authorized User');
    expect(pub.actorName).not.toContain('@');
    expect('actorId' in pub).toBe(false);
    expect('activityPartition' in pub).toBe(false);
    expect('activitySortKey' in pub).toBe(false);
    expect('entityKey' in pub).toBe(false);
    expect('ttl' in pub).toBe(false);
    expect(pub.eventId).toBe('evt-1');
    expect(pub.title).toBe('50 blankets logged');

    const safeRecord: ActivityRecord = {
      ...legacyRecord,
      actorName: 'Operations Coordinator',
    };
    expect(toPublicActivity(safeRecord).actorName).toBe(
      'Operations Coordinator',
    );
  });
});

describe('Phase 3.2 — Pagination Cursor Validation', () => {
  it('accepts valid cursors for all four query schemas', () => {
    const byDate = {
      activityPartition: 'ACTIVITY#2026-12-20',
      activitySortKey: '2026-12-20T08:00:00.000Z#evt-1',
    };
    expect(decodeCursor(encodeCursor(byDate)!, CURSOR_SCHEMAS.activityByDate)).toEqual(byDate);

    const byEntity = {
      entityKey: 'PICKUP#pkp-1',
      activitySortKey: '2026-12-20T08:00:00.000Z#evt-1',
      activityPartition: 'ACTIVITY#2026-12-20',
    };
    expect(decodeCursor(encodeCursor(byEntity)!, CURSOR_SCHEMAS.activityByEntity)).toEqual(byEntity);

    const byPickupStatus = {
      status: 'Pending',
      prioritySortKey: '0#2026-12-20T08:00:00.000Z#pkp-1',
      pickupId: 'pkp-1',
      recordKey: 'META',
    };
    expect(decodeCursor(encodeCursor(byPickupStatus)!, CURSOR_SCHEMAS.pickupsByStatus)).toEqual(byPickupStatus);

    expect(decodeCursor(encodeCursor({ offset: 25 })!, CURSOR_SCHEMAS.offset)).toEqual({ offset: 25 });
    expect(decodeCursor(undefined, CURSOR_SCHEMAS.offset)).toBeUndefined();
  });

  it('rejects empty, oversized, malformed, prototype-pollution, and schema-mismatched cursors with 400', () => {
    const expectBadCursor = (input: string, schema = CURSOR_SCHEMAS.activityByDate) => {
      try {
        decodeCursor(input, schema);
        throw new Error(`Expected cursor to be rejected: ${input.slice(0, 40)}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe('VALIDATION_ERROR');
        expect((err as AppError).statusCode).toBe(400);
      }
    };

    expectBadCursor('');
    expectBadCursor('   ');
    expectBadCursor('a'.repeat(MAX_CURSOR_LENGTH + 1));
    expectBadCursor('not+valid/base64===');
    expectBadCursor(Buffer.from('not-json', 'utf8').toString('base64url'));
    expectBadCursor(Buffer.from('[]', 'utf8').toString('base64url'));
    expectBadCursor(Buffer.from('null', 'utf8').toString('base64url'));
    expectBadCursor(Buffer.from('{}', 'utf8').toString('base64url'));
    expectBadCursor(
      Buffer.from('{"__proto__":{"polluted":true}}', 'utf8').toString('base64url'),
    );
    // Extra unexpected key
    expectBadCursor(
      encodeCursor({
        activityPartition: 'ACTIVITY#2026-12-20',
        activitySortKey: 'sk',
        extra: 'bad',
      })!,
    );
    // Missing required key
    expectBadCursor(encodeCursor({ activityPartition: 'ACTIVITY#2026-12-20' })!);
    // Wrong key schema (offset sent to activityByDate)
    expectBadCursor(encodeCursor({ offset: 10 })!, CURSOR_SCHEMAS.activityByDate);
    // Negative / float / string offset
    expectBadCursor(encodeCursor({ offset: -1 })!, CURSOR_SCHEMAS.offset);
    expectBadCursor(encodeCursor({ offset: 1.5 })!, CURSOR_SCHEMAS.offset);
    expectBadCursor(encodeCursor({ offset: '10' })!, CURSOR_SCHEMAS.offset);
    // Oversized string field
    expectBadCursor(
      encodeCursor({
        activityPartition: 'ACTIVITY#2026-12-20',
        activitySortKey: 'x'.repeat(300),
      })!,
    );
  });
});

describe('Phase 3.2 — API Response Security Headers', () => {
  it('sets X-Content-Type-Options: nosniff on success, AppError, 500, and health responses', async () => {
    const ok = jsonResponse(200, { ok: true }) as {
      headers?: Record<string, string>;
    };
    expect(ok.headers?.['x-content-type-options']).toBe('nosniff');
    expect(ok.headers?.['cache-control']).toBe('no-store');

    const bad = errorResponse(
      new AppError('VALIDATION_ERROR', 'Bad input'),
      'req-1',
    ) as { statusCode: number; headers?: Record<string, string> };
    expect(bad.statusCode).toBe(400);
    expect(bad.headers?.['x-content-type-options']).toBe('nosniff');

    const boom = errorResponse(new Error('ValidationException leak'), 'req-2') as {
      statusCode: number;
      headers?: Record<string, string>;
      body?: string;
    };
    expect(boom.statusCode).toBe(500);
    expect(boom.headers?.['x-content-type-options']).toBe('nosniff');
    expect(boom.body).not.toContain('ValidationException');

    const health = (await healthHandler()) as {
      statusCode: number;
      headers?: Record<string, string>;
    };
    expect(health.statusCode).toBe(200);
    expect(health.headers?.['x-content-type-options']).toBe('nosniff');
    expect(health.headers?.['cache-control']).toBe('no-store');
  });
});
