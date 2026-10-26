export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId: string; timestamp: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export const tokenStore = {
  get: () => accessToken,
  set: (token: string | null) => {
    accessToken = token;
  },
};

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

const API_BASE = import.meta.env.VITE_API_BASE ?? '/api/v1';

async function rawRequest(path: string, init: RequestInit): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(init.headers ?? {}),
    },
  });
}

export async function refreshSession(): Promise<{ accessToken: string; user: unknown } | null> {
  const response = await rawRequest('/auth/refresh', { method: 'POST', body: '{}' });
  if (!response.ok) return null;
  const data = (await response.json()) as { accessToken: string; user: unknown };
  accessToken = data.accessToken;
  return data;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  params?: Record<string, string | number | boolean | undefined | null>;
  rawBody?: FormData;
  skipRetry?: boolean;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const query = options.params
    ? '?' +
      new URLSearchParams(
        Object.entries(options.params)
          .filter(([, value]) => value !== undefined && value !== null && value !== '')
          .map(([key, value]) => [key, String(value)]),
      ).toString()
    : '';

  const init: RequestInit = {
    method: options.method ?? 'GET',
    body: options.rawBody ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  };

  let response = await rawRequest(path + query, init);

  if (response.status === 401 && !options.skipRetry && !path.startsWith('/auth/')) {
    const refreshed = await refreshSession().catch(() => null);
    if (refreshed) {
      response = await rawRequest(path + query, init);
    } else {
      onUnauthorized?.();
    }
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const data = text ? safeJson(text) : null;

  if (!response.ok) {
    const body = data as ApiErrorBody | null;
    // Сервер присылает поле+сообщения в details. Без этого пользователь видел
    // только "Request validation failed" и не понимал, что именно не так.
    let message = body?.error?.message ?? `Request failed with status ${response.status}`;
    const details = body?.error?.details;
    if (Array.isArray(details) && details.length) {
      const parts = details
        .map((item) => {
          const entry = item as { field?: string; messages?: string[] };
          if (!entry?.messages?.length) return null;
          return entry.field ? `${entry.field}: ${entry.messages.join(', ')}` : entry.messages.join(', ');
        })
        .filter(Boolean);
      if (parts.length) message = parts.join('; ');
    }
    const error = new ApiError(
      response.status,
      body?.error?.code ?? 'UNKNOWN',
      message,
      details,
      body?.error?.requestId,
    );
    if (response.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
    throw error;
  }

  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function downloadUrl(path: string): string {
  return `${API_BASE}${path}`;
}
