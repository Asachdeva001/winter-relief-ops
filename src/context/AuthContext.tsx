import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { readAppEnv } from '../config/env';
import {
  configureAmplifyAuth,
  getBearerToken,
  getCurrentSessionUser,
  signOutFromCognito,
  startHostedUiSignIn,
  type AuthenticatedUser,
} from '../services/auth/amplifyAuth';
import { AuthContext, type AuthContextValue, type AuthStatus } from './useAuth';

export function AuthProvider({ children }: { children: ReactNode }) {
  const env = useMemo(() => readAppEnv(), []);
  const [status, setStatus] = useState<AuthStatus>(() =>
    env.isConfigured ? 'initializing' : 'unconfigured',
  );
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!env.isConfigured) {
      setStatus('unconfigured');
      return;
    }

    configureAmplifyAuth(env);

    // Check OAuth callback error parameters returned by Cognito Hosted UI.
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const oauthError = params.get('error_description') || params.get('error');
      if (oauthError) {
        setErrorMessage(oauthError);
        setUser(null);
        setStatus('error');
        return;
      }
    }

    try {
      const current = await getCurrentSessionUser();
      if (current) {
        setUser(current);
        setErrorMessage(null);
        setStatus('authenticated');
      } else {
        setUser(null);
        setErrorMessage(null);
        setStatus('unauthenticated');
      }
    } catch {
      setUser(null);
      setErrorMessage(
        'Could not restore your authentication session. Please sign in again.',
      );
      setStatus('error');
    }
  }, [env]);

  useEffect(() => {
    if (!env.isConfigured) return;
    let active = true;
    const run = async () => {
      await loadSession();
    };
    if (active) {
      void run();
    }
    return () => {
      active = false;
    };
  }, [env.isConfigured, loadSession]);

  const signIn = useCallback(async () => {
    if (!env.isConfigured) return;
    configureAmplifyAuth(env);
    setErrorMessage(null);
    try {
      await startHostedUiSignIn();
    } catch {
      setErrorMessage(
        'Unable to launch Cognito Hosted UI sign-in. Verify your Cognito domain and callback URLs.',
      );
      setStatus('error');
    }
  }, [env]);

  const signOut = useCallback(async () => {
    try {
      if (env.isConfigured) {
        await signOutFromCognito();
      }
    } finally {
      setUser(null);
      setErrorMessage(null);
      setStatus(env.isConfigured ? 'unauthenticated' : 'unconfigured');
    }
  }, [env]);

  const markSessionExpired = useCallback(() => {
    setUser(null);
    setErrorMessage('Your session has expired. Please sign in again.');
    setStatus('expired');
  }, []);

  const getToken = useCallback(async (): Promise<string | null> => {
    if (!env.isConfigured) return null;
    try {
      return await getBearerToken(false);
    } catch {
      return null;
    }
  }, [env]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      errorMessage,
      env,
      signIn,
      signOut,
      retrySession: loadSession,
      markSessionExpired,
      getToken,
    }),
    [
      status,
      user,
      errorMessage,
      env,
      signIn,
      signOut,
      loadSession,
      markSessionExpired,
      getToken,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
