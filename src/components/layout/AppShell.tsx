import { useState, type ReactNode } from 'react';
import type { DashboardMetrics, PageId } from '../../types/domain';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell({
  activePage,
  onNavigate,
  metrics,
  onQuickAddDonation,
  onResetDemo,
  children,
}: {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  metrics: DashboardMetrics;
  onQuickAddDonation: () => void;
  onResetDemo: () => void;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-linen-100 text-ink-900">
      <Sidebar
        activePage={activePage}
        onNavigate={onNavigate}
        metrics={metrics}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onResetDemo={onResetDemo}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activePage={activePage}
          onOpenMobileMenu={() => setMobileOpen(true)}
          criticalCount={metrics.criticalShelterRequests}
          onQuickAddDonation={onQuickAddDonation}
          onNavigateShelters={() => onNavigate('shelters')}
        />

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
