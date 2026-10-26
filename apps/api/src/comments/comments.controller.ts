import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@taskflow/shared';
import { TaskGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, OrgCtx, RequirePermission } from '../common/auth/auth.decorators';
import { PaginationQuery } from '../common/dto/pagination.dto';
import { CommentsService } from './comments.service';
import { CreateCommentDto, UpdateCommentDto } from './dto/comment.dto';

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('tasks/:taskId/comments')
@UseGuards(TaskGuard, PermissionsGuard)
export class CommentsController {
  constructor(private readonly comments: CommentsService) {}

  @Get()
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Комментарии задачи' })
  list(@Param('taskId') taskId: string, @Query() query: PaginationQuery) {
    return this.comments.list(taskId, query.page, query.pageSize);
  }

  @Post()
  @RequirePermission('comment:create')
  @ApiOperation({ summary: 'Добавить комментарий (Markdown, @упоминания)' })
  create(
    @Param('taskId') taskId: string,
    @Body() dto: CreateCommentDto,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { orgId: string; role: OrgRole },
  ) {
    return this.comments.create(taskId, dto.body, { id: user.id, role: ctx.role }, ctx.orgId);
  }

  @Patch(':commentId')
  @RequirePermission('comment:update_own')
  @ApiOperation({ summary: 'Редактировать комментарий (автор или админ)' })
  update(
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Body() dto: UpdateCommentDto,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { orgId: string; role: OrgRole },
  ) {
    return this.comments.update(
      taskId,
      commentId,
      dto.body,
      dto.version,
      { id: user.id, role: ctx.role },
      ctx.orgId,
    );
  }

  @Delete(':commentId')
  @RequirePermission('comment:delete_own')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить комментарий (soft delete, автор или админ)' })
  async remove(
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { orgId: string; role: OrgRole },
  ): Promise<void> {
    await this.comments.remove(taskId, commentId, { id: user.id, role: ctx.role }, ctx.orgId);
  }
}
