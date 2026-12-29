import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CollectionVisitsService } from './collection-visits.service';

const storedVisit = (overrides: Record<string, unknown> = {}) => ({
  id: 'visit-1',
  tenantId: 'tenant-1',
  clientCode: 'C0101',
  businessName: 'Distribuidora del Sur SRL',
  conversationId: 'conv-1',
  scheduledDate: new Date('2026-12-30T00:00:00.000Z'),
  timeFrom: '09:00',
  timeTo: '12:00',
  address: 'JUJUY 1315',
  contactName: 'Laura',
  contactPhone: null,
  paymentMethod: 'CASH',
  amount: 320000,
  notes: null,
  status: 'SCHEDULED',
  collectorName: null,
  collectedAmount: null,
  resultNotes: null,
  closedAt: null,
  createdByAi: true,
  createdAt: new Date('2026-12-28T13:00:00.000Z'),
  updatedAt: new Date('2026-12-28T13:00:00.000Z'),
  ...overrides,
});

type VisitData = Record<string, unknown>;

const buildService = () => {
  const prisma = {
    collectionVisit: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn((args: { data: VisitData }) =>
        Promise.resolve(storedVisit(args.data)),
      ),
      update: jest.fn((args: { where: { id: string }; data: VisitData }) =>
        Promise.resolve(storedVisit(args.data)),
      ),
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const service = new CollectionVisitsService(
    prisma as never,
    audit as never,
    notifications as never,
  );
  return { service, prisma, audit, notifications };
};

const visit = {
  scheduledDate: new Date('2026-12-30T00:00:00.000Z'),
  timeFrom: '09:00',
  timeTo: '12:00',
  address: 'JUJUY 1315',
  contactName: 'Laura',
  contactPhone: null,
  paymentMethod: 'CASH' as const,
  amount: 320000,
  notes: null,
};
const params = {
  tenantId: 'tenant-1',
  conversationId: 'conv-1',
  clientCode: 'C0101',
  businessName: 'Distribuidora del Sur SRL',
  visit,
};

describe('CollectionVisitsService.scheduleFromAi', () => {
  it('crea la visita, la audita y avisa solo al módulo Cobranzas', async () => {
    const { service, prisma, audit, notifications } = buildService();

    const result = await service.scheduleFromAi(params);

    expect(prisma.collectionVisit.create.mock.calls[0][0].data).toMatchObject({
      tenantId: 'tenant-1',
      clientCode: 'C0101',
      createdByAi: true,
    });
    expect(result).toMatchObject({
      scheduledDate: '2026-12-30',
      amount: 320000,
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'COLLECTION_VISIT_SCHEDULED_BY_AI',
        entityId: 'visit-1',
      }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        area: 'COLLECTIONS',
        title: 'Nueva visita de cobro: Distribuidora del Sur SRL',
        body: '30/12/2026 de 09:00 a 12:00 · JUJUY 1315',
        link: '/collection-visits',
      }),
    );
  });

  it('si el cliente ya tenía una visita programada la reprograma en vez de duplicarla', async () => {
    const { service, prisma, audit } = buildService();
    prisma.collectionVisit.findFirst.mockResolvedValue(storedVisit());

    await service.scheduleFromAi({
      ...params,
      visit: { ...visit, timeFrom: '14:00', timeTo: '16:00' },
    });

    expect(prisma.collectionVisit.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          clientCode: 'C0101',
          status: 'SCHEDULED',
        },
      }),
    );
    expect(prisma.collectionVisit.create).not.toHaveBeenCalled();
    expect(prisma.collectionVisit.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'visit-1' } }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'COLLECTION_VISIT_RESCHEDULED_BY_AI' }),
    );
  });
});

describe('CollectionVisitsService.update', () => {
  it('no deja tocar visitas de otra empresa', async () => {
    const { service, prisma } = buildService();

    await expect(
      service.update('tenant-2', 'visit-1', { status: 'COLLECTED' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.collectionVisit.findFirst).toHaveBeenCalledWith({
      where: { id: 'visit-1', tenantId: 'tenant-2' },
    });
    expect(prisma.collectionVisit.update).not.toHaveBeenCalled();
  });

  it('al marcarla cobrada guarda el cierre y el monto, y lo audita', async () => {
    const { service, prisma, audit } = buildService();
    prisma.collectionVisit.findFirst.mockResolvedValue(storedVisit());

    await service.update(
      'tenant-1',
      'visit-1',
      { status: 'COLLECTED', collectedAmount: 320000, collectorName: 'Pedro' },
      'user-1',
    );

    const { data } = prisma.collectionVisit.update.mock.calls[0][0];
    expect(data).toMatchObject({
      status: 'COLLECTED',
      collectedAmount: 320000,
      collectorName: 'Pedro',
    });
    expect(data.closedAt).toBeInstanceOf(Date);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'COLLECTION_VISIT_UPDATED',
      }),
    );
  });

  it('reprogramarla de nuevo la reabre y valida la franja', async () => {
    const { service, prisma } = buildService();
    prisma.collectionVisit.findFirst.mockResolvedValue(
      storedVisit({ status: 'NOT_COLLECTED', closedAt: new Date() }),
    );

    await service.update('tenant-1', 'visit-1', {
      status: 'SCHEDULED',
      scheduledDate: '2027-01-04',
    });
    const { data } = prisma.collectionVisit.update.mock.calls[0][0];
    expect(data.closedAt).toBeNull();
    expect(data.scheduledDate).toEqual(new Date('2027-01-04T00:00:00.000Z'));

    await expect(
      service.update('tenant-1', 'visit-1', {
        timeFrom: '15:00',
        timeTo: '10:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
