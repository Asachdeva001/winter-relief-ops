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
  validateAdjustStockInput,
  validateItemType,
  validateSafeIdParam,
} from '../lib/validation.js';
import { adjustStock } from '../services/inventoryService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'adjust-stock', requestId });

  try {
    const env = loadEnvConfig();
    const caller = extractCallerContext(event);
    const hubId = validateSafeIdParam(event.pathParameters?.hubId, 'hubId');
    const itemType = validateItemType(event.pathParameters?.itemType);
    const body = parseJsonBody(event);
    const idempotencyHeader = getHeader(event, 'idempotency-key');
    const input = validateAdjustStockInput(body, idempotencyHeader);

    const result = await adjustStock(
      getDocumentClient(),
      env,
      hubId,
      itemType,
      input,
      caller,
    );

    logger.info('Stock adjusted', {
      hubId,
      itemType,
      delta: input.delta,
      version: result.item.version,
      replayed: result.replayed,
    });

    return jsonResponse(
      200,
      { item: result.item, replayed: result.replayed },
      result.replayed ? { 'x-idempotent-replay': 'true' } : undefined,
    );
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Stock adjustment rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Stock adjustment failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
