import type {
  ActivityEvent,
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  DashboardMetrics,
  HubInventorySummary,
  InventoryItem,
  ItemType,
  OperationErrorCode,
  OperationResult,
  OperationsState,
  Pickup,
  PickupStatus,
  PriorityLevel,
  ShelterRequest,
  ShelterRequestStatus,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain';
import { nowIso } from '../utils/time';

export const MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER = 2;

export const ALLOWED_PICKUP_TRANSITIONS: Record<
  PickupStatus,
  readonly PickupStatus[]
> = {
  Pending: ['Claimed', 'Cancelled'],
  Claimed: ['Pending', 'In Transit', 'Cancelled'],
  'In Transit': ['Delivered'],
  Delivered: [],
  Cancelled: [],
};

const ACTIVE_PICKUP_STATUSES: ReadonlySet<PickupStatus> = new Set([
  'Pending',
  'Claimed',
  'In Transit',
]);

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

function fail(
  state: OperationsState,
  errorCode: OperationErrorCode,
  message: string,
): OperationResult {
  return { ok: false, errorCode, message, state };
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createPickupCode(existing: Pickup[]): string {
  const maxNum = existing.reduce((max, pickup) => {
    const match = pickup.code.match(/(\d+)$/);
    const value = match ? Number.parseInt(match[1], 10) : 2040;
    return value > max ? value : max;
  }, 2044);
  return `BR-${maxNum + 1}`;
}

function prependActivity(
  activities: ActivityEvent[],
  event: Omit<ActivityEvent, 'id' | 'timestamp'>,
  timestamp: string,
): ActivityEvent[] {
  const next: ActivityEvent = {
    ...event,
    id: createId('act'),
    timestamp,
  };
  return [next, ...activities].slice(0, 50);
}

export function isActivePickupStatus(status: PickupStatus): boolean {
  return ACTIVE_PICKUP_STATUSES.has(status);
}

export function canTransitionPickupStatus(
  from: PickupStatus,
  to: PickupStatus,
): boolean {
  return ALLOWED_PICKUP_TRANSITIONS[from].includes(to);
}

export function getReservedUnitsForInventoryItem(
  pickups: Pickup[],
  inventoryItemId: string,
): number {
  return pickups
    .filter(
      (p) =>
        p.inventoryItemId === inventoryItemId && isActivePickupStatus(p.status),
    )
    .reduce((sum, p) => sum + p.unitCount, 0);
}

export function getDeliveredUnitsForShelter(
  pickups: Pickup[],
  shelterId: string,
  itemType: ItemType,
): number {
  return pickups
    .filter(
      (p) =>
        p.shelterId === shelterId &&
        p.itemType === itemType &&
        p.status === 'Delivered',
    )
    .reduce((sum, p) => sum + p.unitCount, 0);
}

export function getInFlightUnitsForShelter(
  pickups: Pickup[],
  shelterId: string,
  itemType: ItemType,
): number {
  return pickups
    .filter(
      (p) =>
        p.shelterId === shelterId &&
        p.itemType === itemType &&
        isActivePickupStatus(p.status),
    )
    .reduce((sum, p) => sum + p.unitCount, 0);
}

export function getOutstandingShelterDemand(
  shelter: ShelterRequest,
  pickups: Pickup[],
  itemType: ItemType,
): number {
  const required =
    itemType === 'Blanket' ? shelter.requiredBlankets : shelter.requiredJackets;
  const fulfilled =
    itemType === 'Blanket'
      ? shelter.fulfilledBlankets
      : shelter.fulfilledJackets;
  const inFlight = getInFlightUnitsForShelter(pickups, shelter.id, itemType);
  return Math.max(0, required - fulfilled - inFlight);
}

export function isShelterRequirementMet(shelter: ShelterRequest): boolean {
  return (
    shelter.fulfilledBlankets >= shelter.requiredBlankets &&
    shelter.fulfilledJackets >= shelter.requiredJackets
  );
}

export function computeDashboardMetrics(
  state: OperationsState,
): DashboardMetrics {
  const availableBlankets = state.inventory
    .filter((i) => i.itemType === 'Blanket')
    .reduce((sum, i) => sum + i.availableQuantity, 0);

  const availableJackets = state.inventory
    .filter((i) => i.itemType === 'Jacket')
    .reduce((sum, i) => sum + i.availableQuantity, 0);

  const reservedBlankets = state.inventory
    .filter((i) => i.itemType === 'Blanket')
    .reduce((sum, i) => sum + i.reservedQuantity, 0);

  const reservedJackets = state.inventory
    .filter((i) => i.itemType === 'Jacket')
    .reduce((sum, i) => sum + i.reservedQuantity, 0);

  const activeShelters = state.shelters.filter((s) => s.status !== 'Fulfilled');

  return {
    totalAvailableUnits: availableBlankets + availableJackets,
    totalReservedUnits: reservedBlankets + reservedJackets,
    availableBlankets,
    availableJackets,
    reservedBlankets,
    reservedJackets,
    activeShelterRequests: activeShelters.length,
    criticalShelterRequests: activeShelters.filter(
      (s) => s.priority === 'Critical',
    ).length,
    pendingPickups: state.pickups.filter((p) => p.status === 'Pending').length,
    inTransitPickups: state.pickups.filter(
      (p) => p.status === 'In Transit' || p.status === 'Claimed',
    ).length,
    completedDeliveries: state.pickups.filter((p) => p.status === 'Delivered')
      .length,
    availableVolunteers: state.volunteers.filter(
      (v) => v.availability === 'Available',
    ).length,
    totalVolunteerDeliveries: state.volunteers.reduce(
      (sum, v) => sum + v.completedDeliveries,
      0,
    ),
  };
}

export function summarizeInventoryByHub(
  inventory: InventoryItem[],
): HubInventorySummary[] {
  const map = new Map<string, HubInventorySummary>();

  for (const item of inventory) {
    const key = item.collectionPointName.toLowerCase();
    const existing = map.get(key) ?? {
      collectionPointName: item.collectionPointName,
      location: item.location,
      district: item.district,
      blanketsAvailable: 0,
      blanketsReserved: 0,
      jacketsAvailable: 0,
      jacketsReserved: 0,
      totalAvailable: 0,
      totalReserved: 0,
    };

    if (item.itemType === 'Blanket') {
      existing.blanketsAvailable += item.availableQuantity;
      existing.blanketsReserved += item.reservedQuantity;
    } else {
      existing.jacketsAvailable += item.availableQuantity;
      existing.jacketsReserved += item.reservedQuantity;
    }

    existing.totalAvailable =
      existing.blanketsAvailable + existing.jacketsAvailable;
    existing.totalReserved =
      existing.blanketsReserved + existing.jacketsReserved;

    map.set(key, existing);
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalAvailable - a.totalAvailable,
  );
}

export function getUrgentShelters(
  shelters: ShelterRequest[],
): ShelterRequest[] {
  return shelters
    .filter((s) => s.status !== 'Fulfilled')
    .sort((a, b) => {
      const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (rankDiff !== 0) return rankDiff;
      const aRemaining =
        a.requiredBlankets -
        a.fulfilledBlankets +
        (a.requiredJackets - a.fulfilledJackets);
      const bRemaining =
        b.requiredBlankets -
        b.fulfilledBlankets +
        (b.requiredJackets - b.fulfilledJackets);
      return bRemaining - aRemaining;
    });
}

export function getShelterFulfillmentPercent(shelter: ShelterRequest): number {
  const totalRequired = shelter.requiredBlankets + shelter.requiredJackets;
  if (totalRequired <= 0) return 100;
  const totalFulfilled = Math.min(
    totalRequired,
    shelter.fulfilledBlankets + shelter.fulfilledJackets,
  );
  return Math.round((totalFulfilled / totalRequired) * 100);
}

export function getUniqueCollectionPoints(
  inventory: InventoryItem[],
): string[] {
  return Array.from(
    new Set(inventory.map((item) => item.collectionPointName)),
  ).sort();
}

export function getUniqueDistricts(state: OperationsState): string[] {
  const values = [
    ...state.inventory.map((i) => i.district),
    ...state.shelters.map((s) => s.district),
  ];
  return Array.from(new Set(values)).sort();
}

export function getActivePickupsForVolunteer(
  pickups: Pickup[],
  volunteerId: string,
): Pickup[] {
  return pickups.filter(
    (p) =>
      p.assignedVolunteerId === volunteerId &&
      (p.status === 'Claimed' || p.status === 'In Transit'),
  );
}

export function addDonationToState(
  state: OperationsState,
  input: AddDonationInput,
  timestamp: string = nowIso(),
): OperationResult {
  const name = input.collectionPointName.trim();
  const location = input.location.trim();
  const district = input.district.trim() || 'Central';
  const contactName = input.contactName.trim() || 'Site Coordinator';

  if (!name || !location) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Collection point name and location are required.',
    );
  }

  if (
    !Number.isFinite(input.quantity) ||
    !Number.isInteger(input.quantity) ||
    input.quantity <= 0
  ) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Quantity must be a positive whole number.',
    );
  }

  const existingIndex = state.inventory.findIndex(
    (item) =>
      item.collectionPointName.toLowerCase() === name.toLowerCase() &&
      item.itemType === input.itemType,
  );

  let updatedInventory: InventoryItem[];
  let summaryText: string;

  if (existingIndex >= 0) {
    updatedInventory = state.inventory.map((item, idx) =>
      idx === existingIndex
        ? {
            ...item,
            availableQuantity: item.availableQuantity + input.quantity,
            location,
            district,
            contactName,
            lastUpdated: timestamp,
            version: item.version + 1,
            notes: input.notes?.trim() || item.notes,
          }
        : item,
    );
    summaryText = `Added ${input.quantity} ${input.itemType.toLowerCase()}s to ${name}.`;
  } else {
    const newItem: InventoryItem = {
      id: createId('inv'),
      collectionPointName: name,
      location,
      district,
      itemType: input.itemType,
      availableQuantity: input.quantity,
      reservedQuantity: 0,
      lastUpdated: timestamp,
      contactName,
      version: 1,
      notes: input.notes?.trim(),
    };
    updatedInventory = [newItem, ...state.inventory];
    summaryText = `Registered ${name} with ${input.quantity} ${input.itemType.toLowerCase()}s.`;
  }

  return {
    ok: true,
    message: summaryText,
    state: {
      ...state,
      inventory: updatedInventory,
      activities: prependActivity(
        state.activities,
        {
          type: 'donation',
          title: `${input.quantity} ${input.itemType.toLowerCase()}s logged`,
          description: `${name} (${district} District) updated available inventory.`,
          actor: contactName,
        },
        timestamp,
      ),
    },
  };
}

export function adjustInventoryQuantity(
  state: OperationsState,
  itemId: string,
  delta: number,
  expectedVersion?: number,
  timestamp: string = nowIso(),
): OperationResult {
  const target = state.inventory.find((i) => i.id === itemId);
  if (!target) {
    return fail(state, 'NOT_FOUND', 'Inventory record not found.');
  }

  if (expectedVersion !== undefined && target.version !== expectedVersion) {
    return fail(
      state,
      'VERSION_CONFLICT',
      `Stock record for ${target.collectionPointName} changed concurrently. Please retry.`,
    );
  }

  if (!Number.isFinite(delta) || !Number.isInteger(delta)) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Adjustment delta must be a whole number.',
    );
  }

  const nextAvailable = target.availableQuantity + delta;
  if (nextAvailable < 0) {
    return fail(
      state,
      'INSUFFICIENT_INVENTORY',
      'Available quantity cannot drop below zero.',
    );
  }

  return {
    ok: true,
    message: `Updated ${target.collectionPointName} ${target.itemType.toLowerCase()} stock to ${nextAvailable}.`,
    state: {
      ...state,
      inventory: state.inventory.map((i) =>
        i.id === itemId
          ? {
              ...i,
              availableQuantity: nextAvailable,
              lastUpdated: timestamp,
              version: i.version + 1,
            }
          : i,
      ),
      activities: prependActivity(
        state.activities,
        {
          type: 'status_update',
          title: `Stock adjusted at ${target.collectionPointName}`,
          description: `${target.itemType} count changed by ${delta > 0 ? `+${delta}` : delta} units (${nextAvailable} available).`,
          actor: target.contactName,
        },
        timestamp,
      ),
    },
  };
}

export function addShelterRequestToState(
  state: OperationsState,
  input: AddShelterRequestInput,
  timestamp: string = nowIso(),
): OperationResult {
  const shelterName = input.shelterName.trim();
  const location = input.location.trim();
  if (!shelterName || !location) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Shelter name and location are required.',
    );
  }

  const reqBlankets = Number.isFinite(input.requiredBlankets)
    ? Math.floor(input.requiredBlankets)
    : 0;
  const reqJackets = Number.isFinite(input.requiredJackets)
    ? Math.floor(input.requiredJackets)
    : 0;

  if (reqBlankets < 0 || reqJackets < 0) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Required quantities cannot be negative.',
    );
  }

  if (reqBlankets === 0 && reqJackets === 0) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Request at least one blanket or jacket.',
    );
  }

  const neededByValue = input.neededBy.trim();
  const parsedNeededBy = Date.parse(neededByValue);
  const neededByIso = !Number.isNaN(parsedNeededBy)
    ? new Date(parsedNeededBy).toISOString()
    : new Date(Date.parse(timestamp) + 6 * 60 * 60 * 1000).toISOString();

  const newShelter: ShelterRequest = {
    id: createId('shl'),
    shelterName,
    location,
    district: input.district.trim() || 'Central',
    requiredBlankets: reqBlankets,
    requiredJackets: reqJackets,
    fulfilledBlankets: 0,
    fulfilledJackets: 0,
    priority: input.priority,
    status: 'Open',
    requestedAt: timestamp,
    neededBy: neededByIso,
    capacityGuests: Math.max(1, Math.floor(input.capacityGuests || 50)),
    contactPerson: input.contactPerson.trim() || 'Shelter Coordinator',
    version: 1,
    notes: input.notes?.trim(),
  };

  return {
    ok: true,
    message: `Created ${input.priority.toLowerCase()}-priority request for ${shelterName}.`,
    state: {
      ...state,
      shelters: [newShelter, ...state.shelters],
      activities: prependActivity(
        state.activities,
        {
          type:
            input.priority === 'Critical' ? 'shelter_urgent' : 'status_update',
          title: `New request from ${shelterName}`,
          description: `Requested ${newShelter.requiredBlankets} blankets and ${newShelter.requiredJackets} jackets (${newShelter.priority}).`,
          actor: newShelter.contactPerson,
          isUrgent: newShelter.priority === 'Critical',
        },
        timestamp,
      ),
    },
  };
}

export function updateShelterStatusInState(
  state: OperationsState,
  shelterId: string,
  status: ShelterRequestStatus,
  timestamp: string = nowIso(),
): OperationResult {
  const shelter = state.shelters.find((s) => s.id === shelterId);
  if (!shelter) {
    return fail(state, 'NOT_FOUND', 'Shelter request not found.');
  }

  if (shelter.status === status) {
    return {
      ok: true,
      message: `${shelter.shelterName} is already ${status}.`,
      state,
    };
  }

  const requirementMet = isShelterRequirementMet(shelter);

  // Never allow silently marking a shelter Fulfilled before actual deliveries meet demand.
  if (status === 'Fulfilled' && !requirementMet) {
    const remBlankets = Math.max(
      0,
      shelter.requiredBlankets - shelter.fulfilledBlankets,
    );
    const remJackets = Math.max(
      0,
      shelter.requiredJackets - shelter.fulfilledJackets,
    );
    return fail(
      state,
      'INVALID_TRANSITION',
      `Cannot mark ${shelter.shelterName} as Fulfilled — ${remBlankets} blankets and ${remJackets} jackets remain undelivered.`,
    );
  }

  if (status !== 'Fulfilled' && requirementMet) {
    return fail(
      state,
      'INVALID_TRANSITION',
      `${shelter.shelterName} has already met all required quantities and cannot be reopened to ${status}.`,
    );
  }

  const updatedShelters = state.shelters.map((s) =>
    s.id === shelterId ? { ...s, status, version: s.version + 1 } : s,
  );

  return {
    ok: true,
    message: `${shelter.shelterName} marked as ${status}.`,
    state: {
      ...state,
      shelters: updatedShelters,
      activities: prependActivity(
        state.activities,
        {
          type: status === 'Fulfilled' ? 'delivery_completed' : 'status_update',
          title: `${shelter.shelterName} updated to ${status}`,
          description: `Supply request status updated from ${shelter.status} to ${status}.`,
          actor: 'Dispatch Coordinator',
        },
        timestamp,
      ),
    },
  };
}

export function createPickupInState(
  state: OperationsState,
  input: CreatePickupInput,
  timestamp: string = nowIso(),
): OperationResult {
  const item = state.inventory.find((i) => i.id === input.inventoryItemId);
  const shelter = state.shelters.find((s) => s.id === input.shelterId);

  if (!item) {
    return fail(state, 'NOT_FOUND', 'Selected inventory item does not exist.');
  }

  if (!shelter) {
    return fail(state, 'NOT_FOUND', 'Selected shelter request does not exist.');
  }

  if (input.itemType !== undefined && input.itemType !== item.itemType) {
    return fail(
      state,
      'VALIDATION_ERROR',
      `Item type mismatch: ${item.collectionPointName} record holds ${item.itemType}s, not ${input.itemType}s.`,
    );
  }

  if (
    !Number.isFinite(input.bundleQuantity) ||
    !Number.isInteger(input.bundleQuantity) ||
    input.bundleQuantity <= 0 ||
    !Number.isFinite(input.unitCount) ||
    !Number.isInteger(input.unitCount) ||
    input.unitCount <= 0
  ) {
    return fail(
      state,
      'VALIDATION_ERROR',
      'Bundle quantity and unit count must be positive whole numbers.',
    );
  }

  if (input.unitCount > item.availableQuantity) {
    return fail(
      state,
      'INSUFFICIENT_INVENTORY',
      `Only ${item.availableQuantity} ${item.itemType.toLowerCase()}s are available at ${item.collectionPointName}.`,
    );
  }

  if (shelter.status === 'Fulfilled') {
    return fail(
      state,
      'INSUFFICIENT_DEMAND',
      `${shelter.shelterName} is already fulfilled.`,
    );
  }

  const outstandingDemand = getOutstandingShelterDemand(
    shelter,
    state.pickups,
    item.itemType,
  );
  if (input.unitCount > outstandingDemand) {
    return fail(
      state,
      'INSUFFICIENT_DEMAND',
      `${shelter.shelterName} only has ${outstandingDemand} unallocated ${item.itemType.toLowerCase()}${outstandingDemand === 1 ? '' : 's'} of remaining demand.`,
    );
  }

  const code = createPickupCode(state.pickups);
  const newPickup: Pickup = {
    id: createId('pkp'),
    code,
    inventoryItemId: item.id,
    pickupLocation: item.collectionPointName,
    pickupAddress: item.location,
    shelterId: shelter.id,
    destinationShelter: shelter.shelterName,
    destinationAddress: shelter.location,
    assignedVolunteerId: null,
    assignedVolunteerName: null,
    itemType: item.itemType,
    bundleQuantity: input.bundleQuantity,
    unitCount: input.unitCount,
    priority: input.priority,
    status: 'Pending',
    scheduledWindow: input.scheduledWindow.trim() || 'Today, Next Available',
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
    notes: input.notes?.trim(),
  };

  const updatedInventory = state.inventory.map((i) =>
    i.id === item.id
      ? {
          ...i,
          availableQuantity: i.availableQuantity - input.unitCount,
          reservedQuantity: i.reservedQuantity + input.unitCount,
          lastUpdated: timestamp,
          version: i.version + 1,
        }
      : i,
  );

  return {
    ok: true,
    message: `Pickup ${code} created and ${input.unitCount} ${item.itemType.toLowerCase()}s reserved.`,
    state: {
      ...state,
      inventory: updatedInventory,
      pickups: [newPickup, ...state.pickups],
      activities: prependActivity(
        state.activities,
        {
          type: 'pickup_created',
          title: `Dispatch ${code} queued for pickup`,
          description: `${input.bundleQuantity} ${item.itemType.toLowerCase()} bundles (${input.unitCount} units) → ${shelter.shelterName}.`,
          actor: 'Dispatch Coordinator',
          isUrgent: input.priority === 'Critical',
        },
        timestamp,
      ),
    },
  };
}

export function claimPickupInState(
  state: OperationsState,
  pickupId: string,
  volunteerId: string,
  options?: { maxActiveAssignments?: number; timestamp?: string },
): OperationResult {
  const maxActive =
    options?.maxActiveAssignments ?? MAX_ACTIVE_ASSIGNMENTS_PER_VOLUNTEER;
  const timestamp = options?.timestamp ?? nowIso();

  const pickup = state.pickups.find((p) => p.id === pickupId);
  const volunteer = state.volunteers.find((v) => v.id === volunteerId);

  if (!pickup) {
    return fail(state, 'NOT_FOUND', 'Selected pickup could not be found.');
  }

  if (!volunteer) {
    return fail(state, 'NOT_FOUND', 'Selected volunteer could not be found.');
  }

  if (!canTransitionPickupStatus(pickup.status, 'Claimed')) {
    return fail(
      state,
      'INVALID_TRANSITION',
      `Pickup ${pickup.code} cannot be claimed from status ${pickup.status}.`,
    );
  }

  if (volunteer.availability === 'Off Duty') {
    return fail(
      state,
      'VOLUNTEER_UNAVAILABLE',
      `${volunteer.name} is currently Off Duty and cannot claim pickups.`,
    );
  }

  if (volunteer.activeAssignments >= maxActive) {
    return fail(
      state,
      'ASSIGNMENT_LIMIT_EXCEEDED',
      `${volunteer.name} already has ${volunteer.activeAssignments} active assignments (limit: ${maxActive}).`,
    );
  }

  const updatedPickups = state.pickups.map((p) =>
    p.id === pickupId
      ? {
          ...p,
          assignedVolunteerId: volunteer.id,
          assignedVolunteerName: volunteer.name,
          status: 'Claimed' as PickupStatus,
          updatedAt: timestamp,
          version: p.version + 1,
        }
      : p,
  );

  const updatedVolunteers = state.volunteers.map((v) =>
    v.id === volunteerId
      ? {
          ...v,
          activeAssignments: v.activeAssignments + 1,
          lastActive: timestamp,
          version: v.version + 1,
        }
      : v,
  );

  return {
    ok: true,
    message: `${volunteer.name} claimed pickup ${pickup.code}.`,
    state: {
      ...state,
      pickups: updatedPickups,
      volunteers: updatedVolunteers,
      activities: prependActivity(
        state.activities,
        {
          type: 'pickup_claimed',
          title: `${pickup.code} claimed by ${volunteer.name}`,
          description: `${pickup.pickupLocation} → ${pickup.destinationShelter} (${pickup.bundleQuantity} bundles).`,
          actor: volunteer.name,
        },
        timestamp,
      ),
    },
  };
}

export function updatePickupStatusInState(
  state: OperationsState,
  pickupId: string,
  nextStatus: PickupStatus,
  timestamp: string = nowIso(),
): OperationResult {
  const pickup = state.pickups.find((p) => p.id === pickupId);
  if (!pickup) {
    return fail(state, 'NOT_FOUND', 'Pickup record not found.');
  }

  const prevStatus = pickup.status;

  if (nextStatus === 'Claimed') {
    return fail(
      state,
      'INVALID_TRANSITION',
      'Use claimPickup to assign a volunteer when moving a pickup to Claimed.',
    );
  }

  if (!canTransitionPickupStatus(prevStatus, nextStatus)) {
    return fail(
      state,
      'INVALID_TRANSITION',
      `Invalid pickup transition: ${prevStatus} → ${nextStatus}.`,
    );
  }

  let updatedInventory = state.inventory;
  let updatedShelters = state.shelters;
  let updatedVolunteers = state.volunteers;
  let updatedPickups = state.pickups;

  if (nextStatus === 'Pending') {
    // Release claim back to pending queue (Claimed -> Pending)
    if (pickup.assignedVolunteerId) {
      updatedVolunteers = state.volunteers.map((v) => {
        if (v.id !== pickup.assignedVolunteerId) return v;
        const remainingActive = Math.max(0, v.activeAssignments - 1);
        return {
          ...v,
          activeAssignments: remainingActive,
          availability:
            remainingActive === 0 && v.availability === 'On Delivery'
              ? 'Available'
              : v.availability,
          lastActive: timestamp,
          version: v.version + 1,
        };
      });
    }

    updatedPickups = state.pickups.map((p) =>
      p.id === pickupId
        ? {
            ...p,
            status: 'Pending',
            assignedVolunteerId: null,
            assignedVolunteerName: null,
            updatedAt: timestamp,
            version: p.version + 1,
          }
        : p,
    );
  } else {
    updatedPickups = state.pickups.map((p) =>
      p.id === pickupId
        ? {
            ...p,
            status: nextStatus,
            updatedAt: timestamp,
            version: p.version + 1,
          }
        : p,
    );
  }

  if (nextStatus === 'In Transit') {
    // Claimed -> In Transit
    if (pickup.assignedVolunteerId) {
      updatedVolunteers = state.volunteers.map((v) =>
        v.id === pickup.assignedVolunteerId
          ? {
              ...v,
              availability: 'On Delivery',
              lastActive: timestamp,
              version: v.version + 1,
            }
          : v,
      );
    }
    updatedShelters = state.shelters.map((s) =>
      s.id === pickup.shelterId && s.status !== 'Fulfilled'
        ? { ...s, status: 'In Transit', version: s.version + 1 }
        : s,
    );
  }

  if (nextStatus === 'Delivered') {
    // In Transit -> Delivered
    const invItem = state.inventory.find(
      (i) => i.id === pickup.inventoryItemId,
    );
    if (!invItem || invItem.reservedQuantity < pickup.unitCount) {
      return fail(
        state,
        'INSUFFICIENT_INVENTORY',
        `Cannot complete ${pickup.code}: reserved inventory is insufficient.`,
      );
    }

    updatedInventory = state.inventory.map((item) =>
      item.id === pickup.inventoryItemId
        ? {
            ...item,
            reservedQuantity: item.reservedQuantity - pickup.unitCount,
            lastUpdated: timestamp,
            version: item.version + 1,
          }
        : item,
    );

    updatedShelters = state.shelters.map((s) => {
      if (s.id !== pickup.shelterId) return s;
      const fulfilledBlankets =
        pickup.itemType === 'Blanket'
          ? s.fulfilledBlankets + pickup.unitCount
          : s.fulfilledBlankets;
      const fulfilledJackets =
        pickup.itemType === 'Jacket'
          ? s.fulfilledJackets + pickup.unitCount
          : s.fulfilledJackets;
      const done =
        fulfilledBlankets >= s.requiredBlankets &&
        fulfilledJackets >= s.requiredJackets;
      return {
        ...s,
        fulfilledBlankets,
        fulfilledJackets,
        status: done ? 'Fulfilled' : 'Partially Fulfilled',
        version: s.version + 1,
      };
    });

    if (pickup.assignedVolunteerId) {
      updatedVolunteers = state.volunteers.map((v) => {
        if (v.id !== pickup.assignedVolunteerId) return v;
        const remainingActive = Math.max(0, v.activeAssignments - 1);
        return {
          ...v,
          activeAssignments: remainingActive,
          completedDeliveries: v.completedDeliveries + 1,
          availability:
            remainingActive === 0 && v.availability === 'On Delivery'
              ? 'Available'
              : v.availability,
          lastActive: timestamp,
          version: v.version + 1,
        };
      });
    }
  }

  if (nextStatus === 'Cancelled') {
    // Pending -> Cancelled or Claimed -> Cancelled
    const invItem = state.inventory.find(
      (i) => i.id === pickup.inventoryItemId,
    );
    if (!invItem || invItem.reservedQuantity < pickup.unitCount) {
      return fail(
        state,
        'INSUFFICIENT_INVENTORY',
        `Cannot cancel ${pickup.code}: reserved inventory is inconsistent.`,
      );
    }

    updatedInventory = state.inventory.map((item) =>
      item.id === pickup.inventoryItemId
        ? {
            ...item,
            availableQuantity: item.availableQuantity + pickup.unitCount,
            reservedQuantity: item.reservedQuantity - pickup.unitCount,
            lastUpdated: timestamp,
            version: item.version + 1,
          }
        : item,
    );

    if (pickup.assignedVolunteerId) {
      updatedVolunteers = state.volunteers.map((v) => {
        if (v.id !== pickup.assignedVolunteerId) return v;
        const remainingActive = Math.max(0, v.activeAssignments - 1);
        return {
          ...v,
          activeAssignments: remainingActive,
          availability:
            remainingActive === 0 && v.availability === 'On Delivery'
              ? 'Available'
              : v.availability,
          lastActive: timestamp,
          version: v.version + 1,
        };
      });
    }
  }

  return {
    ok: true,
    message:
      nextStatus === 'Pending'
        ? `${pickup.code} released back to pending queue.`
        : `${pickup.code} moved to ${nextStatus}.`,
    state: {
      inventory: updatedInventory,
      shelters: updatedShelters,
      pickups: updatedPickups,
      volunteers: updatedVolunteers,
      activities: prependActivity(
        state.activities,
        {
          type:
            nextStatus === 'Delivered' ? 'delivery_completed' : 'status_update',
          title:
            nextStatus === 'Delivered'
              ? `${pickup.code} delivered to ${pickup.destinationShelter}`
              : `${pickup.code} status changed to ${nextStatus}`,
          description: `${pickup.bundleQuantity} ${pickup.itemType.toLowerCase()} bundles (${pickup.unitCount} units) • ${pickup.pickupLocation}.`,
          actor: pickup.assignedVolunteerName ?? 'Dispatch Coordinator',
        },
        timestamp,
      ),
    },
  };
}

export function updateVolunteerAvailabilityInState(
  state: OperationsState,
  volunteerId: string,
  availability: VolunteerAvailability,
  timestamp: string = nowIso(),
): OperationResult {
  const volunteer: Volunteer | undefined = state.volunteers.find(
    (v) => v.id === volunteerId,
  );
  if (!volunteer) {
    return fail(state, 'NOT_FOUND', 'Volunteer not found.');
  }

  if (volunteer.availability === availability) {
    return {
      ok: true,
      message: `${volunteer.name} is already ${availability}.`,
      state,
    };
  }

  if (availability === 'Off Duty' && volunteer.activeAssignments > 0) {
    return fail(
      state,
      'INVALID_TRANSITION',
      `${volunteer.name} has ${volunteer.activeAssignments} active assignment(s). Release or complete them before going Off Duty.`,
    );
  }

  return {
    ok: true,
    message: `${volunteer.name} is now marked ${availability}.`,
    state: {
      ...state,
      volunteers: state.volunteers.map((v) =>
        v.id === volunteerId
          ? {
              ...v,
              availability,
              lastActive: timestamp,
              version: v.version + 1,
            }
          : v,
      ),
      activities: prependActivity(
        state.activities,
        {
          type: 'status_update',
          title: `${volunteer.name} set to ${availability}`,
          description: `Availability updated for ${volunteer.neighborhood} volunteer (${volunteer.vehicleType}).`,
          actor: volunteer.name,
        },
        timestamp,
      ),
    },
  };
}
