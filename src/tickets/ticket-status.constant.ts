import { TicketStatus } from '@prisma/client';

export const CLOSED_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.RESOLVED,
  TicketStatus.CANCELLED,
];
