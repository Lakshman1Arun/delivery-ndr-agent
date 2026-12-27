import { UseGuards } from '@nestjs/common';
import { OperatorGuard, Reviewer } from '../ops/operator.guard';
import { BadRequestException, Body, Controller, Get, Param, Put } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { z } from 'zod';

const BrandUpdateSchema = z.object({
  tone: z.enum(['friendly_professional', 'formal', 'concise']).optional(),
  languages: z.array(z.enum(['en', 'hi', 'hinglish', 'ta'])).min(1).max(4).refine(items => new Set(items).size === items.length).optional(),
  allowedActions: z
    .array(z.enum(['RESCHEDULE_DELIVERY', 'UPDATE_ADDRESS', 'SWITCH_TO_PREPAID', 'CONFIRM_RTO']))
    .optional(),
  reminderDelayMinutes: z.number().int().min(0).max(20160).optional(),
  maxReminders: z.number().int().min(0).max(1).optional(),
});

/** Brand configuration API (G2). The agent enforces allowedActions before every write. */
@UseGuards(OperatorGuard)
@Controller('ops/brands')
export class BrandsController {
  constructor(private readonly prisma: PrismaService) {}

  @Reviewer('read')
  @Get()
  async list() {
    return this.prisma.brand.findMany({ orderBy: { name: 'asc' } });
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() body: unknown) {
    const parsed = BrandUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('Invalid brand config: ' + parsed.error.issues.map(i => i.path.join('.')).join(', '));
    }
    return this.prisma.brand.update({ where: { id }, data: parsed.data });
  }
}
