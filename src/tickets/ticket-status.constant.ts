import { TicketStatus } from '@prisma/client';

/**
 * Casos que WhatsApp IA ya no gestiona: Atendida (derivada al ERP con su orden), Resuelta y Cancelada.
 * No aparecen en "Todos", no reciben notas de la IA y cierran el chat si era su último caso abierto.
 */
export const CLOSED_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.ATTENDED,
  TicketStatus.RESOLVED,
  TicketStatus.CANCELLED,
];

/**
 * Estados que cuentan como caso resuelto en dashboards y estadísticas. Una Atendida ya cumplió su
 * función en WhatsApp IA (se generó la orden en el ERP), aunque la visita la haga después el área física.
 */
export const RESOLVED_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.ATTENDED,
  TicketStatus.RESOLVED,
];

const hasText = (value?: string | null): boolean => Boolean(value?.trim());

/**
 * Estado del ticket al cargarle un N° de orden del ERP: si no tenía orden, pasa a Atendida
 * (salvo que esté o quede Cancelado). Si ya tenía orden, o no se carga ninguna, manda el estado pedido.
 */
export const statusWithServiceOrder = (
  current: { status: TicketStatus; serviceOrderNumber: string | null },
  nextServiceOrderNumber: string | null | undefined,
  requestedStatus?: TicketStatus,
): TicketStatus | undefined => {
  const isNewOrder =
    hasText(nextServiceOrderNumber) && !hasText(current.serviceOrderNumber);
  const targetStatus = requestedStatus ?? current.status;
  if (!isNewOrder || targetStatus === TicketStatus.CANCELLED) {
    return requestedStatus;
  }
  return TicketStatus.ATTENDED;
};

/**
 * Registra cuándo el ticket pasó a resuelto (Atendida o Resuelta) para medir el tiempo de resolución.
 * Si se reabre, se borra; si pasa de Atendida a Resuelta (o al revés), conserva la fecha original.
 */
export const resolvedAtChange = (
  currentStatus: TicketStatus,
  nextStatus?: TicketStatus,
): { resolvedAt?: Date | null } => {
  if (!nextStatus || nextStatus === currentStatus) return {};
  const wasResolved = RESOLVED_TICKET_STATUSES.includes(currentStatus);
  const isResolved = RESOLVED_TICKET_STATUSES.includes(nextStatus);
  if (wasResolved && isResolved) return {};
  return { resolvedAt: isResolved ? new Date() : null };
};
