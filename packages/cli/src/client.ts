import { CliError, EXIT_CODES } from './types';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  tokenOverride?: string | null;
}

export class TaskoraHttpClient {
  constructor(
    public readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  async request<T = unknown>(endpoint: string, options: RequestOptions = {}): Promise<T> {
    const method = options.method ?? 'GET';
    const url = new URL(`${this.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`);

    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value === undefined) continue;
        url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      accept: 'application/json',
      ...options.headers,
    };
    const authToken = options.tokenOverride === undefined ? this.token : options.tokenOverride;
    if (authToken) {
      headers.authorization = `Bearer ${authToken}`;
    }
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch (error) {
      throw new CliError(
        `Network error reaching ${url.origin}: ${error instanceof Error ? error.message : String(error)}`,
        EXIT_CODES.ERROR,
        'NETWORK_ERROR',
      );
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!response.ok) {
      const serverMessage = extractErrorMessage(parsed) ?? response.statusText ?? 'Request failed';
      if (response.status === 401) {
        throw new CliError(serverMessage, EXIT_CODES.AUTH, 'UNAUTHORIZED', 401);
      }
      if (response.status === 403) {
        throw new CliError(serverMessage, EXIT_CODES.FORBIDDEN, 'FORBIDDEN', 403);
      }
      if (response.status === 404) {
        throw new CliError(serverMessage, EXIT_CODES.NOT_FOUND, 'NOT_FOUND', 404);
      }
      if (response.status === 400 || response.status === 422) {
        throw new CliError(serverMessage, EXIT_CODES.USAGE, 'BAD_REQUEST', response.status);
      }
      throw new CliError(serverMessage, EXIT_CODES.ERROR, 'HTTP_ERROR', response.status);
    }

    return parsed as T;
  }

  get<T = unknown>(endpoint: string, query?: RequestOptions['query']): Promise<T> {
    return this.request<T>(endpoint, { method: 'GET', query });
  }

  post<T = unknown>(endpoint: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'POST', body });
  }

  patch<T = unknown>(endpoint: string, body?: unknown): Promise<T> {
    return this.request<T>(endpoint, { method: 'PATCH', body });
  }

  delete<T = unknown>(endpoint: string, options?: Omit<RequestOptions, 'method'>): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'DELETE' });
  }
}

function extractErrorMessage(payload: unknown): string | null {
  if (!payload) return null;
  if (typeof payload === 'string') return payload;
  if (typeof payload === 'object' && 'message' in payload) {
    const msg = (payload as { message?: unknown }).message;
    if (Array.isArray(msg)) return msg.join('; ');
    if (typeof msg === 'string') return msg;
  }
  return null;
}
