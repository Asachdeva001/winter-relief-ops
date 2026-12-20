import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { extractCallerContext } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import {
  errorResponse,
  getHeader,
  jsonResponse,
  parseJsonBody,
} from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import {
  validatePickupIdParam,
  validatePickupStatusInput,
} from '../lib/validation.js';
import { transitionPickupStatus } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'update-pickup-status', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);
    const body = parseJsonBody(event);
    const idempotencyHeader = getHeader(event, 'idempotency-key');
    const input = validatePickupStatusInput(body, idempotencyHeader);

    const result = await transitionPickupStatus(
      getDocumentClient(),
      env,
      pickupId,
      input.status,
      caller,
      { idempotencyKey: input.idempotencyKey },
    );

    logger.info('Pickup status transitioned', {
      pickupId,
      code: result.pickup.code,
      status: result.pickup.status,
      replayed: result.replayed,
    });

    return jsonResponse(
      200,
      { pickup: result.pickup, replayed: result.replayed },
      result.replayed ? { 'x-idempotent-replay': 'true' } : undefined,
    );
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup transition rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Pickup transition failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
