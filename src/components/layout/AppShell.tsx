import { useState, type ReactNode } from 'react';
import type { UserRole } from '../../services/auth/amplifyAuth';
import type { DashboardMetrics, PageId } from '../../types/domain';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell({
  activePage,
  onNavigate,
  metrics,
  role,
  userName,
  loading,
  onRefresh,
  onQuickAddDonation,
  onSignOut,
  children,
}: {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  metrics: DashboardMetrics;
  role: UserRole;
  userName: string;
  loading: boolean;
  onRefresh: () => void;
  onQuickAddDonation: () => void;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-linen-100 text-ink-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:rounded-lg focus:bg-forest-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-2 focus:outline-offset-2 focus:outline-amber-alert-500"
      >
        Skip to main content
      </a>

      <Sidebar
        activePage={activePage}
        onNavigate={onNavigate}
        metrics={metrics}
        role={role}
        userName={userName}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onSignOut={onSignOut}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activePage={activePage}
          onOpenMobileMenu={() => setMobileOpen(true)}
          criticalCount={metrics.criticalShelterRequests}
          isCoordinator={role === 'Coordinator'}
          loading={loading}
          onRefresh={onRefresh}
          onQuickAddDonation={onQuickAddDonation}
          onNavigateShelters={() => onNavigate('shelters')}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
