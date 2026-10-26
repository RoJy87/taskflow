const API = process.env.E2E_API_URL ?? 'http://localhost:3000/api/v1';

export interface ApiSession {
  token: string;
  userId: string;
  email: string;
}

export async function call<T>(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`${options.method ?? 'GET'} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  }
  return data as T;
}

export async function registerApi(email: string, name = 'API User', password = 'E2eStrongPass123'): Promise<ApiSession> {
  const response = await call<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: { email, name, password },
  });
  return { token: response.accessToken, userId: response.user.id, email };
}

export async function loginApi(email: string, password = 'E2eStrongPass123'): Promise<ApiSession> {
  const response = await call<{ accessToken: string; user: { id: string } }>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  return { token: response.accessToken, userId: response.user.id, email };
}

export async function createOrgApi(token: string, name: string): Promise<{ id: string; slug: string }> {
  return call('/organizations', { method: 'POST', token, body: { name } });
}

export async function createProjectApi(token: string, orgId: string, key: string): Promise<{ id: string }> {
  return call(`/organizations/${orgId}/projects`, { method: 'POST', token, body: { name: `Project ${key}`, key } });
}

export async function createTaskApi(token: string, projectId: string, title: string, extra: Record<string, unknown> = {}) {
  return call<{ id: string; key: string; version: number }>(`/projects/${projectId}/tasks`, {
    method: 'POST',
    token,
    body: { title, ...extra },
  });
}

export async function inviteLinkApi(token: string, orgId: string, role = 'MEMBER'): Promise<string> {
  const invitation = await call<{ token: string; link: string }>(`/organizations/${orgId}/invitations`, {
    method: 'POST',
    token,
    body: { role },
  });
  return `/invite/${invitation.token}`;
}

export async function statusesApi(token: string, projectId: string): Promise<Array<{ id: string; name: string }>> {
  return call(`/projects/${projectId}/statuses`, { token });
}
