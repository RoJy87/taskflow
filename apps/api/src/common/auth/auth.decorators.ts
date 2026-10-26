import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { OrgRole, Permission } from '@taskflow/shared';

export interface AuthUser {
  id: string;
  email: string;
  sessionId: string | null;
  tokenId: string | null;
  scopes: string[];
  viaApiToken: boolean;
}

export interface ScopedRequest {
  user: AuthUser;
  orgId?: string;
  orgRole?: OrgRole;
  projectId?: string;
  taskId?: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
  method: string;
  path: string;
  ip?: string;
}

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

export const PERMISSIONS_KEY = 'requiredPermissions';
/** Требует все перечисленные права (И). */
export const RequirePermission = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);

export const ANY_PERMISSIONS_KEY = 'anyPermissions';
/** Требует хотя бы одно из перечисленных прав (ИЛИ). */
export const RequireAnyPermission = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator => SetMetadata(ANY_PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const request = ctx.switchToHttp().getRequest<ScopedRequest>();
  return request.user;
});

export const OrgCtx = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): { orgId: string; role: OrgRole } => {
    const request = ctx.switchToHttp().getRequest<ScopedRequest>();
    return { orgId: request.orgId as string, role: request.orgRole as OrgRole };
  },
);
