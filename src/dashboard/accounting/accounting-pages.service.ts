import { Injectable } from '@nestjs/common';
import { AccountingCounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';
import { previousMonthKey } from '../../accounting-clients/accounting-client-stage';
import { DashboardUser, resolveDashboardAccess } from '../dashboard-access';
import { buildPrintedPages } from './printed-pages';

/** Meses que se muestran (el actual incluido) */
const MONTHS_SHOWN = 6;

/** Los últimos `count` meses de más viejo a más nuevo, terminando en `monthKey`. */
export const lastMonthKeys = (monthKey: string, count: number): string[] => {
  const keys = [monthKey];
  while (keys.length < count) keys.unshift(previousMonthKey(keys[0]));
  return keys;
};

/**
 * Páginas impresas por los clientes contadores, calculadas con los contadores confirmados
 * (exige "Clientes Contadores"). El mes actual es parcial: solo cuenta a quienes ya mandaron.
 */
@Injectable()
export class AccountingPagesService {
  constructor(private readonly prisma: PrismaService) {}

  async getPages(tenantId: string, user: DashboardUser, now = new Date()) {
    if (
      !resolveDashboardAccess(user).can(PERMISSIONS.MANAGE_ACCOUNTING_CLIENTS)
    ) {
      return { generatedAt: now, pages: null };
    }

    const { monthKey } = readArgentinaClock(now);
    // Un mes más al principio: es la base para calcular el primero que se muestra
    const months = lastMonthKeys(monthKey, MONTHS_SHOWN + 1);
    const rows = await this.prisma.accountingCounterReading.findMany({
      where: {
        tenantId,
        status: AccountingCounterStatus.CONFIRMED,
        cycleMonth: { in: months },
      },
      select: {
        clientId: true,
        cycleMonth: true,
        value: true,
        createdAt: true,
      },
    });
    const summary = buildPrintedPages(rows, months);

    const clients = await this.prisma.accountingClient.findMany({
      where: { tenantId, id: { in: summary.top.map((item) => item.clientId) } },
      select: { id: true, name: true, phone: true },
    });
    const byId = new Map(clients.map((client) => [client.id, client]));

    return {
      generatedAt: now,
      pages: {
        currentMonth: monthKey,
        months: summary.months,
        decreased: summary.decreased,
        top: summary.top.flatMap((item) => {
          const client = byId.get(item.clientId);
          return client
            ? [{ ...item, name: client.name, phone: client.phone }]
            : [];
        }),
      },
    };
  }
}
