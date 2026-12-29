import { Injectable } from '@nestjs/common';
import { AgentArea, Prisma, TicketCategory } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildAgentAreaFilter } from '../../auth/area-access.helper';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { DashboardRange } from '../dashboard-period';
import { AiSavingsSettingsService } from '../impact/ai-savings-settings.service';
import { WorkHours } from '../impact/business-hours';
import {
  AnsweredHandoff,
  HUMAN_RESPONSE_TARGET_SECONDS,
  summarizeResponseTimes,
} from './response-times';
import { summarizeResolution } from './resolution-times';
import { buildDemandHeatmap } from './demand-heatmap';
import { RESOLVED_TICKET_STATUSES } from '../../tickets/ticket-status.constant';
import { loadNonVipConversationFilter } from '../../vip-contacts/vip-conversation.filter';

interface Interval {
  from: Date;
  to: Date;
}

/** Mensajes por conversación que se leen para medir tiempos (alcanza para la primera respuesta) */
const MESSAGES_PER_CONVERSATION = 200;

/**
 * Rendimiento de Soporte Técnico en el período: tiempos de primera respuesta (IA y operadores),
 * tiempo de resolución de tickets y cuándo escriben los clientes.
 * Tiempos y demanda exigen "Chats de IA"; resolución, el permiso de cada tipo de ticket.
 */
@Injectable()
export class TechnicalPerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly savingsSettings: AiSavingsSettingsService,
  ) {}

  async getPerformance(
    tenantId: string,
    user: DashboardUser,
    range: DashboardRange,
    now = new Date(),
  ) {
    const access = resolveDashboardAccess(user);
    const current = { from: range.from, to: range.to };
    const previous = { from: range.previousFrom, to: range.previousTo };
    const settings = await this.savingsSettings.getEffective(tenantId);
    const hours: WorkHours = {
      startMinutes: settings.workStartMinutes,
      endMinutes: settings.workEndMinutes,
    };

    const [chats, support, supplies] = await Promise.all([
      access.can(PERMISSIONS.READ_CHATS)
        ? this.loadChats(tenantId, current, previous, hours)
        : null,
      access.can(PERMISSIONS.ACCESS_TECHNICAL_SERVICE)
        ? this.loadResolution(
            tenantId,
            TicketCategory.TECHNICAL_SUPPORT,
            current,
            previous,
          )
        : null,
      access.can(PERMISSIONS.MANAGE_SUPPLIES_TICKETS)
        ? this.loadResolution(
            tenantId,
            TicketCategory.SUPPLIES,
            current,
            previous,
          )
        : null,
    ]);

    return {
      generatedAt: now,
      workHours: hours,
      humanTargetSeconds: HUMAN_RESPONSE_TARGET_SECONDS,
      responseTimes: chats && {
        current: chats.current,
        previous: chats.previous,
      },
      demand: chats?.demand ?? null,
      resolution: support || supplies ? { support, supplies } : null,
    };
  }

  private async loadChats(
    tenantId: string,
    current: Interval,
    previous: Interval,
    hours: WorkHours,
  ) {
    const scope = await this.loadChatScope(tenantId);
    const [
      currentConversations,
      previousConversations,
      currentHandoffs,
      previousHandoffs,
      holidays,
    ] = await Promise.all([
      this.loadConversations(tenantId, scope, current),
      this.loadConversations(tenantId, scope, previous),
      this.loadAnsweredHandoffs(tenantId, scope, current),
      this.loadAnsweredHandoffs(tenantId, scope, previous),
      this.loadHolidays(tenantId),
    ]);
    return {
      current: summarizeResponseTimes(
        currentConversations,
        currentHandoffs,
        hours,
        holidays,
      ),
      previous: summarizeResponseTimes(
        previousConversations,
        previousHandoffs,
        hours,
        holidays,
      ),
      demand: buildDemandHeatmap(currentConversations, current),
    };
  }

  /** Chats de Soporte Técnico sin Clientes VIP: los atiende siempre una persona y charlan a diario. */
  private async loadChatScope(
    tenantId: string,
  ): Promise<Prisma.ConversationWhereInput> {
    return {
      ...buildAgentAreaFilter([AgentArea.TECHNICAL_SERVICE]),
      ...(await loadNonVipConversationFilter(this.prisma, tenantId)),
    };
  }

  /** Conversaciones del alcance iniciadas en el intervalo, con sus mensajes en orden. */
  private async loadConversations(
    tenantId: string,
    scope: Prisma.ConversationWhereInput,
    { from, to }: Interval,
  ) {
    return this.prisma.conversation.findMany({
      where: { tenantId, ...scope, createdAt: { gte: from, lt: to } },
      select: {
        id: true,
        messages: {
          select: { senderType: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
          take: MESSAGES_PER_CONVERSATION,
        },
      },
    });
  }

  /** Derivaciones a operadores del intervalo que respondió una persona. */
  private async loadAnsweredHandoffs(
    tenantId: string,
    scope: Prisma.ConversationWhereInput,
    { from, to }: Interval,
  ): Promise<AnsweredHandoff[]> {
    const handoffs = await this.prisma.conversationHandoff.findMany({
      where: {
        tenantId,
        startedAt: { gte: from, lt: to },
        respondedAt: { not: null },
        conversation: scope,
      },
      select: { startedAt: true, respondedAt: true },
    });
    return handoffs.flatMap(({ startedAt, respondedAt }) =>
      respondedAt ? [{ startedAt, respondedAt }] : [],
    );
  }

  /** Feriados cargados por la empresa ("aaaa-mm-dd"): no cuentan como horario laboral. */
  private async loadHolidays(tenantId: string): Promise<Set<string>> {
    const holidays = await this.prisma.companyHoliday.findMany({
      where: { tenantId },
      select: { date: true },
    });
    return new Set(holidays.map((h) => h.date));
  }

  private async loadResolution(
    tenantId: string,
    category: TicketCategory,
    current: Interval,
    previous: Interval,
  ) {
    const load = ({ from, to }: Interval) =>
      this.prisma.ticket.findMany({
        where: {
          tenantId,
          category,
          // Atendidos (derivados con orden de servicio) cuentan como resueltos por el sistema
          status: { in: RESOLVED_TICKET_STATUSES },
          // Los resueltos antes de guardar resolvedAt se ubican por su última modificación
          OR: [
            { resolvedAt: { gte: from, lt: to } },
            { resolvedAt: null, updatedAt: { gte: from, lt: to } },
          ],
        },
        select: { createdAt: true, resolvedAt: true, updatedAt: true },
      });
    const [currentRows, previousRows] = await Promise.all([
      load(current),
      load(previous),
    ]);
    return {
      current: summarizeResolution(currentRows),
      previous: summarizeResolution(previousRows),
    };
  }
}
