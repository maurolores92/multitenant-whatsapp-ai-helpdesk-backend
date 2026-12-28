import { PERMISSIONS } from '../../auth/constants/permissions.constant';
import { PrismaService } from '../../prisma/prisma.service';
import { TechnicalDashboardService } from './technical-dashboard.service';

type CountArgs = { where: Record<string, unknown> };

const build = () => {
  const count = jest.fn((args: CountArgs) =>
    Promise.resolve(
      // Derivados: chats con ticket de la IA; resueltos solo por la IA: sin mensajes del operador
      args.where.tickets ? 3 : args.where.messages ? 1 : 6,
    ),
  );
  const prisma = {
    conversation: {
      count,
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    vipContact: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  return { service: new TechnicalDashboardService(prisma), count };
};

describe('TechnicalDashboardService: chats derivados por la IA', () => {
  it('cuenta aparte los chats cerrados en los que la IA armó un ticket que llegó a Atendida o Resuelta', async () => {
    const { service, count } = build();

    const { chats } = await service.getSummary('tenant-1', {
      role: 'OPERATOR',
      permissions: [PERMISSIONS.READ_CHATS],
    });

    expect(chats).toEqual(
      expect.objectContaining({
        resolved: 6,
        resolvedByAi: 1,
        derivedByAi: 3,
        previous: { resolved: 6, resolvedByAi: 1, derivedByAi: 3 },
      }),
    );
    expect(count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: 'RESOLVED',
        // Con mensaje de operador: no se superpone con los resueltos solo por la IA
        messages: { some: { senderType: 'AGENT' } },
        tickets: {
          some: {
            source: 'AI_WHATSAPP',
            status: { in: ['ATTENDED', 'RESOLVED'] },
          },
        },
      }) as unknown,
    });
  });
});
