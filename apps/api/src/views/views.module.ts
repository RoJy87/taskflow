import { Module } from '@nestjs/common';
import { BoardController, SavedFiltersController } from './views.controller';
import { ViewsService } from './views.service';

@Module({
  controllers: [BoardController, SavedFiltersController],
  providers: [ViewsService],
})
export class ViewsModule {}
