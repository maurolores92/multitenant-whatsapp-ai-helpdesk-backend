import { ForbiddenException, Injectable } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { hasFullAreaAccess } from '../../auth/area-access.helper';

export interface ModuleConfigUser {
  role: string;
  areas?: AgentArea[] | null;
  permissions?: string[] | null;
}

/**
 * Quién configura qué en Configuración > Módulos:
 * - SUPER_ADMIN y ADMIN: crean, editan y borran módulos, y configuran la línea de cualquiera.
 * - Operador con MANAGE_WHATSAPP_CONFIG: solo la línea de WhatsApp de sus módulos asignados.
 */
@Injectable()
export class AgentConfigAccessService {
  constructor(private readonly prisma: PrismaService) {}

  canConfigureOwnLines(user: ModuleConfigUser): boolean {
    return (user.permissions ?? []).includes(
      PERMISSIONS.MANAGE_WHATSAPP_CONFIG,
    );
  }

  /** Crear, renombrar o borrar módulos queda reservado a la administración. */
  assertCanManageModules(user: ModuleConfigUser): void {
    if (hasFullAreaAccess(user.role)) return;

    throw new ForbiddenException(
      'Solo un administrador puede crear, editar o eliminar módulos',
    );
  }

  /** Un operador solo configura la línea de WhatsApp de los módulos que tiene asignados. */
  async assertCanConfigureLine(
    tenantId: string,
    agentId: string,
    user: ModuleConfigUser,
  ): Promise<void> {
    if (hasFullAreaAccess(user.role)) return;

    const agent = await this.prisma.whatsAppAgent.findFirst({
      where: { id: agentId, tenantId },
      select: { area: true },
    });
    if (agent && (user.areas ?? []).includes(agent.area)) return;

    throw new ForbiddenException(
      'Solo podés configurar la línea de WhatsApp de tus módulos',
    );
  }

  /** Líneas de los módulos del operador con los datos que necesita el formulario de WhatsApp. */
  async listConfigurableLines(tenantId: string, areas: AgentArea[]) {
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

    return agents.map(({ whatsappAccessToken, ...agent }) => ({
      ...agent,
      whatsappAccessToken: whatsappAccessToken ? '••••••••' : null,
      hasWhatsAppToken: Boolean(whatsappAccessToken),
    }));
  }
}
