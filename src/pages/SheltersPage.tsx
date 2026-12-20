import { useMemo, useState } from 'react';
import { Clock, MapPin, Plus, User } from 'lucide-react';
import { AddShelterRequestModal } from '../components/features/AddShelterRequestModal';
import { PriorityBadge, ShelterStatusBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ProgressBar } from '../components/ui/ProgressBar';
import { SearchFilterBar } from '../components/ui/SearchFilterBar';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import {
  getShelterFulfillmentPercent,
  getUrgentShelters,
} from '../services/logisticsLogic';
import { formatTargetDateTime } from '../utils/time';
import type { PriorityLevel, ShelterRequestStatus } from '../types/domain';

const STATUS_OPTIONS: ShelterRequestStatus[] = [
  'Open',
  'Partially Fulfilled',
  'In Transit',
  'Fulfilled',
];

const PRIORITY_OPTIONS: PriorityLevel[] = [
  'Critical',
  'High',
  'Medium',
  'Low',
];

export function SheltersPage() {
  const {
    state,
    isCoordinator,
    loading,
    error,
    mutating,
    refreshAll,
    addShelterRequest,
    updateShelterStatus,
  } = useOperations();
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'All' | PriorityLevel>(
    'All',
  );
  const [statusFilter, setStatusFilter] = useState<
    'All' | ShelterRequestStatus
  >('All');
  const [showAddModal, setShowAddModal] = useState(false);

  const filteredShelters = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [
      ...getUrgentShelters(state.shelters),
      ...state.shelters.filter((s) => s.status === 'Fulfilled'),
    ];
    return sorted.filter((s) => {
      if (priorityFilter !== 'All' && s.priority !== priorityFilter)
        return false;
      if (statusFilter !== 'All' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.shelterName.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.district.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q)
      );
    });
  }, [state.shelters, search, priorityFilter, statusFilter]);

  if (loading && state.shelters.length === 0) {
    return <LoadingPanel label="Loading shelter requirements..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load shelters"
        message={error}
        onRetry={() => void refreshAll()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <SearchFilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search shelter name, address, or contact..."
      >
        <select
          value={priorityFilter}
          onChange={(e) =>
            setPriorityFilter(e.target.value as 'All' | PriorityLevel)
          }
          aria-label="Filter by priority"
          className="h-9 rounded-lg border border-linen-300 bg-linen-50 px-2.5 text-xs font-medium text-ink-700 focus:border-forest-800 focus:outline-none"
        >
          <option value="All">All Priorities</option>
          {PRIORITY_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'All' | ShelterRequestStatus)
          }
          aria-label="Filter by status"
          className="h-9 rounded-lg border border-linen-300 bg-linen-50 px-2.5 text-xs font-medium text-ink-700 focus:border-forest-800 focus:outline-none"
        >
          <option value="All">All Statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        {isCoordinator && (
          <Button
            variant="primary"
            size="sm"
            onClick={() => setShowAddModal(true)}
            className="h-9"
          >
            <Plus className="h-3.5 w-3.5" />
            New Request
          </Button>
        )}
      </SearchFilterBar>

      {filteredShelters.length === 0 ? (
        <Card>
          <EmptyState
            title="No shelter requests match your filters"
            description="Adjust the search text, priority level, or status filter to view more shelter needs."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setPriorityFilter('All');
                  setStatusFilter('All');
                }}
              >
                Reset filters
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredShelters.map((shelter) => {
            const pct = getShelterFulfillmentPercent(shelter);
            const isCritical =
              shelter.priority === 'Critical' && shelter.status !== 'Fulfilled';
            const remainingBlankets = Math.max(
              0,
              shelter.requiredBlankets - shelter.fulfilledBlankets,
            );
            const remainingJackets = Math.max(
              0,
              shelter.requiredJackets - shelter.fulfilledJackets,
            );

            return (
              <Card
                key={shelter.id}
                className={`flex flex-col justify-between overflow-hidden ${
                  isCritical
                    ? 'border-amber-alert-200 border-l-4 border-l-amber-alert-500'
                    : ''
                }`}
              >
                <div className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[15px] font-semibold text-ink-900">
                        {shelter.shelterName}
                      </h2>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                        <span>{shelter.location}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PriorityBadge priority={shelter.priority} />
                      <ShelterStatusBadge status={shelter.status} />
                    </div>
                  </div>

                  {/* Required counts */}
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className="rounded-lg border border-linen-200 bg-linen-50/80 p-3">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[11px] font-medium text-ink-500 uppercase">
                          Blankets
                        </span>
                        <span className="tabular-nums font-mono text-[11px] text-ink-500">
                          {remainingBlankets} needed
                        </span>
                      </div>
                      <div className="mt-1 tabular-nums text-lg font-semibold text-ink-900">
                        {shelter.requiredBlankets}{' '}
                        <span className="text-xs font-normal text-ink-500">
                          ({shelter.fulfilledBlankets} met)
                        </span>
                      </div>
                      <ProgressBar
                        className="mt-2"
                        value={shelter.fulfilledBlankets}
                        max={shelter.requiredBlankets}
                        tone={isCritical ? 'urgent' : 'forest'}
                      />
                    </div>

                    <div className="rounded-lg border border-linen-200 bg-linen-50/80 p-3">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[11px] font-medium text-ink-500 uppercase">
                          Jackets
                        </span>
                        <span className="tabular-nums font-mono text-[11px] text-ink-500">
                          {remainingJackets} needed
                        </span>
                      </div>
                      <div className="mt-1 tabular-nums text-lg font-semibold text-ink-900">
                        {shelter.requiredJackets}{' '}
                        <span className="text-xs font-normal text-ink-500">
                          ({shelter.fulfilledJackets} met)
                        </span>
                      </div>
                      <ProgressBar
                        className="mt-2"
                        value={shelter.fulfilledJackets}
                        max={shelter.requiredJackets}
                        tone={isCritical ? 'orange' : 'forest'}
                      />
                    </div>
                  </div>

                  {shelter.notes && (
                    <p className="mt-3 text-xs leading-relaxed text-ink-500">
                      {shelter.notes}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-ink-400" />
                      Needed by {formatTargetDateTime(shelter.neededBy)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3.5 w-3.5 text-ink-400" />
                      {shelter.contactPerson}
                    </span>
                    <span className="tabular-nums font-mono text-[11px] text-ink-400">
                      {shelter.capacityGuests} beds
                    </span>
                  </div>
                </div>

                {/* Footer status updater */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-linen-200 bg-linen-50/70 px-5 py-3">
                  <span className="tabular-nums text-xs font-medium text-ink-500">
                    {pct}% fulfilled
                  </span>
                  {isCoordinator && (
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor={`status-${shelter.id}`}
                        className="text-[11px] font-medium text-ink-500"
                      >
                        Status
                      </label>
                      <select
                        id={`status-${shelter.id}`}
                        value={shelter.status}
                        disabled={mutating}
                        onChange={(e) =>
                          void updateShelterStatus(
                            shelter.id,
                            e.target.value as ShelterRequestStatus,
                            shelter.version,
                          )
                        }
                        className="h-8 rounded-md border border-linen-300 bg-white px-2 text-xs font-medium text-ink-900 focus:border-forest-800 focus:outline-none disabled:opacity-50"
                      >
                        {STATUS_OPTIONS.map((status) => (
                          <option
                            key={status}
                            value={status}
                            disabled={
                              status === 'Fulfilled' &&
                              (shelter.fulfilledBlankets <
                                shelter.requiredBlankets ||
                                shelter.fulfilledJackets <
                                  shelter.requiredJackets)
                            }
                          >
                            {status}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AddShelterRequestModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        onSubmit={addShelterRequest}
      />
    </div>
  );
}
