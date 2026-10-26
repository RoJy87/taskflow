import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private projectFilter(orgId: string, projectId?: string): Prisma.Sql {
    return projectId
      ? Prisma.sql`t."projectId" = ${projectId}::uuid`
      : Prisma.sql`p."orgId" = ${orgId}::uuid`;
  }

  async byStatus(orgId: string, projectId?: string) {
    const rows = await this.prisma.$queryRaw<Array<{ name: string; color: string; category: string; count: bigint; points: number }>>(
      Prisma.sql`
        SELECT s.name, s.color, s.category::text AS category, count(t.id)::bigint AS count,
               COALESCE(sum(t.estimate), 0)::int AS points
        FROM statuses s
        JOIN projects p ON p.id = s."projectId"
        LEFT JOIN tasks t ON t."statusId" = s.id AND t."isArchived" = false AND ${this.projectFilter(orgId, projectId)}
        WHERE ${projectId ? Prisma.sql`p.id = ${projectId}::uuid` : Prisma.sql`p."orgId" = ${orgId}::uuid`}
        GROUP BY s.id, s.name, s.color, s.category, s.position
        ORDER BY s.position ASC
      `,
    );
    return rows.map((row) => ({ ...row, count: Number(row.count), points: Number(row.points) }));
  }

  async byAssignee(orgId: string, projectId?: string) {
    const rows = await this.prisma.$queryRaw<Array<{ userId: string | null; name: string | null; total: bigint; done: bigint; points: number }>>(
      Prisma.sql`
        SELECT t."assigneeId" AS "userId", u.name,
               count(*)::bigint AS total,
               count(*) FILTER (WHERE s.category = 'DONE')::bigint AS done,
               COALESCE(sum(t.estimate) FILTER (WHERE s.category = 'DONE'), 0)::int AS points
        FROM tasks t
        JOIN projects p ON p.id = t."projectId"
        JOIN statuses s ON s.id = t."statusId"
        LEFT JOIN users u ON u.id = t."assigneeId"
        WHERE ${this.projectFilter(orgId, projectId)} AND t."isArchived" = false
        GROUP BY t."assigneeId", u.name
        ORDER BY total DESC
      `,
    );
    return rows.map((row) => ({
      userId: row.userId,
      name: row.name ?? 'Unassigned',
      total: Number(row.total),
      done: Number(row.done),
      points: Number(row.points),
      completionRate: Number(row.total) ? Math.round((Number(row.done) / Number(row.total)) * 100) : 0,
    }));
  }

  /** Время жизни задачи: от создания до перевода в DONE (в днях). */
  async cycleTime(orgId: string, projectId?: string) {
    const rows = await this.prisma.$queryRaw<Array<{ avg: number | null; p50: number | null; p90: number | null; count: bigint }>>(
      Prisma.sql`
        SELECT
          avg(EXTRACT(EPOCH FROM (t."completedAt" - t."createdAt")) / 86400)::float AS avg,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (t."completedAt" - t."createdAt")) / 86400)::float AS p50,
          percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (t."completedAt" - t."createdAt")) / 86400)::float AS p90,
          count(*)::bigint AS count
        FROM tasks t
        JOIN projects p ON p.id = t."projectId"
        WHERE ${this.projectFilter(orgId, projectId)}
          AND t."isArchived" = false
          AND t."completedAt" IS NOT NULL
          AND t."completedAt" >= t."createdAt"
      `,
    );
    const row = rows[0];
    const round = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);
    return {
      completedTasks: Number(row?.count ?? 0),
      averageDays: round(row?.avg ?? null),
      medianDays: round(row?.p50 ?? null),
      p90Days: round(row?.p90 ?? null),
    };
  }

  async throughput(orgId: string, projectId?: string, weeks = 8) {
    const safeWeeks = Math.min(Math.max(weeks, 1), 52);
    const rows = await this.prisma.$queryRaw<Array<{ week: Date; completed: bigint; created: bigint }>>(
      Prisma.sql`
        WITH weeks AS (
          SELECT generate_series(
            date_trunc('week', now()) - (${safeWeeks - 1} || ' weeks')::interval,
            date_trunc('week', now()),
            '1 week'
          ) AS week_start
        )
        SELECT w.week_start AS week,
          count(t.id) FILTER (WHERE t."completedAt" >= w.week_start AND t."completedAt" < w.week_start + interval '1 week')::bigint AS completed,
          count(t.id) FILTER (WHERE t."createdAt" >= w.week_start AND t."createdAt" < w.week_start + interval '1 week')::bigint AS created
        FROM weeks w
        LEFT JOIN projects p ON ${projectId ? Prisma.sql`p.id = ${projectId}::uuid` : Prisma.sql`p."orgId" = ${orgId}::uuid`}
        LEFT JOIN tasks t ON t."projectId" = p.id AND t."isArchived" = false
          AND ((t."completedAt" >= w.week_start AND t."completedAt" < w.week_start + interval '1 week')
            OR (t."createdAt" >= w.week_start AND t."createdAt" < w.week_start + interval '1 week'))
        GROUP BY w.week_start
        ORDER BY w.week_start ASC
      `,
    );
    return rows.map((row) => ({
      week: row.week.toISOString().slice(0, 10),
      completed: Number(row.completed),
      created: Number(row.created),
    }));
  }

  async summary(orgId: string, projectId?: string) {
    const rows = await this.prisma.$queryRaw<
      Array<{ total: bigint; open: bigint; done: bigint; overdue: bigint; unassigned: bigint; points: number }>
    >(
      Prisma.sql`
        SELECT count(*)::bigint AS total,
          count(*) FILTER (WHERE s.category IN ('TODO','IN_PROGRESS'))::bigint AS open,
          count(*) FILTER (WHERE s.category = 'DONE')::bigint AS done,
          count(*) FILTER (WHERE t."dueDate" < now() AND s.category NOT IN ('DONE','CANCELED'))::bigint AS overdue,
          count(*) FILTER (WHERE t."assigneeId" IS NULL AND s.category NOT IN ('DONE','CANCELED'))::bigint AS unassigned,
          COALESCE(sum(t.estimate) FILTER (WHERE s.category = 'DONE'), 0)::int AS points
        FROM tasks t
        JOIN projects p ON p.id = t."projectId"
        JOIN statuses s ON s.id = t."statusId"
        WHERE ${this.projectFilter(orgId, projectId)} AND t."isArchived" = false
      `,
    );
    const row = rows[0];
    return {
      total: Number(row?.total ?? 0),
      open: Number(row?.open ?? 0),
      done: Number(row?.done ?? 0),
      overdue: Number(row?.overdue ?? 0),
      unassigned: Number(row?.unassigned ?? 0),
      completedPoints: Number(row?.points ?? 0),
    };
  }
}
