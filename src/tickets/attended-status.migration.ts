import { TicketCategory, TicketStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CLOSED_TICKET_STATUSES } from './ticket-status.constant';

/** Marca en la auditoría que la migración ya corrió: no se repite en los arranques siguientes. */
export const ATTENDED_MIGRATION_ACTION = 'MIGRATION_TICKETS_ATTENDED';

/**
 * Migración única ejecutada en el arranque: los tickets de Soporte Técnico que ya tenían N° de
 * Orden de Servicio y seguían abiertos pasan a Atendida, como si la orden se hubiera generado hoy.
 * Los cancelados y resueltos no se tocan. Corre una sola vez para no pisar un estado que un
 * operador cambie después a mano. Devuelve la cantidad de tickets migrados (null si ya había corrido).
 */
export const migrateTicketsWithOrderToAttended = async (
  prisma: PrismaService,
): Promise<number | null> => {
  const alreadyRun = await prisma.auditLog.findFirst({
    where: { action: ATTENDED_MIGRATION_ACTION },
    select: { id: true },
  });
  if (alreadyRun) return null;

  const now = new Date();
  const result = await prisma.ticket.updateMany({
    where: {
      category: TicketCategory.TECHNICAL_SUPPORT,
      status: { notIn: CLOSED_TICKET_STATUSES },
      AND: [
        { serviceOrderNumber: { not: null } },
        { serviceOrderNumber: { not: '' } },
      ],
    },
    data: { status: TicketStatus.ATTENDED, resolvedAt: now },
  });

  await prisma.auditLog.create({
    data: {
      action: ATTENDED_MIGRATION_ACTION,
      entity: 'Ticket',
      payload: { migratedTickets: result.count },
    },
  });

  return result.count;
};
