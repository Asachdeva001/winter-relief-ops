import { createContext, useContext } from 'react';
import type { OnboardVolunteerPayload } from '../services/api/types';
import type { UserRole } from '../services/auth/amplifyAuth';
import type {
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  DashboardMetrics,
  HubInventorySummary,
  ItemType,
  OperationsState,
  Pickup,
  PickupStatus,
  ShelterRequestStatus,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain';

export interface ToastNotice {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}

export interface AsyncActionResult {
  ok: boolean;
  message: string;
  status?: number;
}

export interface OperationsContextValue {
  state: OperationsState;
  metrics: DashboardMetrics;
  hubSummaries: HubInventorySummary[];
  role: UserRole;
  isCoordinator: boolean;
  isVolunteer: boolean;
  currentVolunteer: Volunteer | null;
  needsOnboarding: boolean;
  loading: boolean;
  error: string | null;
  mutating: boolean;
  toast: ToastNotice | null;
  pickupsNextCursor: string | null;
  activitiesNextCursor: string | null;
  activityDateFilter: string;
  setActivityDateFilter: (date: string) => void;
  dismissToast: () => void;
  refreshAll: () => Promise<void>;
  loadMorePickups: () => Promise<void>;
  loadMoreActivities: () => Promise<void>;
  addDonation: (input: AddDonationInput) => Promise<AsyncActionResult>;
  adjustStock: (
    hubId: string,
    itemType: ItemType,
    delta: number,
    expectedVersion: number,
  ) => Promise<AsyncActionResult>;
  addShelterRequest: (
    input: AddShelterRequestInput,
  ) => Promise<AsyncActionResult>;
  updateShelterStatus: (
    shelterId: string,
    status: ShelterRequestStatus,
    expectedVersion: number,
  ) => Promise<AsyncActionResult>;
  createPickup: (input: CreatePickupInput) => Promise<AsyncActionResult>;
  claimPickup: (
    pickupId: string,
    volunteerId?: string,
  ) => Promise<AsyncActionResult>;
  releasePickup: (pickupId: string) => Promise<AsyncActionResult>;
  updatePickupStatus: (
    pickupId: string,
    status: Exclude<PickupStatus, 'Pending' | 'Claimed'>,
  ) => Promise<AsyncActionResult>;
  updateVolunteerAvailability: (
    volunteerId: string,
    availability: VolunteerAvailability,
    expectedVersion: number,
  ) => Promise<AsyncActionResult>;
  onboardVolunteer: (
    payload: OnboardVolunteerPayload,
  ) => Promise<AsyncActionResult>;
  getPickupById?: (pickupId: string) => Pickup | undefined;
}

export const OperationsContext = createContext<OperationsContextValue | null>(
  null,
);

export function useOperations(): OperationsContextValue {
  const ctx = useContext(OperationsContext);
  if (!ctx) {
    throw new Error('useOperations must be used within OperationsProvider');
  }
  return ctx;
}
