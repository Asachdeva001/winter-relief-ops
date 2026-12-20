import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import {
  validateClaimPickupInput,
  validatePickupIdParam,
} from '../lib/validation.js';
import { claimPickup } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'claim-pickup', requestId });

  try {
    const env = loadEnvConfig();
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);
    const body = parseJsonBody(event);
    const input = validateClaimPickupInput(body);

    const ddb = getDocumentClient();
    const result = await claimPickup(ddb, env, pickupId, input);

    logger.info('Claimed pickup', {
      pickupId: result.pickup.pickupId,
      code: result.pickup.code,
      volunteerId: result.pickup.assignedVolunteerId,
    });

    return jsonResponse(200, { pickup: result.pickup });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup claim rejected', {
        code: err.code,
        statusCode: err.statusCode,
        reason: err.message,
      });
    } else {
      logger.error('Pickup claim failed unexpectedly', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
