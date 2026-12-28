import { ConversationStatus, TicketStatus } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketConversationCloserService } from './ticket-conversation-closer.service';

jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

describe('TicketConversationCloserService', () => {
  const change = {
    tenantId: 't1',
    conversationId: 'conv-1',
    previousStatus: TicketStatus.OPEN,
    nextStatus: TicketStatus.RESOLVED,
    actorUserId: 'user-1',
  };
  const build = (openTickets = 0) => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const emit = jest.fn();
    const service = new TicketConversationCloserService(
      {
        ticket: { count: jest.fn().mockResolvedValue(openTickets) },
        conversation: { updateMany },
      } as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      { emit } as unknown as ConversationEventsPublisher,
    );
    return { service, updateMany, emit };
  };

  it('debe cerrar el chat al resolver su último ticket abierto', async () => {
    const { service, updateMany, emit } = build();

    await service.closeIfNoOpenTickets(change);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'conv-1',
          tenantId: 't1',
          aiReplyDueAt: null,
        }) as object,
        data: expect.objectContaining({
          status: ConversationStatus.RESOLVED,
        }) as object,
      }),
    );
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('debe dejarlo abierto si queda otro ticket sin resolver', async () => {
    const { service, updateMany } = build(1);

    await service.closeIfNoOpenTickets(change);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['no cambia el estado', { nextStatus: undefined }],
    ['pasa a en proceso', { nextStatus: TicketStatus.IN_PROGRESS }],
    ['ya estaba cerrado', { previousStatus: TicketStatus.RESOLVED }],
    ['no tiene chat', { conversationId: null }],
  ])('no debe tocar el chat si el ticket %s', async (_, fields) => {
    const { service, updateMany } = build();

    await service.closeIfNoOpenTickets({ ...change, ...fields });

    expect(updateMany).not.toHaveBeenCalled();
  });
});
