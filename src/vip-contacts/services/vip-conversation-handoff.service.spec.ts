import { AgentArea, Conversation, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { EventsGateway } from '../../notifications/events.gateway';
import { VipContactsService } from '../vip-contacts.service';
import { VipConversationHandoffService } from './vip-conversation-handoff.service';

// El gateway real arrastra dependencias ESM de socket.io que Jest no carga; solo se usa su contrato.
jest.mock('../../notifications/events.gateway', () => ({
  EventsGateway: class {},
}));

describe('VipConversationHandoffService', () => {
  const buildConversation = (status: ConversationStatus) =>
    ({ id: 'conv-1', status }) as Conversation;

  const buildService = (isVip: boolean) => {
    const prisma = {
      conversation: {
        update: jest.fn((args: { data: object }) =>
          Promise.resolve({ id: 'conv-1', ...args.data }),
        ),
      },
    };
    const audit = { log: jest.fn() };
    const gateway = { emitToArea: jest.fn() };
    const vipContacts = { isActiveVip: jest.fn().mockResolvedValue(isVip) };
    const service = new VipConversationHandoffService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      gateway as unknown as EventsGateway,
      vipContacts as unknown as VipContactsService,
    );
    return { prisma, gateway, vipContacts, service };
  };

  it('debe pasar la conversación de un VIP de Soporte Técnico a esperar un operador', async () => {
    const { prisma, gateway, service } = buildService(true);

    const result = await service.holdForAgentIfVip({
      tenantId: 'tenant-1',
      area: AgentArea.TECHNICAL_SERVICE,
      phone: '+5491112345678',
      conversation: buildConversation(ConversationStatus.BOT_HANDLING),
    });

    expect(result.isVip).toBe(true);
    expect(result.conversation.status).toBe(ConversationStatus.WAITING_AGENT);
    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'conv-1' },
      data: { status: ConversationStatus.WAITING_AGENT },
    });
    expect(gateway.emitToArea).toHaveBeenCalledWith(
      'tenant-1',
      AgentArea.TECHNICAL_SERVICE,
      'chat:conversation_updated',
      expect.objectContaining({ status: ConversationStatus.WAITING_AGENT }),
    );
  });

  it('debe dejar intacta la conversación de un cliente que no es VIP', async () => {
    const { prisma, service } = buildService(false);
    const conversation = buildConversation(ConversationStatus.BOT_HANDLING);

    const result = await service.holdForAgentIfVip({
      tenantId: 'tenant-1',
      area: AgentArea.TECHNICAL_SERVICE,
      phone: '+5491112345678',
      conversation,
    });

    expect(result).toEqual({ conversation, isVip: false });
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('no debe cambiar el estado si un operador ya atiende al VIP', async () => {
    const { prisma, service } = buildService(true);

    const result = await service.holdForAgentIfVip({
      tenantId: 'tenant-1',
      area: AgentArea.TECHNICAL_SERVICE,
      phone: '+5491112345678',
      conversation: buildConversation(ConversationStatus.AGENT_HANDLING),
    });

    expect(result.isVip).toBe(true);
    expect(result.conversation.status).toBe(ConversationStatus.AGENT_HANDLING);
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('no debe consultar la lista VIP en la línea de Contadores', async () => {
    const { vipContacts, service } = buildService(true);

    const result = await service.holdForAgentIfVip({
      tenantId: 'tenant-1',
      area: AgentArea.ACCOUNTING,
      phone: '+5491112345678',
      conversation: buildConversation(ConversationStatus.BOT_HANDLING),
    });

    expect(result.isVip).toBe(false);
    expect(vipContacts.isActiveVip).not.toHaveBeenCalled();
  });
});
