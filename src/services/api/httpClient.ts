import { ApiError, parseApiErrorPayload } from './errors';

export interface HttpClientConfig {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  skipAuth?: boolean;
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | undefined | null>,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${cleanBase}${cleanPath}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

export function createHttpClient(config: HttpClientConfig) {
  const fetchFn = config.fetchImpl ?? fetch;

  async function request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (!options.skipAuth) {
      const token = await config.getToken();
      if (!token) {
        config.onUnauthorized?.();
        throw new ApiError(
          401,
          'UNAUTHENTICATED',
          'Authentication required. Please sign in.',
        );
      }
      headers.Authorization = `Bearer ${token}`;
    }

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    const url = buildUrl(config.baseUrl, path, options.query);

    let response: Response;
    try {
      response = await fetchFn(url, {
        method: options.method ?? 'GET',
        headers,
        body:
          options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'Unable to reach the Blanket Run API. Check your connection and try again.',
      );
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const apiError = parseApiErrorPayload(response.status, parsed);
      if (apiError.status === 401) {
        config.onUnauthorized?.();
      }
      throw apiError;
    }

    return parsed as T;
  }

  return { request };
}

export type HttpClient = ReturnType<typeof createHttpClient>;
