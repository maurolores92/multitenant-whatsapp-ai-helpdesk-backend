import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HolidaysService } from './holidays.service';

describe('HolidaysService', () => {
  const newYear = { date: '2027-01-01', name: ' Año Nuevo ' };
  const build = () => {
    const companyHoliday = {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'h-1' }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const service = new HolidaysService(
      { companyHoliday } as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
    );
    return { service, companyHoliday };
  };

  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2026-12-31T15:00:00Z') }),
  );
  afterEach(() => jest.useRealTimers());

  it('debe guardar el feriado en la empresa', async () => {
    const { service, companyHoliday } = build();

    await service.create('t1', newYear, 'user-1');

    expect(companyHoliday.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { tenantId: 't1', date: '2027-01-01', name: 'Año Nuevo' },
      }),
    );
  });

  it('debe rechazar un día repetido o que ya pasó', async () => {
    const { service, companyHoliday } = build();
    companyHoliday.findUnique.mockResolvedValue({ name: 'Año Nuevo' });

    const repeated = service.create('t1', newYear, 'user-1');
    const past = service.create(
      't1',
      { ...newYear, date: '2026-12-30' },
      'user-1',
    );

    await expect(repeated).rejects.toThrow(ConflictException);
    await expect(past).rejects.toThrow(BadRequestException);
    expect(companyHoliday.create).not.toHaveBeenCalled();
  });

  it('debe listar solo los de hoy en adelante', async () => {
    const { service, companyHoliday } = build();

    await service.findUpcoming('t1');

    expect(companyHoliday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 't1', date: { gte: '2026-12-31' } },
        orderBy: { date: 'asc' },
      }),
    );
  });

  it('no debe quitar un feriado de otra empresa', async () => {
    const { service, companyHoliday } = build();
    companyHoliday.deleteMany.mockResolvedValue({ count: 0 });

    const act = service.remove('otra', 'h-1', 'user-1');

    await expect(act).rejects.toThrow(NotFoundException);
    expect(companyHoliday.deleteMany).toHaveBeenCalledWith({
      where: { id: 'h-1', tenantId: 'otra' },
    });
  });
});
