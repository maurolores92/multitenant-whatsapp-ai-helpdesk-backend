import { Injectable } from '@nestjs/common';
import { AgentArea, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { loadModuleLines } from '../module-lines.query';

/**
 * Dashboard de Cobranzas. Por ahora muestra el estado de la línea y los chats en espera;
 * la cartera (deuda, recupero, promesas de pago) llega con la sincronización de estados de cuenta.
 */
@Injectable()
export class CollectionsDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(tenantId: string, user: DashboardUser, now = new Date()) {
    const access = resolveDashboardAccess(user);
    const canSeeChats = access.can(PERMISSIONS.ACCESS_COLLECTIONS_CHATS);

    const [lines, waitingChats] = await Promise.all([
      canSeeChats
        ? loadModuleLines(this.prisma, tenantId, AgentArea.COLLECTIONS)
        : null,
      canSeeChats
        ? this.prisma.conversation.count({
            where: {
              tenantId,
              agent: { area: AgentArea.COLLECTIONS },
              status: ConversationStatus.WAITING_AGENT,
            },
          })
        : null,
    ]);

    return {
      generatedAt: now,
      lines,
      chats: waitingChats === null ? null : { waiting: waitingChats },
      // Deuda total, clientes con deuda y recupero: se completan con los estados de cuenta del ERP
      portfolio: null,
    };
  }
}
