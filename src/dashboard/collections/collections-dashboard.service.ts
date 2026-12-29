import { Injectable } from '@nestjs/common';
import {
  AgentArea,
  CollectionCompany,
  ConversationStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { loadModuleLines } from '../module-lines.query';

export interface CollectionsPortfolio {
  /** Deuda total de HC, de BK y de las dos juntas */
  hcBalance: number;
  bkBalance: number;
  totalBalance: number;
  /** Clientes distintos con deuda (un cliente que debe en HC y en BK cuenta una vez) */
  debtorsCount: number;
  /** Última sincronización correcta de cada empresa */
  syncedAt: { hc: string | null; bk: string | null };
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Dashboard de Cobranzas: estado de la línea, chats en espera y la cartera (deuda de HC y BK),
 * tomada de la copia sincronizada de los estados de cuenta.
 */
@Injectable()
export class CollectionsDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(tenantId: string, user: DashboardUser, now = new Date()) {
    const access = resolveDashboardAccess(user);
    const canSeeChats = access.can(PERMISSIONS.ACCESS_COLLECTIONS_CHATS);
    const canSeeDebtors = access.can(PERMISSIONS.VIEW_COLLECTIONS_DEBTORS);

    const [lines, waitingChats, portfolio] = await Promise.all([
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
      canSeeDebtors ? this.loadPortfolio(tenantId) : null,
    ]);

    return {
      generatedAt: now,
      lines,
      chats: waitingChats === null ? null : { waiting: waitingChats },
      portfolio,
    };
  }

  private async loadPortfolio(tenantId: string): Promise<CollectionsPortfolio> {
    const [byCompany, debtors, states] = await Promise.all([
      this.prisma.collectionAccount.groupBy({
        by: ['company'],
        where: { tenantId },
        _sum: { balance: true },
      }),
      this.prisma.collectionAccount.findMany({
        where: { tenantId },
        distinct: ['clientCode'],
        select: { clientCode: true },
      }),
      this.prisma.collectionSyncState.findMany({
        where: { tenantId },
        select: { company: true, lastSuccessAt: true },
      }),
    ]);
    const balanceOf = (company: CollectionCompany) =>
      round(
        Number(
          byCompany.find((row) => row.company === company)?._sum.balance ?? 0,
        ),
      );
    const syncedOf = (company: CollectionCompany) =>
      states
        .find((state) => state.company === company)
        ?.lastSuccessAt?.toISOString() ?? null;

    const hcBalance = balanceOf(CollectionCompany.HC);
    const bkBalance = balanceOf(CollectionCompany.BK);
    return {
      hcBalance,
      bkBalance,
      totalBalance: round(hcBalance + bkBalance),
      debtorsCount: debtors.length,
      syncedAt: {
        hc: syncedOf(CollectionCompany.HC),
        bk: syncedOf(CollectionCompany.BK),
      },
    };
  }
}
