import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { extractCallerContext } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { validatePickupIdParam } from '../lib/validation.js';
import { releasePickup } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'release-pickup', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);

    const result = await releasePickup(
      getDocumentClient(),
      env,
      pickupId,
      caller,
    );

    logger.info('Pickup released', {
      pickupId,
      code: result.pickup.code,
      version: result.pickup.version,
    });

    return jsonResponse(200, { pickup: result.pickup });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup release rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Pickup release failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
