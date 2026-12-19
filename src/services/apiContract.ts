import type {
  ActivityEvent,
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  InventoryItem,
  OperationsState,
  Pickup,
  PickupStatus,
  ShelterRequest,
  ShelterRequestStatus,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain';

/**
 * Vendor-neutral options for mutating API operations.
 * - expectedVersion: supports optimistic concurrency checks (rejecting stale writes).
 * - idempotencyKey: ensures retried mutations execute at most once.
 */
export interface MutationOptions {
  expectedVersion?: number;
  idempotencyKey?: string;
}

export interface PaginationParams {
  limit?: number;
  cursor?: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Implementation-agnostic API contract for Blanket Run.
 *
 * Current phase uses local state + pure domain logic.
 * Future backend phases can implement this interface over HTTP/REST or GraphQL
 * without changing UI components.
 */
export interface BlanketRunApiClient {
  fetchSnapshot(): Promise<OperationsState>;
  getActivities(params?: PaginationParams): Promise<PaginatedResult<ActivityEvent>>;
  addDonation(
    input: AddDonationInput,
    options?: MutationOptions,
  ): Promise<InventoryItem>;
  adjustStock(
    itemId: string,
    delta: number,
    options?: MutationOptions,
  ): Promise<InventoryItem>;
  createShelterRequest(
    input: AddShelterRequestInput,
    options?: MutationOptions,
  ): Promise<ShelterRequest>;
  updateShelterStatus(
    shelterId: string,
    status: ShelterRequestStatus,
    options?: MutationOptions,
  ): Promise<ShelterRequest>;
  createPickup(
    input: CreatePickupInput,
    options?: MutationOptions,
  ): Promise<Pickup>;
  claimPickup(
    pickupId: string,
    volunteerId: string,
    options?: MutationOptions,
  ): Promise<Pickup>;
  updatePickupStatus(
    pickupId: string,
    status: PickupStatus,
    options?: MutationOptions,
  ): Promise<Pickup>;
  updateVolunteerAvailability(
    volunteerId: string,
    availability: VolunteerAvailability,
    options?: MutationOptions,
  ): Promise<Volunteer>;
}
