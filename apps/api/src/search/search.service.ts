import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { parseQuery, QueryFilter } from './query-parser';

const PRIORITIES = new Set(['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT']);
const STATUS_ALIASES: Record<string, string[]> = {
  open: ['TODO', 'IN_PROGRESS'],
  done: ['DONE'],
  canceled: ['CANCELED'],
  todo: ['TODO'],
  in_progress: ['IN_PROGRESS'],
  inprogress: ['IN_PROGRESS'],
};

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(params: {
    orgId: string;
    userId: string;
    query: string;
    page: number;
    pageSize: number;
  }) {
    const parsed = parseQuery(params.query ?? '');
    const page = Math.max(1, params.page);
    const pageSize = Math.min(Math.max(params.pageSize, 1), 50);
    const offset = (page - 1) * pageSize;

    const conditions: Prisma.Sql[] = [Prisma.sql`p."orgId" = ${params.orgId}::uuid`, Prisma.sql`t."isArchived" = false`];
    for (const filter of parsed.filters) {
      const fragment = this.filterFragment(filter, params.userId);
      if (fragment) conditions.push(filter.negated ? Prisma.sql`NOT (${fragment})` : fragment);
    }
    const where = Prisma.join(conditions, ' AND ');

    const tsQuery = Prisma.sql`websearch_to_tsquery('english', ${parsed.text})`;
    const textCondition = parsed.text
      ? Prisma.sql`AND (t."searchVector" @@ ${tsQuery} OR t.title ILIKE ${'%' + parsed.text + '%'})`
      : Prisma.empty;

    const tasks = await this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
      SELECT t.id, t."number", t.title, t."statusId", t.priority, t."assigneeId",
             t."dueDate", t."updatedAt", p.key AS "projectKey",
             ts_headline('english', t.title,
               ${tsQuery},
               'StartSel=[[[, StopSel=]]], MaxWords=40, MinWords=5') AS headline
      FROM tasks t
      JOIN projects p ON p.id = t."projectId"
      LEFT JOIN statuses s ON s.id = t."statusId"
      LEFT JOIN users u ON u.id = t."assigneeId"
      LEFT JOIN users au ON au.id = t."authorId"
      LEFT JOIN sprints sp ON sp.id = t."sprintId"
      WHERE ${where} ${textCondition}
      ORDER BY ${parsed.text ? Prisma.sql`ts_rank(t."searchVector", ${tsQuery}) DESC,` : Prisma.empty} t."updatedAt" DESC
      LIMIT ${pageSize} OFFSET ${offset}
    `);

    const taskTotal = await this.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT count(*)::bigint AS count
      FROM tasks t
      JOIN projects p ON p.id = t."projectId"
      LEFT JOIN statuses s ON s.id = t."statusId"
      LEFT JOIN users u ON u.id = t."assigneeId"
      LEFT JOIN users au ON au.id = t."authorId"
      LEFT JOIN sprints sp ON sp.id = t."sprintId"
      WHERE ${where} ${textCondition}
    `);

    const comments = parsed.text
      ? await this.prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
          SELECT c.id, c."taskId", c."authorId", t."number", p.key AS "projectKey",
                 ts_headline('english', c.body,
                   ${tsQuery},
                   'StartSel=[[[, StopSel=]]], MaxWords=35, MinWords=5') AS headline
          FROM comments c
          JOIN tasks t ON t.id = c."taskId"
          JOIN projects p ON p.id = t."projectId"
          LEFT JOIN statuses s ON s.id = t."statusId"
          LEFT JOIN users u ON u.id = t."assigneeId"
          LEFT JOIN users au ON au.id = t."authorId"
          LEFT JOIN sprints sp ON sp.id = t."sprintId"
          WHERE c."deletedAt" IS NULL
            AND to_tsvector('english', c.body) @@ ${tsQuery}
            AND ${where}
          ORDER BY c."createdAt" DESC
          LIMIT ${pageSize} OFFSET ${offset}
        `)
      : [];

    return {
      tasks: tasks.map((row) => ({
        id: row.id,
        key: `${row.projectKey}-${row.number}`,
        number: row.number,
        title: row.title,
        statusId: row.statusId,
        priority: row.priority,
        assigneeId: row.assigneeId,
        dueDate: row.dueDate ? (row.dueDate as Date).toISOString() : null,
        updatedAt: (row.updatedAt as Date).toISOString(),
        headline: sanitizeHeadline(String(row.headline ?? row.title)),
      })),
      comments: comments.map((row) => ({
        id: row.id,
        taskId: row.taskId,
        taskKey: `${row.projectKey}-${row.number}`,
        authorId: row.authorId,
        headline: sanitizeHeadline(String(row.headline ?? '')),
      })),
      total: Number(taskTotal[0]?.count ?? 0) + comments.length,
      page,
      pageSize,
      parsed: { text: parsed.text, filters: parsed.filters },
    };
  }

  /** Превращает один фильтр в SQL-фрагмент. Все значения — параметры. */
  private filterFragment(filter: QueryFilter, userId: string): Prisma.Sql | null {
    const value = filter.value.trim();
    switch (filter.field) {
      case 'status': {
        const alias = STATUS_ALIASES[value.toLowerCase()];
        if (alias) return Prisma.sql`s.category::text = ANY(${alias})`;
        return Prisma.sql`s.name ILIKE ${value}`;
      }
      case 'assignee': {
        if (value.toLowerCase() === 'me') return Prisma.sql`t."assigneeId" = ${userId}::uuid`;
        if (value.toLowerCase() === 'none') return Prisma.sql`t."assigneeId" IS NULL`;
        return Prisma.sql`(u.email ILIKE ${value} OR u.name ILIKE ${value})`;
      }
      case 'author': {
        if (value.toLowerCase() === 'me') return Prisma.sql`t."authorId" = ${userId}::uuid`;
        return Prisma.sql`(au.email ILIKE ${value} OR au.name ILIKE ${value})`;
      }
      case 'priority': {
        const priority = value.toUpperCase();
        if (!PRIORITIES.has(priority)) return null;
        return Prisma.sql`t.priority::text = ${priority}`;
      }
      case 'label':
        return Prisma.sql`EXISTS (
          SELECT 1 FROM task_labels tl
          JOIN labels l ON l.id = tl."labelId"
          WHERE tl."taskId" = t.id AND l.name ILIKE ${value}
        )`;
      case 'sprint': {
        if (value.toLowerCase() === 'active') {
          return Prisma.sql`EXISTS (SELECT 1 FROM sprints sx WHERE sx.id = t."sprintId" AND sx.status = 'ACTIVE')`;
        }
        if (value.toLowerCase() === 'none') return Prisma.sql`t."sprintId" IS NULL`;
        return Prisma.sql`sp.name ILIKE ${value}`;
      }
      case 'project':
        return Prisma.sql`p.key = ${value.toUpperCase()}`;
      case 'parent':
        if (value.toLowerCase() === 'none') return Prisma.sql`t."parentId" IS NULL`;
        return Prisma.sql`t."parentId" = ${value}::uuid`;
      case 'due':
      case 'created':
      case 'updated': {
        const column =
          filter.field === 'due' ? 'dueDate' : filter.field === 'created' ? 'createdAt' : 'updatedAt';
        return this.dateFragment(column, value);
      }
      default:
        return null;
    }
  }

  private dateFragment(column: 'dueDate' | 'createdAt' | 'updatedAt', value: string): Prisma.Sql | null {
    const lower = value.toLowerCase();
    const col = Prisma.raw(`t."${column}"`);
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    if (lower === 'none') return Prisma.sql`${col} IS NULL`;
    if (lower === 'overdue') return Prisma.sql`${col} < ${startOfToday}`;
    if (lower === 'today') {
      const tomorrow = new Date(startOfToday.getTime() + 86_400_000);
      return Prisma.sql`${col} >= ${startOfToday} AND ${col} < ${tomorrow}`;
    }
    if (lower === 'week') {
      const inWeek = new Date(today.getTime() + 7 * 86_400_000);
      return Prisma.sql`${col} >= ${today} AND ${col} <= ${inWeek}`;
    }

    const match = /^(>=|<=|>|<)?\s*(-?\d+[dwmy])?$|^(>=|<=|>|<)?\s*(\d{4}-\d{2}-\d{2})$/.exec(value);
    if (match) {
      const operator = (match[1] ?? match[3] ?? '>=') as string;
      const relative = match[2];
      const absolute = match[4];
      let date: Date;
      if (relative) {
        const amount = Number(relative.slice(0, -1));
        const unit = relative.slice(-1);
        date = new Date(today);
        if (unit === 'd') date.setDate(date.getDate() + amount);
        if (unit === 'w') date.setDate(date.getDate() + amount * 7);
        if (unit === 'm') date.setMonth(date.getMonth() + amount);
        if (unit === 'y') date.setFullYear(date.getFullYear() + amount);
      } else if (absolute) {
        date = new Date(`${absolute}T00:00:00.000Z`);
      } else {
        return null;
      }
      const sqlOperator = Prisma.raw(operator);
      return Prisma.sql`${col} ${sqlOperator} ${date}`;
    }
    // ISO-дата/время как есть
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return Prisma.sql`${col} = ${parsed}`;
  }
}

/** Экранирует HTML в подсветке и оставляет маркеры [[[ ]]] для рендера в <mark>. */
function sanitizeHeadline(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[\[\[/g, '\u0001')
    .replace(/\]\]\]/g, '\u0002')
    .replace(/\u0001/g, '[[[')
    .replace(/\u0002/g, ']]]');
}
