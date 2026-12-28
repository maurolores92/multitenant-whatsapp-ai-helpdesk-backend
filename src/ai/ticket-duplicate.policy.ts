import { TicketCategory, TicketReason } from '@prisma/client';

export interface TicketIssue {
  category: TicketCategory;
  reason: TicketReason;
  equipmentId?: string | null;
  problemTypeId?: string | null;
}

const differ = (a?: string | null, b?: string | null) =>
  Boolean(a && b && a !== b);

/**
 * Indica si lo que se pide ya está cubierto por un ticket abierto (se agrega como nota) o es otro caso:
 * - Mismo equipo: un ticket abierto por categoría, porque se resuelve en la misma visita.
 * - Falta identificar el equipo en alguno de los dos: solo si es el mismo motivo. La categoría no cuenta,
 *   porque un operador pudo haber pasado el ticket a Insumos o a Soporte Técnico.
 */
export const isSameIssue = (open: TicketIssue, next: TicketIssue): boolean => {
  if (differ(open.equipmentId, next.equipmentId)) return false;

  const isSameEquipment = Boolean(open.equipmentId && next.equipmentId);
  if (isSameEquipment && open.category === next.category) return true;

  return (
    open.reason === next.reason &&
    !differ(open.problemTypeId, next.problemTypeId)
  );
};
