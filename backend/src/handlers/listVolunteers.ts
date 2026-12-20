import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { assertCoordinator } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { toPublicVolunteer } from '../services/volunteerService.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { validateAvailabilityParam } from '../lib/validation.js';
import { listVolunteers } from '../services/volunteerService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'list-volunteers', requestId });

  try {
    const env = loadEnvConfig();
    assertCoordinator(event);
    const availability = validateAvailabilityParam(
      event.queryStringParameters?.availability,
    );

    const items = await listVolunteers(getDocumentClient(), env, availability);
    return jsonResponse(200, { items: items.map(toPublicVolunteer) });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Volunteer query rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Volunteer query failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
