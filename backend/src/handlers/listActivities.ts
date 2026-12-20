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
  validateDateParam,
  validateEntityTypeParam,
  validateLimitParam,
  validateSafeIdParam,
} from '../lib/validation.js';
import { listActivities } from '../services/activityService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'list-activities', requestId });

  try {
    const env = loadEnvConfig();
    assertCoordinatorOrVolunteer(event);
    const q = event.queryStringParameters ?? {};
    const date = validateDateParam(q.date);
    const entityType = validateEntityTypeParam(q.entityType);
    const entityId = q.entityId
      ? validateSafeIdParam(q.entityId, 'entityId')
      : undefined;
    const limit = validateLimitParam(q.limit, 20, 100);
    const cursor = Object.prototype.hasOwnProperty.call(q, 'cursor')
      ? q.cursor
      : undefined;

    if ((entityType && !entityId) || (!entityType && entityId)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Provide both entityType and entityId when filtering by entity.',
      );
    }

    const page = await listActivities(getDocumentClient(), env, {
      date,
      entityType,
      entityId,
      limit,
      cursor,
    });

    return jsonResponse(200, page);
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Activities query rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Activities query failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
