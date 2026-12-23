import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AccountingCounterSource,
  AccountingCounterStatus,
  AgentArea,
  SenderType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  argentinaInstant,
  readArgentinaClock,
} from '../../accounting-outreach/argentina-clock';

/** Fotos o archivos del mes que se muestran en el panel de contadores */
const MAX_MEDIA_ITEMS = 12;

export interface AddCountersParams {
  tenantId: string;
  clientId: string;
  values: number[];
  source: AccountingCounterSource;
  /** Operador que los cargó (vacío si llegaron por WhatsApp) */
  userId?: string;
  /** Dudosos o leídos por IA: no cuentan para el mes hasta que un operador los confirme */
  reviewReason?: string;
}

/** Contadores confirmados del último mes anterior que los tiene, para validar los nuevos */
export interface PreviousCounterValues {
  values: number[];
  monthsAgo: number;
}

const monthIndex = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return year * 12 + month;
};

/**
 * Contadores de páginas de los Clientes Contadores. Con el primer contador confirmado del mes se deja de
 * escribirle al cliente (counterReceivedAt); si se borran todos los confirmados, vuelve a recibir mensajes.
 * Los dudosos o leídos de una foto quedan "por revisar" hasta que un operador los confirme.
 */
@Injectable()
export class AccountingCounterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async addCounters(params: AddCountersParams) {
    const { tenantId, clientId, values, source, userId, reviewReason } = params;
    if (values.length === 0) return [];
    const client = await this.findOwned(tenantId, clientId);
    const now = new Date();
    const cycleMonth = readArgentinaClock(now).monthKey;
    const status = reviewReason
      ? AccountingCounterStatus.PENDING_REVIEW
      : AccountingCounterStatus.CONFIRMED;

    await this.prisma.accountingCounterReading.createMany({
      data: values.map((value) => ({
        tenantId,
        clientId,
        cycleMonth,
        value,
        source,
        status,
        reviewReason: reviewReason ?? null,
        createdByUserId: userId ?? null,
      })),
    });
    if (status === AccountingCounterStatus.CONFIRMED) {
      await this.markCounterReceived(clientId, client.counterReceivedAt, now);
    }

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_COUNTER_ADDED',
      entity: 'AccountingClient',
      entityId: clientId,
      payload: { values, source, status, reviewReason },
    });
    return this.listForCycle(tenantId, clientId, cycleMonth);
  }

  /** Un operador confirma un contador por revisar: pasa a contar para el mes. */
  async confirmCounter(
    tenantId: string,
    clientId: string,
    readingId: string,
    userId?: string,
  ) {
    const client = await this.findOwned(tenantId, clientId);
    const reading = await this.prisma.accountingCounterReading.findFirst({
      where: { id: readingId, tenantId, clientId },
    });
    if (!reading) throw new NotFoundException('Contador no encontrado');

    await this.prisma.accountingCounterReading.update({
      where: { id: readingId },
      data: {
        status: AccountingCounterStatus.CONFIRMED,
        reviewReason: null,
        createdByUserId: userId ?? reading.createdByUserId,
      },
    });
    if (reading.cycleMonth === readArgentinaClock(new Date()).monthKey) {
      await this.markCounterReceived(
        clientId,
        client.counterReceivedAt,
        new Date(),
      );
    }

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_COUNTER_CONFIRMED',
      entity: 'AccountingClient',
      entityId: clientId,
      payload: { value: reading.value, reviewReason: reading.reviewReason },
    });
    return this.listForCycle(tenantId, clientId, reading.cycleMonth);
  }

  /** Contadores confirmados del último mes anterior al actual que los tenga. */
  async findPreviousCounters(
    tenantId: string,
    clientId: string,
  ): Promise<PreviousCounterValues | null> {
    const currentMonth = readArgentinaClock(new Date()).monthKey;
    const confirmed = {
      tenantId,
      clientId,
      status: AccountingCounterStatus.CONFIRMED,
    };
    const latest = await this.prisma.accountingCounterReading.findFirst({
      where: { ...confirmed, cycleMonth: { lt: currentMonth } },
      orderBy: { cycleMonth: 'desc' },
      select: { cycleMonth: true },
    });
    if (!latest) return null;

    const readings = await this.prisma.accountingCounterReading.findMany({
      where: { ...confirmed, cycleMonth: latest.cycleMonth },
      select: { value: true },
    });
    return {
      values: readings.map((r) => r.value),
      monthsAgo: monthIndex(currentMonth) - monthIndex(latest.cycleMonth),
    };
  }

  async removeCounter(
    tenantId: string,
    clientId: string,
    readingId: string,
    userId?: string,
  ) {
    await this.findOwned(tenantId, clientId);
    const reading = await this.prisma.accountingCounterReading.findFirst({
      where: { id: readingId, tenantId, clientId },
    });
    if (!reading) throw new NotFoundException('Contador no encontrado');

    await this.prisma.accountingCounterReading.delete({
      where: { id: readingId },
    });
    const remaining = await this.listForCycle(
      tenantId,
      clientId,
      reading.cycleMonth,
    );
    const isCurrentCycle =
      reading.cycleMonth === readArgentinaClock(new Date()).monthKey;
    const hasConfirmed = remaining.some(
      (r) => r.status === AccountingCounterStatus.CONFIRMED,
    );
    if (isCurrentCycle && !hasConfirmed) {
      await this.prisma.accountingClient.update({
        where: { id: clientId },
        data: { counterReceivedAt: null },
      });
    }

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_COUNTER_REMOVED',
      entity: 'AccountingClient',
      entityId: clientId,
      payload: { value: reading.value, cycleMonth: reading.cycleMonth },
    });
    return remaining;
  }

  /**
   * Fotos, documentos y videos que mandó el cliente este mes por la línea de Contadores,
   * para leer el contador y cargarlo a mano (los más recientes primero).
   */
  async listMedia(tenantId: string, clientId: string) {
    const client = await this.prisma.accountingClient.findFirst({
      where: { id: clientId, tenantId },
      select: { phone: true },
    });
    if (!client) throw new NotFoundException('Cliente no encontrado');

    const monthKey = readArgentinaClock(new Date()).monthKey;
    return this.prisma.message.findMany({
      where: {
        tenantId,
        senderType: SenderType.CUSTOMER,
        createdAt: { gte: argentinaInstant(monthKey, 1, 0) },
        mediaUrl: { not: null },
        OR: [
          { mediaType: { startsWith: 'image/' } },
          { mediaType: { startsWith: 'video/' } },
          { mediaType: { startsWith: 'application/' } },
        ],
        NOT: { mediaType: 'image/webp' },
        conversation: {
          tenantId,
          customer: { phone: client.phone },
          agent: { area: AgentArea.ACCOUNTING },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_MEDIA_ITEMS,
      select: {
        id: true,
        content: true,
        mediaUrl: true,
        mediaType: true,
        createdAt: true,
      },
    });
  }

  /** Primer contador confirmado: no se le escribe más; la foto pendiente queda revisada. */
  private async markCounterReceived(
    clientId: string,
    counterReceivedAt: Date | null,
    now: Date,
  ) {
    await this.prisma.accountingClient.update({
      where: { id: clientId },
      data: {
        pendingMediaAt: null,
        ...(!counterReceivedAt && { counterReceivedAt: now }),
      },
    });
  }

  private listForCycle(tenantId: string, clientId: string, cycleMonth: string) {
    return this.prisma.accountingCounterReading.findMany({
      where: { tenantId, clientId, cycleMonth },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async findOwned(tenantId: string, clientId: string) {
    const client = await this.prisma.accountingClient.findFirst({
      where: { id: clientId, tenantId },
      select: { id: true, counterReceivedAt: true },
    });
    if (!client) throw new NotFoundException('Cliente no encontrado');
    return client;
  }
}
