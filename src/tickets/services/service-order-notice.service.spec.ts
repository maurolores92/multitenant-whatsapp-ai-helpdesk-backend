import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { ServiceOrderNoticeService } from './service-order-notice.service';
import { TicketConversationCloserService } from './ticket-conversation-closer.service';

jest.mock('../../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));
jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

const CHAT_CONTACT = {
  id: 'contact-1',
  name: 'Ana',
  phone: '+5492266000001',
};
const ERP_CUSTOMER = { id: 'erp-1', name: 'Empresa SA', phone: '2266000002' };

describe('ServiceOrderNoticeService', () => {
  const build = (conversation: object | null) => {
    const ticket = {
      id: 'ticket-1',
      status: 'OPEN',
      agentId: 'agent-ticket',
      conversationId: conversation ? 'conv-1' : null,
      customer: ERP_CUSTOMER,
      equipment: null,
      conversation,
    };
    const prisma = {
      ticket: {
        findFirst: jest.fn().mockResolvedValue(ticket),
        update: jest.fn().mockResolvedValue(ticket),
      },
      message: { create: jest.fn().mockResolvedValue({ id: 'msg-1' }) },
      conversation: { update: jest.fn() },
    };
    const meta = {
      sendTextMessage: jest
        .fn()
        .mockResolvedValue({ status: 'SENT', whatsappMessageId: 'wamid-1' }),
    };
    const events = { emit: jest.fn() };
    const closer = { closeIfNoOpenTickets: jest.fn() };
    const service = new ServiceOrderNoticeService(
      prisma as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      events as unknown as ConversationEventsPublisher,
      meta as unknown as MetaCloudApiService,
      closer as unknown as TicketConversationCloserService,
    );
    return { meta, events, service, prisma, closer };
  };
  const request = {
    tenantId: 'tenant-1',
    ticketId: 'ticket-1',
    serviceOrderNumber: '1234',
    actorUserId: 'user-1',
  };

  it('envía al contacto y la línea del chat aunque el ticket esté vinculado a un cliente del ERP', async () => {
    const { meta, events, service } = build({
      id: 'conv-1',
      agentId: 'agent-chat',
      customer: CHAT_CONTACT,
    });

    const result = await service.notify(request);

    expect(meta.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: CHAT_CONTACT.phone,
        agentId: 'agent-chat',
      }),
    );
    expect(events.emit).toHaveBeenCalledWith(
      'tenant-1',
      'conv-1',
      'chat:new_message',
      expect.objectContaining({ customer: CHAT_CONTACT }),
    );
    expect(result.deliveryStatus).toBe('SENT');
  });

  it('no envía nada si el ticket no tiene conversación', async () => {
    const { meta, service } = build(null);

    const result = await service.notify(request);

    expect(meta.sendTextMessage).not.toHaveBeenCalled();
    expect(result.deliveryStatus).toBeNull();
  });

  it('pasa el ticket a Atendida con su primera orden y cierra el chat después del aviso', async () => {
    const { meta, service, prisma, closer } = build({
      id: 'conv-1',
      agentId: 'agent-chat',
      customer: CHAT_CONTACT,
    });

    await service.notify(request);

    expect(prisma.ticket.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          serviceOrderNumber: '1234',
          status: 'ATTENDED',
        }) as unknown,
      }),
    );
    expect(closer.closeIfNoOpenTickets).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      conversationId: 'conv-1',
      previousStatus: 'OPEN',
      nextStatus: 'ATTENDED',
      actorUserId: 'user-1',
    });
    expect(meta.sendTextMessage.mock.invocationCallOrder[0]).toBeLessThan(
      closer.closeIfNoOpenTickets.mock.invocationCallOrder[0],
    );
  });
});
