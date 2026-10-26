import { Module } from '@nestjs/common';
import { ProjectSprintsController, SprintsController } from './sprints.controller';
import { SprintsService } from './sprints.service';

@Module({
  controllers: [ProjectSprintsController, SprintsController],
  providers: [SprintsService],
  exports: [SprintsService],
})
export class SprintsModule {}
