import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DEFAULT_STATUSES, StatusCategory } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { pageArgs, paginated } from '../common/dto/pagination.dto';
import {
  CreateLabelDto,
  CreateProjectDto,
  CreateStatusDto,
  ReorderStatusesDto,
  UpdateLabelDto,
  UpdateProjectDto,
  UpdateStatusDto,
} from './dto/project.dto';

export interface ProjectWorkflow {
  blockedTransitions: Array<{ from: string; to: string }>;
  requireSubtasksDone: boolean;
}

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(orgId: string, dto: CreateProjectDto, actorId: string) {
    const key = dto.key ?? (await this.deriveKey(orgId, dto.name));
    const exists = await this.prisma.project.findUnique({
      where: { orgId_key: { orgId, key } },
      select: { id: true },
    });
    if (exists) throw AppException.conflict(`Project key ${key} is already used in this organization`);

    const project = await this.prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          orgId,
          name: dto.name.trim(),
          key,
          description: dto.description ?? null,
          color: dto.color ?? '#6366f1',
          icon: dto.icon ?? null,
          createdById: actorId,
          workflow: { blockedTransitions: [], requireSubtasksDone: true },
        },
      });
      await tx.projectCounter.create({ data: { projectId: created.id, lastNumber: 0 } });
      for (const status of DEFAULT_STATUSES) {
        await tx.status.create({
          data: {
            projectId: created.id,
            name: status.name,
            color: status.color,
            category: status.category,
            position: status.position,
            isDefault: status.name === 'Todo',
          },
        });
      }
      return created;
    });

    return this.toDto(project);
  }

  async list(orgId: string, page: number, pageSize: number, includeArchived = false) {
    const { skip, take } = pageArgs(page, pageSize);
    const where: Prisma.ProjectWhereInput = { orgId, ...(includeArchived ? {} : { isArchived: false }) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        orderBy: [{ isArchived: 'asc' }, { updatedAt: 'desc' }],
        skip,
        take,
        include: { _count: { select: { tasks: { where: { isArchived: false } } } } },
      }),
      this.prisma.project.count({ where }),
    ]);
    return paginated(
      rows.map((p) => ({ ...this.toDto(p), taskCount: p._count.tasks })),
      total,
      page,
      pageSize,
    );
  }

  async get(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { _count: { select: { tasks: { where: { isArchived: false } }, sprints: true } } },
    });
    if (!project) throw AppException.notFound('Project');
    return {
      ...this.toDto(project),
      taskCount: project._count.tasks,
      sprintCount: project._count.sprints,
      workflow: project.workflow as unknown as ProjectWorkflow,
    };
  }

  async update(projectId: string, dto: UpdateProjectDto) {
    if (dto.workflow) {
      const statuses = await this.prisma.status.findMany({
        where: { projectId },
        select: { id: true },
      });
      const ids = new Set(statuses.map((s) => s.id));
      for (const transition of dto.workflow.blockedTransitions ?? []) {
        if (!ids.has(transition.from) || !ids.has(transition.to)) {
          throw AppException.badRequest('Workflow references an unknown status');
        }
      }
    }
    const project = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.isArchived !== undefined ? { isArchived: dto.isArchived } : {}),
        ...(dto.workflow !== undefined ? { workflow: dto.workflow as unknown as Prisma.InputJsonValue } : {}),
      },
    });
    return this.toDto(project);
  }

  async remove(projectId: string): Promise<void> {
    await this.prisma.project.delete({ where: { id: projectId } });
  }

  async statuses(projectId: string) {
    return this.prisma.status.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        projectId: true,
        name: true,
        color: true,
        category: true,
        position: true,
        isDefault: true,
      },
    });
  }

  async createStatus(projectId: string, dto: CreateStatusDto) {
    const last = await this.prisma.status.findFirst({
      where: { projectId },
      orderBy: { position: 'desc' },
      select: { position: true },
    });
    const status = await this.prisma.status.create({
      data: {
        projectId,
        name: dto.name.trim(),
        color: dto.color ?? '#94a3b8',
        category: dto.category,
        position: dto.position ?? (last?.position ?? 0) + 1,
      },
    });
    return status;
  }

  async updateStatus(projectId: string, statusId: string, dto: UpdateStatusDto) {
    const status = await this.prisma.status.findFirst({ where: { id: statusId, projectId } });
    if (!status) throw AppException.notFound('Status');
    if (status.category !== 'DONE' && dto.category === 'DONE') {
      // При переводе статуса в DONE у существующих задач нужно проставить completedAt
      await this.prisma.task.updateMany({
        where: { statusId, completedAt: null },
        data: { completedAt: new Date() },
      });
    }
    return this.prisma.status.update({
      where: { id: statusId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.position !== undefined ? { position: dto.position } : {}),
      },
    });
  }

  async removeStatus(projectId: string, statusId: string, moveToStatusId?: string): Promise<void> {
    const status = await this.prisma.status.findFirst({ where: { id: statusId, projectId } });
    if (!status) throw AppException.notFound('Status');
    const taskCount = await this.prisma.task.count({ where: { statusId } });
    const total = await this.prisma.status.count({ where: { projectId } });
    if (total <= 1) throw AppException.badRequest('A project must have at least one status');

    if (taskCount > 0) {
      if (!moveToStatusId) {
        throw AppException.conflict(
          `Status has ${taskCount} tasks. Pass moveToStatusId to move them first`,
          { taskCount },
        );
      }
      const target = await this.prisma.status.findFirst({
        where: { id: moveToStatusId, projectId },
        select: { id: true, category: true },
      });
      if (!target) throw AppException.badRequest('moveToStatusId does not belong to this project');
      await this.prisma.task.updateMany({
        where: { statusId },
        data: {
          statusId: target.id,
          ...(target.category === 'DONE' ? { completedAt: new Date() } : {}),
        },
      });
    }

    const fallback = await this.prisma.status.findFirst({
      where: { projectId, id: { not: statusId } },
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    await this.prisma.$transaction([
      this.prisma.status.updateMany({
        where: { projectId, isDefault: true, id: statusId },
        data: { isDefault: false },
      }),
      this.prisma.status.delete({ where: { id: statusId } }),
    ]);
    if (status.isDefault && fallback) {
      await this.prisma.status.update({ where: { id: fallback.id }, data: { isDefault: true } });
    }
  }

  async reorderStatuses(projectId: string, dto: ReorderStatusesDto) {
    const statuses = await this.prisma.status.findMany({
      where: { projectId },
      select: { id: true },
    });
    const owned = new Set(statuses.map((s) => s.id));
    if (dto.ids.length !== owned.size || dto.ids.some((id) => !owned.has(id))) {
      throw AppException.badRequest('ids must contain exactly all statuses of the project');
    }
    await this.prisma.$transaction(
      dto.ids.map((id, index) =>
        this.prisma.status.update({ where: { id }, data: { position: index } }),
      ),
    );
    return this.statuses(projectId);
  }

  async labels(orgId: string) {
    return this.prisma.label.findMany({
      where: { orgId },
      orderBy: { name: 'asc' },
      select: { id: true, orgId: true, name: true, color: true, _count: { select: { tasks: true } } },
    });
  }

  async createLabel(orgId: string, dto: CreateLabelDto) {
    return this.prisma.label.create({
      data: { orgId, name: dto.name.trim(), color: dto.color ?? '#64748b' },
      select: { id: true, orgId: true, name: true, color: true },
    });
  }

  async updateLabel(orgId: string, labelId: string, dto: UpdateLabelDto) {
    const label = await this.prisma.label.findFirst({ where: { id: labelId, orgId } });
    if (!label) throw AppException.notFound('Label');
    return this.prisma.label.update({
      where: { id: labelId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
      },
      select: { id: true, orgId: true, name: true, color: true },
    });
  }

  async removeLabel(orgId: string, labelId: string): Promise<void> {
    const label = await this.prisma.label.findFirst({ where: { id: labelId, orgId } });
    if (!label) throw AppException.notFound('Label');
    await this.prisma.label.delete({ where: { id: labelId } });
  }

  private async deriveKey(orgId: string, name: string): Promise<string> {
    const words = name
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    let base = (words.length > 1 ? words.map((w) => w[0]).join('') : words[0] ?? 'PRJ').slice(0, 5);
    if (base.length < 2) base = 'PRJ';
    let candidate = base;
    for (let i = 2; i < 100; i += 1) {
      const exists = await this.prisma.project.findUnique({
        where: { orgId_key: { orgId, key: candidate } },
        select: { id: true },
      });
      if (!exists) return candidate;
      candidate = `${base.slice(0, 4)}${i}`.slice(0, 6);
    }
    return `PRJ${Date.now().toString().slice(-3)}`;
  }

  private toDto(project: {
    id: string;
    orgId: string;
    name: string;
    key: string;
    description: string | null;
    color: string;
    icon: string | null;
    isArchived: boolean;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: project.id,
      orgId: project.orgId,
      name: project.name,
      key: project.key,
      description: project.description,
      color: project.color,
      icon: project.icon,
      isArchived: project.isArchived,
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
    };
  }
}
