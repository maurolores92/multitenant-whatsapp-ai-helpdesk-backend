import { BadRequestException } from '@nestjs/common';
import { AccountingReportService } from './accounting-report.service';

const NOW = new Date('2026-12-15T15:00:00Z');
const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

const buildService = () => {
  const prisma = {
    accountingCounterReading: { findMany: jest.fn().mockResolvedValue([]) },
    accountingClient: { findMany: jest.fn().mockResolvedValue([]) },
    message: { count: jest.fn().mockResolvedValue(0) },
  };
  return { service: new AccountingReportService(prisma as never), prisma };
};

const ADMIN = { role: 'SUPER_ADMIN' };

describe('AccountingReportService', () => {
  it('arma el informe de un mes cerrado: recibidos, vías, páginas y quiénes faltan', async () => {
    const { service, prisma } = buildService();
    prisma.accountingCounterReading.findMany.mockResolvedValue([
      {
        clientId: 'a',
        cycleMonth: '2026-10',
        value: 1000,
        source: 'WHATSAPP',
        createdAt: at('2026-10-05'),
      },
      {
        clientId: 'a',
        cycleMonth: '2026-11',
        value: 1600,
        source: 'AI_PHOTO',
        createdAt: at('2026-11-04'),
      },
      {
        clientId: 'b',
        cycleMonth: '2026-10',
        value: 50,
        source: 'OPERATOR',
        createdAt: at('2026-10-07'),
      },
    ]);
    prisma.accountingClient.findMany.mockResolvedValue([
      { id: 'a', name: 'Estudio A', phone: '+541100000001' },
      { id: 'b', name: 'Estudio B', phone: '+541100000002' },
    ]);
    prisma.message.count.mockResolvedValueOnce(40).mockResolvedValueOnce(35);

    const { report } = await service.getReport(
      'tenant-1',
      ADMIN,
      '2026-11',
      NOW,
    );

    expect(report).toMatchObject({
      month: '2026-11',
      previousMonth: '2026-10',
      isPartial: false,
      activeClients: 2,
      received: 1,
      previousReceived: 2,
      bySource: { WHATSAPP: 0, OPERATOR: 0, AI_PHOTO: 1 },
      messages: { current: 40, previous: 35 },
      missingCount: 1,
      missing: [{ id: 'b', name: 'Estudio B', phone: '+541100000002' }],
    });
    expect(report?.pages).toMatchObject({
      pages: 600,
      clients: 1,
      top: [{ clientId: 'a', pages: 600, name: 'Estudio A' }],
    });
    expect(report?.collectionCurve).toHaveLength(31);
    expect(report?.collectionCurve.at(-1)).toMatchObject({
      day: 31,
      previous: 2,
    });
    expect(report?.collectionCurve[29]).toMatchObject({ day: 30, current: 1 });
  });

  it('el mes en curso queda marcado como parcial', async () => {
    const { service } = buildService();

    const { report } = await service.getReport(
      'tenant-1',
      ADMIN,
      '2026-12',
      NOW,
    );

    expect(report?.isPartial).toBe(true);
    expect(report?.collectionCurve[15].current).toBeNull();
  });

  it('rechaza un mes futuro y sin permiso no consulta nada', async () => {
    const { service, prisma } = buildService();

    await expect(
      service.getReport('tenant-1', ADMIN, '2027-01', NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    const result = await service.getReport(
      'tenant-1',
      { role: 'OPERATOR', permissions: [] },
      '2026-11',
      NOW,
    );
    expect(result.report).toBeNull();
    expect(prisma.accountingCounterReading.findMany).not.toHaveBeenCalled();
  });
});
