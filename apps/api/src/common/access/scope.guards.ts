import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { OrgRole } from '@taskflow/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AppException } from '../errors/app-exception';
import { ScopedRequest } from '../auth/auth.decorators';
import { requestContext } from '../logging/request-context';

/**
 * Резолвит организацию и роль пользователя в ней.
 * Не-участник получает 404 (не раскрываем существование чужих организаций),
 * участник без нужного права — 403 (это делает PermissionsGuard).
 */
@Injectable()
export class OrgGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const orgId = req.params.orgId;
    if (!orgId) throw AppException.badRequest('orgId is required');

    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: req.user.id } },
      select: { role: true },
    });
    if (!membership) throw AppException.notFound('Organization');

    req.orgId = orgId;
    req.orgRole = membership.role as OrgRole;
    const ctx = requestContext.getStore();
    if (ctx) ctx.orgId = orgId;
    return true;
  }
}

const ORG_SELECT = { id: true, orgId: true } as const;

@Injectable()
export class ProjectGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const projectId = req.params.projectId;
    if (!projectId) throw AppException.badRequest('projectId is required');

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: ORG_SELECT,
    });
    if (!project) throw AppException.notFound('Project');

    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: project.orgId, userId: req.user.id } },
      select: { role: true },
    });
    if (!membership) throw AppException.notFound('Project');

    req.projectId = project.id;
    req.orgId = project.orgId;
    req.orgRole = membership.role as OrgRole;
    return true;
  }
}

@Injectable()
export class TaskGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const taskId = req.params.taskId;
    if (!taskId) throw AppException.badRequest('taskId is required');

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, project: { select: ORG_SELECT } },
    });
    if (!task) throw AppException.notFound('Task');

    const orgId = task.project.orgId;
    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: req.user.id } },
      select: { role: true },
    });
    if (!membership) throw AppException.notFound('Task');

    req.taskId = task.id;
    req.projectId = task.projectId;
    req.orgId = orgId;
    req.orgRole = membership.role as OrgRole;
    return true;
  }
}

@Injectable()
export class SprintGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const sprintId = req.params.sprintId;
    if (!sprintId) throw AppException.badRequest('sprintId is required');

    const sprint = await this.prisma.sprint.findUnique({
      where: { id: sprintId },
      select: { id: true, projectId: true, project: { select: { orgId: true } } },
    });
    if (!sprint) throw AppException.notFound('Sprint');

    const orgId = sprint.project.orgId;
    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId, userId: req.user.id } },
      select: { role: true },
    });
    if (!membership) throw AppException.notFound('Sprint');

    req.orgId = orgId;
    req.orgRole = membership.role as OrgRole;
    req.projectId = sprint.projectId;
    return true;
  }
}
