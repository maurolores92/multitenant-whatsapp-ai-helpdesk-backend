import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountingCounterSource, AgentArea, SenderType } from '@prisma/client';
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
}

/**
 * Contadores de páginas de los Clientes Contadores. Con el primer contador del mes se deja de
 * escribirle al cliente (counterReceivedAt); si se borran todos los del mes, vuelve a recibir mensajes.
 */
@Injectable()
export class AccountingCounterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async addCounters(params: AddCountersParams) {
    const { tenantId, clientId, values, source, userId } = params;
    if (values.length === 0) return [];
    const client = await this.findOwned(tenantId, clientId);
    const now = new Date();
    const cycleMonth = readArgentinaClock(now).monthKey;

    await this.prisma.accountingCounterReading.createMany({
      data: values.map((value) => ({
        tenantId,
        clientId,
        cycleMonth,
        value,
        source,
        createdByUserId: userId ?? null,
      })),
    });
    // La foto pendiente queda revisada con el contador cargado
    await this.prisma.accountingClient.update({
      where: { id: clientId },
      data: {
        pendingMediaAt: null,
        ...(!client.counterReceivedAt && { counterReceivedAt: now }),
      },
    });

    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_COUNTER_ADDED',
      entity: 'AccountingClient',
      entityId: clientId,
      payload: { values, source },
    });
    return this.listForCycle(tenantId, clientId, cycleMonth);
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
    if (isCurrentCycle && remaining.length === 0) {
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
