import type {
  ActivityEvent,
  DashboardMetrics,
  HubInventorySummary,
  InventoryItem,
  Pickup,
  ShelterRequest,
  Volunteer,
} from '../../types/domain';
import type {
  BackendActivityRecord,
  BackendDashboardSummary,
  BackendInventoryItem,
  BackendPickupRecord,
  BackendShelterRecord,
  BackendVolunteerRecord,
} from './types';

export function mapInventoryItem(dto: BackendInventoryItem): InventoryItem {
  return {
    id: dto.inventoryId,
    hubId: dto.hubId,
    collectionPointName: dto.collectionPointName,
    location: dto.location,
    district: dto.district,
    itemType: dto.itemType,
    availableQuantity: dto.availableQuantity,
    reservedQuantity: dto.reservedQuantity,
    lastUpdated: dto.updatedAt,
    contactName: dto.contactName,
    version: dto.version,
    notes: dto.notes,
  };
}

export function mapShelterRequest(dto: BackendShelterRecord): ShelterRequest {
  return {
    id: dto.shelterId,
    shelterName: dto.shelterName,
    location: dto.location,
    district: dto.district,
    requiredBlankets: dto.requiredBlankets,
    requiredJackets: dto.requiredJackets,
    allocatedBlankets: dto.allocatedBlankets,
    allocatedJackets: dto.allocatedJackets,
    fulfilledBlankets: dto.fulfilledBlankets,
    fulfilledJackets: dto.fulfilledJackets,
    outstandingBlankets: dto.outstandingBlankets,
    outstandingJackets: dto.outstandingJackets,
    priority: dto.priority,
    status: dto.status,
    requestedAt: dto.requestedAt,
    neededBy: dto.neededBy,
    capacityGuests: dto.capacityGuests,
    contactPerson: dto.contactPerson,
    version: dto.version,
    notes: dto.notes,
  };
}

export function mapPickup(dto: BackendPickupRecord): Pickup {
  return {
    id: dto.pickupId,
    code: dto.code,
    inventoryItemId: dto.inventoryId,
    pickupLocation: dto.pickupLocation,
    pickupAddress: dto.pickupAddress,
    shelterId: dto.shelterId,
    destinationShelter: dto.destinationShelter,
    destinationAddress: dto.destinationAddress,
    assignedVolunteerId: dto.assignedVolunteerId ?? null,
    assignedVolunteerName: dto.assignedVolunteerName ?? null,
    itemType: dto.itemType,
    bundleQuantity: dto.bundleQuantity,
    unitCount: dto.unitCount,
    priority: dto.priority,
    status: dto.status,
    scheduledWindow: dto.scheduledWindow,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
    version: dto.version,
    notes: dto.notes,
  };
}

export function mapVolunteer(dto: BackendVolunteerRecord): Volunteer {
  return {
    id: dto.volunteerId,
    name: dto.name,
    email: dto.email,
    phone: dto.phone,
    neighborhood: dto.neighborhood,
    vehicleType: dto.vehicleType,
    availability: dto.availability,
    activeAssignments: dto.activeAssignments,
    completedDeliveries: dto.completedDeliveries,
    lastActive: dto.lastActive,
    version: dto.version,
  };
}

export function mapActivity(dto: BackendActivityRecord): ActivityEvent {
  return {
    id: dto.eventId,
    type: dto.type,
    title: dto.title,
    description: dto.description,
    actor: dto.actorName,
    timestamp: dto.timestamp,
    isUrgent: dto.isUrgent,
  };
}

export function mapDashboardSummary(dto: BackendDashboardSummary): {
  metrics: DashboardMetrics;
  hubSummaries: HubInventorySummary[];
  recentActivity: ActivityEvent[];
} {
  return {
    metrics: {
      totalAvailableUnits: dto.availableBlankets + dto.availableJackets,
      totalReservedUnits: dto.reservedBlankets + dto.reservedJackets,
      availableBlankets: dto.availableBlankets,
      availableJackets: dto.availableJackets,
      reservedBlankets: dto.reservedBlankets,
      reservedJackets: dto.reservedJackets,
      activeShelterRequests: dto.activeShelterRequests,
      criticalShelterRequests: dto.criticalShelterRequests,
      pendingPickups: dto.pendingPickups,
      inTransitPickups: dto.inTransitPickups + dto.claimedPickups,
      completedDeliveries: dto.completedDeliveries,
      availableVolunteers: dto.availableVolunteers,
      totalVolunteerDeliveries: dto.completedDeliveries,
    },
    hubSummaries: dto.hubSummaries.map((h) => ({
      collectionPointName: h.collectionPointName,
      location: h.location,
      district: h.district,
      blanketsAvailable: h.blanketsAvailable,
      blanketsReserved: h.blanketsReserved,
      jacketsAvailable: h.jacketsAvailable,
      jacketsReserved: h.jacketsReserved,
      totalAvailable: h.totalAvailable,
      totalReserved: h.totalReserved,
    })),
    recentActivity: dto.recentActivity.map(mapActivity),
  };
}
