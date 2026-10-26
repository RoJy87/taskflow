import { Injectable } from '@nestjs/common';
import { OrgRole } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { EventsService } from '../common/events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { pageArgs, paginated } from '../common/dto/pagination.dto';
import { createMentionResolver } from './mentions.util';

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(taskId: string, page: number, pageSize: number) {
    const { skip, take } = pageArgs(page, pageSize);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.comment.findMany({
        where: { taskId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        skip,
        take,
        include: {
          author: { select: { id: true, name: true, email: true, avatarUrl: true } },
          attachments: {
            select: { id: true, filename: true, mimeType: true, size: true, createdAt: true },
          },
        },
      }),
      this.prisma.comment.count({ where: { taskId, deletedAt: null } }),
    ]);
    return paginated(
      rows.map((c) => ({
        id: c.id,
        taskId: c.taskId,
        authorId: c.authorId,
        author: c.author,
        body: c.body,
        version: c.version,
        editedAt: c.editedAt?.toISOString() ?? null,
        deletedAt: null,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        attachments: c.attachments.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString(),
          url: `/api/v1/tasks/${taskId}/attachments/${a.id}`,
        })),
      })),
      total,
      page,
      pageSize,
    );
  }

  async create(taskId: string, body: string, actor: { id: string; role: OrgRole }, orgId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, number: true, projectId: true, project: { select: { key: true } } },
    });
    if (!task) throw AppException.notFound('Task');

    const comment = await this.prisma.comment.create({
      data: { taskId, authorId: actor.id, body },
      include: { author: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    });

    await this.prisma.$transaction([
      this.prisma.taskWatcher.upsert({
        where: { taskId_userId: { taskId, userId: actor.id } },
        create: { taskId, userId: actor.id },
        update: {},
      }),
      this.prisma.taskActivity.create({
        data: { taskId, actorId: actor.id, type: 'COMMENT_ADDED', meta: { commentId: comment.id } },
      }),
    ]);

    const mentioned = await this.notifyMentions(task, body, actor.id, orgId);

    await this.events.emit({
      type: 'comment.created',
      orgId,
      projectId: task.projectId,
      taskId,
      actorId: actor.id,
      payload: {
        comment: {
          id: comment.id,
          taskId,
          authorId: comment.authorId,
          author: comment.author,
          body: comment.body,
          version: comment.version,
          createdAt: comment.createdAt.toISOString(),
          updatedAt: comment.updatedAt.toISOString(),
          mentions: mentioned,
        },
      },
    });

    return {
      id: comment.id,
      taskId,
      authorId: comment.authorId,
      author: comment.author,
      body: comment.body,
      version: comment.version,
      editedAt: null,
      deletedAt: null,
      createdAt: comment.createdAt.toISOString(),
      updatedAt: comment.updatedAt.toISOString(),
      mentions: mentioned,
    };
  }

  async update(taskId: string, commentId: string, body: string, version: number, actor: { id: string; role: OrgRole }, orgId: string) {
    const comment = await this.prisma.comment.findFirst({ where: { id: commentId, taskId } });
    if (!comment) throw AppException.notFound('Comment');
    if (comment.deletedAt) throw AppException.badRequest('Comment is deleted');
    assertCanModify(comment.authorId, actor, 'edit');

    const updatedCount = await this.prisma.comment.updateMany({
      where: { id: commentId, version },
      data: { body, version: { increment: 1 }, editedAt: new Date() },
    });
    if (updatedCount.count === 0) {
      const actual = await this.prisma.comment.findUnique({ where: { id: commentId }, select: { version: true } });
      throw new AppException('VERSION_CONFLICT', 'Comment was changed by someone else', {
        currentVersion: actual?.version ?? null,
      });
    }

    const updated = await this.prisma.comment.findUniqueOrThrow({
      where: { id: commentId },
      include: { author: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    });
    await this.prisma.taskActivity.create({
      data: { taskId, actorId: actor.id, type: 'COMMENT_EDITED', meta: { commentId } },
    });
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, number: true, projectId: true, project: { select: { key: true } } },
    });
    if (task) await this.notifyMentions(task, body, actor.id, orgId);

    await this.events.emit({
      type: 'comment.updated',
      orgId,
      projectId: task?.projectId ?? null,
      taskId,
      actorId: actor.id,
      payload: {
        comment: {
          id: updated.id,
          taskId,
          authorId: updated.authorId,
          author: updated.author,
          body: updated.body,
          version: updated.version,
          editedAt: updated.editedAt?.toISOString() ?? null,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      },
    });

    return {
      id: updated.id,
      taskId,
      authorId: updated.authorId,
      author: updated.author,
      body: updated.body,
      version: updated.version,
      editedAt: updated.editedAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async remove(taskId: string, commentId: string, actor: { id: string; role: OrgRole }, orgId: string): Promise<void> {
    const comment = await this.prisma.comment.findFirst({ where: { id: commentId, taskId } });
    if (!comment) throw AppException.notFound('Comment');
    assertCanModify(comment.authorId, actor, 'delete');
    if (comment.deletedAt) return;

    await this.prisma.$transaction([
      this.prisma.comment.update({
        where: { id: commentId },
        data: { deletedAt: new Date(), body: '' },
      }),
      this.prisma.taskActivity.create({
        data: { taskId, actorId: actor.id, type: 'COMMENT_DELETED', meta: { commentId } },
      }),
    ]);

    await this.events.emit({
      type: 'comment.deleted',
      orgId,
      projectId: null,
      taskId,
      actorId: actor.id,
      payload: { commentId, taskId },
    });
  }

  /** Упоминания: @localpart или @email, только участники организации. Не чаще 1 уведомления на человека. */
  private async notifyMentions(
    task: { id: string; number: number; projectId: string; project: { key: string } },
    body: string,
    actorId: string,
    orgId: string,
  ): Promise<string[]> {
    const resolve = createMentionResolver(body);
    const tokens = resolve();
    if (!tokens.length) return [];

    const members = await this.prisma.orgMember.findMany({
      where: { orgId },
      select: { userId: true, user: { select: { email: true, name: true } } },
    });
    const lookup = new Map<string, string>();
    for (const member of members) {
      lookup.set(member.user.email.toLowerCase(), member.userId);
      lookup.set(member.user.email.split('@')[0].toLowerCase(), member.userId);
      lookup.set(member.user.name.toLowerCase().replace(/\s+/g, '.'), member.userId);
    }

    const mentioned = new Set<string>();
    for (const token of tokens) {
      const userId = lookup.get(token.toLowerCase());
      if (userId) mentioned.add(userId);
    }

    for (const userId of mentioned) {
      await this.notifications.notify({
        userId,
        actorId,
        type: 'COMMENT_MENTION',
        title: `You were mentioned in ${task.project.key}-${task.number}`,
        body: body.slice(0, 300),
        orgId,
        projectId: task.projectId,
        taskId: task.id,
        linkPath: `/projects/${task.projectId}/tasks/${task.id}`,
        meta: { commentExcerpt: body.slice(0, 200) },
      });
      await this.prisma.taskWatcher.upsert({
        where: { taskId_userId: { taskId: task.id, userId } },
        create: { taskId: task.id, userId },
        update: {},
      });
    }
    return [...mentioned];
  }
}

function assertCanModify(authorId: string, actor: { id: string; role: OrgRole }, action: 'edit' | 'delete'): void {
  const isAuthor = authorId === actor.id;
  const isModerator = actor.role === 'OWNER' || actor.role === 'ADMIN';
  if (isAuthor) {
    if (action === 'edit') return;
    return;
  }
  if (isModerator) return;
  throw AppException.forbidden('You can only modify your own comments');
}
