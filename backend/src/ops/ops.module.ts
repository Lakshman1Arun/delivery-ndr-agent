import { DeliveryCheckModule } from '../delivery-check/delivery-check.module';
import { Module } from '@nestjs/common';
import { OpsController } from './ops.controller';

@Module({
  imports: [DeliveryCheckModule],
  controllers: [OpsController],
})
export class OpsModule {}
