import { Module } from '@nestjs/common';
import { NdrService } from './ndr.service';
import { NdrWebhookController, SyncController } from './ndr.controller';

@Module({
  providers: [NdrService],
  controllers: [NdrWebhookController, SyncController],
  exports: [NdrService],
})
export class NdrModule {}
