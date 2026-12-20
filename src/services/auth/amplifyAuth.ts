import { Amplify } from 'aws-amplify';
import {
  fetchAuthSession,
  signInWithRedirect,
  signOut as amplifySignOut,
} from 'aws-amplify/auth';
import type { AppEnvConfig } from '../../config/env';

export type UserRole = 'Coordinator' | 'Volunteer';

export interface AuthenticatedUser {
  sub: string;
  email: string;
  name: string;
  roles: UserRole[];
  hasRoleConflict: boolean;
  primaryRole: UserRole | null;
}

const KNOWN_ROLES = new Set<UserRole>(['Coordinator', 'Volunteer']);

let configuredForPool: string | null = null;

/**
 * Strictly parses Cognito `cognito:groups` from a verified ID token payload.
 * Mirrors backend fail-closed rules: missing, unknown, or conflicting groups
 * grant zero privileges.
 */
export function parseRoleClaims(raw: unknown): {
  roles: UserRole[];
  hasRoleConflict: boolean;
  primaryRole: UserRole | null;
} {
  const list = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw
          .replace(/^\[|\]$/g, '')
          .split(/[,\s]+/)
          .filter(Boolean)
      : [];

  const matched = new Set<UserRole>();
  for (const item of list) {
    if (KNOWN_ROLES.has(item as UserRole)) {
      matched.add(item as UserRole);
    }
  }

  const roles = Array.from(matched);
  const hasRoleConflict =
    roles.includes('Coordinator') && roles.includes('Volunteer');

  return {
    roles,
    hasRoleConflict,
    primaryRole: hasRoleConflict ? null : (roles[0] ?? null),
  };
}

export function configureAmplifyAuth(env: AppEnvConfig): boolean {
  if (!env.isConfigured) return false;
  const key = `${env.cognitoUserPoolId}:${env.cognitoUserPoolClientId}`;
  if (configuredForPool === key) return true;

  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: env.cognitoUserPoolId,
        userPoolClientId: env.cognitoUserPoolClientId,
        loginWith: {
          oauth: {
            domain: env.cognitoDomain,
            scopes: ['openid', 'email', 'profile'],
            redirectSignIn: [env.cognitoRedirectSignIn],
            redirectSignOut: [env.cognitoRedirectSignOut],
            responseType: 'code', // Authorization Code Grant with PKCE only
          },
        },
      },
    },
  });

  configuredForPool = key;
  return true;
}

export async function getCurrentSessionUser(): Promise<AuthenticatedUser | null> {
  const session = await fetchAuthSession();
  const idToken = session.tokens?.idToken;
  if (!idToken) return null;

  const payload = idToken.payload;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub) return null;

  const email = typeof payload.email === 'string' ? payload.email : '';
  const name =
    (typeof payload.name === 'string' && payload.name.trim()) || email || sub;

  const roleInfo = parseRoleClaims(payload['cognito:groups']);

  return {
    sub,
    email,
    name,
    roles: roleInfo.roles,
    hasRoleConflict: roleInfo.hasRoleConflict,
    primaryRole: roleInfo.primaryRole,
  };
}

/**
 * Retrieves the ID token (which carries `sub`, `email`, and `cognito:groups`
 * expected by the API Gateway HTTP API JWT authorizer). Amplify automatically
 * refreshes expired tokens using its managed session storage.
 */
export async function getBearerToken(
  forceRefresh = false,
): Promise<string | null> {
  const session = await fetchAuthSession({ forceRefresh });
  return session.tokens?.idToken?.toString() ?? null;
}

export async function startHostedUiSignIn(): Promise<void> {
  await signInWithRedirect();
}

export async function signOutFromCognito(): Promise<void> {
  await amplifySignOut({ global: false });
}
