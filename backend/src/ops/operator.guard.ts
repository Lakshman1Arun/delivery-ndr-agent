import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

type Permission = 'read' | 'exercise' | 'conversation' | 'shipment';
const permission = Symbol('reviewer');
// All guarded handlers are operator-only unless explicitly opted in.
export const Reviewer = (scope: Permission) => SetMetadata(permission, scope);
export type OpsRequest = { reviewer: boolean };

function matches(header: string, key?: string) {
  if (!key || key.length < 32) return false;
  const supplied = Buffer.from(header);
  const credential = Buffer.from('Bearer ' + key);
  return supplied.length === credential.length && timingSafeEqual(supplied, credential);
}

@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req.headers.authorization;
    const admin = process.env.OPS_API_KEY;
    const review = process.env.REVIEWER_API_KEY;
    if (!admin || admin.length < 32 || typeof header !== 'string' || admin === review) {
      throw new UnauthorizedException();
    }
    req.reviewer = false;
    if (matches(header, admin)) return true;
    if (!matches(header, review)) throw new UnauthorizedException();
    req.reviewer = true;
    const scope: Permission | undefined = Reflect.getMetadata(permission, context.getHandler());
    if (scope === 'read' || scope === 'exercise') return true;
    if (scope === 'conversation' || scope === 'shipment') {
      const target = scope === 'conversation' ? req.params.id : req.params.awb;
      if (!target || typeof target !== 'string') throw new ForbiddenException();
      const allowed = await this.prisma.conversation.findFirst({
        where: {
          source: 'REVIEW', tmsApiKey: null,
          ...(scope === 'conversation' ? { id: req.params.id } : {}),
          shipment: {
            ...(scope === 'shipment' ? { awb: req.params.awb } : {}),
            conversations: { every: { source: 'REVIEW', tmsApiKey: null } },
          },
        },
        select: { id: true },
      });
      if (allowed) {
        if (req.body && typeof req.body === 'object') req.body.operator = 'Reviewer';
        return true;
      }
    }
    throw new ForbiddenException('Use a reviewer test shipment for this action.');
  }
}
