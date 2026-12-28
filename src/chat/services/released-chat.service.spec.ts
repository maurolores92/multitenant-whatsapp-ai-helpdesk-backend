import { AgentArea, SenderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VipContactsService } from '../../vip-contacts/vip-contacts.service';
import { ReleasedChatService } from './released-chat.service';

describe('ReleasedChatService', () => {
  const find = (
    last: { senderType: SenderType; hoursAgo?: number } | null,
    options: { area?: AgentArea; isVip?: boolean } = {},
  ) => {
    const message = last && {
      senderType: last.senderType,
      content: 'sigue sin imprimir',
      createdAt: new Date(Date.now() - (last.hoursAgo ?? 1) * 3_600_000),
    };
    return new ReleasedChatService(
      {
        message: { findFirst: jest.fn().mockResolvedValue(message) },
      } as unknown as PrismaService,
      {
        isActiveVip: jest.fn().mockResolvedValue(options.isVip ?? false),
      } as unknown as VipContactsService,
    ).findUnansweredMessage({
      id: 'conv-1',
      tenantId: 't1',
      agentId: 'agent-1',
      customerId: 'c-1',
      area: options.area ?? AgentArea.TECHNICAL_SERVICE,
      customer: { phone: '+549' },
    });
  };

  it('debe devolver el mensaje del cliente que nadie respondió', async () => {
    const result = await find({ senderType: SenderType.CUSTOMER });

    expect(result).toEqual({
      tenantId: 't1',
      agentId: 'agent-1',
      conversationId: 'conv-1',
      customerId: 'c-1',
      messageText: 'sigue sin imprimir',
    });
  });

  it.each([
    ['lo último es del operador', { senderType: SenderType.AGENT }, {}],
    ['el chat no tiene mensajes', null, {}],
    [
      'pasaron más de 24 h',
      { senderType: SenderType.CUSTOMER, hoursAgo: 25 },
      {},
    ],
    ['es un Cliente VIP', { senderType: SenderType.CUSTOMER }, { isVip: true }],
    [
      'es de otro módulo',
      { senderType: SenderType.CUSTOMER },
      { area: AgentArea.GENERAL },
    ],
  ])('no debe devolver nada si %s', async (_, last, options) => {
    const result = await find(last, options);

    expect(result).toBeNull();
  });
});
