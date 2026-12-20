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
import { getVolunteerByCognitoSub } from '../lib/repositories.js';
import {
  validateLimitParam,
  validatePickupStatusParam,
} from '../lib/validation.js';
import { listPickups } from '../services/pickupService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'list-pickups', requestId });

  try {
    const env = loadEnvConfig();
    const caller = assertCoordinatorOrVolunteer(event);
    const q = event.queryStringParameters ?? {};
    const status = validatePickupStatusParam(q.status);
    const limit = validateLimitParam(q.limit, 25, 100);
    const cursor = Object.prototype.hasOwnProperty.call(q, 'cursor')
      ? q.cursor
      : undefined;
    const ddb = getDocumentClient();

    if (isCoordinator(caller)) {
      const page = await listPickups(ddb, env, {
        isCoordinator: true,
        status,
        limit,
        cursor,
      });
      return jsonResponse(200, page);
    }

    // Volunteer: derive identity strictly from verified Cognito `sub`.
    const mapped = await getVolunteerByCognitoSub(ddb, env, caller.cognitoSub!);
    if (!mapped) {
      throw new AppError(
        'NOT_FOUND',
        'No volunteer profile is linked to this authenticated account.',
      );
    }

    const page = await listPickups(ddb, env, {
      isCoordinator: false,
      volunteerId: mapped.volunteerId,
      status,
      limit,
      cursor,
    });
    return jsonResponse(200, page);
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Pickup list rejected', {
        code: err.code,
        statusCode: err.statusCode,
        reason: err.message,
      });
    } else {
      logger.error('Pickup list failed unexpectedly', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
