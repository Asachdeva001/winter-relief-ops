import type {
  APIGatewayProxyEventV2,
} from 'aws-lambda';
import { AppError } from './errors.js';

export type UserRole =
  | 'Admin'
  | 'Dispatcher'
  | 'HubCoordinator'
  | 'ShelterCoordinator'
  | 'Volunteer';

export interface CallerContext {
  isAuthenticated: boolean;
  actorId: string;
  actorName: string;
  cognitoSub?: string;
  roles: UserRole[];
}

interface JwtAuthorizerShape {
  authorizer?: {
    jwt?: {
      claims?: Record<string, unknown>;
    };
  };
}

const KNOWN_ROLES = new Set<UserRole>([
  'Admin',
  'Dispatcher',
  'HubCoordinator',
  'ShelterCoordinator',
  'Volunteer',
]);

function parseGroups(raw: unknown): UserRole[] {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw
          .replace(/^\[|\]$/g, '')
          .split(/[,\s]+/)
          .filter(Boolean)
      : [];
  return list.filter((g): g is UserRole => KNOWN_ROLES.has(g as UserRole));
}

/**
 * Extracts caller identity exclusively from verified API Gateway JWT claims.
 * Never trusts actorId, actorName, or roles from request bodies or query strings.
 *
 * Authentication (401) vs Authorization (403):
 * - When Cognito is attached in Phase 2D, API Gateway populates `requestContext.authorizer.jwt.claims`.
 * - Until then, `isAuthenticated` is `false`; endpoints requiring ownership/identity
 *   reject with 401 UNAUTHENTICATED rather than silently falling back to a body field.
 */
export function extractCallerContext(event: APIGatewayProxyEventV2): CallerContext {
  const ctx = event.requestContext as unknown as JwtAuthorizerShape | undefined;
  const claims = ctx?.authorizer?.jwt?.claims;

  if (!claims || typeof claims.sub !== 'string' || !claims.sub.trim()) {
    return {
      isAuthenticated: false,
      actorId: 'unauthenticated-dev',
      actorName: 'Unauthenticated Caller',
      roles: [],
    };
  }

  const sub = claims.sub.trim();
  const displayName =
    (typeof claims.name === 'string' && claims.name.trim()) ||
    (typeof claims.email === 'string' && claims.email.trim()) ||
    sub;

  return {
    isAuthenticated: true,
    actorId: sub,
    actorName: displayName,
    cognitoSub: sub,
    roles: parseGroups(claims['cognito:groups']),
  };
}

export function assertAuthenticated(caller: CallerContext): void {
  if (!caller.isAuthenticated || !caller.cognitoSub) {
    throw new AppError(
      'UNAUTHENTICATED',
      'Authentication required. Verified JWT claims are missing.',
    );
  }
}

export function isCoordinator(caller: CallerContext): boolean {
  return (
    caller.roles.includes('Admin') || caller.roles.includes('Dispatcher')
  );
}

export function assertCoordinator(caller: CallerContext): void {
  assertAuthenticated(caller);
  if (!isCoordinator(caller)) {
    throw new AppError(
      'FORBIDDEN',
      'Only Admin or Dispatcher roles are authorized to perform this action.',
    );
  }
}

/**
 * Ensures a volunteer may only update their own availability unless the caller
 * holds an Admin or Dispatcher role.
 */
export function assertSelfOrCoordinator(
  caller: CallerContext,
  targetVolunteerCognitoSub: string | undefined,
): void {
  assertAuthenticated(caller);
  if (isCoordinator(caller)) return;
  if (
    targetVolunteerCognitoSub &&
    caller.cognitoSub === targetVolunteerCognitoSub
  ) {
    return;
  }
  throw new AppError(
    'FORBIDDEN',
    'You are not authorized to modify another volunteer profile.',
  );
}
