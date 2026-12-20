export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'The request could not be validated. Check your inputs and try again.';
    case 401:
      return 'Your session has expired. Please sign in again.';
    case 403:
      return 'You do not have permission to perform this action.';
    case 404:
      return 'The requested record could not be found.';
    case 409:
      return 'This record changed concurrently or conflicts with current state. Data has been refreshed.';
    case 429:
      return 'Too many requests. Please wait a moment and try again.';
    default:
      return status >= 500
        ? 'The service encountered an unexpected error. Please try again.'
        : 'The request failed. Please try again.';
  }
}

export function parseApiErrorPayload(
  status: number,
  rawBody: unknown,
): ApiError {
  if (
    typeof rawBody === 'object' &&
    rawBody !== null &&
    'error' in rawBody &&
    typeof (rawBody as { error?: unknown }).error === 'object' &&
    (rawBody as { error?: unknown }).error !== null
  ) {
    const body = rawBody as {
      error: { code?: unknown; message?: unknown };
      requestId?: unknown;
    };
    const code =
      typeof body.error.code === 'string' ? body.error.code : `HTTP_${status}`;
    const message =
      typeof body.error.message === 'string' && body.error.message.trim()
        ? body.error.message
        : defaultMessageForStatus(status);
    const requestId =
      typeof body.requestId === 'string' ? body.requestId : undefined;
    return new ApiError(status, code, message, requestId);
  }

  return new ApiError(status, `HTTP_${status}`, defaultMessageForStatus(status));
}
