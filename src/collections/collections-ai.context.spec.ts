import {
  COLLECTIONS_AI_PROTOCOL,
  VISIT_NOT_REGISTERED_REPLY,
  buildCollectionsAiInputs,
  buildCollectionsStatementContext,
  formatStatementDate,
  resolveCollectionsTurn,
} from './collections-ai.context';
import type { CollectionDebtorDetail } from './collection-statement.loader';

const company = {
  businessName: 'Distribuidora del Sur SRL',
  tradeName: null,
  phone: null,
  email: null,
  address: 'JUJUY 1315, MAR DEL PLATA (CP 7600)',
  syncedAt: '2026-12-29T03:30:00.000Z',
};

const invoice = {
  voucherType: 'FAC',
  voucherNumber: 'A0003-00012345',
  issuedAt: '2026-11-01T00:00:00.000Z',
  dueAt: '2026-11-15T00:00:00.000Z',
  amount: 250000,
  paidAmount: 50000,
  pendingAmount: 200000,
  status: 'PEN',
  items: [
    {
      code: 'TON-N',
      description: 'Tóner negro',
      quantity: 2,
      unitPrice: 125000,
      discountPercent: 0,
      netAmount: 250000,
    },
  ],
};

const statement: CollectionDebtorDetail = {
  clientCode: 'C0101',
  businessName: 'Distribuidora del Sur SRL',
  cuit: '30-1',
  address: 'JUJUY 1315, MAR DEL PLATA (CP 7600)',
  totalBalance: 320000,
  companies: [
    {
      ...company,
      company: 'HC',
      balance: 200000,
      pendingTotal: 200000,
      daysOverdue: 42,
      invoices: [invoice],
    },
    {
      ...company,
      company: 'BK',
      balance: 120000,
      pendingTotal: 120000,
      daysOverdue: 95,
      invoices: [
        {
          ...invoice,
          voucherNumber: 'B0001-00000456',
          dueAt: '2026-09-25T00:00:00.000Z',
          amount: 120000,
          paidAmount: 0,
          pendingAmount: 120000,
          items: [],
        },
      ],
    },
  ],
};

const identified = { kind: 'identified' as const, statement };
// Lunes 28/12/2026, 10:00 en Argentina
const now = new Date('2026-12-28T13:00:00.000Z');
const normalize = (text: string) => text.replace(/\s/g, ' ');

describe('buildCollectionsStatementContext', () => {
  it('informa un único saldo y los comprobantes juntos, sin separar HC y BK', () => {
    const context = normalize(
      buildCollectionsStatementContext(identified, now),
    );

    expect(context).toContain('Saldo total pendiente: $ 320.000,00');
    expect(context).toContain('Atraso de la factura más antigua: 95 días');
    expect(context).toContain(
      'Domicilio fiscal: JUJUY 1315, MAR DEL PLATA (CP 7600)',
    );
    expect(context).not.toMatch(/\bHC\b|\bBK\b/);
    // Del vencimiento más antiguo al más reciente, sin importar la empresa
    expect(context.indexOf('B0001-00000456')).toBeLessThan(
      context.indexOf('A0003-00012345'),
    );
    expect(context).toContain(
      'FAC A0003-00012345 | emitido 01/11/2026 | vence 15/11/2026',
    );
    expect(context).toContain('Tóner negro (TON-N) x 2');
  });

  it('da el horario de cobro, los próximos días hábiles y la visita ya programada', () => {
    const context = normalize(
      buildCollectionsStatementContext(
        {
          ...identified,
          scheduledVisit: {
            scheduledDate: '2026-12-30',
            timeFrom: '09:00',
            timeTo: '12:00',
            address: 'JUJUY 1315',
            paymentMethod: 'CASH',
            amount: 320000,
          },
        },
        now,
      ),
    );

    expect(context).toContain('lunes a viernes de 08:00 a 18:00');
    expect(context).toContain(
      'lunes 28/12/2026 (2026-12-28), martes 29/12/2026',
    );
    expect(context).not.toContain('sábado');
    expect(context).toContain(
      'Visita ya programada: 30/12/2026 de 09:00 a 12:00 en JUJUY 1315, pago en efectivo por $ 320.000,00',
    );
  });

  it('marca los saldos a favor y las notas de débito sumadas a una factura', () => {
    const withCredits: CollectionDebtorDetail = {
      ...statement,
      companies: [
        {
          ...statement.companies[0],
          invoices: [
            {
              ...invoice,
              amount: 279411.26,
              paidAmount: 0,
              pendingAmount: 459204.95,
              items: [],
            },
            {
              ...invoice,
              voucherNumber: 'A0008-00041117',
              amount: 350000,
              paidAmount: 435686,
              pendingAmount: -85686,
              items: [],
            },
          ],
        },
      ],
    };

    const context = normalize(
      buildCollectionsStatementContext(
        { kind: 'identified', statement: withCredits },
        now,
      ),
    );

    expect(context).toContain(
      'notas de débito $ 179.793,69 | pendiente $ 459.204,95',
    );
    expect(context).toContain(
      'SALDO A FAVOR del cliente: FAC A0008-00041117 | emitido 01/11/2026 | importe $ 350.000,00 | a favor $ 85.686,00 (ya descontado del saldo)',
    );
  });

  it('sin identificar o sin datos sincronizados no da información de deuda', () => {
    expect(
      buildCollectionsStatementContext({ kind: 'unidentified' }),
    ).toContain('Contacto NO identificado');
    expect(buildCollectionsStatementContext({ kind: 'unavailable' })).toContain(
      'No informes datos de deuda',
    );
    expect(
      buildCollectionsStatementContext({
        kind: 'no-debt',
        businessName: 'Papelera SA',
      }),
    ).toContain('No registra saldo pendiente');
  });

  it('limita la cantidad de facturas que lee la IA', () => {
    const many: CollectionDebtorDetail = {
      ...statement,
      companies: [
        {
          ...statement.companies[0],
          invoices: Array.from({ length: 45 }, (_, index) => ({
            ...invoice,
            voucherNumber: `N-${index}`,
          })),
        },
      ],
    };

    expect(
      buildCollectionsStatementContext(
        { kind: 'identified', statement: many },
        now,
      ),
    ).toContain('y 5 facturas más');
  });
});

describe('resolveCollectionsTurn', () => {
  const visitLine = (overrides: Record<string, unknown> = {}) =>
    `COLLECTION_VISIT_JSON:${JSON.stringify({
      date: '2026-12-30',
      timeFrom: '09:00',
      timeTo: '12:00',
      address: 'JUJUY 1315',
      contactName: 'Laura',
      contactPhone: '2235550000',
      paymentMethod: 'efectivo',
      amount: 320000,
      ...overrides,
    })}`;

  it('registra la visita confirmada y quita la marca del texto para el cliente', () => {
    const turn = resolveCollectionsTurn(
      `Listo, queda agendada la visita del miércoles 30/12 de 09:00 a 12:00.\n${visitLine()}`,
      identified,
      now,
    );

    expect(turn.replyText).toBe(
      'Listo, queda agendada la visita del miércoles 30/12 de 09:00 a 12:00.',
    );
    expect(turn.handoffReason).toBeNull();
    expect(turn.visit).toMatchObject({
      timeFrom: '09:00',
      timeTo: '12:00',
      contactName: 'Laura',
      paymentMethod: 'CASH',
      amount: 320000,
    });
    expect(turn.visit?.scheduledDate.toISOString()).toBe(
      '2026-12-30T00:00:00.000Z',
    );
  });

  it('si la visita no cumple las reglas no la confirma al cliente: deriva con el motivo', () => {
    const weekend = resolveCollectionsTurn(
      `Agendado para el sábado.\n${visitLine({ date: '2027-01-02' })}`,
      identified,
      now,
    );
    expect(weekend).toEqual({
      replyText: VISIT_NOT_REGISTERED_REPLY,
      handoffReason:
        'La visita de cobro cae fuera de los días de cobro (lunes a viernes)',
      visit: null,
    });

    const tooMuch = resolveCollectionsTurn(
      visitLine({ amount: 999999 }),
      identified,
      now,
    );
    expect(tooMuch.handoffReason).toBe(
      'El monto a cobrar supera el saldo pendiente del cliente',
    );
  });

  it('nunca registra visitas de un contacto no identificado', () => {
    const turn = resolveCollectionsTurn(
      `Agendado.\n${visitLine()}`,
      { kind: 'unidentified' },
      now,
    );

    expect(turn.visit).toBeNull();
    expect(turn.replyText).toBe(VISIT_NOT_REGISTERED_REPLY);
    expect(turn.handoffReason).toContain('no identificado');
  });

  it('sin marca de visita se comporta como antes (respuesta y derivación)', () => {
    expect(
      resolveCollectionsTurn(
        'Gracias, lo derivo.\nHANDOFF_JSON:{"reason":"Dice que ya pagó"}',
        identified,
        now,
      ),
    ).toEqual({
      replyText: 'Gracias, lo derivo.',
      handoffReason: 'Dice que ya pagó',
      visit: null,
    });
  });
});

describe('formatStatementDate', () => {
  it('no corre la fecha de Tango por la zona horaria', () => {
    expect(formatStatementDate('2026-11-01T00:00:00.000Z')).toBe('01/11/2026');
    expect(formatStatementDate(null)).toBe('sin fecha');
  });
});

describe('buildCollectionsAiInputs', () => {
  it('usa la directiva recomendada si la línea no tiene una propia', () => {
    const inputs = buildCollectionsAiInputs({ name: 'HelpCopies' }, '  ', {
      kind: 'unidentified',
    });

    expect(inputs.ai.aiSystemPrompt).toContain(
      'Sos el asistente de Cobranzas de "HelpCopies"',
    );
    expect(inputs.protocol).toBe(COLLECTIONS_AI_PROTOCOL);
    expect(inputs.protocol).toContain('NUNCA menciones "HC", "BK"');
    expect(inputs.protocol).toContain('COLLECTION_VISIT_JSON:');
    expect(inputs.moduleContext).toContain('Contacto NO identificado');
  });

  it('respeta la directiva propia de la línea', () => {
    const inputs = buildCollectionsAiInputs(
      { name: 'HelpCopies' },
      'Directiva propia',
      { kind: 'unidentified' },
    );

    expect(inputs.ai.aiSystemPrompt).toBe('Directiva propia');
  });
});
