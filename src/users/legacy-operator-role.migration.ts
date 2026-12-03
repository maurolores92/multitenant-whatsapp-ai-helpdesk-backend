import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  LEGACY_OPERATOR_ROLES,
  LEGACY_RECORD_AREA,
} from '../auth/area-access.helper';

/**
 * Migración idempotente ejecutada en el arranque:
 * los usuarios con roles anteriores (TECHNICIAN / AGENT) pasan a OPERATOR
 * con el módulo de Soporte Técnico, que era el único existente.
 *
 * Los permisos personalizados (useCustomPermissions) se conservan sin cambios.
 * Devuelve la cantidad de usuarios migrados.
 */
export const migrateLegacyOperatorRoles = async (
  prisma: PrismaService,
): Promise<number> => {
  const result = await prisma.user.updateMany({
    where: { role: { in: LEGACY_OPERATOR_ROLES } },
    data: {
      role: Role.OPERATOR,
      areas: { set: [LEGACY_RECORD_AREA] },
    },
  });

  return result.count;
};
