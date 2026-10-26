import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContextData {
  requestId: string;
  userId?: string;
  orgId?: string;
  method?: string;
  path?: string;
  startedAt: number;
}

export const requestContext = new AsyncLocalStorage<RequestContextData>();

export function getRequestId(): string {
  return requestContext.getStore()?.requestId ?? '-';
}
