import {
  ServiceType,
  Ticket,
  TicketCategory,
  TicketPriority,
  TicketReason,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { EscalationPayloadData } from '../ai-escalation.types';
import { AiTicketEscalationService } from './ai-ticket-escalation.service';

// El publicador real arrastra dependencias ESM de socket.io que Jest no carga; solo se usa su contrato.
jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

describe('AiTicketEscalationService', () => {
  const baseData: EscalationPayloadData = {
    ticketAction: 'CREATE',
    reason: 'No imprime',
    ticketReason: TicketReason.MECHANICAL_FAILURE,
    serviceType: ServiceType.ONSITE_PHYSICAL,
    priority: TicketPriority.HIGH,
    diagnosticSummary: 'Atasco de papel recurrente',
  };

  const buildService = (
    customer: {
      name: string;
      externalCode: string | null;
    },
    equipment: { specifications?: unknown } | null = null,
  ) => {
    const prisma = {
      customer: {
        findFirst: jest.fn().mockResolvedValue(customer),
        update: jest.fn(),
      },
      equipment: {
        findFirst: jest.fn().mockResolvedValue(equipment),
        findMany: jest.fn().mockResolvedValue([]),
      },
      erpMachineSnapshot: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      ticket: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'ticket-0001', ...args.data }),
        ),
        update: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'ticket-0001', ...args.data }),
        ),
      },
      conversation: { update: jest.fn() },
    };
    const audit = { log: jest.fn() };
    const events = { notify: jest.fn(), emit: jest.fn() };
    const service = new AiTicketEscalationService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      events as unknown as ConversationEventsPublisher,
    );
    return { prisma, events, audit, service };
  };

  it('debe crear el ticket de un cliente no registrado con el equipo informado y completar su contacto', async () => {
    const { prisma, service } = buildService({
      name: 'Cliente WhatsApp (5678)',
      externalCode: null,
    });

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'contact-1',
      data: {
        ...baseData,
        unregisteredCustomer: {
          companyName: 'Estudio Pérez',
          locality: 'Rosario',
        },
        reportedEquipment: 'HP LaserJet M428',
      },
    });

    expect(prisma.customer.update).toHaveBeenCalledWith({
      where: { id: 'contact-1' },
      data: {
        name: 'Estudio Pérez',
        companyName: 'Estudio Pérez',
        locality: 'Rosario',
      },
    });
    expect(prisma.ticket.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: 'contact-1',
        equipmentId: undefined,
        reportedEquipment: 'HP LaserJet M428',
      }),
    });
  });

  it('no debe modificar un cliente del ERP aunque la IA envíe datos de cliente no registrado', async () => {
    const { prisma, service } = buildService({
      name: 'Copias SA',
      externalCode: 'C-0012',
    });

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'erp-1',
      data: {
        ...baseData,
        unregisteredCustomer: { contactName: 'Otro nombre' },
      },
    });

    expect(prisma.customer.update).not.toHaveBeenCalled();
    expect(prisma.ticket.create).toHaveBeenCalled();
  });

  it('debe avisar al módulo que el ticket es de un cliente no registrado', async () => {
    const { events, service } = buildService({
      name: 'Cliente WhatsApp (5678)',
      externalCode: null,
    });

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'contact-1',
      data: baseData,
    });

    expect(events.notify).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        type: 'ticket.escalated',
        title:
          'Ticket #0001 – Cliente No Registrado creado por IA (Visita Presencial en Local)',
      }),
    );
  });

  it('no debe guardar el equipo informado si el equipo fue identificado', async () => {
    const { prisma, service } = buildService({
      name: 'Copias SA',
      externalCode: 'C-0012',
    });

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'erp-1',
      data: { ...baseData, equipmentId: 'eq-1', reportedEquipment: 'HP M428' },
    });

    expect(prisma.ticket.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        equipmentId: 'eq-1',
        reportedEquipment: null,
      }),
    });
  });

  it('debe agregar notas al ticket abierto de la conversación en lugar de duplicarlo', async () => {
    const { prisma, service } = buildService({
      name: 'Juan',
      externalCode: null,
    });
    const openTicket = {
      id: 'ticket-0001',
      aiDiagnostic: 'Diagnóstico previo',
      description: 'No imprime',
      equipmentId: null,
      reportedEquipment: null,
    } as Ticket;
    prisma.ticket.findMany.mockResolvedValue([openTicket]);

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'contact-1',
      shouldEscalate: false,
      data: {
        ...baseData,
        ticketAction: 'APPEND_NOTES',
        additionalNotes: 'Es una HP M428',
        reportedEquipment: 'HP M428',
      },
    });

    expect(prisma.ticket.create).not.toHaveBeenCalled();
    expect(prisma.ticket.update).toHaveBeenCalledWith({
      where: { id: 'ticket-0001' },
      data: expect.objectContaining({ reportedEquipment: 'HP M428' }),
    });
  });

  describe('con un ticket abierto en el mismo chat', () => {
    const openTicket = {
      id: 'ticket-0001',
      category: TicketCategory.TECHNICAL_SUPPORT,
      reason: TicketReason.MECHANICAL_FAILURE,
      equipmentId: null,
    } as Ticket;
    const escalate = async (data: Partial<EscalationPayloadData>) => {
      const { prisma, service } = buildService({
        name: 'Copias SA',
        externalCode: 'C-0012',
      });
      prisma.ticket.findMany.mockResolvedValue([openTicket]);
      await service.escalate({
        tenantId: 'tenant-1',
        conversationId: 'conv-1',
        customerId: 'erp-1',
        data: { ...baseData, ...data },
      });
      return prisma;
    };

    it('debe crear otro ticket si el problema es distinto', async () => {
      const prisma = await escalate({
        ticketReason: TicketReason.CALIBRATION_SOFTWARE,
      });

      expect(prisma.ticket.create).toHaveBeenCalledTimes(1);
    });

    it('debe agregar una nota si es el mismo motivo', async () => {
      const prisma = await escalate({});

      expect(prisma.ticket.create).not.toHaveBeenCalled();
    });

    it('debe completar equipo y cliente cuando el ID llega después', async () => {
      const prisma = await escalate({ equipmentId: 'eq-1' });

      expect(prisma.ticket.create).not.toHaveBeenCalled();
      expect(prisma.ticket.update).toHaveBeenCalledWith({
        where: { id: 'ticket-0001' },
        data: expect.objectContaining({
          equipmentId: 'eq-1',
          customerId: 'erp-1',
        }),
      });
    });

    it('debe sumar ahí la revisión de un chat, sea cual sea el motivo', async () => {
      const prisma = await escalate({
        isChatReview: true,
        ticketReason: TicketReason.OTHER,
      });

      expect(prisma.ticket.create).not.toHaveBeenCalled();
    });
  });

  it('debe crear ticket en categoría SUPPLIES cuando un cliente TyM o no registrado solicita insumos', async () => {
    const { prisma, events, service } = buildService(
      { name: 'Estudio Sur', externalCode: 'C-0999' },
      { specifications: { machineType: 'TyM 1', includeToner: false } },
    );

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'erp-1',
      data: {
        ...baseData,
        reason: 'Compra de tóner negro',
        ticketReason: TicketReason.TONER_SUPPLIES,
        ticketCategory: TicketCategory.SUPPLIES,
        equipmentId: 'eq-tym-1',
      },
    });

    expect(prisma.ticket.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: TicketCategory.SUPPLIES,
        reason: TicketReason.TONER_SUPPLIES,
      }),
    });
    expect(events.notify).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        link: '/supplies-tickets',
        title: 'Pedido de Insumos #0001 creado por IA',
      }),
    );
  });

  it('debe mantener en TECHNICAL_SUPPORT un pedido de tóner si el equipo es Full Service (includeToner=true)', async () => {
    const { prisma, events, service } = buildService(
      { name: 'Copias Full', externalCode: 'C-0100' },
      { specifications: { machineType: 'Full Service', includeToner: true } },
    );

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'erp-1',
      data: {
        ...baseData,
        reason: 'Necesita tóner',
        ticketReason: TicketReason.TONER_SUPPLIES,
        ticketCategory: TicketCategory.SUPPLIES,
        equipmentId: 'eq-full-1',
      },
    });

    expect(prisma.ticket.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        category: TicketCategory.TECHNICAL_SUPPORT,
      }),
    });
    expect(events.notify).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        link: '/tickets',
      }),
    );
  });

  it('pedido por un operador (Evaluar chat con IA): crea el ticket sin cambiar el estado del chat y lo audita a su nombre', async () => {
    const { prisma, events, audit, service } = buildService({
      name: 'Papelera SA',
      externalCode: '000123',
    });

    await service.escalate({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      customerId: 'customer-1',
      data: baseData,
      requestedByUserId: 'user-1',
    });

    expect(prisma.ticket.create).toHaveBeenCalled();
    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conv-1' },
      data: { aiDiagnostic: baseData.diagnosticSummary },
    });
    expect(events.emit).toHaveBeenCalledWith(
      'tenant-1',
      'conv-1',
      'chat:conversation_updated',
      expect.not.objectContaining({ status: expect.anything() as unknown }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'TICKET_ESCALATED_BY_AI',
        payload: expect.objectContaining({
          requestedByOperator: true,
        }) as unknown,
      }),
    );
  });
});
