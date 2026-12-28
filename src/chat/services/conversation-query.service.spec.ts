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
      vipContact: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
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

  describe('getConversations: no leídos', () => {
    it('debe agregar la cantidad de mensajes sin leer de cada conversación', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findMany.mockResolvedValue([
        { id: 'conv-1', agent: null, customer: { phone: '+5492266000001' } },
        { id: 'conv-2', agent: null, customer: { phone: '+5492266000002' } },
      ]);
      prisma.$queryRaw.mockResolvedValue([
        { conversationId: 'conv-1', unread: 3 },
      ]);

      const result = await service.getConversations('tenant-1', [
        AgentArea.TECHNICAL_SERVICE,
      ]);

      expect(result.map((c) => c.unreadCount)).toEqual([3, 0]);
    });

    it('marca como VIP solo los chats de Soporte Técnico de un Cliente VIP activo', async () => {
      const { prisma, service } = buildService();
      const vipPhone = '+5492266000001';
      prisma.conversation.findMany.mockResolvedValue([
        { id: 'conv-1', agent: null, customer: { phone: vipPhone } },
        {
          id: 'conv-2',
          agent: { area: AgentArea.ACCOUNTING },
          customer: { phone: vipPhone },
        },
        {
          id: 'conv-3',
          agent: { area: AgentArea.TECHNICAL_SERVICE },
          customer: { phone: '+5492266000009' },
        },
      ]);
      prisma.vipContact.findMany.mockResolvedValue([{ phone: vipPhone }]);

      const result = await service.getConversations('tenant-1', [
        AgentArea.TECHNICAL_SERVICE,
        AgentArea.ACCOUNTING,
      ]);

      expect(result.map((c) => c.isVip)).toEqual([true, false, false]);
    });

    it('no debe consultar no leídos si no hay conversaciones', async () => {
      const { prisma, service } = buildService();

      await service.getConversations('tenant-1', [AgentArea.ACCOUNTING]);

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('getConversationMessages', () => {
    const areas = [AgentArea.TECHNICAL_SERVICE];

    it('debe devolver los últimos 100 mensajes, del más viejo al más nuevo', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findFirst.mockResolvedValue({ id: 'conv-1' });
      prisma.message.findMany.mockResolvedValue([{ id: 'm-2' }, { id: 'm-1' }]);

      const result = await service.getConversationMessages(
        'tenant-1',
        'conv-1',
        areas,
      );

      expect(result.map((message) => message.id)).toEqual(['m-1', 'm-2']);
      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          take: 100,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
    });

    it('debe traer los anteriores al mensaje indicado', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findFirst.mockResolvedValue({ id: 'conv-1' });

      await service.getConversationMessages('tenant-1', 'conv-1', areas, {
        before: 'm-1',
      });

      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ cursor: { id: 'm-1' }, skip: 1, take: 100 }),
      );
    });
  });

  describe('markAsRead', () => {
    it('debe guardar quién leyó la conversación y cuándo', async () => {
      const { prisma, service } = buildService();
      prisma.conversation.findFirst.mockResolvedValue({
        id: 'conv-1',
        agent: null,
      });
      (prisma.conversation as any).update = jest.fn().mockResolvedValue({
        id: 'conv-1',
        lastReadAt: new Date(),
        lastReadBy: { id: 'user-1', name: 'Ana' },
      });

      const read = await service.markAsRead('tenant-1', 'conv-1', 'user-1', [
        AgentArea.TECHNICAL_SERVICE,
      ]);

      const data = (prisma.conversation as any).update.mock.calls[0][0].data;
      expect(data.lastReadByUserId).toBe('user-1');
      expect(data.lastReadAt).toBeInstanceOf(Date);
      expect(read.area).toBe(AgentArea.TECHNICAL_SERVICE);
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
