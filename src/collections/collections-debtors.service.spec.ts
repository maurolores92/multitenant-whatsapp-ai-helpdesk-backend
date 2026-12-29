import { NotFoundException } from '@nestjs/common';
import { CollectionsDebtorsService } from './collections-debtors.service';

const now = new Date('2026-12-28T12:00:00.000Z');

const buildService = () => {
  const prisma = {
    collectionAccount: { findMany: jest.fn() },
    collectionSyncState: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return {
    service: new CollectionsDebtorsService(prisma as never),
    prisma,
  };
};

describe('CollectionsDebtorsService', () => {
  it('lista los clientes del tenant con los totales de HC y BK separados', async () => {
    const { service, prisma } = buildService();
    prisma.collectionAccount.findMany.mockResolvedValue([
      {
        company: 'HC',
        clientCode: 'C1',
        businessName: 'Papelera SA',
        cuit: null,
        balance: 100,
        oldestDueAt: null,
        _count: { invoices: 1 },
      },
      {
        company: 'BK',
        clientCode: 'C1',
        businessName: 'Papelera SA',
        cuit: null,
        balance: 50.25,
        oldestDueAt: null,
        _count: { invoices: 2 },
      },
    ]);
    prisma.collectionSyncState.findMany.mockResolvedValue([
      { company: 'BK', lastSuccessAt: now },
    ]);

    const result = await service.list('tenant-1', now);

    expect(prisma.collectionAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 'tenant-1' } }),
    );
    expect(result.total).toBe(1);
    expect(result.totals).toEqual({ hc: 100, bk: 50.25, total: 150.25 });
    expect(result.syncedAt).toEqual({ hc: null, bk: now.toISOString() });
    expect(result.items[0]).toMatchObject({
      hc: { balance: 100 },
      bk: { balance: 50.25 },
      invoicesCount: 3,
    });
  });

  it('el detalle solo busca dentro del tenant y avisa si el cliente no debe', async () => {
    const { service, prisma } = buildService();
    prisma.collectionAccount.findMany.mockResolvedValue([]);

    await expect(
      service.detail('tenant-1', ' C9 ', now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.collectionAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', clientCode: 'C9' },
      }),
    );
  });

  it('el estado de sincronización siempre informa HC y BK', async () => {
    const { service } = buildService();

    const status = await service.syncStatus('tenant-1');

    expect(status.map((state) => state.company)).toEqual(['HC', 'BK']);
    expect(status[0]).toMatchObject({ lastSuccessAt: null, accountsCount: 0 });
  });
});
