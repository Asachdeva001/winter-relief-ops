export type ItemType = 'Blanket' | 'Jacket';

export type PriorityLevel = 'Critical' | 'High' | 'Medium' | 'Low';

export type ShelterRequestStatus =
  | 'Open'
  | 'Partially Fulfilled'
  | 'In Transit'
  | 'Fulfilled';

export type PickupStatus =
  | 'Pending'
  | 'Claimed'
  | 'In Transit'
  | 'Delivered'
  | 'Cancelled';

export type VolunteerAvailability = 'Available' | 'On Delivery' | 'Off Duty';

export type VehicleType = 'Sedan' | 'SUV' | 'Cargo Van' | 'Hatchback';

export type ActivityType =
  | 'donation'
  | 'pickup_claimed'
  | 'pickup_created'
  | 'pickup_released'
  | 'pickup_cancelled'
  | 'delivery_completed'
  | 'shelter_urgent'
  | 'status_update';

export interface InventoryRecord {
  /** Primary key (HASH): hub identifier */
  hubId: string;
  /** Primary key (RANGE): item type prevents duplicate hub+item rows */
  itemType: ItemType;
  /** GSI-ByInventoryId (HASH): stable API identifier */
  inventoryId: string;
  /** GSI-ByDistrict (RANGE): `${hubId}#${itemType}` */
  hubItemKey: string;
  collectionPointName: string;
  location: string;
  district: string;
  availableQuantity: number;
  reservedQuantity: number;
  contactName: string;
  notes?: string;
  /** Optimistic concurrency token incremented on every write */
  version: number;
  createdAt: string; // ISO-8601 UTC
  updatedAt: string; // ISO-8601 UTC
}

export interface ShelterRecord {
  /** Primary key (HASH) */
  shelterId: string;
  shelterName: string;
  location: string;
  district: string;
  requiredBlankets: number;
  requiredJackets: number;
  /** Units reserved by active Pending / Claimed / In Transit pickups */
  allocatedBlankets: number;
  allocatedJackets: number;
  /** Units confirmed delivered by Delivered pickups */
  fulfilledBlankets: number;
  fulfilledJackets: number;
  /** Unallocated demand: required - allocated - fulfilled */
  outstandingBlankets: number;
  outstandingJackets: number;
  priority: PriorityLevel;
  status: ShelterRequestStatus;
  /** GSI-ByStatusPriority / GSI-ByDistrict (RANGE): `${priorityRank}#${neededBy}#${shelterId}` */
  prioritySortKey: string;
  capacityGuests: number;
  contactPerson: string;
  notes?: string;
  version: number;
  requestedAt: string; // ISO-8601 UTC
  neededBy: string; // ISO-8601 UTC
  updatedAt: string; // ISO-8601 UTC
}

export interface PickupMetaRecord {
  /** Primary key (HASH) */
  pickupId: string;
  /** Primary key (RANGE): literal 'META' */
  recordKey: 'META';
  code: string;
  inventoryId: string;
  hubId: string;
  itemType: ItemType;
  pickupLocation: string;
  pickupAddress: string;
  shelterId: string;
  destinationShelter: string;
  destinationAddress: string;
  /** Sparse GSI-ByVolunteer (HASH) — omitted when unassigned */
  assignedVolunteerId?: string;
  assignedVolunteerName?: string;
  /** Sparse GSI-ByVolunteer (RANGE): `${status}#${scheduledWindowStart}` */
  volunteerSortKey?: string;
  bundleQuantity: number;
  unitCount: number;
  priority: PriorityLevel;
  status: PickupStatus;
  /** GSI-ByStatusPriority (RANGE): `${priorityRank}#${scheduledWindowStart}#${pickupId}` */
  prioritySortKey: string;
  scheduledWindow: string;
  scheduledWindowStart: string; // ISO-8601 UTC
  notes?: string;
  version: number;
  createdAt: string; // ISO-8601 UTC
  updatedAt: string; // ISO-8601 UTC
}

export type ActivityEntityType =
  | 'INVENTORY'
  | 'SHELTER'
  | 'PICKUP'
  | 'VOLUNTEER';

/**
 * Stored in the dedicated BlanketRunActivities table so donations, shelter
 * requests, volunteer availability changes, and pickup events share one
 * decoupled audit trail.
 */
export interface ActivityRecord {
  /** Primary key (HASH): `ACTIVITY#${YYYY-MM-DD}` */
  activityPartition: string;
  /** Primary key (RANGE): `${timestamp}#${eventId}` */
  activitySortKey: string;
  eventId: string;
  type: ActivityType;
  entityType: ActivityEntityType;
  entityId: string;
  /** GSI-ByEntity (HASH): `${entityType}#${entityId}` */
  entityKey: string;
  title: string;
  description: string;
  actorId: string;
  actorName: string;
  isUrgent?: boolean;
  timestamp: string; // ISO-8601 UTC
  /** Epoch seconds for optional DynamoDB TTL cleanup */
  ttl?: number;
}

export type PublicActivity = Omit<
  ActivityRecord,
  'activityPartition' | 'activitySortKey' | 'entityKey' | 'actorId' | 'ttl'
>;

export interface VolunteerRecord {
  /** Primary key (HASH) */
  volunteerId: string;
  /** Sparse GSI-ByCognitoSub (HASH) populated once Cognito is wired */
  cognitoSub?: string;
  name: string;
  email: string;
  phone: string;
  neighborhood: string;
  vehicleType: VehicleType;
  /**
   * Availability is intentionally decoupled from claimed workload:
   * - Available: accepting assignments (including volunteers holding Claimed pickups not yet started)
   * - On Delivery: currently delivering an In Transit pickup (cannot claim new pickups)
   * - Off Duty: not accepting assignments
   * New claims require availability === 'Available' AND activeAssignments < maxActiveAssignments.
   */
  availability: VolunteerAvailability;
  /** GSI-ByAvailability (RANGE): `${paddedActiveAssignments}#${volunteerId}` */
  workloadSortKey: string;
  activeAssignments: number;
  maxActiveAssignments: number;
  completedDeliveries: number;
  version: number;
  createdAt: string; // ISO-8601 UTC
  lastActive: string; // ISO-8601 UTC
  updatedAt: string; // ISO-8601 UTC
}

export interface ApiErrorResponse {
  error: {
    code:
      | 'VALIDATION_ERROR'
      | 'UNAUTHENTICATED'
      | 'FORBIDDEN'
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'INVALID_TRANSITION'
      | 'INSUFFICIENT_INVENTORY'
      | 'INSUFFICIENT_DEMAND'
      | 'VOLUNTEER_UNAVAILABLE'
      | 'ASSIGNMENT_LIMIT_EXCEEDED'
      | 'VERSION_CONFLICT'
      | 'INTERNAL_ERROR';
    message: string;
  };
  requestId?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export interface HubInventorySummary {
  hubId: string;
  collectionPointName: string;
  location: string;
  district: string;
  blanketsAvailable: number;
  blanketsReserved: number;
  jacketsAvailable: number;
  jacketsReserved: number;
  totalAvailable: number;
  totalReserved: number;
}

export interface DashboardSummaryResponse {
  availableBlankets: number;
  availableJackets: number;
  reservedBlankets: number;
  reservedJackets: number;
  activeShelterRequests: number;
  criticalShelterRequests: number;
  pendingPickups: number;
  claimedPickups: number;
  inTransitPickups: number;
  completedDeliveries: number;
  availableVolunteers: number;
  hubSummaries: HubInventorySummary[];
  recentActivity: PublicActivity[];
}

export const MAX_VOLUNTEER_ACTIVE_ASSIGNMENTS = 2;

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

export const PRIORITY_RANK: Record<PriorityLevel, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};
