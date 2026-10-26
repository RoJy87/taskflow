import { Injectable } from '@nestjs/common';
import { ActivityType, Prisma, TaskLinkType } from '@prisma/client';
import { generateKeyBetween } from 'fractional-indexing';
import { TaskPriority } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { EventsService } from '../common/events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { pageArgs, paginated } from '../common/dto/pagination.dto';
import { ProjectWorkflow } from '../projects/projects.service';
import {
  AddLinkDto,
  CreateTaskDto,
  MoveTaskDto,
  TaskListQuery,
  UpdateTaskDto,
} from './dto/task.dto';
import { buildTaskFilters, TASK_INCLUDE } from './task-query.builder';

interface TaskContext {
  id: string;
  number: number;
  statusId: string;
  assigneeId: string | null;
  version: number;
  rank: string;
  sprintId: string | null;
  parentId: string | null;
  title: string;
  description: string | null;
  priority: TaskPriority;
  dueDate: Date | null;
  estimate: number | null;
  isArchived: boolean;
  projectId: string;
  project: { key: string; orgId: string; workflow: unknown };
  status: { id: string; name: string; category: string };
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(projectId: string, dto: CreateTaskDto, actorId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, orgId: true, key: true, isArchived: true },
    });
    if (!project) throw AppException.notFound('Project');
    if (project.isArchived) throw AppException.conflict('Project is archived');

    const status = dto.statusId
      ? await this.prisma.status.findFirst({ where: { id: dto.statusId, projectId } })
      : await this.prisma.status.findFirst({
          where: { projectId },
          orderBy: [{ isDefault: 'desc' }, { position: 'asc' }],
        });
    if (!status) throw AppException.badRequest('Status does not belong to this project');

    await this.validateReferences(projectId, project.orgId, {
      assigneeId: dto.assigneeId,
      parentId: dto.parentId,
      sprintId: dto.sprintId,
      labelIds: dto.labelIds,
    });

    const task = await this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx, projectId);
      const first = await tx.task.findFirst({
        where: { projectId, statusId: status.id, isArchived: false },
        orderBy: { rank: 'asc' },
        select: { rank: true },
      });
      const rank = generateKeyBetween(null, first?.rank ?? null);

      const created = await tx.task.create({
        data: {
          projectId,
          number,
          title: dto.title.trim(),
          description: dto.description ?? null,
          statusId: status.id,
          priority: (dto.priority ?? 'NONE') as TaskPriority,
          assigneeId: dto.assigneeId ?? null,
          authorId: actorId,
          parentId: dto.parentId ?? null,
          sprintId: dto.sprintId ?? null,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          estimate: dto.estimate ?? null,
          rank,
          completedAt: status.category === 'DONE' ? new Date() : null,
          labels: dto.labelIds?.length
            ? { createMany: { data: dto.labelIds.map((labelId) => ({ labelId })) } }
            : undefined,
        },
        include: TASK_INCLUDE,
      });

      const watchers = new Set<string>([actorId]);
      if (dto.assigneeId) watchers.add(dto.assigneeId);
      await tx.taskWatcher.createMany({
        data: [...watchers].map((userId) => ({ taskId: created.id, userId })),
        skipDuplicates: true,
      });
      await tx.taskActivity.create({
        data: { taskId: created.id, actorId, type: 'CREATED', newValue: created.title },
      });
      return created;
    });

    const dtoOut = this.toDto(task, project.key);
    await this.events.emit({
      type: 'task.created',
      orgId: project.orgId,
      projectId,
      taskId: task.id,
      actorId,
      payload: { task: dtoOut },
    });
    if (dto.assigneeId) {
      await this.notifications.notify({
        userId: dto.assigneeId,
        actorId,
        type: 'TASK_ASSIGNED',
        title: `${project.key}-${task.number} assigned to you`,
        body: task.title,
        orgId: project.orgId,
        projectId,
        taskId: task.id,
        linkPath: `/projects/${projectId}/tasks/${task.id}`,
      });
    }
    return dtoOut;
  }

  async list(projectId: string, query: TaskListQuery, currentUserId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { key: true },
    });
    if (!project) throw AppException.notFound('Project');

    const { where, orderBy } = buildTaskFilters(projectId, query, currentUserId);
    const { skip, take, page } = pageArgs(query.page, query.pageSize);

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where,
        orderBy,
        skip,
        take,
        include: TASK_INCLUDE,
      }),
      this.prisma.task.count({ where }),
    ]);

    return {
      ...paginated(
        rows.map((task) => this.toDto(task, project.key)),
        total,
        page,
        query.pageSize,
      ),
      groupBy: query.groupBy ?? null,
    };
  }

  async get(taskId: string, currentUserId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        ...TASK_INCLUDE,
        project: { select: { id: true, key: true, name: true, orgId: true } },
        sprint: { select: { id: true, name: true, status: true } },
        parent: { select: { id: true, number: true, title: true } },
        watchers: { select: { userId: true } },
        attachments: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            filename: true,
            mimeType: true,
            size: true,
            checksum: true,
            commentId: true,
            createdAt: true,
          },
        },
        linksOut: {
          include: { targetTask: { select: { id: true, number: true, title: true, statusId: true, project: { select: { key: true } } } } },
        },
        linksIn: {
          include: { sourceTask: { select: { id: true, number: true, title: true, statusId: true, project: { select: { key: true } } } } },
        },
      },
    });
    if (!task) throw AppException.notFound('Task');

    const key = task.project.key;
    return {
      ...this.toDto(task, key),
      project: task.project,
      sprint: task.sprint,
      parent: task.parent ? { ...task.parent, key: `${key}-${task.parent.number}` } : null,
      watchers: task.watchers.map((w) => w.userId),
      watching: task.watchers.some((w) => w.userId === currentUserId),
      attachments: task.attachments.map((a) => ({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
        checksum: a.checksum,
        commentId: a.commentId,
        createdAt: a.createdAt.toISOString(),
        url: `/api/v1/tasks/${taskId}/attachments/${a.id}`,
      })),
      links: [
        ...task.linksOut.map((link) => ({
          id: link.id,
          type: link.type,
          direction: 'out' as const,
          task: {
            id: link.targetTask.id,
            key: `${link.targetTask.project.key}-${link.targetTask.number}`,
            title: link.targetTask.title,
            statusId: link.targetTask.statusId,
          },
        })),
        ...task.linksIn.map((link) => ({
          id: link.id,
          type: invertLinkType(link.type),
          direction: 'in' as const,
          task: {
            id: link.sourceTask.id,
            key: `${link.sourceTask.project.key}-${link.sourceTask.number}`,
            title: link.sourceTask.title,
            statusId: link.sourceTask.statusId,
          },
        })),
      ],
    };
  }

  async update(taskId: string, dto: UpdateTaskDto, actorId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const current = (await tx.task.findUnique({
        where: { id: taskId },
        include: {
          project: { select: { id: true, key: true, orgId: true, workflow: true } },
          status: { select: { id: true, name: true, category: true } },
        },
      })) as unknown as TaskContext | null;
      if (!current) throw AppException.notFound('Task');

      if (current.version !== dto.version) throw versionConflict(current);

      await this.validateReferences(current.projectId, current.project.orgId, {
        assigneeId: dto.assigneeId === null ? undefined : dto.assigneeId,
        parentId: dto.parentId === null ? undefined : dto.parentId,
        sprintId: dto.sprintId === null ? undefined : dto.sprintId,
        labelIds: dto.labelIds,
      });
      if (dto.parentId === taskId) throw AppException.badRequest('Task cannot be its own parent');
      if (dto.parentId) {
        const parent = await tx.task.findUnique({
          where: { id: dto.parentId },
          select: { projectId: true, parentId: true },
        });
        if (!parent) throw AppException.badRequest('Parent task not found');
        if (parent.parentId === taskId) throw AppException.badRequest('Cannot create a circular subtask relation');
      }

      const data: Prisma.TaskUncheckedUpdateManyInput = { version: { increment: 1 } };
      const activities: Prisma.TaskActivityCreateManyInput[] = [];

      if (dto.title !== undefined && dto.title.trim() !== current.title) {
        data.title = dto.title.trim();
        activities.push({
          taskId,
          actorId,
          type: 'TITLE_CHANGED',
          field: 'title',
          oldValue: current.title,
          newValue: dto.title.trim(),
        });
      }
      if (dto.description !== undefined && dto.description !== (current.description ?? null)) {
        data.description = dto.description;
        activities.push({ taskId, actorId, type: 'DESCRIPTION_CHANGED', field: 'description' });
      }
      if (dto.priority !== undefined && dto.priority !== current.priority) {
        data.priority = dto.priority;
        activities.push({
          taskId,
          actorId,
          type: 'PRIORITY_CHANGED',
          field: 'priority',
          oldValue: current.priority,
          newValue: dto.priority,
        });
      }
      if (dto.estimate !== undefined && dto.estimate !== current.estimate) {
        data.estimate = dto.estimate;
        activities.push({
          taskId,
          actorId,
          type: 'ESTIMATE_CHANGED',
          field: 'estimate',
          oldValue: current.estimate?.toString() ?? null,
          newValue: dto.estimate?.toString() ?? null,
        });
      }
      if (dto.dueDate !== undefined) {
        const next = dto.dueDate ? new Date(dto.dueDate) : null;
        const prev = current.dueDate ? current.dueDate.toISOString() : null;
        if ((next?.toISOString() ?? null) !== prev) {
          data.dueDate = next;
          activities.push({
            taskId,
            actorId,
            type: 'DUE_DATE_CHANGED',
            field: 'dueDate',
            oldValue: prev,
            newValue: next?.toISOString() ?? null,
          });
        }
      }
      if (dto.assigneeId !== undefined && dto.assigneeId !== current.assigneeId) {
        data.assigneeId = dto.assigneeId;
        activities.push({
          taskId,
          actorId,
          type: 'ASSIGNED',
          field: 'assigneeId',
          oldValue: current.assigneeId,
          newValue: dto.assigneeId,
        });
      }
      if (dto.parentId !== undefined && dto.parentId !== current.parentId) {
        data.parentId = dto.parentId;
        activities.push({
          taskId,
          actorId,
          type: 'PARENT_CHANGED',
          field: 'parentId',
          oldValue: current.parentId,
          newValue: dto.parentId,
        });
      }
      if (dto.sprintId !== undefined && dto.sprintId !== current.sprintId) {
        data.sprintId = dto.sprintId;
        activities.push({
          taskId,
          actorId,
          type: 'SPRINT_CHANGED',
          field: 'sprintId',
          oldValue: current.sprintId,
          newValue: dto.sprintId,
        });
      }
      if (dto.rank !== undefined) data.rank = dto.rank;
      if (dto.isArchived !== undefined && dto.isArchived !== current.isArchived) {
        data.isArchived = dto.isArchived;
        activities.push({ taskId, actorId, type: 'ARCHIVED', field: 'isArchived', newValue: String(dto.isArchived) });
      }

      if (dto.statusId !== undefined && dto.statusId !== current.statusId) {
        const target = await tx.status.findFirst({
          where: { id: dto.statusId, projectId: current.projectId },
          select: { id: true, name: true, category: true },
        });
        if (!target) throw AppException.badRequest('Status does not belong to this project');
        await assertTransitionAllowed(tx, current, target);
        data.statusId = target.id;
        data.completedAt = target.category === 'DONE' ? new Date() : null;
        activities.push({
          taskId,
          actorId,
          type: 'STATUS_CHANGED',
          field: 'statusId',
          oldValue: current.status.name,
          newValue: target.name,
        });
      }

      // Атомарная проверка версии: если кто-то успел раньше — 0 строк и 409.
      const updatedCount = await tx.task.updateMany({
        where: { id: taskId, version: dto.version },
        data,
      });
      if (updatedCount.count === 0) {
        const actual = await tx.task.findUnique({
          where: { id: taskId },
          include: { status: { select: { id: true, name: true, category: true } } },
        });
        throw actual ? versionConflict(actual as unknown as TaskContext) : AppException.notFound('Task');
      }

      if (dto.labelIds !== undefined) {
        const existing = await tx.taskLabel.findMany({ where: { taskId }, select: { labelId: true } });
        const before = new Set(existing.map((l) => l.labelId));
        const after = new Set(dto.labelIds);
        const toAdd = [...after].filter((id) => !before.has(id));
        const toRemove = [...before].filter((id) => !after.has(id));
        if (toRemove.length) await tx.taskLabel.deleteMany({ where: { taskId, labelId: { in: toRemove } } });
        if (toAdd.length) {
          await tx.taskLabel.createMany({
            data: toAdd.map((labelId) => ({ taskId, labelId })),
            skipDuplicates: true,
          });
        }
        if (toAdd.length) activities.push({ taskId, actorId, type: 'LABEL_ADDED', meta: { labelIds: toAdd } });
        if (toRemove.length) activities.push({ taskId, actorId, type: 'LABEL_REMOVED', meta: { labelIds: toRemove } });
      }

      if (activities.length) await tx.taskActivity.createMany({ data: activities });

      const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_INCLUDE });
      return { updated, current, activities };
    });

    const dtoOut = this.toDto(result.updated, result.current.project.key);
    await this.events.emit({
      type: 'task.updated',
      orgId: result.current.project.orgId,
      projectId: result.current.projectId,
      taskId,
      actorId,
      payload: { task: dtoOut, changes: result.activities.map((a) => a.type) },
    });

    if (dto.assigneeId && dto.assigneeId !== result.current.assigneeId) {
      await this.notifications.notify({
        userId: dto.assigneeId,
        actorId,
        type: 'TASK_ASSIGNED',
        title: `${dtoOut.key} assigned to you`,
        body: dtoOut.title,
        orgId: result.current.project.orgId,
        projectId: result.current.projectId,
        taskId,
        linkPath: `/projects/${result.current.projectId}/tasks/${taskId}`,
      });
    }
    if (dto.statusId && dto.statusId !== result.current.statusId) {
      await this.notifyWatchers(taskId, actorId, `Status changed: ${result.current.status.name} → ${result.updated.status?.name ?? ''}`);
    }
    return dtoOut;
  }

  /** Drag-and-drop: новый статус + позиция между соседями, пересчёт rank. */
  async move(taskId: string, dto: MoveTaskDto, actorId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const current = (await tx.task.findUnique({
        where: { id: taskId },
        include: {
          project: { select: { id: true, key: true, orgId: true, workflow: true } },
          status: { select: { id: true, name: true, category: true } },
        },
      })) as unknown as TaskContext | null;
      if (!current) throw AppException.notFound('Task');
      if (current.version !== dto.version) throw versionConflict(current);

      const target = await tx.status.findFirst({
        where: { id: dto.statusId, projectId: current.projectId },
        select: { id: true, name: true, category: true },
      });
      if (!target) throw AppException.badRequest('Status does not belong to this project');

      let rank: string;
      if (dto.afterTaskId) {
        const after = await tx.task.findFirst({
          where: { id: dto.afterTaskId, projectId: current.projectId, statusId: target.id },
          select: { rank: true },
        });
        if (!after) throw AppException.badRequest('afterTaskId is not in the target column');
        const next = await tx.task.findFirst({
          where: { projectId: current.projectId, statusId: target.id, rank: { gt: after.rank } },
          orderBy: { rank: 'asc' },
          select: { rank: true },
        });
        rank = generateKeyBetween(after.rank, next?.rank ?? null);
      } else if (dto.beforeTaskId) {
        const before = await tx.task.findFirst({
          where: { id: dto.beforeTaskId, projectId: current.projectId, statusId: target.id },
          select: { rank: true },
        });
        if (!before) throw AppException.badRequest('beforeTaskId is not in the target column');
        const prev = await tx.task.findFirst({
          where: { projectId: current.projectId, statusId: target.id, rank: { lt: before.rank } },
          orderBy: { rank: 'desc' },
          select: { rank: true },
        });
        rank = generateKeyBetween(prev?.rank ?? null, before.rank);
      } else {
        const first = await tx.task.findFirst({
          where: { projectId: current.projectId, statusId: target.id, isArchived: false },
          orderBy: { rank: 'asc' },
          select: { rank: true },
        });
        rank = generateKeyBetween(null, first?.rank ?? null);
      }

      const data: Prisma.TaskUncheckedUpdateManyInput = { rank, version: { increment: 1 } };
      const activities: Prisma.TaskActivityCreateManyInput[] = [{ taskId, actorId, type: 'MOVED', field: 'rank' }];
      if (target.id !== current.statusId) {
        await assertTransitionAllowed(tx, current, target);
        data.statusId = target.id;
        data.completedAt = target.category === 'DONE' ? new Date() : null;
        activities.push({
          taskId,
          actorId,
          type: 'STATUS_CHANGED',
          field: 'statusId',
          oldValue: current.status.name,
          newValue: target.name,
        });
      }

      const updatedCount = await tx.task.updateMany({
        where: { id: taskId, version: dto.version },
        data,
      });
      if (updatedCount.count === 0) {
        const actual = await tx.task.findUnique({ where: { id: taskId } });
        throw actual ? versionConflict(actual as unknown as TaskContext) : AppException.notFound('Task');
      }
      await tx.taskActivity.createMany({ data: activities });
      const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_INCLUDE });
      return { updated, current };
    });

    const dtoOut = this.toDto(result.updated, result.current.project.key);
    await this.events.emit({
      type: 'task.moved',
      orgId: result.current.project.orgId,
      projectId: result.current.projectId,
      taskId,
      actorId,
      payload: {
        task: dtoOut,
        fromStatusId: result.current.statusId,
        toStatusId: dto.statusId,
      },
    });
    return dtoOut;
  }

  async remove(taskId: string, actorId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, project: { select: { orgId: true } }, title: true },
    });
    if (!task) throw AppException.notFound('Task');

    // Подзадачи остаются живыми: parentId обнуляется (onDelete: SetNull).
    await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { parentId: taskId }, data: { parentId: null } }),
      this.prisma.task.delete({ where: { id: taskId } }),
    ]);

    await this.events.emit({
      type: 'task.deleted',
      orgId: task.project.orgId,
      projectId: task.projectId,
      taskId,
      actorId,
      payload: { taskId, title: task.title },
    });
  }

  async activities(taskId: string, page: number, pageSize: number) {
    const { skip, take } = pageArgs(page, pageSize);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.taskActivity.findMany({
        where: { taskId },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { actor: { select: { id: true, name: true, avatarUrl: true } } },
      }),
      this.prisma.taskActivity.count({ where: { taskId } }),
    ]);
    return paginated(
      rows.map((row) => ({
        ...row,
        meta: (row.meta ?? null) as Record<string, unknown> | null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }

  async addLink(taskId: string, dto: AddLinkDto, actorId: string) {
    if (taskId === dto.targetTaskId) throw AppException.badRequest('Cannot link a task to itself');
    const [source, target] = await Promise.all([
      this.prisma.task.findUnique({ where: { id: taskId }, select: { project: { select: { orgId: true } }, projectId: true } }),
      this.prisma.task.findUnique({ where: { id: dto.targetTaskId }, select: { project: { select: { orgId: true } }, projectId: true } }),
    ]);
    if (!source || !target) throw AppException.notFound('Task');
    if (source.project.orgId !== target.project.orgId) {
      throw AppException.badRequest('Tasks must belong to the same organization');
    }

    const existing = await this.prisma.taskLink.findUnique({
      where: {
        sourceTaskId_targetTaskId_type: {
          sourceTaskId: taskId,
          targetTaskId: dto.targetTaskId,
          type: dto.type as TaskLinkType,
        },
      },
    });
    if (existing) throw AppException.conflict('This link already exists');

    const link = await this.prisma.taskLink.create({
      data: { sourceTaskId: taskId, targetTaskId: dto.targetTaskId, type: dto.type as TaskLinkType, createdById: actorId },
    });
    await this.prisma.taskActivity.create({
      data: {
        taskId,
        actorId,
        type: 'LINK_ADDED',
        meta: { type: dto.type, targetTaskId: dto.targetTaskId, linkId: link.id },
      },
    });
    await this.events.emit({
      type: 'task.updated',
      orgId: source.project.orgId,
      projectId: source.projectId,
      taskId,
      actorId,
      payload: { taskId, linked: dto.targetTaskId, linkType: dto.type },
    });
    return link;
  }

  async removeLink(taskId: string, linkId: string, actorId: string): Promise<void> {
    const link = await this.prisma.taskLink.findFirst({
      where: { id: linkId, OR: [{ sourceTaskId: taskId }, { targetTaskId: taskId }] },
      include: { sourceTask: { select: { projectId: true, project: { select: { orgId: true } } } } },
    });
    if (!link) throw AppException.notFound('Link');
    await this.prisma.$transaction([
      this.prisma.taskActivity.create({
        data: { taskId, actorId, type: 'LINK_REMOVED', meta: { linkId, type: link.type } },
      }),
      this.prisma.taskLink.delete({ where: { id: linkId } }),
    ]);
    await this.events.emit({
      type: 'task.updated',
      orgId: link.sourceTask.project.orgId,
      projectId: link.sourceTask.projectId,
      taskId,
      actorId,
      payload: { taskId, linkRemoved: linkId },
    });
  }

  async watch(taskId: string, userId: string): Promise<void> {
    await this.prisma.taskWatcher.upsert({
      where: { taskId_userId: { taskId, userId } },
      create: { taskId, userId },
      update: {},
    });
  }

  async unwatch(taskId: string, userId: string): Promise<void> {
    await this.prisma.taskWatcher.deleteMany({ where: { taskId, userId } });
  }

  async watchers(taskId: string) {
    const rows = await this.prisma.taskWatcher.findMany({
      where: { taskId },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    });
    return rows.map((row) => row.user);
  }

  async subtasks(taskId: string) {
    const parent = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, project: { select: { key: true } } },
    });
    if (!parent) throw AppException.notFound('Task');
    const rows = await this.prisma.task.findMany({
      where: { parentId: taskId, isArchived: false },
      orderBy: { rank: 'asc' },
      include: TASK_INCLUDE,
    });
    return rows.map((row) => this.toDto(row, parent.project.key));
  }

  // ---------- helpers ----------

  private async nextNumber(tx: Prisma.TransactionClient, projectId: string): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ lastNumber: number }>>`
      INSERT INTO project_counters ("projectId", "lastNumber")
      VALUES (${projectId}::uuid, 1)
      ON CONFLICT ("projectId") DO UPDATE
        SET "lastNumber" = project_counters."lastNumber" + 1
      RETURNING "lastNumber"
    `;
    return rows[0].lastNumber;
  }

  private async validateReferences(
    projectId: string,
    orgId: string,
    refs: { assigneeId?: string | null; parentId?: string | null; sprintId?: string | null; labelIds?: string[] },
  ): Promise<void> {
    if (refs.assigneeId) {
      const membership = await this.prisma.orgMember.findUnique({
        where: { orgId_userId: { orgId, userId: refs.assigneeId } },
        select: { id: true },
      });
      if (!membership) throw AppException.badRequest('Assignee must be a member of the organization');
    }
    if (refs.parentId) {
      const parent = await this.prisma.task.findUnique({
        where: { id: refs.parentId },
        select: { projectId: true },
      });
      if (!parent || parent.projectId !== projectId) {
        throw AppException.badRequest('Parent task must belong to the same project');
      }
    }
    if (refs.sprintId) {
      const sprint = await this.prisma.sprint.findUnique({
        where: { id: refs.sprintId },
        select: { projectId: true, status: true },
      });
      if (!sprint || sprint.projectId !== projectId) {
        throw AppException.badRequest('Sprint must belong to the same project');
      }
      if (sprint.status === 'COMPLETED') throw AppException.badRequest('Cannot add tasks to a completed sprint');
    }
    if (refs.labelIds?.length) {
      const count = await this.prisma.label.count({ where: { orgId, id: { in: refs.labelIds } } });
      if (count !== new Set(refs.labelIds).size) {
        throw AppException.badRequest('All labels must belong to the organization');
      }
    }
  }

  private async notifyWatchers(taskId: string, actorId: string, message: string): Promise<void> {
    const [task, watchers] = await Promise.all([
      this.prisma.task.findUnique({
        where: { id: taskId },
        select: { title: true, number: true, projectId: true, project: { select: { key: true, orgId: true } } },
      }),
      this.prisma.taskWatcher.findMany({ where: { taskId }, select: { userId: true } }),
    ]);
    if (!task) return;
    for (const watcher of watchers) {
      if (watcher.userId === actorId) continue;
      await this.notifications.notify({
        userId: watcher.userId,
        actorId,
        type: 'TASK_UPDATED',
        title: `${task.project.key}-${task.number}: ${message}`,
        body: task.title,
        orgId: task.project.orgId,
        projectId: task.projectId,
        taskId,
        linkPath: `/projects/${task.projectId}/tasks/${taskId}`,
      });
    }
  }

  private toDto(
    task: {
      id: string;
      number: number;
      title: string;
      description: string | null;
      statusId: string;
      status?: unknown;
      priority: string;
      assigneeId: string | null;
      assignee?: unknown;
      authorId: string;
      author?: unknown;
      parentId: string | null;
      sprintId: string | null;
      dueDate: Date | null;
      estimate: number | null;
      rank: string;
      version: number;
      completedAt: Date | null;
      isArchived: boolean;
      createdAt: Date;
      updatedAt: Date;
      labels?: Array<{ label: { id: string; name: string; color: string; orgId: string } }>;
      _count?: { comments: number; subtasks: number };
    },
    projectKey: string,
  ) {
    return {
      id: task.id,
      key: `${projectKey}-${task.number}`,
      projectId: (task as unknown as { projectId: string }).projectId,
      number: task.number,
      title: task.title,
      description: task.description,
      statusId: task.statusId,
      status: task.status ?? undefined,
      priority: task.priority,
      assigneeId: task.assigneeId,
      assignee: task.assignee ?? null,
      authorId: task.authorId,
      author: task.author ?? undefined,
      parentId: task.parentId,
      sprintId: task.sprintId,
      dueDate: task.dueDate?.toISOString() ?? null,
      estimate: task.estimate,
      rank: task.rank,
      version: task.version,
      labels: (task.labels ?? []).map((entry) => entry.label),
      commentCount: task._count?.comments ?? 0,
      subTaskCount: task._count?.subtasks ?? 0,
      completedAt: task.completedAt?.toISOString() ?? null,
      isArchived: task.isArchived,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
    };
  }
}

function versionConflict(current: TaskContext): AppException {
  return new AppException(
    'VERSION_CONFLICT',
    'This task was changed by someone else. Reload to get the latest version.',
    {
      currentVersion: current.version,
      current: {
        id: current.id,
        title: current.title,
        description: current.description,
        statusId: current.statusId,
        assigneeId: current.assigneeId,
        priority: current.priority,
        dueDate: current.dueDate?.toISOString() ?? null,
        estimate: current.estimate,
      },
    },
  );
}

async function assertTransitionAllowed(
  tx: Prisma.TransactionClient,
  current: TaskContext,
  target: { id: string; name: string; category: string },
): Promise<void> {
  const workflow = (current.project.workflow ?? {}) as ProjectWorkflow;
  const blocked = workflow.blockedTransitions ?? [];
  if (blocked.some((transition) => transition.from === current.statusId && transition.to === target.id)) {
    throw new AppException(
      'PRECONDITION_FAILED',
      `Transition from "${current.status.name}" to "${target.name}" is not allowed by the project workflow`,
    );
  }
  if (target.category === 'DONE' && workflow.requireSubtasksDone !== false) {
    const openSubtasks = await tx.task.count({
      where: {
        parentId: current.id,
        isArchived: false,
        status: { category: { notIn: ['DONE', 'CANCELED'] } },
      },
    });
    if (openSubtasks > 0) {
      throw new AppException(
        'PRECONDITION_FAILED',
        `Cannot complete the task: ${openSubtasks} subtask(s) are still open`,
        { openSubtasks },
      );
    }
  }
}

function invertLinkType(type: TaskLinkType): TaskLinkType {
  if (type === 'BLOCKS') return 'BLOCKED_BY';
  if (type === 'BLOCKED_BY') return 'BLOCKS';
  if (type === 'DUPLICATES') return 'DUPLICATES';
  return 'RELATES_TO';
}
