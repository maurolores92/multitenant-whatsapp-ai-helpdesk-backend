import { ConflictException } from '@nestjs/common';
import { CollectionsSyncService } from './collections-sync.service';

const statement = (code: string) => ({
  codigoCliente: code,
  razonSocial: `Cliente ${code}`,
  saldoCC: 100,
  facturas: [
    {
      tipoComprobante: 'FAC',
      numeroComprobante: `A-${code}`,
      fechaEmision: '2026-12-01T00:00:00.000Z',
      importeTotal: 100,
      importeCancelado: 0,
      saldoPendiente: 100,
      estado: 'PEN',
      items: [],
    },
  ],
});

const buildService = () => {
  const tx = {
    collectionAccount: {
      upsert: jest.fn().mockResolvedValue({ id: 'acc-1' }),
    },
    collectionInvoice: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    collectionSyncState: {
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
    },
    collectionAccount: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    whatsAppAgent: { findMany: jest.fn().mockResolvedValue([]) },
    collectionSyncSettings: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const client = { fetchAll: jest.fn() };
  const service = new CollectionsSyncService(
    prisma as never,
    audit as never,
    client as never,
  );
  return { service, prisma, tx, audit, client };
};

describe('CollectionsSyncService.runScheduledSync', () => {
  const ENV = process.env;
  beforeEach(() => {
    process.env = {
      ...ENV,
      ERP_BASE_URL: 'http://erp.test',
      ERP_SYNC_API_KEY: 'key',
    };
  });
  afterEach(() => {
    process.env = ENV;
  });

  // 10:00 en Argentina (UTC-3)
  const now = new Date('2026-12-29T13:00:00.000Z');

  it('sincroniza a cada empresa al llegar a su hora y la marca para no repetir en el día', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppAgent.findMany.mockResolvedValue([
      { tenantId: 't-default' },
      { tenantId: 't-tarde' },
      { tenantId: 't-apagada' },
      { tenantId: 't-hecha' },
    ]);
    prisma.collectionSyncSettings.findMany.mockResolvedValue([
      {
        tenantId: 't-tarde',
        autoSyncEnabled: true,
        syncTime: '18:00',
        lastAutoRunAt: null,
      },
      {
        tenantId: 't-apagada',
        autoSyncEnabled: false,
        syncTime: '00:30',
        lastAutoRunAt: null,
      },
      {
        tenantId: 't-hecha',
        autoSyncEnabled: true,
        syncTime: '09:00',
        lastAutoRunAt: new Date('2026-12-29T12:05:00.000Z'),
      },
    ]);
    const syncTenant = jest.spyOn(service, 'syncTenant').mockResolvedValue([]);

    await service.runScheduledSync(now);

    expect(syncTenant.mock.calls).toEqual([['t-default']]);
    expect(prisma.collectionSyncSettings.upsert).toHaveBeenCalledWith({
      where: { tenantId: 't-default' },
      create: { tenantId: 't-default', lastAutoRunAt: now },
      update: { lastAutoRunAt: now },
    });
  });
});

describe('CollectionsSyncService', () => {
  it('sincroniza HC y BK por separado y borra a quien ya no debe', async () => {
    const { service, prisma, tx, audit, client } = buildService();
    client.fetchAll.mockImplementation((company: string) =>
      Promise.resolve(company === 'HC' ? [statement('C1')] : []),
    );

    const results = await service.syncTenant('tenant-1', 'user-1');

    expect(results).toEqual([
      { company: 'HC', ok: true, accounts: 1 },
      { company: 'BK', ok: true, accounts: 0 },
    ]);
    expect(tx.collectionAccount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId_company_clientCode: {
            tenantId: 'tenant-1',
            company: 'HC',
            clientCode: 'C1',
          },
        },
      }),
    );
    expect(tx.collectionInvoice.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.collectionAccount.deleteMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        company: 'HC',
        clientCode: { notIn: ['C1'] },
      },
    });
    expect(prisma.collectionAccount.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', company: 'BK', clientCode: { notIn: [] } },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
        action: 'COLLECTIONS_ACCOUNT_STATEMENTS_SYNCED',
      }),
    );
  });

  it('si una empresa falla conserva sus datos y registra el error', async () => {
    const { service, prisma, client } = buildService();
    client.fetchAll.mockImplementation((company: string) =>
      company === 'BK'
        ? Promise.reject(new Error('timeout'))
        : Promise.resolve([statement('C1')]),
    );

    const results = await service.syncTenant('tenant-1');

    expect(results[1]).toEqual({
      company: 'BK',
      ok: false,
      accounts: 0,
      error: 'timeout',
    });
    expect(prisma.collectionAccount.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.collectionSyncState.update).toHaveBeenCalledWith({
      where: { tenantId_company: { tenantId: 'tenant-1', company: 'BK' } },
      data: { lastError: 'timeout' },
    });
  });

  it('no permite dos sincronizaciones a la vez de la misma empresa', async () => {
    const { service, client } = buildService();
    let release: (value: unknown[]) => void = () => undefined;
    client.fetchAll.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const first = service.syncTenant('tenant-1');
    expect(service.isRunning('tenant-1')).toBe(true);
    await expect(service.syncTenant('tenant-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    release([]);
    await first;
    expect(service.isRunning('tenant-1')).toBe(false);
  });
});
