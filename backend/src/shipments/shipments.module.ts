import { Global, Module } from '@nestjs/common';
import { ShipmentsService } from './shipments.service';

@Global()
@Module({
  providers: [ShipmentsService],
  exports: [ShipmentsService],
})
export class ShipmentsModule {}
