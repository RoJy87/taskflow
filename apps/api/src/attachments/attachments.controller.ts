import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Response } from 'express';
import { MAX_UPLOAD_BYTES } from '@taskflow/shared';
import { TaskGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, OrgCtx, RequirePermission } from '../common/auth/auth.decorators';
import { AttachmentsService } from './attachments.service';

const TMP_DIR = resolve(process.env.UPLOAD_DIR ?? './uploads', 'tmp');
mkdirSync(TMP_DIR, { recursive: true });

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('tasks/:taskId/attachments')
@UseGuards(TaskGuard, PermissionsGuard)
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post()
  @RequirePermission('attachment:upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: TMP_DIR,
        filename: (_req, file, callback) =>
          callback(null, `${randomUUID()}${extname(file.originalname).toLowerCase().slice(0, 10)}`),
      }),
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        commentId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  @ApiOperation({ summary: 'Загрузить вложение к задаче (до 25 МБ, проверка по magic bytes)' })
  upload(
    @Param('taskId') taskId: string,
    @OrgCtx() ctx: { orgId: string },
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
    @Query('commentId') commentId?: string,
  ) {
    if (!file) throw new BadRequestException('file is required');
    return this.attachments.upload(taskId, ctx.orgId, file, user.id, commentId);
  }

  @Get(':attachmentId')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Скачать вложение (только для участников организации)' })
  download(
    @Param('taskId') taskId: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ) {
    return this.attachments.download(taskId, attachmentId, res);
  }

  @Delete(':attachmentId')
  @RequirePermission('attachment:delete')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить вложение' })
  async remove(
    @Param('taskId') taskId: string,
    @Param('attachmentId') attachmentId: string,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' },
  ): Promise<void> {
    await this.attachments.remove(taskId, attachmentId, { id: user.id, role: ctx.role });
  }
}
