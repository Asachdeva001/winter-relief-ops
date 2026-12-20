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
import { validateCreateShelterInput } from '../lib/validation.js';
import { createShelter } from '../services/shelterService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'create-shelter', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const body = parseJsonBody(event);
    const idempotencyHeader = getHeader(event, 'idempotency-key');
    const input = validateCreateShelterInput(body, idempotencyHeader);

    const result = await createShelter(getDocumentClient(), env, input, caller);
    logger.info('Shelter request created', {
      shelterId: result.shelter.shelterId,
      priority: result.shelter.priority,
      replayed: result.replayed,
    });

    return jsonResponse(
      result.replayed ? 200 : 201,
      { shelter: result.shelter, replayed: result.replayed },
      result.replayed ? { 'x-idempotent-replay': 'true' } : undefined,
    );
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Shelter creation rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Shelter creation failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
