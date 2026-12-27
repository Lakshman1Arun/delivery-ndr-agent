import { UseGuards } from '@nestjs/common';
import { OperatorGuard } from '../ops/operator.guard';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { NdrService } from './ndr.service';
import { TmsNdrEvent } from '../tms/tms.types';

const WebhookSchema = z.object({
  event: z.literal('ndr.created').optional(),
  data: z.object({ ndr_id: z.string().min(1) }).passthrough(),
});

/**
 * TMS webhook receiver. The TMS can push ndr.created events here
 * (registered via POST {TMS}/v1/webhooks {"url"}), but per the kickoff call
 * webhooks drop events - polling stays the primary ingestion path.
 */
@UseGuards(OperatorGuard)
@Controller('webhooks/tms')
export class NdrWebhookController {
  constructor(private readonly ndr: NdrService) {}

  @Post('ndr')
  @HttpCode(202)
  async ndrCreated(@Body() body: unknown) {
    const parsed = WebhookSchema.safeParse(body);
    // Accept both {event, data} and the raw event object.
    const data = parsed.success ? parsed.data.data : body;
    if (!data || typeof data !== 'object' || !(data as TmsNdrEvent).ndr_id) {
      return { accepted: false, reason: 'unrecognised payload' };
    }
    // Fire-and-forget: processing involves conversation creation + TMS reads.
    await this.ndr.processEvent(data as TmsNdrEvent);
    return { accepted: true };
  }
}

@UseGuards(OperatorGuard)
@Controller('ops/sync')
export class SyncController {
  constructor(private readonly ndr: NdrService) {}

  /** Manual "Sync now" from the ops console. */
  @Post()
  @HttpCode(200)
  async sync() {
    const processed = await this.ndr.pollOnce();
    return { processed };
  }
}
