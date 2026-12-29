import {
  buildDebtorRows,
  formatFiscalAddress,
  mapErpStatement,
} from './account-statement.mapper';

describe('mapErpStatement', () => {
  const invoice = {
    tipoComprobante: 'fac',
    numeroComprobante: 'A0001-00000123',
    fechaEmision: '2026-11-01T00:00:00.000Z',
    fechaVencimiento: '2026-11-15T00:00:00.000Z',
    importeTotal: 1000,
    importeCancelado: 400,
    saldoPendiente: 600,
    estado: '***',
    items: [
      {
        codigoArticulo: 'TON-01',
        descripcion: ' Tóner negro ',
        cantidad: 2,
        precioUnitario: 500,
        porcentajeDescuento: 0,
        importeNeto: 1000,
      },
    ],
  };

  it('arma el estado de cuenta con las facturas pendientes y sus ítems', () => {
    const account = mapErpStatement({
      codigoCliente: ' 00 12 ',
      razonSocial: 'Papelera SA',
      nombreFantasia: 'Papelera',
      cuit: '30-1',
      saldoCC: '650.456',
      facturas: [
        invoice,
        { ...invoice, numeroComprobante: 'A0001-00000124', saldoPendiente: 0 },
      ],
    } as never);

    expect(account).toMatchObject({
      clientCode: '0012',
      businessName: 'Papelera SA',
      tradeName: 'Papelera',
      balance: 650.46,
      pendingTotal: 600,
      oldestDueAt: new Date('2026-11-15T00:00:00.000Z'),
    });
    expect(account?.invoices).toHaveLength(1);
    expect(account?.invoices[0]).toMatchObject({
      voucherType: 'FAC',
      pendingAmount: 600,
      items: [{ code: 'TON-01', description: 'Tóner negro', quantity: 2 }],
    });
  });

  it('guarda los saldos a favor, que descuentan del total pero no cuentan para el atraso', () => {
    const account = mapErpStatement({
      codigoCliente: '012199',
      saldoCC: 163814,
      facturas: [
        {
          ...invoice,
          numeroComprobante: 'A0008-00041117',
          fechaVencimiento: '2026-08-14T00:00:00.000Z',
          importeTotal: 350000,
          importeCancelado: 435686,
          saldoPendiente: -85686,
          estado: 'PAG',
        },
        {
          ...invoice,
          numeroComprobante: 'A0008-00042741',
          fechaVencimiento: '2026-12-20T00:00:00.000Z',
          importeTotal: 249500,
          importeCancelado: 0,
          saldoPendiente: 249500,
          estado: 'PEN',
        },
      ],
    });

    expect(account?.invoices.map((item) => item.pendingAmount)).toEqual([
      -85686, 249500,
    ]);
    expect(account?.pendingTotal).toBe(163814);
    expect(account?.oldestDueAt).toEqual(new Date('2026-12-20T00:00:00.000Z'));
  });

  it('descarta clientes sin código y usa un nombre de respaldo', () => {
    expect(mapErpStatement({ codigoCliente: '  ' })).toBeNull();
    expect(
      mapErpStatement({ codigoCliente: 'X9', saldoCC: 10 })?.businessName,
    ).toBe('Cliente X9');
  });
});

describe('buildDebtorRows', () => {
  const now = new Date('2026-12-28T12:00:00.000Z');

  it('separa la deuda de HC y BK de un mismo cliente y ordena por deuda total', () => {
    const rows = buildDebtorRows(
      [
        {
          company: 'BK',
          clientCode: 'C1',
          businessName: 'Nombre viejo',
          cuit: null,
          balance: 300,
          oldestDueAt: new Date('2026-12-18T12:00:00.000Z'),
          invoicesCount: 1,
        },
        {
          company: 'HC',
          clientCode: 'C1',
          businessName: 'Papelera SA',
          cuit: '30-1',
          balance: 100.1,
          oldestDueAt: new Date('2026-12-26T12:00:00.000Z'),
          invoicesCount: 2,
        },
        {
          company: 'HC',
          clientCode: 'C2',
          businessName: 'Otro',
          cuit: null,
          balance: 50,
          oldestDueAt: null,
          invoicesCount: 1,
        },
      ],
      now,
    );

    expect(rows.map((row) => row.clientCode)).toEqual(['C1', 'C2']);
    expect(rows[0]).toMatchObject({
      businessName: 'Papelera SA',
      cuit: '30-1',
      hc: { balance: 100.1, invoicesCount: 2 },
      bk: { balance: 300, invoicesCount: 1 },
      totalBalance: 400.1,
      invoicesCount: 3,
      daysOverdue: 10,
    });
    expect(rows[1]).toMatchObject({ bk: null, daysOverdue: 0 });
  });
});

describe('formatFiscalAddress', () => {
  it('arma el domicilio fiscal en una línea y tolera datos faltantes', () => {
    expect(
      formatFiscalAddress({
        domicilio: ' JUJUY 1315 ',
        localidad: 'MAR DEL PLATA',
        codigoPostal: '7600',
      }),
    ).toBe('JUJUY 1315, MAR DEL PLATA (CP 7600)');
    expect(formatFiscalAddress({ localidad: 'BALCARCE' })).toBe('BALCARCE');
    expect(formatFiscalAddress({ codigoPostal: '7600' })).toBeNull();
  });
});
