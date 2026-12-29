import { BadRequestException } from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';

/**
 * Módulos (áreas) que se pueden asignar a un operador.
 * Cada módulo nuevo del sistema se agrega aquí y en el enum AgentArea.
 */
export const ASSIGNABLE_AREAS: AgentArea[] = [
  AgentArea.TECHNICAL_SERVICE,
  AgentArea.ACCOUNTING,
  AgentArea.COLLECTIONS,
];

/** Roles que se pueden asignar desde la gestión de usuarios. */
export const ASSIGNABLE_ROLES: Role[] = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.OPERATOR,
];

/** Roles anteriores que se migran a OPERATOR con el módulo de Soporte Técnico. */
export const LEGACY_OPERATOR_ROLES: Role[] = [Role.TECHNICIAN, Role.AGENT];

/**
 * Área de los registros históricos sin agente asociado (antes del esquema multi-línea).
 * Todos pertenecían a Soporte Técnico.
 */
export const LEGACY_RECORD_AREA: AgentArea = AgentArea.TECHNICAL_SERVICE;

const FULL_ACCESS_ROLES: Role[] = [Role.SUPER_ADMIN, Role.ADMIN];

export const hasFullAreaAccess = (role: string): boolean =>
  FULL_ACCESS_ROLES.includes(role as Role);

/**
 * Áreas efectivas de un usuario: SUPER_ADMIN y ADMIN ven todas; el operador solo las asignadas.
 */
export const resolveUserAreas = (user: {
  role: string;
  areas?: AgentArea[] | null;
}): AgentArea[] => {
  if (hasFullAreaAccess(user.role)) {
    return Object.values(AgentArea);
  }

  return [...(user.areas ?? [])];
};

/** Área a la que pertenece una conversación o ticket según su agente (línea de WhatsApp). */
export const resolveRecordArea = (area?: AgentArea | null): AgentArea =>
  area ?? LEGACY_RECORD_AREA;

export const canAccessArea = (
  userAreas: AgentArea[],
  recordArea?: AgentArea | null,
): boolean => userAreas.includes(resolveRecordArea(recordArea));

/**
 * Filtro Prisma para conversaciones o tickets visibles según las áreas del usuario.
 * Con áreas vacías no devuelve resultados.
 */
export const buildAgentAreaFilter = (areas: AgentArea[]) => ({
  OR: [
    { agent: { area: { in: areas } } },
    ...(areas.includes(LEGACY_RECORD_AREA) ? [{ agentId: null }] : []),
  ],
});

/**
 * Normaliza los módulos a guardar según el rol:
 * - ADMIN / SUPER_ADMIN: se guarda vacío (acceden a todos).
 * - OPERATOR: al menos un módulo válido.
 */
export const normalizeAreasForRole = (
  role: Role,
  areas?: AgentArea[] | null,
): AgentArea[] => {
  if (hasFullAreaAccess(role)) {
    return [];
  }

  const validAreas = Array.from(
    new Set((areas ?? []).filter((area) => ASSIGNABLE_AREAS.includes(area))),
  );

  if (validAreas.length === 0) {
    throw new BadRequestException(
      'Un operador debe tener al menos un módulo asignado',
    );
  }

  return validAreas;
};
