import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  ATTENDED_DAYS_TO_RESOLVE,
  AttendedTicketCloserScheduler,
} from './attended-ticket-closer.scheduler';

const NOW = new Date('2026-12-28T12:00:00Z');
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const build = (due: object[]) => {
  const prisma = {
    ticket: {
      findMany: jest.fn().mockResolvedValue(due),
      updateMany: jest.fn().mockResolvedValue({ count: due.length }),
    },
  };
  const audit = { log: jest.fn() };
  const scheduler = new AttendedTicketCloserScheduler(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { scheduler, prisma, audit };
};

describe('AttendedTicketCloserScheduler', () => {
  it('busca los Atendidos con 10 días o más desde que pasaron a Atendida', async () => {
    const { scheduler, prisma } = build([]);

    await expect(scheduler.resolveExpired(NOW)).resolves.toBe(0);

    expect(ATTENDED_DAYS_TO_RESOLVE).toBe(10);
    expect(prisma.ticket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'ATTENDED',
          OR: [
            { resolvedAt: { lte: daysAgo(10) } },
            { resolvedAt: null, updatedAt: { lte: daysAgo(10) } },
          ],
        },
      }),
    );
    expect(prisma.ticket.updateMany).not.toHaveBeenCalled();
  });

  it('los pasa a Resuelto sin pisar un cambio de estado hecho mientras tanto, y lo audita', async () => {
    const { scheduler, prisma, audit } = build([
      {
        id: 'ticket-1',
        tenantId: 'tenant-1',
        resolvedAt: daysAgo(11),
        updatedAt: daysAgo(11),
      },
      {
        id: 'ticket-2',
        tenantId: 'tenant-2',
        resolvedAt: null,
        updatedAt: daysAgo(15),
      },
    ]);

    await expect(scheduler.resolveExpired(NOW)).resolves.toBe(2);

    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ticket-1', 'ticket-2'] }, status: 'ATTENDED' },
      data: { status: 'RESOLVED' },
    });
    // Conserva la fecha de atención; si no la tenía, usa su última modificación
    expect(prisma.ticket.updateMany).toHaveBeenCalledWith({
      where: { id: 'ticket-2', resolvedAt: null },
      data: { resolvedAt: daysAgo(15) },
    });
    expect(prisma.ticket.updateMany).toHaveBeenCalledTimes(2);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-2',
        action: 'TICKET_AUTO_RESOLVED_AFTER_ATTENDED',
        entityId: 'ticket-2',
      }),
    );
  });
});
