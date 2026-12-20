import { useMemo, useState } from 'react';
import { Car, CheckCircle2, Mail, MapPin, Phone, Truck } from 'lucide-react';
import { AvailabilityBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { SearchFilterBar } from '../components/ui/SearchFilterBar';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import { getActivePickupsForVolunteer } from '../services/logisticsLogic';
import { formatRelativeTime } from '../utils/time';
import type { PageId, VolunteerAvailability } from '../types/domain';

const AVAILABILITY_OPTIONS: VolunteerAvailability[] = [
  'Available',
  'On Delivery',
  'Off Duty',
];

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function VolunteersPage({
  onNavigate,
}: {
  onNavigate: (page: PageId) => void;
}) {
  const {
    state,
    metrics,
    isCoordinator,
    currentVolunteer,
    loading,
    error,
    mutating,
    refreshAll,
    updateVolunteerAvailability,
  } = useOperations();
  const [search, setSearch] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<
    'All' | VolunteerAvailability
  >('All');

  const filteredVolunteers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.volunteers.filter((v) => {
      if (availabilityFilter !== 'All' && v.availability !== availabilityFilter)
        return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.neighborhood.toLowerCase().includes(q) ||
        v.vehicleType.toLowerCase().includes(q) ||
        v.email.toLowerCase().includes(q)
      );
    });
  }, [state.volunteers, search, availabilityFilter]);

  if (loading && state.volunteers.length === 0) {
    return <LoadingPanel label="Loading volunteer data..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load volunteers"
        message={error}
        onRetry={() => void refreshAll()}
      />
    );
  }

  const onDeliveryCount = state.volunteers.filter(
    (v) => v.availability === 'On Delivery',
  ).length;

  return (
    <div className="space-y-6">
      {/* Quick summary strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Available Now
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-forest-800">
              {metrics.availableVolunteers}
            </span>
            <span className="text-xs text-ink-500">
              of {state.volunteers.length} registered
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Active On Delivery
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-amber-alert-600">
              {onDeliveryCount}
            </span>
            <span className="text-xs text-ink-500">volunteers in field</span>
          </div>
        </div>
        <div className="rounded-xl border border-linen-300/90 bg-white p-4">
          <div className="text-xs font-medium text-ink-500 uppercase tracking-wide">
            Lifetime Deliveries
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="tabular-nums text-2xl font-semibold text-ink-900">
              {metrics.totalVolunteerDeliveries}
            </span>
            <span className="text-xs text-ink-500">completed runs</span>
          </div>
        </div>
      </div>

      <SearchFilterBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search volunteer name, neighborhood, or vehicle..."
      >
        <div
          role="group"
          aria-label="Filter by volunteer availability"
          className="flex flex-wrap items-center rounded-lg border border-linen-300 bg-linen-50 p-0.5"
        >
          {(['All', ...AVAILABILITY_OPTIONS] as const).map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={availabilityFilter === status}
              onClick={() => setAvailabilityFilter(status)}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                availabilityFilter === status
                  ? 'bg-forest-800 text-white'
                  : 'text-ink-700 hover:bg-linen-200/60'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </SearchFilterBar>

      {filteredVolunteers.length === 0 ? (
        <Card>
          <EmptyState
            title="No volunteers match your filters"
            description="Try resetting the availability filter or searching by a different name or neighborhood."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setAvailabilityFilter('All');
                }}
              >
                Clear filters
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredVolunteers.map((volunteer) => {
            const activeRuns = getActivePickupsForVolunteer(
              state.pickups,
              volunteer.id,
            );

            return (
              <Card
                key={volunteer.id}
                className="flex flex-col justify-between overflow-hidden"
              >
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-forest-800/15 bg-forest-100 text-sm font-semibold text-forest-800">
                        {getInitials(volunteer.name)}
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-[15px] font-semibold text-ink-900">
                          {volunteer.name}
                        </h2>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-500">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            {volunteer.neighborhood}
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Car className="h-3 w-3" />
                            {volunteer.vehicleType}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <AvailabilityBadge availability={volunteer.availability} />
                    <span className="font-mono text-[11px] text-ink-400">
                      Active {formatRelativeTime(volunteer.lastActive)}
                    </span>
                  </div>

                  {/* Stats */}
                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <div className="rounded-lg border border-linen-200 bg-linen-50/80 px-3 py-2.5">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-ink-500">
                        <Truck className="h-3 w-3" />
                        Active Runs
                      </div>
                      <div className="mt-1 tabular-nums text-xl font-semibold text-ink-900">
                        {volunteer.activeAssignments}
                      </div>
                    </div>
                    <div className="rounded-lg border border-linen-200 bg-linen-50/80 px-3 py-2.5">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-ink-500">
                        <CheckCircle2 className="h-3 w-3 text-forest-700" />
                        Delivered
                      </div>
                      <div className="mt-1 tabular-nums text-xl font-semibold text-forest-800">
                        {volunteer.completedDeliveries}
                      </div>
                    </div>
                  </div>

                  {/* Current pickup runs */}
                  {activeRuns.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <div className="text-[11px] font-medium text-ink-500 uppercase">
                        Assigned Pickups
                      </div>
                      {activeRuns.map((run) => (
                        <button
                          key={run.id}
                          type="button"
                          onClick={() => onNavigate('pickups')}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-linen-200 bg-white px-2.5 py-1.5 text-left text-xs transition-colors hover:border-forest-800/30 hover:bg-forest-50"
                        >
                          <span className="truncate">
                            <span className="font-mono font-semibold text-forest-800">
                              {run.code}
                            </span>{' '}
                            <span className="text-ink-700">
                              → {run.destinationShelter}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-amber-alert-700">
                            {run.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Contact metadata */}
                  <div className="mt-4 space-y-1 text-xs text-ink-500">
                    <div className="flex items-center gap-2 truncate">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                      <span className="truncate">{volunteer.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                      <span className="tabular-nums">{volunteer.phone}</span>
                    </div>
                  </div>
                </div>

                {/* Availability switcher */}
                <div className="flex items-center justify-between gap-2 border-t border-linen-200 bg-linen-50/70 px-5 py-3">
                  <label
                    htmlFor={`avail-${volunteer.id}`}
                    className="text-[11px] font-medium text-ink-500"
                  >
                    Availability
                  </label>
                  <select
                    id={`avail-${volunteer.id}`}
                    value={volunteer.availability}
                    disabled={
                      mutating ||
                      (!isCoordinator && volunteer.id !== currentVolunteer?.id)
                    }
                    onChange={(e) =>
                      void updateVolunteerAvailability(
                        volunteer.id,
                        e.target.value as VolunteerAvailability,
                        volunteer.version,
                      )
                    }
                    className="h-8 rounded-md border border-linen-300 bg-white px-2 text-xs font-medium text-ink-900 focus:border-forest-800 focus:outline-none disabled:opacity-50"
                  >
                    {AVAILABILITY_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
