import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TmsNdrEvent } from '../tms/tms.types';

/** Shipment + NDR persistence with dedup (M2 ingestion path). */
@Injectable()
export class ShipmentsService {
  private readonly logger = new Logger(ShipmentsService.name);

  constructor(private readonly prisma: PrismaService) {}

  slugify(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  }

  /** Upsert a shipment + NDR event from a TMS NDR feed item. Returns {shipment, ndrEvent, isNew}. */
  async ingestNdrEvent(ev: TmsNdrEvent): Promise<{ shipmentId: string; isNewEvent: boolean; isNewShipment: boolean }> {
    return this.prisma.$transaction(async tx => {
      // Serialize concurrent webhook, chat and polling arrivals for this AWB.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ev.awb}))`;
      const existing = await tx.ndrEvent.findUnique({ where: { id: ev.ndr_id } });
      if (existing) return { shipmentId: existing.shipmentId, isNewEvent: false, isNewShipment: false };

      const brandId = this.slugify(ev.brand ?? 'unknown');
      // Ensure brand row exists (defaults for pilots; editable in ops console).
      const brand = await tx.brand.upsert({
        where: { name: ev.brand ?? 'unknown' },
        update: {},
        create: { id: brandId, name: ev.brand ?? 'unknown' },
      });

      const itemSummary = (ev.items ?? [])
        .map((i) => `${i.name} x${i.qty}`)
        .join(', ')
        .slice(0, 120);

      const shipment = await tx.shipment.upsert({
        where: { awb: ev.awb },
        update: {
          tmsStatus: 'NDR',
          itemSummary: itemSummary || undefined,
        },
        create: {
          awb: ev.awb,
          brandId: brand.id,
          brandName: ev.brand,
          customerName: ev.customer?.name ?? null,
          customerPhone: ev.customer?.phone ?? null,
          preferredLanguage: ev.customer?.preferred_language ?? null,
          addressLine1: ev.address?.line1 ?? null,
          addressCity: ev.address?.city ?? null,
          addressPincode: ev.address?.pincode ?? null,
          codAmount: ev.cod_amount ?? null,
          paymentMode: ev.payment_mode ?? 'COD',
          tmsStatus: 'NDR',
          itemSummary,
        },
      });

      await tx.ndrEvent.create({
        data: {
          id: ev.ndr_id,
          awb: ev.awb,
          shipmentId: shipment.id,
          reasonCode: ev.reason_code,
          courierRemark: ev.courier_remark ?? null,
          attemptNo: ev.attempt_no,
          attemptedAt: new Date(ev.attempted_at),
          raw: ev as object,
        },
      });

      this.logger.debug(`Ingested NDR ${ev.ndr_id} for AWB ${ev.awb} (${ev.reason_code})`);
      return { shipmentId: shipment.id, isNewEvent: true, isNewShipment: shipment.createdAt.getTime() === shipment.updatedAt.getTime() };
    });
  }

  async byAwb(awb: string) {
    return this.prisma.shipment.findUnique({ where: { awb }, include: { brand: true } });
  }
}
