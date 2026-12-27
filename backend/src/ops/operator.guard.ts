import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

@Injectable()
export class OperatorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.OPS_API_KEY;
    const header = context.switchToHttp().getRequest().headers.authorization;
    if (!expected || expected.length < 32 || typeof header !== 'string') {
      throw new UnauthorizedException();
    }
    const supplied = Buffer.from(header);
    const credential = Buffer.from(`Bearer ${expected}`);
    if (supplied.length !== credential.length || !timingSafeEqual(supplied, credential)) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
