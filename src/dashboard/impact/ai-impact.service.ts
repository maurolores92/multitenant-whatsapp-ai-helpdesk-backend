import { Injectable } from '@nestjs/common';
import {
  AccountingCounterSource,
  AccountingCounterStatus,
  AgentArea,
  ConversationStatus,
  SenderType,
  TicketCategory,
  TicketSource,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildAgentAreaFilter } from '../../auth/area-access.helper';
import { DashboardRange } from '../dashboard-period';
import { isOutsideWorkHours, WorkHours } from './business-hours';
import {
  AiSavingsSettingsService,
  EffectiveSavingsSettings,
} from './ai-savings-settings.service';
import { computeSavings, SavingsResult, TaskCounts } from './savings-tasks';
import { loadNonVipConversationFilter } from '../../vip-contacts/vip-conversation.filter';

/** Módulos que tienen ahorro calculado, en el orden en que se muestran. */
const IMPACT_AREAS: AgentArea[] = [
  AgentArea.TECHNICAL_SERVICE,
  AgentArea.ACCOUNTING,
];

interface Interval {
  from: Date;
  to: Date;
}

const within = ({ from, to }: Interval) => ({ gte: from, lt: to });

export interface ModuleImpact {
  area: AgentArea;
  current: SavingsResult;
  previous: Pick<SavingsResult, 'totalMinutes' | 'hours' | 'money'>;
  /** Consultas que la IA atendió fuera del horario laboral (solo módulos con IA conversacional) */
  offHours: { current: number; previous: number } | null;
}

/**
 * Impacto de la IA y la automatización: horas (y pesos) que el sistema le ahorró al equipo en el período,
 * por módulo, con el desglose de cómo se calcula y la comparación con el período anterior.
 */
@Injectable()
export class AiImpactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: AiSavingsSettingsService,
  ) {}

  async getImpact(
    tenantId: string,
    userAreas: AgentArea[],
    range: DashboardRange,
    now = new Date(),
  ) {
    const settings = await this.settingsService.getEffective(tenantId);
    const areas = IMPACT_AREAS.filter((area) => userAreas.includes(area));
    const current = { from: range.from, to: range.to };
    const previous = { from: range.previousFrom, to: range.previousTo };

    const modules = await Promise.all(
      areas.map((area) =>
        this.loadModule(tenantId, area, settings, current, previous),
      ),
    );

    const sum = (pick: (m: ModuleImpact) => number) =>
      Math.round(modules.reduce((total, m) => total + pick(m), 0) * 10) / 10;
    const hasMoney = settings.hourlyCost > 0;

    return {
      generatedAt: now,
      period: {
        key: range.period,
        from: range.from,
        to: range.to,
        previousFrom: range.previousFrom,
        previousTo: range.previousTo,
      },
      settings: {
        hasMoney,
        hourlyCost: hasMoney ? settings.hourlyCost : null,
        workStartMinutes: settings.workStartMinutes,
        workEndMinutes: settings.workEndMinutes,
      },
      modules,
      totals: {
        current: {
          hours: sum((m) => m.current.hours),
          money: hasMoney ? sum((m) => m.current.money ?? 0) : null,
        },
        previous: {
          hours: sum((m) => m.previous.hours),
          money: hasMoney ? sum((m) => m.previous.money ?? 0) : null,
        },
      },
    };
  }

  private async loadModule(
    tenantId: string,
    area: AgentArea,
    settings: EffectiveSavingsSettings,
    current: Interval,
    previous: Interval,
  ): Promise<ModuleImpact> {
    const hours: WorkHours = {
      startMinutes: settings.workStartMinutes,
      endMinutes: settings.workEndMinutes,
    };
    const [currentCounts, previousCounts, offHours] = await Promise.all([
      this.countTasks(tenantId, area, current),
      this.countTasks(tenantId, area, previous),
      area === AgentArea.TECHNICAL_SERVICE
        ? Promise.all([
            this.countOffHoursChats(tenantId, current, hours),
            this.countOffHoursChats(tenantId, previous, hours),
          ])
        : null,
    ]);

    const savings = (counts: TaskCounts) =>
      computeSavings({
        area,
        counts,
        taskMinutes: settings.taskMinutes,
        hourlyCost: settings.hourlyCost,
      });
    const previousSavings = savings(previousCounts);

    return {
      area,
      current: savings(currentCounts),
      previous: {
        totalMinutes: previousSavings.totalMinutes,
        hours: previousSavings.hours,
        money: previousSavings.money,
      },
      offHours: offHours
        ? { current: offHours[0], previous: offHours[1] }
        : null,
    };
  }

  private async countTasks(
    tenantId: string,
    area: AgentArea,
    interval: Interval,
  ): Promise<TaskCounts> {
    if (area === AgentArea.ACCOUNTING)
      return this.countAccounting(tenantId, interval);
    return this.countTechnical(tenantId, interval);
  }

  private async countTechnical(
    tenantId: string,
    interval: Interval,
  ): Promise<TaskCounts> {
    const scope = {
      tenantId,
      ...buildAgentAreaFilter([AgentArea.TECHNICAL_SERVICE]),
    };
    // Los chats de Clientes VIP los atiende una persona: no son trabajo de la IA
    const chatScope = {
      ...scope,
      ...(await loadNonVipConversationFilter(this.prisma, tenantId)),
    };
    const [resolvedByAi, handoffs, tickets, supplies] = await Promise.all([
      this.prisma.conversation.count({
        where: {
          ...chatScope,
          status: ConversationStatus.RESOLVED,
          updatedAt: within(interval),
          messages: { none: { senderType: SenderType.AGENT } },
        },
      }),
      this.prisma.conversation.count({
        where: {
          ...chatScope,
          aiDiagnostic: { not: null },
          createdAt: within(interval),
        },
      }),
      this.prisma.ticket.count({
        where: {
          ...scope,
          category: TicketCategory.TECHNICAL_SUPPORT,
          source: TicketSource.AI_WHATSAPP,
          createdAt: within(interval),
        },
      }),
      this.prisma.ticket.count({
        where: {
          tenantId,
          category: TicketCategory.SUPPLIES,
          source: TicketSource.AI_WHATSAPP,
          createdAt: within(interval),
        },
      }),
    ]);
    return {
      TS_AI_RESOLVED_CHAT: resolvedByAi,
      TS_AI_HANDOFF_DIAGNOSIS: handoffs,
      TS_AI_TICKET: tickets,
      SUPPLIES_AI_ORDER: supplies,
    };
  }

  private async countAccounting(
    tenantId: string,
    interval: Interval,
  ): Promise<TaskCounts> {
    const confirmedFrom = (source: AccountingCounterSource) =>
      this.prisma.accountingCounterReading.count({
        where: {
          tenantId,
          source,
          status: AccountingCounterStatus.CONFIRMED,
          createdAt: within(interval),
        },
      });
    const [messages, autoCounters, photoCounters] = await Promise.all([
      this.prisma.message.count({
        where: {
          tenantId,
          senderType: SenderType.BOT,
          createdAt: within(interval),
          conversation: { agent: { area: AgentArea.ACCOUNTING } },
        },
      }),
      confirmedFrom(AccountingCounterSource.WHATSAPP),
      confirmedFrom(AccountingCounterSource.AI_PHOTO),
    ]);
    return {
      ACC_OUTREACH_MESSAGE: messages,
      ACC_AUTO_COUNTER: autoCounters,
      ACC_AI_PHOTO_COUNTER: photoCounters,
    };
  }

  /** Chats de Soporte Técnico que empezaron fuera del horario laboral y la IA atendió. */
  private async countOffHoursChats(
    tenantId: string,
    interval: Interval,
    hours: WorkHours,
  ): Promise<number> {
    const chats = await this.prisma.conversation.findMany({
      where: {
        tenantId,
        ...buildAgentAreaFilter([AgentArea.TECHNICAL_SERVICE]),
        ...(await loadNonVipConversationFilter(this.prisma, tenantId)),
        createdAt: within(interval),
        messages: { some: { senderType: SenderType.BOT } },
      },
      select: { createdAt: true },
    });
    return chats.filter((chat) => isOutsideWorkHours(chat.createdAt, hours))
      .length;
  }
}
