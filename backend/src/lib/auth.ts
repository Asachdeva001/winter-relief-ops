import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { AppError } from './errors.js';

export type UserRole = 'Coordinator' | 'Volunteer';

export interface CallerContext {
  isAuthenticated: boolean;
  actorId: string;
  actorName: string;
  cognitoSub?: string;
  email?: string;
  roles: UserRole[];
  hasRoleConflict: boolean;
}

interface JwtAuthorizerShape {
  authorizer?: {
    jwt?: {
      claims?: Record<string, unknown>;
    };
  };
}

const KNOWN_ROLES = new Set<UserRole>(['Coordinator', 'Volunteer']);

/**
 * Parses Cognito `cognito:groups` strictly against known roles.
 * Unknown groups or missing group claims yield an empty array (fail-closed).
 */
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
  const matched = new Set<UserRole>();
  for (const item of list) {
    if (KNOWN_ROLES.has(item as UserRole)) {
      matched.add(item as UserRole);
    }
  }
  return Array.from(matched);
}

const EMAIL_LIKE_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;

function safeRoleLabel(roles: UserRole[], hasRoleConflict: boolean): string {
  if (!hasRoleConflict && roles.includes('Coordinator')) {
    return 'Operations Coordinator';
  }
  if (!hasRoleConflict && roles.includes('Volunteer')) {
    return 'Volunteer';
  }
  return 'Authenticated User';
}

/**
 * Extracts caller identity exclusively from API Gateway's verified JWT authorizer claims.
 * Never trusts actorId, actorName, role, or identity headers supplied by the client.
 * Never uses email or Cognito `sub` as `actorName` to prevent PII exposure in activity logs.
 */
export function extractCallerContext(
  event: APIGatewayProxyEventV2,
): CallerContext {
  const ctx = event.requestContext as unknown as JwtAuthorizerShape | undefined;
  const claims = ctx?.authorizer?.jwt?.claims;

  if (!claims || typeof claims.sub !== 'string' || !claims.sub.trim()) {
    return {
      isAuthenticated: false,
      actorId: 'unauthenticated',
      actorName: 'Unauthenticated Caller',
      roles: [],
      hasRoleConflict: false,
    };
  }

  const sub = claims.sub.trim();
  const email =
    typeof claims.email === 'string' && claims.email.trim()
      ? claims.email.trim()
      : undefined;
  const roles = parseGroups(claims['cognito:groups']);
  const hasRoleConflict =
    roles.includes('Coordinator') && roles.includes('Volunteer');
  const rawName = typeof claims.name === 'string' ? claims.name.trim() : '';
  const displayName =
    rawName && !EMAIL_LIKE_PATTERN.test(rawName)
      ? rawName
      : safeRoleLabel(roles, hasRoleConflict);

  return {
    isAuthenticated: true,
    actorId: sub,
    actorName: displayName,
    cognitoSub: sub,
    ...(email ? { email } : {}),
    roles,
    hasRoleConflict,
  };
}

function resolveCaller(
  input: APIGatewayProxyEventV2 | CallerContext,
): CallerContext {
  if ('isAuthenticated' in input && 'roles' in input) {
    return input;
  }
  return extractCallerContext(input);
}

function assertNoRoleConflict(caller: CallerContext): void {
  if (caller.hasRoleConflict) {
    throw new AppError(
      'FORBIDDEN',
      'Conflicting role membership detected (Coordinator and Volunteer). Access is denied until administratively corrected.',
    );
  }
}

export function isCoordinator(caller: CallerContext): boolean {
  return (
    caller.isAuthenticated &&
    !caller.hasRoleConflict &&
    caller.roles.includes('Coordinator')
  );
}

export function isVolunteer(caller: CallerContext): boolean {
  return (
    caller.isAuthenticated &&
    !caller.hasRoleConflict &&
    caller.roles.includes('Volunteer')
  );
}

export function assertAuthenticated(
  input: APIGatewayProxyEventV2 | CallerContext,
): CallerContext {
  const caller = resolveCaller(input);
  if (!caller.isAuthenticated || !caller.cognitoSub) {
    throw new AppError(
      'UNAUTHENTICATED',
      'Authentication required. Missing verified identity.',
    );
  }
  assertNoRoleConflict(caller);
  return caller;
}

export function assertCoordinator(
  input: APIGatewayProxyEventV2 | CallerContext,
): CallerContext {
  const caller = assertAuthenticated(input);
  if (!isCoordinator(caller)) {
    throw new AppError(
      'FORBIDDEN',
      'Coordinator role is required to perform this action.',
    );
  }
  return caller;
}

export function assertVolunteer(
  input: APIGatewayProxyEventV2 | CallerContext,
): CallerContext {
  const caller = assertAuthenticated(input);
  if (!isVolunteer(caller)) {
    throw new AppError(
      'FORBIDDEN',
      'Volunteer role is required to perform this action.',
    );
  }
  return caller;
}

export function assertCoordinatorOrVolunteer(
  input: APIGatewayProxyEventV2 | CallerContext,
): CallerContext {
  const caller = assertAuthenticated(input);
  if (!isCoordinator(caller) && !isVolunteer(caller)) {
    throw new AppError(
      'FORBIDDEN',
      'Coordinator or Volunteer role is required to access this resource.',
    );
  }
  return caller;
}

/**
 * Allows Coordinator access to any user's resource, or Volunteer access
 * strictly to their own resource (verified via Cognito sub).
 */
export function assertSelfOrCoordinator(
  input: APIGatewayProxyEventV2 | CallerContext,
  resourceOwnerCognitoSub: string | undefined,
): CallerContext {
  const caller = assertAuthenticated(input);
  if (isCoordinator(caller)) return caller;
  if (
    isVolunteer(caller) &&
    resourceOwnerCognitoSub &&
    caller.cognitoSub === resourceOwnerCognitoSub
  ) {
    return caller;
  }
  throw new AppError(
    'FORBIDDEN',
    'You are not authorized to access or modify another user resource.',
  );
}
