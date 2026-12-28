import { AgentArea } from '@prisma/client';
import { AiReplySchedulerService } from '../../ai/services/ai-reply-scheduler.service';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaCloudApiService } from '../../whatsapp/providers/meta-cloud-api.service';
import { SUPPORT_GREETING_TEMPLATE } from '../support-greeting.template';
import { ConversationQueryService } from './conversation-query.service';
import { SupportGreetingService } from './support-greeting.service';

jest.mock('../../ai/services/ai-reply-scheduler.service', () => ({
  AiReplySchedulerService: class {},
}));
jest.mock('../../whatsapp/providers/meta-cloud-api.service', () => ({
  MetaCloudApiService: class {},
}));
jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

describe('SupportGreetingService', () => {
  const build = (area: AgentArea, sendResult: object) => {
    const prisma = {
      message: { create: jest.fn().mockResolvedValue({ id: 'msg-1' }) },
      conversation: { update: jest.fn() },
    };
    const meta = {
      sendTemplateMessage: jest.fn().mockResolvedValue(sendResult),
    };
    const ai = { cancelPendingReply: jest.fn() };
    const query = {
      findAccessibleConversation: jest.fn().mockResolvedValue({
        id: 'conv-1',
        agentId: 'agent-1',
        assignedUserId: null,
        area,
        customer: { id: 'c-1', name: 'Ana', phone: '+5492266000001' },
      }),
    };
    const service = new SupportGreetingService(
      prisma as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      { emit: jest.fn() } as unknown as ConversationEventsPublisher,
      meta as unknown as MetaCloudApiService,
      ai as unknown as AiReplySchedulerService,
      query as unknown as ConversationQueryService,
    );
    return { prisma, meta, service };
  };
  const request = {
    tenantId: 'tenant-1',
    conversationId: 'conv-1',
    userId: 'user-1',
    areas: [AgentArea.TECHNICAL_SERVICE],
  };
  const accepted = { ok: true, whatsappMessageId: 'wamid-1' };

  it('envía la plantilla y deja el chat en manos del operador', async () => {
    const { prisma, meta, service } = build(
      AgentArea.TECHNICAL_SERVICE,
      accepted,
    );

    await service.send(request);

    expect(meta.sendTemplateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+5492266000001',
        agentId: 'agent-1',
        templateName: SUPPORT_GREETING_TEMPLATE.name,
      }),
    );
    expect(prisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'AGENT_HANDLING',
          assignedUserId: 'user-1',
        }) as object,
      }),
    );
  });

  it('informa el rechazo de Meta sin guardar el mensaje', async () => {
    const { prisma, service } = build(AgentArea.TECHNICAL_SERVICE, {
      ok: false,
      error: 'Template name does not exist',
    });

    await expect(service.send(request)).rejects.toThrow(
      'Template name does not exist',
    );
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('no está disponible para otros módulos', async () => {
    const { meta, service } = build(AgentArea.ACCOUNTING, accepted);

    await expect(service.send(request)).rejects.toThrow('Soporte Técnico');
    expect(meta.sendTemplateMessage).not.toHaveBeenCalled();
  });
});
