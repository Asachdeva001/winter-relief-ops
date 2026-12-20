export type PageId =
  | 'overview'
  | 'inventory'
  | 'shelters'
  | 'pickups'
  | 'volunteers'
  | 'activities';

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

export type ActivityType =
  | 'donation'
  | 'pickup_claimed'
  | 'pickup_created'
  | 'pickup_released'
  | 'pickup_cancelled'
  | 'delivery_completed'
  | 'shelter_urgent'
  | 'status_update';

export type OperationErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'INSUFFICIENT_INVENTORY'
  | 'INSUFFICIENT_DEMAND'
  | 'VOLUNTEER_UNAVAILABLE'
  | 'ASSIGNMENT_LIMIT_EXCEEDED'
  | 'VERSION_CONFLICT';

export interface InventoryItem {
  id: string;
  hubId?: string;
  collectionPointName: string;
  location: string;
  district: string;
  itemType: ItemType;
  availableQuantity: number;
  reservedQuantity: number;
  lastUpdated: string; // ISO-8601 timestamp
  contactName: string;
  version: number;
  notes?: string;
}

export interface ShelterRequest {
  id: string;
  shelterName: string;
  location: string;
  district: string;
  requiredBlankets: number;
  requiredJackets: number;
  allocatedBlankets?: number;
  allocatedJackets?: number;
  fulfilledBlankets: number;
  fulfilledJackets: number;
  outstandingBlankets?: number;
  outstandingJackets?: number;
  priority: PriorityLevel;
  status: ShelterRequestStatus;
  requestedAt: string; // ISO-8601 timestamp
  neededBy: string; // ISO-8601 timestamp
  capacityGuests: number;
  contactPerson: string;
  version: number;
  notes?: string;
}

export interface Pickup {
  id: string;
  code: string;
  inventoryItemId: string;
  pickupLocation: string;
  pickupAddress: string;
  shelterId: string;
  destinationShelter: string;
  destinationAddress: string;
  assignedVolunteerId: string | null;
  assignedVolunteerName: string | null;
  itemType: ItemType;
  bundleQuantity: number;
  unitCount: number;
  priority: PriorityLevel;
  status: PickupStatus;
  scheduledWindow: string;
  createdAt: string; // ISO-8601 timestamp
  updatedAt: string; // ISO-8601 timestamp
  version: number;
  notes?: string;
}

export interface Volunteer {
  id: string;
  name: string;
  email: string;
  phone: string;
  neighborhood: string;
  vehicleType: 'Sedan' | 'SUV' | 'Cargo Van' | 'Hatchback';
  availability: VolunteerAvailability;
  activeAssignments: number;
  completedDeliveries: number;
  lastActive: string; // ISO-8601 timestamp
  version: number;
}

export interface ActivityEvent {
  id: string;
  type: ActivityType;
  title: string;
  description: string;
  actor: string;
  timestamp: string; // ISO-8601 timestamp
  isUrgent?: boolean;
}

export interface OperationsState {
  inventory: InventoryItem[];
  shelters: ShelterRequest[];
  pickups: Pickup[];
  volunteers: Volunteer[];
  activities: ActivityEvent[];
}

export interface DashboardMetrics {
  totalAvailableUnits: number;
  totalReservedUnits: number;
  availableBlankets: number;
  availableJackets: number;
  reservedBlankets: number;
  reservedJackets: number;
  activeShelterRequests: number;
  criticalShelterRequests: number;
  pendingPickups: number;
  inTransitPickups: number;
  completedDeliveries: number;
  availableVolunteers: number;
  totalVolunteerDeliveries: number;
}

export interface HubInventorySummary {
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

export interface AddDonationInput {
  collectionPointName: string;
  location: string;
  district: string;
  itemType: ItemType;
  quantity: number;
  contactName: string;
  notes?: string;
}

export interface AddShelterRequestInput {
  shelterName: string;
  location: string;
  district: string;
  requiredBlankets: number;
  requiredJackets: number;
  priority: PriorityLevel;
  neededBy: string;
  capacityGuests: number;
  contactPerson: string;
  notes?: string;
}

export interface CreatePickupInput {
  inventoryItemId: string;
  shelterId: string;
  itemType?: ItemType;
  bundleQuantity: number;
  unitCount: number;
  scheduledWindow: string;
  priority: PriorityLevel;
  notes?: string;
}

export interface OperationResult {
  ok: boolean;
  message: string;
  errorCode?: OperationErrorCode;
  state: OperationsState;
}
