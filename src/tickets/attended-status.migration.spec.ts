import { PrismaService } from '../prisma/prisma.service';
import {
  ATTENDED_MIGRATION_ACTION,
  migrateTicketsWithOrderToAttended,
} from './attended-status.migration';

const build = (alreadyRun: boolean) => {
  const prisma = {
    auditLog: {
      findFirst: jest.fn().mockResolvedValue(alreadyRun ? { id: 'a1' } : null),
      create: jest.fn(),
    },
    ticket: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
  };
  return {
    prisma,
    run: () =>
      migrateTicketsWithOrderToAttended(prisma as unknown as PrismaService),
  };
};

describe('migrateTicketsWithOrderToAttended', () => {
  it('pasa a Atendida los tickets abiertos de Soporte con orden y deja la marca', async () => {
    const { prisma, run } = build(false);

    await expect(run()).resolves.toBe(3);

    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
      where: {
        category: 'TECHNICAL_SUPPORT',
        status: { notIn: ['ATTENDED', 'RESOLVED', 'CANCELLED'] },
        AND: [
          { serviceOrderNumber: { not: null } },
          { serviceOrderNumber: { not: '' } },
        ],
      },
      data: { status: 'ATTENDED', resolvedAt: expect.any(Date) as unknown },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: ATTENDED_MIGRATION_ACTION,
      }) as unknown,
    });
  });

  it('no vuelve a correr si ya está la marca', async () => {
    const { prisma, run } = build(true);

    await expect(run()).resolves.toBeNull();

    expect(prisma.ticket.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });
});
