import { Module } from '@nestjs/common';
import {
  LabelsController,
  OrganizationProjectsController,
  ProjectsController,
} from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  controllers: [OrganizationProjectsController, ProjectsController, LabelsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
