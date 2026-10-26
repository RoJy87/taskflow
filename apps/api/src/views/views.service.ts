import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { TaskListQuery } from '../tasks/dto/task.dto';
import { buildTaskFilters, TASK_INCLUDE } from '../tasks/task-query.builder';
import { CreateSavedFilterDto, UpdateSavedFilterDto } from './dto/filter.dto';

@Injectable()
export class ViewsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Kanban: все задачи проекта, сгруппированные по статусам в порядке workflow.
   * Ограничение 3000 задач на доску — защита от деградации рендера; полный
   * список доступен в list-представлении с пагинацией.
   */
  async board(projectId: string, query: TaskListQuery, currentUserId: string) {
    const [project, statuses] = await Promise.all([
      this.prisma.project.findUnique({ where: { id: projectId }, select: { key: true } }),
      this.prisma.status.findMany({ where: { projectId }, orderBy: { position: 'asc' } }),
    ]);
    if (!project) throw AppException.notFound('Project');

    const { where } = buildTaskFilters(projectId, query, currentUserId);
    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [{ status: { position: 'asc' } }, { rank: 'asc' }],
      take: 3000,
      include: TASK_INCLUDE,
    });

    const byStatus = new Map<string, unknown[]>();
    for (const status of statuses) byStatus.set(status.id, []);
    for (const task of tasks) {
      const bucket = byStatus.get(task.statusId);
      if (bucket) {
        bucket.push({
          id: task.id,
          key: `${project.key}-${task.number}`,
          number: task.number,
          title: task.title,
          priority: task.priority,
          statusId: task.statusId,
          assigneeId: task.assigneeId,
          assignee: task.assignee,
          dueDate: task.dueDate?.toISOString() ?? null,
          estimate: task.estimate,
          rank: task.rank,
          version: task.version,
          labels: task.labels.map((l) => l.label),
          commentCount: task._count.comments,
          subTaskCount: task._count.subtasks,
          updatedAt: task.updatedAt.toISOString(),
        });
      }
    }

    return {
      project: { id: projectId, key: project.key },
      statuses: statuses.map((status) => ({
        id: status.id,
        name: status.name,
        color: status.color,
        category: status.category,
        position: status.position,
      })),
      columns: statuses.map((status) => ({
        statusId: status.id,
        tasks: byStatus.get(status.id) ?? [],
      })),
      total: tasks.length,
      truncated: tasks.length === 3000,
    };
  }

  async listFilters(projectId: string | undefined, userId: string, orgId: string) {
    const where: Prisma.SavedFilterWhereInput = {
      orgId,
      OR: [{ userId }, { isShared: true }],
      ...(projectId ? { OR: [{ userId }, { isShared: true }], projectId } : {}),
    };
    const rows = await this.prisma.savedFilter.findMany({
      where,
      orderBy: [{ isShared: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async createFilter(orgId: string, userId: string, dto: CreateSavedFilterDto) {
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, orgId },
        select: { id: true },
      });
      if (!project) throw AppException.notFound('Project');
    }
    const created = await this.prisma.savedFilter.create({
      data: {
        orgId,
        userId,
        projectId: dto.projectId ?? null,
        name: dto.name.trim(),
        query: dto.query ?? '',
        view: dto.view ?? 'list',
        sort: dto.sort ?? null,
        groupBy: dto.groupBy ?? null,
        isShared: dto.isShared ?? false,
      },
    });
    return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
  }

  async updateFilter(filterId: string, userId: string, dto: UpdateSavedFilterDto) {
    const filter = await this.prisma.savedFilter.findUnique({ where: { id: filterId } });
    if (!filter) throw AppException.notFound('Filter');
    if (filter.userId !== userId) throw AppException.forbidden('You can only edit your own filters');

    const updated = await this.prisma.savedFilter.update({
      where: { id: filterId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.query !== undefined ? { query: dto.query } : {}),
        ...(dto.view !== undefined ? { view: dto.view } : {}),
        ...(dto.sort !== undefined ? { sort: dto.sort } : {}),
        ...(dto.groupBy !== undefined ? { groupBy: dto.groupBy } : {}),
        ...(dto.isShared !== undefined ? { isShared: dto.isShared } : {}),
      },
    });
    return { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() };
  }

  async removeFilter(filterId: string, userId: string): Promise<void> {
    const filter = await this.prisma.savedFilter.findUnique({ where: { id: filterId } });
    if (!filter) throw AppException.notFound('Filter');
    if (filter.userId !== userId) throw AppException.forbidden('You can only delete your own filters');
    await this.prisma.savedFilter.delete({ where: { id: filterId } });
  }

  async getFilter(filterId: string, userId: string) {
    const filter = await this.prisma.savedFilter.findUnique({ where: { id: filterId } });
    if (!filter) throw AppException.notFound('Filter');
    const membership = await this.prisma.orgMember.findUnique({
      where: { orgId_userId: { orgId: filter.orgId, userId } },
      select: { role: true },
    });
    if (!membership) throw AppException.notFound('Filter');
    if (!filter.isShared && filter.userId !== userId) throw AppException.forbidden('Filter is private');
    return { ...filter, createdAt: filter.createdAt.toISOString(), updatedAt: filter.updatedAt.toISOString() };
  }
}
