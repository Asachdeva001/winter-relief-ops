import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  MapPin,
  Package,
  Plus,
  Truck,
  UserCheck,
  UserX,
} from 'lucide-react';
import { ClaimPickupModal } from '../components/features/ClaimPickupModal';
import { CreatePickupModal } from '../components/features/CreatePickupModal';
import {
  ItemTypeBadge,
  PickupStatusBadge,
  PriorityBadge,
} from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';
import { SearchFilterBar } from '../components/ui/SearchFilterBar';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import { formatRelativeTime } from '../utils/time';
import type { Pickup, PickupStatus } from '../types/domain';

const STATUS_TABS: Array<'All' | PickupStatus> = [
  'All',
  'Pending',
  'Claimed',
  'In Transit',
  'Delivered',
  'Cancelled',
];

export function PickupsPage() {
  const {
    state,
    isCoordinator,
    currentVolunteer,
    loading,
    error,
    mutating,
    pickupsNextCursor,
    refreshAll,
    loadMorePickups,
    claimPickup,
    releasePickup,
    createPickup,
    updatePickupStatus,
  } = useOperations();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | PickupStatus>('All');
  const [claimingPickup, setClaimingPickup] = useState<Pickup | null>(null);
  const [cancellingPickup, setCancellingPickup] = useState<Pickup | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  const counts = useMemo(() => {
    const map: Record<string, number> = { All: state.pickups.length };
    for (const s of STATUS_TABS) {
      if (s !== 'All') {
        map[s] = state.pickups.filter((p) => p.status === s).length;
      }
    }
    return map;
  }, [state.pickups]);

  const filteredPickups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.pickups.filter((p) => {
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.pickupLocation.toLowerCase().includes(q) ||
        p.destinationShelter.toLowerCase().includes(q) ||
        (p.assignedVolunteerName ?? '').toLowerCase().includes(q) ||
        p.itemType.toLowerCase().includes(q)
      );
    });
  }, [state.pickups, search, statusFilter]);

  if (loading && state.pickups.length === 0) {
    return <LoadingPanel label="Loading pickup dispatches..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load pickups"
        message={error}
        onRetry={() => void refreshAll()}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Status filter pills */}
      <div
        role="group"
        aria-label="Filter pickups by status"
        className="flex flex-wrap items-center gap-2"
      >
        {STATUS_TABS.map((status) => {
          const active = statusFilter === status;
          const isPendingHighlight = status === 'Pending' && counts[status] > 0;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={active}
              onClick={() => setStatusFilter(status)}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-forest-800 bg-forest-800 text-white'
                  : 'border-linen-300 bg-white text-ink-700 hover:bg-linen-50'
              }`}
            >
              <span>{status}</span>
              <span
                className={`tabular-nums rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  active
                    ? 'bg-white/20 text-white'
                    : isPendingHighlight
                      ? 'bg-amber-alert-100 text-amber-alert-700'
                      : 'bg-linen-200 text-ink-700'
                }`}
              >
                {counts[status] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search + schedule button */}
      <SearchFilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search dispatch code, hub, shelter, or volunteer..."
      >
        {isCoordinator && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => setShowCreateModal(true)}
            className="h-9"
          >
            <Plus className="h-3.5 w-3.5" />
            Schedule Pickup
          </Button>
        )}
      </SearchFilterBar>

      {/* Pickup list */}
      {filteredPickups.length === 0 ? (
        <Card>
          <EmptyState
            title="No pickups found"
            description="Try a different status tab or clear your search query to see scheduled dispatches."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('All');
                }}
              >
                Show all pickups
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredPickups.map((pickup) => {
            const isPending = pickup.status === 'Pending';
            const isClaimed = pickup.status === 'Claimed';
            const isInTransit = pickup.status === 'In Transit';

            return (
              <Card
                key={pickup.id}
                className={`overflow-hidden transition-colors ${
                  isPending
                    ? 'border-amber-alert-200 border-l-4 border-l-amber-alert-500'
                    : ''
                }`}
              >
                <div className="flex flex-col gap-4 p-5 xl:flex-row xl:items-center xl:justify-between">
                  {/* Left: code + route */}
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-forest-800">
                        {pickup.code}
                      </span>
                      <PickupStatusBadge status={pickup.status} />
                      <PriorityBadge priority={pickup.priority} />
                      <ItemTypeBadge itemType={pickup.itemType} />
                      <span className="text-xs text-ink-500">
                        {pickup.scheduledWindow}
                      </span>
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-500 uppercase">
                          <MapPin className="h-3 w-3 text-forest-700" />
                          Pickup Location
                        </div>
                        <div className="truncate text-sm font-semibold text-ink-900">
                          {pickup.pickupLocation}
                        </div>
                        <div className="truncate text-xs text-ink-500">
                          {pickup.pickupAddress}
                        </div>
                      </div>

                      <div className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-full border border-linen-300 bg-linen-50 text-ink-400 sm:flex">
                        <ArrowRight className="h-3.5 w-3.5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-500 uppercase">
                          <MapPin className="h-3 w-3 text-amber-alert-600" />
                          Destination Shelter
                        </div>
                        <div className="truncate text-sm font-semibold text-ink-900">
                          {pickup.destinationShelter}
                        </div>
                        <div className="truncate text-xs text-ink-500">
                          {pickup.destinationAddress}
                        </div>
                      </div>
                    </div>

                    {pickup.notes && (
                      <p className="text-xs text-ink-500">{pickup.notes}</p>
                    )}
                  </div>

                  {/* Middle: quantities + volunteer */}
                  <div className="flex flex-wrap items-center gap-6 border-t border-linen-200 pt-3 xl:border-t-0 xl:border-l xl:pl-6 xl:pt-0">
                    <div className="min-w-[110px]">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-ink-500 uppercase">
                        <Package className="h-3 w-3" />
                        Bundle Qty
                      </div>
                      <div className="mt-0.5 tabular-nums text-base font-semibold text-ink-900">
                        {pickup.bundleQuantity}{' '}
                        <span className="text-xs font-normal text-ink-500">
                          {pickup.bundleQuantity === 1 ? 'bundle' : 'bundles'}
                        </span>
                      </div>
                      <div className="tabular-nums font-mono text-[11px] text-ink-500">
                        {pickup.unitCount} units
                      </div>
                    </div>

                    <div className="min-w-[140px]">
                      <div className="text-[11px] font-medium text-ink-500 uppercase">
                        Assigned Volunteer
                      </div>
                      {pickup.assignedVolunteerName ? (
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-ink-900">
                          <UserCheck className="h-4 w-4 shrink-0 text-forest-700" />
                          <span>{pickup.assignedVolunteerName}</span>
                        </div>
                      ) : (
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-amber-alert-700">
                          <UserX className="h-4 w-4 shrink-0" />
                          <span>Unassigned</span>
                        </div>
                      )}
                      <div className="text-[11px] text-ink-400">
                        Updated {formatRelativeTime(pickup.updatedAt)}
                      </div>
                    </div>

                    {/* Right: contextual actions */}
                    <div className="flex flex-wrap items-center gap-2 xl:min-w-[175px] xl:justify-end">
                      {isPending && (
                        <>
                          <Button
                            variant="urgent"
                            size="sm"
                            disabled={mutating}
                            onClick={() => {
                              if (isCoordinator) {
                                setClaimingPickup(pickup);
                              } else {
                                // Volunteers claim strictly as themselves (server resolves sub).
                                void claimPickup(pickup.id);
                              }
                            }}
                          >
                            Claim Pickup
                          </Button>
                          {isCoordinator && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={mutating}
                              onClick={() => setCancellingPickup(pickup)}
                            >
                              Cancel
                            </Button>
                          )}
                        </>
                      )}

                      {isClaimed &&
                        (isCoordinator ||
                          pickup.assignedVolunteerId ===
                            currentVolunteer?.id) && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={mutating}
                              onClick={() =>
                                void updatePickupStatus(pickup.id, 'In Transit')
                              }
                            >
                              <Truck className="h-3.5 w-3.5" />
                              Start Transit
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={mutating}
                              onClick={() => void releasePickup(pickup.id)}
                            >
                              Release
                            </Button>
                          </>
                        )}

                      {isInTransit &&
                        (isCoordinator ||
                          pickup.assignedVolunteerId ===
                            currentVolunteer?.id) && (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={mutating}
                            onClick={() =>
                              void updatePickupStatus(pickup.id, 'Delivered')
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Mark Delivered
                          </Button>
                        )}

                      {(pickup.status === 'Delivered' ||
                        pickup.status === 'Cancelled') && (
                        <span className="font-mono text-xs text-ink-400">
                          {pickup.status === 'Delivered'
                            ? 'Completed'
                            : 'Closed'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {pickupsNextCursor && (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadMorePickups()}
          >
            Load more pickups
          </Button>
        </div>
      )}

      {isCoordinator && (
        <>
          <ClaimPickupModal
            pickup={claimingPickup}
            volunteers={state.volunteers}
            onClose={() => setClaimingPickup(null)}
            onConfirm={(pickupId, volunteerId) =>
              claimPickup(pickupId, volunteerId)
            }
          />

          <Modal
            open={Boolean(cancellingPickup)}
            onClose={() => setCancellingPickup(null)}
            title={
              cancellingPickup
                ? `Cancel Pickup ${cancellingPickup.code}?`
                : 'Cancel Pickup'
            }
            description="Reserved inventory and allocated shelter demand will be restored automatically."
          >
            {cancellingPickup && (
              <div className="space-y-4">
                <p className="text-sm leading-relaxed text-ink-700">
                  Cancel dispatch{' '}
                  <span className="font-mono font-semibold text-ink-900">
                    {cancellingPickup.code}
                  </span>{' '}
                  ({cancellingPickup.unitCount}{' '}
                  {cancellingPickup.itemType.toLowerCase()}s from{' '}
                  <span className="font-medium">
                    {cancellingPickup.pickupLocation}
                  </span>{' '}
                  to{' '}
                  <span className="font-medium">
                    {cancellingPickup.destinationShelter}
                  </span>
                  )?
                </p>
                <div className="flex items-center justify-end gap-2 border-t border-linen-200 pt-4">
                  <Button
                    variant="secondary"
                    onClick={() => setCancellingPickup(null)}
                  >
                    Keep Pickup
                  </Button>
                  <Button
                    variant="urgent"
                    disabled={mutating}
                    onClick={async () => {
                      const target = cancellingPickup;
                      setCancellingPickup(null);
                      await updatePickupStatus(target.id, 'Cancelled');
                    }}
                  >
                    Confirm Cancellation
                  </Button>
                </div>
              </div>
            )}
          </Modal>

          <CreatePickupModal
            open={showCreateModal}
            onClose={() => setShowCreateModal(false)}
            inventory={state.inventory}
            shelters={state.shelters}
            pickups={state.pickups}
            onSubmit={createPickup}
          />
        </>
      )}
    </div>
  );
}
