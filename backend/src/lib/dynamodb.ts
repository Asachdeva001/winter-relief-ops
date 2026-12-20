import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

let cachedDocClient: DynamoDBDocumentClient | null = null;

export function createDocumentClient(options?: {
  region?: string;
  endpoint?: string;
}): DynamoDBDocumentClient {
  const region = options?.region ?? process.env.AWS_REGION ?? 'ap-south-1';
  const endpoint = options?.endpoint ?? process.env.DYNAMODB_ENDPOINT;

  const client = new DynamoDBClient({
    region,
    ...(endpoint ? { endpoint } : {}),
  });

  return DynamoDBDocumentClient.from(client, {
    marshallOptions: {
      removeUndefinedValues: true,
      convertEmptyValues: false,
    },
    unmarshallOptions: {
      wrapNumbers: false,
    },
  });
}

export function getDocumentClient(): DynamoDBDocumentClient {
  if (!cachedDocClient) {
    cachedDocClient = createDocumentClient();
  }
  return cachedDocClient;
}
