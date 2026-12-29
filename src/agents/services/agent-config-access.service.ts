import { ForbiddenException, Injectable } from '@nestjs/common';
import { AgentArea, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  PERMISSIONS,
  PermissionCode,
} from '../../auth/constants/permissions.constant';
import {
  hasFullAreaAccess,
  resolveUserAreas,
} from '../../auth/area-access.helper';

export interface ModuleConfigUser {
  role: string;
  areas?: AgentArea[] | null;
  permissions?: string[] | null;
}

const WHATSAPP_PERMISSION_BY_AREA: Partial<Record<AgentArea, PermissionCode>> =
  {
    [AgentArea.TECHNICAL_SERVICE]: PERMISSIONS.MANAGE_TECHNICAL_WHATSAPP,
    [AgentArea.ACCOUNTING]: PERMISSIONS.MANAGE_ACCOUNTING_WHATSAPP,
    [AgentArea.COLLECTIONS]: PERMISSIONS.MANAGE_COLLECTIONS_WHATSAPP,
  };

/** Permiso requerido para configurar la línea de WhatsApp de un módulo. */
export const whatsappPermissionFor = (
  area: AgentArea,
): PermissionCode | undefined => WHATSAPP_PERMISSION_BY_AREA[area];

/**
 * Quién configura qué en Configuración > Módulos:
 * - SUPER_ADMIN: acceso completo a todos los módulos y líneas.
 * - ADMIN / OPERATOR: solo puede configurar la línea de WhatsApp de cada módulo
 *   si tiene habilitado el permiso de WhatsApp de ese módulo (y el área asignada).
 */
@Injectable()
export class AgentConfigAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Áreas cuya línea de WhatsApp el usuario puede configurar según rol, áreas y permisos. */
  getConfigurableWhatsAppAreas(user: ModuleConfigUser): AgentArea[] {
    if (user.role === Role.SUPER_ADMIN) {
      return Object.values(AgentArea);
    }

    const permissions = user.permissions ?? [];
    return resolveUserAreas(user).filter((area) => {
      const required = whatsappPermissionFor(area);
      return Boolean(required && permissions.includes(required));
    });
  }

  canConfigureOwnLines(user: ModuleConfigUser): boolean {
    return this.getConfigurableWhatsAppAreas(user).length > 0;
  }

  /** Exige permiso para configurar al menos una línea de WhatsApp (ej. Embedded Signup). */
  assertCanUseWhatsAppConfig(user: ModuleConfigUser): void {
    if (this.canConfigureOwnLines(user)) return;

    throw new ForbiddenException(
      'Permiso denegado: no tenés habilitado Configurar WhatsApp en ningún módulo',
    );
  }

  /** Crear, renombrar o borrar módulos queda reservado a la administración. */
  assertCanManageModules(user: ModuleConfigUser): void {
    if (hasFullAreaAccess(user.role)) return;

    throw new ForbiddenException(
      'Solo un administrador puede crear, editar o eliminar módulos',
    );
  }

  /** Valida que el usuario tenga el permiso de Configurar WhatsApp del módulo de esa línea. */
  async assertCanConfigureLine(
    tenantId: string,
    agentId: string,
    user: ModuleConfigUser,
  ): Promise<void> {
    if (user.role === Role.SUPER_ADMIN) return;

    const agent = await this.prisma.whatsAppAgent.findFirst({
      where: { id: agentId, tenantId },
      select: { area: true },
    });
    if (!agent || !resolveUserAreas(user).includes(agent.area)) {
      throw new ForbiddenException(
        'Solo podés configurar la línea de WhatsApp de tus módulos',
      );
    }

    const requiredPermission = whatsappPermissionFor(agent.area);
    if (
      !requiredPermission ||
      !(user.permissions ?? []).includes(requiredPermission)
    ) {
      throw new ForbiddenException(
        `Permiso denegado. Se requiere: [${requiredPermission ?? 'SUPER_ADMIN'}]`,
      );
    }
  }

  /**
   * Líneas visibles para un operador: incluye credenciales enmascaradas únicamente
   * para los módulos en los que tiene habilitado Configurar WhatsApp.
   */
  async listLinesForOperator(tenantId: string, user: ModuleConfigUser) {
    const areas = user.areas ?? [];
    if (areas.length === 0) return [];

    const configurableAreas = new Set(this.getConfigurableWhatsAppAreas(user));
    const agents = await this.prisma.whatsAppAgent.findMany({
      where: { tenantId, isActive: true, area: { in: areas } },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        area: true,
        isActive: true,
        whatsappPhone: true,
        whatsappStatus: true,
        whatsappPhoneNumberId: true,
        whatsappWabaId: true,
        whatsappAccessToken: true,
      },
    });

    return agents.map((agent) => {
      const base = {
        id: agent.id,
        name: agent.name,
        area: agent.area,
        isActive: agent.isActive,
        whatsappPhone: agent.whatsappPhone,
        whatsappStatus: agent.whatsappStatus,
      };

      if (!configurableAreas.has(agent.area)) {
        return base;
      }

      return {
        ...base,
        whatsappPhoneNumberId: agent.whatsappPhoneNumberId,
        whatsappWabaId: agent.whatsappWabaId,
        whatsappAccessToken: agent.whatsappAccessToken ? '••••••••' : null,
        hasWhatsAppToken: Boolean(agent.whatsappAccessToken),
      };
    });
  }
}
