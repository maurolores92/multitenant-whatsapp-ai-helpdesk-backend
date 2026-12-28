import { AgentArea, ConversationStatus } from '@prisma/client';
import { AccountingReplyService } from '../../accounting-outreach/accounting-reply.service';
import { AiReplySchedulerService } from '../../ai/services/ai-reply-scheduler.service';
import { EventsGateway } from '../../notifications/events.gateway';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { VipConversationHandoffService } from '../../vip-contacts/services/vip-conversation-handoff.service';
import { ActiveConversationService } from './active-conversation.service';
import { InboundCustomerResolver } from './inbound-customer.resolver';
import { InboundMessageService } from './inbound-message.service';

jest.mock('../../accounting-outreach/accounting-reply.service', () => ({
  AccountingReplyService: class {},
}));
jest.mock('../../ai/services/ai-reply-scheduler.service', () => ({
  AiReplySchedulerService: class {},
}));
jest.mock('../../notifications/events.gateway', () => ({
  EventsGateway: class {},
}));
jest.mock('../../notifications/notifications.service', () => ({
  NotificationsService: class {},
}));
jest.mock(
  '../../vip-contacts/services/vip-conversation-handoff.service',
  () => ({ VipConversationHandoffService: class {} }),
);
jest.mock('./active-conversation.service', () => ({
  ActiveConversationService: class {},
}));
jest.mock('./inbound-customer.resolver', () => ({
  InboundCustomerResolver: class {},
}));

describe('InboundMessageService', () => {
  const DUE_AT = new Date('2026-01-10T12:00:20Z');
  const params = {
    tenantId: 't1',
    agentId: 'agent-1',
    fromPhone: '5492266000001',
    text: 'no imprime',
    whatsappMessageId: 'wamid-1',
  };
  const build = (
    status: ConversationStatus = ConversationStatus.BOT_HANDLING,
  ) => {
    const agent = {
      id: 'agent-1',
      area: AgentArea.TECHNICAL_SERVICE,
      aiEnabled: true,
      isActive: true,
    };
    const conversation = { id: 'conv-1', agentId: 'agent-1', status };
    const prisma = {
      whatsAppAgent: {
        findFirst: jest.fn().mockResolvedValue(agent),
        findUnique: jest.fn().mockResolvedValue(agent),
      },
      message: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'm-1', content: 'x' }),
      },
      conversation: { update: jest.fn().mockResolvedValue(conversation) },
      $transaction: jest.fn((operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    };
    const aiReplies = {
      dueAtFor: jest.fn().mockReturnValue(DUE_AT),
      schedule: jest.fn(),
    };
    const service = new InboundMessageService(
      prisma as unknown as PrismaService,
      { emitToArea: jest.fn() } as unknown as EventsGateway,
      { notify: jest.fn() } as unknown as NotificationsService,
      aiReplies as unknown as AiReplySchedulerService,
      {} as AccountingReplyService,
      {
        resolve: jest
          .fn()
          .mockResolvedValue({ id: 'c-1', name: 'Ana', phone: '+549' }),
      } as unknown as InboundCustomerResolver,
      {
        resolveForInbound: jest.fn().mockResolvedValue(conversation),
      } as unknown as ActiveConversationService,
      {
        holdForAgentIfVip: jest.fn().mockResolvedValue({
          conversation,
          isVip: false,
        }),
      } as unknown as VipConversationHandoffService,
    );
    return { service, prisma, aiReplies };
  };
  const savedReply = (prisma: ReturnType<typeof build>['prisma']) =>
    (
      prisma.conversation.update.mock.calls[0][0] as {
        data: { aiReplyDueAt?: Date };
      }
    ).data.aiReplyDueAt;

  it('debe guardar juntos el mensaje y su respuesta pendiente', async () => {
    const { service, prisma, aiReplies } = build();

    await service.receive(params);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(savedReply(prisma)).toEqual(DUE_AT);
    expect(aiReplies.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1' }),
      DUE_AT,
    );
  });

  it('debe informar el error, sin programar la respuesta, si no se pudo guardar', async () => {
    const { service, prisma, aiReplies } = build();
    prisma.$transaction.mockRejectedValue(new Error('base caída'));

    const act = service.receive(params);

    await expect(act).rejects.toThrow('base caída');
    expect(aiReplies.schedule).not.toHaveBeenCalled();
  });

  it('no debe duplicar un mensaje que Meta reenvía', async () => {
    const { service, prisma, aiReplies } = build();
    prisma.message.findFirst.mockResolvedValue({ id: 'm-1' });

    await service.receive(params);

    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(aiReplies.schedule).not.toHaveBeenCalled();
  });

  it('debe guardar un sticker sin responderlo ni descartar lo pendiente', async () => {
    const { service, prisma, aiReplies } = build();

    await service.receive({ ...params, expectsReply: false });

    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(savedReply(prisma)).toBeUndefined();
    expect(aiReplies.schedule).not.toHaveBeenCalled();
  });

  it('no debe responder si un operador atiende el chat', async () => {
    const { service, aiReplies } = build(ConversationStatus.AGENT_HANDLING);

    await service.receive(params);

    expect(aiReplies.schedule).not.toHaveBeenCalled();
  });
});
