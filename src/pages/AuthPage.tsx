import { AlertTriangle, LogIn, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '../components/ui/Button';
import type { AuthStatus } from '../context/useAuth';

export function AuthPage({
  status,
  errorMessage,
  missingEnvKeys,
  onSignIn,
  onRetry,
  onSignOut,
  accessDeniedReason,
}: {
  status: AuthStatus;
  errorMessage: string | null;
  missingEnvKeys?: string[];
  onSignIn: () => void;
  onRetry: () => void;
  onSignOut?: () => void;
  accessDeniedReason?: string | null;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-linen-100 px-4 py-12 text-ink-900">
      <div className="w-full max-w-md rounded-2xl border border-linen-300 bg-white p-8 shadow-[0_6px_24px_rgba(19,38,30,0.06)]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-forest-900 text-white">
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
            <div className="text-base font-bold tracking-[0.04em] text-forest-900">
              BLANKET RUN
            </div>
            <div className="text-xs font-medium text-ink-500">
              Winter Relief Coordination Platform
            </div>
          </div>
        </div>

        {status === 'initializing' && (
          <div className="mt-8 space-y-3 text-center">
            <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-linen-300 border-t-forest-800" />
            <p className="text-sm font-medium text-ink-700">
              Restoring secure session...
            </p>
          </div>
        )}

        {status === 'unconfigured' && (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-alert-200 bg-amber-alert-50 p-3.5 text-xs text-amber-alert-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">AWS environment not configured</p>
                <p className="mt-1 leading-relaxed">
                  Populate the required Vite variables in <code>.env</code>{' '}
                  (see <code>.env.example</code>) from your deployed backend
                  stack outputs to enable Cognito sign-in and live API access.
                </p>
              </div>
            </div>

            {missingEnvKeys && missingEnvKeys.length > 0 && (
              <div className="rounded-lg border border-linen-200 bg-linen-50 p-3">
                <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
                  Missing Variables
                </div>
                <ul className="space-y-1 font-mono text-xs text-ink-700">
                  {missingEnvKeys.map((key) => (
                    <li key={key}>• {key}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {accessDeniedReason && (
          <div className="mt-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-alert-200 bg-amber-alert-50 p-3.5 text-xs text-amber-alert-700">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">Access Restricted</p>
                <p className="mt-1 leading-relaxed">{accessDeniedReason}</p>
              </div>
            </div>
            {onSignOut && (
              <Button variant="secondary" className="w-full" onClick={onSignOut}>
                Sign out
              </Button>
            )}
          </div>
        )}

        {!accessDeniedReason &&
          (status === 'unauthenticated' ||
            status === 'expired' ||
            status === 'error') && (
            <div className="mt-6 space-y-4">
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-ink-900">
                  {status === 'expired'
                    ? 'Session expired'
                    : status === 'error'
                      ? 'Authentication issue'
                      : 'Sign in to coordinate relief'}
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-ink-500">
                  Access is protected by Amazon Cognito (Authorization Code +
                  PKCE). Volunteers and Coordinators sign in with their verified
                  email.
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-alert-200 bg-amber-alert-50 px-3 py-2.5 text-xs font-medium text-amber-alert-700"
                >
                  {errorMessage}
                </div>
              )}

              <Button
                variant="primary"
                className="w-full justify-center"
                onClick={onSignIn}
              >
                <LogIn className="h-4 w-4" />
                Sign in with Cognito
              </Button>

              {status === 'error' && (
                <Button
                  variant="secondary"
                  className="w-full justify-center"
                  onClick={onRetry}
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry session check
                </Button>
              )}
            </div>
          )}
      </div>
    </div>
  );
}
