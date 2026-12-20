import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { assertCoordinatorOrVolunteer } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import {
  getVolunteerMe,
  toPublicVolunteer,
} from '../services/volunteerService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'get-volunteer-me', requestId });

  try {
    const env = loadEnvConfig();
    const caller = assertCoordinatorOrVolunteer(event);

    const result = await getVolunteerMe(
      getDocumentClient(),
      env,
      caller.cognitoSub!,
    );
    return jsonResponse(200, {
      volunteer: toPublicVolunteer(result.volunteer),
      activePickups: result.activePickups,
    });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Volunteer self lookup rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Volunteer self lookup failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
