import type { NextFunction, Request, Response } from 'express';
import { extractClientIp } from './helpers/client-ip.helper';
import { hasValidMonitorKey } from './guards/monitor-bridge.guard';
import { SecurityAccessLogService } from './services/security-access-log.service';
import { SecurityIpBlockService } from './services/security-ip-block.service';

const LOGIN_PATH = '/api/auth/login';

export function classifyHttpEvent(statusCode: number): string {
  if (statusCode === 401 || statusCode === 403) return 'API_REJECTED';
  if (statusCode >= 500) return 'HTTP_5XX';
  return 'HTTP_4XX';
}

/**
 * Middleware global de seguridad:
 *  1. Corta con 403 las IPs bloqueadas desde el monitor (nunca al propio monitor).
 *  2. Registra las respuestas 4xx/5xx en `security_access_logs` al terminar.
 * Ninguna falla de registro afecta la respuesta.
 */
export function createSecurityHttpMiddleware(
  ipBlocks: SecurityIpBlockService,
  accessLog: SecurityAccessLogService,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const fromMonitor = hasValidMonitorKey(req);

    if (!fromMonitor && ipBlocks.isBlocked(extractClientIp(req))) {
      res.status(403).json({
        statusCode: 403,
        message:
          'Acceso denegado: tu dirección IP fue bloqueada por seguridad.',
      });
      return;
    }

    if (fromMonitor || req.method === 'OPTIONS') {
      next();
      return;
    }

    res.on('finish', () => {
      const statusCode = res.statusCode;
      if (statusCode < 400) return;
      const path = String(req.originalUrl || req.url || '').split('?')[0];
      // Los 401 del login ya se registran como LOGIN_FAILED con más detalle.
      if (path === LOGIN_PATH && statusCode === 401) return;
      const user = (req as any).user;
      accessLog.record({
        request: req,
        source: 'BACKEND',
        eventType: classifyHttpEvent(statusCode),
        method: req.method,
        path,
        statusCode,
        usernameAttempted: user?.email || null,
        message: `HTTP ${statusCode}`,
      });
    });

    next();
  };
}
