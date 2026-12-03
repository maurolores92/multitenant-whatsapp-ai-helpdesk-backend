import { Workbook } from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AccountingClientsImportService } from './accounting-clients-import.service';

const HEADER = [
  'Telefono',
  'Nombre',
  'Respondio',
  'Fecha_Respuesta',
  'Ultimo_Envio',
  'Envios_Count',
];

const buildExcel = async (rows: unknown[][]): Promise<Buffer> => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Hoja1');
  [HEADER, ...rows].forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
};

describe('AccountingClientsImportService', () => {
  const buildService = (existing: Array<{ id: string; phone: string }>) => {
    const prisma = {
      $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
      accountingClient: {
        findMany: jest.fn().mockResolvedValue(existing),
        createMany: jest.fn((args: unknown) => args),
        update: jest.fn((args: unknown) => args),
      },
    };
    const audit = { log: jest.fn() };
    const service = new AccountingClientsImportService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
    return { prisma, audit, service };
  };

  it('debe crear los nuevos, actualizar solo el nombre de los existentes y reportar errores', async () => {
    const { prisma, audit, service } = buildService([
      { id: 'existing-1', phone: '+5492266539219' },
    ]);
    const buffer = await buildExcel([
      [
        5492235383909,
        'Golosinas Orfei',
        'SI',
        '01/12/2026 13:23',
        '02/12/2026 9:00',
        2,
      ],
      [5492266539219, 'Faberi (nuevo nombre)', 'NO', ' ', '03/12/2026 9:02', 4],
      [5492235383909, 'Duplicado', 'SI', ' ', ' ', 0],
      ['123', 'Teléfono malo', 'SI', ' ', ' ', 0],
    ]);

    const result = await service.importFromExcel('tenant-1', buffer, 'user-1');

    expect(result).toEqual({
      totalRows: 4,
      created: 1,
      updated: 1,
      errors: [
        { row: 4, message: 'Teléfono repetido (ya está en la fila 2)' },
        { row: 5, message: 'Teléfono inválido: "123"' },
      ],
    });
    expect(prisma.accountingClient.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          tenantId: 'tenant-1',
          phone: '+5492235383909',
          aiMessageCount: 2,
        }),
      ],
      skipDuplicates: true,
    });
    expect(prisma.accountingClient.update).toHaveBeenCalledWith({
      where: { id: 'existing-1' },
      data: { name: 'Faberi (nuevo nombre)' },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCOUNTING_CLIENTS_IMPORTED' }),
    );
  });
});
