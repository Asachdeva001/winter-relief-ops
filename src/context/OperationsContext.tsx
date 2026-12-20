import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createBlanketRunApi, type BlanketRunApi } from '../services/api/blanketRunApi';
import { ApiError } from '../services/api/errors';
import { createHttpClient } from '../services/api/httpClient';
import type { OnboardVolunteerPayload } from '../services/api/types';
import {
  computeDashboardMetrics,
  summarizeInventoryByHub,
} from '../services/logisticsLogic';
import type {
  AddDonationInput,
  AddShelterRequestInput,
  CreatePickupInput,
  DashboardMetrics,
  HubInventorySummary,
  ItemType,
  OperationsState,
  PickupStatus,
  ShelterRequestStatus,
  Volunteer,
  VolunteerAvailability,
} from '../types/domain';
import { useAuth } from './useAuth';
import {
  OperationsContext,
  type AsyncActionResult,
  type OperationsContextValue,
  type ToastNotice,
} from './useOperations';

const EMPTY_STATE: OperationsState = {
  inventory: [],
  shelters: [],
  pickups: [],
  volunteers: [],
  activities: [],
};

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function OperationsProvider({
  children,
  apiOverride,
}: {
  children: ReactNode;
  apiOverride?: BlanketRunApi;
}) {
  const { user, env, getToken, markSessionExpired } = useAuth();

  const role = user?.primaryRole ?? 'Volunteer';
  const isCoordinator = role === 'Coordinator';
  const isVolunteer = role === 'Volunteer';

  const api = useMemo<BlanketRunApi>(() => {
    if (apiOverride) return apiOverride;
    const http = createHttpClient({
      baseUrl: env.apiBaseUrl,
      getToken,
      onUnauthorized: markSessionExpired,
    });
    return createBlanketRunApi(http);
  }, [apiOverride, env.apiBaseUrl, getToken, markSessionExpired]);

  const [state, setState] = useState<OperationsState>(EMPTY_STATE);
  const [serverMetrics, setServerMetrics] = useState<DashboardMetrics | null>(
    null,
  );
  const [serverHubs, setServerHubs] = useState<HubInventorySummary[] | null>(
    null,
  );
  const [currentVolunteer, setCurrentVolunteer] = useState<Volunteer | null>(
    null,
  );
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [pickupsNextCursor, setPickupsNextCursor] = useState<string | null>(
    null,
  );
  const [activitiesNextCursor, setActivitiesNextCursor] = useState<
    string | null
  >(null);
  const [activityDateFilter, setActivityDateFilterState] =
    useState<string>(todayUtc);

  const fetchSeqRef = useRef(0);
  const mutatingRef = useRef(false);
  const loadingMorePickupsRef = useRef(false);
  const loadingMoreActivitiesRef = useRef(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const notify = useCallback(
    (tone: ToastNotice['tone'], message: string) => {
      setToast({ id: Date.now(), tone, message });
    },
    [],
  );

  const dismissToast = useCallback(() => setToast(null), []);

  const loadSnapshot = useCallback(
    async (seq: number, isCancelled?: () => boolean) => {
      if (!user || user.hasRoleConflict || !user.primaryRole) return;
      const isStale = () => seq !== fetchSeqRef.current || Boolean(isCancelled?.());

      try {
        if (isCoordinator) {
          const [summary, inventory, shelters, pickupsPage, volunteers, actsPage] =
            await Promise.all([
              api.getDashboardSummary(activityDateFilter),
              api.getInventory(),
              api.getShelters(),
              api.getPickups({ limit: 50 }),
              api.getVolunteers(),
              api.getActivities({ date: activityDateFilter, limit: 25 }),
            ]);

          if (isStale()) return;
          setServerMetrics(summary.metrics);
          setServerHubs(summary.hubSummaries);
          setCurrentVolunteer(null);
          setNeedsOnboarding(false);
          setState({
            inventory,
            shelters,
            pickups: pickupsPage.items,
            volunteers,
            activities: actsPage.items,
          });
          setPickupsNextCursor(pickupsPage.nextCursor);
          setActivitiesNextCursor(actsPage.nextCursor);
        } else {
          // Volunteer: resolve /volunteers/me first; 404 triggers onboarding screen.
          let meResult: { volunteer: Volunteer } | null = null;
          try {
            meResult = await api.getVolunteerMe();
          } catch (err) {
            if (err instanceof ApiError && err.isNotFound) {
              if (isStale()) return;
              setCurrentVolunteer(null);
              setNeedsOnboarding(true);
              setLoading(false);
              return;
            }
            throw err;
          }

          const [inventory, shelters, pickupsPage, actsPage] = await Promise.all([
            api.getInventory(),
            api.getShelters(),
            api.getPickups({ limit: 50 }),
            api.getActivities({ date: activityDateFilter, limit: 25 }),
          ]);

          if (isStale()) return;
          setCurrentVolunteer(meResult.volunteer);
          setNeedsOnboarding(false);
          setServerMetrics(null);
          setServerHubs(null);
          setState({
            inventory,
            shelters,
            pickups: pickupsPage.items,
            volunteers: [meResult.volunteer],
            activities: actsPage.items,
          });
          setPickupsNextCursor(pickupsPage.nextCursor);
          setActivitiesNextCursor(actsPage.nextCursor);
        }
      } catch (err) {
        if (isStale()) return;
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Failed to load data from the Blanket Run API.';
        setError(msg);
      } finally {
        if (!isStale()) {
          setLoading(false);
        }
      }
    },
    [user, isCoordinator, api, activityDateFilter],
  );

  const refreshAll = useCallback(async () => {
    if (!user || user.hasRoleConflict || !user.primaryRole) return;
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    await loadSnapshot(seq);
  }, [user, loadSnapshot]);

  const setActivityDateFilter = useCallback(
    (date: string) => {
      if (date === activityDateFilter) return;
      setLoading(true);
      setError(null);
      setActivityDateFilterState(date);
    },
    [activityDateFilter],
  );

  useEffect(() => {
    if (!user || user.hasRoleConflict || !user.primaryRole) return;
    let cancelled = false;
    const seq = ++fetchSeqRef.current;
    void loadSnapshot(seq, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [user, loadSnapshot]);

  const loadMorePickups = useCallback(async () => {
    if (!pickupsNextCursor || loadingMorePickupsRef.current) return;
    loadingMorePickupsRef.current = true;
    try {
      const page = await api.getPickups({
        limit: 50,
        cursor: pickupsNextCursor,
      });
      setState((prev) => {
        const seen = new Set(prev.pickups.map((p) => p.id));
        return {
          ...prev,
          pickups: [
            ...prev.pickups,
            ...page.items.filter((item) => !seen.has(item.id)),
          ],
        };
      });
      setPickupsNextCursor(page.nextCursor);
    } catch (err) {
      notify(
        'error',
        err instanceof ApiError ? err.message : 'Unable to load more pickups.',
      );
    } finally {
      loadingMorePickupsRef.current = false;
    }
  }, [api, pickupsNextCursor, notify]);

  const loadMoreActivities = useCallback(async () => {
    if (!activitiesNextCursor || loadingMoreActivitiesRef.current) return;
    loadingMoreActivitiesRef.current = true;
    try {
      const page = await api.getActivities({
        date: activityDateFilter,
        limit: 25,
        cursor: activitiesNextCursor,
      });
      setState((prev) => {
        const seen = new Set(prev.activities.map((a) => a.id));
        return {
          ...prev,
          activities: [
            ...prev.activities,
            ...page.items.filter((item) => !seen.has(item.id)),
          ],
        };
      });
      setActivitiesNextCursor(page.nextCursor);
    } catch (err) {
      notify(
        'error',
        err instanceof ApiError
          ? err.message
          : 'Unable to load more activities.',
      );
    } finally {
      loadingMoreActivitiesRef.current = false;
    }
  }, [api, activitiesNextCursor, activityDateFilter, notify]);

  const runAction = useCallback(
    async (
      fn: () => Promise<string>,
      refreshOnSuccess = true,
    ): Promise<AsyncActionResult> => {
      if (mutatingRef.current) {
        return { ok: false, message: 'Another action is currently in progress.' };
      }
      mutatingRef.current = true;
      setMutating(true);
      try {
        const message = await fn();
        if (refreshOnSuccess) {
          await refreshAll();
        }
        notify('success', message);
        return { ok: true, message };
      } catch (err) {
        const status = err instanceof ApiError ? err.status : undefined;
        const message =
          err instanceof ApiError
            ? err.message
            : 'Operation failed. Please try again.';
        if (err instanceof ApiError && err.isConflict) {
          await refreshAll();
        }
        notify('error', message);
        return { ok: false, message, status };
      } finally {
        mutatingRef.current = false;
        setMutating(false);
      }
    },
    [refreshAll, notify],
  );

  const addDonation = useCallback(
    (input: AddDonationInput) =>
      runAction(async () => {
        const item = await api.logDonation(input);
        return `Logged ${input.quantity} ${item.itemType.toLowerCase()}s at ${item.collectionPointName}.`;
      }),
    [api, runAction],
  );

  const adjustStock = useCallback(
    (
      hubId: string,
      itemType: ItemType,
      delta: number,
      expectedVersion: number,
    ) =>
      runAction(async () => {
        const item = await api.adjustStock(
          hubId,
          itemType,
          delta,
          expectedVersion,
        );
        return `Updated ${item.collectionPointName} ${item.itemType.toLowerCase()} stock to ${item.availableQuantity}.`;
      }),
    [api, runAction],
  );

  const addShelterRequest = useCallback(
    (input: AddShelterRequestInput) =>
      runAction(async () => {
        const shelter = await api.createShelter(input);
        return `Created ${shelter.priority.toLowerCase()}-priority request for ${shelter.shelterName}.`;
      }),
    [api, runAction],
  );

  const updateShelterStatus = useCallback(
    (
      shelterId: string,
      status: ShelterRequestStatus,
      expectedVersion: number,
    ) =>
      runAction(async () => {
        const shelter = await api.updateShelterStatus(
          shelterId,
          status,
          expectedVersion,
        );
        return `${shelter.shelterName} updated to ${shelter.status}.`;
      }),
    [api, runAction],
  );

  const createPickup = useCallback(
    (input: CreatePickupInput) =>
      runAction(async () => {
        const pickup = await api.createPickup(input);
        return `Pickup ${pickup.code} queued and ${pickup.unitCount} units reserved.`;
      }),
    [api, runAction],
  );

  const claimPickup = useCallback(
    (pickupId: string, volunteerId?: string) =>
      runAction(async () => {
        const pickup = await api.claimPickup(pickupId, volunteerId);
        return `Pickup ${pickup.code} claimed.`;
      }),
    [api, runAction],
  );

  const releasePickup = useCallback(
    (pickupId: string) =>
      runAction(async () => {
        const pickup = await api.releasePickup(pickupId);
        return `Pickup ${pickup.code} released back to Pending.`;
      }),
    [api, runAction],
  );

  const updatePickupStatus = useCallback(
    (
      pickupId: string,
      status: Exclude<PickupStatus, 'Pending' | 'Claimed'>,
    ) =>
      runAction(async () => {
        const pickup = await api.updatePickupStatus(pickupId, status);
        return `Pickup ${pickup.code} moved to ${pickup.status}.`;
      }),
    [api, runAction],
  );

  const updateVolunteerAvailability = useCallback(
    (
      volunteerId: string,
      availability: VolunteerAvailability,
      expectedVersion: number,
    ) =>
      runAction(async () => {
        const volunteer = await api.updateVolunteerAvailability(
          volunteerId,
          availability,
          expectedVersion,
        );
        return `${volunteer.name} is now marked ${volunteer.availability}.`;
      }),
    [api, runAction],
  );

  const onboardVolunteer = useCallback(
    (payload: OnboardVolunteerPayload) =>
      runAction(async () => {
        const res = await api.onboardVolunteer(payload);
        setCurrentVolunteer(res.volunteer);
        setNeedsOnboarding(false);
        return res.created
          ? 'Volunteer profile created.'
          : 'Loaded your existing volunteer profile.';
      }),
    [api, runAction],
  );

  const metrics = useMemo(
    () => serverMetrics ?? computeDashboardMetrics(state),
    [serverMetrics, state],
  );
  const hubSummaries = useMemo(
    () => serverHubs ?? summarizeInventoryByHub(state.inventory),
    [serverHubs, state.inventory],
  );

  const value = useMemo<OperationsContextValue>(
    () => ({
      state,
      metrics,
      hubSummaries,
      role,
      isCoordinator,
      isVolunteer,
      currentVolunteer,
      needsOnboarding,
      loading,
      error,
      mutating,
      toast,
      pickupsNextCursor,
      activitiesNextCursor,
      activityDateFilter,
      setActivityDateFilter,
      dismissToast,
      refreshAll,
      loadMorePickups,
      loadMoreActivities,
      addDonation,
      adjustStock,
      addShelterRequest,
      updateShelterStatus,
      createPickup,
      claimPickup,
      releasePickup,
      updatePickupStatus,
      updateVolunteerAvailability,
      onboardVolunteer,
    }),
    [
      state,
      metrics,
      hubSummaries,
      role,
      isCoordinator,
      isVolunteer,
      currentVolunteer,
      needsOnboarding,
      loading,
      error,
      mutating,
      toast,
      pickupsNextCursor,
      activitiesNextCursor,
      activityDateFilter,
      setActivityDateFilter,
      dismissToast,
      refreshAll,
      loadMorePickups,
      loadMoreActivities,
      addDonation,
      adjustStock,
      addShelterRequest,
      updateShelterStatus,
      createPickup,
      claimPickup,
      releasePickup,
      updatePickupStatus,
      updateVolunteerAvailability,
      onboardVolunteer,
    ],
  );

  return (
    <OperationsContext.Provider value={value}>
      {children}
    </OperationsContext.Provider>
  );
}
