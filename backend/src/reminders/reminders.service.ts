import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AgentOrchestrator } from '../agent/agent.orchestrator';

/**
 * Reminder + handoff scheduler (M3): exactly one reminder per conversation,
 * then hand over to the ops desk if the customer stays silent.
 * Runs every 20 seconds; all state is persisted (no in-memory timers that
 * die with the process).
 */
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RemindersService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly agent: AgentOrchestrator) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      this.tick().catch((e) => this.logger.error(`Reminder tick failed: ${String(e).slice(0, 200)}`));
    }, 20_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(simulation?: { id: string; now: Date }): Promise<{ remindersSent: number; handoffs: number }> {
    if (this.running) return { remindersSent: 0, handoffs: 0 };
    this.running = true;
    let remindersSent = 0;
    let handoffs = 0;
    try {
      // 1) Due reminders
      const due = await this.prisma.conversation.findMany({
        where: {
          status: { in: ['AWAITING_CUSTOMER', 'COLLECTING_INFORMATION', 'AWAITING_CONFIRMATION'] },
          reminderSentAt: null,
          reminderQueuedAt: { lte: simulation?.now ?? new Date() },
          shipment: { optedOut: false },
          takenOverBy: null,
          ...(simulation ? { id: simulation.id, source: 'EVAL_SIM' } : { source: { not: 'EVAL_SIM' } }),
        },
        include: { shipment: true },
        take: 50,
      });
      for (const conv of due) {
        if (await this.agent.sendReminder(conv)) remindersSent++;
      }

      // 2) Reminder sent, grace expired, still silent -> hand to ops
      const handoffDue = await this.prisma.conversation.findMany({
        where: {
          status: { in: ['AWAITING_CUSTOMER', 'COLLECTING_INFORMATION', 'AWAITING_CONFIRMATION'] },
          reminderSentAt: { not: null },
          handoffAt: { lte: simulation?.now ?? new Date() },
          takenOverBy: null,
          shipment: { optedOut: false },
          ...(simulation ? { id: simulation.id, source: 'EVAL_SIM' } : { source: { not: 'EVAL_SIM' } }),
        },
        include: { shipment: true },
        take: 50,
      });
      for (const conv of handoffDue) {
        if (await this.agent.handoffToOps(conv)) handoffs++;
      }
      if (remindersSent || handoffs) {
        this.logger.log(`Reminder pass: ${remindersSent} sent, ${handoffs} handoffs`);
      }
      return { remindersSent, handoffs };
    } finally {
      this.running = false;
    }
  }
}
