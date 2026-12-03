import { Prisma } from '@prisma/client';

/** Campos públicos de un usuario (nunca incluye la contraseña). */
export const USER_PUBLIC_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  areas: true,
  isActive: true,
  useCustomPermissions: true,
  createdAt: true,
  updatedAt: true,
  tenantId: true,
} satisfies Prisma.UserSelect;
