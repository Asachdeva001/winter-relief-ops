import { Menu, Plus, RefreshCw, Snowflake } from 'lucide-react';
import type { PageId } from '../../types/domain';
import { Button } from '../ui/Button';

const PAGE_META: Record<PageId, { title: string; subtitle: string }> = {
  overview: {
    title: 'Operations Overview',
    subtitle: 'Live snapshot of winter relief supply, shelter demand, and active dispatches.',
  },
  inventory: {
    title: 'Donation Inventory',
    subtitle: 'Manage blanket and jacket stock across community collection points.',
  },
  shelters: {
    title: 'Shelter Requirements',
    subtitle: 'Track nightly shelter needs, urgency tiers, and fulfillment progress.',
  },
  pickups: {
    title: 'Pickup Dispatches',
    subtitle: 'Coordinate bundle handoffs from collection hubs to receiving shelters.',
  },
  volunteers: {
    title: 'Volunteer Roster',
    subtitle: 'View responder availability, active pickup runs, and completed deliveries.',
  },
  activities: {
    title: 'Activity Feed',
    subtitle: 'Chronological audit trail of donations, requests, claims, and deliveries.',
  },
};

export function TopBar({
  activePage,
  onOpenMobileMenu,
  criticalCount,
  isCoordinator,
  loading,
  onRefresh,
  onQuickAddDonation,
  onNavigateShelters,
}: {
  activePage: PageId;
  onOpenMobileMenu: () => void;
  criticalCount: number;
  isCoordinator: boolean;
  loading: boolean;
  onRefresh: () => void;
  onQuickAddDonation: () => void;
  onNavigateShelters: () => void;
}) {
  const meta = PAGE_META[activePage];

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-linen-300/90 bg-linen-100/95 px-4 py-3.5 backdrop-blur-sm sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-linen-300 bg-white text-ink-700 hover:bg-linen-50 lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight text-ink-900 sm:text-xl">
            {meta.title}
          </h1>
          <p className="hidden truncate text-xs text-ink-500 sm:block">
            {meta.subtitle}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {criticalCount > 0 && (
          <button
            type="button"
            onClick={onNavigateShelters}
            className="hidden cursor-pointer items-center gap-1.5 rounded-full border border-amber-alert-200 bg-amber-alert-100 px-3 py-1.5 text-xs font-medium text-amber-alert-700 transition-colors hover:bg-[#f9e1ce] md:inline-flex"
          >
            <Snowflake className="h-3.5 w-3.5 text-amber-alert-600" />
            <span className="tabular-nums">{criticalCount}</span> critical{' '}
            {criticalCount === 1 ? 'shelter' : 'shelters'}
          </button>
        )}

        <Button
          variant="secondary"
          size="md"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh live data"
          title="Refresh from API"
          className="h-9 px-2.5"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>

        {isCoordinator && (
          <Button
            variant="primary"
            size="md"
            onClick={onQuickAddDonation}
            className="h-9"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Log Donation</span>
            <span className="sm:hidden">Log</span>
          </Button>
        )}
      </div>
    </header>
  );
}
