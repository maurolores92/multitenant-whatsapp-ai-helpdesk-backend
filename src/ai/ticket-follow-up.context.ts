import { Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const RECENT_CLOSED_DAYS = 30;
const MAX_TICKETS = 5;
const CLOSED_STATUSES: TicketStatus[] = [
  TicketStatus.RESOLVED,
  TicketStatus.CANCELLED,
];

const STATUS_LABEL: Record<TicketStatus, string> = {
  OPEN: 'registrado, pendiente de gestión',
  ASSIGNED: 'asignado a un técnico',
  IN_PROGRESS: 'en gestión por el equipo técnico',
  WAITING_PARTS: 'a la espera de repuestos',
  WORKSHOP: 'equipo en taller',
  SCHEDULED_VISIT: 'visita técnica programada',
  RESOLVED: 'resuelto',
  CANCELLED: 'cancelado',
};

const FOLLOW_UP_SELECT = {
  id: true,
  title: true,
  status: true,
  serviceOrderNumber: true,
  scheduledDate: true,
  reportedEquipment: true,
  equipment: { select: { name: true } },
} satisfies Prisma.TicketSelect;

export type FollowUpTicket = Prisma.TicketGetPayload<{
  select: typeof FOLLOW_UP_SELECT;
}>;

/**
 * Casos que el contacto generó desde su WhatsApp: abiertos, o cerrados hace poco. Se buscan por sus
 * conversaciones porque el ticket suele quedar vinculado al cliente del ERP y no al contacto.
 */
export const findFollowUpTickets = (
  prisma: PrismaService,
  tenantId: string,
  contactId: string,
): Promise<FollowUpTicket[]> => {
  const closedSince = new Date(
    Date.now() - RECENT_CLOSED_DAYS * 24 * 60 * 60 * 1000,
  );

  return prisma.ticket.findMany({
    where: {
      tenantId,
      conversation: { customerId: contactId },
      OR: [
        { status: { notIn: CLOSED_STATUSES } },
        { updatedAt: { gte: closedSince } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: MAX_TICKETS,
    select: FOLLOW_UP_SELECT,
  });
};

/** La fecha de visita se guarda como día calendario a medianoche UTC. */
const formatVisitDate = (date: Date) =>
  new Intl.DateTimeFormat('es-AR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);

const describeTicket = (ticket: FollowUpTicket) => {
  const isClosed = CLOSED_STATUSES.includes(ticket.status);
  const equipment = ticket.equipment?.name || ticket.reportedEquipment;

  return [
    `- ${isClosed ? 'CASO CERRADO' : `TICKET ABIERTO EXISTENTE [existingTicketId="${ticket.id}"]`}`,
    `motivo: ${ticket.title}`,
    equipment ? `equipo: ${equipment}` : null,
    `estado: ${STATUS_LABEL[ticket.status]}`,
    `N° de Orden de Servicio: ${ticket.serviceOrderNumber || 'todavía no generada'}`,
    `visita técnica: ${ticket.scheduledDate ? formatVisitDate(ticket.scheduledDate) : 'sin fecha cargada'}`,
  ]
    .filter(Boolean)
    .join(' | ');
};

/** Bloque del prompt con el estado real de los casos del contacto. Vacío si no tiene ninguno. */
export const buildFollowUpContext = (tickets: FollowUpTicket[]): string =>
  tickets.length > 0
    ? `CASOS DEL CONTACTO (para seguimiento):\n${tickets.map(describeTicket).join('\n')}`
    : '';
