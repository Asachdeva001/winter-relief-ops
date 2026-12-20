import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import {
  assertAuthenticated,
  assertSelfOrCoordinator,
  extractCallerContext,
} from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { getVolunteerById } from '../lib/repositories.js';
import {
  validateSafeIdParam,
  validateUpdateVolunteerAvailabilityInput,
} from '../lib/validation.js';
import {
  toPublicVolunteer,
  updateVolunteerAvailability,
} from '../services/volunteerService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({
    service: 'update-volunteer-availability',
    requestId,
  });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    // Strict authentication (401) before looking up target volunteer.
    assertAuthenticated(caller);

    const volunteerId = validateSafeIdParam(
      event.pathParameters?.volunteerId,
      'volunteerId',
    );
    const body = parseJsonBody(event);
    const input = validateUpdateVolunteerAvailabilityInput(body);

    const ddb = getDocumentClient();
    const target = await getVolunteerById(ddb, env, volunteerId);
    if (!target) {
      throw new AppError('NOT_FOUND', `Volunteer ${volunteerId} not found.`);
    }

    // Strict authorization (403): volunteer may only change their own availability
    // unless caller holds Admin or Dispatcher role.
    assertSelfOrCoordinator(caller, target.cognitoSub);

    const actorCaller =
      caller.cognitoSub && caller.cognitoSub === target.cognitoSub
        ? { ...caller, actorName: target.name }
        : caller;

    const volunteer = await updateVolunteerAvailability(
      ddb,
      env,
      volunteerId,
      input.availability,
      input.expectedVersion,
      actorCaller,
    );

    logger.info('Volunteer availability updated', {
      volunteerId,
      availability: volunteer.availability,
      version: volunteer.version,
    });

    return jsonResponse(200, { volunteer: toPublicVolunteer(volunteer) });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Availability update rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Availability update failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
