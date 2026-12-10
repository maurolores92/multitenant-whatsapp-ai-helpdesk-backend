import { Injectable } from '@nestjs/common';
import {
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

const LIST_SIZE = 10;
const clientListSelect = {
  id: true,
  name: true,
  phone: true,
  unansweredCount: true,
  lastAiMessageAt: true,
  lastReplyAt: true,
  repliedAtLevel: true,
};

/**
 * Dashboard de Contadores. Campaña y clientes exigen "Clientes Contadores";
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
    const repliedTodayWhere = {
      tenantId,
      ...viaWhatsApp,
      lastReplyAt: { gte: startOfArgentinaDay(now) },
    };
    const [
      config,
      active,
      inactive,
      optedOut,
      byOrigin,
      byLevel,
      repliedTodayCount,
      repliedToday,
      toCall,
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
      this.prisma.accountingClient.count({ where: repliedTodayWhere }),
      this.prisma.accountingClient.findMany({
        where: repliedTodayWhere,
        orderBy: { lastReplyAt: 'desc' },
        take: LIST_SIZE,
        select: clientListSelect,
      }),
      this.prisma.accountingClient.findMany({
        where: { ...cycle, hasReplied: false, unansweredCount: { gt: 0 } },
        orderBy: [{ unansweredCount: 'desc' }, { name: 'asc' }],
        take: LIST_SIZE,
        select: clientListSelect,
      }),
    ]);

    const countOrigin = (origin: AccountingReplyOrigin | null) =>
      byOrigin.find((row) => row.replyOrigin === origin)?._count._all ?? 0;
    const repliedViaWhatsApp = countOrigin(AccountingReplyOrigin.WHATSAPP);
    const repliedImported =
      countOrigin(AccountingReplyOrigin.IMPORT) + countOrigin(null);
    const replied = repliedViaWhatsApp + repliedImported;

    return {
      status: resolveCampaignStatus(config, clock),
      clients: {
        active,
        inactive,
        optedOut,
        replied,
        repliedViaWhatsApp,
        repliedImported,
        pending: active - replied,
      },
      repliesByLevel: byLevel
        .map((row) => ({ level: row.repliedAtLevel, count: row._count._all }))
        .sort((a, b) => (a.level ?? -1) - (b.level ?? -1)),
      repliedTodayCount,
      repliedToday,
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
