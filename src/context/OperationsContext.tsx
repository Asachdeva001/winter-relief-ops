import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  addDonationToState,
  addShelterRequestToState,
  adjustInventoryQuantity,
  claimPickupInState,
  computeDashboardMetrics,
  createPickupInState,
  summarizeInventoryByHub,
  updatePickupStatusInState,
  updateShelterStatusInState,
  updateVolunteerAvailabilityInState,
} from '../services/logisticsLogic';
import {
  loadOperationsState,
  resetOperationsState,
  saveOperationsState,
} from '../services/storage';
import type {
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  OperationResult,
  OperationsState,
  PickupStatus,
  ShelterRequestStatus,
  VolunteerAvailability,
} from '../types/domain';
import { applyOperationsMutation } from './operationsMutation';
import {
  OperationsContext,
  type OperationsContextValue,
  type ToastNotice,
} from './useOperations';

export function OperationsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<OperationsState>(() =>
    loadOperationsState(),
  );
  const stateRef = useRef<OperationsState>(state);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  useEffect(() => {
    stateRef.current = state;
    saveOperationsState(state);
  }, [state]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = useCallback(
    (tone: ToastNotice['tone'], message: string) => {
      setToast({ id: Date.now(), tone, message });
    },
    [],
  );

  const dismissToast = useCallback(() => setToast(null), []);

  const runMutation = useCallback(
    (updater: (current: OperationsState) => OperationResult): OperationResult => {
      const result = applyOperationsMutation(stateRef, updater);
      if (result.ok) {
        const nextState = result.state;
        setState((prev) => (prev === nextState ? prev : nextState));
        notify('success', result.message);
      } else {
        notify('error', result.message);
      }
      return result;
    },
    [notify],
  );

  const addDonation = useCallback(
    (input: AddDonationInput) =>
      runMutation((current) => addDonationToState(current, input)),
    [runMutation],
  );

  const adjustStock = useCallback(
    (itemId: string, delta: number, expectedVersion?: number) =>
      runMutation((current) =>
        adjustInventoryQuantity(current, itemId, delta, expectedVersion),
      ),
    [runMutation],
  );

  const addShelterRequest = useCallback(
    (input: AddShelterRequestInput) =>
      runMutation((current) => addShelterRequestToState(current, input)),
    [runMutation],
  );

  const updateShelterStatus = useCallback(
    (shelterId: string, status: ShelterRequestStatus) =>
      runMutation((current) =>
        updateShelterStatusInState(current, shelterId, status),
      ),
    [runMutation],
  );

  const createPickup = useCallback(
    (input: CreatePickupInput) =>
      runMutation((current) => createPickupInState(current, input)),
    [runMutation],
  );

  const claimPickup = useCallback(
    (pickupId: string, volunteerId: string) =>
      runMutation((current) =>
        claimPickupInState(current, pickupId, volunteerId),
      ),
    [runMutation],
  );

  const updatePickupStatus = useCallback(
    (pickupId: string, status: PickupStatus) =>
      runMutation((current) =>
        updatePickupStatusInState(current, pickupId, status),
      ),
    [runMutation],
  );

  const updateVolunteerAvailability = useCallback(
    (volunteerId: string, availability: VolunteerAvailability) =>
      runMutation((current) =>
        updateVolunteerAvailabilityInState(current, volunteerId, availability),
      ),
    [runMutation],
  );

  const resetDemoData = useCallback(() => {
    const fresh = resetOperationsState();
    stateRef.current = fresh;
    setState(fresh);
    notify('info', 'Mock dataset restored to initial state.');
  }, [notify]);

  const metrics = useMemo(() => computeDashboardMetrics(state), [state]);
  const hubSummaries = useMemo(
    () => summarizeInventoryByHub(state.inventory),
    [state.inventory],
  );

  const value = useMemo<OperationsContextValue>(
    () => ({
      state,
      metrics,
      hubSummaries,
      toast,
      dismissToast,
      addDonation,
      adjustStock,
      addShelterRequest,
      updateShelterStatus,
      createPickup,
      claimPickup,
      updatePickupStatus,
      updateVolunteerAvailability,
      resetDemoData,
    }),
    [
      state,
      metrics,
      hubSummaries,
      toast,
      dismissToast,
      addDonation,
      adjustStock,
      addShelterRequest,
      updateShelterStatus,
      createPickup,
      claimPickup,
      updatePickupStatus,
      updateVolunteerAvailability,
      resetDemoData,
    ],
  );

  return (
    <OperationsContext.Provider value={value}>
      {children}
    </OperationsContext.Provider>
  );
}
