import { describe, expect, it } from 'vitest';
import { applyOperationsMutation } from '../../context/operationsMutation';
import { INITIAL_OPERATIONS_STATE } from '../../data/mockData';
import type { OperationsState, PickupStatus } from '../../types/domain';
import { formatRelativeTime, isValidIsoTimestamp } from '../../utils/time';
import {
  ALLOWED_PICKUP_TRANSITIONS,
  MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
  addDonationToState,
  adjustInventoryQuantity,
  claimPickupInState,
  createPickupInState,
  getDeliveredUnitsForShelter,
  getOutstandingShelterDemand,
  getReservedUnitsForInventoryItem,
  updatePickupStatusInState,
  updateShelterStatusInState,
  updateVolunteerAvailabilityInState,
} from '../logisticsLogic';

const FIXED_NOW = '2026-12-19T17:00:00.000Z';

function freshState(): OperationsState {
  return structuredClone(INITIAL_OPERATIONS_STATE);
}

describe('Phase 1.5 Seed Data Reconciliation & Timestamps', () => {
  it('has zero phantom reserved units and non-negative inventory quantities', () => {
    const state = freshState();

    for (const item of state.inventory) {
      expect(item.availableQuantity).toBeGreaterThanOrEqual(0);
      expect(item.reservedQuantity).toBeGreaterThanOrEqual(0);

      const expectedReserved = getReservedUnitsForInventoryItem(
        state.pickups,
        item.id,
      );
      expect(item.reservedQuantity).toBe(expectedReserved);
      expect(item.version).toBeGreaterThanOrEqual(1);
    }
  });

  it('reconciles shelter fulfilled quantities strictly to Delivered pickups', () => {
    const state = freshState();

    for (const shelter of state.shelters) {
      const deliveredBlankets = getDeliveredUnitsForShelter(
        state.pickups,
        shelter.id,
        'Blanket',
      );
      const deliveredJackets = getDeliveredUnitsForShelter(
        state.pickups,
        shelter.id,
        'Jacket',
      );

      expect(shelter.fulfilledBlankets).toBe(deliveredBlankets);
      expect(shelter.fulfilledJackets).toBe(deliveredJackets);

      if (shelter.status === 'Fulfilled') {
        expect(shelter.fulfilledBlankets).toBeGreaterThanOrEqual(
          shelter.requiredBlankets,
        );
        expect(shelter.fulfilledJackets).toBeGreaterThanOrEqual(
          shelter.requiredJackets,
        );
      }
    }
  });

  it('stores valid ISO-8601 timestamps on all records and formats relative time in UI helper', () => {
    const state = freshState();

    for (const item of state.inventory) {
      expect(isValidIsoTimestamp(item.lastUpdated)).toBe(true);
    }
    for (const shelter of state.shelters) {
      expect(isValidIsoTimestamp(shelter.requestedAt)).toBe(true);
      expect(isValidIsoTimestamp(shelter.neededBy)).toBe(true);
    }
    for (const pickup of state.pickups) {
      expect(isValidIsoTimestamp(pickup.createdAt)).toBe(true);
      expect(isValidIsoTimestamp(pickup.updatedAt)).toBe(true);
    }
    for (const volunteer of state.volunteers) {
      expect(isValidIsoTimestamp(volunteer.lastActive)).toBe(true);
    }
    for (const event of state.activities) {
      expect(isValidIsoTimestamp(event.timestamp)).toBe(true);
    }

    expect(
      formatRelativeTime(
        '2026-12-19T16:45:00.000Z',
        Date.parse('2026-12-19T17:00:00.000Z'),
      ),
    ).toBe('15 mins ago');
  });
});

describe('Pickup Claiming & Concurrency', () => {
  it('1. prevents two simultaneous attempts to claim the same pickup', () => {
    const stateRef = { current: freshState() };

    const first = applyOperationsMutation(stateRef, (current) =>
      claimPickupInState(current, 'pkp-01', 'vol-03', { timestamp: FIXED_NOW }),
    );
    const second = applyOperationsMutation(stateRef, (current) =>
      claimPickupInState(current, 'pkp-01', 'vol-04', { timestamp: FIXED_NOW }),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.errorCode).toBe('INVALID_TRANSITION');

    const pickup = stateRef.current.pickups.find((p) => p.id === 'pkp-01')!;
    const vol3 = stateRef.current.volunteers.find((v) => v.id === 'vol-03')!;
    const vol4 = stateRef.current.volunteers.find((v) => v.id === 'vol-04')!;

    expect(pickup.status).toBe('Claimed');
    expect(pickup.assignedVolunteerId).toBe('vol-03');
    expect(vol3.activeAssignments).toBe(1);
    expect(vol4.activeAssignments).toBe(0);
  });

  it('7. rejects Off Duty volunteers without changing their availability and enforces active assignment limit', () => {
    const state = freshState();

    // Off Duty volunteer (vol-06)
    const offDutyAttempt = claimPickupInState(state, 'pkp-01', 'vol-06', {
      timestamp: FIXED_NOW,
    });
    expect(offDutyAttempt.ok).toBe(false);
    expect(offDutyAttempt.errorCode).toBe('VOLUNTEER_UNAVAILABLE');
    const vol6 = offDutyAttempt.state.volunteers.find((v) => v.id === 'vol-06')!;
    expect(vol6.availability).toBe('Off Duty');
    expect(vol6.activeAssignments).toBe(0);

    // Reach limit for vol-03 (0 -> 1 -> 2 -> reject 3rd)
    const claim1 = claimPickupInState(state, 'pkp-01', 'vol-03', {
      maxActiveAssignments: MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
      timestamp: FIXED_NOW,
    });
    expect(claim1.ok).toBe(true);

    const claim2 = claimPickupInState(claim1.state, 'pkp-02', 'vol-03', {
      maxActiveAssignments: MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
      timestamp: FIXED_NOW,
    });
    expect(claim2.ok).toBe(true);

    const claim3 = claimPickupInState(claim2.state, 'pkp-06', 'vol-03', {
      maxActiveAssignments: MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
      timestamp: FIXED_NOW,
    });
    expect(claim3.ok).toBe(false);
    expect(claim3.errorCode).toBe('ASSIGNMENT_LIMIT_EXCEEDED');
    expect(
      claim3.state.volunteers.find((v) => v.id === 'vol-03')!.activeAssignments,
    ).toBe(MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER);
  });
});

describe('Pickup Creation Validation', () => {
  it('2. rejects pickup creation when inventory is insufficient', () => {
    const state = freshState();
    // inv-09 (Southbrook Blankets) has 32 available; shl-01 has 40 remaining blanket demand
    const result = createPickupInState(
      state,
      {
        inventoryItemId: 'inv-09',
        shelterId: 'shl-01',
        itemType: 'Blanket',
        bundleQuantity: 4,
        unitCount: 40,
        scheduledWindow: 'Today, 19:00 – 20:00',
        priority: 'Critical',
      },
      FIXED_NOW,
    );

    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('INSUFFICIENT_INVENTORY');
    expect(result.state).toBe(state);
  });

  it('3. rejects pickup creation when unit count exceeds shelter outstanding demand (accounting for active pickups)', () => {
    const state = freshState();
    const shelter = state.shelters.find((s) => s.id === 'shl-01')!;
    // shl-01 requires 80 blankets; pkp-01 already reserves 40 -> 40 left
    expect(getOutstandingShelterDemand(shelter, state.pickups, 'Blanket')).toBe(
      40,
    );

    const result = createPickupInState(
      state,
      {
        inventoryItemId: 'inv-01', // 142 available
        shelterId: 'shl-01',
        itemType: 'Blanket',
        bundleQuantity: 5,
        unitCount: 45, // exceeds remaining 40
        scheduledWindow: 'Today, 19:00 – 20:00',
        priority: 'Critical',
      },
      FIXED_NOW,
    );

    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('INSUFFICIENT_DEMAND');
    expect(result.state).toBe(state);
  });

  it('rejects mismatched item type, invalid references, and non-positive quantities', () => {
    const state = freshState();

    const wrongType = createPickupInState(state, {
      inventoryItemId: 'inv-01', // Blanket
      shelterId: 'shl-01',
      itemType: 'Jacket',
      bundleQuantity: 1,
      unitCount: 10,
      scheduledWindow: 'Today',
      priority: 'High',
    });
    expect(wrongType.ok).toBe(false);
    expect(wrongType.errorCode).toBe('VALIDATION_ERROR');

    const badRef = createPickupInState(state, {
      inventoryItemId: 'does-not-exist',
      shelterId: 'shl-01',
      bundleQuantity: 1,
      unitCount: 10,
      scheduledWindow: 'Today',
      priority: 'High',
    });
    expect(badRef.ok).toBe(false);
    expect(badRef.errorCode).toBe('NOT_FOUND');

    const zeroQty = createPickupInState(state, {
      inventoryItemId: 'inv-01',
      shelterId: 'shl-01',
      bundleQuantity: 1,
      unitCount: 0,
      scheduledWindow: 'Today',
      priority: 'High',
    });
    expect(zeroQty.ok).toBe(false);
    expect(zeroQty.errorCode).toBe('VALIDATION_ERROR');
  });
});

describe('Pickup State Machine, Cancellation & Delivery', () => {
  it('4. rejects every disallowed transition without mutating state', () => {
    const allStatuses: PickupStatus[] = [
      'Pending',
      'Claimed',
      'In Transit',
      'Delivered',
      'Cancelled',
    ];

    const sampleByStatus: Record<PickupStatus, string> = {
      Pending: 'pkp-01',
      Claimed: 'pkp-05',
      'In Transit': 'pkp-03',
      Delivered: 'pkp-07',
      Cancelled: 'pkp-01', // created below
    };

    const base = freshState();
    const cancelledState = updatePickupStatusInState(
      base,
      'pkp-01',
      'Cancelled',
      FIXED_NOW,
    ).state;

    for (const from of allStatuses) {
      const stateForStatus = from === 'Cancelled' ? cancelledState : base;
      const pickupId = sampleByStatus[from];
      const beforeSnapshot = structuredClone(stateForStatus);

      for (const to of allStatuses) {
        if (to === 'Claimed') {
          const res = updatePickupStatusInState(
            stateForStatus,
            pickupId,
            to,
            FIXED_NOW,
          );
          expect(res.ok).toBe(false);
          expect(res.state).toEqual(beforeSnapshot);
          continue;
        }

        const isAllowed = ALLOWED_PICKUP_TRANSITIONS[from].includes(to);
        if (!isAllowed) {
          const res = updatePickupStatusInState(
            stateForStatus,
            pickupId,
            to,
            FIXED_NOW,
          );
          expect(res.ok).toBe(false);
          expect(res.errorCode).toBe('INVALID_TRANSITION');
          expect(res.state).toEqual(beforeSnapshot);
        }
      }
    }
  });

  it('5. restores reserved inventory on cancellation and frees claimed volunteer', () => {
    const state = freshState();

    // Pending -> Cancelled (pkp-01: 40 blankets from inv-01)
    const invBefore = state.inventory.find((i) => i.id === 'inv-01')!;
    const cancelPending = updatePickupStatusInState(
      state,
      'pkp-01',
      'Cancelled',
      FIXED_NOW,
    );
    expect(cancelPending.ok).toBe(true);
    const invAfter = cancelPending.state.inventory.find(
      (i) => i.id === 'inv-01',
    )!;
    expect(invAfter.availableQuantity).toBe(invBefore.availableQuantity + 40);
    expect(invAfter.reservedQuantity).toBe(invBefore.reservedQuantity - 40);

    // Claimed -> Cancelled (pkp-05: 20 blankets from inv-05, assigned to vol-05)
    const inv5Before = state.inventory.find((i) => i.id === 'inv-05')!;
    const cancelClaimed = updatePickupStatusInState(
      state,
      'pkp-05',
      'Cancelled',
      FIXED_NOW,
    );
    expect(cancelClaimed.ok).toBe(true);
    const inv5After = cancelClaimed.state.inventory.find(
      (i) => i.id === 'inv-05',
    )!;
    const vol5After = cancelClaimed.state.volunteers.find(
      (v) => v.id === 'vol-05',
    )!;
    expect(inv5After.availableQuantity).toBe(inv5Before.availableQuantity + 20);
    expect(inv5After.reservedQuantity).toBe(inv5Before.reservedQuantity - 20);
    expect(vol5After.activeAssignments).toBe(0);
  });

  it('6. decrements reserved inventory, updates shelter fulfillment, and increments volunteer deliveries on delivery', () => {
    const state = freshState();
    // pkp-03: In Transit, 30 blankets from inv-03 -> shl-02 (vol-02)
    const inv3Before = state.inventory.find((i) => i.id === 'inv-03')!;
    const shl2Before = state.shelters.find((s) => s.id === 'shl-02')!;
    const vol2Before = state.volunteers.find((v) => v.id === 'vol-02')!;

    const result = updatePickupStatusInState(
      state,
      'pkp-03',
      'Delivered',
      FIXED_NOW,
    );
    expect(result.ok).toBe(true);

    const inv3After = result.state.inventory.find((i) => i.id === 'inv-03')!;
    const shl2After = result.state.shelters.find((s) => s.id === 'shl-02')!;
    const vol2After = result.state.volunteers.find((v) => v.id === 'vol-02')!;

    expect(inv3After.availableQuantity).toBe(inv3Before.availableQuantity);
    expect(inv3After.reservedQuantity).toBe(inv3Before.reservedQuantity - 30);
    expect(shl2After.fulfilledBlankets).toBe(shl2Before.fulfilledBlankets + 30);
    expect(shl2After.status).toBe('Partially Fulfilled');
    expect(vol2After.activeAssignments).toBe(vol2Before.activeAssignments - 1);
    expect(vol2After.completedDeliveries).toBe(
      vol2Before.completedDeliveries + 1,
    );
    expect(vol2After.availability).toBe('Available');
  });
});

describe('Consecutive State Updates & Optimistic Concurrency', () => {
  it('8. preserves all consecutive synchronous mutations without overwriting one another', () => {
    const stateRef = { current: freshState() };
    const startingBlankets = stateRef.current.inventory.find(
      (i) => i.id === 'inv-01',
    )!.availableQuantity;

    const r1 = applyOperationsMutation(stateRef, (current) =>
      addDonationToState(
        current,
        {
          collectionPointName: 'St. Mark Community Hall',
          location: '412 Cedar Ave, Downtown',
          district: 'Central',
          itemType: 'Blanket',
          quantity: 10,
          contactName: 'Hannah Patel',
        },
        FIXED_NOW,
      ),
    );
    const r2 = applyOperationsMutation(stateRef, (current) =>
      adjustInventoryQuantity(current, 'inv-01', 15, undefined, FIXED_NOW),
    );
    const r3 = applyOperationsMutation(stateRef, (current) =>
      claimPickupInState(current, 'pkp-01', 'vol-03', { timestamp: FIXED_NOW }),
    );

    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    const finalInv = stateRef.current.inventory.find((i) => i.id === 'inv-01')!;
    expect(finalInv.availableQuantity).toBe(startingBlankets + 25);
    expect(finalInv.version).toBe(3);
    expect(
      stateRef.current.pickups.find((p) => p.id === 'pkp-01')!.status,
    ).toBe('Claimed');

    // Optimistic version mismatch rejected
    const staleWrite = adjustInventoryQuantity(
      stateRef.current,
      'inv-01',
      5,
      1, // stale
      FIXED_NOW,
    );
    expect(staleWrite.ok).toBe(false);
    expect(staleWrite.errorCode).toBe('VERSION_CONFLICT');
  });
});

describe('Shelter Fulfillment Reconciliation', () => {
  it('9. blocks manual status change to Fulfilled when deliveries do not meet required totals', () => {
    const state = freshState();
    const shl1 = state.shelters.find((s) => s.id === 'shl-01')!;

    const result = updateShelterStatusInState(
      state,
      shl1.id,
      'Fulfilled',
      FIXED_NOW,
    );
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('INVALID_TRANSITION');

    const after = result.state.shelters.find((s) => s.id === 'shl-01')!;
    expect(after.status).toBe('Open');
    expect(after.fulfilledBlankets).toBe(0);
    expect(after.fulfilledJackets).toBe(0);
  });

  it('blocks setting a volunteer with active assignments to Off Duty', () => {
    const state = freshState();
    const result = updateVolunteerAvailabilityInState(
      state,
      'vol-05',
      'Off Duty',
      FIXED_NOW,
    );
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('INVALID_TRANSITION');
  });
});
