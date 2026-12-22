import {
  ServiceType,
  TicketCategory,
  TicketPriority,
  TicketReason,
} from '@prisma/client';
import { UnregisteredCustomerData } from './unregistered-customer.policy';
import { SupplyItem } from './ticket-category.policy';

/** Datos que la IA de Soporte Técnico emite para crear un ticket o agregarle notas. */
export interface EscalationPayloadData {
  ticketAction?: 'CREATE' | 'APPEND_NOTES';
  existingTicketId?: string | null;
  reason: string;
  ticketReason: TicketReason;
  ticketCategory?: TicketCategory;
  /** Qué pide si no es una falla: tóner/tinta o un repuesto. Define Insumos vs Soporte Técnico. */
  requestedSupply?: SupplyItem | null;
  problemTypeId?: string;
  serviceType: ServiceType;
  priority: TicketPriority;
  diagnosticSummary: string;
  additionalNotes?: string;
  equipmentId?: string;
  resolvedCustomerId?: string;

  /** Cliente no registrado (TyM): datos que informó en el chat. */
  unregisteredCustomer?: UnregisteredCustomerData | null;

  /** Marca/modelo informado cuando no hay equipo identificado. */
  reportedEquipment?: string | null;
}
