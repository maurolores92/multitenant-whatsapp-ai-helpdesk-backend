import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

function readMonitorKey(req: any): string {
  const raw = req?.headers?.['x-monitor-key'];
  return String(Array.isArray(raw) ? raw[0] : raw || '').trim();
}

function timingSafeMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** true si la request trae la `x-monitor-key` correcta (= MONITOR_BRIDGE_KEY). */
export function hasValidMonitorKey(req: any): boolean {
  const expected = String(process.env.MONITOR_BRIDGE_KEY || '').trim();
  const provided = readMonitorKey(req);
  return Boolean(expected && provided && timingSafeMatch(expected, provided));
}

/** Protege los endpoints que consulta HelpCopies Monitor con `x-monitor-key`. */
@Injectable()
export class MonitorBridgeGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const expected = String(process.env.MONITOR_BRIDGE_KEY || '').trim();
    const provided = readMonitorKey(req);

    if (!expected || !provided) {
      throw new UnauthorizedException('Falta la credencial x-monitor-key.');
    }
    if (!timingSafeMatch(expected, provided)) {
      throw new ForbiddenException('Credencial x-monitor-key inválida.');
    }
    return true;
  }
}
