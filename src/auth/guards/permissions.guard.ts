import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { PermissionCode } from '../constants/permissions.constant';
import { Role } from '@prisma/client';

/** Datos de un acceso denegado por falta de permisos (telemetría de seguridad). */
export interface PermissionDenial {
  request: any;
  user: any;
  requiredPermissions: string[];
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  private static denialRecorder: ((denial: PermissionDenial) => void) | null =
    null;

  /** Lo registra el módulo de seguridad; sin recorder el guard funciona igual que antes. */
  static setDenialRecorder(
    recorder: ((denial: PermissionDenial) => void) | null,
  ): void {
    PermissionsGuard.denialRecorder = recorder;
  }

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<
      PermissionCode[]
    >(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);

    // Si la ruta no especifica permisos requeridos, se permite el acceso
    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const { user } = request;

    if (!user) {
      throw new ForbiddenException(
        'Usuario no autenticado para verificar permisos',
      );
    }

    // SuperAdmin tiene acceso irrestricto a toda la plataforma
    if (user.role === Role.SUPER_ADMIN) {
      return true;
    }

    const userPermissions: string[] = user.permissions ?? [];

    const hasAllPermissions = requiredPermissions.every((perm) =>
      userPermissions.includes(perm),
    );

    if (!hasAllPermissions) {
      try {
        PermissionsGuard.denialRecorder?.({
          request,
          user,
          requiredPermissions,
        });
      } catch {
        // El registro nunca debe alterar la respuesta del guard.
      }
      throw new ForbiddenException(
        `Permiso denegado. Se requiere: [${requiredPermissions.join(', ')}]`,
      );
    }

    return true;
  }
}
