import type {
  ActivityEvent,
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  DashboardMetrics,
  HubInventorySummary,
  InventoryItem,
  ItemType,
  Pickup,
  PickupStatus,
  PriorityLevel,
  ShelterRequest,
  ShelterRequestStatus,
  Volunteer,
  VolunteerAvailability,
} from '../../types/domain';
import type { HttpClient } from './httpClient';
import {
  mapActivity,
  mapDashboardSummary,
  mapInventoryItem,
  mapPickup,
  mapShelterRequest,
  mapVolunteer,
} from './mappers';
import type {
  BackendActivityRecord,
  BackendDashboardSummary,
  BackendInventoryItem,
  BackendPickupRecord,
  BackendShelterRecord,
  BackendVolunteerRecord,
  OnboardVolunteerPayload,
  PaginatedDto,
} from './types';

function createIdempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

export function createBlanketRunApi(client: HttpClient) {
  return {
    async getDashboardSummary(
      activityDate?: string,
      signal?: AbortSignal,
    ): Promise<{
      metrics: DashboardMetrics;
      hubSummaries: HubInventorySummary[];
      recentActivity: ActivityEvent[];
    }> {
      const dto = await client.request<BackendDashboardSummary>(
        '/dashboard/summary',
        { query: { activityDate }, signal },
      );
      return mapDashboardSummary(dto);
    },

    async getInventory(
      filters?: { district?: string; itemType?: ItemType },
      signal?: AbortSignal,
    ): Promise<InventoryItem[]> {
      const dto = await client.request<{ items: BackendInventoryItem[] }>(
        '/inventory',
        { query: filters, signal },
      );
      return dto.items.map(mapInventoryItem);
    },

    async logDonation(
      input: AddDonationInput,
      idempotencyKey = createIdempotencyKey('don'),
    ): Promise<InventoryItem> {
      const dto = await client.request<{ item: BackendInventoryItem }>(
        '/inventory/donations',
        {
          method: 'POST',
          body: {
            collectionPointName: input.collectionPointName,
            location: input.location,
            district: input.district,
            itemType: input.itemType,
            quantity: input.quantity,
            contactName: input.contactName,
            notes: input.notes || undefined,
          },
          idempotencyKey,
        },
      );
      return mapInventoryItem(dto.item);
    },

    async adjustStock(
      hubId: string,
      itemType: ItemType,
      delta: number,
      expectedVersion: number,
      idempotencyKey = createIdempotencyKey('adj'),
    ): Promise<InventoryItem> {
      const dto = await client.request<{ item: BackendInventoryItem }>(
        `/inventory/${encodeURIComponent(hubId)}/${encodeURIComponent(itemType)}`,
        {
          method: 'PATCH',
          body: { delta, expectedVersion },
          idempotencyKey,
        },
      );
      return mapInventoryItem(dto.item);
    },

    async getShelters(
      filters?: {
        priority?: PriorityLevel;
        status?: ShelterRequestStatus;
        district?: string;
      },
      signal?: AbortSignal,
    ): Promise<ShelterRequest[]> {
      const dto = await client.request<{ items: BackendShelterRecord[] }>(
        '/shelters',
        { query: filters, signal },
      );
      return dto.items.map(mapShelterRequest);
    },

    async createShelter(
      input: AddShelterRequestInput,
      idempotencyKey = createIdempotencyKey('shl'),
    ): Promise<ShelterRequest> {
      const parsedNeededBy = Date.parse(input.neededBy);
      const neededByIso = !Number.isNaN(parsedNeededBy)
        ? new Date(parsedNeededBy).toISOString()
        : new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

      const dto = await client.request<{ shelter: BackendShelterRecord }>(
        '/shelters',
        {
          method: 'POST',
          body: {
            shelterName: input.shelterName,
            location: input.location,
            district: input.district,
            requiredBlankets: input.requiredBlankets,
            requiredJackets: input.requiredJackets,
            priority: input.priority,
            neededBy: neededByIso,
            capacityGuests: input.capacityGuests,
            contactPerson: input.contactPerson,
            notes: input.notes || undefined,
          },
          idempotencyKey,
        },
      );
      return mapShelterRequest(dto.shelter);
    },

    async updateShelterStatus(
      shelterId: string,
      status: ShelterRequestStatus,
      expectedVersion: number,
    ): Promise<ShelterRequest> {
      const dto = await client.request<{ shelter: BackendShelterRecord }>(
        `/shelters/${encodeURIComponent(shelterId)}`,
        {
          method: 'PATCH',
          body: { status, expectedVersion },
        },
      );
      return mapShelterRequest(dto.shelter);
    },

    async getPickups(
      params?: { status?: PickupStatus; limit?: number; cursor?: string | null },
      signal?: AbortSignal,
    ): Promise<{ items: Pickup[]; nextCursor: string | null }> {
      const dto = await client.request<PaginatedDto<BackendPickupRecord>>(
        '/pickups',
        {
          query: {
            status: params?.status,
            limit: params?.limit,
            cursor: params?.cursor,
          },
          signal,
        },
      );
      return {
        items: dto.items.map(mapPickup),
        nextCursor: dto.nextCursor,
      };
    },

    async createPickup(
      input: CreatePickupInput,
      idempotencyKey = createIdempotencyKey('pkp'),
    ): Promise<Pickup> {
      const dto = await client.request<{ pickup: BackendPickupRecord }>(
        '/pickups',
        {
          method: 'POST',
          body: {
            inventoryId: input.inventoryItemId,
            shelterId: input.shelterId,
            itemType: input.itemType,
            bundleQuantity: input.bundleQuantity,
            unitCount: input.unitCount,
            priority: input.priority,
            scheduledWindow: input.scheduledWindow,
            notes: input.notes || undefined,
          },
          idempotencyKey,
        },
      );
      return mapPickup(dto.pickup);
    },

    async claimPickup(
      pickupId: string,
      volunteerId?: string,
    ): Promise<Pickup> {
      const dto = await client.request<{ pickup: BackendPickupRecord }>(
        `/pickups/${encodeURIComponent(pickupId)}/claim`,
        {
          method: 'POST',
          body: volunteerId ? { volunteerId } : undefined,
        },
      );
      return mapPickup(dto.pickup);
    },

    async releasePickup(pickupId: string): Promise<Pickup> {
      const dto = await client.request<{ pickup: BackendPickupRecord }>(
        `/pickups/${encodeURIComponent(pickupId)}/release`,
        { method: 'POST' },
      );
      return mapPickup(dto.pickup);
    },

    async updatePickupStatus(
      pickupId: string,
      status: Exclude<PickupStatus, 'Pending' | 'Claimed'>,
      idempotencyKey = createIdempotencyKey('pst'),
    ): Promise<Pickup> {
      const dto = await client.request<{ pickup: BackendPickupRecord }>(
        `/pickups/${encodeURIComponent(pickupId)}/status`,
        {
          method: 'POST',
          body: { status },
          idempotencyKey,
        },
      );
      return mapPickup(dto.pickup);
    },

    async getVolunteers(
      availability?: VolunteerAvailability,
      signal?: AbortSignal,
    ): Promise<Volunteer[]> {
      const dto = await client.request<{ items: BackendVolunteerRecord[] }>(
        '/volunteers',
        { query: { availability }, signal },
      );
      return dto.items.map(mapVolunteer);
    },

    async getVolunteerMe(
      signal?: AbortSignal,
    ): Promise<{ volunteer: Volunteer; activePickups: Pickup[] }> {
      const dto = await client.request<{
        volunteer: BackendVolunteerRecord;
        activePickups: BackendPickupRecord[];
      }>('/volunteers/me', { signal });
      return {
        volunteer: mapVolunteer(dto.volunteer),
        activePickups: dto.activePickups.map(mapPickup),
      };
    },

    async onboardVolunteer(
      payload: OnboardVolunteerPayload,
    ): Promise<{ volunteer: Volunteer; created: boolean }> {
      // Strictly send only the 4 allowed profile fields — never role/sub/id/email.
      const dto = await client.request<{
        volunteer: BackendVolunteerRecord;
        created: boolean;
      }>('/volunteers/onboard', {
        method: 'POST',
        body: {
          name: payload.name,
          phone: payload.phone,
          neighborhood: payload.neighborhood,
          vehicleType: payload.vehicleType,
        },
      });
      return {
        volunteer: mapVolunteer(dto.volunteer),
        created: dto.created,
      };
    },

    async updateVolunteerAvailability(
      volunteerId: string,
      availability: VolunteerAvailability,
      expectedVersion: number,
    ): Promise<Volunteer> {
      const dto = await client.request<{ volunteer: BackendVolunteerRecord }>(
        `/volunteers/${encodeURIComponent(volunteerId)}/availability`,
        {
          method: 'PATCH',
          body: { availability, expectedVersion },
        },
      );
      return mapVolunteer(dto.volunteer);
    },

    async getActivities(
      params?: {
        date?: string;
        limit?: number;
        cursor?: string | null;
      },
      signal?: AbortSignal,
    ): Promise<{ items: ActivityEvent[]; nextCursor: string | null }> {
      const dto = await client.request<PaginatedDto<BackendActivityRecord>>(
        '/activities',
        {
          query: {
            date: params?.date,
            limit: params?.limit,
            cursor: params?.cursor,
          },
          signal,
        },
      );
      return {
        items: dto.items.map(mapActivity),
        nextCursor: dto.nextCursor,
      };
    },
  };
}

export type BlanketRunApi = ReturnType<typeof createBlanketRunApi>;
