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
  validatePriorityParam,
  validateShelterStatusParam,
} from '../lib/validation.js';
import { listShelters } from '../services/shelterService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'list-shelters', requestId });

  try {
    const env = loadEnvConfig();
    assertCoordinatorOrVolunteer(event);
    const priority = validatePriorityParam(
      event.queryStringParameters?.priority,
    );
    const status = validateShelterStatusParam(
      event.queryStringParameters?.status,
    );
    const district = event.queryStringParameters?.district?.trim() || undefined;

    const items = await listShelters(getDocumentClient(), env, {
      priority,
      status,
      district,
    });

    return jsonResponse(200, { items });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Shelter query rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Shelter query failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
