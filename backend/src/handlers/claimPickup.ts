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
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { getVolunteerByCognitoSub } from '../lib/repositories.js';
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
    const caller = assertCoordinatorOrVolunteer(event);
    const pickupId = validatePickupIdParam(event.pathParameters?.pickupId);
    const ddb = getDocumentClient();

    let targetVolunteerId: string;
    let actorName = caller.actorName;
    if (isCoordinator(caller)) {
      const body = parseJsonBody(event);
      const parsed = validateClaimPickupInput(body);
      targetVolunteerId = parsed.volunteerId;
    } else {
      // Volunteers derive identity strictly from verified Cognito `sub`.
      // Never accept a caller-supplied volunteerId as proof of ownership.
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

      if (event.body) {
        const parsed = validateClaimPickupInput(parseJsonBody(event));
        if (parsed.volunteerId !== mapped.volunteerId) {
          throw new AppError(
            'FORBIDDEN',
            'Volunteers may only claim pickups for their own profile.',
          );
        }
      }
      targetVolunteerId = mapped.volunteerId;
      actorName = mapped.name;
    }

    const result = await claimPickup(ddb, env, pickupId, {
      volunteerId: targetVolunteerId,
      actorId: caller.actorId,
      actorName,
    });

    logger.info('Claimed pickup', {
      pickupId: result.pickup.pickupId,
      code: result.pickup.code,
      volunteerId: result.pickup.assignedVolunteerId,
      actorId: caller.actorId,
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
