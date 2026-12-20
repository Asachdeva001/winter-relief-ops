import { createContext, useContext } from 'react';
import type { AppEnvConfig } from '../config/env';
import type { AuthenticatedUser } from '../services/auth/amplifyAuth';

export type AuthStatus =
  | 'initializing'
  | 'unconfigured'
  | 'unauthenticated'
  | 'authenticated'
  | 'expired'
  | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthenticatedUser | null;
  errorMessage: string | null;
  env: AppEnvConfig;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  retrySession: () => Promise<void>;
  markSessionExpired: () => void;
  getToken: () => Promise<string | null>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
