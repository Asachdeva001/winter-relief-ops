import {
  MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER,
  getActivePickupsForVolunteer,
  getDeliveredUnitsForShelter,
  getInFlightUnitsForShelter,
  getReservedUnitsForInventoryItem,
} from '../services/logisticsLogic';
import type { OperationsState } from '../types/domain';
import { isValidIsoTimestamp } from '../utils/time';

/**
 * Isolated, deterministic synthetic demo scenario for Phase 3.4 local testing
 * and hackathon walkthroughs.
 *
 * IMPORTANT:
 * - Strictly for local tests, documentation, and isolated verification.
 * - Never imported by production runtime code or used as an API fallback.
 * - Uses exclusively fictional names, addresses, 555-01xx phone numbers,
 *   and RFC 2606 `.example` email addresses.
 *
 * Topology:
 * - 3 donation hubs (6 inventory records: Blanket + Jacket per hub)
 * - 4 shelters (Critical / Open, High / In Transit, Medium / Partially Fulfilled, Low / Fulfilled)
 * - 4 synthetic volunteers (2 Available, 1 On Delivery, 1 Off Duty)
 * - 6 pickups covering all 5 lifecycle states: Pending, Claimed, In Transit, Delivered, Cancelled
 *
 * Reconciliation snapshot (2026-12-20T10:00:00.000Z):
 * - Inventory reserved totals match active pickups (Pending/Claimed/In Transit) = 65 units:
 *   - demo-inv-01 (Central Hall Blankets): 120 avail, 30 reserved (demo-pkp-01 Pending 30)
 *   - demo-inv-02 (Central Hall Jackets):   70 avail, 15 reserved (demo-pkp-02 Claimed 15)
 *   - demo-inv-03 (North Depot Blankets):   80 avail, 20 reserved (demo-pkp-03 In Transit 20)
 *   - demo-inv-04 (North Depot Jackets):    45 avail,  0 reserved (demo-pkp-05 Delivered 15)
 *   - demo-inv-05 (East Annex Blankets):    55 avail,  0 reserved (demo-pkp-04 Delivered 25)
 *   - demo-inv-06 (East Annex Jackets):     35 avail,  0 reserved (demo-pkp-06 Cancelled 10)
 *
 * 6-pickup lifecycle coverage:
 *   - demo-pkp-01: Pending    | demo-inv-01 (Blanket) -> demo-shl-01 (Mercy Creek)     | 30 units | Unassigned
 *   - demo-pkp-02: Claimed    | demo-inv-02 (Jacket)  -> demo-shl-01 (Mercy Creek)     | 15 units | demo-vol-01 (Asha Verma, Available, 1/2)
 *   - demo-pkp-03: In Transit | demo-inv-03 (Blanket) -> demo-shl-02 (Pinewood Family) | 20 units | demo-vol-02 (Tomas Rivera, On Delivery, 1/2)
 *   - demo-pkp-04: Delivered  | demo-inv-05 (Blanket) -> demo-shl-03 (Harbor Veterans) | 25 units | demo-vol-03 (Noor Haddad, Available, 0/2)
 *   - demo-pkp-05: Delivered  | demo-inv-04 (Jacket)  -> demo-shl-04 (Southside Hope)  | 15 units | demo-vol-03 (Noor Haddad, Available, 0/2)
 *   - demo-pkp-06: Cancelled  | demo-inv-06 (Jacket)  -> demo-shl-02 (Pinewood Family) | 10 units | Unassigned (restored to avail)
 */
export const DEMO_SCENARIO_TIMESTAMP = '2026-12-20T10:00:00.000Z';
export const DEMO_SCENARIO_DATE_UTC = '2026-12-20';

export const DEMO_SCENARIO_STATE: OperationsState = {
  inventory: [
    {
      id: 'demo-inv-01',
      hubId: 'demo-hub-central',
      collectionPointName: 'Central Community Hall',
      location: '100 Civic Plaza, Central',
      district: 'Central',
      itemType: 'Blanket',
      availableQuantity: 120,
      reservedQuantity: 30, // demo-pkp-01 (Pending, 30)
      lastUpdated: '2026-12-20T09:15:00.000Z',
      contactName: 'Synthetic Hub Lead A',
      version: 2,
      notes: 'Thermal wool bundles packed 10 units per sack.',
    },
    {
      id: 'demo-inv-02',
      hubId: 'demo-hub-central',
      collectionPointName: 'Central Community Hall',
      location: '100 Civic Plaza, Central',
      district: 'Central',
      itemType: 'Jacket',
      availableQuantity: 70,
      reservedQuantity: 15, // demo-pkp-02 (Claimed, 15)
      lastUpdated: '2026-12-20T09:20:00.000Z',
      contactName: 'Synthetic Hub Lead A',
      version: 2,
      notes: 'Adult insulated coats sorted M-XXL.',
    },
    {
      id: 'demo-inv-03',
      hubId: 'demo-hub-north',
      collectionPointName: 'Northside Library Depot',
      location: '420 Birch Road, North',
      district: 'North',
      itemType: 'Blanket',
      availableQuantity: 80,
      reservedQuantity: 20, // demo-pkp-03 (In Transit, 20)
      lastUpdated: '2026-12-20T09:30:00.000Z',
      contactName: 'Synthetic Hub Lead B',
      version: 2,
      notes: 'Double-layer fleece blankets ready at loading bay.',
    },
    {
      id: 'demo-inv-04',
      hubId: 'demo-hub-north',
      collectionPointName: 'Northside Library Depot',
      location: '420 Birch Road, North',
      district: 'North',
      itemType: 'Jacket',
      availableQuantity: 45,
      reservedQuantity: 0, // demo-pkp-05 (Delivered, 15)
      lastUpdated: '2026-12-20T08:45:00.000Z',
      contactName: 'Synthetic Hub Lead B',
      version: 2,
      notes: 'Youth and adult waterproof winter shells.',
    },
    {
      id: 'demo-inv-05',
      hubId: 'demo-hub-east',
      collectionPointName: 'Eastside Civic Annex',
      location: '88 Harbor Way, East',
      district: 'East',
      itemType: 'Blanket',
      availableQuantity: 55,
      reservedQuantity: 0, // demo-pkp-04 (Delivered, 25)
      lastUpdated: '2026-12-20T08:30:00.000Z',
      contactName: 'Synthetic Hub Lead C',
      version: 2,
      notes: 'Compact emergency thermal throws.',
    },
    {
      id: 'demo-inv-06',
      hubId: 'demo-hub-east',
      collectionPointName: 'Eastside Civic Annex',
      location: '88 Harbor Way, East',
      district: 'East',
      itemType: 'Jacket',
      availableQuantity: 35, // includes 10 units restored from cancelled demo-pkp-06
      reservedQuantity: 0,
      lastUpdated: '2026-12-20T09:40:00.000Z',
      contactName: 'Synthetic Hub Lead C',
      version: 3,
      notes: 'Low stock advisory (< 40). 10 units restored from cancelled dispatch BR-D106.',
    },
  ],
  shelters: [
    {
      id: 'demo-shl-01',
      shelterName: 'Mercy Creek Night Shelter',
      location: '214 Foundry St, Central',
      district: 'Central',
      requiredBlankets: 50,
      requiredJackets: 30,
      fulfilledBlankets: 0,
      fulfilledJackets: 0,
      allocatedBlankets: 30, // demo-pkp-01 (Pending)
      allocatedJackets: 15, // demo-pkp-02 (Claimed)
      outstandingBlankets: 20,
      outstandingJackets: 15,
      priority: 'Critical',
      status: 'Open',
      requestedAt: '2026-12-20T06:30:00.000Z',
      neededBy: '2026-12-20T20:00:00.000Z',
      capacityGuests: 140,
      contactPerson: 'Synthetic Shelter Contact A',
      version: 3,
      notes: 'Cold-snap intake opened 30 extra cots.',
    },
    {
      id: 'demo-shl-02',
      shelterName: 'Pinewood Family Refuge',
      location: '790 Elmwood Dr, North',
      district: 'North',
      requiredBlankets: 40,
      requiredJackets: 25,
      fulfilledBlankets: 0,
      fulfilledJackets: 0,
      allocatedBlankets: 20, // demo-pkp-03 (In Transit)
      allocatedJackets: 0, // demo-pkp-06 was Cancelled (10 restored to outstanding)
      outstandingBlankets: 20,
      outstandingJackets: 25,
      priority: 'High',
      status: 'In Transit',
      requestedAt: '2026-12-20T07:00:00.000Z',
      neededBy: '2026-12-20T21:30:00.000Z',
      capacityGuests: 96,
      contactPerson: 'Synthetic Shelter Contact B',
      version: 3,
      notes: 'Family wing prioritizing blankets and youth jackets.',
    },
    {
      id: 'demo-shl-03',
      shelterName: 'Harbor Veterans Lodge',
      location: '19 Wharf Lane, East',
      district: 'East',
      requiredBlankets: 40,
      requiredJackets: 20,
      fulfilledBlankets: 25, // demo-pkp-04 (Delivered)
      fulfilledJackets: 0,
      allocatedBlankets: 0,
      allocatedJackets: 0,
      outstandingBlankets: 15,
      outstandingJackets: 20,
      priority: 'Medium',
      status: 'Partially Fulfilled',
      requestedAt: '2026-12-20T05:45:00.000Z',
      neededBy: '2026-12-21T08:00:00.000Z',
      capacityGuests: 64,
      contactPerson: 'Synthetic Shelter Contact C',
      version: 2,
      notes: 'First blanket shipment signed off at north dock.',
    },
    {
      id: 'demo-shl-04',
      shelterName: 'Southside Hope Station',
      location: '52 Willow Ave, East',
      district: 'East',
      requiredBlankets: 0,
      requiredJackets: 15,
      fulfilledBlankets: 0,
      fulfilledJackets: 15, // demo-pkp-05 (Delivered)
      allocatedBlankets: 0,
      allocatedJackets: 0,
      outstandingBlankets: 0,
      outstandingJackets: 0,
      priority: 'Low',
      status: 'Fulfilled',
      requestedAt: '2026-12-20T05:00:00.000Z',
      neededBy: '2026-12-20T16:00:00.000Z',
      capacityGuests: 48,
      contactPerson: 'Synthetic Shelter Contact D',
      version: 2,
      notes: 'Jacket replenishment delivered in full.',
    },
  ],
  volunteers: [
    {
      id: 'demo-vol-01',
      name: 'Asha Verma (Demo)',
      email: 'asha.verma@example.test',
      phone: '(555) 010-1001',
      neighborhood: 'Central',
      vehicleType: 'SUV',
      availability: 'Available',
      activeAssignments: 1, // demo-pkp-02 (Claimed)
      completedDeliveries: 6,
      lastActive: '2026-12-20T09:20:00.000Z',
      version: 2,
    },
    {
      id: 'demo-vol-02',
      name: 'Tomas Rivera (Demo)',
      email: 'tomas.rivera@example.test',
      phone: '(555) 010-1002',
      neighborhood: 'North',
      vehicleType: 'Cargo Van',
      availability: 'On Delivery',
      activeAssignments: 1, // demo-pkp-03 (In Transit)
      completedDeliveries: 11,
      lastActive: '2026-12-20T09:32:00.000Z',
      version: 2,
    },
    {
      id: 'demo-vol-03',
      name: 'Noor Haddad (Demo)',
      email: 'noor.haddad@example.test',
      phone: '(555) 010-1003',
      neighborhood: 'East',
      vehicleType: 'Hatchback',
      availability: 'Available',
      activeAssignments: 0,
      completedDeliveries: 9,
      lastActive: '2026-12-20T09:45:00.000Z',
      version: 3,
    },
    {
      id: 'demo-vol-04',
      name: 'Kieran Patel (Demo)',
      email: 'kieran.patel@example.test',
      phone: '(555) 010-1004',
      neighborhood: 'Central',
      vehicleType: 'Sedan',
      availability: 'Off Duty',
      activeAssignments: 0,
      completedDeliveries: 4,
      lastActive: '2026-12-19T18:10:00.000Z',
      version: 1,
    },
  ],
  pickups: [
    {
      id: 'demo-pkp-01',
      code: 'BR-D101',
      inventoryItemId: 'demo-inv-01',
      pickupLocation: 'Central Community Hall',
      pickupAddress: '100 Civic Plaza, Central',
      shelterId: 'demo-shl-01',
      destinationShelter: 'Mercy Creek Night Shelter',
      destinationAddress: '214 Foundry St, Central',
      assignedVolunteerId: null,
      assignedVolunteerName: null,
      itemType: 'Blanket',
      bundleQuantity: 3,
      unitCount: 30,
      priority: 'Critical',
      status: 'Pending',
      scheduledWindow: 'Today, 18:00 – 19:00',
      createdAt: '2026-12-20T09:15:00.000Z',
      updatedAt: '2026-12-20T09:15:00.000Z',
      version: 1,
      notes: 'Ready for volunteer claim at south entrance.',
    },
    {
      id: 'demo-pkp-02',
      code: 'BR-D102',
      inventoryItemId: 'demo-inv-02',
      pickupLocation: 'Central Community Hall',
      pickupAddress: '100 Civic Plaza, Central',
      shelterId: 'demo-shl-01',
      destinationShelter: 'Mercy Creek Night Shelter',
      destinationAddress: '214 Foundry St, Central',
      assignedVolunteerId: 'demo-vol-01',
      assignedVolunteerName: 'Asha Verma (Demo)',
      itemType: 'Jacket',
      bundleQuantity: 2,
      unitCount: 15,
      priority: 'Critical',
      status: 'Claimed',
      scheduledWindow: 'Today, 18:30 – 19:30',
      createdAt: '2026-12-20T09:18:00.000Z',
      updatedAt: '2026-12-20T09:20:00.000Z',
      version: 2,
      notes: 'Claimed by Asha Verma; awaiting departure.',
    },
    {
      id: 'demo-pkp-03',
      code: 'BR-D103',
      inventoryItemId: 'demo-inv-03',
      pickupLocation: 'Northside Library Depot',
      pickupAddress: '420 Birch Road, North',
      shelterId: 'demo-shl-02',
      destinationShelter: 'Pinewood Family Refuge',
      destinationAddress: '790 Elmwood Dr, North',
      assignedVolunteerId: 'demo-vol-02',
      assignedVolunteerName: 'Tomas Rivera (Demo)',
      itemType: 'Blanket',
      bundleQuantity: 2,
      unitCount: 20,
      priority: 'High',
      status: 'In Transit',
      scheduledWindow: 'Today, 17:00 – 18:00',
      createdAt: '2026-12-20T08:50:00.000Z',
      updatedAt: '2026-12-20T09:32:00.000Z',
      version: 3,
      notes: 'In transit via cargo van; ETA 15 mins.',
    },
    {
      id: 'demo-pkp-04',
      code: 'BR-D104',
      inventoryItemId: 'demo-inv-05',
      pickupLocation: 'Eastside Civic Annex',
      pickupAddress: '88 Harbor Way, East',
      shelterId: 'demo-shl-03',
      destinationShelter: 'Harbor Veterans Lodge',
      destinationAddress: '19 Wharf Lane, East',
      assignedVolunteerId: 'demo-vol-03',
      assignedVolunteerName: 'Noor Haddad (Demo)',
      itemType: 'Blanket',
      bundleQuantity: 3,
      unitCount: 25,
      priority: 'Medium',
      status: 'Delivered',
      scheduledWindow: 'Today, 08:00 – 09:00',
      createdAt: '2026-12-20T07:20:00.000Z',
      updatedAt: '2026-12-20T08:30:00.000Z',
      version: 4,
      notes: 'Signed off at north dock.',
    },
    {
      id: 'demo-pkp-05',
      code: 'BR-D105',
      inventoryItemId: 'demo-inv-04',
      pickupLocation: 'Northside Library Depot',
      pickupAddress: '420 Birch Road, North',
      shelterId: 'demo-shl-04',
      destinationShelter: 'Southside Hope Station',
      destinationAddress: '52 Willow Ave, East',
      assignedVolunteerId: 'demo-vol-03',
      assignedVolunteerName: 'Noor Haddad (Demo)',
      itemType: 'Jacket',
      bundleQuantity: 2,
      unitCount: 15,
      priority: 'Low',
      status: 'Delivered',
      scheduledWindow: 'Today, 07:30 – 08:45',
      createdAt: '2026-12-20T06:50:00.000Z',
      updatedAt: '2026-12-20T08:45:00.000Z',
      version: 4,
      notes: 'Full order fulfilled on time.',
    },
    {
      id: 'demo-pkp-06',
      code: 'BR-D106',
      inventoryItemId: 'demo-inv-06',
      pickupLocation: 'Eastside Civic Annex',
      pickupAddress: '88 Harbor Way, East',
      shelterId: 'demo-shl-02',
      destinationShelter: 'Pinewood Family Refuge',
      destinationAddress: '790 Elmwood Dr, North',
      assignedVolunteerId: null,
      assignedVolunteerName: null,
      itemType: 'Jacket',
      bundleQuantity: 1,
      unitCount: 10,
      priority: 'High',
      status: 'Cancelled',
      scheduledWindow: 'Today, 16:00 – 17:00',
      createdAt: '2026-12-20T09:00:00.000Z',
      updatedAt: '2026-12-20T09:40:00.000Z',
      version: 2,
      notes: 'Cancelled due to vehicle reschedule; 10 units returned to available stock.',
    },
  ],
  activities: [
    {
      id: 'demo-act-01',
      type: 'status_update',
      title: 'BR-D106 cancelled and stock restored',
      description: '10 jackets returned to Eastside Civic Annex and Pinewood demand reopened.',
      actor: 'Coordinator',
      timestamp: '2026-12-20T09:40:00.000Z',
    },
    {
      id: 'demo-act-02',
      type: 'status_update',
      title: 'BR-D103 departed for Pinewood Family Refuge',
      description: '2 blanket bundles (20 units) now in transit.',
      actor: 'Tomas Rivera (Demo)',
      timestamp: '2026-12-20T09:32:00.000Z',
    },
    {
      id: 'demo-act-03',
      type: 'pickup_claimed',
      title: 'BR-D102 claimed',
      description: '2 jacket bundles (15 units) reserved for Mercy Creek Night Shelter.',
      actor: 'Asha Verma (Demo)',
      timestamp: '2026-12-20T09:20:00.000Z',
    },
    {
      id: 'demo-act-04',
      type: 'pickup_created',
      title: 'BR-D101 queued for pickup',
      description: '3 blanket bundles (30 units) allocated for Mercy Creek Night Shelter.',
      actor: 'Coordinator',
      timestamp: '2026-12-20T09:15:00.000Z',
      isUrgent: true,
    },
    {
      id: 'demo-act-05',
      type: 'delivery_completed',
      title: 'BR-D105 delivered to Southside Hope Station',
      description: '15 jackets received; shelter request fulfilled.',
      actor: 'Noor Haddad (Demo)',
      timestamp: '2026-12-20T08:45:00.000Z',
    },
    {
      id: 'demo-act-06',
      type: 'delivery_completed',
      title: 'BR-D104 delivered to Harbor Veterans Lodge',
      description: '25 blankets received; shelter partially fulfilled.',
      actor: 'Noor Haddad (Demo)',
      timestamp: '2026-12-20T08:30:00.000Z',
    },
  ],
};

/**
 * Returns a fresh deep clone so tests and local simulations can mutate state
 * without polluting the deterministic baseline fixture.
 */
export function cloneDemoScenario(): OperationsState {
  return structuredClone(DEMO_SCENARIO_STATE);
}

/**
 * Verifies every Blanket Run business invariant across an OperationsState snapshot.
 * Returns an array of human-readable violation strings (empty array = valid).
 */
export function validateScenarioInvariants(state: OperationsState): string[] {
  const violations: string[] = [];

  for (const item of state.inventory) {
    if (item.availableQuantity < 0) {
      violations.push(`Inventory ${item.id} has negative availableQuantity: ${item.availableQuantity}`);
    }
    if (item.reservedQuantity < 0) {
      violations.push(`Inventory ${item.id} has negative reservedQuantity: ${item.reservedQuantity}`);
    }
    const expectedReserved = getReservedUnitsForInventoryItem(state.pickups, item.id);
    if (item.reservedQuantity !== expectedReserved) {
      violations.push(
        `Inventory ${item.id} reservedQuantity (${item.reservedQuantity}) != active pickups (${expectedReserved})`,
      );
    }
    if (!isValidIsoTimestamp(item.lastUpdated)) {
      violations.push(`Inventory ${item.id} has invalid ISO timestamp: ${item.lastUpdated}`);
    }
  }

  for (const shelter of state.shelters) {
    const deliveredBlankets = getDeliveredUnitsForShelter(state.pickups, shelter.id, 'Blanket');
    const deliveredJackets = getDeliveredUnitsForShelter(state.pickups, shelter.id, 'Jacket');
    const allocatedBlankets = getInFlightUnitsForShelter(state.pickups, shelter.id, 'Blanket');
    const allocatedJackets = getInFlightUnitsForShelter(state.pickups, shelter.id, 'Jacket');

    if (shelter.fulfilledBlankets !== deliveredBlankets) {
      violations.push(`Shelter ${shelter.id} fulfilledBlankets (${shelter.fulfilledBlankets}) != delivered (${deliveredBlankets})`);
    }
    if (shelter.fulfilledJackets !== deliveredJackets) {
      violations.push(`Shelter ${shelter.id} fulfilledJackets (${shelter.fulfilledJackets}) != delivered (${deliveredJackets})`);
    }
    if (shelter.fulfilledBlankets > shelter.requiredBlankets) {
      violations.push(`Shelter ${shelter.id} over-fulfilled blankets`);
    }
    if (shelter.fulfilledJackets > shelter.requiredJackets) {
      violations.push(`Shelter ${shelter.id} over-fulfilled jackets`);
    }
    if (shelter.allocatedBlankets !== undefined && shelter.allocatedBlankets !== allocatedBlankets) {
      violations.push(`Shelter ${shelter.id} allocatedBlankets (${shelter.allocatedBlankets}) != active (${allocatedBlankets})`);
    }
    if (shelter.allocatedJackets !== undefined && shelter.allocatedJackets !== allocatedJackets) {
      violations.push(`Shelter ${shelter.id} allocatedJackets (${shelter.allocatedJackets}) != active (${allocatedJackets})`);
    }
    if (shelter.outstandingBlankets !== undefined) {
      const expected = shelter.requiredBlankets - allocatedBlankets - deliveredBlankets;
      if (shelter.outstandingBlankets !== expected || expected < 0) {
        violations.push(`Shelter ${shelter.id} outstandingBlankets (${shelter.outstandingBlankets}) != ${expected}`);
      }
    }
    if (shelter.outstandingJackets !== undefined) {
      const expected = shelter.requiredJackets - allocatedJackets - deliveredJackets;
      if (shelter.outstandingJackets !== expected || expected < 0) {
        violations.push(`Shelter ${shelter.id} outstandingJackets (${shelter.outstandingJackets}) != ${expected}`);
      }
    }
    if (
      shelter.status === 'Fulfilled' &&
      (shelter.fulfilledBlankets < shelter.requiredBlankets ||
        shelter.fulfilledJackets < shelter.requiredJackets)
    ) {
      violations.push(`Shelter ${shelter.id} marked Fulfilled before requirements met`);
    }
  }

  for (const volunteer of state.volunteers) {
    const activeRuns = getActivePickupsForVolunteer(state.pickups, volunteer.id);
    if (volunteer.activeAssignments !== activeRuns.length) {
      violations.push(
        `Volunteer ${volunteer.id} activeAssignments (${volunteer.activeAssignments}) != Claimed/In Transit count (${activeRuns.length})`,
      );
    }
    if (volunteer.activeAssignments > MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER) {
      violations.push(`Volunteer ${volunteer.id} exceeds maxActiveAssignments (${MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER})`);
    }
    if (volunteer.availability === 'Off Duty' && volunteer.activeAssignments > 0) {
      violations.push(`Volunteer ${volunteer.id} is Off Duty with active assignments`);
    }
  }

  for (const pickup of state.pickups) {
    if (!isValidIsoTimestamp(pickup.createdAt) || !isValidIsoTimestamp(pickup.updatedAt)) {
      violations.push(`Pickup ${pickup.id} has invalid ISO timestamps`);
    }
    if ((pickup.status === 'Claimed' || pickup.status === 'In Transit') && !pickup.assignedVolunteerId) {
      violations.push(`Pickup ${pickup.id} is ${pickup.status} without assignedVolunteerId`);
    }
    if (pickup.status === 'Pending' && pickup.assignedVolunteerId) {
      violations.push(`Pickup ${pickup.id} is Pending while still assigned`);
    }
  }

  for (const event of state.activities) {
    if (/@/.test(event.actor)) {
      violations.push(`Activity ${event.id} exposes an email-shaped actor: ${event.actor}`);
    }
    if (!isValidIsoTimestamp(event.timestamp)) {
      violations.push(`Activity ${event.id} has invalid ISO timestamp: ${event.timestamp}`);
    }
  }

  return violations;
}
