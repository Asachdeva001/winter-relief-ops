import type { APIGatewayProxyResultV2 } from 'aws-lambda';
import { jsonResponse } from '../lib/http.js';

/**
 * Public service health endpoint.
 */
export async function handler(): Promise<APIGatewayProxyResultV2> {
  return jsonResponse(200, {
    service: 'blanket-run-backend',
    status: 'ok',
    environment: process.env.ENVIRONMENT ?? 'dev',
    timestamp: new Date().toISOString(),
  });
}
