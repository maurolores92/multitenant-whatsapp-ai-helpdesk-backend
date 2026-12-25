import {
  AccountingPagesService,
  lastMonthKeys,
} from './accounting-pages.service';

const NOW = new Date('2026-12-15T15:00:00Z');

describe('lastMonthKeys', () => {
  it('devuelve los meses de más viejo a más nuevo cruzando el año', () => {
    expect(lastMonthKeys('2027-02', 4)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });
});

describe('AccountingPagesService', () => {
  const buildService = () => {
    const prisma = {
      accountingCounterReading: { findMany: jest.fn() },
      accountingClient: { findMany: jest.fn() },
    };
    return { service: new AccountingPagesService(prisma as never), prisma };
  };

  it('calcula las páginas por mes y nombra a los clientes que más imprimieron', async () => {
    const { service, prisma } = buildService();
    prisma.accountingCounterReading.findMany.mockResolvedValue([
      {
        clientId: 'a',
        cycleMonth: '2026-11',
        value: 1000,
        createdAt: new Date('2026-11-20'),
      },
      {
        clientId: 'a',
        cycleMonth: '2026-12',
        value: 1800,
        createdAt: new Date('2026-12-10'),
      },
    ]);
    prisma.accountingClient.findMany.mockResolvedValue([
      { id: 'a', name: 'Estudio Pérez', phone: '+5491100000000' },
    ]);

    const { pages } = await service.getPages(
      'tenant-1',
      { role: 'SUPER_ADMIN' },
      NOW,
    );

    const [query] = prisma.accountingCounterReading.findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(query.where).toMatchObject({
      tenantId: 'tenant-1',
      status: 'CONFIRMED',
      cycleMonth: { in: lastMonthKeys('2026-12', 7) },
    });
    expect(pages?.currentMonth).toBe('2026-12');
    expect(pages?.months).toHaveLength(6);
    expect(pages?.months.at(-1)).toEqual({
      month: '2026-12',
      pages: 800,
      clients: 1,
    });
    expect(pages?.top).toEqual([
      {
        clientId: 'a',
        pages: 800,
        previousPages: null,
        name: 'Estudio Pérez',
        phone: '+5491100000000',
      },
    ]);
  });

  it('sin el permiso de Clientes Contadores no consulta nada', async () => {
    const { service, prisma } = buildService();

    const result = await service.getPages(
      'tenant-1',
      { role: 'OPERATOR', permissions: [] },
      NOW,
    );

    expect(result.pages).toBeNull();
    expect(prisma.accountingCounterReading.findMany).not.toHaveBeenCalled();
  });
});
