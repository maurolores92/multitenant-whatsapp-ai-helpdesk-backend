import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PERMISSIONS } from '../auth/constants/permissions.constant';

/** SUPER_ADMIN, ADMIN o usuarios con el permiso explícito pueden administrar usuarios. */
export const canManageUsers = (currentUser: any): boolean =>
  currentUser.role === Role.SUPER_ADMIN ||
  currentUser.role === Role.ADMIN ||
  Boolean(currentUser.permissions?.includes(PERMISSIONS.MANAGE_USERS_ROLES));

export const assertCanManageUsers = (
  currentUser: any,
  message: string,
): void => {
  if (!canManageUsers(currentUser)) {
    throw new ForbiddenException(message);
  }
};
