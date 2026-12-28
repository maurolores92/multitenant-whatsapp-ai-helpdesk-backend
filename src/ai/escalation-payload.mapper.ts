import {
  ServiceType,
  TicketCategory,
  TicketPriority,
  TicketReason,
} from '@prisma/client';
import { EscalationPayloadData } from './ai-escalation.types';
import { EscalationTarget } from './escalation-target.resolver';
import { SUPPLY_ITEMS } from './ticket-category.policy';
import {
  parseReportedEquipment,
  parseUnregisteredCustomerData,
} from './unregistered-customer.policy';

const pickEnum = <T extends string>(
  values: readonly T[],
  raw: unknown,
): T | undefined => values.find((value) => value === raw);

/** Valida el JSON de ticket que emitió la IA y completa lo que falte con valores por defecto. */
export const buildEscalationData = (params: {
  payload: Record<string, any>;
  problemTypes: Array<{
    id: string;
    name: string;
    defaultReason: TicketReason;
  }>;
  target: EscalationTarget;
  contactId: string;
  latestMessage: string;
}): EscalationPayloadData => {
  const { payload, target, contactId, latestMessage } = params;
  const problem = params.problemTypes.find(
    ({ id }) => id === payload.problemTypeId,
  );
  const isAppend = payload.ticketAction === 'APPEND_NOTES';

  return {
    ticketAction: isAppend ? 'APPEND_NOTES' : 'CREATE',
    existingTicketId: payload.existingTicketId || null,
    reason: payload.reason || problem?.name || 'Derivación solicitada por IA',
    ticketReason:
      pickEnum(Object.values(TicketReason), payload.ticketReason) ??
      problem?.defaultReason ??
      TicketReason.OTHER,
    ticketCategory: pickEnum(
      Object.values(TicketCategory),
      payload.ticketCategory,
    ),
    requestedSupply: pickEnum(SUPPLY_ITEMS, payload.requestedSupply) ?? null,
    problemTypeId: problem?.id,
    serviceType:
      pickEnum(Object.values(ServiceType), payload.serviceType) ??
      ServiceType.REMOTE_WHATSAPP,
    priority:
      pickEnum(Object.values(TicketPriority), payload.priority) ??
      TicketPriority.HIGH,
    diagnosticSummary:
      payload.diagnosticSummary || payload.additionalNotes || latestMessage,
    additionalNotes: payload.additionalNotes || undefined,
    equipmentId: target.equipmentId,
    resolvedCustomerId: target.customerId || contactId,
    unregisteredCustomer: parseUnregisteredCustomerData(
      payload.unregisteredCustomer,
    ),
    reportedEquipment: parseReportedEquipment(payload.reportedEquipment),
    shouldNotifyAgents: !isAppend || Boolean(payload.shouldEscalate),
  };
};
