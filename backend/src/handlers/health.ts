import type { APIGatewayProxyResultV2 } from 'aws-lambda';

/**
 * Phase 2A scaffold health endpoint.
 * Business API handlers will be added in Phase 2B after foundation review.
 */
export async function handler(): Promise<APIGatewayProxyResultV2> {
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      service: 'blanket-run-backend',
      status: 'ok',
      environment: process.env.ENVIRONMENT ?? 'dev',
      timestamp: new Date().toISOString(),
    }),
  };
}
