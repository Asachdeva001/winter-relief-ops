import type {
  ActivityType,
  ItemType,
  PickupStatus,
  PriorityLevel,
  ShelterRequestStatus,
  VolunteerAvailability,
} from '../../types/domain';

export interface BackendInventoryItem {
  hubId: string;
  itemType: ItemType;
  inventoryId: string;
  collectionPointName: string;
  location: string;
  district: string;
  availableQuantity: number;
  reservedQuantity: number;
  contactName: string;
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BackendShelterRecord {
  shelterId: string;
  shelterName: string;
  location: string;
  district: string;
  requiredBlankets: number;
  requiredJackets: number;
  allocatedBlankets: number;
  allocatedJackets: number;
  fulfilledBlankets: number;
  fulfilledJackets: number;
  outstandingBlankets: number;
  outstandingJackets: number;
  priority: PriorityLevel;
  status: ShelterRequestStatus;
  capacityGuests: number;
  contactPerson: string;
  notes?: string;
  version: number;
  requestedAt: string;
  neededBy: string;
  updatedAt: string;
}

export interface BackendPickupRecord {
  pickupId: string;
  code: string;
  inventoryId: string;
  hubId: string;
  itemType: ItemType;
  pickupLocation: string;
  pickupAddress: string;
  shelterId: string;
  destinationShelter: string;
  destinationAddress: string;
  assignedVolunteerId?: string;
  assignedVolunteerName?: string;
  bundleQuantity: number;
  unitCount: number;
  priority: PriorityLevel;
  status: PickupStatus;
  scheduledWindow: string;
  scheduledWindowStart: string;
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BackendVolunteerRecord {
  volunteerId: string;
  name: string;
  email: string;
  phone: string;
  neighborhood: string;
  vehicleType: 'Sedan' | 'SUV' | 'Cargo Van' | 'Hatchback';
  availability: VolunteerAvailability;
  activeAssignments: number;
  maxActiveAssignments: number;
  completedDeliveries: number;
  version: number;
  createdAt: string;
  lastActive: string;
  updatedAt: string;
}

export interface BackendActivityRecord {
  eventId: string;
  type: ActivityType;
  entityType: 'INVENTORY' | 'SHELTER' | 'PICKUP' | 'VOLUNTEER';
  entityId: string;
  title: string;
  description: string;
  actorId: string;
  actorName: string;
  isUrgent?: boolean;
  timestamp: string;
}

export interface BackendHubSummary {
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

export interface BackendDashboardSummary {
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
  hubSummaries: BackendHubSummary[];
  recentActivity: BackendActivityRecord[];
}

export interface PaginatedDto<T> {
  items: T[];
  nextCursor: string | null;
}

export interface OnboardVolunteerPayload {
  name: string;
  phone: string;
  neighborhood: string;
  vehicleType: 'Sedan' | 'SUV' | 'Cargo Van' | 'Hatchback';
}
