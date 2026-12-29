import {
  answerHandoff,
  closeHandoffs,
  openHandoff,
} from './conversation-handoff.recorder';

const buildPrisma = () => ({
  conversationHandoff: {
    findFirst: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
});

const AT = new Date('2026-12-15T13:00:00.000Z');

describe('conversation-handoff.recorder', () => {
  it('abre una derivación si no hay otra abierta', async () => {
    const prisma = buildPrisma();
    await openHandoff(prisma as never, 't1', 'c1', AT);
    expect(prisma.conversationHandoff.create).toHaveBeenCalledWith({
      data: { tenantId: 't1', conversationId: 'c1', startedAt: AT },
    });
  });

  it('con una derivación abierta sigue contando esa (no reinicia el reloj)', async () => {
    const prisma = buildPrisma();
    prisma.conversationHandoff.findFirst.mockResolvedValue({ id: 'h1' });
    await openHandoff(prisma as never, 't1', 'c1', AT);
    expect(prisma.conversationHandoff.create).not.toHaveBeenCalled();
  });

  it('responde la derivación abierta con el primer mensaje de una persona', async () => {
    const prisma = buildPrisma();
    await answerHandoff(prisma as never, 'c1', AT);
    expect(prisma.conversationHandoff.updateMany).toHaveBeenCalledWith({
      where: { conversationId: 'c1', closedAt: null },
      data: { respondedAt: AT, closedAt: AT },
    });
  });

  it('cierra sin respuesta las derivaciones abiertas', async () => {
    const prisma = buildPrisma();
    await closeHandoffs(prisma as never, ['c1', 'c2'], AT);
    expect(prisma.conversationHandoff.updateMany).toHaveBeenCalledWith({
      where: { conversationId: { in: ['c1', 'c2'] }, closedAt: null },
      data: { closedAt: AT },
    });
  });

  it('un error al registrar no corta la atención del chat', async () => {
    const prisma = buildPrisma();
    prisma.conversationHandoff.updateMany.mockRejectedValue(new Error('db'));
    await expect(
      answerHandoff(prisma as never, 'c1', AT),
    ).resolves.toBeUndefined();
  });
});
