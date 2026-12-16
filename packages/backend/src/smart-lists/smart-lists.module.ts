import { Module } from '@nestjs/common';

import { SyncModule } from '../sync/sync.module';
import { SmartListsController } from './smart-lists.controller';
import { SmartListsService } from './smart-lists.service';

@Module({
  imports: [SyncModule],
  controllers: [SmartListsController],
  providers: [SmartListsService],
  exports: [SmartListsService],
})
export class SmartListsModule {}
