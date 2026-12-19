import { createContext, useContext } from 'react';
import type {
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  DashboardMetrics,
  HubInventorySummary,
  OperationResult,
  OperationsState,
  PickupStatus,
  ShelterRequestStatus,
  VolunteerAvailability,
} from '../types/domain';

export interface ToastNotice {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}

export interface OperationsContextValue {
  state: OperationsState;
  metrics: DashboardMetrics;
  hubSummaries: HubInventorySummary[];
  toast: ToastNotice | null;
  dismissToast: () => void;
  addDonation: (input: AddDonationInput) => OperationResult;
  adjustStock: (
    itemId: string,
    delta: number,
    expectedVersion?: number,
  ) => OperationResult;
  addShelterRequest: (input: AddShelterRequestInput) => OperationResult;
  updateShelterStatus: (
    shelterId: string,
    status: ShelterRequestStatus,
  ) => OperationResult;
  createPickup: (input: CreatePickupInput) => OperationResult;
  claimPickup: (pickupId: string, volunteerId: string) => OperationResult;
  updatePickupStatus: (
    pickupId: string,
    status: PickupStatus,
  ) => OperationResult;
  updateVolunteerAvailability: (
    volunteerId: string,
    availability: VolunteerAvailability,
  ) => OperationResult;
  resetDemoData: () => void;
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
