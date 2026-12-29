import {
  COLLECTIONS_AI_PROTOCOL,
  buildCollectionsAiInputs,
  buildCollectionsStatementContext,
  formatStatementDate,
} from './collections-ai.context';
import type { CollectionDebtorDetail } from './collection-statement.loader';

const statement: CollectionDebtorDetail = {
  clientCode: 'C0101',
  businessName: 'Distribuidora del Sur SRL',
  cuit: '30-1',
  totalBalance: 482300,
  companies: [
    {
      company: 'HC',
      businessName: 'Distribuidora del Sur SRL',
      tradeName: null,
      phone: null,
      email: null,
      balance: 362300,
      pendingTotal: 362300,
      daysOverdue: 42,
      syncedAt: '2026-12-29T03:30:00.000Z',
      invoices: [
        {
          voucherType: 'FAC',
          voucherNumber: 'A0003-00012345',
          issuedAt: '2026-11-01T00:00:00.000Z',
          dueAt: '2026-11-15T00:00:00.000Z',
          amount: 250000,
          paidAmount: 50000,
          pendingAmount: 200000,
          status: '***',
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
        },
      ],
    },
    {
      company: 'BK',
      businessName: 'Distribuidora del Sur SRL',
      tradeName: null,
      phone: null,
      email: null,
      balance: 120000,
      pendingTotal: 0,
      daysOverdue: 0,
      syncedAt: '2026-12-29T03:30:00.000Z',
      invoices: [],
    },
  ],
};

const normalize = (text: string) => text.replace(/\s/g, ' ');

describe('buildCollectionsStatementContext', () => {
  it('describe la deuda de HC y BK con facturas, vencimientos e ítems', () => {
    const context = normalize(
      buildCollectionsStatementContext({ kind: 'identified', statement }),
    );

    expect(context).toContain('Saldo total pendiente: $ 482.300,00');
    expect(context).toContain(
      'Empresa HC — saldo $ 362.300,00 (actualizado 29/12/2026, 00:30)',
    );
    expect(context).toContain('Empresa BK — saldo $ 120.000,00');
    expect(context).toContain(
      'FAC A0003-00012345 | emitido 01/11/2026 | vence 15/11/2026',
    );
    expect(context).toContain('pendiente $ 200.000,00');
    expect(context).toContain('Tóner negro (TON-N) x 2');
    expect(context).toContain('Atraso de la factura más antigua: 42 días');
    expect(context).toContain('Sin facturas pendientes en el detalle');
  });

  it('marca los saldos a favor y las notas de débito sumadas a una factura', () => {
    const hc = statement.companies[0];
    const withCredits: CollectionDebtorDetail = {
      ...statement,
      companies: [
        {
          ...hc,
          invoices: [
            {
              ...hc.invoices[0],
              amount: 279411.26,
              paidAmount: 0,
              pendingAmount: 459204.95,
              items: [],
            },
            {
              ...hc.invoices[0],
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
      buildCollectionsStatementContext({
        kind: 'identified',
        statement: withCredits,
      }),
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
    const many = {
      ...statement,
      companies: [
        {
          ...statement.companies[0],
          invoices: Array.from({ length: 45 }, (_, index) => ({
            ...statement.companies[0].invoices[0],
            voucherNumber: `N-${index}`,
          })),
        },
      ],
    };

    expect(
      buildCollectionsStatementContext({ kind: 'identified', statement: many }),
    ).toContain('y 5 facturas más');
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
