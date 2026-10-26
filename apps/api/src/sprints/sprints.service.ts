import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { EventsService } from '../common/events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CompleteSprintDto, CreateSprintDto, UpdateSprintDto } from './dto/sprint.dto';

@Injectable()
export class SprintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(projectId: string) {
    const sprints = await this.prisma.sprint.findMany({
      where: { projectId },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: {
        _count: { select: { tasks: { where: { isArchived: false } } } },
      },
    });
    const doneCounts = await this.prisma.task.groupBy({
      by: ['sprintId'],
      where: {
        projectId,
        sprintId: { in: sprints.map((s) => s.id) },
        status: { category: 'DONE' },
        isArchived: false,
      },
      _count: { _all: true },
    });
    const doneMap = new Map(doneCounts.map((row) => [row.sprintId, row._count._all]));
    return sprints.map((sprint) => ({
      ...this.toDto(sprint),
      taskCount: sprint._count.tasks,
      doneCount: doneMap.get(sprint.id) ?? 0,
    }));
  }

  async get(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({
      where: { id: sprintId },
      include: { _count: { select: { tasks: { where: { isArchived: false } } } } },
    });
    if (!sprint) throw AppException.notFound('Sprint');
    const done = await this.prisma.task.count({
      where: { sprintId, status: { category: 'DONE' }, isArchived: false },
    });
    return { ...this.toDto(sprint), taskCount: sprint._count.tasks, doneCount: done };
  }

  async create(projectId: string, dto: CreateSprintDto, actorId: string) {
    const sprint = await this.prisma.sprint.create({
      data: {
        projectId,
        name: dto.name.trim(),
        goal: dto.goal ?? null,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        createdById: actorId,
      },
    });
    return this.toDto(sprint);
  }

  async update(sprintId: string, dto: UpdateSprintDto) {
    const sprint = await this.prisma.sprint.findUniqueOrThrow({ where: { id: sprintId } });
    if (sprint.status === 'COMPLETED') throw AppException.conflict('Completed sprint cannot be edited');
    const updated = await this.prisma.sprint.update({
      where: { id: sprintId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.goal !== undefined ? { goal: dto.goal } : {}),
        ...(dto.startDate !== undefined ? { startDate: new Date(dto.startDate) } : {}),
        ...(dto.endDate !== undefined ? { endDate: new Date(dto.endDate) } : {}),
      },
    });
    return this.toDto(updated);
  }

  async remove(sprintId: string): Promise<void> {
    const sprint = await this.prisma.sprint.findUniqueOrThrow({
      where: { id: sprintId },
      select: { status: true, projectId: true },
    });
    if (sprint.status === 'ACTIVE') {
      throw AppException.conflict('Active sprint cannot be deleted; complete it first');
    }
    await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { sprintId }, data: { sprintId: null } }),
      this.prisma.sprint.delete({ where: { id: sprintId } }),
    ]);
  }

  async start(sprintId: string, actorId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) throw AppException.notFound('Sprint');
    if (sprint.status !== 'PLANNED') throw AppException.conflict('Only planned sprints can be started');

    const active = await this.prisma.sprint.findFirst({
      where: { projectId: sprint.projectId, status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    if (active) {
      throw AppException.conflict(`Sprint "${active.name}" is already active. Complete it first.`, {
        activeSprintId: active.id,
      });
    }

    const now = new Date();
    const updated = await this.prisma.sprint.update({
      where: { id: sprintId },
      data: {
        status: 'ACTIVE',
        startedAt: now,
        startDate: sprint.startDate ?? now,
        endDate: sprint.endDate ?? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
      },
    });

    await this.events.emit({
      type: 'sprint.started',
      orgId: (await this.orgIdOf(sprint.projectId)) as string,
      projectId: sprint.projectId,
      actorId,
      payload: { sprint: this.toDto(updated) },
    });
    await this.notifyProjectWatchers(sprint.projectId, actorId, `Sprint "${updated.name}" started`);
    return this.toDto(updated);
  }

  async complete(sprintId: string, dto: CompleteSprintDto, actorId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) throw AppException.notFound('Sprint');
    if (sprint.status !== 'ACTIVE') throw AppException.conflict('Only an active sprint can be completed');

    if (dto.targetSprintId) {
      const target = await this.prisma.sprint.findFirst({
        where: { id: dto.targetSprintId, projectId: sprint.projectId, status: { in: ['PLANNED', 'ACTIVE'] } },
      });
      if (!target) throw AppException.badRequest('Target sprint must be planned or active in the same project');
    }

    const unfinished = await this.prisma.task.findMany({
      where: {
        sprintId,
        isArchived: false,
        status: { category: { notIn: ['DONE', 'CANCELED'] } },
      },
      select: { id: true },
    });

    const completedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (unfinished.length) {
        await tx.task.updateMany({
          where: { id: { in: unfinished.map((t) => t.id) } },
          data: { sprintId: dto.targetSprintId ?? null },
        });
        await tx.taskActivity.createMany({
          data: unfinished.map((task) => ({
            taskId: task.id,
            actorId,
            type: 'SPRINT_CHANGED' as const,
            field: 'sprintId',
            oldValue: sprintId,
            newValue: dto.targetSprintId ?? null,
            meta: { reason: 'sprint_completed' },
          })),
        });
      }
      await tx.sprint.update({
        where: { id: sprintId },
        data: { status: 'COMPLETED', completedAt },
      });
    });

    const orgId = (await this.orgIdOf(sprint.projectId)) as string;
    await this.events.emit({
      type: 'sprint.completed',
      orgId,
      projectId: sprint.projectId,
      actorId,
      payload: {
        sprint: { id: sprintId, name: sprint.name },
        movedToBacklog: dto.targetSprintId ? 0 : unfinished.length,
        movedToSprint: dto.targetSprintId ? unfinished.length : 0,
      },
    });
    await this.notifyProjectWatchers(
      sprint.projectId,
      actorId,
      `Sprint "${sprint.name}" completed${unfinished.length ? `, ${unfinished.length} task(s) moved` : ''}`,
    );
    return this.get(sprintId);
  }

  async addTasks(sprintId: string, taskIds: string[]) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) throw AppException.notFound('Sprint');
    if (sprint.status === 'COMPLETED') throw AppException.conflict('Sprint is completed');

    const tasks = await this.prisma.task.findMany({
      where: { id: { in: taskIds }, projectId: sprint.projectId },
      select: { id: true, sprintId: true },
    });
    if (tasks.length !== taskIds.length) {
      throw AppException.badRequest('Some tasks do not belong to this project');
    }
    await this.prisma.task.updateMany({ where: { id: { in: taskIds } }, data: { sprintId } });
    return { added: tasks.length };
  }

  async removeTasks(sprintId: string, taskIds: string[]) {
    const result = await this.prisma.task.updateMany({
      where: { sprintId, id: { in: taskIds } },
      data: { sprintId: null },
    });
    return { removed: result.count };
  }

  /** Бэклог: задачи без спринта, не завершённые и не в архиве. */
  async backlog(projectId: string, page: number, pageSize: number) {
    const take = Math.min(Math.max(pageSize, 1), 200);
    const skip = (Math.max(page, 1) - 1) * take;
    const where: Prisma.TaskWhereInput = { projectId, sprintId: null, isArchived: false };
    const [tasks, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where,
        orderBy: [{ status: { position: 'asc' } }, { rank: 'asc' }],
        skip,
        take,
        include: {
          status: { select: { id: true, name: true, color: true, category: true } },
          assignee: { select: { id: true, name: true, avatarUrl: true } },
          labels: { include: { label: { select: { id: true, name: true, color: true } } } },
        },
      }),
      this.prisma.task.count({ where }),
    ]);
    return {
      items: tasks.map((task) => ({
        id: task.id,
        number: task.number,
        title: task.title,
        status: task.status,
        priority: task.priority,
        estimate: task.estimate,
        assignee: task.assignee,
        labels: task.labels.map((l) => l.label),
        updatedAt: task.updatedAt.toISOString(),
      })),
      total,
      page,
      pageSize: take,
      hasMore: Math.max(page, 1) * take < total,
    };
  }

  /**
   * Burndown: остаток оценки на конец каждого дня.
   * Точка «сделано» — completedAt; задачи, созданные позже старта, учитываются
   * с даты создания. Изменения scope внутри спринта не реконструируются по дням
   * (см. DECISIONS.md) — линия считается по текущему составу спринта.
   */
  async burndown(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) throw AppException.notFound('Sprint');

    const start = sprint.startedAt ?? sprint.startDate ?? sprint.createdAt;
    const end = sprint.completedAt ?? sprint.endDate ?? new Date();
    const tasks = await this.prisma.task.findMany({
      where: { sprintId, isArchived: false },
      select: { id: true, estimate: true, completedAt: true, createdAt: true },
    });

    const weight = (estimate: number | null) => (estimate === null || estimate === 0 ? 0 : estimate);
    const total = tasks.reduce((sum, task) => sum + weight(task.estimate), 0);
    const taskCount = tasks.length;

    const days: Array<{ date: string; remaining: number; ideal: number }> = [];
    const startDay = startOfDay(start);
    const endDay = startOfDay(end);
    const totalDays = Math.max(1, Math.round((endDay.getTime() - startDay.getTime()) / 86_400_000));

    for (let index = 0; index <= totalDays; index += 1) {
      const day = new Date(startDay.getTime() + index * 86_400_000);
      const dayEnd = new Date(day.getTime() + 86_400_000 - 1);
      const remaining = tasks
        .filter((task) => task.createdAt <= dayEnd)
        .filter((task) => !task.completedAt || task.completedAt > dayEnd)
        .reduce((sum, task) => sum + weight(task.estimate), 0);
      days.push({
        date: day.toISOString().slice(0, 10),
        remaining,
        ideal: Math.max(0, Math.round((total * (totalDays - index)) / totalDays)),
      });
    }

    return {
      sprintId,
      sprintName: sprint.name,
      startDate: startDay.toISOString().slice(0, 10),
      endDate: endDay.toISOString().slice(0, 10),
      totalPoints: total,
      taskCount,
      completedPoints: total - (days[days.length - 1]?.remaining ?? total),
      days,
    };
  }

  /** Velocity: сумма оценок завершённых задач по завершённым спринтам (последние N). */
  async velocity(projectId: string, lastSprints = 6) {
    const sprints = await this.prisma.sprint.findMany({
      where: { projectId, status: 'COMPLETED' },
      orderBy: { completedAt: 'desc' },
      take: Math.min(Math.max(lastSprints, 1), 20),
      select: { id: true, name: true, completedAt: true },
    });
    const result = [];
    for (const sprint of sprints.reverse()) {
      const aggregate = await this.prisma.task.aggregate({
        where: { sprintId: sprint.id, status: { category: 'DONE' } },
        _sum: { estimate: true },
        _count: { _all: true },
      });
      result.push({
        sprintId: sprint.id,
        name: sprint.name,
        completedAt: sprint.completedAt?.toISOString() ?? null,
        points: aggregate._sum.estimate ?? 0,
        tasks: aggregate._count._all,
      });
    }
    const average = result.length
      ? Math.round((result.reduce((sum, row) => sum + row.points, 0) / result.length) * 10) / 10
      : 0;
    return { sprints: result, averagePoints: average };
  }

  private async orgIdOf(projectId: string): Promise<string | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { orgId: true },
    });
    return project?.orgId ?? null;
  }

  private async notifyProjectWatchers(projectId: string, actorId: string, title: string): Promise<void> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { orgId: true, name: true },
    });
    if (!project) return;
    const members = await this.prisma.orgMember.findMany({
      where: { orgId: project.orgId, role: { in: ['OWNER', 'ADMIN', 'MEMBER'] } },
      select: { userId: true },
    });
    for (const member of members) {
      await this.notifications.notify({
        userId: member.userId,
        actorId,
        type: title.includes('started') ? 'SPRINT_STARTED' : 'SPRINT_COMPLETED',
        title,
        body: project.name,
        orgId: project.orgId,
        projectId,
        linkPath: `/projects/${projectId}/sprints`,
      });
    }
  }

  private toDto(sprint: {
    id: string;
    projectId: string;
    name: string;
    goal: string | null;
    status: string;
    startDate: Date | null;
    endDate: Date | null;
    startedAt: Date | null;
    completedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      id: sprint.id,
      projectId: sprint.projectId,
      name: sprint.name,
      goal: sprint.goal,
      status: sprint.status,
      startDate: sprint.startDate?.toISOString() ?? null,
      endDate: sprint.endDate?.toISOString() ?? null,
      startedAt: sprint.startedAt?.toISOString() ?? null,
      completedAt: sprint.completedAt?.toISOString() ?? null,
      createdAt: sprint.createdAt.toISOString(),
    };
  }
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
