import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TicketStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';

/** Días que un ticket queda en Atendida antes de pasar solo a Resuelta. */
export const ATTENDED_DAYS_TO_RESOLVE = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Un ticket Atendido (derivado al ERP con su orden) pasa solo a Resuelto a los 10 días: desde ahí lo gestiona el
 * equipo técnico. Corre cada hora; los días se cuentan desde que pasó a Atendida (resolvedAt) y la fecha de
 * resolución se conserva. El chat ya se cerró al pasar a Atendida, así que no se toca.
 */
@Injectable()
export class AttendedTicketCloserScheduler {
  private readonly logger = new Logger(AttendedTicketCloserScheduler.name);
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  @Cron('0 * * * *', { name: 'attended-ticket-closer' })
  async handleTick() {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await this.resolveExpired(new Date());
    } catch (error) {
      this.logger.error(
        `Error pasando tickets Atendidos a Resueltos: ${(error as Error).message}`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  /** Pasa a Resuelto los Atendidos con 10 días o más. Devuelve cuántos cambió. */
  async resolveExpired(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - ATTENDED_DAYS_TO_RESOLVE * DAY_MS);
    const due = await this.prisma.ticket.findMany({
      where: {
        status: TicketStatus.ATTENDED,
        OR: [
          { resolvedAt: { lte: cutoff } },
          // Sin fecha de atención guardada: se toma su última modificación
          { resolvedAt: null, updatedAt: { lte: cutoff } },
        ],
      },
      select: { id: true, tenantId: true, resolvedAt: true, updatedAt: true },
    });
    if (due.length === 0) return 0;

    // El estado se vuelve a filtrar: si alguien lo cambió mientras tanto, no se pisa
    const { count } = await this.prisma.ticket.updateMany({
      where: {
        id: { in: due.map((ticket) => ticket.id) },
        status: TicketStatus.ATTENDED,
      },
      data: { status: TicketStatus.RESOLVED },
    });
    // Los que no tenían fecha de atención quedan con la de su última modificación
    await Promise.all(
      due
        .filter((ticket) => !ticket.resolvedAt)
        .map((ticket) =>
          this.prisma.ticket.updateMany({
            where: { id: ticket.id, resolvedAt: null },
            data: { resolvedAt: ticket.updatedAt },
          }),
        ),
    );

    await Promise.all(
      due.map((ticket) =>
        this.auditService.log({
          tenantId: ticket.tenantId,
          action: 'TICKET_AUTO_RESOLVED_AFTER_ATTENDED',
          entity: 'Ticket',
          entityId: ticket.id,
          payload: {
            previousStatus: TicketStatus.ATTENDED,
            nextStatus: TicketStatus.RESOLVED,
            days: ATTENDED_DAYS_TO_RESOLVE,
          },
        }),
      ),
    );

    this.logger.log(
      `${count} ticket(s) Atendidos pasados a Resueltos a los ${ATTENDED_DAYS_TO_RESOLVE} días.`,
    );
    return count;
  }
}
