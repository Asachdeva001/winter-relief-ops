import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import { loadEnvConfig } from '../config/env.js';
import { assertCoordinator } from '../lib/auth.js';
import { getDocumentClient } from '../lib/dynamodb.js';
import { AppError } from '../lib/errors.js';
import { errorResponse, jsonResponse } from '../lib/http.js';
import { createLogger } from '../lib/logger.js';
import { validateDateParam } from '../lib/validation.js';
import { getDashboardSummary } from '../services/dashboardService.js';

export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> {
  const requestId = event.requestContext?.requestId;
  const logger = createLogger({ service: 'dashboard-summary', requestId });

  try {
    const env = loadEnvConfig();
    assertCoordinator(event);
    const activityDate = validateDateParam(
      event.queryStringParameters?.activityDate,
    );

    const summary = await getDashboardSummary(getDocumentClient(), env, {
      activityDate,
    });
    return jsonResponse(200, summary);
  } catch (err) {
    if (err instanceof AppError) {
      logger.warn('Dashboard summary rejected', {
        code: err.code,
        reason: err.message,
      });
    } else {
      logger.error('Dashboard summary failed', { error: err });
    }
    return errorResponse(err, requestId);
  }
}
