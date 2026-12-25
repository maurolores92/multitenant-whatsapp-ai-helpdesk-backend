import { Injectable } from '@nestjs/common';
import {
  AccountingCounterStatus,
  AccountingReplyOrigin,
  AgentArea,
  ConversationStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { startOfArgentinaDay } from '../dashboard-period';
import { loadModuleLines } from '../module-lines.query';
import { resolveCampaignStatus } from './campaign-status';
import { buildCollectionCurve } from './collection-curve';
import {
  previousMonthKey,
  stageWhere,
} from '../../accounting-clients/accounting-client-stage';

const LIST_SIZE = 10;
const clientListSelect = {
  id: true,
  name: true,
  phone: true,
  unansweredCount: true,
  lastAiMessageAt: true,
  lastReplyAt: true,
  repliedAtLevel: true,
  counterReceivedAt: true,
};

/**
 * Dashboard de Contadores: contadores recibidos del mes (no solo respuestas), qué falta revisar,
 * a quién llamar y el ritmo de recolección contra el mes anterior.
 * Campaña y clientes exigen "Clientes Contadores";
 * los chats, "Chats de Contadores"; las líneas, ser administrador.
 */
@Injectable()
export class AccountingDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(tenantId: string, user: DashboardUser, now = new Date()) {
    const access = resolveDashboardAccess(user);
    const [campaign, chats, lines] = await Promise.all([
      access.can(PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS)
        ? this.loadCampaign(tenantId, now)
        : null,
      access.can(PERMISSIONS.ACCESS_ACCOUNTING_CHATS)
        ? this.loadChats(tenantId)
        : null,
      access.isAdmin
        ? loadModuleLines(this.prisma, tenantId, AgentArea.ACCOUNTING)
        : null,
    ]);
    return { generatedAt: now, campaign, chats, lines };
  }

  private async loadCampaign(tenantId: string, now: Date) {
    const clock = readArgentinaClock(now);
    // Clientes que reciben la campaña: habilitados y sin baja
    const receiving = { tenantId, isActive: true, optedOutAt: null };
    const cycle = { ...receiving, cycleMonth: clock.monthKey };

    // Actividad del sistema: solo respuestas recibidas por WhatsApp (no las marcadas en el Excel)
    const viaWhatsApp = { replyOrigin: AccountingReplyOrigin.WHATSAPP };
    const previousMonth = previousMonthKey(clock.monthKey);
    const receivedTodayWhere = {
      ...cycle,
      counterReceivedAt: { gte: startOfArgentinaDay(now) },
    };
    const [
      config,
      active,
      inactive,
      optedOut,
      received,
      toReview,
      byOrigin,
      byLevel,
      receivedTodayCount,
      receivedToday,
      toCall,
      confirmedReadings,
    ] = await Promise.all([
      this.prisma.accountingOutreachConfig.findFirst({
        where: { tenantId, agent: { area: AgentArea.ACCOUNTING } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.accountingClient.count({ where: receiving }),
      this.prisma.accountingClient.count({
        where: { tenantId, isActive: false },
      }),
      this.prisma.accountingClient.count({
        where: { tenantId, optedOutAt: { not: null } },
      }),
      this.prisma.accountingClient.count({
        where: { ...cycle, counterReceivedAt: { not: null } },
      }),
      this.prisma.accountingClient.count({
        where: { AND: [{ tenantId }, stageWhere('media', clock.monthKey)] },
      }),
      this.prisma.accountingClient.groupBy({
        by: ['replyOrigin'],
        where: { ...cycle, hasReplied: true },
        _count: { _all: true },
      }),
      this.prisma.accountingClient.groupBy({
        by: ['repliedAtLevel'],
        where: { ...cycle, hasReplied: true, ...viaWhatsApp },
        _count: { _all: true },
      }),
      this.prisma.accountingClient.count({ where: receivedTodayWhere }),
      this.prisma.accountingClient.findMany({
        where: receivedTodayWhere,
        orderBy: { counterReceivedAt: 'desc' },
        take: LIST_SIZE,
        select: clientListSelect,
      }),
      this.prisma.accountingClient.findMany({
        where: {
          ...cycle,
          counterReceivedAt: null,
          unansweredCount: { gt: 0 },
        },
        orderBy: [{ unansweredCount: 'desc' }, { name: 'asc' }],
        take: LIST_SIZE,
        select: clientListSelect,
      }),
      this.prisma.accountingCounterReading.findMany({
        where: {
          tenantId,
          status: AccountingCounterStatus.CONFIRMED,
          cycleMonth: { in: [clock.monthKey, previousMonth] },
        },
        select: { clientId: true, cycleMonth: true, createdAt: true },
      }),
    ]);

    const countOrigin = (origin: AccountingReplyOrigin | null) =>
      byOrigin.find((row) => row.replyOrigin === origin)?._count._all ?? 0;
    const repliedViaWhatsApp = countOrigin(AccountingReplyOrigin.WHATSAPP);
    const repliedImported =
      countOrigin(AccountingReplyOrigin.IMPORT) + countOrigin(null);

    return {
      status: resolveCampaignStatus(config, clock),
      clients: {
        active,
        inactive,
        optedOut,
        received,
        toReview,
        pending: Math.max(active - received, 0),
        replied: repliedViaWhatsApp + repliedImported,
        repliedViaWhatsApp,
        repliedImported,
      },
      repliesByLevel: byLevel
        .map((row) => ({ level: row.repliedAtLevel, count: row._count._all }))
        .sort((a, b) => (a.level ?? -1) - (b.level ?? -1)),
      collectionCurve: buildCollectionCurve({
        rows: confirmedReadings,
        monthKey: clock.monthKey,
        previousMonthKey: previousMonth,
        today: clock.day,
      }),
      receivedTodayCount,
      receivedToday,
      toCall,
    };
  }

  private async loadChats(tenantId: string) {
    const open = await this.prisma.conversation.count({
      where: {
        tenantId,
        agent: { area: AgentArea.ACCOUNTING },
        status: { not: ConversationStatus.RESOLVED },
      },
    });
    return { open };
  }
}
