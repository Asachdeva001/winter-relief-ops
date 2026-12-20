import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  Truck,
  UserCheck,
} from 'lucide-react';
import { PriorityBadge, ShelterStatusBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ProgressBar } from '../components/ui/ProgressBar';
import { StatCard } from '../components/ui/StatCard';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import {
  getShelterFulfillmentPercent,
  getUrgentShelters,
} from '../services/logisticsLogic';
import { formatRelativeTime, formatTargetDateTime } from '../utils/time';
import type { ActivityType, PageId } from '../types/domain';

function activityIcon(type: ActivityType) {
  switch (type) {
    case 'shelter_urgent':
      return {
        Icon: AlertTriangle,
        cls: 'bg-amber-alert-100 text-amber-alert-600 border-amber-alert-200',
      };
    case 'donation':
      return {
        Icon: Package,
        cls: 'bg-forest-100 text-forest-800 border-forest-800/15',
      };
    case 'pickup_claimed':
      return {
        Icon: UserCheck,
        cls: 'bg-[#edf4f0] text-forest-700 border-[#c7dbcf]',
      };
    case 'pickup_created':
      return {
        Icon: Truck,
        cls: 'bg-amber-alert-100 text-amber-alert-700 border-amber-alert-200',
      };
    case 'delivery_completed':
      return {
        Icon: CheckCircle2,
        cls: 'bg-forest-100 text-forest-800 border-forest-800/15',
      };
    default:
      return {
        Icon: Clock,
        cls: 'bg-linen-200 text-ink-700 border-linen-300',
      };
  }
}

export function OverviewPage({
  onNavigate,
}: {
  onNavigate: (page: PageId) => void;
}) {
  const { state, metrics, hubSummaries, loading, error, refreshAll } =
    useOperations();

  if (loading && state.inventory.length === 0 && state.shelters.length === 0) {
    return <LoadingPanel label="Loading operations overview..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load overview"
        message={error}
        onRetry={() => void refreshAll()}
      />
    );
  }

  const urgentShelters = getUrgentShelters(state.shelters).slice(0, 4);
  const recentActivities = state.activities.slice(0, 6);
  const pendingPickups = state.pickups
    .filter((p) => p.status === 'Pending')
    .slice(0, 3);

  const totalBlankets = metrics.availableBlankets + metrics.reservedBlankets;
  const totalJackets = metrics.availableJackets + metrics.reservedJackets;

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total Donations Available"
          value={metrics.totalAvailableUnits.toLocaleString()}
          sublabel={`${metrics.availableBlankets} blankets · ${metrics.availableJackets} jackets (${metrics.totalReservedUnits} reserved)`}
          icon={Package}
          accent="forest"
          onClick={() => onNavigate('inventory')}
        />
        <StatCard
          label="Active Shelter Requests"
          value={metrics.activeShelterRequests}
          sublabel={
            metrics.criticalShelterRequests > 0
              ? `${metrics.criticalShelterRequests} marked critical for tonight`
              : 'All urgent requests currently covered'
          }
          icon={Building2}
          accent={metrics.criticalShelterRequests > 0 ? 'orange' : 'forest'}
          onClick={() => onNavigate('shelters')}
        />
        <StatCard
          label="Pending Pickups"
          value={metrics.pendingPickups}
          sublabel={`${metrics.inTransitPickups} claimed or currently in transit`}
          icon={Truck}
          accent={metrics.pendingPickups > 0 ? 'orange' : 'forest'}
          onClick={() => onNavigate('pickups')}
        />
        <StatCard
          label="Completed Deliveries"
          value={metrics.completedDeliveries}
          sublabel={`${metrics.totalVolunteerDeliveries} cumulative volunteer drop-offs`}
          icon={CheckCircle2}
          accent="forest"
          onClick={() => onNavigate('volunteers')}
        />
      </div>

      {/* Main grid: Urgent Shelter Needs + Recent Activity */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-7">
          {/* Urgent shelter requirements */}
          <Card>
            <CardHeader
              title="Urgent Shelter Requirements"
              subtitle="Prioritized open requests requiring blankets or winter jackets."
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onNavigate('shelters')}
                >
                  View all shelters
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            />
            <div className="divide-y divide-linen-200">
              {urgentShelters.length === 0 ? (
                <EmptyState
                  title="No urgent shelter requests"
                  description="All active requests are currently fulfilled or awaiting new submissions."
                />
              ) : (
                urgentShelters.map((shelter) => {
                const pct = getShelterFulfillmentPercent(shelter);
                const remBlankets = Math.max(
                  0,
                  shelter.requiredBlankets - shelter.fulfilledBlankets,
                );
                const remJackets = Math.max(
                  0,
                  shelter.requiredJackets - shelter.fulfilledJackets,
                );
                return (
                  <div
                    key={shelter.id}
                    className={`flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-linen-50/80 ${
                      shelter.priority === 'Critical'
                        ? 'border-l-3 border-l-amber-alert-500'
                        : 'border-l-3 border-l-transparent'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-ink-900">
                            {shelter.shelterName}
                          </h3>
                          <PriorityBadge priority={shelter.priority} />
                          <ShelterStatusBadge status={shelter.status} />
                        </div>
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>{shelter.location}</span>
                          <span>•</span>
                          <span className="font-medium text-ink-700">
                            Due {formatTargetDateTime(shelter.neededBy)}
                          </span>
                        </p>
                      </div>
                      <span className="tabular-nums font-mono text-xs font-medium text-ink-700">
                        {pct}% met
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="text-ink-500">Blankets</span>
                          <span className="tabular-nums font-medium text-ink-900">
                            {shelter.fulfilledBlankets} /{' '}
                            {shelter.requiredBlankets}{' '}
                            <span className="text-ink-400">
                              ({remBlankets} left)
                            </span>
                          </span>
                        </div>
                        <ProgressBar
                          value={shelter.fulfilledBlankets}
                          max={shelter.requiredBlankets}
                          tone={
                            shelter.priority === 'Critical'
                              ? 'urgent'
                              : 'forest'
                          }
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="text-ink-500">Jackets</span>
                          <span className="tabular-nums font-medium text-ink-900">
                            {shelter.fulfilledJackets} /{' '}
                            {shelter.requiredJackets}{' '}
                            <span className="text-ink-400">
                              ({remJackets} left)
                            </span>
                          </span>
                        </div>
                        <ProgressBar
                          value={shelter.fulfilledJackets}
                          max={shelter.requiredJackets}
                          tone={
                            shelter.priority === 'Critical'
                              ? 'orange'
                              : 'forest'
                          }
                        />
                      </div>
                    </div>
                  </div>
                );
              })
              )}
            </div>
          </Card>

          {/* Inventory overview by collection hub */}
          <Card>
            <CardHeader
              title="Inventory Overview"
              subtitle="Stock distribution across active collection points."
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onNavigate('inventory')}
                >
                  Manage stock
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              }
            />

            <div className="grid grid-cols-1 gap-3 border-b border-linen-200 bg-linen-50/70 px-5 py-4 sm:grid-cols-2">
              <div className="rounded-lg border border-linen-300/80 bg-white p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">
                    Blankets on Hand
                  </span>
                  <span className="tabular-nums font-mono text-xs text-forest-800">
                    {metrics.reservedBlankets} reserved
                  </span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="tabular-nums text-2xl font-semibold text-ink-900">
                    {metrics.availableBlankets}
                  </span>
                  <span className="text-xs text-ink-500">available units</span>
                </div>
                <ProgressBar
                  className="mt-2.5"
                  value={metrics.availableBlankets}
                  max={Math.max(1, totalBlankets)}
                  tone="forest"
                  heightClass="h-2"
                />
              </div>

              <div className="rounded-lg border border-linen-300/80 bg-white p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">
                    Jackets on Hand
                  </span>
                  <span className="tabular-nums font-mono text-xs text-amber-alert-700">
                    {metrics.reservedJackets} reserved
                  </span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="tabular-nums text-2xl font-semibold text-ink-900">
                    {metrics.availableJackets}
                  </span>
                  <span className="text-xs text-ink-500">available units</span>
                </div>
                <ProgressBar
                  className="mt-2.5"
                  value={metrics.availableJackets}
                  max={Math.max(1, totalJackets)}
                  tone="forest"
                  heightClass="h-2"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-linen-200 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
                    <th className="px-5 py-2.5">Collection Point</th>
                    <th className="px-3 py-2.5 text-right">Blankets</th>
                    <th className="px-3 py-2.5 text-right">Jackets</th>
                    <th className="px-5 py-2.5 text-right">Reserved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-linen-200">
                  {hubSummaries.map((hub) => (
                    <tr
                      key={hub.collectionPointName}
                      className="transition-colors hover:bg-linen-50"
                    >
                      <td className="px-5 py-3">
                        <div className="font-medium text-ink-900">
                          {hub.collectionPointName}
                        </div>
                        <div className="text-xs text-ink-500">
                          {hub.district} District
                        </div>
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right font-medium text-ink-900">
                        {hub.blanketsAvailable}
                      </td>
                      <td className="tabular-nums px-3 py-3 text-right font-medium text-ink-900">
                        {hub.jacketsAvailable}
                      </td>
                      <td className="tabular-nums px-5 py-3 text-right text-ink-500">
                        {hub.totalReserved}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Right column: Dispatch alert queue + Recent activity */}
        <div className="space-y-6 xl:col-span-5">
          {pendingPickups.length > 0 && (
            <Card className="border-amber-alert-200 bg-amber-alert-50/60">
              <CardHeader
                title="Unclaimed Pickups Ready"
                subtitle="Assign an available volunteer to start transit."
                className="border-amber-alert-200/80"
                action={
                  <Button
                    variant="urgent"
                    size="sm"
                    onClick={() => onNavigate('pickups')}
                  >
                    Open queue
                  </Button>
                }
              />
              <div className="divide-y divide-amber-alert-200/60">
                {pendingPickups.map((pickup) => (
                  <div
                    key={pickup.id}
                    className="flex items-center justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-amber-alert-700">
                          {pickup.code}
                        </span>
                        <span className="truncate text-xs font-medium text-ink-900">
                          {pickup.destinationShelter}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-500">
                        {pickup.bundleQuantity} {pickup.itemType.toLowerCase()}{' '}
                        bundles from {pickup.pickupLocation}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-medium text-amber-alert-700">
                      {pickup.unitCount} u
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card>
            <CardHeader
              title="Recent Activity"
              subtitle="Latest intake logs, pickup claims, and deliveries."
            />
            <div className="divide-y divide-linen-200">
              {recentActivities.length === 0 ? (
                <EmptyState
                  title="No activity recorded today (UTC)"
                  description="Operational actions performed today will appear here automatically."
                />
              ) : (
                recentActivities.map((event) => {
                  const { Icon, cls } = activityIcon(event.type);
                  return (
                    <div key={event.id} className="flex gap-3.5 px-5 py-3.5">
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${cls}`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium text-ink-900">
                            {event.title}
                          </p>
                          <span className="shrink-0 font-mono text-[11px] text-ink-400">
                            {formatRelativeTime(event.timestamp)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                          {event.description}
                        </p>
                        <p className="mt-1 text-[11px] font-medium text-ink-400">
                          {event.actor}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
