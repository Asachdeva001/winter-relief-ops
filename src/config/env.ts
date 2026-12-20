export interface AppEnvConfig {
  awsRegion: string;
  cognitoUserPoolId: string;
  cognitoUserPoolClientId: string;
  cognitoDomain: string;
  cognitoRedirectSignIn: string;
  cognitoRedirectSignOut: string;
  apiBaseUrl: string;
  isConfigured: boolean;
  missingKeys: string[];
}

function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function normalizeDomain(value: string): string {
  return value.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

export function readAppEnv(
  source: Record<string, string | undefined> = import.meta.env as Record<
    string,
    string | undefined
  >,
): AppEnvConfig {
  const awsRegion = source.VITE_AWS_REGION?.trim() || 'ap-south-1';
  const cognitoUserPoolId = source.VITE_COGNITO_USER_POOL_ID?.trim() || '';
  const cognitoUserPoolClientId =
    source.VITE_COGNITO_USER_POOL_CLIENT_ID?.trim() || '';
  const cognitoDomain = normalizeDomain(source.VITE_COGNITO_DOMAIN || '');
  const cognitoRedirectSignIn =
    source.VITE_COGNITO_REDIRECT_SIGN_IN?.trim() ||
    (typeof window !== 'undefined' ? `${window.location.origin}/` : '');
  const cognitoRedirectSignOut =
    source.VITE_COGNITO_REDIRECT_SIGN_OUT?.trim() ||
    (typeof window !== 'undefined' ? `${window.location.origin}/` : '');
  const apiBaseUrl = normalizeUrl(source.VITE_API_BASE_URL || '');

  const missingKeys: string[] = [];
  if (!cognitoUserPoolId) missingKeys.push('VITE_COGNITO_USER_POOL_ID');
  if (!cognitoUserPoolClientId) {
    missingKeys.push('VITE_COGNITO_USER_POOL_CLIENT_ID');
  }
  if (!cognitoDomain) missingKeys.push('VITE_COGNITO_DOMAIN');
  if (!apiBaseUrl) missingKeys.push('VITE_API_BASE_URL');

  return {
    awsRegion,
    cognitoUserPoolId,
    cognitoUserPoolClientId,
    cognitoDomain,
    cognitoRedirectSignIn,
    cognitoRedirectSignOut,
    apiBaseUrl,
    isConfigured: missingKeys.length === 0,
    missingKeys,
  };
}
