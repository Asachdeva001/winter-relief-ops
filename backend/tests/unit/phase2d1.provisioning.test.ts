import type {
  APIGatewayProxyEventV2,
  PostConfirmationTriggerEvent,
} from 'aws-lambda';
import { AdminAddUserToGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import { describe, expect, it, vi } from 'vitest';
import { assignDefaultVolunteerGroup } from '../../src/handlers/postConfirmation.js';
import {
  assertAuthenticated,
  assertCoordinator,
  assertCoordinatorOrVolunteer,
  assertSelfOrCoordinator,
  assertVolunteer,
  extractCallerContext,
  isCoordinator,
  isVolunteer,
} from '../../src/lib/auth.js';
import { validateOnboardVolunteerInput } from '../../src/lib/validation.js';

function makePostConfirmEvent(
  triggerSource: PostConfirmationTriggerEvent['triggerSource'],
  userAttributes: Record<string, string> = {},
): PostConfirmationTriggerEvent {
  return {
    version: '1',
    region: 'ap-south-1',
    userPoolId: 'ap-south-1_TestPool',
    userName: 'user-uuid-123',
    triggerSource,
    callerContext: { awsSdkVersion: '3', clientId: 'spa-client' },
    request: {
      userAttributes: {
        sub: 'sub-user-123',
        email: 'newvol@blanketrun.org',
        ...userAttributes,
      },
    },
    response: {},
  };
}

function makeJwtEvent(claims?: Record<string, unknown>): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'POST /volunteers/onboard',
    rawPath: '/volunteers/onboard',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '000000000000',
      apiId: 'api-p2d1',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'POST',
        path: '/volunteers/onboard',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-p2d1',
      routeKey: 'POST /volunteers/onboard',
      stage: 'test',
      time: '2026-12-20T12:20:00Z',
      timeEpoch: 0,
      ...(claims ? { authorizer: { jwt: { claims } } } : {}),
    } as APIGatewayProxyEventV2['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Phase 2D.1 — PostConfirmation Trigger (unit)', () => {
  it('assigns ONLY the Volunteer group on ConfirmSignUp and ignores spoofed attributes', async () => {
    const send = vi.fn().mockResolvedValue({});
    const event = makePostConfirmEvent('PostConfirmation_ConfirmSignUp', {
      'custom:role': 'Coordinator',
      role: 'Coordinator',
      group: 'Coordinator',
    });

    const returned = await assignDefaultVolunteerGroup(event, { send });
    expect(returned).toBe(event);
    expect(send).toHaveBeenCalledTimes(1);

    const cmd = send.mock.calls[0]![0];
    expect(cmd).toBeInstanceOf(AdminAddUserToGroupCommand);
    expect(cmd.input).toEqual({
      UserPoolId: 'ap-south-1_TestPool',
      Username: 'user-uuid-123',
      GroupName: 'Volunteer',
    });
  });

  it('handles Cognito retries idempotently without ever assigning Coordinator', async () => {
    const send = vi.fn().mockResolvedValue({});
    const event = makePostConfirmEvent('PostConfirmation_ConfirmSignUp');

    await assignDefaultVolunteerGroup(event, { send });
    await assignDefaultVolunteerGroup(event, { send });

    expect(send).toHaveBeenCalledTimes(2);
    for (const call of send.mock.calls) {
      expect(call[0].input.GroupName).toBe('Volunteer');
      expect(call[0].input.GroupName).not.toBe('Coordinator');
    }
  });

  it('skips non-signup triggers such as ConfirmForgotPassword', async () => {
    const send = vi.fn().mockResolvedValue({});
    const event = makePostConfirmEvent('PostConfirmation_ConfirmForgotPassword');

    await assignDefaultVolunteerGroup(event, { send });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Phase 2D.1 — Fail-Closed Role Conflict & Onboarding Validation (unit)', () => {
  it('denies ALL access when a user holds conflicting Coordinator and Volunteer groups', () => {
    const conflictEvent = makeJwtEvent({
      sub: 'sub-conflict',
      email: 'conflict@blanketrun.org',
      'cognito:groups': ['Coordinator', 'Volunteer'],
    });

    const caller = extractCallerContext(conflictEvent);
    expect(caller.hasRoleConflict).toBe(true);
    expect(isCoordinator(caller)).toBe(false);
    expect(isVolunteer(caller)).toBe(false);

    expect(() => assertAuthenticated(conflictEvent)).toThrowError(/Conflicting/);
    expect(() => assertCoordinator(conflictEvent)).toThrowError(/Conflicting/);
    expect(() => assertVolunteer(conflictEvent)).toThrowError(/Conflicting/);
    expect(() => assertCoordinatorOrVolunteer(conflictEvent)).toThrowError(
      /Conflicting/,
    );
    expect(() =>
      assertSelfOrCoordinator(conflictEvent, 'sub-conflict'),
    ).toThrowError(/Conflicting/);
  });

  it('drops spoofed identity, role, email, and workload fields from onboarding payload', () => {
    const validated = validateOnboardVolunteerInput({
      name: 'Maya Rao',
      phone: '(555) 111-2222',
      neighborhood: 'Central',
      vehicleType: 'SUV',
      // Spoofed fields must be ignored completely:
      role: 'Coordinator',
      cognitoSub: 'fake-sub',
      volunteerId: 'vol-custom',
      email: 'spoof@example.com',
      actorId: 'admin',
      actorName: 'Admin',
      availability: 'Available',
      activeAssignments: 99,
      completedDeliveries: 500,
    });

    expect(validated).toEqual({
      name: 'Maya Rao',
      phone: '(555) 111-2222',
      neighborhood: 'Central',
      vehicleType: 'SUV',
    });
  });
});
