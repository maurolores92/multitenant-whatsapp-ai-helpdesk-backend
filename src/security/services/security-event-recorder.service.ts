import {
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  PermissionDenial,
  PermissionsGuard,
} from '../../auth/guards/permissions.guard';
import { SecurityAccessLogService } from './security-access-log.service';

export const PERMISSION_DENIED_EVENT = 'PERMISSION_DENIED';
const LOGIN_PATH = '/api/auth/login';

/**
 * Eventos de autenticación y permisos que alimentan los detectores del monitor
 * (fuerza bruta, admin desde IP nueva, ráfagas de accesos sin permiso).
 */
@Injectable()
export class SecurityEventRecorder implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly accessLog: SecurityAccessLogService) {}

  onModuleInit(): void {
    PermissionsGuard.setDenialRecorder((denial) =>
      this.recordPermissionDenied(denial),
    );
  }

  onModuleDestroy(): void {
    PermissionsGuard.setDenialRecorder(null);
  }

  recordLoginSuccess(request: any, email: string, role?: string | null): void {
    this.accessLog.record({
      request,
      source: 'AUTH',
      eventType: 'LOGIN_SUCCESS',
      method: 'POST',
      path: LOGIN_PATH,
      statusCode: 200,
      usernameAttempted: email,
      message: 'LOGIN_SUCCESS',
      role: role ?? null,
    });
  }

  recordLoginFailure(request: any, email: string, error: unknown): void {
    const statusCode = error instanceof HttpException ? error.getStatus() : 500;
    // Solo credenciales/cuenta: un 500 ya lo registra el middleware HTTP.
    if (statusCode !== 401) return;
    this.accessLog.record({
      request,
      source: 'AUTH',
      eventType: 'LOGIN_FAILED',
      method: 'POST',
      path: LOGIN_PATH,
      statusCode,
      usernameAttempted: email,
      message: error instanceof Error ? error.message : 'Login fallido',
    });
  }

  /** `statusCode` en null: el 403 ya queda como API_REJECTED y no se duplica en los 4xx. */
  recordPermissionDenied({
    request,
    user,
    requiredPermissions,
  }: PermissionDenial): void {
    this.accessLog.record({
      request,
      source: 'BACKEND',
      eventType: PERMISSION_DENIED_EVENT,
      method: request?.method || null,
      path: String(request?.originalUrl || request?.url || ''),
      statusCode: null,
      usernameAttempted: user?.email || null,
      message: `Permiso requerido: ${requiredPermissions.join(' | ')}`,
      role: user?.role ? String(user.role) : null,
    });
  }
}
