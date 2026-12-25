import { BadRequestException, Injectable } from '@nestjs/common';
import { AccountingCounterStatus, AgentArea, SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import {
  argentinaInstant,
  readArgentinaClock,
} from '../../accounting-outreach/argentina-clock';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { shiftMonthKey } from '../dashboard-period';
import { buildCollectionCurve } from './collection-curve';
import { buildPrintedPages } from './printed-pages';
import { lastMonthKeys } from './accounting-pages.service';
import { summarizeMonthReadings } from './monthly-readings';

const TOP_PRINTERS = 10;
/** Tope de la lista de clientes sin contador del informe */
const MISSING_LIST_SIZE = 200;

const daysInMonth = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

/**
 * Informe mensual de Contadores (aaaa-mm): contadores recibidos y por qué vía, mensajes enviados,
 * ritmo de recolección, páginas impresas y quiénes no mandaron. Exige "Clientes Contadores".
 * Los clientes activos y los que faltan son los de hoy (el sistema no guarda el padrón de cada mes).
 */
@Injectable()
export class AccountingReportService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(
    tenantId: string,
    user: DashboardUser,
    month: string,
    now = new Date(),
  ) {
    const clock = readArgentinaClock(now);
    if (month > clock.monthKey) {
      throw new BadRequestException('Elegí un mes que ya haya empezado');
    }
    if (
      !resolveDashboardAccess(user).can(PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS)
    ) {
      return { generatedAt: now, report: null };
    }

    const previousMonth = shiftMonthKey(month, -1);
    const isCurrent = month === clock.monthKey;
    const monthStart = argentinaInstant(month, 1, 0);
    const monthEnd = isCurrent
      ? now
      : argentinaInstant(shiftMonthKey(month, 1), 1, 0);
    const previousStart = argentinaInstant(previousMonth, 1, 0);
    const receiving = { tenantId, isActive: true, optedOutAt: null };
    const countBotMessages = (from: Date, to: Date) =>
      this.prisma.message.count({
        where: {
          tenantId,
          senderType: SenderType.BOT,
          createdAt: { gte: from, lt: to },
          conversation: { agent: { area: AgentArea.ACCOUNTING } },
        },
      });

    const [readings, activeClients, messages, previousMessages] =
      await Promise.all([
        this.prisma.accountingCounterReading.findMany({
          where: {
            tenantId,
            status: AccountingCounterStatus.CONFIRMED,
            cycleMonth: { in: lastMonthKeys(month, 3) },
          },
          select: {
            clientId: true,
            cycleMonth: true,
            value: true,
            source: true,
            createdAt: true,
          },
        }),
        this.prisma.accountingClient.findMany({
          where: receiving,
          select: { id: true, name: true, phone: true },
          orderBy: { name: 'asc' },
        }),
        countBotMessages(monthStart, monthEnd),
        countBotMessages(previousStart, monthStart),
      ]);

    const summary = summarizeMonthReadings(readings, month, previousMonth);
    const pages = buildPrintedPages(
      readings,
      lastMonthKeys(month, 3),
      TOP_PRINTERS,
    );
    const pagesMonth = pages.months.at(-1);
    const pagesPrevious = pages.months.at(-2);
    const missing = activeClients.filter(
      (client) => !summary.receivedClientIds.has(client.id),
    );
    const names = new Map(activeClients.map((client) => [client.id, client]));
    const topClients = await this.loadNames(
      tenantId,
      pages.top.map((item) => item.clientId).filter((id) => !names.has(id)),
    );
    for (const client of topClients) names.set(client.id, client);

    return {
      generatedAt: now,
      report: {
        month,
        previousMonth,
        isPartial: isCurrent,
        activeClients: activeClients.length,
        received: summary.received,
        previousReceived: summary.previousReceived,
        bySource: summary.bySource,
        messages: { current: messages, previous: previousMessages },
        collectionCurve: buildCollectionCurve({
          rows: readings,
          monthKey: month,
          previousMonthKey: previousMonth,
          today: isCurrent ? clock.day : daysInMonth(month),
        }),
        pages: {
          pages: pagesMonth?.pages ?? 0,
          clients: pagesMonth?.clients ?? 0,
          previousPages: pagesPrevious?.pages ?? 0,
          decreased: pages.decreased,
          top: pages.top.flatMap((item) => {
            const client = names.get(item.clientId);
            return client
              ? [{ ...item, name: client.name, phone: client.phone }]
              : [];
          }),
        },
        missingCount: missing.length,
        missing: missing.slice(0, MISSING_LIST_SIZE),
      },
    };
  }

  private loadNames(tenantId: string, ids: string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.prisma.accountingClient.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true, name: true, phone: true },
    });
  }
}
