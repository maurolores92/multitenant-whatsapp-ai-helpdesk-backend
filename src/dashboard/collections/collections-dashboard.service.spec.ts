import { AgentArea, ConversationStatus } from '@prisma/client';
import { CollectionsDashboardService } from './collections-dashboard.service';

const buildService = () => {
  const prisma = {
    whatsAppAgent: {
      findMany: jest.fn().mockResolvedValue([{ id: 'a1', name: 'Cobranzas' }]),
    },
    conversation: { count: jest.fn().mockResolvedValue(3) },
    collectionAccount: {
      groupBy: jest.fn().mockResolvedValue([
        { company: 'HC', _sum: { balance: 1500.5 } },
        { company: 'BK', _sum: { balance: 200 } },
      ]),
      findMany: jest
        .fn()
        .mockResolvedValue([{ clientCode: 'C1' }, { clientCode: 'C2' }]),
    },
    collectionSyncState: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { company: 'HC', lastSuccessAt: new Date('2026-12-28T03:30:00Z') },
        ]),
    },
  };
  return {
    service: new CollectionsDashboardService(prisma as never),
    prisma,
  };
};

describe('CollectionsDashboardService', () => {
  it('muestra la línea, los chats en espera y la cartera de HC y BK por separado', async () => {
    const { service, prisma } = buildService();

    const result = await service.getSummary('tenant-1', {
      role: 'SUPER_ADMIN',
    });

    expect(result.lines).toEqual([{ id: 'a1', name: 'Cobranzas' }]);
    expect(result.chats).toEqual({ waiting: 3 });
    expect(result.portfolio).toEqual({
      hcBalance: 1500.5,
      bkBalance: 200,
      totalBalance: 1700.5,
      debtorsCount: 2,
      syncedAt: { hc: '2026-12-28T03:30:00.000Z', bk: null },
    });
    expect(prisma.conversation.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        agent: { area: AgentArea.COLLECTIONS },
        status: ConversationStatus.WAITING_AGENT,
      },
    });
  });

  it('sin permisos de Cobranzas no muestra línea, chats ni cartera', async () => {
    const { service, prisma } = buildService();

    const result = await service.getSummary('tenant-1', {
      role: 'OPERATOR',
      permissions: [],
    });

    expect(result.lines).toBeNull();
    expect(result.chats).toBeNull();
    expect(result.portfolio).toBeNull();
    expect(prisma.conversation.count).not.toHaveBeenCalled();
    expect(prisma.collectionAccount.groupBy).not.toHaveBeenCalled();
  });
});
