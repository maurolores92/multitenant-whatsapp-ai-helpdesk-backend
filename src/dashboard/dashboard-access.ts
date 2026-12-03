import { Role } from '@prisma/client';
import { hasFullAreaAccess } from '../auth/area-access.helper';
import { PermissionCode } from '../auth/constants/permissions.constant';

export interface DashboardUser {
  role: string;
  permissions?: string[] | null;
}

/** Qué secciones del dashboard puede ver el usuario: cada una exige el permiso de lo que muestra. */
export const resolveDashboardAccess = (user: DashboardUser) => ({
  isAdmin: hasFullAreaAccess(user.role),
  can: (code: PermissionCode) =>
    user.role === Role.SUPER_ADMIN || (user.permissions ?? []).includes(code),
});
