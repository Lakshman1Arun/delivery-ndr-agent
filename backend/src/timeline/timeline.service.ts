import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Per-shipment event timeline (M4). Every state change lands here. */
export interface TimelineEntry {
  type: string;
  description: string;
  actor: 'AI' | 'CUSTOMER' | 'SYSTEM' | 'OPERATOR';
  source?: string;
  conversationId?: string | null;
  operationId?: string | null;
  metadata?: Record<string, unknown>;
}

export const TimelineTypes = {
  NDR_RECEIVED: 'NDR_RECEIVED',
  CONVERSATION_STARTED: 'CONVERSATION_STARTED',
  CUSTOMER_MESSAGE: 'CUSTOMER_MESSAGE',
  INTENT_CLASSIFIED: 'INTENT_CLASSIFIED',
  CONFIRMATION_REQUESTED: 'CONFIRMATION_REQUESTED',
  CUSTOMER_CONFIRMED: 'CUSTOMER_CONFIRMED',
  TMS_OPERATION_STARTED: 'TMS_OPERATION_STARTED',
  TMS_OPERATION_COMPLETED: 'TMS_OPERATION_COMPLETED',
  TMS_OPERATION_RECONCILED: 'TMS_OPERATION_RECONCILED',
  TMS_OPERATION_DEDUPLICATED: 'TMS_OPERATION_DEDUPLICATED',
  TMS_OPERATION_FAILED: 'TMS_OPERATION_FAILED',
  OUTCOME_RECORDED: 'OUTCOME_RECORDED',
  REMINDER_SENT: 'REMINDER_SENT',
  HANDOFF_TO_OPS: 'HANDOFF_TO_OPS',
  OPT_OUT: 'OPT_OUT',
  ABUSE_DETECTED: 'ABUSE_DETECTED',
  TAKEOVER_STARTED: 'TAKEOVER_STARTED',
  TAKEOVER_RELEASED: 'TAKEOVER_RELEASED',
  OPERATOR_MESSAGE: 'OPERATOR_MESSAGE',
  ADDRESS_UPDATED: 'ADDRESS_UPDATED',
  RTO_CONFIRMED: 'RTO_CONFIRMED',
  CONVERSATION_CLOSED: 'CONVERSATION_CLOSED',
} as const;

@Injectable()
export class TimelineService {
  constructor(private readonly prisma: PrismaService) {}

  async record(shipmentId: string, entry: TimelineEntry) {
    return this.prisma.timelineEvent.create({
      data: {
        shipmentId,
        type: entry.type,
        description: entry.description,
        actor: entry.actor,
        source: entry.source ?? 'system',
        conversationId: entry.conversationId ?? null,
        operationId: entry.operationId ?? null,
        metadata: (entry.metadata ?? {}) as object,
      },
    });
  }

  forShipment(shipmentId: string) {
    return this.prisma.timelineEvent.findMany({
      where: { shipmentId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
