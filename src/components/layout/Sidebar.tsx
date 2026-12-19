import {
  Building2,
  LayoutDashboard,
  Package,
  RotateCcw,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type { DashboardMetrics, PageId } from '../../types/domain';

interface NavItem {
  id: PageId;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: (metrics: DashboardMetrics) => { count: number; urgent?: boolean } | null;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'inventory', label: 'Inventory', icon: Package },
  {
    id: 'shelters',
    label: 'Shelters',
    icon: Building2,
    badge: (m) =>
      m.criticalShelterRequests > 0
        ? { count: m.criticalShelterRequests, urgent: true }
        : null,
  },
  {
    id: 'pickups',
    label: 'Pickups',
    icon: Truck,
    badge: (m) =>
      m.pendingPickups > 0 ? { count: m.pendingPickups, urgent: true } : null,
  },
  { id: 'volunteers', label: 'Volunteers', icon: Users },
];

export function Sidebar({
  activePage,
  onNavigate,
  metrics,
  mobileOpen,
  onCloseMobile,
  onResetDemo,
}: {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  metrics: DashboardMetrics;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onResetDemo: () => void;
}) {
  const handleSelect = (page: PageId) => {
    onNavigate(page);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#0e1d17]/50 backdrop-blur-[1px] lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col bg-forest-900 text-[#e7eee9] transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          <button
            type="button"
            onClick={() => handleSelect('overview')}
            className="flex cursor-pointer items-center gap-3 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-alert-600 text-white shadow-inner">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M4 17l4-4 4 4 8-8" />
                <path d="M4 11l4-4 4 4 4-4" />
              </svg>
            </div>
            <div>
              <div className="text-[15px] font-bold tracking-[0.04em] text-white">
                BLANKET RUN
              </div>
              <div className="text-[11px] font-medium text-[#9eb5a8]">
                Winter Relief Ops
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="cursor-pointer rounded-md p-1 text-[#9eb5a8] hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Primary">
          <div className="mb-2 px-3 text-[10px] font-semibold tracking-[0.12em] text-[#7f9c8d] uppercase">
            Coordination
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            const badge = item.badge?.(metrics);

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`group flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-forest-700 text-white shadow-[inset_3px_0_0_#e06d22]'
                    : 'text-[#c2d4c9] hover:bg-white/8 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`h-[18px] w-[18px] ${
                      isActive
                        ? 'text-white'
                        : 'text-[#8ca999] group-hover:text-white'
                    }`}
                  />
                  {item.label}
                </span>
                {badge && (
                  <span
                    className={`tabular-nums inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                      badge.urgent
                        ? 'bg-amber-alert-600 text-white'
                        : 'bg-white/15 text-white'
                    }`}
                  >
                    {badge.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Shift / Phase Status */}
        <div className="border-t border-white/10 p-4 space-y-3">
          <div className="rounded-lg border border-white/10 bg-forest-950/60 p-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-alert-200 uppercase tracking-wider">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-alert-500" />
                Cold-Snap Mode
              </span>
              <span className="font-mono text-[11px] text-[#9eb5a8]">-6°C</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#a8beb2]">
              {metrics.availableVolunteers} volunteers ready across 5 hubs.
              Overnight priority active.
            </p>
          </div>

          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-[10px] tracking-wider text-[#7f9c8d] uppercase">
              Phase 1 · Mock Data
            </span>
            <button
              type="button"
              onClick={onResetDemo}
              title="Reset mock dataset"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-[#9eb5a8] transition-colors hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
