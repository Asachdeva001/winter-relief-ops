import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Package,
  Truck,
  UserCheck,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Card, CardHeader } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorPanel, LoadingPanel } from '../components/ui/StateBanner';
import { useOperations } from '../context/useOperations';
import type { ActivityType } from '../types/domain';
import { formatRelativeTime } from '../utils/time';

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

export function ActivitiesPage() {
  const {
    state,
    loading,
    error,
    refreshAll,
    activityDateFilter,
    setActivityDateFilter,
    activitiesNextCursor,
    loadMoreActivities,
  } = useOperations();

  if (loading && state.activities.length === 0) {
    return <LoadingPanel label="Loading activity audit trail..." />;
  }

  if (error) {
    return (
      <ErrorPanel
        title="Unable to load activities"
        message={error}
        onRetry={refreshAll}
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Audit Trail"
          subtitle="Reverse-chronological records partitioned by UTC calendar day."
          action={
            <label className="inline-flex items-center gap-2 text-xs font-medium text-ink-600">
              <Calendar className="h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              <span className="whitespace-nowrap">Date (UTC)</span>
              <input
                type="date"
                aria-label="Filter activities by UTC date"
                value={activityDateFilter}
                onChange={(e) => setActivityDateFilter(e.target.value)}
                className="h-8 rounded-md border border-linen-300 bg-linen-50 px-2 text-xs font-medium text-ink-900 focus:border-forest-800 focus:outline-none"
              />
            </label>
          }
        />

        {state.activities.length === 0 ? (
          <EmptyState
            title="No activities recorded for this date"
            description="Choose another date or perform an operational action to see new events."
          />
        ) : (
          <div className="divide-y divide-linen-200">
            {state.activities.map((event) => {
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
            })}
          </div>
        )}

        {activitiesNextCursor && (
          <div className="flex justify-center border-t border-linen-200 bg-linen-50/70 px-5 py-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadMoreActivities()}
            >
              Load more events
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
