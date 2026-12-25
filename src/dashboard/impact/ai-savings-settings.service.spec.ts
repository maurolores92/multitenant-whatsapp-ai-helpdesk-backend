import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AiSavingsSettingsService } from './ai-savings-settings.service';

const build = () => {
  const prisma = {
    aiSavingsSettings: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(),
    },
  };
  const audit = { log: jest.fn() };
  const service = new AiSavingsSettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { prisma, audit, service };
};

const valid = {
  hourlyCost: 6000,
  taskMinutes: { TS_AI_RESOLVED_CHAT: 10 },
  workStart: '08:00',
  workEnd: '18:00',
};

describe('AiSavingsSettingsService', () => {
  it('usa los valores de fábrica si la empresa no tiene configuración', async () => {
    const { service } = build();

    const settings = await service.getForEdit('tenant-1');

    expect(settings.hourlyCost).toBe(0);
    expect(settings.workStart).toBe('08:00');
    expect(settings.workEnd).toBe('18:00');
    expect(
      settings.tasks.find((t) => t.key === 'TS_AI_RESOLVED_CHAT')?.minutes,
    ).toBe(8);
  });

  it('guarda la configuración de la empresa y deja registro en auditoría', async () => {
    const { prisma, audit, service } = build();

    await service.update('tenant-1', valid, 'user-1');

    const [[args]] = prisma.aiSavingsSettings.upsert.mock.calls as [
      [{ where: { tenantId: string }; update: { workStartMinutes: number } }],
    ];
    expect(args.where.tenantId).toBe('tenant-1');
    expect(args.update.workStartMinutes).toBe(480);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AI_SAVINGS_SETTINGS_UPDATED' }),
    );
  });

  it.each([
    ['un horario invertido', { workStart: '18:00', workEnd: '08:00' }],
    ['minutos negativos', { taskMinutes: { TS_AI_TICKET: -2 } }],
    ['una tarea desconocida', { taskMinutes: { INVENTADA: 5 } }],
  ])('rechaza %s', async (_case, overrides) => {
    const { service } = build();

    await expect(
      service.update('tenant-1', { ...valid, ...overrides }),
    ).rejects.toThrow(BadRequestException);
  });
});
