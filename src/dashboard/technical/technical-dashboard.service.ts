import { Injectable } from '@nestjs/common';
import {
  AgentArea,
  ConversationStatus,
  Prisma,
  SenderType,
  TicketCategory,
  TicketPriority,
  TicketSource,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildAgentAreaFilter } from '../../auth/area-access.helper';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import {
  DashboardRange,
  lastArgentinaDayKeys,
  resolveDashboardRange,
} from '../dashboard-period';
import { loadModuleLines } from '../module-lines.query';
import { buildConversationSeries } from './conversation-series';
import {
  CLOSED_TICKET_STATUSES,
  RESOLVED_TICKET_STATUSES,
} from '../../tickets/ticket-status.constant';
import { loadNonVipConversationFilter } from '../../vip-contacts/vip-conversation.filter';

const SERIES_DAYS = 30;
const URGENT_PRIORITIES: TicketPriority[] = [
  TicketPriority.CRITICAL,
  TicketPriority.HIGH,
];

interface Interval {
  from: Date;
  to: Date;
}

const within = ({ from, to }: Interval) => ({ gte: from, lt: to });

/** Conversaciones y tickets de Soporte Técnico (incluye los registros previos sin línea asignada). */
const buildScope = (tenantId: string) => ({
  tenantId,
  ...buildAgentAreaFilter([AgentArea.TECHNICAL_SERVICE]),
});

/**
 * Dashboard de Soporte Técnico. Cada sección exige el permiso de lo que muestra:
 * chats (Chats de IA), tickets (acceso a Servicio Técnico) y líneas (solo administradores).
 */
@Injectable()
export class TechnicalDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Los totales (resueltos, creados, motivos) son del período elegido; los "en curso", de ahora. */
  async getSummary(
    tenantId: string,
    user: DashboardUser,
    now = new Date(),
    range: DashboardRange = resolveDashboardRange({}, now) as DashboardRange,
  ) {
    const access = resolveDashboardAccess(user);
    const scope = buildScope(tenantId);
    const current = { from: range.from, to: range.to };
    const previous = { from: range.previousFrom, to: range.previousTo };

    const [chats, tickets, lines] = await Promise.all([
      access.can(PERMISSIONS.READ_CHATS)
        ? this.loadChats(
            {
              ...scope,
              ...(await loadNonVipConversationFilter(this.prisma, tenantId)),
            },
            current,
            previous,
            now,
          )
        : null,
      access.can(PERMISSIONS.ACCESS_TECHNICAL_SERVICE)
        ? this.loadTickets(scope, current, previous)
        : null,
      access.isAdmin
        ? loadModuleLines(this.prisma, tenantId, AgentArea.TECHNICAL_SERVICE)
        : null,
    ]);
    return { generatedAt: now, chats, tickets, lines };
  }

  /** Chats sin los Clientes VIP: los atiende siempre una persona y deformarían las cifras. */
  private async loadChats(
    scope: Prisma.ConversationWhereInput,
    current: Interval,
    previous: Interval,
    now: Date,
  ) {
    const dayKeys = lastArgentinaDayKeys(now, SERIES_DAYS);
    const seriesStart = new Date(
      now.getTime() - SERIES_DAYS * 24 * 60 * 60 * 1000,
    );
    const resolvedIn = (interval: Interval) => ({
      ...scope,
      status: ConversationStatus.RESOLVED,
      updatedAt: within(interval),
    });
    const countResolved = (interval: Interval, onlyAi: boolean) =>
      this.prisma.conversation.count({
        where: {
          ...resolvedIn(interval),
          ...(onlyAi && {
            messages: { none: { senderType: SenderType.AGENT } },
          }),
        },
      });

    // La IA armó el ticket y llegó a Atendida o Resuelta. Sin los que ya cuentan como resueltos solo por la IA:
    // el aviso de la orden de servicio se guarda como mensaje de operador y no le resta mérito a la IA.
    const countDerivedByAi = (interval: Interval) =>
      this.prisma.conversation.count({
        where: {
          ...resolvedIn(interval),
          messages: { some: { senderType: SenderType.AGENT } },
          tickets: {
            some: {
              source: TicketSource.AI_WHATSAPP,
              status: { in: RESOLVED_TICKET_STATUSES },
            },
          },
        },
      });

    const [
      byStatus,
      waiting,
      resolved,
      resolvedByAi,
      derivedByAi,
      previousResolved,
      previousResolvedByAi,
      previousDerivedByAi,
      seriesRows,
    ] = await Promise.all([
      this.prisma.conversation.groupBy({
        by: ['status'],
        where: { ...scope, status: { not: ConversationStatus.RESOLVED } },
        _count: { _all: true },
      }),
      this.prisma.conversation.findMany({
        where: { ...scope, status: ConversationStatus.WAITING_AGENT },
        orderBy: { updatedAt: 'asc' },
        take: 6,
        select: {
          id: true,
          updatedAt: true,
          aiDiagnostic: true,
          customer: { select: { name: true, phone: true } },
        },
      }),
      countResolved(current, false),
      countResolved(current, true),
      countDerivedByAi(current),
      countResolved(previous, false),
      countResolved(previous, true),
      countDerivedByAi(previous),
      this.prisma.conversation.findMany({
        where: { ...scope, createdAt: { gte: seriesStart } },
        select: {
          createdAt: true,
          status: true,
          _count: {
            select: { messages: { where: { senderType: SenderType.AGENT } } },
          },
        },
      }),
    ]);

    return {
      open: Object.fromEntries(
        byStatus.map((row) => [row.status, row._count._all]),
      ),
      waiting,
      resolved,
      resolvedByAi,
      derivedByAi,
      previous: {
        resolved: previousResolved,
        resolvedByAi: previousResolvedByAi,
        derivedByAi: previousDerivedByAi,
      },
      series: buildConversationSeries(
        dayKeys,
        seriesRows.map((row) => ({
          createdAt: row.createdAt,
          status: row.status,
          agentMessages: row._count.messages,
        })),
      ),
    };
  }

  private async loadTickets(
    scope: ReturnType<typeof buildScope>,
    current: Interval,
    previous: Interval,
  ) {
    const ticketScope = {
      ...scope,
      category: TicketCategory.TECHNICAL_SUPPORT,
    };
    const open = { ...ticketScope, status: { notIn: CLOSED_TICKET_STATUSES } };
    const ticketSelect = {
      id: true,
      title: true,
      status: true,
      priority: true,
      serviceType: true,
      reason: true,
      serviceOrderNumber: true,
      createdAt: true,
      customer: { select: { name: true } },
      equipment: { select: { name: true, serialNumber: true } },
    };

    const countCreated = (interval: Interval) =>
      this.prisma.ticket.count({
        where: { ...ticketScope, createdAt: within(interval) },
      });
    const countResolved = (interval: Interval) =>
      this.prisma.ticket.count({
        where: {
          ...ticketScope,
          status: { in: RESOLVED_TICKET_STATUSES },
          updatedAt: within(interval),
        },
      });

    const [
      byStatus,
      created,
      resolved,
      previousCreated,
      previousResolved,
      byReason,
      urgent,
      recent,
    ] = await Promise.all([
      this.prisma.ticket.groupBy({
        by: ['status'],
        where: open,
        _count: { _all: true },
      }),
      countCreated(current),
      countResolved(current),
      countCreated(previous),
      countResolved(previous),
      this.prisma.ticket.groupBy({
        by: ['reason'],
        where: { ...ticketScope, createdAt: within(current) },
        _count: { _all: true },
      }),
      this.prisma.ticket.findMany({
        where: { ...open, priority: { in: URGENT_PRIORITIES } },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
        take: 6,
        select: ticketSelect,
      }),
      this.prisma.ticket.findMany({
        where: ticketScope,
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: ticketSelect,
      }),
    ]);

    return {
      open: Object.fromEntries(
        byStatus.map((row) => [row.status, row._count._all]),
      ),
      created,
      resolved,
      previous: { created: previousCreated, resolved: previousResolved },
      byReason: byReason
        .map((row) => ({ reason: row.reason, count: row._count._all }))
        .sort((a, b) => b.count - a.count),
      urgent,
      recent,
    };
  }
}
