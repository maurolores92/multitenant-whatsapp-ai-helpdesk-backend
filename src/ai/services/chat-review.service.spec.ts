import { AgentArea, ConversationStatus, TicketPriority } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ModuleHandoffService } from '../module-handoff.service';
import { AiTicketEscalationService } from './ai-ticket-escalation.service';
import { BotReplySenderService } from './bot-reply-sender.service';
import { ChatReviewService } from './chat-review.service';

jest.mock('../module-handoff.service', () => ({
  ModuleHandoffService: class {},
}));
jest.mock('./ai-ticket-escalation.service', () => ({
  AiTicketEscalationService: class {},
}));
jest.mock('./bot-reply-sender.service', () => ({
  BotReplySenderService: class {},
}));

describe('ChatReviewService', () => {
  const request = {
    tenantId: 't1',
    agentId: 'agent-1',
    conversationId: 'conv-1',
    customerId: 'c-1',
    messageText: 'no imprime',
  };
  const build = (
    area: AgentArea,
    status: ConversationStatus = ConversationStatus.BOT_HANDLING,
  ) => {
    const agent = { id: 'agent-1', area, isActive: true };
    const prisma = {
      whatsAppAgent: {
        findFirst: jest.fn().mockResolvedValue(agent),
        findUnique: jest.fn().mockResolvedValue(agent),
      },
      conversation: {
        findFirst: jest.fn().mockResolvedValue({
          status,
          customerId: 'c-1',
          agent,
          messages: [{ content: 'no imprime' }],
        }),
      },
      tenant: { findUnique: jest.fn().mockResolvedValue({ name: 'Copias' }) },
      customer: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'c-1', name: 'Ana', phone: '+549' }),
      },
    };
    const escalate = jest.fn();
    const handOffToHuman = jest.fn();
    const send = jest.fn().mockResolvedValue({});
    const service = new ChatReviewService(
      prisma as unknown as PrismaService,
      { escalate } as unknown as AiTicketEscalationService,
      { handOffToHuman } as unknown as ModuleHandoffService,
      { send } as unknown as BotReplySenderService,
    );
    return { service, escalate, handOffToHuman, send };
  };

  it('debe crear un ticket de prioridad baja y confirmarle al cliente', async () => {
    const { service, escalate, handOffToHuman, send } = build(
      AgentArea.TECHNICAL_SERVICE,
    );

    await service.requestReview(request, 'la IA no respondió');

    expect(escalate).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        customerId: 'c-1',
        data: expect.objectContaining({
          priority: TicketPriority.LOW,
          reason: 'Revisar chat: la IA no respondió',
        }) as object,
      }),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(handOffToHuman).not.toHaveBeenCalled();
  });

  it('debe derivar a una persona, sin ticket, en los otros módulos', async () => {
    const { service, escalate, handOffToHuman } = build(AgentArea.GENERAL);

    await service.requestReview(request, 'la IA no respondió');

    expect(handOffToHuman).toHaveBeenCalledTimes(1);
    expect(escalate).not.toHaveBeenCalled();
  });

  describe('reportUndelivered', () => {
    const undelivered = {
      tenantId: 't1',
      conversationId: 'conv-1',
      text: '¿Cuál es el ID?',
      error: 'número inválido',
    };

    it('debe crear el ticket con el motivo, sin volver a escribirle al cliente', async () => {
      const { service, escalate, send } = build(AgentArea.TECHNICAL_SERVICE);

      await service.reportUndelivered(undelivered);

      expect(escalate).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: 'c-1',
          data: expect.objectContaining({
            isChatReview: true,
            diagnosticSummary: expect.stringContaining(
              'número inválido',
            ) as string,
          }) as object,
        }),
      );
      expect(send).not.toHaveBeenCalled();
    });

    it.each([
      [AgentArea.TECHNICAL_SERVICE, ConversationStatus.AGENT_HANDLING],
      [AgentArea.TECHNICAL_SERVICE, ConversationStatus.RESOLVED],
      [AgentArea.ACCOUNTING, ConversationStatus.BOT_HANDLING],
    ])('no debe crear ticket en %s con el chat en %s', async (area, status) => {
      const { service, escalate } = build(area, status);

      await service.reportUndelivered(undelivered);

      expect(escalate).not.toHaveBeenCalled();
    });
  });

  it('no debe fallar si el ticket se creó pero no se pudo avisar al cliente', async () => {
    const { service, escalate, send } = build(AgentArea.TECHNICAL_SERVICE);
    send.mockRejectedValue(new Error('sin conexión'));

    await service.requestReview(request, 'la IA no respondió');

    expect(escalate).toHaveBeenCalledTimes(1);
  });
});
