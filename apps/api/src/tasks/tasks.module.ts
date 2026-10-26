import { Module } from '@nestjs/common';
import { ProjectTasksController, TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { CommentsController } from '../comments/comments.controller';
import { CommentsService } from '../comments/comments.service';
import { AttachmentsController } from '../attachments/attachments.controller';
import { AttachmentsService } from '../attachments/attachments.service';

@Module({
  controllers: [ProjectTasksController, TasksController, CommentsController, AttachmentsController],
  providers: [TasksService, CommentsService, AttachmentsService],
  exports: [TasksService],
})
export class TasksModule {}
