import { ServiceType, TicketPriority } from '@prisma/client';
import type { ErpServiceOrderRequest } from '../erp-sync/services/erp-service-order.client';
import { formatTicketCode } from '../ai/ticket-notification.formatter';

/** Datos del ticket que hacen falta para armar la orden del ERP. */
export interface ErpOrderTicket {
  id: string;
  title: string;
  description: string;
  serviceType: ServiceType;
  priority: TicketPriority;
  reportedEquipment: string | null;
  customer: { name: string; phone: string; externalCode: string | null };
  equipment: { externalCode: string | null; specifications: unknown } | null;
  problemType: { externalCode: string | null } | null;
  /** Contacto que escribió por WhatsApp (puede no ser el teléfono del cliente del ERP). */
  conversation: { customer: { name: string; phone: string } } | null;
}

const MAX_DESCRIPTION = 5000;
const MAX_TITLE = 255;

/** ID numérico del ERP; los códigos locales (ej. EQ-…) o vacíos no sirven. */
export const parseErpId = (value: unknown): number | undefined => {
  const text =
    typeof value === 'number'
      ? String(value)
      : typeof value === 'string'
        ? value.trim()
        : '';
  if (!/^\d+$/.test(text)) return undefined;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
};

/** El ID de máquina del ERP está en externalCode; los equipos viejos lo guardaban en specifications.erpId. */
export const resolveErpMachineId = (
  equipment: ErpOrderTicket['equipment'],
): number | undefined => {
  if (!equipment) return undefined;
  const specs = equipment.specifications as { erpId?: unknown } | null;
  return parseErpId(equipment.externalCode) ?? parseErpId(specs?.erpId);
};

const optional = (value: string | null | undefined, max: number) => {
  const clean = value?.trim();
  return clean ? clean.slice(0, max) : undefined;
};

/**
 * Arma el pedido de orden para el ERP. Sin cliente o equipo del ERP, el ERP la crea "Sin ID"
 * con el nombre del cliente y el equipo informado como datos manuales.
 */
export const buildErpServiceOrderRequest = (
  ticket: ErpOrderTicket,
  operatorName: string,
  note?: string,
): ErpServiceOrderRequest => {
  const contact = ticket.conversation?.customer ?? ticket.customer;

  return {
    whatsappTicketId: ticket.id,
    ticketCode: `TCK-${formatTicketCode(ticket.id)}`,
    serviceType: ticket.serviceType,
    priority: ticket.priority,
    codClient: optional(ticket.customer.externalCode, 30),
    machineId: resolveErpMachineId(ticket.equipment),
    problemId: parseErpId(ticket.problemType?.externalCode),
    clientName: optional(ticket.customer.name, 255),
    reportedEquipment: optional(ticket.reportedEquipment, 255),
    contactName: optional(contact.name, 120),
    contactPhone: optional(contact.phone, 50),
    title: optional(ticket.title, MAX_TITLE) ?? 'Reclamo desde WhatsApp',
    description: optional(ticket.description, MAX_DESCRIPTION),
    note: optional(note, MAX_DESCRIPTION),
    operatorName: optional(operatorName, 120) ?? 'Operador de WhatsApp IA',
  };
};
