import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from '../tms/tms-client.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { TimelineService, TimelineTypes } from '../timeline/timeline.service';
import { AgentOrchestrator } from '../agent/agent.orchestrator';
import { TmsNdrEvent } from '../tms/tms.types';
import { getAppConfig } from '../config/configuration';

/**
 * NDR ingestion (M2): polls the TMS NDR feed (webhook events are unreliable
 * per the kickoff call - "it drops events sometimes, so poll anyway").
 *
 * Scan the complete open feed. A known page can hide gaps after a partial run.
 */
@Injectable()
export class NdrService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NdrService.name);
  private timer: NodeJS.Timeout | null = null;
  private activePoll?: Promise<number>;
  private scanned = 0;

  get scannedEvents() { return this.scanned; }

  constructor(
    private readonly prisma: PrismaService,
    private readonly tms: TmsClientService,
    private readonly shipments: ShipmentsService,
    private readonly timeline: TimelineService,
    private readonly agent: AgentOrchestrator,
  ) {}

  onModuleInit() {
    const cfg = getAppConfig();
    if (!cfg.NDR_POLL_ENABLED) {
      this.logger.log('NDR polling disabled (NDR_POLL_ENABLED=false)');
      return;
    }
    const intervalMs = Math.max(cfg.NDR_POLL_INTERVAL_MINUTES, 1) * 60000;
    this.timer = setInterval(() => {
      this.pollOnce().catch((e) => this.logger.error(`Poll failed: ${String(e).slice(0, 200)}`));
    }, intervalMs);
    this.logger.log(`NDR poller scheduled every ${cfg.NDR_POLL_INTERVAL_MINUTES} min`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** One polling pass. Returns how many NEW events were processed. */
  pollOnce(): Promise<number> {
    // Join the timer's scan if an operator requests a sync while it is running.
    return this.activePoll ??= this.scanFeed().finally(() => { this.activePoll = undefined; });
  }

  private async scanFeed(): Promise<number> {
    this.scanned = 0;
    let processed = 0;
    for await (const res of this.tms.ndrPages({ status: 'open', perPage: 50 })) {
      const events = res.data;
      this.scanned += events.length;
      const knownIds = new Set(
        (
          await this.prisma.ndrEvent.findMany({
            where: { processedAt: { not: null }, id: { in: events.map((e) => e.ndr_id) } },
            select: { id: true },
          })
        ).map((r) => r.id),
      );
      for (const ev of events) {
        if (knownIds.has(ev.ndr_id)) continue;
        processed += await this.processEvent(ev);
      }
    }
    if (processed > 0) this.logger.log(`NDR poll processed ${processed} new events`);
    return processed;
  }

  /** Ingest one event, start its conversation (once per shipment). */
  async processEvent(ev: TmsNdrEvent): Promise<number> {
    const { shipmentId, isNewEvent } = await this.shipments.ingestNdrEvent(ev);
    if (!isNewEvent) {
      const saved = await this.prisma.ndrEvent.findUniqueOrThrow({ where: { id: ev.ndr_id } });
      if (saved.processedAt) return 0;
      // Older installations, chat and eval may already have handled this
      // event without setting processedAt. Never reopen those closed chats.
      const handled = await this.prisma.conversation.findFirst({
        where: { shipmentId, source: { notIn: ['EVAL', 'EVAL_SIM'] }, createdAt: { gte: saved.ingestedAt } },
        select: { id: true },
      });
      if (handled) {
        await this.prisma.ndrEvent.update({ where: { id: ev.ndr_id }, data: { processedAt: new Date() } });
        return 0;
      }
    }
    await this.ensureConversation(ev, shipmentId);
    await this.prisma.ndrEvent.update({ where: { id: ev.ndr_id }, data: { processedAt: new Date() } });
    return 1;
  }

  private async ensureConversation(ev: TmsNdrEvent, shipmentId: string) {
    await this.timeline.record(shipmentId, {
      type: TimelineTypes.NDR_RECEIVED,
      description: `NDR ${ev.ndr_id} received (${ev.reason_code}, attempt ${ev.attempt_no})`,
      actor: 'SYSTEM',
      source: 'tms-poller',
      metadata: { ndrId: ev.ndr_id, reason: ev.reason_code },
    });

    // One active conversation per shipment.
    const existing = await this.prisma.conversation.findFirst({
      where: { shipmentId, source: { notIn: ['EVAL', 'EVAL_SIM'] }, status: { notIn: ['CLOSED', 'RESOLVED', 'RTO_CONFIRMED', 'ABUSIVE', 'OPTED_OUT'] } },
    });
    if (existing) return;

    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new Error('Missing shipment for NDR');
    if (shipment.optedOut) return; // legal: never re-contact

    await this.agent.startConversation(shipment, {
      source: 'NDR_POLL',
      ndrId: ev.ndr_id,
      reasonCode: ev.reason_code,
    });
  }
}
