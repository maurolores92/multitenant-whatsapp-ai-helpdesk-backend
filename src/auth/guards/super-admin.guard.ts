import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Role } from '@prisma/client';

/**
 * Restringe la ruta al superadministrador (pantallas de Configuración > Módulos).
 * Debe ir después de JwtAuthGuard para que exista request.user.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: { role?: Role } }>();
    if (user?.role === Role.SUPER_ADMIN) return true;

    throw new ForbiddenException(
      'Solo quien administra los módulos puede acceder a esta sección',
    );
  }
}
