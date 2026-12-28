import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiImpactService } from './ai-impact.service';
import { AiSavingsSettingsService } from './ai-savings-settings.service';
import { resolveTaskMinutes } from './savings-tasks';
import { resolveDashboardRange, DashboardRange } from '../dashboard-period';

const NOW = new Date('2026-12-24T18:00:00Z');
const RANGE = resolveDashboardRange({ period: 'month' }, NOW) as DashboardRange;

const build = (hourlyCost = 6000) => {
  const model = () => ({
    count: jest.fn<Promise<number>, [unknown]>().mockResolvedValue(0),
    findMany: jest.fn<Promise<unknown[]>, [unknown]>().mockResolvedValue([]),
  });
  const prisma = {
    conversation: model(),
    ticket: model(),
    message: model(),
    accountingCounterReading: model(),
    vipContact: model(),
  };
  const settings = {
    getEffective: jest.fn().mockResolvedValue({
      hourlyCost,
      taskMinutes: resolveTaskMinutes(null),
      workStartMinutes: 480,
      workEndMinutes: 1080,
    }),
  };
  const service = new AiImpactService(
    prisma as unknown as PrismaService,
    settings as unknown as AiSavingsSettingsService,
  );
  return { prisma, service };
};

describe('AiImpactService', () => {
  it('solo calcula los módulos que tiene el usuario', async () => {
    const { prisma, service } = build();

    const result = await service.getImpact(
      'tenant-1',
      [AgentArea.ACCOUNTING],
      RANGE,
      NOW,
    );

    expect(result.modules.map((m) => m.area)).toEqual(['ACCOUNTING']);
    expect(prisma.conversation.count).not.toHaveBeenCalled();
    expect(prisma.ticket.count).not.toHaveBeenCalled();
  });

  it('calcula horas y pesos del período y del anterior, y suma los totales', async () => {
    const { prisma, service } = build();
    // Período actual: 30 mensajes (45 min) y 15 contadores (30 min); anterior: todo en 0
    prisma.message.count.mockResolvedValueOnce(30).mockResolvedValueOnce(0);
    prisma.accountingCounterReading.count
      .mockResolvedValueOnce(15)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(0);

    const result = await service.getImpact(
      'tenant-1',
      [AgentArea.ACCOUNTING],
      RANGE,
      NOW,
    );

    const accounting = result.modules[0];
    expect(accounting.current.totalMinutes).toBe(75);
    expect(accounting.current.hours).toBe(1.3);
    expect(accounting.current.money).toBe(7500);
    expect(accounting.previous.hours).toBe(0);
    expect(result.totals.current).toEqual({ hours: 1.3, money: 7500 });
  });

  it('cuenta los chats atendidos por la IA fuera del horario laboral', async () => {
    const { prisma, service } = build();
    prisma.conversation.findMany.mockResolvedValueOnce([
      { createdAt: new Date('2026-12-23T12:00:00Z') }, // miércoles 09:00 AR
      { createdAt: new Date('2026-12-23T23:30:00Z') }, // miércoles 20:30 AR
      { createdAt: new Date('2026-12-19T15:00:00Z') }, // sábado
    ]);

    const result = await service.getImpact(
      'tenant-1',
      [AgentArea.TECHNICAL_SERVICE],
      RANGE,
      NOW,
    );

    expect(result.modules[0].offHours).toEqual({ current: 2, previous: 0 });
  });

  it('no muestra pesos si la empresa no cargó el costo por hora', async () => {
    const { service } = build(0);

    const result = await service.getImpact(
      'tenant-1',
      [AgentArea.TECHNICAL_SERVICE, AgentArea.ACCOUNTING],
      RANGE,
      NOW,
    );

    expect(result.settings.hasMoney).toBe(false);
    expect(result.totals.current.money).toBeNull();
  });
});
