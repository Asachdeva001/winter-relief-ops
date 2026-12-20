import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { extractCallerContext } from '../lib/auth.js';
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
    const caller = extractCallerContext(event);
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);
    const body = parseJsonBody(event);
    const parsed = validateClaimPickupInput(body);

    const ddb = getDocumentClient();
    // Never trust actorId / actorName from request bodies; derive from verified JWT context.
    const result = await claimPickup(ddb, env, pickupId, {
      volunteerId: parsed.volunteerId,
      ...(caller.isAuthenticated
        ? { actorId: caller.actorId, actorName: caller.actorName }
        : {}),
    });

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
