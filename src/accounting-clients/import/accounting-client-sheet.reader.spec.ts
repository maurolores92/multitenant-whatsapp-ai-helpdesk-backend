import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { readAccountingClientSheet } from './accounting-client-sheet.reader';

const buildExcel = async (rows: unknown[][]): Promise<Buffer> => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Hoja1');
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
};

describe('readAccountingClientSheet', () => {
  it('debe leer el formato del listado de Contadores por encabezado', async () => {
    const buffer = await buildExcel([
      [
        'Telefono',
        'Nombre',
        'Respondio',
        'Fecha_Respuesta',
        'Ultimo_Envio',
        'Envios_Count',
      ],
      [
        5492235383909,
        'Golosinas Orfei',
        'SI',
        '01/12/2026 13:23',
        '02/12/2026 9:00',
        2,
      ],
      [5492266539219, 'Faberi', 'NO', ' ', '03/12/2026 9:02', 4],
      [],
    ]);

    const rows = await readAccountingClientSheet(buffer);

    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({
      rowNumber: 3,
      values: {
        phone: 5492266539219,
        name: 'Faberi',
        replied: 'NO',
        replyDate: ' ',
        lastSentAt: '03/12/2026 9:02',
        sentCount: 4,
      },
    });
  });

  it('debe rechazar un Excel sin la columna Telefono', async () => {
    const buffer = await buildExcel([['Nombre'], ['Faberi']]);

    const act = readAccountingClientSheet(buffer);

    await expect(act).rejects.toThrow(BadRequestException);
  });

  it('debe rechazar un archivo que no es Excel', async () => {
    const act = readAccountingClientSheet(Buffer.from('no soy un excel'));

    await expect(act).rejects.toThrow(
      'El archivo no es un Excel (.xlsx) válido',
    );
  });
});
