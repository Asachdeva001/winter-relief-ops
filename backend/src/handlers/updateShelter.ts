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
  validateSafeIdParam,
  validateUpdateShelterInput,
} from '../lib/validation.js';
import { updateShelter } from '../services/shelterService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'update-shelter', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const shelterId = validateSafeIdParam(
      event.pathParameters?.shelterId,
      'shelterId',
    );
    const body = parseJsonBody(event);
    const input = validateUpdateShelterInput(body);

    const shelter = await updateShelter(
      getDocumentClient(),
      env,
      shelterId,
      input,
      caller,
    );

    logger.info('Shelter updated', {
      shelterId,
      status: shelter.status,
      version: shelter.version,
    });

    return jsonResponse(200, { shelter });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Shelter update rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Shelter update failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
