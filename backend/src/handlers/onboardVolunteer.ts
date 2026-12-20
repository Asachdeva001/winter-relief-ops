import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { assertVolunteer } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { validateOnboardVolunteerInput } from '../lib/validation.js';
import { onboardVolunteer } from '../services/volunteerService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'onboard-volunteer', requestId });

  try {
    const env = loadEnvConfig();
    // Strictly requires verified JWT AND Volunteer role (no Coordinator, missing, unknown, or conflicting groups).
    const caller = assertVolunteer(event);
    const body = parseJsonBody(event);
    // Ignores any role, cognitoSub, volunteerId, email, actorId, actorName, or workload fields in body.
    const input = validateOnboardVolunteerInput(body);

    const result = await onboardVolunteer(
      getDocumentClient(),
      env,
      input,
      caller,
    );

    logger.info(
      result.created
        ? 'Onboarded new volunteer profile'
        : 'Returned existing volunteer profile on repeated onboarding',
      {
        volunteerId: result.volunteer.volunteerId,
        created: result.created,
      },
    );

    return jsonResponse(result.created ? 201 : 200, {
      volunteer: result.volunteer,
      created: result.created,
    });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Volunteer onboarding rejected', {
        code: err.code,
        statusCode: err.statusCode,
        reason: err.message,
      });
    } else {
      logger.error('Volunteer onboarding failed unexpectedly', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
