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
import { validateItemType } from '../lib/validation.js';
import { listInventory } from '../services/inventoryService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'list-inventory', requestId });

  try {
    const env = loadEnvConfig();
    assertCoordinatorOrVolunteer(event);
    const district = event.queryStringParameters?.district?.trim() || undefined;
    const itemTypeRaw = event.queryStringParameters?.itemType?.trim();
    const itemType = itemTypeRaw ? validateItemType(itemTypeRaw) : undefined;

    const items = await listInventory(getDocumentClient(), env, {
      district,
      itemType,
    });

    return jsonResponse(200, { items });
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Inventory query rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Inventory query failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
