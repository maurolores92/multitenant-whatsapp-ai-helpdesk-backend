import { AgentArea, ConversationStatus } from '@prisma/client';
import { CollectionsDashboardService } from './collections-dashboard.service';

const buildService = () => {
  const prisma = {
    whatsAppAgent: {
      findMany: jest.fn().mockResolvedValue([{ id: 'a1', name: 'Cobranzas' }]),
    },
    conversation: { count: jest.fn().mockResolvedValue(3) },
  };
  return {
    service: new CollectionsDashboardService(prisma as never),
    prisma,
  };
};

describe('CollectionsDashboardService', () => {
  it('muestra la línea y los chats en espera de Cobranzas; la cartera queda pendiente del ERP', async () => {
    const { service, prisma } = buildService();

    const result = await service.getSummary('tenant-1', {
      role: 'SUPER_ADMIN',
    });

    expect(result.lines).toEqual([{ id: 'a1', name: 'Cobranzas' }]);
    expect(result.chats).toEqual({ waiting: 3 });
    expect(result.portfolio).toBeNull();
    expect(prisma.conversation.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        agent: { area: AgentArea.COLLECTIONS },
        status: ConversationStatus.WAITING_AGENT,
      },
    });
  });

  it('sin el permiso de chats de Cobranzas no muestra línea ni chats', async () => {
    const { service, prisma } = buildService();

    const result = await service.getSummary('tenant-1', {
      role: 'OPERATOR',
      permissions: [],
    });

    expect(result.lines).toBeNull();
    expect(result.chats).toBeNull();
    expect(prisma.conversation.count).not.toHaveBeenCalled();
  });
});
