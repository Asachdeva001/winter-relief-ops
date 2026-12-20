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
import { validateCreatePickupInput } from '../lib/validation.js';
import { createPickup } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'create-pickup', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const body = parseJsonBody(event);
    const idempotencyHeader = getHeader(event, 'idempotency-key');
    const input = validateCreatePickupInput(body, idempotencyHeader);

    const ddb = getDocumentClient();
    const result = await createPickup(ddb, env, input, {
      actorId: caller.actorId,
      actorName: caller.actorName,
    });

    logger.info(
      result.replayed ? 'Replayed idempotent pickup creation' : 'Created pickup',
      {
        pickupId: result.pickup.pickupId,
        code: result.pickup.code,
        inventoryId: result.pickup.inventoryId,
        shelterId: result.pickup.shelterId,
        unitCount: result.pickup.unitCount,
        replayed: result.replayed,
      },
    );

    return jsonResponse(
      result.replayed ? 200 : 201,
      { pickup: result.pickup, replayed: result.replayed },
      result.replayed ? { 'x-idempotent-replay': 'true' } : undefined,
    );
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup creation rejected', {
        code: err.code,
        statusCode: err.statusCode,
        reason: err.message,
      });
    } else {
      logger.error('Pickup creation failed unexpectedly', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
