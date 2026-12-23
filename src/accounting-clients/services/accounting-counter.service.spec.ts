import { NotFoundException } from '@nestjs/common';
import { AccountingCounterSource } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { readArgentinaClock } from '../../accounting-outreach/argentina-clock';
import { AccountingCounterService } from './accounting-counter.service';

const currentCycle = readArgentinaClock(new Date()).monthKey;

const buildService = (
  client: unknown,
  options: { reading?: unknown; remaining?: unknown[] } = {},
) => {
  const prisma = {
    accountingClient: {
      findFirst: jest.fn().mockResolvedValue(client),
      update: jest.fn(),
    },
    accountingCounterReading: {
      createMany: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(options.reading ?? null),
      findMany: jest.fn().mockResolvedValue(options.remaining ?? []),
      delete: jest.fn(),
      update: jest.fn(),
    },
    message: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const audit = { log: jest.fn() };
  const service = new AccountingCounterService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { prisma, audit, service };
};

describe('AccountingCounterService', () => {
  it('debe guardar los contadores del mes y marcar que ya llegó el contador', async () => {
    const { prisma, service } = buildService({
      id: 'c-1',
      counterReceivedAt: null,
    });

    await service.addCounters({
      tenantId: 'tenant-1',
      clientId: 'c-1',
      values: [45320, 12004],
      source: AccountingCounterSource.WHATSAPP,
    });

    const [[createArgs]] = prisma.accountingCounterReading.createMany.mock
      .calls as [[{ data: { value: number; cycleMonth: string }[] }]];
    expect(createArgs.data.map((d) => d.value)).toEqual([45320, 12004]);
    expect(createArgs.data[0].cycleMonth).toBe(currentCycle);
    const [[updateArgs]] = prisma.accountingClient.update.mock.calls as [
      [{ data: { counterReceivedAt: Date; pendingMediaAt: null } }],
    ];
    expect(updateArgs.data.counterReceivedAt).toBeInstanceOf(Date);
    expect(updateArgs.data.pendingMediaAt).toBeNull();
  });

  it('no debe cambiar la fecha del primer contador si ya había uno, pero sí dar por revisada la foto', async () => {
    const { prisma, service } = buildService({
      id: 'c-1',
      counterReceivedAt: new Date('2026-12-02T12:00:00Z'),
    });

    await service.addCounters({
      tenantId: 'tenant-1',
      clientId: 'c-1',
      values: [850],
      source: AccountingCounterSource.OPERATOR,
      userId: 'user-1',
    });

    expect(prisma.accountingClient.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: { pendingMediaAt: null },
    });
  });

  it('debe volver a escribirle al cliente si se borra el único contador del mes', async () => {
    const { prisma, service } = buildService(
      { id: 'c-1', counterReceivedAt: new Date() },
      {
        reading: { id: 'r-1', value: 45320, cycleMonth: currentCycle },
        remaining: [],
      },
    );

    await service.removeCounter('tenant-1', 'c-1', 'r-1', 'user-1');

    expect(prisma.accountingCounterReading.delete).toHaveBeenCalledWith({
      where: { id: 'r-1' },
    });
    expect(prisma.accountingClient.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: { counterReceivedAt: null },
    });
  });

  it('un contador por revisar no corta los envíos del mes', async () => {
    const { prisma, service } = buildService({
      id: 'c-1',
      counterReceivedAt: null,
    });

    await service.addCounters({
      tenantId: 'tenant-1',
      clientId: 'c-1',
      values: [4532],
      source: AccountingCounterSource.WHATSAPP,
      reviewReason: 'Es menor que el contador anterior',
    });

    const [[createArgs]] = prisma.accountingCounterReading.createMany.mock
      .calls as [[{ data: { status: string; reviewReason: string }[] }]];
    expect(createArgs.data[0].status).toBe('PENDING_REVIEW');
    expect(prisma.accountingClient.update).not.toHaveBeenCalled();
  });

  it('al confirmar un contador por revisar deja de escribirle al cliente', async () => {
    const { prisma, service } = buildService(
      { id: 'c-1', counterReceivedAt: null },
      {
        reading: {
          id: 'r-1',
          value: 45320,
          cycleMonth: currentCycle,
          createdByUserId: null,
        },
      },
    );

    await service.confirmCounter('tenant-1', 'c-1', 'r-1', 'user-1');

    expect(prisma.accountingCounterReading.update).toHaveBeenCalledWith({
      where: { id: 'r-1' },
      data: {
        status: 'CONFIRMED',
        reviewReason: null,
        createdByUserId: 'user-1',
      },
    });
    const [[updateArgs]] = prisma.accountingClient.update.mock.calls as [
      [{ data: { counterReceivedAt: Date } }],
    ];
    expect(updateArgs.data.counterReceivedAt).toBeInstanceOf(Date);
  });

  it('si solo quedan contadores por revisar, el cliente vuelve a recibir mensajes', async () => {
    const { prisma, service } = buildService(
      { id: 'c-1', counterReceivedAt: new Date() },
      {
        reading: { id: 'r-1', value: 45320, cycleMonth: currentCycle },
        remaining: [{ id: 'r-2', status: 'PENDING_REVIEW' }],
      },
    );

    await service.removeCounter('tenant-1', 'c-1', 'r-1');

    expect(prisma.accountingClient.update).toHaveBeenCalledWith({
      where: { id: 'c-1' },
      data: { counterReceivedAt: null },
    });
  });

  it('busca los contadores confirmados del último mes que los tiene', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T15:00:00Z'));
    const { prisma, service } = buildService({ id: 'c-1' });
    prisma.accountingCounterReading.findFirst.mockResolvedValue({
      cycleMonth: '2026-10',
    });
    prisma.accountingCounterReading.findMany.mockResolvedValue([
      { value: 1000 },
      { value: 98000 },
    ]);

    const previous = await service.findPreviousCounters('tenant-1', 'c-1');
    jest.useRealTimers();

    expect(previous).toEqual({ values: [1000, 98000], monthsAgo: 2 });
  });

  it('lista los últimos mensajes del cliente en la línea de Contadores de su compañía', async () => {
    const { prisma, service } = buildService({ phone: '+5492266539219' });

    await service.listMessages('tenant-1', 'c-1');

    const [[args]] = prisma.message.findMany.mock.calls as [
      [
        {
          where: {
            tenantId: string;
            senderType: string;
            conversation: object;
          };
          take: number;
        },
      ],
    ];
    expect(args.where.tenantId).toBe('tenant-1');
    expect(args.where.senderType).toBe('CUSTOMER');
    expect(args.where.conversation).toEqual({
      tenantId: 'tenant-1',
      customer: { phone: '+5492266539219' },
      agent: { area: 'ACCOUNTING' },
    });
    expect(args.take).toBe(20);
  });

  it('no debe tocar clientes de otra compañía', async () => {
    const { prisma, service } = buildService(null);

    const act = service.addCounters({
      tenantId: 'tenant-1',
      clientId: 'c-otro',
      values: [45320],
      source: AccountingCounterSource.OPERATOR,
    });

    await expect(act).rejects.toThrow(NotFoundException);
    expect(prisma.accountingCounterReading.createMany).not.toHaveBeenCalled();
  });
});
