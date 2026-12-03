import { NotFoundException } from '@nestjs/common';
import { AgentArea } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConversationQueryService } from './conversation-query.service';

describe('ConversationQueryService', () => {
  const buildService = () => {
    const prisma = {
      conversation: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
      message: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return {
      prisma,
      service: new ConversationQueryService(prisma as unknown as PrismaService),
    };
  };

  describe('getConversations', () => {
    it('debe filtrar las conversaciones por las áreas del usuario', async () => {
      const { prisma, service } = buildService();

      await service.getConversations('tenant-1', [AgentArea.ACCOUNTING]);

      const where = prisma.conversation.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { agent: { area: { in: [AgentArea.ACCOUNTING] } } },
      ]);
    });

    it('debe devolver vacío si se pide un área ajena al usuario', async () => {
      const { prisma, service } = buildService();

      await service.getConversations(
        'tenant-1',
        [AgentArea.ACCOUNTING],
        undefined,
        {
          area: AgentArea.TECHNICAL_SERVICE,
        },
      );

      const where = prisma.conversation.findMany.mock.calls[0][0].where;
      expect(where.OR).toEqual([{ agent: { area: { in: [] } } }]);
    });
  });

  describe('findAccessibleConversation', () => {
    it('debe ocultar una conversación de Soporte Técnico a un operador de Contadores', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-1',
        agent: { id: 'agent-1', area: AgentArea.TECHNICAL_SERVICE },
      });

      const act = service.findAccessibleConversation('tenant-1', 'conv-1', [
        AgentArea.ACCOUNTING,
      ]);

      await expect(act).rejects.toThrow(NotFoundException);
    });

    it('debe devolver la conversación con su área resuelta si el usuario tiene acceso', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-1',
        agent: null,
      });

      const conversation = await service.findAccessibleConversation(
        'tenant-1',
        'conv-1',
        [AgentArea.TECHNICAL_SERVICE],
      );

      expect(conversation.area).toBe(AgentArea.TECHNICAL_SERVICE);
    });
  });
});
