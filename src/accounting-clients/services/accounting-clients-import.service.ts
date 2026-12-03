import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';
import { AuditService } from '../../audit/audit.service';
import { readAccountingClientSheet } from '../import/accounting-client-sheet.reader';
import {
  ImportedAccountingClient,
  mapAccountingSheetRow,
} from '../import/accounting-client-row.mapper';

export const MAX_IMPORT_ROWS = 5000;

export interface ImportRowError {
  row: number;
  message: string;
}

export interface AccountingClientsImportResult {
  totalRows: number;
  created: number;
  updated: number;
  errors: ImportRowError[];
}

/**
 * Importa el listado de Clientes Contadores desde Excel.
 * - Teléfono nuevo: se crea con los datos de seguimiento del Excel (envíos, respuesta, fechas).
 * - Teléfono existente: solo se actualiza el nombre; el seguimiento que ya registró el sistema se conserva.
 */
@Injectable()
export class AccountingClientsImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async importFromExcel(
    tenantId: string,
    buffer: Buffer,
    userId?: string,
  ): Promise<AccountingClientsImportResult> {
    const rows = await readAccountingClientSheet(buffer);
    if (rows.length === 0)
      throw new BadRequestException('El Excel no tiene filas con datos');
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `El Excel supera el máximo de ${MAX_IMPORT_ROWS} filas por importación`,
      );
    }

    const { clients, errors } = this.collectValidClients(rows);
    // El seguimiento del Excel corresponde al mes en curso: evita que el reinicio mensual lo borre
    const cycleMonth = readArgentinaClock(new Date()).monthKey;
    const existing = await this.prisma.accountingClient.findMany({
      where: { tenantId, phone: { in: clients.map((client) => client.phone) } },
      select: { id: true, phone: true },
    });
    const existingIdByPhone = new Map(
      existing.map((client) => [client.phone, client.id]),
    );
    const newClients = clients.filter(
      (client) => !existingIdByPhone.has(client.phone),
    );
    const knownClients = clients.filter((client) =>
      existingIdByPhone.has(client.phone),
    );

    await this.prisma.$transaction([
      this.prisma.accountingClient.createMany({
        data: newClients.map((client) => ({ tenantId, ...client, cycleMonth })),
        skipDuplicates: true,
      }),
      ...knownClients.map((client) =>
        this.prisma.accountingClient.update({
          where: { id: existingIdByPhone.get(client.phone) },
          data: { name: client.name },
        }),
      ),
    ]);

    const result = {
      totalRows: rows.length,
      created: newClients.length,
      updated: knownClients.length,
      errors,
    };
    await this.auditService.log({
      tenantId,
      userId,
      action: 'ACCOUNTING_CLIENTS_IMPORTED',
      entity: 'AccountingClient',
      payload: { ...result, errors: errors.length },
    });
    return result;
  }

  private collectValidClients(
    rows: Awaited<ReturnType<typeof readAccountingClientSheet>>,
  ) {
    const clients: ImportedAccountingClient[] = [];
    const errors: ImportRowError[] = [];
    const firstRowByPhone = new Map<string, number>();

    for (const { rowNumber, values } of rows) {
      const mapped = mapAccountingSheetRow(values);
      if ('error' in mapped) {
        errors.push({ row: rowNumber, message: mapped.error });
        continue;
      }
      const firstRow = firstRowByPhone.get(mapped.client.phone);
      if (firstRow) {
        errors.push({
          row: rowNumber,
          message: `Teléfono repetido (ya está en la fila ${firstRow})`,
        });
        continue;
      }
      firstRowByPhone.set(mapped.client.phone, rowNumber);
      clients.push(mapped.client);
    }
    return { clients, errors };
  }
}
