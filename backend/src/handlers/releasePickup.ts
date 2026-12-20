import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import {
  assertCoordinatorOrVolunteer,
  isCoordinator,
} from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import {
  getPickupMetaById,
  getVolunteerByCognitoSub,
} from '../lib/repositories.js';
import { validatePickupIdParam } from '../lib/validation.js';
import { releasePickup } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'release-pickup', requestId });

  try {
    const env = loadEnvConfig();
    const caller = assertCoordinatorOrVolunteer(event);
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);
    const ddb = getDocumentClient();

    let actorCaller = caller;
    if (!isCoordinator(caller)) {
      const mapped = await getVolunteerByCognitoSub(
        ddb,
        env,
        caller.cognitoSub!,
      );
      if (!mapped) {
        throw new AppError(
          'NOT_FOUND',
          'No volunteer profile is linked to this authenticated account.',
        );
      }
      const existing = await getPickupMetaById(ddb, env, pickupId);
      if (!existing) {
        throw new AppError('NOT_FOUND', `Pickup ${pickupId} not found.`);
      }
      if (existing.assignedVolunteerId !== mapped.volunteerId) {
        throw new AppError(
          'FORBIDDEN',
          'Volunteers may only release their own assigned pickups.',
        );
      }
      actorCaller = { ...caller, actorName: mapped.name };
    }

    const result = await releasePickup(ddb, env, pickupId, actorCaller);

    logger.info('Pickup released', {
      pickupId,
      code: result.pickup.code,
      version: result.pickup.version,
      actorId: caller.actorId,
    });

    return jsonResponse(200, { pickup: result.pickup });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup release rejected', {
        code: err.code,
        statusCode: err.statusCode,
        reason: err.message,
      });
    } else {
      logger.error('Pickup release failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
