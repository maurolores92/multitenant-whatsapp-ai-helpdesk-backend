import { SenderType, TicketCategory } from '@prisma/client';
import { TechnicalPerformanceService } from './technical-performance.service';

const RANGE = {
  period: 'month' as const,
  from: new Date('2026-12-01T03:00:00Z'),
  to: new Date('2026-12-16T03:00:00Z'),
  previousFrom: new Date('2026-11-01T03:00:00Z'),
  previousTo: new Date('2026-11-16T03:00:00Z'),
};
interface TicketQuery {
  where: { category: TicketCategory; OR: [{ resolvedAt: { gte: Date } }] };
}
const at = (iso: string) => new Date(`${iso}-03:00`);

const buildService = () => {
  const prisma = {
    conversation: { findMany: jest.fn().mockResolvedValue([]) },
    vipContact: { findMany: jest.fn().mockResolvedValue([]) },
    ticket: { findMany: jest.fn().mockResolvedValue([]) },
    conversationHandoff: { findMany: jest.fn().mockResolvedValue([]) },
    companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const savingsSettings = {
    getEffective: jest
      .fn()
      .mockResolvedValue({ workStartMinutes: 480, workEndMinutes: 1080 }),
  };
  const service = new TechnicalPerformanceService(
    prisma as never,
    savingsSettings as never,
  );
  return { service, prisma };
};

describe('TechnicalPerformanceService', () => {
  it('mide tiempos y demanda con las conversaciones del período, y la resolución por tipo de ticket', async () => {
    const { service, prisma } = buildService();
    prisma.conversation.findMany.mockResolvedValueOnce([
      {
        id: 'c1',
        messages: [
          {
            senderType: SenderType.CUSTOMER,
            createdAt: at('2026-12-15T10:00:00'),
          },
          { senderType: SenderType.BOT, createdAt: at('2026-12-15T10:00:30') },
        ],
      },
    ]);
    // Derivada el viernes a las 17:55 y respondida el lunes a las 8:00: 5 minutos de horario laboral
    prisma.conversationHandoff.findMany.mockResolvedValueOnce([
      {
        startedAt: at('2026-12-11T17:55:00'),
        respondedAt: at('2026-12-14T08:00:00'),
      },
    ]);
    prisma.ticket.findMany.mockImplementation(({ where }: TicketQuery) =>
      Promise.resolve(
        where.category === TicketCategory.TECHNICAL_SUPPORT &&
          where.OR[0].resolvedAt.gte === RANGE.from
          ? [
              {
                createdAt: at('2026-12-10T10:00:00'),
                resolvedAt: at('2026-12-10T14:00:00'),
                updatedAt: at('2026-12-11T10:00:00'),
              },
            ]
          : [],
      ),
    );

    const result = await service.getPerformance(
      'tenant-1',
      { role: 'SUPER_ADMIN' },
      RANGE,
    );

    expect(result.responseTimes?.current.ai).toEqual({
      medianSeconds: 30,
      count: 1,
    });
    expect(result.responseTimes?.current.human.medianSeconds).toBe(300);
    expect(result.demand?.counts[1][10]).toBe(1);
    expect(result.resolution?.support?.current.medianHours).toBe(4);
    expect(result.resolution?.supplies?.current.count).toBe(0);
    const [query] = prisma.conversation.findMany.mock.calls[0] as [
      { where: Record<string, unknown> },
    ];
    expect(query.where).toMatchObject({
      tenantId: 'tenant-1',
      createdAt: { gte: RANGE.from, lt: RANGE.to },
    });
    const [handoffQuery] = prisma.conversationHandoff.findMany.mock
      .calls[0] as [{ where: Record<string, unknown> }];
    expect(handoffQuery.where).toMatchObject({
      tenantId: 'tenant-1',
      startedAt: { gte: RANGE.from, lt: RANGE.to },
      respondedAt: { not: null },
    });
  });

  it('no cuenta los feriados de la empresa como horario laboral', async () => {
    const { service, prisma } = buildService();
    prisma.companyHoliday.findMany.mockResolvedValue([{ date: '2026-12-14' }]);
    // Derivada el lunes feriado a las 10:00 y respondida el martes a las 8:10: 10 minutos
    prisma.conversationHandoff.findMany.mockResolvedValueOnce([
      {
        startedAt: at('2026-12-14T10:00:00'),
        respondedAt: at('2026-12-15T08:10:00'),
      },
    ]);

    const result = await service.getPerformance(
      'tenant-1',
      { role: 'SUPER_ADMIN' },
      RANGE,
    );

    expect(result.responseTimes?.current.human).toEqual({
      medianSeconds: 600,
      count: 1,
      withinTargetRate: 100,
    });
  });

  it('cada sección exige su permiso', async () => {
    const { service, prisma } = buildService();

    const result = await service.getPerformance(
      'tenant-1',
      { role: 'OPERATOR', permissions: ['ACCESS_TECHNICAL_SERVICE'] },
      RANGE,
    );

    expect(result.responseTimes).toBeNull();
    expect(result.demand).toBeNull();
    expect(result.resolution?.support).not.toBeNull();
    expect(result.resolution?.supplies).toBeNull();
    expect(prisma.conversation.findMany).not.toHaveBeenCalled();
  });
});
