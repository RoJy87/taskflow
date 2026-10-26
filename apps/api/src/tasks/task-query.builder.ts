import { Prisma } from '@prisma/client';
import { TaskListQuery } from './dto/task.dto';

export interface ResolvedTaskFilters {
  where: Prisma.TaskWhereInput;
  orderBy: Prisma.TaskOrderByWithRelationInput[];
  groupBy?: string;
}

export const PRIORITY_ORDER: Record<string, number> = {
  NONE: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

function csv(value?: string): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Собирает Prisma-фильтр из query-параметров. Все значения идут в параметризованный
 * запрос через Prisma (никакой конкатенации SQL), "me" подставляется из сессии.
 */
export function buildTaskFilters(
  projectId: string,
  query: TaskListQuery,
  currentUserId: string,
): ResolvedTaskFilters {
  const where: Prisma.TaskWhereInput = { projectId };

  if (query.includeArchived !== 'true') where.isArchived = false;

  const statusIds = csv(query.statusId);
  if (statusIds.length) where.statusId = { in: statusIds };

  const assignees = csv(query.assigneeId);
  if (assignees.length) {
    const resolved = assignees.map((value) => (value === 'me' ? currentUserId : value));
    const wantsNone = resolved.includes('none');
    const ids = resolved.filter((value) => value !== 'none');
    if (wantsNone && ids.length) {
      where.OR = [{ assigneeId: { in: ids } }, { assigneeId: null }];
    } else if (wantsNone) {
      where.assigneeId = null;
    } else {
      where.assigneeId = { in: ids };
    }
  }

  const priorities = csv(query.priority);
  if (priorities.length) where.priority = { in: priorities as Prisma.EnumTaskPriorityFilter['in'] };

  const labelIds = csv(query.labelId);
  if (labelIds.length) where.labels = { some: { labelId: { in: labelIds } } };

  if (query.sprintId) {
    if (query.sprintId === 'none') where.sprintId = null;
    else if (query.sprintId === 'active') where.sprint = { status: 'ACTIVE' };
    else where.sprintId = query.sprintId;
  }

  if (query.parentId) where.parentId = query.parentId;

  if (query.q) {
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      {
        OR: [
          { title: { contains: query.q, mode: 'insensitive' } },
          { description: { contains: query.q, mode: 'insensitive' } },
        ],
      },
    ];
  }

  const now = new Date();
  if (query.due === 'overdue') {
    where.dueDate = { lt: new Date(now.getFullYear(), now.getMonth(), now.getDate()) };
    where.status = { category: { notIn: ['DONE', 'CANCELED'] } };
  } else if (query.due === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    where.dueDate = { gte: start, lt: end };
  } else if (query.due === 'week') {
    const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    where.dueDate = { gte: now, lte: end };
  } else if (query.due === 'none') {
    where.dueDate = null;
  }

  return {
    where,
    orderBy: buildOrderBy(query.sort, query.groupBy),
    groupBy: query.groupBy,
  };
}

export function buildOrderBy(sort?: string, groupBy?: string): Prisma.TaskOrderByWithRelationInput[] {
  const [fieldRaw, dirRaw] = (sort ?? '').split(':');
  const dir: Prisma.SortOrder = dirRaw === 'desc' ? 'desc' : 'asc';

  const groupOrder: Prisma.TaskOrderByWithRelationInput[] =
    groupBy === 'status'
      ? [{ status: { position: 'asc' } }]
      : groupBy === 'assignee'
        ? [{ assigneeId: 'asc' }]
        : groupBy === 'priority'
          ? [{ priority: 'desc' }]
          : groupBy === 'sprint'
            ? [{ sprintId: 'asc' }]
            : [];

  switch (fieldRaw) {
    case 'title':
      return [...groupOrder, { title: dir }];
    case 'dueDate':
      return [...groupOrder, { dueDate: { sort: dir, nulls: 'last' } }, { createdAt: 'desc' }];
    case 'priority':
      return [...groupOrder, { priority: dir }, { createdAt: 'desc' }];
    case 'number':
      return [...groupOrder, { number: dir }];
    case 'updatedAt':
      return [...groupOrder, { updatedAt: dir }];
    case 'createdAt':
      return [...groupOrder, { createdAt: dir }];
    case 'rank':
      return [...groupOrder, { rank: dir }];
    default:
      // По умолчанию: группировка (если есть), затем статус+rank как на доске
      return groupOrder.length ? [...groupOrder, { rank: 'asc' }] : [{ status: { position: 'asc' } }, { rank: 'asc' }];
  }
}

export const TASK_INCLUDE = {
  status: {
    select: { id: true, name: true, color: true, category: true, position: true },
  },
  assignee: { select: { id: true, name: true, email: true, avatarUrl: true } },
  author: { select: { id: true, name: true, email: true, avatarUrl: true } },
  labels: { include: { label: { select: { id: true, name: true, color: true, orgId: true } } } },
  _count: { select: { comments: { where: { deletedAt: null } }, subtasks: { where: { isArchived: false } } } },
} as const;
