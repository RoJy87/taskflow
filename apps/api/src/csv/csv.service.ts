import { Injectable } from '@nestjs/common';
import { Prisma, TaskPriority } from '@prisma/client';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { JsonLogger } from '../common/logging/json-logger';
import { buildTaskFilters } from '../tasks/task-query.builder';
import { TaskListQuery } from '../tasks/dto/task.dto';
import { parseQuery } from '../search/query-parser';
import { buildTaskFilters as buildFiltersFromQuery } from '../tasks/task-query.builder';

export const CSV_COLUMNS = [
  'key',
  'project',
  'title',
  'description',
  'status',
  'category',
  'priority',
  'assignee_email',
  'author_email',
  'due_date',
  'estimate',
  'labels',
  'sprint',
  'parent_key',
  'created_at',
  'updated_at',
  'completed_at',
] as const;

interface ImportRowError {
  row: number;
  key?: string;
  errors: string[];
}

@Injectable()
export class CsvService {
  private readonly logger = new JsonLogger();

  constructor(private readonly prisma: PrismaService) {}

  /** Экспорт задач организации (или одного проекта) в CSV с учётом фильтров. */
  async exportTasks(orgId: string, projectId: string | undefined, rawQuery: Record<string, unknown>): Promise<string> {
    let where: Prisma.TaskWhereInput;
    let projectKeyMap = new Map<string, string>();

    if (projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: projectId, orgId },
        select: { key: true },
      });
      if (!project) throw AppException.notFound('Project');
      projectKeyMap.set(projectId, project.key);
      const query = toTaskQuery(rawQuery);
      where = buildTaskFilters(projectId, query, '00000000-0000-0000-0000-000000000000').where;
    } else {
      const ids = rawQuery.q
        ? (await this.searchIds(orgId, String(rawQuery.q))).filter(Boolean)
        : (await this.prisma.project.findMany({ where: { orgId }, select: { id: true, key: true } })).map((p) => {
            projectKeyMap.set(p.id, p.key);
            return p.id;
          });
      if (ids.length === 0) return stringify([[...CSV_COLUMNS]], { header: false });
      where = { projectId: { in: ids }, isArchived: false };
    }

    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: [{ projectId: 'asc' }, { number: 'asc' }],
      take: 50_000,
      include: {
        project: { select: { id: true, key: true } },
        status: { select: { name: true, category: true } },
        assignee: { select: { email: true } },
        author: { select: { email: true } },
        sprint: { select: { name: true } },
        labels: { include: { label: { select: { name: true } } } },
        parent: { select: { number: true, project: { select: { key: true } } } },
      },
    });

    const rows = tasks.map((task) => [
      `${task.project.key}-${task.number}`,
      task.project.key,
      task.title,
      task.description ?? '',
      task.status.name,
      task.status.category,
      task.priority,
      task.assignee?.email ?? '',
      task.author.email,
      task.dueDate ? task.dueDate.toISOString().slice(0, 10) : '',
      task.estimate ?? '',
      task.labels.map((l) => l.label.name).join('; '),
      task.sprint?.name ?? '',
      task.parent ? `${task.parent.project.key}-${task.parent.number}` : '',
      task.createdAt.toISOString(),
      task.updatedAt.toISOString(),
      task.completedAt?.toISOString() ?? '',
    ]);

    return stringify([[...CSV_COLUMNS], ...rows], { header: false });
  }

  /**
   * Импорт задач из CSV. Двухпроходный: сначала создаются задачи, затем
   * проставляются parent_key (родитель может быть ниже в файле).
   * События/webhooks на каждую строку не отправляются — bulk-операция,
   * пишется одна запись в аудит организации.
   */
  async importTasks(
    orgId: string,
    projectId: string,
    buffer: Buffer,
    actorId: string,
    dryRun: boolean,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, orgId },
      select: { id: true, key: true },
    });
    if (!project) throw AppException.notFound('Project');

    let records: Array<Record<string, string>>;
    try {
      records = parse(buffer, {
        columns: (header: string[]) => header.map((h) => h.trim().toLowerCase()),
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: true,
      });
    } catch (error) {
      throw AppException.badRequest(`CSV could not be parsed: ${(error as Error).message}`);
    }
    if (records.length > 2000) throw AppException.badRequest('Import is limited to 2000 rows per file');

    const [statuses, members, labels, projectStatuses] = await Promise.all([
      this.prisma.status.findMany({ where: { projectId }, select: { id: true, name: true } }),
      this.prisma.orgMember.findMany({
        where: { orgId },
        select: { userId: true, user: { select: { email: true } } },
      }),
      this.prisma.label.findMany({ where: { orgId }, select: { id: true, name: true } }),
      this.prisma.status.findMany({ where: { projectId }, orderBy: [{ isDefault: 'desc' }, { position: 'asc' }], select: { id: true } }),
    ]);

    const statusByName = new Map(statuses.map((s) => [s.name.toLowerCase(), s.id]));
    const memberByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m.userId]));
    const labelByName = new Map(labels.map((l) => [l.name.toLowerCase(), l.id]));
    const defaultStatusId = projectStatuses[0]?.id;
    if (!defaultStatusId) throw AppException.badRequest('Project has no statuses');

    const errors: ImportRowError[] = [];
    const valid: Array<{
      row: number;
      key?: string;
      title: string;
      description: string | null;
      statusId: string;
      priority: TaskPriority;
      assigneeId: string | null;
      dueDate: Date | null;
      estimate: number | null;
      labelIds: string[];
      parentKey: string | null;
    }> = [];

    records.forEach((record, index) => {
      const rowNumber = index + 2; // +1 заголовок, +1 с единицы
      const rowErrors: string[] = [];
      const title = (record.title ?? '').trim();
      if (!title) rowErrors.push('title is required');
      if (title.length > 300) rowErrors.push('title is longer than 300 characters');

      const statusName = (record.status ?? '').trim().toLowerCase();
      const statusId = statusName ? statusByName.get(statusName) : defaultStatusId;
      if (statusName && !statusId) rowErrors.push(`unknown status "${record.status}"`);

      const priorityRaw = (record.priority ?? 'NONE').trim().toUpperCase() || 'NONE';
      if (!['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priorityRaw)) {
        rowErrors.push(`unknown priority "${record.priority}"`);
      }

      const assigneeEmail = (record.assignee_email ?? '').trim().toLowerCase();
      let assigneeId: string | null = null;
      if (assigneeEmail) {
        assigneeId = memberByEmail.get(assigneeEmail) ?? null;
        if (!assigneeId) rowErrors.push(`assignee ${assigneeEmail} is not a member of the organization`);
      }

      let dueDate: Date | null = null;
      if (record.due_date) {
        const parsedDate = new Date(record.due_date);
        if (Number.isNaN(parsedDate.getTime())) rowErrors.push(`invalid due_date "${record.due_date}"`);
        else dueDate = parsedDate;
      }

      let estimate: number | null = null;
      if (record.estimate) {
        const parsedEstimate = Number(record.estimate);
        if (!Number.isInteger(parsedEstimate) || parsedEstimate < 0 || parsedEstimate > 1000) {
          rowErrors.push(`invalid estimate "${record.estimate}"`);
        } else estimate = parsedEstimate;
      }

      const labelIds: string[] = [];
      if (record.labels) {
        for (const name of record.labels.split(/[;,]/).map((v) => v.trim()).filter(Boolean)) {
          const id = labelByName.get(name.toLowerCase());
          if (!id) rowErrors.push(`unknown label "${name}"`);
          else labelIds.push(id);
        }
      }

      if (rowErrors.length) {
        errors.push({ row: rowNumber, key: record.key, errors: rowErrors });
        return;
      }

      valid.push({
        row: rowNumber,
        key: record.key?.trim() || undefined,
        title,
        description: record.description?.trim() || null,
        statusId: statusId as string,
        priority: priorityRaw as TaskPriority,
        assigneeId,
        dueDate,
        estimate,
        labelIds,
        parentKey: record.parent_key?.trim() || null,
      });
    });

    if (dryRun) {
      return {
        dryRun: true,
        totalRows: records.length,
        valid: valid.length,
        invalid: errors.length,
        errors,
        preview: valid.slice(0, 10).map((row) => ({ row: row.row, title: row.title })),
      };
    }

    const createdKeys = new Map<string, string>(); // "KEY-N" или порядковый → taskId
    const created: Array<{ taskId: string; parentKey: string | null; row: number }> = [];

    await this.prisma.$transaction(async (tx) => {
      for (const row of valid) {
        const [{ lastNumber }] = await tx.$queryRaw<Array<{ lastNumber: number }>>`
          INSERT INTO project_counters ("projectId", "lastNumber")
          VALUES (${projectId}::uuid, 1)
          ON CONFLICT ("projectId") DO UPDATE
            SET "lastNumber" = project_counters."lastNumber" + 1
          RETURNING "lastNumber"
        `;
        const task = await tx.task.create({
          data: {
            projectId,
            number: lastNumber,
            title: row.title,
            description: row.description,
            statusId: row.statusId,
            priority: row.priority,
            assigneeId: row.assigneeId,
            authorId: actorId,
            dueDate: row.dueDate,
            estimate: row.estimate,
            rank: `a${String(lastNumber).padStart(8, '0')}`,
            completedAt: null,
            labels: row.labelIds.length
              ? { createMany: { data: row.labelIds.map((labelId) => ({ labelId })) } }
              : undefined,
          },
          select: { id: true, number: true },
        });
        const generatedKey = `${project.key}-${task.number}`;
        createdKeys.set(generatedKey, task.id);
        if (row.key) createdKeys.set(row.key, task.id);
        created.push({ taskId: task.id, parentKey: row.parentKey, row: row.row });
      }
    }, { timeout: 120_000 });

    // Второй проход: parent_key (в т.ч. ссылки на задачи, созданные ниже в файле)
    const existingTasks = await this.prisma.task.findMany({
      where: { projectId },
      select: { id: true, number: true },
    });
    const keyToId = new Map<string, string>();
    for (const task of existingTasks) keyToId.set(`${project.key}-${task.number}`, task.id);
    for (const [key, id] of createdKeys) keyToId.set(key, id);

    for (const item of created) {
      if (!item.parentKey) continue;
      const parentId = keyToId.get(item.parentKey.toUpperCase()) ?? keyToId.get(item.parentKey);
      if (!parentId) {
        errors.push({ row: item.row, errors: [`parent ${item.parentKey} not found`] });
        continue;
      }
      if (parentId === item.taskId) {
        errors.push({ row: item.row, errors: ['task cannot be its own parent'] });
        continue;
      }
      await this.prisma.task.update({ where: { id: item.taskId }, data: { parentId } });
    }

    await this.prisma.orgAuditLog.create({
      data: {
        orgId,
        actorId,
        action: 'tasks.imported',
        target: projectId,
        meta: { imported: created.length, invalid: errors.length },
      },
    });
    this.logger.log(`Imported ${created.length} tasks into ${project.key} (${errors.length} row errors)`, 'Csv');

    return {
      dryRun: false,
      totalRows: records.length,
      imported: created.length,
      invalid: errors.length,
      errors,
    };
  }

  private async searchIds(orgId: string, query: string): Promise<string[]> {
    const parsed = parseQuery(query);
    if (!parsed.text) return [];
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT t.id FROM tasks t
      JOIN projects p ON p.id = t."projectId"
      WHERE p."orgId" = ${orgId}::uuid
        AND t."searchVector" @@ websearch_to_tsquery('english', ${parsed.text})
      LIMIT 5000
    `);
    return rows.map((row) => row.id);
  }
}

function toTaskQuery(raw: Record<string, unknown>): TaskListQuery {
  const query = new TaskListQuery();
  query.page = 1;
  query.pageSize = 100;
  for (const key of ['statusId', 'assigneeId', 'priority', 'labelId', 'sprintId', 'q', 'sort', 'groupBy', 'due'] as const) {
    const value = raw[key];
    if (typeof value === 'string' && value) (query as unknown as Record<string, unknown>)[key] = value;
  }
  return query;
}
