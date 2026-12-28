import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { canManageUsers } from './user-management.policy';

/** Usuario que pide la eliminación (el de la sesión). */
export interface UserDeletionActor {
  id: string;
  role: Role;
  tenantId: string | null;
  permissions?: string[];
}

interface Target {
  id: string;
  role: Role;
  tenantId: string | null;
}

/**
 * Quién puede eliminar a quién:
 * - Hace falta el permiso "Administrar usuarios y permisos" (o ser administrador).
 * - Nadie se elimina a sí mismo, y el superadmin de la plataforma no se elimina desde acá.
 * - Fuera del superadmin, solo usuarios de la propia empresa.
 * - A un administrador solo lo elimina otro administrador, y nunca al último de la empresa.
 */
export const assertCanDeleteUser = (
  actor: UserDeletionActor,
  target: Target,
  activeAdminsInTenant: number,
): void => {
  if (!canManageUsers(actor)) {
    throw new ForbiddenException('No tienes permiso para eliminar usuarios');
  }
  if (actor.id === target.id) {
    throw new BadRequestException('No puedes eliminar tu propia cuenta');
  }
  if (target.role === Role.SUPER_ADMIN) {
    throw new ForbiddenException('El superadministrador no se puede eliminar');
  }
  if (actor.role !== Role.SUPER_ADMIN && actor.tenantId !== target.tenantId) {
    throw new ForbiddenException(
      'No tienes permisos para eliminar este usuario',
    );
  }
  if (target.role === Role.ADMIN) {
    if (actor.role !== Role.SUPER_ADMIN && actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Solo un administrador puede eliminar a otro administrador',
      );
    }
    if (activeAdminsInTenant <= 1) {
      throw new BadRequestException(
        'No se puede eliminar al único administrador de la empresa',
      );
    }
  }
};

/** Email que libera la dirección original para poder volver a usarla en un usuario nuevo. */
export const deletedUserEmail = (userId: string): string =>
  `eliminado-${userId}@usuario-eliminado.invalid`;
