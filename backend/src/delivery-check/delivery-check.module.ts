import { BadRequestException, Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { OperatorGuard } from '../ops/operator.guard';
import { z } from 'zod';
import { Module } from '@nestjs/common';
import { DeliveryCheckService } from './delivery-check.service';

@Controller('webhooks/tms')
@UseGuards(OperatorGuard)
class CourierStatusController {
  constructor(private readonly delivery: DeliveryCheckService) {}

  @Post('status')
  @HttpCode(200)
  async refresh(@Body() body: unknown) {
    const parsed = z.object({ data: z.object({ awb: z.string().trim().min(3).max(64) }) }).safeParse(body);
    if (!parsed.success) throw new BadRequestException('Expected data.awb');
    // Notifications can arrive out of order. Only trust a fresh courier read.
    return this.delivery.refresh(parsed.data.data.awb, 'courier-webhook');
  }
}

@Module({
  controllers: [CourierStatusController],
  providers: [DeliveryCheckService],
  exports: [DeliveryCheckService],
})
export class DeliveryCheckModule {}
