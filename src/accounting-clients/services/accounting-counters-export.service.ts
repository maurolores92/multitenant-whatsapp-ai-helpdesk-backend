import { Injectable } from '@nestjs/common';
import {
  AccountingCounterSource,
  AccountingCounterStatus,
} from '@prisma/client';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';

const SOURCE_LABEL: Record<AccountingCounterSource, string> = {
  WHATSAPP: 'WhatsApp',
  OPERATOR: 'Cargado a mano',
  AI_PHOTO: 'Leído de foto (IA)',
};

/** Fecha y hora argentinas: 23/12/2026 10:42 */
const formatArgentinaDate = (date: Date) =>
  date.toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * Exporta a Excel los contadores de un mes: una fila por contador (un cliente puede tener varios)
 * y una fila "Sin contador" por cada cliente activo al que todavía le falta. Solo van los confirmados:
 * los que esperan revisión no se facturan.
 */
@Injectable()
export class AccountingCountersExportService {
  constructor(private readonly prisma: PrismaService) {}

  async exportMonth(tenantId: string, month?: string) {
    const monthKey = month ?? readArgentinaClock(new Date()).monthKey;
    const confirmed = { status: AccountingCounterStatus.CONFIRMED };
    const clients = await this.prisma.accountingClient.findMany({
      where: {
        tenantId,
        OR: [
          { isActive: true, optedOutAt: null },
          { counterReadings: { some: { cycleMonth: monthKey, ...confirmed } } },
        ],
      },
      orderBy: { name: 'asc' },
      select: {
        name: true,
        phone: true,
        counterReadings: {
          where: { cycleMonth: monthKey, ...confirmed },
          orderBy: { createdAt: 'asc' },
          select: { value: true, source: true, createdAt: true },
        },
      },
    });

    const workbook = new Workbook();
    const sheet = workbook.addWorksheet(`Contadores ${monthKey}`);
    sheet.columns = [
      { header: 'Cliente', key: 'name', width: 32 },
      { header: 'Teléfono', key: 'phone', width: 18 },
      { header: 'Contador', key: 'value', width: 14 },
      { header: 'Origen', key: 'source', width: 16 },
      { header: 'Fecha', key: 'date', width: 18 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.getColumn('value').numFmt = '#,##0';

    for (const client of clients) {
      if (client.counterReadings.length === 0) {
        sheet.addRow({
          name: client.name,
          phone: client.phone,
          source: 'Sin contador',
        });
        continue;
      }
      for (const reading of client.counterReadings) {
        sheet.addRow({
          name: client.name,
          phone: client.phone,
          value: reading.value,
          source: SOURCE_LABEL[reading.source],
          date: formatArgentinaDate(reading.createdAt),
        });
      }
    }

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, fileName: `contadores-${monthKey}.xlsx` };
  }
}
