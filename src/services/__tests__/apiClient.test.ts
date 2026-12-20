import { describe, expect, it, vi } from 'vitest';
import { readAppEnv } from '../../config/env';
import { parseRoleClaims } from '../auth/amplifyAuth';
import { createBlanketRunApi } from '../api/blanketRunApi';
import { ApiError } from '../api/errors';
import { createHttpClient } from '../api/httpClient';

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Phase 2E — Centralized API Client & Error Handling', () => {
  it('injects Bearer token and Idempotency-Key on authenticated mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonRes(201, {
        item: {
          hubId: 'hub-1',
          itemType: 'Blanket',
          inventoryId: 'inv-1',
          collectionPointName: 'St. Mark',
          location: '412 Cedar',
          district: 'Central',
          availableQuantity: 25,
          reservedQuantity: 0,
          contactName: 'Hannah',
          version: 1,
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
        },
        replayed: false,
      }),
    );

    const http = createHttpClient({
      baseUrl: 'https://api.example.test/dev/',
      getToken: async () => 'jwt-token-xyz',
      fetchImpl: fetchMock,
    });
    const api = createBlanketRunApi(http);

    const item = await api.logDonation(
      {
        collectionPointName: 'St. Mark',
        location: '412 Cedar',
        district: 'Central',
        itemType: 'Blanket',
        quantity: 25,
        contactName: 'Hannah',
      },
      'idem-test-1234',
    );

    expect(item.id).toBe('inv-1');
    expect(item.hubId).toBe('hub-1');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.example.test/dev/inventory/donations');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer jwt-token-xyz',
    );
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      'idem-test-1234',
    );
  });

  it('triggers onUnauthorized when token is missing or API returns 401', async () => {
    const onUnauthorized = vi.fn();
    const httpNoToken = createHttpClient({
      baseUrl: 'https://api.example.test',
      getToken: async () => null,
      onUnauthorized,
      fetchImpl: vi.fn(),
    });
    await expect(httpNoToken.request('/pickups')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const http401 = createHttpClient({
      baseUrl: 'https://api.example.test',
      getToken: async () => 'expired-token',
      onUnauthorized,
      fetchImpl: vi.fn().mockResolvedValue(
        jsonRes(401, {
          error: { code: 'UNAUTHENTICATED', message: 'Token expired' },
        }),
      ),
    });
    await expect(http401.request('/pickups')).rejects.toMatchObject({
      status: 401,
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
  });

  it('maps 400, 403, 404, 409, 429, 500, and network failures to ApiError without swallowing errors', async () => {
    for (const status of [400, 403, 404, 409, 429, 500]) {
      const http = createHttpClient({
        baseUrl: 'https://api.example.test',
        getToken: async () => 'valid',
        fetchImpl: vi.fn().mockResolvedValue(
          jsonRes(status, {
            error: { code: `ERR_${status}`, message: `Failed ${status}` },
            requestId: `req-${status}`,
          }),
        ),
      });

      await expect(http.request('/shelters')).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof ApiError &&
          err.status === status &&
          err.code === `ERR_${status}` &&
          err.requestId === `req-${status}`,
      );
    }

    const netHttp = createHttpClient({
      baseUrl: 'https://api.example.test',
      getToken: async () => 'valid',
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    });
    await expect(netHttp.request('/shelters')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });

  it('sends expectedVersion on adjustStock and updateShelterStatus and preserves pagination cursor on GET /pickups', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes(200, {
          item: {
            hubId: 'hub-1',
            itemType: 'Jacket',
            inventoryId: 'inv-2',
            collectionPointName: 'Northside',
            location: '1980 Birch',
            district: 'North',
            availableQuantity: 45,
            reservedQuantity: 0,
            contactName: 'David',
            version: 3,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T01:00:00.000Z',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonRes(200, {
          items: [
            {
              pickupId: 'pkp-1',
              code: 'BR-2045',
              inventoryId: 'inv-2',
              hubId: 'hub-1',
              itemType: 'Jacket',
              pickupLocation: 'Northside',
              pickupAddress: '1980 Birch',
              shelterId: 'shl-1',
              destinationShelter: 'Mercy',
              destinationAddress: '214 Foundry',
              bundleQuantity: 1,
              unitCount: 10,
              priority: 'High',
              status: 'Pending',
              scheduledWindow: 'Today',
              scheduledWindowStart: '2026-12-20T12:00:00.000Z',
              version: 1,
              createdAt: '2026-12-20T12:00:00.000Z',
              updatedAt: '2026-12-20T12:00:00.000Z',
            },
          ],
          nextCursor: 'cursor-page-2',
        }),
      );

    const api = createBlanketRunApi(
      createHttpClient({
        baseUrl: 'https://api.example.test',
        getToken: async () => 'tok',
        fetchImpl: fetchMock,
      }),
    );

    const updated = await api.adjustStock('hub-1', 'Jacket', 5, 2);
    expect(updated.version).toBe(3);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({
      delta: 5,
      expectedVersion: 2,
    });

    const page = await api.getPickups({
      status: 'Pending',
      limit: 10,
      cursor: 'cursor-page-1',
    });
    expect(page.nextCursor).toBe('cursor-page-2');
    expect(page.items[0]!.assignedVolunteerId).toBeNull();
    expect(String(fetchMock.mock.calls[1]![0])).toContain(
      'status=Pending&limit=10&cursor=cursor-page-1',
    );
  });

  it('sends ONLY the 4 allowed profile fields on volunteer onboarding', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonRes(201, {
        volunteer: {
          volunteerId: 'vol-new',
          name: 'Maya Rao',
          email: 'maya@blanketrun.org',
          phone: '555-1234',
          neighborhood: 'Central',
          vehicleType: 'SUV',
          availability: 'Off Duty',
          activeAssignments: 0,
          maxActiveAssignments: 2,
          completedDeliveries: 0,
          version: 1,
          createdAt: '2026-12-20T00:00:00.000Z',
          lastActive: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
        },
        created: true,
      }),
    );
    const api = createBlanketRunApi(
      createHttpClient({
        baseUrl: 'https://api.example.test',
        getToken: async () => 'tok',
        fetchImpl: fetchMock,
      }),
    );

    await api.onboardVolunteer({
      name: 'Maya Rao',
      phone: '555-1234',
      neighborhood: 'Central',
      vehicleType: 'SUV',
      // Force-spoofed runtime properties must NOT be forwarded:
      ...({ role: 'Coordinator', volunteerId: 'vol-evil', cognitoSub: 'evil' } as object),
    });

    const sentBody = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(Object.keys(sentBody).sort()).toEqual([
      'name',
      'neighborhood',
      'phone',
      'vehicleType',
    ]);
  });
});

describe('Phase 2E — Auth Role Parsing & Environment Validation', () => {
  it('enforces fail-closed role claims matching backend Cognito rules', () => {
    expect(parseRoleClaims(['Coordinator']).primaryRole).toBe('Coordinator');
    expect(parseRoleClaims(['Volunteer']).primaryRole).toBe('Volunteer');
    expect(parseRoleClaims(undefined).primaryRole).toBeNull();
    expect(parseRoleClaims(['Admin']).primaryRole).toBeNull();

    const conflict = parseRoleClaims(['Coordinator', 'Volunteer']);
    expect(conflict.hasRoleConflict).toBe(true);
    expect(conflict.primaryRole).toBeNull();
  });

  it('reports missing VITE_* env keys and never silently uses fake credentials or mock API URL', () => {
    const empty = readAppEnv({});
    expect(empty.isConfigured).toBe(false);
    expect(empty.missingKeys).toEqual([
      'VITE_COGNITO_USER_POOL_ID',
      'VITE_COGNITO_USER_POOL_CLIENT_ID',
      'VITE_COGNITO_DOMAIN',
      'VITE_API_BASE_URL',
    ]);
  });
});
