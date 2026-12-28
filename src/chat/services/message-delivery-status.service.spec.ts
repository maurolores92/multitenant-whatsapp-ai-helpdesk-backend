jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

jest.mock('../../ai/services/chat-review.service', () => ({
  ChatReviewService: class {},
}));

import { MessageDeliveryStatusService } from './message-delivery-status.service';

const buildService = (storedMessage: unknown) => {
  const prisma = {
    message: {
      findFirst: jest.fn().mockResolvedValue(storedMessage),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const conversationEvents = { emit: jest.fn().mockResolvedValue(undefined) };
  const outreachFailures = {
    reportFailedDelivery: jest.fn().mockResolvedValue(false),
  };
  const chatReview = {
    reportUndelivered: jest.fn().mockResolvedValue(undefined),
  };
  const service = new MessageDeliveryStatusService(
    prisma as any,
    conversationEvents as any,
    outreachFailures as any,
    chatReview as any,
  );

  return { service, prisma, conversationEvents, outreachFailures, chatReview };
};

describe('MessageDeliveryStatusService', () => {
  it('debe guardar el estado leído y avisar en vivo al módulo de la conversación', async () => {
    const { service, prisma, conversationEvents } = buildService({
      id: 'msg-1',
      conversationId: 'conv-1',
      deliveryStatus: 'DELIVERED',
    });

    const applied = await service.apply('tenant-1', {
      whatsappMessageId: 'wamid.1',
      status: 'READ',
      error: null,
    });

    expect(applied).toBe(true);
    expect(prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { deliveryStatus: 'READ', deliveryError: null },
    });
    expect(conversationEvents.emit).toHaveBeenCalledWith(
      'tenant-1',
      'conv-1',
      'chat:message_status',
      {
        conversationId: 'conv-1',
        messageId: 'msg-1',
        deliveryStatus: 'READ',
        deliveryError: null,
      },
    );
  });

  it('no debe retroceder un mensaje ya leído', async () => {
    const { service, prisma, conversationEvents } = buildService({
      id: 'msg-1',
      conversationId: 'conv-1',
      deliveryStatus: 'READ',
    });

    const applied = await service.apply('tenant-1', {
      whatsappMessageId: 'wamid.1',
      status: 'DELIVERED',
      error: null,
    });

    expect(applied).toBe(false);
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(conversationEvents.emit).not.toHaveBeenCalled();
  });

  it('debe ignorar estados de mensajes que no están en el sistema', async () => {
    const { service, prisma } = buildService(null);

    const applied = await service.apply('tenant-1', {
      whatsappMessageId: 'wamid.x',
      status: 'READ',
      error: null,
    });

    expect(applied).toBe(false);
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  it('debe avisar a Contadores cuando Meta informa que un mensaje no se entregó', async () => {
    const { service, outreachFailures } = buildService({
      id: 'msg-1',
      conversationId: 'conv-1',
      deliveryStatus: 'SENT',
    });

    await service.apply('tenant-1', {
      whatsappMessageId: 'wamid.1',
      status: 'FAILED',
      error: 'payment method',
    });

    expect(outreachFailures.reportFailedDelivery).toHaveBeenCalledWith(
      'tenant-1',
      'wamid.1',
      'payment method',
    );
  });

  it.each([
    ['BOT', 1],
    ['AGENT', 0],
  ])(
    'debe pedir la revisión del chat solo si no llegó un mensaje de la IA (%s)',
    async (senderType, times) => {
      const { service, chatReview } = buildService({
        id: 'msg-1',
        conversationId: 'conv-1',
        deliveryStatus: 'SENT',
        senderType,
        content: '¿Cuál es el ID?',
      });

      await service.apply('tenant-1', {
        whatsappMessageId: 'wamid.1',
        status: 'FAILED',
        error: 'número inválido',
      });

      expect(chatReview.reportUndelivered).toHaveBeenCalledTimes(times);
    },
  );

  it('no debe avisar a Contadores por un estado que no es fallido', async () => {
    const { service, outreachFailures } = buildService({
      id: 'msg-1',
      conversationId: 'conv-1',
      deliveryStatus: 'SENT',
    });

    await service.apply('tenant-1', {
      whatsappMessageId: 'wamid.1',
      status: 'DELIVERED',
      error: null,
    });

    expect(outreachFailures.reportFailedDelivery).not.toHaveBeenCalled();
  });
});
