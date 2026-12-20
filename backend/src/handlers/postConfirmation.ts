import {
  AdminAddUserToGroupCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PostConfirmationTriggerEvent } from 'aws-lambda';
import { createLogger } from '../lib/logger.js';

const VOLUNTEER_GROUP_NAME = 'Volunteer';

let cachedCognitoClient: CognitoIdentityProviderClient | null = null;

function getCognitoClient(): CognitoIdentityProviderClient {
  if (!cachedCognitoClient) {
    cachedCognitoClient = new CognitoIdentityProviderClient({
      region: process.env.AWS_REGION ?? 'ap-south-1',
    });
  }
  return cachedCognitoClient;
}

/**
 * Trusted server-side Cognito PostConfirmation trigger.
 *
 * Security guarantees:
 * - Only runs for `PostConfirmation_ConfirmSignUp` (skips password resets).
 * - Always assigns the hardcoded `Volunteer` group — NEVER `Coordinator`.
 * - Ignores any client-provided role/group attributes.
 * - Safe and idempotent on Cognito retries (`AdminAddUserToGroup` is idempotent).
 * - Never creates fabricated DynamoDB volunteer profiles inside the trigger.
 * - Never logs emails, tokens, passwords, or raw user attributes.
 */
export async function assignDefaultVolunteerGroup(
  event: PostConfirmationTriggerEvent,
  cognitoClient: Pick<CognitoIdentityProviderClient, 'send'> = getCognitoClient(),
): Promise<PostConfirmationTriggerEvent> {
  const logger = createLogger({ service: 'cognito-post-confirmation' });

  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    logger.info('Skipping non-signup PostConfirmation trigger', {
      triggerSource: event.triggerSource,
    });
    return event;
  }

  await cognitoClient.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: event.userPoolId,
      Username: event.userName,
      GroupName: VOLUNTEER_GROUP_NAME,
    }),
  );

  logger.info('Assigned default Volunteer group on signup confirmation', {
    userPoolId: event.userPoolId,
    groupName: VOLUNTEER_GROUP_NAME,
  });

  return event;
}

export async function handler(
  event: PostConfirmationTriggerEvent,
): Promise<PostConfirmationTriggerEvent> {
  return assignDefaultVolunteerGroup(event);
}
