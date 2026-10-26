import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import * as FileType from 'file-type';
import { Response } from 'express';
import { OrgRole, ALLOWED_UPLOAD_MIME } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { EventsService } from '../common/events/events.service';
import { JsonLogger } from '../common/logging/json-logger';

const OFFICE_BY_EXT: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
};

const TEXT_EXTS = new Set(['.md', '.txt']);

@Injectable()
export class AttachmentsService {
  private readonly logger = new JsonLogger();
  private readonly root = resolve(process.env.UPLOAD_DIR ?? './uploads');

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async upload(
    taskId: string,
    orgId: string,
    file: Express.Multer.File,
    uploaderId: string,
    commentId?: string,
  ) {
    const tmpPath = file.path;
    try {
      const ext = extname(file.originalname).toLowerCase();
      const detected = await FileType.fromFile(tmpPath).catch(() => undefined);

      let mimeType: string | undefined = detected?.mime;
      if (!mimeType && TEXT_EXTS.has(ext)) mimeType = OFFICE_BY_EXT[ext];
      if (mimeType === 'application/zip' && OFFICE_BY_EXT[ext]) mimeType = OFFICE_BY_EXT[ext];
      if (detected && detected.mime === 'application/x-cfb' && OFFICE_BY_EXT[ext]) mimeType = OFFICE_BY_EXT[ext];

      if (!mimeType || !(ALLOWED_UPLOAD_MIME as readonly string[]).includes(mimeType)) {
        throw new AppException(
          'UNSUPPORTED_MEDIA_TYPE',
          `File type ${mimeType ?? ext ?? 'unknown'} is not allowed`,
          { allowed: ALLOWED_UPLOAD_MIME },
        );
      }

      const checksum = await hashFile(tmpPath);
      const storageKey = `${orgId}/${randomUUID()}`;
      const targetDir = join(this.root, orgId);
      await fs.mkdir(targetDir, { recursive: true });
      const targetPath = join(this.root, storageKey);
      await fs.rename(tmpPath, targetPath);

      const attachment = await this.prisma.attachment.create({
        data: {
          taskId,
          commentId: commentId ?? null,
          uploaderId,
          filename: sanitizeFilename(file.originalname),
          mimeType,
          size: file.size,
          storageKey,
          checksum,
        },
      });

      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: { number: true, projectId: true, project: { select: { key: true, orgId: true } } },
      });
      await this.prisma.taskActivity.create({
        data: { taskId, actorId: uploaderId, type: 'ATTACHMENT_ADDED', meta: { attachmentId: attachment.id, filename: attachment.filename } },
      });
      if (task) {
        await this.events.emit({
          type: 'attachment.created',
          orgId: task.project.orgId,
          projectId: task.projectId,
          taskId,
          actorId: uploaderId,
          payload: { attachment: { id: attachment.id, filename: attachment.filename, size: attachment.size } },
        });
      }

      return {
        id: attachment.id,
        taskId,
        commentId: attachment.commentId,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size: attachment.size,
        checksum: attachment.checksum,
        createdAt: attachment.createdAt.toISOString(),
        url: `/api/v1/tasks/${taskId}/attachments/${attachment.id}`,
      };
    } finally {
      await fs.unlink(tmpPath).catch(() => undefined);
    }
  }

  async download(taskId: string, attachmentId: string, res: Response): Promise<void> {
    const attachment = await this.prisma.attachment.findFirst({
      where: { id: attachmentId, taskId },
    });
    if (!attachment) throw AppException.notFound('Attachment');

    const path = join(this.root, attachment.storageKey);
    try {
      await fs.access(path);
    } catch {
      this.logger.error(`Attachment file missing on disk: ${attachment.storageKey}`, undefined, 'Attachments');
      throw AppException.notFound('Attachment file');
    }

    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Length', attachment.size);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(attachment.filename)}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    await new Promise<void>((resolveStream, reject) => {
      const stream = createReadStream(path);
      stream.on('error', reject);
      stream.on('end', () => resolveStream());
      stream.pipe(res);
    });
  }

  async remove(taskId: string, attachmentId: string, actor: { id: string; role: OrgRole }): Promise<void> {
    const attachment = await this.prisma.attachment.findFirst({ where: { id: attachmentId, taskId } });
    if (!attachment) throw AppException.notFound('Attachment');
    const isModerator = actor.role === 'OWNER' || actor.role === 'ADMIN';
    if (attachment.uploaderId !== actor.id && !isModerator) {
      throw AppException.forbidden('You can only delete files you uploaded');
    }

    await this.prisma.$transaction([
      this.prisma.attachment.delete({ where: { id: attachmentId } }),
      this.prisma.taskActivity.create({
        data: { taskId, actorId: actor.id, type: 'ATTACHMENT_REMOVED', meta: { filename: attachment.filename } },
      }),
    ]);
    await fs.unlink(join(this.root, attachment.storageKey)).catch(() => undefined);
  }
}

function sanitizeFilename(name: string): string {
  // Управляющие символы в имени файла опасны для заголовков и ФС — вырезаем осознанно
  // eslint-disable-next-line no-control-regex
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return (base || 'file').slice(0, 200);
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolveHash(hash.digest('hex')));
    stream.on('error', reject);
  });
}
