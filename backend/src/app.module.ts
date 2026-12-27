import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { TmsModule } from './tms/tms.module';
import { TimelineModule } from './timeline/timeline.module';
import { ShipmentsModule } from './shipments/shipments.module';
import { AgentModule } from './agent/agent.module';
import { ConversationsModule } from './conversations/conversations.module';
import { NdrModule } from './ndr/ndr.module';
import { RemindersModule } from './reminders/reminders.module';
import { DeliveryCheckModule } from './delivery-check/delivery-check.module';
import { BrandsModule } from './brands/brands.module';
import { OpsModule } from './ops/ops.module';
import { EvalModule } from './eval/eval.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    PrismaModule,
    TmsModule, // global: TmsClientService + OperationLedgerService
    TimelineModule, // global
    ShipmentsModule, // global
    AgentModule,
    ConversationsModule,
    NdrModule,
    RemindersModule,
    DeliveryCheckModule,
    BrandsModule,
    OpsModule,
    EvalModule,
    HealthModule,
  ],
})
export class AppModule {}
