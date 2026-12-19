import { useState } from 'react';
import { AddDonationModal } from './components/features/AddDonationModal';
import { ToastBanner } from './components/features/ToastBanner';
import { AppShell } from './components/layout/AppShell';
import { OperationsProvider } from './context/OperationsContext';
import { useOperations } from './context/useOperations';
import { InventoryPage } from './pages/InventoryPage';
import { OverviewPage } from './pages/OverviewPage';
import { PickupsPage } from './pages/PickupsPage';
import { SheltersPage } from './pages/SheltersPage';
import { VolunteersPage } from './pages/VolunteersPage';
import type { PageId } from './types/domain';

function BlanketRunWorkspace() {
  const { state, metrics, toast, dismissToast, addDonation, resetDemoData } =
    useOperations();
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [showAddDonation, setShowAddDonation] = useState(false);

  return (
    <>
      <AppShell
        activePage={activePage}
        onNavigate={setActivePage}
        metrics={metrics}
        onQuickAddDonation={() => setShowAddDonation(true)}
        onResetDemo={resetDemoData}
      >
        {activePage === 'overview' && (
          <OverviewPage onNavigate={setActivePage} />
        )}
        {activePage === 'inventory' && (
          <InventoryPage onOpenAddDonation={() => setShowAddDonation(true)} />
        )}
        {activePage === 'shelters' && <SheltersPage />}
        {activePage === 'pickups' && <PickupsPage />}
        {activePage === 'volunteers' && (
          <VolunteersPage onNavigate={setActivePage} />
        )}
      </AppShell>

      <AddDonationModal
        open={showAddDonation}
        onClose={() => setShowAddDonation(false)}
        existingInventory={state.inventory}
        onSubmit={addDonation}
      />

      <ToastBanner toast={toast} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <OperationsProvider>
      <BlanketRunWorkspace />
    </OperationsProvider>
  );
}
