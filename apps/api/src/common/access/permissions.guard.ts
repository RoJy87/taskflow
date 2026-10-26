import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, Permission } from '@taskflow/shared';
import { AppException } from '../errors/app-exception';
import {
  ANY_PERMISSIONS_KEY,
  PERMISSIONS_KEY,
  ScopedRequest,
} from '../auth/auth.decorators';

/**
 * Проверяет права роли в организации на конкретном эндпоинте.
 * Работает только после OrgGuard / ProjectGuard / TaskGuard (нужен req.orgRole).
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const anyOf = this.reflector.getAllAndOverride<Permission[]>(ANY_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required?.length && !anyOf?.length) return true;

    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const role = req.orgRole;

    if (required?.length) {
      const missing = required.filter((permission) => !can(role, permission));
      if (missing.length) {
        throw AppException.forbidden(
          `Your role (${role ?? 'none'}) is not allowed to perform this action`,
        );
      }
    }
    if (anyOf?.length) {
      const allowed = anyOf.some((permission) => can(role, permission));
      if (!allowed) {
        throw AppException.forbidden(
          `Your role (${role ?? 'none'}) is not allowed to perform this action`,
        );
      }
    }
    return true;
  }
}
