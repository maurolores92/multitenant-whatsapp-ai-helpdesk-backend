import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ErpServiceOrderClient } from '../../erp-sync/services/erp-service-order.client';
import { ErpServiceOrderService } from './erp-service-order.service';
import { TicketConversationCloserService } from './ticket-conversation-closer.service';

const baseTicket = {
  id: 'ticket-1',
  status: 'OPEN',
  serviceOrderNumber: null as string | null,
  title: 'No imprime',
  description: 'Atasco',
  serviceType: 'ONSITE_PHYSICAL',
  priority: 'HIGH',
  reportedEquipment: null,
  customer: { name: 'Empresa SA', phone: '+549111', externalCode: '000123' },
  equipment: { externalCode: '4512', specifications: null },
  problemType: { externalCode: '7' },
  conversation: null,
};

const build = (ticket: object | null = baseTicket) => {
  const prisma = {
    ticket: {
      findFirst: jest.fn().mockResolvedValue(ticket),
      update: jest.fn().mockResolvedValue({}),
    },
    user: { findFirst: jest.fn().mockResolvedValue({ name: 'Juan Gómez' }) },
  };
  const audit = { log: jest.fn() };
  const erpClient = {
    createOrder: jest.fn().mockResolvedValue({
      id: 10,
      orderNumber: '4521',
      status: 'CREATED',
      category: 'STANDARD',
      created: true,
    }),
  };
  const closer = { closeIfNoOpenTickets: jest.fn() };
  const service = new ErpServiceOrderService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    erpClient as unknown as ErpServiceOrderClient,
    closer as unknown as TicketConversationCloserService,
  );
  return { service, prisma, audit, erpClient, closer };
};

const request = {
  tenantId: 'tenant-1',
  ticketId: 'ticket-1',
  actorUserId: 'user-1',
};

describe('ErpServiceOrderService', () => {
  it('crea la orden en el ERP, guarda el número en el ticket y audita', async () => {
    const { service, prisma, audit, erpClient, closer } = build();

    const result = await service.generate(request);

    expect(result).toEqual({
      serviceOrderNumber: '4521',
      erpOrderId: 10,
      created: true,
    });
    expect(prisma.ticket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'ticket-1',
          tenantId: 'tenant-1',
          category: 'TECHNICAL_SUPPORT',
        }) as unknown,
      }),
    );
    expect(erpClient.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        whatsappTicketId: 'ticket-1',
        codClient: '000123',
        machineId: 4512,
        problemId: 7,
        operatorName: 'Juan Gómez',
      }),
    );
    expect(prisma.ticket.update).toHaveBeenCalledWith({
      where: { id: 'ticket-1' },
      data: {
        serviceOrderNumber: '4521',
        status: 'ATTENDED',
        resolvedAt: expect.any(Date) as unknown,
      },
    });
    expect(closer.closeIfNoOpenTickets).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        previousStatus: 'OPEN',
        nextStatus: 'ATTENDED',
      }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
        action: 'TICKET_ERP_SERVICE_ORDER_CREATED',
        entityId: 'ticket-1',
      }),
    );
  });

  it('pasa al ERP la observación que editó el operador', async () => {
    const { service, erpClient } = build();

    await service.generate({ ...request, note: 'Llevar kit de rodillos' });

    expect(erpClient.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ note: 'Llevar kit de rodillos' }),
    );
  });

  it('ticket de otra empresa o de Insumos: no encontrado y sin llamar al ERP', async () => {
    const { service, erpClient } = build(null);
    await expect(service.generate(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(erpClient.createOrder).not.toHaveBeenCalled();
  });

  it('ticket cerrado: no genera orden', async () => {
    const { service, erpClient } = build({
      ...baseTicket,
      status: 'CANCELLED',
    });
    await expect(service.generate(request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(erpClient.createOrder).not.toHaveBeenCalled();
  });

  it('ticket que ya tiene orden: no genera otra', async () => {
    const { service, erpClient } = build({
      ...baseTicket,
      serviceOrderNumber: '999',
    });
    await expect(service.generate(request)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(erpClient.createOrder).not.toHaveBeenCalled();
  });

  it('si el ERP falla, el ticket no cambia', async () => {
    const { service, prisma, erpClient } = build();
    erpClient.createOrder.mockRejectedValue(new Error('ERP caído'));
    await expect(service.generate(request)).rejects.toThrow('ERP caído');
    expect(prisma.ticket.update).not.toHaveBeenCalled();
  });

  it('si el ERP ya tenía la orden del ticket, la vincula igual', async () => {
    const { service, erpClient } = build();
    erpClient.createOrder.mockResolvedValue({
      id: 10,
      orderNumber: '4521',
      status: 'ASSIGNED',
      category: 'STANDARD',
      created: false,
    });
    await expect(service.generate(request)).resolves.toEqual(
      expect.objectContaining({ serviceOrderNumber: '4521', created: false }),
    );
  });
});
