import {
  AgentArea,
  Conversation,
  ConversationStatus,
  WhatsAppAgent,
} from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { ConversationEventsPublisher } from '../../notifications/conversation-events.publisher';
import { PrismaService } from '../../prisma/prisma.service';
import { ActiveConversationService } from './active-conversation.service';

jest.mock('../../notifications/conversation-events.publisher', () => ({
  ConversationEventsPublisher: class {},
}));

describe('ActiveConversationService', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const agent = {
    id: 'agent-1',
    area: AgentArea.TECHNICAL_SERVICE,
    aiContextHours: 24,
  } as WhatsAppAgent;

  const build = (
    open: Partial<Conversation> | null,
    openTicket: object | null = null,
  ) => {
    const prisma = {
      conversation: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            open && { id: 'conv-vieja', tenantId: 't1', ...open },
          ),
        create: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ id: 'conv-nueva', ...data }),
        ),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ id: 'conv-vieja', ...data }),
        ),
      },
      ticket: { findFirst: jest.fn().mockResolvedValue(openTicket) },
    };
    const service = new ActiveConversationService(
      prisma as unknown as PrismaService,
      { log: jest.fn() } as unknown as AuditService,
      { emit: jest.fn() } as unknown as ConversationEventsPublisher,
    );
    const resolve = () =>
      service.resolveForInbound({ tenantId: 't1', customerId: 'c-1', agent });
    return { prisma, resolve };
  };

  it('debe seguir en la conversación que atiende un operador', async () => {
    const { resolve, prisma } = build({
      status: ConversationStatus.AGENT_HANDLING,
      lastMessageAt: hoursAgo(2),
    });

    const result = await resolve();

    expect(result.id).toBe('conv-vieja');
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('debe cerrarla y empezar otra con la IA tras 24 h sin mensajes', async () => {
    const { resolve, prisma } = build({
      status: ConversationStatus.AGENT_HANDLING,
      lastMessageAt: hoursAgo(25),
    });

    const result = await resolve();

    expect(result).toMatchObject({
      id: 'conv-nueva',
      status: ConversationStatus.BOT_HANDLING,
    });
    expect(prisma.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ConversationStatus.RESOLVED,
        }) as object,
      }),
    );
  });

  it('debe conservarla, sin operador asignado, si tiene un ticket abierto', async () => {
    const { resolve, prisma } = build(
      {
        status: ConversationStatus.AGENT_HANDLING,
        lastMessageAt: hoursAgo(25),
        assignedUserId: 'user-1',
      },
      { id: 'ticket-1' },
    );

    const result = await resolve();

    expect(result).toMatchObject({
      id: 'conv-vieja',
      status: ConversationStatus.WAITING_AGENT,
      assignedUserId: null,
    });
    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });
});
