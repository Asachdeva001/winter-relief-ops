import { useState } from 'react';
import { AddDonationModal } from './components/features/AddDonationModal';
import { ToastBanner } from './components/features/ToastBanner';
import { AppShell } from './components/layout/AppShell';
import { AuthProvider } from './context/AuthContext';
import { OperationsProvider } from './context/OperationsContext';
import { useAuth } from './context/useAuth';
import { useOperations } from './context/useOperations';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { AuthPage } from './pages/AuthPage';
import { InventoryPage } from './pages/InventoryPage';
import { OverviewPage } from './pages/OverviewPage';
import { PickupsPage } from './pages/PickupsPage';
import { SheltersPage } from './pages/SheltersPage';
import { VolunteerOnboardingPage } from './pages/VolunteerOnboardingPage';
import { VolunteersPage } from './pages/VolunteersPage';
import type { PageId } from './types/domain';

function BlanketRunWorkspace() {
  const { user, signOut } = useAuth();
  const {
    state,
    metrics,
    role,
    isCoordinator,
    needsOnboarding,
    loading,
    mutating,
    toast,
    dismissToast,
    refreshAll,
    addDonation,
    onboardVolunteer,
  } = useOperations();

  const [manualPage, setManualPage] = useState<PageId | null>(null);
  const [showAddDonation, setShowAddDonation] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  const defaultPage: PageId = isCoordinator ? 'overview' : 'pickups';
  const activePage: PageId =
    manualPage && !(manualPage === 'overview' && !isCoordinator)
      ? manualPage
      : defaultPage;

  if (needsOnboarding && user) {
    return (
      <>
        <VolunteerOnboardingPage
          email={user.email}
          submitting={mutating}
          errorMessage={onboardingError}
          onSignOut={() => void signOut()}
          onSubmit={async (payload) => {
            setOnboardingError(null);
            const result = await onboardVolunteer(payload);
            if (!result.ok) {
              setOnboardingError(result.message);
            }
          }}
        />
        <ToastBanner toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <AppShell
        activePage={activePage}
        onNavigate={setManualPage}
        metrics={metrics}
        role={role}
        userName={user?.name ?? 'User'}
        loading={loading}
        onRefresh={() => void refreshAll()}
        onQuickAddDonation={() => setShowAddDonation(true)}
        onSignOut={() => void signOut()}
      >
        {activePage === 'overview' && isCoordinator && (
          <OverviewPage onNavigate={setManualPage} />
        )}
        {activePage === 'inventory' && (
          <InventoryPage onOpenAddDonation={() => setShowAddDonation(true)} />
        )}
        {activePage === 'shelters' && <SheltersPage />}
        {activePage === 'pickups' && <PickupsPage />}
        {activePage === 'volunteers' && (
          <VolunteersPage onNavigate={setManualPage} />
        )}
        {activePage === 'activities' && <ActivitiesPage />}
      </AppShell>

      {isCoordinator && (
        <AddDonationModal
          open={showAddDonation}
          onClose={() => setShowAddDonation(false)}
          existingInventory={state.inventory}
          onSubmit={addDonation}
        />
      )}

      <ToastBanner toast={toast} onDismiss={dismissToast} />
    </>
  );
}

function AuthGate() {
  const { status, user, errorMessage, env, signIn, retrySession, signOut } =
    useAuth();

  if (status !== 'authenticated' || !user) {
    return (
      <AuthPage
        status={status}
        errorMessage={errorMessage}
        missingEnvKeys={env.missingKeys}
        onSignIn={() => void signIn()}
        onRetry={() => void retrySession()}
      />
    );
  }

  if (user.hasRoleConflict) {
    return (
      <AuthPage
        status="error"
        errorMessage={null}
        accessDeniedReason="Conflicting role membership detected (both Coordinator and Volunteer). Access is blocked until corrected by an administrator."
        onSignIn={() => void signIn()}
        onRetry={() => void retrySession()}
        onSignOut={() => void signOut()}
      />
    );
  }

  if (!user.primaryRole) {
    return (
      <AuthPage
        status="error"
        errorMessage={null}
        accessDeniedReason="Your account does not yet have an authorized Blanket Run role (Coordinator or Volunteer). Please confirm your email or contact an administrator."
        onSignIn={() => void signIn()}
        onRetry={() => void retrySession()}
        onSignOut={() => void signOut()}
      />
    );
  }

  return (
    <OperationsProvider>
      <BlanketRunWorkspace />
    </OperationsProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}
