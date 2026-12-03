import { AccountingReplyOrigin } from '@prisma/client';
import {
  mapAccountingSheetRow,
  normalizeHeader,
} from './accounting-client-row.mapper';

describe('mapAccountingSheetRow', () => {
  it('debe mapear una fila que respondió', () => {
    const row = {
      phone: 5492235383909,
      name: 'Golosinas Orfei',
      replied: 'SI',
      replyDate: '01/12/2026 13:23',
      lastSentAt: '02/12/2026 9:00',
      sentCount: 2,
    };

    const result = mapAccountingSheetRow(row);

    expect(result).toEqual({
      client: {
        phone: '+5492235383909',
        name: 'Golosinas Orfei',
        hasReplied: true,
        replyOrigin: AccountingReplyOrigin.IMPORT,
        lastReplyAt: new Date('2026-12-01T16:23:00.000Z'),
        lastAiMessageAt: new Date('2026-12-02T12:00:00.000Z'),
        aiMessageCount: 2,
        unansweredCount: 0,
      },
    });
  });

  it('debe contar como insistencias pendientes los envíos de quien no respondió', () => {
    const row = {
      phone: '5492266539219',
      name: 'Faberi',
      replied: 'NO',
      replyDate: ' ',
      lastSentAt: '03/12/2026 9:02',
      sentCount: 4,
    };

    const result = mapAccountingSheetRow(row);

    expect(result).toMatchObject({
      client: { hasReplied: false, lastReplyAt: null, unansweredCount: 4 },
    });
  });

  it('debe aceptar filas sin envíos (Ultimo_Envio vacío y Envios_Count 0)', () => {
    const row = {
      phone: '5492234363786',
      name: 'Gerke',
      replied: 'SI',
      replyDate: '01/12/2026 8:11',
      lastSentAt: ' ',
      sentCount: 0,
    };

    const result = mapAccountingSheetRow(row);

    expect(result).toMatchObject({
      client: { lastAiMessageAt: null, aiMessageCount: 0 },
    });
  });

  it('debe informar errores legibles por fila', () => {
    const rows = [
      { phone: '123', name: 'X' },
      { phone: '5492235383909', name: '' },
      { phone: '5492235383909', name: 'X', replied: 'TAL VEZ' },
      { phone: '5492235383909', name: 'X', replied: 'SI', sentCount: 'dos' },
    ];

    const result = rows.map(mapAccountingSheetRow);

    expect(result.map((r) => ('error' in r ? r.error : null))).toEqual([
      'Teléfono inválido: "123"',
      'Falta el nombre',
      '"Respondio" debe ser SI o NO (vino "TAL VEZ")',
      '"Envios_Count" debe ser un número (vino "dos")',
    ]);
  });
});

describe('normalizeHeader', () => {
  it('debe comparar encabezados sin acentos, mayúsculas ni espacios', () => {
    const result = ['Teléfono ', 'Fecha_Respuesta', 'Envios Count'].map(
      normalizeHeader,
    );

    expect(result).toEqual(['telefono', 'fecha_respuesta', 'envios_count']);
  });
});
