import { describe, expect, it, vi } from 'vitest';
import { readAppEnv } from '../../config/env';
import {
  DEMO_SCENARIO_DATE_UTC,
  DEMO_SCENARIO_STATE,
  DEMO_SCENARIO_TIMESTAMP,
  cloneDemoScenario,
  validateScenarioInvariants,
} from '../../data/demoScenario';
import { createBlanketRunApi } from '../api/blanketRunApi';
import { ApiError } from '../api/errors';
import { createHttpClient } from '../api/httpClient';
import {
  MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
  addDonationToState,
  addShelterRequestToState,
  adjustInventoryQuantity,
  claimPickupInState,
  computeDashboardMetrics,
  createPickupInState,
  updatePickupStatusInState,
  updateShelterStatusInState,
  updateVolunteerAvailabilityInState,
} from '../logisticsLogic';

function jsonRes(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Phase 3.4 — Synthetic Demo Scenario & Business Invariants', () => {
  it('models 3 hubs, 4 shelters, 4 synthetic volunteers, and 6 pickups across all 5 states with zero violations', () => {
    const state = cloneDemoScenario();
    const hubs = new Set(state.inventory.map((i) => i.hubId));
    const statuses = new Set(state.pickups.map((p) => p.status));

    expect(hubs.size).toBe(3);
    expect(state.inventory).toHaveLength(6);
    expect(state.shelters).toHaveLength(4);
    expect(state.volunteers).toHaveLength(4);
    expect(state.pickups).toHaveLength(6);
    expect(statuses).toEqual(
      new Set(['Pending', 'Claimed', 'In Transit', 'Delivered', 'Cancelled']),
    );
    expect(validateScenarioInvariants(state)).toEqual([]);

    // Ensure demo fixture never uses real contact info patterns
    for (const v of state.volunteers) {
      expect(v.email.endsWith('@example.test')).toBe(true);
      expect(v.phone).toMatch(/^\(555\) 010-\d{4}$/);
    }
    expect(DEMO_SCENARIO_DATE_UTC).toBe('2026-12-20');
  });

  it('produces exact KPI summary from the deterministic demo scenario', () => {
    const metrics = computeDashboardMetrics(DEMO_SCENARIO_STATE);
    expect(metrics.availableBlankets).toBe(255); // 120 + 80 + 55
    expect(metrics.availableJackets).toBe(150); // 70 + 45 + 35
    expect(metrics.reservedBlankets).toBe(50); // 30 (pkp-01) + 20 (pkp-03)
    expect(metrics.reservedJackets).toBe(15); // 15 (pkp-02)
    expect(metrics.activeShelterRequests).toBe(3); // shl-01, shl-02, shl-03
    expect(metrics.criticalShelterRequests).toBe(1); // shl-01
    expect(metrics.pendingPickups).toBe(1); // pkp-01
    expect(metrics.inTransitPickups).toBe(2); // pkp-02 Claimed + pkp-03 In Transit
    expect(metrics.completedDeliveries).toBe(2); // pkp-04 + pkp-05
    expect(metrics.availableVolunteers).toBe(2); // vol-01 + vol-03
  });
});

describe('Phase 3.4 — Coordinator & Volunteer End-to-End Domain Acceptance', () => {
  it('completes Coordinator flow: donate -> adjust -> shelter -> pickup -> release -> cancel while keeping invariants valid', () => {
    let state = cloneDemoScenario();

    const donated = addDonationToState(
      state,
      {
        collectionPointName: 'Central Community Hall',
        location: '100 Civic Plaza, Central',
        district: 'Central',
        itemType: 'Blanket',
        quantity: 20,
        contactName: 'Operations Coordinator',
      },
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(donated.ok).toBe(true);
    state = donated.state;

    const adjusted = adjustInventoryQuantity(
      state,
      'demo-inv-01',
      -10,
      state.inventory.find((i) => i.id === 'demo-inv-01')!.version,
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(adjusted.ok).toBe(true);
    state = adjusted.state;

    const addedShelter = addShelterRequestToState(
      state,
      {
        shelterName: 'Westbrook Overnight Hall',
        location: '77 River Rd, Central',
        district: 'Central',
        requiredBlankets: 20,
        requiredJackets: 10,
        priority: 'High',
        neededBy: '2026-12-20T22:00:00.000Z',
        capacityGuests: 60,
        contactPerson: 'Synthetic Contact E',
      },
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(addedShelter.ok).toBe(true);
    state = addedShelter.state;

    const newShelter = state.shelters.find(
      (s) => s.shelterName === 'Westbrook Overnight Hall',
    )!;
    // Manual Fulfilled override must be rejected
    const manualFulfill = updateShelterStatusInState(
      state,
      newShelter.id,
      'Fulfilled',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(manualFulfill.ok).toBe(false);
    expect(manualFulfill.errorCode).toBe('INVALID_TRANSITION');

    // Create pickup reserving 20 blankets for newShelter
    const invBefore = state.inventory.find((i) => i.id === 'demo-inv-01')!;
    const createdPickup = createPickupInState(
      state,
      {
        inventoryItemId: 'demo-inv-01',
        shelterId: newShelter.id,
        itemType: 'Blanket',
        bundleQuantity: 2,
        unitCount: 20,
        scheduledWindow: 'Today, 19:00 – 20:00',
        priority: 'High',
      },
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(createdPickup.ok).toBe(true);
    state = createdPickup.state;
    const invAfterCreate = state.inventory.find((i) => i.id === 'demo-inv-01')!;
    expect(invAfterCreate.availableQuantity).toBe(invBefore.availableQuantity - 20);
    expect(invAfterCreate.reservedQuantity).toBe(invBefore.reservedQuantity + 20);

    // Release Claimed pickup (demo-pkp-02) back to Pending without releasing inventory
    const inv2Before = state.inventory.find((i) => i.id === 'demo-inv-02')!;
    const released = updatePickupStatusInState(
      state,
      'demo-pkp-02',
      'Pending',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(released.ok).toBe(true);
    state = released.state;
    expect(state.pickups.find((p) => p.id === 'demo-pkp-02')!.status).toBe(
      'Pending',
    );
    expect(
      state.inventory.find((i) => i.id === 'demo-inv-02')!.reservedQuantity,
    ).toBe(inv2Before.reservedQuantity);
    expect(
      state.volunteers.find((v) => v.id === 'demo-vol-01')!.activeAssignments,
    ).toBe(0);

    // Cancel Pending pickup (demo-pkp-01) and verify inventory restored
    const inv1BeforeCancel = state.inventory.find((i) => i.id === 'demo-inv-01')!;
    const cancelled = updatePickupStatusInState(
      state,
      'demo-pkp-01',
      'Cancelled',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(cancelled.ok).toBe(true);
    state = cancelled.state;
    const inv1AfterCancel = state.inventory.find((i) => i.id === 'demo-inv-01')!;
    expect(inv1AfterCancel.availableQuantity).toBe(
      inv1BeforeCancel.availableQuantity + 30,
    );
    expect(inv1AfterCancel.reservedQuantity).toBe(
      inv1BeforeCancel.reservedQuantity - 30,
    );
  });

  it('completes Volunteer flow: claim -> transit -> deliver, enforces Off Duty, workload limit (2), and rejects duplicate delivery', () => {
    let state = cloneDemoScenario();

    // Off Duty volunteer (demo-vol-04) cannot claim
    const offDutyClaim = claimPickupInState(state, 'demo-pkp-01', 'demo-vol-04', {
      timestamp: DEMO_SCENARIO_TIMESTAMP,
    });
    expect(offDutyClaim.ok).toBe(false);
    expect(offDutyClaim.errorCode).toBe('VOLUNTEER_UNAVAILABLE');

    // demo-vol-01 already has 1 active assignment (demo-pkp-02) -> cannot go Off Duty
    const offDutyWithRun = updateVolunteerAvailabilityInState(
      state,
      'demo-vol-01',
      'Off Duty',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(offDutyWithRun.ok).toBe(false);
    expect(offDutyWithRun.errorCode).toBe('INVALID_TRANSITION');

    // demo-vol-01 claims demo-pkp-01 (reaches 2/2 active limit)
    const claimSecond = claimPickupInState(state, 'demo-pkp-01', 'demo-vol-01', {
      maxActiveAssignments: MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
      timestamp: DEMO_SCENARIO_TIMESTAMP,
    });
    expect(claimSecond.ok).toBe(true);
    state = claimSecond.state;
    expect(
      state.volunteers.find((v) => v.id === 'demo-vol-01')!.activeAssignments,
    ).toBe(2);

    // Extra pickup for workload limit test -> 3rd claim must fail
    const extraPickup = createPickupInState(
      state,
      {
        inventoryItemId: 'demo-inv-01',
        shelterId: 'demo-shl-01',
        itemType: 'Blanket',
        bundleQuantity: 2,
        unitCount: 20,
        scheduledWindow: 'Today, 20:00',
        priority: 'Critical',
      },
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(extraPickup.ok).toBe(true);
    state = extraPickup.state;
    const extraId = state.pickups[0]!.id;

    const claimThird = claimPickupInState(state, extraId, 'demo-vol-01', {
      maxActiveAssignments: MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
      timestamp: DEMO_SCENARIO_TIMESTAMP,
    });
    expect(claimThird.ok).toBe(false);
    expect(claimThird.errorCode).toBe('ASSIGNMENT_LIMIT_EXCEEDED');

    // Transition demo-pkp-01: Claimed -> In Transit -> Delivered
    const inTransit = updatePickupStatusInState(
      state,
      'demo-pkp-01',
      'In Transit',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(inTransit.ok).toBe(true);
    state = inTransit.state;

    const volBeforeDeliver = state.volunteers.find((v) => v.id === 'demo-vol-01')!;
    const delivered = updatePickupStatusInState(
      state,
      'demo-pkp-01',
      'Delivered',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(delivered.ok).toBe(true);
    state = delivered.state;

    const volAfterDeliver = state.volunteers.find((v) => v.id === 'demo-vol-01')!;
    expect(volAfterDeliver.completedDeliveries).toBe(
      volBeforeDeliver.completedDeliveries + 1,
    );
    expect(volAfterDeliver.activeAssignments).toBe(1);

    // Duplicate delivery rejected without double-counting
    const duplicateDeliver = updatePickupStatusInState(
      state,
      'demo-pkp-01',
      'Delivered',
      DEMO_SCENARIO_TIMESTAMP,
    );
    expect(duplicateDeliver.ok).toBe(false);
    expect(duplicateDeliver.errorCode).toBe('INVALID_TRANSITION');
    expect(
      duplicateDeliver.state.volunteers.find((v) => v.id === 'demo-vol-01')!
        .completedDeliveries,
    ).toBe(volAfterDeliver.completedDeliveries);
  });
});

describe('Phase 3.4 — API Reliability, Auth Separation & Zero Mock Fallback', () => {
  it('distinguishes 401 (triggers sign-out callback) from 403 (does NOT sign user out)', async () => {
    const onUnauthorized = vi.fn();
    const http403 = createHttpClient({
      baseUrl: 'https://api.example.test',
      getToken: async () => 'valid-volunteer-jwt',
      onUnauthorized,
      fetchImpl: vi.fn().mockResolvedValue(
        jsonRes(403, {
          error: {
            code: 'FORBIDDEN',
            message: 'Coordinator role is required.',
          },
        }),
      ),
    });

    await expect(http403.request('/pickups', { method: 'POST', body: {} })).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.isForbidden && !err.isAuthError,
    );
    expect(onUnauthorized).not.toHaveBeenCalled();

    const http401 = createHttpClient({
      baseUrl: 'https://api.example.test',
      getToken: async () => 'expired-jwt',
      onUnauthorized,
      fetchImpl: vi.fn().mockResolvedValue(
        jsonRes(401, {
          error: { code: 'UNAUTHENTICATED', message: 'Token expired.' },
        }),
      ),
    });
    await expect(http401.request('/pickups')).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.isAuthError,
    );
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('preserves pagination cursors across empty and multi-page activity responses without leaking errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes(200, { items: [], nextCursor: null }))
      .mockResolvedValueOnce(
        jsonRes(200, {
          items: [
            {
              activityPartition: 'ACTIVITY#2026-12-20',
              activitySortKey: '2026-12-20T09:00:00.000Z#act-1',
              activityId: 'act-1',
              type: 'pickup_created',
              title: 'BR-D101 queued',
              description: '30 blankets reserved.',
              actorName: 'Operations Coordinator',
              entityType: 'PICKUP',
              entityId: 'pkp-1',
              isUrgent: true,
              timestamp: '2026-12-20T09:00:00.000Z',
            },
          ],
          nextCursor: 'page-2-token',
        }),
      );

    const api = createBlanketRunApi(
      createHttpClient({
        baseUrl: 'https://api.example.test',
        getToken: async () => 'tok',
        fetchImpl: fetchMock,
      }),
    );

    const empty = await api.getActivities({ date: '2026-12-20', limit: 25 });
    expect(empty.items).toEqual([]);
    expect(empty.nextCursor).toBeNull();

    const page1 = await api.getActivities({ date: '2026-12-20', limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0]!.actor).toBe('Operations Coordinator');
    expect(page1.nextCursor).toBe('page-2-token');
  });

  it('never falls back to mock data when environment variables are missing', () => {
    const unconfigured = readAppEnv({});
    expect(unconfigured.isConfigured).toBe(false);
    expect(unconfigured.apiBaseUrl).toBe('');
    expect(unconfigured.missingKeys.length).toBeGreaterThan(0);
  });
});
